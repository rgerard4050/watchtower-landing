'use strict';

const { getMaterial } = require('./material-catalog');
const { counties, loadFacilityCrosswalk } = require('./facility-crosswalk');
const { fail, cors, serviceRpc } = require('./resident');
const { assertPilotProject } = require('./pilot-isolation');
const placeId = /^place-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const directory = 'https://directory.ocalaassetsecurity.com/business-index/profiles/';
const reviewActions = new Set(['ticket_list_review','ticket_review_facility','ticket_review_bounds']);
const gradeId = /^[a-z0-9_.:-]{1,100}$/;
const decimal = /^(?:0|[1-9]\d{0,15})(?:\.\d{1,8})?$/;
const clean = (value,max=500) => typeof value==='string' && value.trim().length>0 && value.length<=max && !/[\u0000-\u001f\u007f]/.test(value);
const exact = value => {const [whole,frac='']=value.split('.');return BigInt(whole)*100000000n+BigInt(frac.padEnd(8,'0'));};
function stagingFlag(flag, env=process.env) {
  if(env[flag]!=='true' || env.VERCEL_ENV==='production' || env.WATCHTOWER_SCALE_TICKETS_ENABLED!=='true')return false;
  try{assertPilotProject(env);return true;}catch(_){return false;}
}
function publicProjection(result) {
  if(!result || !Array.isArray(result.benchmarks) || !Array.isArray(result.facilities)) throw Error('Invalid index projection');
  return {
    // Fixed published observation window; no arbitrary historical slices or raw tickets.
    benchmarks:result.benchmarks.filter(b=>counties.has(b?.region_county) && getMaterial(b.material_id) && gradeId.test(b.grade_id||'') &&
      ['lb','ea'].includes(b.unit) && b.status==='available' && typeof b.median==='string' && decimal.test(b.median) && exact(b.median)>0n &&
      [b.independent_sources,b.independent_contributors,b.observation_count].every(n=>Number.isSafeInteger(n)&&n>=3) &&
      b.observation_count>=Math.max(b.independent_sources,b.independent_contributors))
      .map(b=>({region_county:b.region_county,material_id:b.material_id,material_name:getMaterial(b.material_id).name,grade_id:b.grade_id,unit:b.unit,
        median:b.median,independent_sources:b.independent_sources,independent_contributors:b.independent_contributors,observation_count:b.observation_count,from:b.from,through:b.through})),
    facilities:result.facilities.filter(f=>f?.active===true && f.operator_approved===true && placeId.test(f.yard_id||'') && clean(f.display_name,200) && counties.has(f.region_county))
      .map(f=>({yard_id:f.yard_id,display_name:f.display_name,region_county:f.region_county,url:directory+f.yard_id})),
    counties:[...counties],
    as_of:result.as_of,
    notice:'Historical independently corroborated settlements, not live offers, price recommendations, or evidence of wrongdoing. Grade, condition, quantity, transport and deductions affect actual payouts.'
  };
}
function createCommodityIndexHandler({rpc=serviceRpc,enabled=()=>stagingFlag('WATCHTOWER_PUBLIC_COMMODITY_INDEX_ENABLED')}={}) {
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    if(cors(req,res,'GET,OPTIONS'))return;
    if(req.method!=='GET')return fail(res,405,'method_not_allowed','Use GET.');
    if(!enabled())return fail(res,403,'commodity_index_disabled','Commodity Index is not enabled.');
    try{return res.status(200).json(publicProjection(await rpc('ticket_public_index',{})));}
    catch(_){return fail(res,503,'commodity_index_unavailable','Regional index is temporarily unavailable.');}
  };
}
function reviewError(message){return Object.assign(Error(message),{status:422,code:'INVALID_COMMODITY_REVIEW'});}
function reviewRequest(body,userId) {
  if(body.action==='ticket_list_review'){
    const offset=body.offset??0;if(!Number.isSafeInteger(offset)||offset<0||offset>100000)throw reviewError('Invalid review page.');
    return {rpc:'ticket_operator_review_queue',args:{p_operator:userId,p_offset:offset}};
  }
  const action=body.operation;
  if(!['approve','deactivate'].includes(action)||body.independent_confirmation!==true||!clean(body.evidence_reference))
    throw reviewError('Provide independent approval or deactivation evidence.');
  const evidence=body.evidence_reference.trim();
  if(body.action==='ticket_review_facility'){
    if(action==='deactivate'){
      if(typeof body.yard_id!=='string'||!placeId.test(body.yard_id))throw reviewError('Select a canonical place ID.');
      return {rpc:'ticket_operator_review_facility',args:{p_operator:userId,p_action:action,p_record:{yard_id:body.yard_id},p_evidence:evidence}};
    }
    let loaded;
    try{
      const row=body.record,approval=body.approval;
      if(!row||!placeId.test(row.slug||'')||row.canonical_url!==directory+row.slug||!clean(body.source_reference)||
        !clean(row.name,200)||!clean(row.city,100)||!approval?.grade_mappings?.length)throw Error();
      loaded=loadFacilityCrosswalk([row],{approvals:[{...approval,approval_reference:evidence}],sourceReference:body.source_reference});
      if(loaded.approved_links.length!==1)throw Error();
    }catch(_){throw reviewError('Use an eligible canonical Sentinel export record and independently confirmed identity, ownership group and grade mappings.');}
    return {rpc:'ticket_operator_review_facility',args:{p_operator:userId,p_action:action,p_record:{...loaded.approved_links[0],source_reference:loaded.source_reference,export_sha256:loaded.export_sha256},p_evidence:evidence}};
  }
  if(body.action==='ticket_review_bounds'){
    if(!getMaterial(body.material_id)||!['lb','ea'].includes(body.unit))throw reviewError('Select a catalog material and normalized unit.');
    const row={material_id:body.material_id,unit:body.unit};
    if(action==='approve'){
      if(typeof body.min_price!=='string'||typeof body.max_price!=='string'||!decimal.test(body.min_price)||!decimal.test(body.max_price)||
        exact(body.min_price)<=0n||exact(body.max_price)<exact(body.min_price))throw reviewError('Enter positive, evidence-supported minimum and maximum prices with up to eight decimal places.');
      Object.assign(row,{min_price:body.min_price,max_price:body.max_price});
    }
    return {rpc:'ticket_operator_review_bounds',args:{p_operator:userId,p_action:action,p_record:row,p_evidence:evidence}};
  }
  throw reviewError('Unknown commodity review action.');
}
module.exports={createCommodityIndexHandler,handleCommodityIndex:createCommodityIndexHandler(),stagingFlag,publicProjection,reviewActions,reviewRequest};
