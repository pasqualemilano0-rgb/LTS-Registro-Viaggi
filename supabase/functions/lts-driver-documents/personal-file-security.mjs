/**
 * Admission of driver personal files: PDF, JPEG or PNG only, checked on the
 * real bytes (never on the declared MIME type alone). The extension must agree
 * with the content. PDFs reuse the conservative payroll PDF validator.
 * Pure helper: runs in Supabase Deno Edge and in Node tests.
 */
import {validatePayrollPdf} from './pdf-security.mjs';
export const PERSONAL_MAX_BYTES=8388608;
const BAD='File non valido: carica un PDF, JPG o PNG integro fino a 8 MB.';
const EXT={pdf:'pdf',jpg:'jpg',jpeg:'jpg',png:'png'};
const MIME={pdf:'application/pdf',jpg:'image/jpeg',png:'image/png'};
function extension(name){
 const match=/\.([A-Za-z0-9]{1,5})$/.exec(String(name||''));
 return match?EXT[match[1].toLowerCase()]||null:null;
}
function isJpeg(b){
 if(b[0]!==0xFF||b[1]!==0xD8||b[2]!==0xFF)return false;
 // End-of-image marker must appear near the end (allow small trailing padding).
 for(let i=b.length-2;i>=Math.max(2,b.length-1024);i--)if(b[i]===0xFF&&b[i+1]===0xD9)return true;
 return false;
}
function isPng(b){
 const sig=[0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A];
 if(!sig.every((v,i)=>b[i]===v))return false;
 if(String.fromCharCode(b[12],b[13],b[14],b[15])!=='IHDR')return false;
 const tail=String.fromCharCode(...b.subarray(Math.max(0,b.length-32)));
 return tail.includes('IEND');
}
export function inspectPersonalFile(bytes,filename,declaredType=''){
 if(!ArrayBuffer.isView(bytes)||bytes.BYTES_PER_ELEMENT!==1||
    bytes.byteLength<64||bytes.byteLength>PERSONAL_MAX_BYTES)return {ok:false,reason:BAD};
 const ext=extension(filename);
 if(!ext)return {ok:false,reason:BAD};
 // Android pickers may declare nothing or a generic type: the bytes decide.
 if(declaredType&&declaredType!=='application/octet-stream'&&declaredType!==MIME[ext])return {ok:false,reason:BAD};
 const b=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const ok=ext==='pdf'?validatePayrollPdf(b).ok:ext==='jpg'?isJpeg(b):isPng(b);
 return ok?{ok:true,ext,mime:MIME[ext]}:{ok:false,reason:BAD};
}
