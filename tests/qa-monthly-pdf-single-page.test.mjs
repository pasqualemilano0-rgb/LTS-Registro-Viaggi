import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {emptyState,createTrip,ACTIVE_SERVICES} from '../shared/domain.mjs';
import {generateMonthlyPdf,legibilityFor,reportRows,MIN_PDF_FONT} from '../shared/pdf.mjs';

const services=ACTIVE_SERVICES.map(service=>service.key);
function month(n,{second=false,notes=0}={}){
 let state={...emptyState(),profile:{firstName:'Mario',lastName:'Rossi'},
  tariffs:[{id:'t1',client:'ALFA',city:'SALERNO',cents:123456}]};
 const trips=[];
 for(let i=0;i<n;i++)trips.push(createTrip({id:'trip-'+i,date:`2026-11-${String(1+i%28).padStart(2,'0')}`,
  container:'MSCU'+String(1000000+i*7919).slice(0,7),client:'ALFA',city:'SALERNO',
  services:[services[i%7],services[(i+1)%7]],note:'NOTA PRIVATA',adminNote:i<notes?'NOTA AMMINISTRAZIONE '+i:'',
  ...(second?{secondClient:'BETA SRL',secondCity:'NOLA'}:{})},state));
 return {...state,trips};
}
/** Fake jsPDF: real text is not laid out; the page count follows a rule on the body font. */
function fakePdf(pagesFor){
 const created=[];
 class FakePdf{
  constructor(){created.push(this);this.calls=[];this.pages=1;this.lastAutoTable=null;this.internal={pageSize:{getWidth:()=>210,getHeight:()=>297}};}
  setProperties(){} setFont(){} setFontSize(size){this.size=size;} setTextColor(){} setDrawColor(){}
  setLineWidth(){} line(){} addImage(){} setPage(){} text(){}
  splitTextToSize(text){return String(text).split('\n');}
  getTextWidth(text){return String(text).length*(this.size||9)*0.18;}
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

test('a rendered page that overflows is retried smaller until it is one page',()=>{
 const {FakePdf,created}=fakePdf(size=>size>6?2:1);
 const report=generateMonthlyPdf({state:month(40,{notes:3}),month:'2026-11',logoDataUrl,jsPDF:FakePdf});
 assert.equal(report.pages,1);
 assert.equal(report.singlePage,true);
 assert.ok(report.fontSize<=6&&report.fontSize>=MIN_PDF_FONT,String(report.fontSize));
 assert.ok(created.length>2,'several candidate layouts were rendered and checked');
 const doc=created.at(-1);
 const bodies=doc.calls.filter(call=>call.head[0][0]==='DATA').flatMap(call=>call.body);
 assert.equal(bodies.length,40,'every trip row is in the accepted document');
 assert.deepEqual(bodies.map(row=>row[1]).sort(),reportRows(month(40),'2026-11').map(row=>row[1]).sort());
 assert.equal(doc.calls.filter(call=>/NOTE PER L'AMMINISTRAZIONE/.test(call.head[0][0])).length,1);
});

test('when no single page is physically possible the original multi-page layout keeps every row',()=>{
 const {FakePdf,created}=fakePdf(()=>3);
 const report=generateMonthlyPdf({state:month(60),month:'2026-11',logoDataUrl,jsPDF:FakePdf});
 assert.equal(report.singlePage,false);
 assert.equal(report.pages,3);
 assert.equal(report.fontSize,7.5);
 assert.equal(report.legibility.level,'piu-pagine');
 assert.match(report.legibility.message,/senza omettere/);
 const main=created.at(-1).calls.find(call=>call.head[0][0]==='DATA');
 assert.equal(main.body.length,60);
 assert.equal(main.margin.bottom,15);
});

test('two-column and inline layouts keep every value, and no tariff ever reaches the PDF',()=>{
 const {FakePdf,created}=fakePdf(size=>size>5?2:1);
 const state=month(30,{second:true});
 generateMonthlyPdf({state,month:'2026-11',logoDataUrl,jsPDF:FakePdf});
 const doc=created.at(-1);
 const tables=doc.calls.filter(call=>call.head[0][0]==='DATA');
 const cells=tables.flatMap(call=>call.body).flat().join(' ');
 for(const row of reportRows(state,'2026-11'))for(const cell of row)
  for(const word of cell.split(/\s+/))if(!['1.','2.'].includes(word))assert.ok(cells.includes(word),word);
 if(tables.length===2){
  assert.equal(tables[0].margin.left,11);
  assert.equal(tables[1].margin.right,11);
  assert.ok(tables[1].margin.left>tables[0].margin.left+90,'right column starts after the left one');
 }
 const json=JSON.stringify(doc.calls);
 assert.doesNotMatch(json,/123456|1\.234,56|€|NOTA PRIVATA/);
});

test('small months keep the original single-column look and readable size',()=>{
 const {FakePdf,created}=fakePdf(()=>1);
 const report=generateMonthlyPdf({state:month(8),month:'2026-11',logoDataUrl,jsPDF:FakePdf});
 assert.equal(report.fontSize,9.1);
 assert.equal(report.columns,1);
 assert.equal(report.legibility.level,'standard');
 const main=created.at(-1).calls.find(call=>call.head[0][0]==='DATA');
 assert.deepEqual(Object.values(main.columnStyles).map(style=>style.cellWidth),[20,35,39,49,45]);
 assert.equal(main.headStyles.fillColor,'#e4f4f9');
 assert.equal(main.alternateRowStyles.fillColor,'#f3f6f8');
 assert.equal(main.theme,'plain');
});

test('the app shows the readability notice and the release versions advance together',()=>{
 const app=readFileSync(new URL('../app.mjs',import.meta.url),'utf8');
 assert.match(app,/toast\(pdfReport\.legibility\?\.message\|\|'PDF del mese pronto: aprilo o condividilo\.'\)/);
 assert.match(app,/report\.legibility\?\.message\?el\('small',\{class:'pdf-legibility'\},report\.legibility\.message\):null/);
 const worker=readFileSync(new URL('../sw.js',import.meta.url),'utf8');
 assert.match(worker,/"\/LTS-Registro-Viaggi\/shared\/pdf\.mjs"/);
 assert.match(worker,/20261201-pdf-a4-v1/);
});
