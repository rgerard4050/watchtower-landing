'use strict';
const {randomUUID,createHmac,timingSafeEqual}=require('node:crypto');
const COOKIE='__Host-watchtower_ticket_guest';
const TTL=24*60*60;
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const err=(status,code,message)=>Object.assign(new Error(message),{status,code});
function config(env=process.env){
  if(env.WATCHTOWER_TICKET_GUEST_ENABLED!=='true'||env.VERCEL_ENV==='production'
    || env.SUPABASE_EXPECTED_PROJECT_REF!==require('./pilot-isolation').STAGING_REF
    || !env.WATCHTOWER_TICKET_GUEST_SECRET||Buffer.byteLength(env.WATCHTOWER_TICKET_GUEST_SECRET)<32
    || !env.WATCHTOWER_TICKET_TURNSTILE_SITEKEY||!env.WATCHTOWER_TICKET_TURNSTILE_SECRET)
    throw err(403,'ticket_guest_disabled','Guest ticket scanning is not enabled.');
  let origin;
  try{const u=new URL(env.WATCHTOWER_TICKET_GUEST_ORIGIN);if(u.protocol!=='https:'||u.origin!==env.WATCHTOWER_TICKET_GUEST_ORIGIN)throw Error();origin=u.origin;}
  catch(_){throw err(403,'ticket_guest_disabled','Guest ticket scanning is not enabled.');}
  return {origin,secret:env.WATCHTOWER_TICKET_GUEST_SECRET,sitekey:env.WATCHTOWER_TICKET_TURNSTILE_SITEKEY,challengeSecret:env.WATCHTOWER_TICKET_TURNSTILE_SECRET};
}
const sign=(value,secret)=>createHmac('sha256',secret).update('watchtower-ticket-guest-v1:'+value).digest('base64url');
function readSession(cookie,secret,now=Date.now()){
  const pairs=(typeof cookie==='string'?cookie:'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+'='));
  if(pairs.length!==1)return null;
  const value=pairs[0].slice(COOKIE.length+1),parts=value.split('.');
  if(parts.length!==3||!uuid.test(parts[0])||!/^\d{10}$/.test(parts[1])||!/^[a-zA-Z0-9_-]{43}$/.test(parts[2]))return null;
  const expires=Number(parts[1]),seconds=Math.floor(now/1000);
  if(expires<=seconds||expires>seconds+TTL)return null;
  const expected=Buffer.from(sign(parts[0]+'.'+parts[1],secret)),actual=Buffer.from(parts[2]);
  if(actual.length!==expected.length||!timingSafeEqual(actual,expected))return null;
  return parts[0];
}
function createSession(secret,now=Date.now()){
  const id=randomUUID(),value=id+'.'+(Math.floor(now/1000)+TTL);
  return {id,cookie:COOKIE+'='+value+'.'+sign(value,secret)+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+TTL};
}
function createGuestAccess({env=process.env,fetcher=globalThis.fetch,now=Date.now}={}){
  return async function guestAccess(req,res,body){
    const c=config(env);
    if(req.headers?.origin!==c.origin||req.headers?.authorization||!/^application\/json(?:;|$)/i.test(req.headers?.['content-type']||''))
      throw err(403,'ticket_guest_origin','Open the ticket scanner on the approved site.');
    const owner=readSession(req.headers?.cookie,c.secret,now());
    if(body.action==='guest_config')return {response:{sitekey:c.sitekey,session_active:!!owner}};
    if(body.action==='guest_start'){
      if(owner)return {response:{session_active:true}};
      if(typeof body.challenge_token!=='string'||body.challenge_token.length<1||body.challenge_token.length>2048)
        throw err(422,'ticket_challenge_required','Complete the security check.');
      let proof;
      try{
        const response=await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',signal:AbortSignal.timeout(8000),
          body:new URLSearchParams({secret:c.challengeSecret,response:body.challenge_token})});
        if(!response.ok)throw Error();proof=await response.json();
      }catch(_){throw err(503,'ticket_challenge_unavailable','Security check unavailable. Try again.');}
      if(proof.success!==true||proof.hostname!==new URL(c.origin).hostname||proof.action!=='ticket_guest')
        throw err(403,'ticket_challenge_failed','Security check failed. Please try again.');
      const session=createSession(c.secret,now());res.setHeader('Set-Cookie',session.cookie);
      return {response:{session_active:true}};
    }
    if(!owner)throw err(401,'ticket_guest_expired','Guest session expired. Complete the security check again; previously saved exports may be unavailable.');
    return {owner};
  };
}
module.exports={createGuestAccess,readSession,createSession};
