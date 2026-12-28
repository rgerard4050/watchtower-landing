'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {extractTicket}=require('../server/ticket-ocr-adapter');
(async()=>{
  if(process.env.WATCHTOWER_RUN_REAL_TICKET_OCR!=='true'||process.env.WATCHTOWER_TICKET_DOCUMENT_PROVIDER_APPROVED!=='true'){
    console.error('Blocked: explicitly set WATCHTOWER_RUN_REAL_TICKET_OCR=true and approve the document provider after reviewing cost/privacy. No call made.');process.exitCode=2;return;
  }
  const file=process.argv[2],mime={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.pdf':'application/pdf'}[path.extname(file||'').toLowerCase()];
  if(!mime||fs.statSync(file).size>2_750_000)throw Object.assign(Error(),{code:'invalid_document'});
  const result=await extractTicket({bytes:fs.readFileSync(file),mimeType:mime});
  // No raw extraction, receipt amounts, personal information or provider errors logged.
  console.log('PASS: approved real OCR response satisfied the strict ticket schema; line count='+result.extraction.line_items.length);
})().catch(e=>{console.error('FAIL: '+(e.code||'ticket_ocr_failed'));process.exitCode=1;});
