'use strict';
// All binary documents, identity records, prices and responses below are strictly test-only.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {encode}=require('jpeg-js');
const {deflateSync,crc32}=require('node:zlib');
const {createTicketOcrAdapter}=require('../server/ticket-ocr-adapter');
const {fingerprintDocument,verifyTicket,validateSchema,closeMoney,closeWeight,scrubText,schema}=require('../server/ticket-verifier');
const {sanitizeSchema}=require('../server/agent/gemini-agent');
const {loadFacilityCrosswalk,matchFacility}=require('../server/facility-crosswalk');
const {prepareTicketObservations}=require('../server/buyer-rate-import');
const {createGuestAccess,createSession,readSession}=require('../server/ticket-guest-session');
const {createTicketHandler,buildCsv}=require('../server/ticket-service');
const now=Date.now(),date=new Date(now).toISOString().slice(0,10);
const env={WATCHTOWER_TICKET_DOCUMENT_PROVIDER_APPROVED:'true',WATCHTOWER_TICKET_OCR_PROVIDER:'test'};
function extraction(overrides={}){
  return {document_kind:'single_ticket',source_appearance:'camera_or_document',ticket_meta:{yard_name_raw:'TEST ONLY YARD',yard_city:'Ocala',yard_state:'FL',yard_zip:'34475',ticket_number:'TEST-1',ticket_date:date,currency:'USD',payment_method:'check',ocr_confidence:.99},
    line_items:[{raw_label:'steel',material_class:'ferrous',gross_wt:'12',tare_wt:'2',net_wt:'10',wt_unit:'lb',unit_price:'1',price_unit:'lb',deductions:null,deduction_type:'none',deduction_unit:null,line_total:'10',ocr_confidence:.99}],ticket_total:'10',pii_detected_boxes:[],...overrides};
}
function image(w=320,h=400,blank=false){
  const data=Buffer.alloc(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=(y*w+x)*4,v=blank?245:((x>20&&x<w-30&&y>35&&y<h-35&&y%37<4)?20:245);
    data[i]=data[i+1]=data[i+2]=v;data[i+3]=255;
  }
  return {width:w,height:h,data};
}
const jpg=(im=image())=>Buffer.from(encode(im,85).data);
const pdf=Buffer.from('%PDF-1.4\n% TEST ONLY\n%%EOF\n');
function png(im=image()){
  const sig=Buffer.from([137,80,78,71,13,10,26,10]),ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(im.width);ihdr.writeUInt32BE(im.height,4);ihdr[8]=8;ihdr[9]=6;
  const raw=Buffer.alloc((im.width*4+1)*im.height);for(let y=0;y<im.height;y++)im.data.copy(raw,y*(im.width*4+1)+1,y*im.width*4,(y+1)*im.width*4);
  const chunk=(name,data)=>{const type=Buffer.from(name),body=Buffer.concat([type,data]),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE(crc32(body));return Buffer.concat([head,body,tail]);};
  return Buffer.concat([sig,chunk('IHDR',ihdr),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
const bounds=[{material_id:'ferrous_steel',unit:'lb',min_price:'0.01',max_price:'100',approval_reference:'TEST ONLY'}];
const facility={yard_id:'place-test-yard',display_name:'TEST ONLY YARD',aliases:[],city:'Ocala',state:'FL',zip:'34475',region_county:'Marion, FL',source_group:'test-only',approval_reference:'TEST ONLY',active:true,grade_mappings:[{raw_label:'steel',material_id:'ferrous_steel',grade_id:'steel_mixed',approval_reference:'TEST ONLY'}]};
test('OCR schema carries model-visible decimal/date/state formats, typed enums and strict local validation',async()=>{
  const clean=sanitizeSchema(schema);
  assert.match(clean.$defs.decimal.description,/decimal string/);
  assert.match(clean.properties.ticket_meta.properties.ticket_date.description,/YYYY-MM-DD/);
  assert.match(clean.properties.ticket_meta.properties.yard_state.description,/two-letter/);
  assert.equal(clean.properties.document_kind.type,'string');
  const ocr=createTicketOcrAdapter({env,providers:{test:async()=>({extraction:extraction(),model:'TEST'})}});
  assert.ok(validateSchema((await ocr({bytes:pdf,mimeType:'application/pdf'})).extraction));
  const bad=createTicketOcrAdapter({env,providers:{test:async()=>({extraction:{...extraction(),ticket_total:'$10.00'},model:'TEST'})}});
  await assert.rejects(bad({bytes:pdf,mimeType:'application/pdf'}),e=>e.code==='ticket_ocr_schema');
  const off=createTicketOcrAdapter({env:{},providers:{test:async()=>{throw Error('must not call');}}});
  await assert.rejects(off({bytes:pdf,mimeType:'application/pdf'}),e=>e.status===503);
});
test('blank/blurry/illegible and nonreceipt feedback; image metadata removed before provider; PNG supported',async()=>{
  let calls=0;const jpeg=jpg(),meta=Buffer.from('Exif\0\0TEST-GPS-PRIVATE'),size=Buffer.alloc(2);size.writeUInt16BE(meta.length+2);
  const withExif=Buffer.concat([jpeg.subarray(0,2),Buffer.from([255,225]),size,meta,jpeg.subarray(2)]);
  const ocr=createTicketOcrAdapter({env,providers:{test:async({bytes,mimeType})=>{calls++;assert.equal(mimeType,'image/jpeg');assert.equal(bytes.includes(meta),false);return {extraction:extraction(),model:'TEST'};}}});
  await assert.rejects(ocr({bytes:jpg(image(320,400,true)),mimeType:'image/jpeg'}),e=>e.code==='ticket_unreadable'&&/Retake photo/.test(e.message));
  assert.equal(calls,0);await ocr({bytes:withExif,mimeType:'image/jpeg'});await ocr({bytes:png(),mimeType:'image/png'});assert.equal(calls,2);
  const non=createTicketOcrAdapter({env,providers:{test:async()=>({extraction:extraction({document_kind:'not_ticket'})})}});
  await assert.rejects(non({bytes:pdf,mimeType:'application/pdf'}),e=>e.code==='ticket_not_receipt');
  const unreadable=createTicketOcrAdapter({env,providers:{test:async()=>({extraction:extraction({ticket_total:null})})}});
  await assert.rejects(unreadable({bytes:pdf,mimeType:'application/pdf'}),e=>e.code==='ticket_unreadable');
  // 8 MP JPEG with normal ticket contrast; provider receives a <= 2.75 MB pixel-only JPEG.
  const large=jpg(image(3264,2448));
  await ocr({bytes:large,mimeType:'image/jpeg'});assert.equal(calls,3);
});
test('averaged perceptual hashes detect rotations and PNG/JPEG re-encoding; separate weight and money tolerances',()=>{
  const im=image(),rot={width:im.height,height:im.width,data:Buffer.alloc(im.data.length)};
  for(let y=0;y<im.height;y++)for(let x=0;x<im.width;x++)im.data.copy(rot.data,(x*rot.width+im.height-1-y)*4,(y*im.width+x)*4,(y*im.width+x)*4+4);
  const a=fingerprintDocument(png(im),'image/png'),b=fingerprintDocument(png(rot),'image/png'),c=fingerprintDocument(jpg(im),'image/jpeg');
  const distance=(x,y)=>[...x].filter((v,i)=>v!==y[i]).length;
  for(const h of [b,c])assert.ok(a.perceptual_hash_variants.some(x=>h.perceptual_hash_variants.some(y=>distance(x,y)<=5)));
  assert.equal(closeMoney(1000000n,0n),true); // one cent
  assert.equal(closeWeight(100000000n,96000000n,'short_ton'),false); // 80 lb discrepancy
  const bad=extraction();bad.line_items[0]={...bad.line_items[0],gross_wt:'2',tare_wt:'1',net_wt:'0.96',wt_unit:'short_ton',price_unit:'short_ton',unit_price:'10',line_total:'9.60'};bad.ticket_total='9.60';
  assert.ok(verifyTicket(bad,{facility}).lines[0].issues.includes('WEIGHT_MISMATCH_OR_INCOMPLETE'));
  assert.doesNotMatch(scrubText('steel seller@example.test 352-555-1234 DL A123456789 123 Main Street'),/example\.test|555-1234|A123456789|Main Street/);
});
test('canonical Business Index loader only emits active links for independently approved matching places',()=>{
  const id='11111111-1111-4111-8111-111111111111',slug='place-'+id;
  const record={id,slug,name:'TEST ONLY Scrap Metal',industry:'Metal Recycling',city:'Ocala',county:'Marion',state_code:'FL',postal_code:'34475',canonical_url:'https://directory.ocalaassetsecurity.com/business-index/profiles/'+slug,verification_status:'publisher_listed',sources:[{publisher:'TEST ONLY'}],address:'PRIVATE-IGNORE',phone:'PRIVATE-IGNORE'};
  const approval={yard_id:slug,confirmed_name:record.name,confirmed_city:'Ocala',confirmed_zip:'34475',source_group:'TEST ONLY',approval_reference:'TEST ONLY',aliases:['TEST ALIAS'],grade_mappings:facility.grade_mappings};
  const preview=loadFacilityCrosswalk([record],{sourceReference:'TEST ONLY'});
  assert.equal(preview.candidates.length,1);assert.equal(preview.approved_links.length,0);assert.equal(preview.candidates[0].facility_status,'unverified_facility');
  const out=loadFacilityCrosswalk({businesses:[record]},{sourceReference:'TEST ONLY',approvals:[approval]});
  assert.equal(out.approved_links[0].yard_id,slug);assert.equal(matchFacility({name:'TEST ALIAS',city:'Ocala',state:'FL',zip:'34475'},out.approved_links).yard_id,slug);
  assert.doesNotMatch(JSON.stringify(out),/PRIVATE-IGNORE/);
  assert.equal(loadFacilityCrosswalk([record,record],{sourceReference:'TEST ONLY'}).candidates.length,0);
  assert.throws(()=>loadFacilityCrosswalk([record],{sourceReference:'TEST ONLY',approvals:[{...approval,confirmed_zip:'99999'}]}),/independently confirm/);
});
test('bounds and backfill eligibility; batch CSV includes exact totals, no spreadsheet formulas',()=>{
  const receipt=verifyTicket(extraction(),{facility,now});
  assert.equal(prepareTicketObservations(receipt,{bounds,now}).length,1);
  assert.equal(prepareTicketObservations(receipt,{bounds:[],now}).length,0);
  assert.equal(prepareTicketObservations(receipt,{bounds,now:now+91*86400000}).length,0);
  assert.equal(prepareTicketObservations({...receipt,lines:[{...receipt.lines[0],realized_unit_price:'0'}]},{bounds,now}).length,0);
  const csv=buildCsv([{ticket_id:'test-one',receipt,status:receipt.status},{ticket_id:'test-two',receipt:{...receipt,yard_name:'=TEST'},status:'needs_review'}]);
  assert.equal(csv.trim().split('\r\n').length,3);assert.match(csv,/"10.00"/);assert.match(csv,/"'=TEST"/);
});
test('guest session is opt-in, signed, origin-bound and does not accept forged owner identities',async()=>{
  const guestEnv={WATCHTOWER_TICKET_GUEST_ENABLED:'true',SUPABASE_EXPECTED_PROJECT_REF:'mxfpeayghriqoctjzqlz',WATCHTOWER_TICKET_GUEST_SECRET:'test-only-secret-32-characters-long-123',WATCHTOWER_TICKET_GUEST_ORIGIN:'https://test.example',WATCHTOWER_TICKET_TURNSTILE_SITEKEY:'test-only',WATCHTOWER_TICKET_TURNSTILE_SECRET:'test-only'};
  const access=createGuestAccess({env:guestEnv,now:()=>now,fetcher:async()=>new Response(JSON.stringify({success:true,hostname:'test.example',action:'ticket_guest'}),{status:200})});
  const headers={origin:'https://test.example','content-type':'application/json'},res={headers:{},setHeader(k,v){this.headers[k]=v;}};
  await assert.rejects(access({headers:{...headers,origin:'https://evil.example'}},res,{action:'guest_start',challenge_token:'abc'}),e=>e.status===403);
  await assert.rejects(access({headers},res,{action:'upload',owner_id:'forged'}),e=>e.status===401);
  await access({headers},res,{action:'guest_start',challenge_token:'TEST'});
  assert.match(res.headers['Set-Cookie'],/Secure; HttpOnly; SameSite=Strict/);
  const cookie=res.headers['Set-Cookie'].split(';')[0];
  const id=(await access({headers:{...headers,cookie}},res,{action:'upload',owner_id:'forged'})).owner;
  assert.ok(id);assert.equal(readSession(cookie+'x',guestEnv.WATCHTOWER_TICKET_GUEST_SECRET,now),null);
  assert.equal(readSession(cookie,guestEnv.WATCHTOWER_TICKET_GUEST_SECRET,now+86400001),null);
  let reserved=false,extracted=false;
  const handler=createTicketHandler({enabled:()=>true,guestAccess:access,auth:async()=>{throw Error('guest must not require login');},
    extract:async()=>{assert.equal(reserved,true);extracted=true;return {extraction:extraction()};},
    rpc:async(name,args)=>{if(name==='ticket_reserve_upload'){assert.equal(args.p_owner,id);reserved=true;return true;}if(name==='ticket_document_seen'){assert.equal(args.p_owner,id);return false;}if(name==='ticket_resolve_facility')return facility;if(name==='ticket_read_price_bounds')return bounds;if(name==='ticket_record_ingestion'){assert.equal(args.p_owner,id);return {ticket_id:'11111111-1111-4111-8111-111111111111',status:'verified_math_and_yard',reward_status:'pending_corroboration'};}if(name==='ticket_region_benchmark')return {status:'building_baseline'};throw Error(name);}});
  const response={setHeader(){},status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}};
  await handler({method:'POST',headers:{...headers,cookie},body:{guest:true,action:'upload',consent_to_process:true,publication_consent:true,documents:[{mime_type:'application/pdf',data:pdf.toString('base64')}]}},response);
  assert.equal(response.statusCode,200);assert.equal(extracted,true);assert.equal(response.body.results[0].status,'verified_math_and_yard');
});


test('mobile page declares native photo capture, batch selection, consent, progress, review and export controls',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../ticket-scanner.html'),'utf8');
  const $=require('cheerio').load(html);
  assert.match($('meta[name=viewport]').attr('content'),/width=device-width/);
  assert.equal($('#camera-input').attr('capture'),'environment');
  assert.notEqual($('#file-input').attr('multiple'),undefined);
  assert.equal($('#publish-consent').attr('checked'),undefined);
  assert.equal($('#process-consent').attr('checked'),undefined);
  assert.notEqual($('#scan').attr('disabled'),undefined);
  assert.notEqual($('#export').attr('disabled'),undefined);
  assert.equal($('#progress').length,1);
  assert.equal($('script[src="/ticket-scanner.js"]').length,1);
  assert.doesNotMatch(html,/sample price|demo price/i);
});
