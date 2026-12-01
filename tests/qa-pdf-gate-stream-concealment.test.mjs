/** Regression: active PDF content must not hide behind a bare "stream" token.
 * pdf.js and qpdf read /OpenAction placed after a bare "stream" inside a
 * dictionary; the lexer used to skip it up to the next "endstream" and answer ok.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validatePayrollPdf} from '../supabase/functions/lts-payroll/pdf-security.mjs';
import {validatePayrollPdf as validatePersonalPdf} from '../supabase/functions/lts-driver-documents/pdf-security.mjs';

const PAGES='<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
const PAGE='<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>';
const ACTION='<< /S /JavaScript /JS (app.alert\\(1\\)) >>';
function build(objects,eol='\n'){
  let out='%PDF-1.4'+eol;const offsets=[];
  objects.forEach((body,index)=>{offsets.push(out.length);out+=`${index+1} 0 obj${eol}${body}${eol}endobj${eol}`;});
  const xref=out.length;
  out+=`xref${eol}0 ${objects.length+1}${eol}0000000000 65535 f ${eol}`+
    offsets.map(offset=>String(offset).padStart(10,'0')+' 00000 n '+eol).join('');
  out+=`trailer${eol}<< /Size ${objects.length+1} /Root 1 0 R >>${eol}startxref${eol}${xref}${eol}%%EOF${eol}`;
  return new Uint8Array(Buffer.from(out,'latin1'));
}
const catalog=extra=>`<< /Type /Catalog /Pages 2 0 R ${extra} >>`;
const ok=bytes=>validatePayrollPdf(bytes).ok;

test('legitimate PDFs with real streams are still accepted',()=>{
  const content='BT /F1 12 Tf (Cedolino) Tj ET';
  const stream=(gap,eol)=>`<< /Length ${content.length} >>${gap}stream${eol}${content}${eol}endstream`;
  for(const [gap,eol] of [['\n','\n'],['\r\n','\r\n'],['','\n']]){
    const pdf=build([catalog(''),PAGES,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>',stream(gap,eol)]);
    assert.equal(ok(pdf),true,JSON.stringify({gap,eol}));
  }
});

test('words that merely look active inside a stream or string stay harmless',()=>{
  const inert='/JavaScript << /OpenAction >> stream';
  const pdf=build([catalog('/Title (see /JavaScript and /OpenAction)'),PAGES,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>',
    `<< /Length ${inert.length} >>\nstream\n${inert}\nendstream`]);
  assert.equal(ok(pdf),true);
});

test('plain active content is rejected',()=>{
  assert.equal(ok(build([catalog('/OpenAction '+ACTION),PAGES,PAGE])),false);
});

test('active content hidden after a bare stream token is rejected',()=>{
  assert.equal(ok(build([catalog('/X stream\n/OpenAction '+ACTION+'\nendstream'),PAGES,PAGE])),false);
});

test('bare stream after a nested dictionary or an array is rejected',()=>{
  assert.equal(ok(build([catalog('/X << /Y 1 >> stream\n/OpenAction '+ACTION+'\nendstream'),PAGES,PAGE])),false);
  assert.equal(ok(build([catalog('/X [ 1 2 ] stream\n/OpenAction '+ACTION+'\nendstream'),PAGES,PAGE])),false);
});

test('a stray dictionary close is rejected',()=>{
  assert.equal(ok(build([catalog(''),PAGES,PAGE+' >>'])),false);
  assert.equal(ok(build([catalog(''),PAGES,PAGE+' << /Unclosed 1'])),false);
});

test('additional action and media types are rejected',()=>{
  for(const name of ['GoToE','ImportData','Rendition','Movie','Sound','URI','Named',
    'Thread','Hide','SetOCGState','Trans','GoTo3DView']){
    assert.equal(ok(build([catalog(''),PAGES,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /A << /S /${name} >> >>`])),false,name);
  }
});

test('all production and QA PDF gates stay byte-identical',()=>{
  const payroll=readFileSync(new URL('../supabase/functions/lts-payroll/pdf-security.mjs',import.meta.url),'utf8');
  const personal=readFileSync(new URL('../supabase/functions/lts-driver-documents/pdf-security.mjs',import.meta.url),'utf8');
  const qa=readFileSync(new URL('../supabase/qa/functions/lts-payroll-secure-qa/pdf-security.mjs',import.meta.url),'utf8');
  assert.equal(payroll,personal);
  assert.equal(payroll,qa);
  const hidden=build([catalog('/X stream\n/OpenAction '+ACTION+'\nendstream'),PAGES,PAGE]);
  assert.equal(validatePersonalPdf(hidden).ok,false);
});
