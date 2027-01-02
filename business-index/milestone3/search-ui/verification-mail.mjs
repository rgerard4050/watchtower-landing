// Private service binding only. No public Worker route or workers.dev hostname.
const inbox='sentinel-ocala-verify@agentmail.to';
const endpoint='https://api.agentmail.to/v0/inboxes/'+encodeURIComponent(inbox)+'/messages/send';
export default {
 async fetch(request,env){
  const deny=()=>new Response(null,{status:503});
  if(request.method!=='POST'||request.url!=='https://directory-contact-transport.internal/send'||
     env.ALLOW_EXTERNAL_DELIVERY!=='true'||!env.AGENTMAIL_SENTINEL_INBOX_KEY)return deny();
  try{
   const {to,business_id,challenge,secret,expires_at}=await request.json();
   const remaining=expires_at-Date.now();
   if(typeof to!=='string'||to.length>254||!/^[-a-z0-9._+]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(to)||
      !/^place-[a-f0-9-]{1,80}$/.test(business_id)||!/^[-a-f0-9]{36}$/.test(challenge)||
      !/^[a-f0-9]{64}$/.test(secret)||!Number.isSafeInteger(expires_at)||remaining<=0||remaining>600000)return deny();
   const text=[
    'Sentinel • Marion County business verification', 'Listing: '+business_id,
    'Enter this one-time code only in the Sentinel owner window where you requested it.',
    challenge+'.'+secret,'Expires '+new Date(expires_at).toISOString()+'.',
    'Never forward this code. If you did not request it, ignore this message.'
   ].join('\n\n');
   const response=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(6500),
    headers:{Authorization:'Bearer '+env.AGENTMAIL_SENTINEL_INBOX_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({to:[to],subject:'Sentinel business verification code',text})});
   if(!response.ok)return deny();
   const receipt=await response.json();
   if(typeof receipt.message_id!=='string'||!receipt.message_id.trim())return deny();
   return Response.json({accepted:true,challenge});
  }catch{return deny()}
 }
};
