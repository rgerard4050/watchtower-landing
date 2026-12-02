const MODEL = 'claude-haiku-4-5-20251001';

const SYSTEM = `You verify fresh Driver pickup evidence for Watchtower.
Determine whether the image shows recyclable material being collected at a pickup location.
Be conservative: an empty location, unrelated object, screenshot, person-only photo, or image
without recognizable material must fail. Return only JSON:
{"looks_like_staged_material":true,"note":"short factual description"}`;

async function verifyPickupImage(imageBase64, mediaType = 'image/jpeg') {
  if (!process.env.ANTHROPIC_API_KEY) {
    const error = new Error('Pickup verification is not configured.');
    error.status = 503;
    throw error;
  }

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 300,
      system: SYSTEM,
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: mediaType, data: imageBase64 } },
        { type: 'text', text: 'Verify this fresh Driver pickup evidence.' },
      ] }],
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error) {
    const error = new Error(data.error?.message || 'Pickup verification service failed.');
    error.status = 502;
    throw error;
  }

  const raw = (data.content || []).filter((block) => block.type === 'text').map((block) => block.text).join('\n');
  let result;
  try {
    result = JSON.parse(raw.replace(/```json/gi, '').replace(/```/g, '').trim());
  } catch {
    const error = new Error('Pickup verification returned an invalid result.');
    error.status = 502;
    throw error;
  }
  if (typeof result.looks_like_staged_material !== 'boolean' || typeof result.note !== 'string') {
    const error = new Error('Pickup verification returned an incomplete result.');
    error.status = 502;
    throw error;
  }
  return { ...result, model: MODEL, verified_at: new Date().toISOString() };
}

module.exports = { MODEL, verifyPickupImage };

const jpeg = require('jpeg-js');
function invalid(message) { return Object.assign(new Error(message), { status: 422 }); }
function visualGrid(bytes) {
  let im;
  try { im = jpeg.decode(bytes, {useTArray:true, maxResolutionInMP:12, maxMemoryUsageInMB:128}); }
  catch { throw invalid('Invalid or undecodable JPEG.'); }
  if (im.width < 32 || im.height < 32) throw invalid('Capture resolution too small.');
  const grids = [];
  // Compare full image and overlapping crops to detect common replay transformations.
  for (const [x,y,w,h] of [[0,0,1,1],[.1,.1,.8,.8],[0,0,.8,.8],[.2,.2,.8,.8],[.2,0,.8,.8],[0,.2,.8,.8]]) {
    const out = [];
    for(let r=0;r<16;r++) for(let c=0;c<16;c++) {
      let sum=0,n=0;
      const x0=Math.floor((x+w*c/16)*im.width), x1=Math.floor((x+w*(c+1)/16)*im.width);
      const y0=Math.floor((y+h*r/16)*im.height), y1=Math.floor((y+h*(r+1)/16)*im.height);
      for(let yy=y0;yy<y1;yy++) for(let xx=x0;xx<x1;xx++) {
        const i=(yy*im.width+xx)*4;
        sum+=.299*im.data[i]+.587*im.data[i+1]+.114*im.data[i+2]; n++;
      }
      out.push(sum/n);
    }
    grids.push(out);
  }
  return grids;
}
function similarity(a,b) {
  let best=0;
  for(const x of a) for(const y of b) {
    const mx=x.reduce((s,v)=>s+v,0)/x.length, my=y.reduce((s,v)=>s+v,0)/y.length;
    let xx=0,yy=0,xy=0,delta=0;
    for(let i=0;i<x.length;i++){const u=x[i]-mx,v=y[i]-my;xx+=u*u;yy+=v*v;xy+=u*v;delta+=Math.abs(x[i]-y[i]);}
    const corr=xx&&yy?xy/Math.sqrt(xx*yy):0;
    best=Math.max(best,corr,1-delta/(255*x.length));
  }
  return best;
}
function checkVisualDistinctness({captures, referenceBytes=[]}) {
  const grids=captures.map(c=>visualGrid(c.bytes)), refs=referenceBytes.map(visualGrid), pairs=[];
  for(let i=0;i<grids.length;i++){
    for(let j=0;j<i;j++){const score=similarity(grids[i],grids[j]);pairs.push({i,j,score});if(score>=.96)throw invalid('Pickup captures appear visually duplicated.');}
    for(const ref of refs)if(similarity(grids[i],ref)>=.96)throw invalid('Pickup capture resembles reused resident evidence.');
  }
  return pairs;
}
async function verifyMultiAnglePickup({captures, referenceBytes=[]}) {
  const pairs=checkVisualDistinctness({captures, referenceBytes});
  const results=[];
  for(const c of captures){const result=await verifyPickupImage(c.bytes.toString('base64'));if(!result.looks_like_staged_material)throw invalid('Material verification failed.');results.push(result);}
  return {verified:true,visually_distinct:true,pairs,results};
}
module.exports.verifyMultiAnglePickup=verifyMultiAnglePickup;
module.exports.visualGrid=visualGrid;
module.exports.similarity=similarity;

module.exports.checkVisualDistinctness=checkVisualDistinctness;
