/**
 * Monthly PDF on one A4 page, with the real vendored jsPDF + autoTable, in
 * Chromium (Android Pixel 7) or WebKit (iPhone) — LTS_BROWSER_ENGINE=webkit.
 * Synthetic trips only. For 10, 20, 31, 50, 60 and 100 trips (typical data)
 * and a worst case (second pickup, three services, long administrative notes
 * on every third trip), every PDF must be exactly one A4 page, every word of
 * every row and note must be drawn, and all text must stay inside the sheet.
 */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,sep,extname} from 'node:path';
import {createRequire} from 'node:module';

const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const prefix='/LTS-Registro-Viaggi/';
const require=createRequire(import.meta.url);
const runner=process.env.LTS_BROWSER_PLAYWRIGHT;
const playwright=require(runner?runner+'/node_modules/playwright':'playwright');
const engine=process.env.LTS_BROWSER_ENGINE==='webkit'?'webkit':'chromium';
const mime={'.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.png':'image/png','.html':'text/html; charset=utf-8'};
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1');
 if(url.pathname===prefix+'__pdf-harness.html'){
  res.writeHead(200,{'Content-Type':mime['.html']}).end('<!doctype html><meta charset="utf-8">'+
   '<script src="'+prefix+'assets/vendor/jspdf.umd.min.js"></script><script src="'+prefix+'assets/vendor/jspdf.plugin.autotable.min.js"></script>');
  return;
 }
 if(!url.pathname.startsWith(prefix)){res.writeHead(404).end();return;}
 const file=resolve(root,decodeURIComponent(url.pathname.slice(prefix.length)));
 if(!file.startsWith(root+sep)){res.writeHead(403).end();return;}
 try{res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream'}).end(await readFile(file));}
 catch{res.writeHead(404).end();}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{
 browser=await playwright[engine].launch(engine==='webkit'?{headless:true}:{headless:true,args:['--no-sandbox']});
 const page=await browser.newPage(engine==='webkit'?playwright.devices['iPhone 13']:playwright.devices['Pixel 7']);
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.route(url=>!url.href.startsWith(origin),route=>route.abort());
 await page.goto(origin+prefix+'__pdf-harness.html');
 const results=await page.evaluate(async()=>{
  const D=await import('/LTS-Registro-Viaggi/shared/domain.mjs');
  const P=await import('/LTS-Registro-Viaggi/shared/pdf.mjs');
  const logo=await P.loadPdfLogo();
  class SpyPdf extends globalThis.jspdf.jsPDF{
   constructor(...args){
    super(...args);SpyPdf.last=this;this.drawn=[];
    // jsPDF installs text() on each instance, so wrap the instance method.
    const draw=this.text.bind(this);
    this.text=(value,x,y,options)=>{this.drawn.push({text:[].concat(value).join(' '),x,y});return draw(value,x,y,options);};
   }
  }
  const clients=['ALFA','MSC LOGISTICA','CONSORZIO TRASPORTI CAMPANI','SUD CONTAINER SRL','LOGISTICA INTEGRATA MERIDIONALE S.R.L.','FERRERO SPA','DE ROSA','INTERPORTO SUD EUROPA SPA'];
  const cities=['SALERNO','NAPOLI','NOLA','SAN GIUSEPPE VESUVIANO',"POMIGLIANO D'ARCO",'BATTIPAGLIA','CASTEL SAN GIORGIO','MARCIANISE'];
  const services=D.ACTIVE_SERVICES.map(service=>service.key);
  const longNote="CONTAINER CONSEGNATO CON SIGILLO SOSTITUITO, VERBALE FIRMATO DAL MAGAZZINIERE DI TURNO E FOTO INVIATE ALL'UFFICIO OPERATIVO. RICHIESTO RIMBORSO PEDAGGIO EXTRA PER DEVIAZIONE.";
  const cases=[...[10,20,31,50,60,100].map(n=>['tipico',n]),['peggiore',100]];
  const out=[];
  for(const [mode,n] of cases){
   const worst=mode==='peggiore';
   let state={...D.emptyState(),profile:{firstName:'Pasquale Mario',lastName:'Rossi Esposito'}};
   const trips=[];
   for(let i=0;i<n;i++){
    const input={id:`${mode}-${n}-${i}`,date:`2026-11-${String(1+i%28).padStart(2,'0')}`,
     container:'MSCU'+String(1000000+i*7919).slice(0,7),
     client:clients[(worst?4:0)+i%(worst?4:8)],city:cities[(worst?3:0)+i%(worst?5:8)],
     services:worst?[services[i%7],services[(i+2)%7],services[(i+4)%7]]:services.slice(0,i%3).map((_,k)=>services[(i+k)%7]),
     note:'NOTA PRIVATA '+i,adminNote:(worst?i%3===0:i%10===0)?(worst?longNote:'ATTESA 2 ORE AL CANCELLO')+' #'+i:''};
    if(worst||i%5===0){input.secondClient=clients[(i+3)%8];input.secondCity=cities[(i+5)%8];}
    trips.push(D.createTrip(input,state));
   }
   state={...state,trips};
   const report=P.generateMonthlyPdf({state,month:'2026-11',logoDataUrl:logo,jsPDF:SpyPdf});
   const doc=SpyPdf.last;
   const raw=new TextDecoder('latin1').decode(new Uint8Array(await report.blob.arrayBuffer()));
   const drawn=doc.drawn.map(item=>item.text).join(' ').replace(/\s+/g,' ');
   const words=new Set();
   for(const row of P.reportRows(state,'2026-11'))for(const cell of row)for(const word of String(cell).split(/\s+/))if(word&&!['1.','2.','—'].includes(word))words.add(word);
   const notes=trips.filter(trip=>trip.adminNote);
   for(const trip of notes)for(const word of trip.adminNote.split(/\s+/))words.add(word);
   const tokens=drawn.split(' ');
   out.push({mode,n,pages:report.pages,singlePage:report.singlePage,fontSize:report.fontSize,columns:report.columns,
    legibility:report.legibility,tripCount:report.tripCount,docPages:doc.getNumberOfPages(),
    width:doc.internal.pageSize.getWidth(),height:doc.internal.pageSize.getHeight(),
    pageObjects:(raw.match(/\/Type \/Page\b/g)||[]).length,a4MediaBox:/\/MediaBox \[0 0 595\.(?:28|279\d*) 841\.(?:89|889\d*)\]/.test(raw),
    missing:[...words].filter(word=>!drawn.includes(word)).slice(0,5),
    containerMismatch:trips.filter(trip=>tokens.filter(token=>token===trip.container).length!==(trip.adminNote?2:1)).length,
    outside:doc.drawn.filter(item=>!(item.x>=5&&item.x<=205&&item.y>=5&&item.y<=292)).length,
    privateLeak:drawn.includes('NOTA PRIVATA'),countLine:drawn.includes('Viaggi: '+n),footer:drawn.includes('Pagina 1 / 1')});
  }
  return out;
 });
 for(const result of results){
  const label=`${result.mode} ${result.n}`;
  assert.equal(result.pages,1,label+': exactly one page');
  assert.equal(result.docPages,1,label);
  assert.equal(result.pageObjects,1,label+': one /Type /Page object');
  assert.equal(result.singlePage,true,label);
  assert.ok(Math.abs(result.width-210)<0.01,label+': A4 width');
  assert.ok(Math.abs(result.height-297)<0.01,label+': A4 height');
  assert.equal(result.a4MediaBox,true,label+': A4 MediaBox');
  assert.deepEqual(result.missing,[],label+': every row and note word is drawn');
  assert.equal(result.containerMismatch,0,label+': every trip row is present exactly once');
  assert.equal(result.outside,0,label+': no text outside the printable sheet');
  assert.equal(result.privateLeak,false,label+': private notes stay out');
  assert.equal(result.countLine,true,label+': monthly trip count');
  assert.equal(result.footer,true,label+': Pagina 1 / 1');
  assert.equal(result.tripCount,result.n,label);
  assert.ok(result.fontSize>=3,label+': font above the hard floor');
  if(result.fontSize<7)assert.ok(result.legibility.message.length>0,label+': small type is signalled');
  else assert.equal(result.legibility.level,'standard',label);
  console.log(`  ${label}: 1 page A4, ${result.fontSize} pt, ${result.columns} col, ${result.legibility.level}`);
 }
 // Small months keep the original single-column look at full size.
 assert.deepEqual(results.filter(r=>r.n<=20&&r.mode==='tipico').map(r=>[r.fontSize,r.columns]),[[9.1,1],[9.1,1]]);
 assert.deepEqual(errors,[]);
 console.log(`PASS ${engine} monthly PDF: 7 datasets (10-100 trips) on one A4 page, all data drawn, text inside the sheet`);
}finally{
 await browser?.close();
 await new Promise(ok=>server.close(ok));
}
