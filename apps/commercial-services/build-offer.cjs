const fs=require('node:fs'),{pathToFileURL}=require('node:url'),path=require('node:path');
const {chromium}=require(process.env.PW);
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
 const page=await browser.newPage({viewport:{width:816,height:1056}});
 await page.goto(pathToFileURL(path.resolve(process.argv[2])).href);
 await page.evaluate(()=>{
  const recipient='contact.watchtowerer@gmail.com';
  const email='mailto:'+recipient+'?subject='+encodeURIComponent('Website audit • quote request')+'&body='+encodeURIComponent('Please send a written quote for the $49 website audit.\nBusiness:\nWebsite:\nContact name:\nReply email:\nWhat visitors should do:\nProblem to check:\nI can authorize this review and will approve a written quote before invoicing.');
  document.querySelector('main').style.cssText='display:block;padding:24px 12px 0';
  document.querySelectorAll('details').forEach(d=>d.remove());
  document.querySelector('.card').innerHTML='<h2>Ask for a written quote</h2><p>Send your business name, website, contact name, reply email and the action a visitor should be able to complete. Include any specific problem you want us to check.</p><a id="request-mail">Email your request ↗</a><div style="font-size:16px;margin:9px 0">'+recipient+'</div><small>No payment is due to request a quote. Approve the scope before invoicing. Use only the separately issued invoice to pay. Never send passwords, card details or private documents.</small>';
  document.getElementById('request-mail').href=email;
  document.querySelector('section p.muted').remove();
  document.querySelector('section').insertAdjacentHTML('beforeend','<div class="example"><b>Example from our own directory</b><br>Mobile search opened a business profile at 390 px, but the coverage link on our developer page returned a 404. We recommended hiding the unavailable link and offering a free download while the endpoint is repaired.</div><p style="font-size:13px">The audit excludes repairs, private systems, live test orders and traffic guarantees.</p>');
 });
 await page.addStyleTag({content:'@page{size:letter;margin:0.43in}body{background:white;font-size:15px}h1{font-size:42px;max-width:640px}header,footer{padding:12px!important}.example{border-left:4px solid #0b795e;padding:12px 15px;background:#edf6f2;font-size:14px}#request-mail{display:inline-block;color:white;background:#075b4f;padding:10px 16px;text-decoration:none;border-radius:8px}#request{padding:19px 23px;margin-top:12px}footer{margin-top:12px;font-size:12px}'});
 const pdf=await page.pdf({path:process.argv[3],scale:0.89,printBackground:true,preferCSSPageSize:true});
 const bytes=pdf.toString('latin1');
 const count=bytes.match(/\/Type\s*\/Page\b/g).length;
 console.log({count,contact:bytes.includes('mailto:contact.watchtowerer@gmail.com')});
 if(count!==1||!bytes.includes('mailto:contact.watchtowerer@gmail.com'))process.exitCode=1;
 }finally{await browser.close()}
})()
