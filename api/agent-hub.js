'use strict';

// Intentionally closed pending dependency and provider acceptance. This handler
// does not import any paid provider, JSON parser, SDK, or payment middleware.
const RESOURCE_PATHS = new Map([['catalog','/api/v1/catalog'],['refine','/api/v1/refine-data'],['asset','/api/v1/asset/value'],['matrix','/api/v1/procurement/matrix'],['legacy-listing','/api/generate-listing']]);
const known = new Set([...RESOURCE_PATHS.values(),'/api/generate-listing.js']);
function rewriteToCanonicalPath(req) {
  const url=new URL(req.url || '/', 'http://localhost');
  if(['/api/agent-hub','/api/agent-hub.js'].includes(url.pathname)) {
    const values=url.searchParams.getAll('resource');
    if(values.length===1 && RESOURCE_PATHS.has(values[0])) req.url=RESOURCE_PATHS.get(values[0]);
  }
}
function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Content-Type','application/json; charset=utf-8');
  const send=(status,payload)=>{res.statusCode=status;return res.end(req.method==='HEAD'||status===204?undefined:JSON.stringify(payload));};
  let route;
  try{rewriteToCanonicalPath(req);route=new URL(req.url||'/','http://localhost').pathname;}catch{return send(400,{error:'Invalid request.',code:'INVALID_REQUEST'});}
  if(!known.has(route))return send(404,{error:'Endpoint not found.',code:'NOT_FOUND'});
  const catalog=route==='/api/v1/catalog';
  res.setHeader('Allow',catalog?'GET, HEAD, OPTIONS':'POST, OPTIONS');
  if(req.method==='OPTIONS'){res.setHeader('Access-Control-Allow-Methods',catalog?'GET, HEAD, OPTIONS':'POST, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type');return send(204);}
  if(catalog && ['GET','HEAD'].includes(req.method))return send(200,{service:'Sentinel API Exchange',status:'paused',available:false,payment_enabled:false,protocol:'x402-v2',endpoints:{},message:'Agent and listing generation services are paused for security maintenance. No payment is accepted.',discovery:{openapi:'https://www.ocalaassetsecurity.com/openapi.json',agent_card:'https://www.ocalaassetsecurity.com/.well-known/agent.json',llms:'https://www.ocalaassetsecurity.com/llms.txt'}});
  if(catalog||req.method!=='POST')return send(405,{error:'Method not allowed.',code:'METHOD_NOT_ALLOWED'});
  return send(503,{error:'This service is paused for security maintenance. No payment or provider request was made.',code:'SERVICE_PAUSED'});
}
module.exports=handler;
module.exports.app=handler;
module.exports.rewriteToCanonicalPath=rewriteToCanonicalPath;
