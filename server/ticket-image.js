'use strict';

const { inflateSync,crc32 } = require('node:zlib');
const jpeg = require('jpeg-js');
const PNG_SIGNATURE = Buffer.from([137,80,78,71,13,10,26,10]);
const MAX_PIXELS = 16_000_000;

// Bounded PNG decoding for standard non-interlaced 8-bit photo/export formats.
// Reject exotic/oversized images rather than weakening perceptual duplicate checks.
function decodePng(bytes) {
  if (!bytes.subarray(0,8).equals(PNG_SIGNATURE)) throw new Error('Invalid PNG.');
  let offset=8,width,height,color,channels,palette=null,exifBuffer=null,alpha=null,ended=false;
  const parts=[];
  while (offset+12<=bytes.length) {
    const length=bytes.readUInt32BE(offset),type=bytes.toString('ascii',offset+4,offset+8);
    if (length>bytes.length-offset-12) throw new Error('Invalid PNG chunk.');
    const data=bytes.subarray(offset+8,offset+8+length);
    if(typeof crc32==='function'&&crc32(bytes.subarray(offset+4,offset+8+length))!==bytes.readUInt32BE(offset+8+length))throw new Error('Invalid PNG checksum.');
    if (type==='IHDR') {
      if (offset!==8||length!==13) throw new Error('Invalid PNG header.');
      width=data.readUInt32BE(0);height=data.readUInt32BE(4);color=data[9];
      channels={0:1,2:3,3:1,4:2,6:4}[color];
      if (data[8]!==8||!channels||data[10]||data[11]||data[12]||!width||!height||width*height>MAX_PIXELS) throw new Error('Unsupported PNG format.');
    } else if (!width) throw new Error('Missing PNG header.');
    else if (type==='PLTE') { if (length<3||length>768||length%3) throw new Error('Invalid PNG palette.');palette=data; }
    else if (type==='tRNS') alpha=data;
    else if (type==='eXIf') exifBuffer=data;
    else if (type==='IDAT') parts.push(data);
    else if (type==='IEND') {if(length!==0)throw new Error('Invalid PNG end.');ended=true;offset+=12;break;}
    else if (/^[A-Z]/.test(type)) throw new Error('Unsupported critical PNG chunk.');
    offset+=length+12;
  }
  if (!ended||offset!==bytes.length||!parts.length||(color===3&&!palette))throw new Error('Incomplete PNG.');
  const stride=width*channels,expected=(stride+1)*height;
  const scan=inflateSync(Buffer.concat(parts),{maxOutputLength:expected});
  if(scan.length!==expected)throw new Error('Invalid PNG scan length.');
  const rgba=Buffer.alloc(width*height*4),prev=Buffer.alloc(stride),row=Buffer.alloc(stride);
  const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
  for(let y=0;y<height;y++){
    const filter=scan[y*(stride+1)];if(filter>4)throw new Error('Invalid PNG filter.');
    for(let x=0;x<stride;x++){
      const a=x>=channels?row[x-channels]:0,b=prev[x],c=x>=channels?prev[x-channels]:0;
      const predictor=filter===0?0:filter===1?a:filter===2?b:filter===3?(a+b)>>1:paeth(a,b,c);
      row[x]=(scan[y*(stride+1)+1+x]+predictor)&255;
    }
    for(let x=0;x<width;x++){
      const i=x*channels,o=(y*width+x)*4;let r,g,b,a=255;
      if(color===0||color===4){r=g=b=row[i];if(color===4)a=row[i+1];else if(alpha?.length===2&&alpha.readUInt16BE(0)===r)a=0;}
      else if(color===3){const idx=row[i];if(idx*3+2>=palette.length)throw new Error('Invalid PNG palette index.');r=palette[idx*3];g=palette[idx*3+1];b=palette[idx*3+2];a=alpha?.[idx]??255;}
      else {r=row[i];g=row[i+1];b=row[i+2];if(color===6)a=row[i+3];else if(alpha?.length===6&&alpha.readUInt16BE(0)===r&&alpha.readUInt16BE(2)===g&&alpha.readUInt16BE(4)===b)a=0;}
      // Composite transparent regions on white, matching a photographed ticket.
      rgba[o]=Math.round((r*a+255*(255-a))/255);rgba[o+1]=Math.round((g*a+255*(255-a))/255);rgba[o+2]=Math.round((b*a+255*(255-a))/255);rgba[o+3]=255;
    }
    row.copy(prev);
  }
  return upright({width,height,data:rgba,exifBuffer});
}
// Read only IFD0 orientation. jpeg-js returns the second NUL of Exif\\0\\0.
function orientation(raw){
  if(!raw)return 1;
  const t=Buffer.from(raw.buffer,raw.byteOffset+(raw[0]===0?1:0),raw.length-(raw[0]===0?1:0));
  if(t.length<10)return 1;
  const order=t.toString('ascii',0,2);
  if(order!=='II'&&order!=='MM')return 1;
  const u16=i=>order==='II'?t.readUInt16LE(i):t.readUInt16BE(i);
  const u32=i=>order==='II'?t.readUInt32LE(i):t.readUInt32BE(i);
  const offset=u32(4);
  if(u16(2)!==42||offset<8||offset+2>t.length)return 1;
  const count=u16(offset);
  for(let n=0,i=offset+2;n<count&&i+12<=t.length;n++,i+=12){
    if(u16(i)===274&&u16(i+2)===3&&u32(i+4)===1){
      const value=u16(i+8);
      return value>=1&&value<=8?value:1;
    }
  }
  return 1;
}
function upright({width:w,height:h,data,exifBuffer}){
  const mode=orientation(exifBuffer);
  if(mode===1)return {width:w,height:h,data};
  const swap=mode>=5,width=swap?h:w,height=swap?w:h;
  const flipX=[2,3,6,7].includes(mode),flipY=[3,4,7,8].includes(mode);
  const pixels=new Uint32Array(data.buffer,data.byteOffset,w*h),out=new Uint32Array(w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const u=swap?y:x,v=swap?x:y;
    out[(flipY?height-1-v:v)*width+(flipX?width-1-u:u)]=pixels[y*w+x];
  }
  return {width,height,data:new Uint8Array(out.buffer)};
}
function decodeTicketImage(bytes,mimeType){
  if(mimeType==='image/png')return decodePng(bytes);
  if(mimeType==='image/jpeg'&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return upright(jpeg.decode(bytes,{useTArray:true,formatAsRGBA:true,maxResolutionInMP:MAX_PIXELS/1_000_000,maxMemoryUsageInMB:256}));
  throw new Error('Unsupported image.');
}
function readableImage(bytes,mimeType){return readablePixels(decodeTicketImage(bytes,mimeType));}
function readablePixels({width,height,data}){
  if(width<240||height<240)return false;
  // Reject effectively blank/washed-out images, not legitimate light paper.
  let min=255,max=0;
  const step=Math.max(1,Math.floor(Math.sqrt(width*height/16000)));
  for(let y=0;y<height;y+=step)for(let x=0;x<width;x+=step){
    const i=(y*width+x)*4,l=(data[i]*299+data[i+1]*587+data[i+2]*114)/1000;
    min=Math.min(min,l);max=Math.max(max,l);
  }
  return max-min>=20;
}
// Decode/re-encode pixels only: removes EXIF/GPS, IPTC, comments and PNG text.
// Bound output dimensions for 8MP+ mobile photos; never pass original metadata.
function sanitizeImage(bytes,mimeType){
  const img=decodeTicketImage(bytes,mimeType);
  if(!readablePixels(img))throw new Error('Unreadable image.');
  const scale=Math.min(1,2800/Math.max(img.width,img.height));
  const width=Math.max(1,Math.round(img.width*scale)),height=Math.max(1,Math.round(img.height*scale));
  const data=Buffer.alloc(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const o=(y*width+x)*4,i=(Math.min(img.height-1,Math.floor((y+.5)/scale))*img.width+Math.min(img.width-1,Math.floor((x+.5)/scale)))*4;
    data[o]=img.data[i];data[o+1]=img.data[i+1];data[o+2]=img.data[i+2];data[o+3]=255;
  }
  const result=Buffer.from(jpeg.encode({width,height,data},85).data);
  if(result.length>2_750_000)throw new Error('Normalized image too large.');
  return result;
}
module.exports={decodeTicketImage,readableImage,sanitizeImage};
