'use strict';
const {retry}=require('./commercial-inquiry');
async function drain(){
  if(!(process.env.RESEND_FROM||process.env.INQUIRY_FROM) || !process.env.RESEND_API_KEY) throw Error('configuration');
  for(let i=0;i<25;i++){
    const status=await retry();
    if(status==='empty') break;
    if(status==='queued') process.exitCode=1;
  }
}
drain().catch(()=>{console.error('Commercial worker unavailable');process.exitCode=1});
