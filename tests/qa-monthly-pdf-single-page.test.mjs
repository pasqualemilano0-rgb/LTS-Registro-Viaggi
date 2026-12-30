import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {emptyState,createTrip,ACTIVE_SERVICES} from '../shared/domain.mjs';
import {generateMonthlyPdf,legibilityFor,reportRows,MIN_PDF_FONT,monthlyPdfFileName} from '../shared/pdf.mjs';

const services=ACTIVE_SERVICES.map(service=>service.key);
const LONG_CLIENT='CONSORZIO INTERPROVINCIALE TRASPORTI E LOGISTICA DEL MEZZOGIORNO S.C.A.R.L.';
function month(n,{second=false,notes=0,long=false}={}){
 let state={...emptyState(),profile:{firstName:'Mario',lastName:'Rossi'},
  tariffs:[{id:'t1',client:'ALFA',city:'SALERNO',cents:123456}]};
 const trips=[];
 for(let i=0;i<n;i++)trips.push(createTrip({id:'trip-'+i,date:`2026-11-${String(1+i%28).padStart(2,'0')}`,
  container:i%9===4?'ND':'MSCU'+String(1000000+i*7919).slice(0,7),client:long&&i%2?LONG_CLIENT:'ALFA',city:i%3?'NAPOLI/SALERNO':'SAN GIUSEPPE VESUVIANO',
  services:[services[i%7],services[(i+1)%7]],note:'NOTA PRIVATA',adminNote:i<notes?'NOTA AMMINISTRAZIONE '+i:'',
  ...(second?{secondClient:'BETA SRL',secondCity:'NOLA'}:{})},state));
 return {...state,trips};
}
/** Fake jsPDF with simple metrics; the page count follows a rule on the body font. */
function fakePdf(pagesFor){
 const created=[];
 class FakePdf{
  constructor(){created.push(this);this.calls=[];this.pages=1;this.lastAutoTable=null;this.size=9;
   this.internal={scaleFactor:72/25.4,pageSize:{getWidth:()=>210,getHeight:()=>297}};}
  setProperties(){} setFont(){} setFontSize(size){this.size=size;} getFontSize(){return this.size;}
  setTextColor(){} setDrawColor(){} setLineWidth(){} line(){} addImage(){} setPage(){} text(){}
  splitTextToSize(text){return String(text).split('\n');}
  getStringUnitWidth(text){return String(text).length*0.55;}
  getTextWidth(text){return this.getStringUnitWidth(text)*this.size/this.internal.scaleFactor;}
  getImageProperties(){return {width:100,height:40};}
  getNumberOfPages(){return this.pages;}
  output(){return new Blob(['pdf']);}
  autoTable(options){
   this.calls.push(options);
   if(options.head[0][0]==='DATA')this.pages=Math.max(this.pages,pagesFor(options.styles.fontSize));
   this.lastAutoTable={finalY:options.startY+options.body.length*3};
  }
 }
 return {FakePdf,created};
}
const logoDataUrl='data:image/png;base64,AA==';
const tripTables=doc=>doc.calls.filter(call=>call.head[0][0]==='DATA');
const sourceWords=state=>new Set(reportRows(state,'2026-11').flat().flatMap(cell=>cell.split(/\s+/)).filter(Boolean));

test('legibility levels describe the physical print limit without removing data',()=>{
 assert.equal(legibilityFor(9.1).level,'standard');
 assert.equal(legibilityFor(7).message,'');
 assert.equal(legibilityFor(6.5).level,'compatto');
 assert.equal(legibilityFor(5.5).level,'minimo');
 assert.equal(legibilityFor(4.4).level,'sotto-soglia');
 assert.match(legibilityFor(4.4).message,/4,4 pt/);
 assert.match(legibilityFor(4.4).message,/ingrandisci/);
 assert.equal(MIN_PDF_FONT,3);
});

test('one full-width table only: equal side margins and widths filling the printable width',()=>{
 for(const n of [8,36,90]){
  const {FakePdf,created}=fakePdf(()=>1);
  const report=generateMonthlyPdf({state:month(n,{second:true,notes:3,long:true}),month:'2026-11',logoDataUrl,jsPDF:FakePdf});
  const tables=tripTables(created.at(-1));
  assert.equal(tables.length,1,n+' trips: a single trip table');
  assert.equal(report.columns,1);
  const [table]=tables;
  assert.equal(table.margin.left,table.margin.right);
  const total=Object.values(table.columnStyles).reduce((sum,style)=>sum+style.cellWidth,0);
  assert.ok(Math.abs(total-(210-2*table.margin.left))<0.01,`${n}: widths fill the page (${total})`);
  assert.equal(table.body.length,n);
 }
});

test('words are never split and pickup markers never end a line',()=>{
 for(const n of [12,40,90]){
  const {FakePdf,created}=fakePdf(()=>1);
  const state=month(n,{second:true,long:true});
  generateMonthlyPdf({state,month:'2026-11',logoDataUrl,jsPDF:FakePdf});
  const [table]=tripTables(created.at(-1));
  const words=sourceWords(state);
  const lines=table.body.flat().flatMap(cell=>cell.split('\n'));
  for(const line of lines){
   assert.doesNotMatch(line,/(^| )[12]\.$/u,'marker at line end: '+line);
   assert.doesNotMatch(line,/^·/u,'separator at line start: '+line);
   for(const token of line.split(' ').map(t=>t.replace(/[·,]$/u,'')).filter(t=>t&&t!=='·'))
    assert.ok(words.has(token),`${n}: fragment "${token}" in "${line}"`);
  }
  const drawn=new Set(lines.flatMap(line=>line.split(' ')).map(t=>t.replace(/[·,]$/u,'')));
  for(const word of words)assert.ok(drawn.has(word),'missing word '+word);
 }
});

