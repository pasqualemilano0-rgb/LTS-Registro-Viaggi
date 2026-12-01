/**
 * Conservative PDF admission gate for private LTS payroll uploads.
 *
 * Defense in depth, NOT a complete PDF parser, sanitizer or malware scanner.
 * Embedded actions in complex encodings can evade a lightweight lexer.
 * Reject compressed object streams (/ObjStm) until inspected by a real parser
 * in an isolated, audited scanning pipeline. File stays a private draft.
 *
 * This pure helper runs in both Supabase Deno Edge and Node test suites.
 */
const MAX_PDF_BYTES=8388608;
const ACTIVE_PDF_NAMES=new Set([
 'JavaScript','JS','OpenAction','AA','Launch','EmbeddedFile','EmbeddedFiles',
 'EF','Filespec','RichMedia','XFA','SubmitForm','GoToR','ObjStm','Encrypt',
 // Further action/media types that no payslip or personal scan needs.
 'GoToE','ImportData','Rendition','Movie','Sound','URI','Named','Thread',
 'Hide','SetOCGState','Trans','GoTo3DView'
]);
// /AcroForm is intentionally NOT blocked: signed PDFs can contain a form's
// /Sig and /ByteRange objects without any executable action.
const BAD='Documento PDF non valido o con contenuti attivi non consentiti.';
const isWhite=code=>code===0||code===9||code===10||code===12||code===13||code===32;
const isDelimiter=code=>code===40||code===41||code===60||code===62||
 code===91||code===93||code===123||code===125||code===47||code===37;
const isBoundary=code=>Number.isNaN(code)||isWhite(code)||isDelimiter(code);

/**
 * Inspect syntax names but not text, comments, signature hex strings or stream
 * contents. Searching raw binary directly produces false positives for scans
 * and signed PDFs that contain harmless words like "/JavaScript".
 * This lexer is deliberately NOT a substitute for a full grammar parser.
 */
function hasUnsafeSyntax(raw){
 let i=0,depth=0; // depth = open "<<" dictionaries, tracked outside strings and streams
 while(i<raw.length){
  const code=raw.charCodeAt(i);
  if(code===37){ // % comment
   while(i<raw.length&&raw[i]!=='\r'&&raw[i]!=='\n')i++;
   continue;
  }
  if(code===40){ // (...) text string, escaped parens and nested strings
   let depth=1;i++;
   while(i<raw.length&&depth){
    const ch=raw.charCodeAt(i++);
    if(ch===92){i++;continue;} // \ escapes the next source character
    if(ch===40)depth++;
    else if(ch===41)depth--;
   }
   if(depth)return true; // malformed/unclosed string: reject
   continue;
  }
  if(code===60){ // << dictionary open, or <hex> (e.g. signature)
   if(raw[i+1]==='<'){depth++;i+=2;continue;}
   const close=raw.indexOf('>',i+1);
   if(close===-1)return true;
   i=close+1;continue;
  }
  if(code===62&&raw.charCodeAt(i+1)===62){ // >> dictionary close
   if(--depth<0)return true; // stray ">>": no real structure, fail closed
   i+=2;continue;
  }
  if(code===47){ // /Name token, PDF #xx escapes are valid in names
   const start=++i;
   while(i<raw.length&&!isBoundary(raw.charCodeAt(i)))i++;
   const token=raw.slice(start,i).replace(/#([\da-fA-F]{2})/g,(_,hex)=>
    String.fromCharCode(Number.parseInt(hex,16)));
   if(ACTIVE_PDF_NAMES.has(token))return true;
   continue;
  }
  if(raw.startsWith('stream',i)&&isBoundary(raw.charCodeAt(i-1))){ // stream EOL
   let start=i+6;
   while(raw[start]===' '||raw[start]==='\t')start++;
   if(raw[start]==='\r')start++;
   if(raw[start]==='\n')start++;
   else if(raw[start-1]!=='\r'){i++;continue;}
   // The keyword is valid only straight after the ">>" that closes an object's
   // own top-level dictionary. A bare "stream" token elsewhere (inside a
   // dictionary or after a nested one) is NOT a stream to lenient readers such
   // as pdf.js or qpdf, yet would make this lexer skip everything up to the next
   // "endstream" and hide active names placed there. Fail closed instead.
   let back=i-1;
   while(back>=0&&isWhite(raw.charCodeAt(back)))back--;
   if(depth!==0||raw[back]!=='>'||raw[back-1]!=='>')return true;
   let end=raw.indexOf('endstream',start);
   while(end>=0&&!isBoundary(raw.charCodeAt(end+9)))
    end=raw.indexOf('endstream',end+1);
   if(end===-1)return true; // malformed stream, fail closed
   i=end+9;continue;
  }
  i++;
 }
 // A real PDF dictionary must close outside strings, comments and streams.
 // Failing closed also prevents later tokens from being reinterpreted by a
 // more tolerant parser under a structure this lightweight lexer did not see.
 return depth!==0;
}
export function validatePayrollPdf(data){
 if(!ArrayBuffer.isView(data)||data.BYTES_PER_ELEMENT!==1||
    data.byteLength<48||data.byteLength>MAX_PDF_BYTES)
  return {ok:false,reason:BAD};

 // Latin-1 keeps one code unit per input byte, including high-bit stream data.
 const raw=new TextDecoder('latin1').decode(data);
 if(!/^%PDF-(?:1\.[0-7]|2\.0)(?:\r\n|\r|\n)/.test(raw.slice(0,16)))
  return {ok:false,reason:BAD};
 if(!/\b\d+\s+\d+\s+obj\b/.test(raw))
  return {ok:false,reason:BAD};

 // Last revision must terminate with a valid xref pointer and final EOF.
 const tail=raw.slice(-4096);
 const match=/\bstartxref\s+(\d+)\s+%%EOF[ \t\r\n\f]*$/.exec(tail);
 if(!match)return {ok:false,reason:BAD};
 const offset=Number(match[1]);
 if(!Number.isSafeInteger(offset)||offset<9||offset>=data.byteLength)
  return {ok:false,reason:BAD};
 const target=raw.slice(offset,offset+64);
 if(!/^(?:xref\b|\d+\s+\d+\s+obj\b)/.test(target))
  return {ok:false,reason:BAD};

 if(hasUnsafeSyntax(raw))return {ok:false,reason:BAD};
 return {ok:true};
}