test('a rendered page that overflows is retried smaller until it is one page',()=>{
 const {FakePdf,created}=fakePdf(size=>size>6?2:1);
 const report=generateMonthlyPdf({state:month(40,{notes:3}),month:'2026-11',logoDataUrl,jsPDF:FakePdf});
 assert.equal(report.pages,1);
 assert.equal(report.singlePage,true);
 assert.ok(report.fontSize<=6&&report.fontSize>=MIN_PDF_FONT,String(report.fontSize));
 assert.ok(created.length>2,'several candidate layouts were rendered and checked');
 const doc=created.at(-1);
 assert.equal(tripTables(doc)[0].body.length,40,'every trip row is in the accepted document');
 assert.equal(doc.calls.filter(call=>/NOTE PER L'AMMINISTRAZIONE/.test(call.head[0][0])).length,1);
});

test('when no single page is possible the same full-width table continues on more pages',()=>{
 const {FakePdf,created}=fakePdf(()=>3);
 const report=generateMonthlyPdf({state:month(60,{notes:2}),month:'2026-11',logoDataUrl,jsPDF:FakePdf});
 assert.equal(report.singlePage,false);
 assert.equal(report.pages,3);
 assert.equal(report.fontSize,7.5);
 assert.equal(report.legibility.level,'piu-pagine');
 assert.match(report.legibility.message,/senza omettere/);
 const doc=created.at(-1);
 const tables=tripTables(doc);
 assert.equal(tables.length,1);
 assert.equal(tables[0].body.length,60);
 assert.equal(tables[0].margin.bottom,15);
 assert.equal(doc.calls.filter(call=>/NOTE PER L'AMMINISTRAZIONE/.test(call.head[0][0])).length,1,'notes kept');
});

test('no tariff, amount or private note ever reaches the PDF',()=>{
 const {FakePdf,created}=fakePdf(()=>1);
 generateMonthlyPdf({state:month(30,{second:true,notes:4}),month:'2026-11',logoDataUrl,jsPDF:FakePdf});
 assert.doesNotMatch(JSON.stringify(created.at(-1).calls),/123456|1\.234,56|€|NOTA PRIVATA/);
});

test('small months keep the original look: full header, stacked cells, 11 mm margins, 9.1 pt',()=>{
 const {FakePdf,created}=fakePdf(()=>1);
 const report=generateMonthlyPdf({state:month(8,{second:true}),month:'2026-11',logoDataUrl,jsPDF:FakePdf});
 assert.equal(report.fontSize,9.1);
 assert.equal(report.legibility.level,'standard');
 assert.deepEqual([report.layout.compactHeader,report.layout.inline,report.layout.margin],[false,false,11]);
 const [table]=tripTables(created.at(-1));
 assert.match(table.body[0][2],/^1\. .+\n2\. /u,'second pickup stays on its own line');
 assert.equal(table.headStyles.fillColor,'#e4f4f9');
 assert.equal(table.alternateRowStyles.fillColor,'#f3f6f8');
 assert.equal(table.theme,'plain');
});

test('the app shows the readability notice and the release versions advance together',()=>{
 const app=readFileSync(new URL('../app.mjs',import.meta.url),'utf8');
 assert.match(app,/toast\(pdfReport\.legibility\?\.message\|\|'PDF del mese pronto: aprilo o condividilo\.'\)/);
 assert.match(app,/report\.legibility\?\.message\?el\('small',\{class:'pdf-legibility'\},report\.legibility\.message\):null/);
 const worker=readFileSync(new URL('../sw.js',import.meta.url),'utf8');
 assert.match(worker,/"\/LTS-Registro-Viaggi\/shared\/pdf\.mjs"/);
 assert.match(worker,/20261230-suggestions-multipresa-v1/);
});


test('monthly PDF filename uses driver name and selected Italian month',()=>{
 assert.equal(monthlyPdfFileName('Mario Rossi','2026-11'),'MARIO_ROSSI_NOVEMBRE_2026.pdf');
 assert.equal(monthlyPdfFileName("  Anna  D’Angelo / De Luca  ",'2027-01'),'ANNA_D_ANGELO_DE_LUCA_GENNAIO_2027.pdf');
 assert.equal(monthlyPdfFileName('André Rossi','2026-12'),'ANDRÉ_ROSSI_DICEMBRE_2026.pdf');
 assert.equal(monthlyPdfFileName('---','2026-02'),'AUTISTA_FEBBRAIO_2026.pdf');
 assert.throws(()=>monthlyPdfFileName('Mario Rossi','2026-13'),/Mese non valido/);
 const {FakePdf}=fakePdf(()=>1);
 const report=generateMonthlyPdf({state:month(3),month:'2026-11',logoDataUrl,jsPDF:FakePdf});
 assert.equal(report.fileName,'MARIO_ROSSI_NOVEMBRE_2026.pdf');
});
