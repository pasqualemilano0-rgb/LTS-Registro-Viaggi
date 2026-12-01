/**
 * Monthly PDF Smart AutoFit V2, with the real vendored jsPDF + autoTable, in
 * Chromium (Android Pixel 7) or WebKit (iPhone) — LTS_BROWSER_ENGINE=webkit.
 * Synthetic trips only. For 10, 20, 30, 36, 40, 50, 60, 80 and 100 trips with
 * realistic and with long company names plus administrative notes, and a
 * 36-trip month shaped like a real driver report ("ND" containers, slashed
 * localities, long company names), every PDF must be exactly one A4 page with
 * one full-width trip table, every word of every row and note drawn whole
 * (never split across lines), and all text inside the sheet. An extreme month
 * beyond the physical limit must keep every word and say so.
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
  res.writeHead(200,{'Content-Type':mime['.html']}).end('<!doctype html><meta charset="utf-8"><title>Lazy PDF harness</title>');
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
  if(globalThis.jspdf)throw Error('PDF engine loaded before use');
  const [engine,second,logo]=await Promise.all([P.loadPdfEngine(),P.loadPdfEngine(),P.loadPdfLogo()]);
  if(engine!==second||engine!==globalThis.jspdf.jsPDF)throw Error('PDF engine not shared');
  if(document.querySelectorAll('script[src*="jspdf."]').length!==2)throw Error('Vendor scripts loaded more than once');
  if(typeof new engine().autoTable!=='function')throw Error('AutoTable unavailable');
  class SpyPdf extends globalThis.jspdf.jsPDF{
   constructor(...args){
    super(...args);SpyPdf.last=this;this.drawn=[];
    // jsPDF installs text() on each instance, so wrap the instance method.
    const draw=this.text.bind(this);
    this.text=(value,x,y,options)=>{for(const line of [].concat(value))this.drawn.push({text:String(line),x,y});return draw(value,x,y,options);};
   }
  }
  const services=D.ACTIVE_SERVICES.map(service=>service.key);
  const sets={
   realistico:{clients:['ALFA','MSC LOGISTICA','DE ROSA','FERRERO SPA','SUD CONTAINER SRL','CONSORZIO TRASPORTI CAMPANI','INTERPORTO SUD EUROPA SPA','LOGISTICA INTEGRATA MERIDIONALE S.R.L.'],
    cities:['SALERNO','NAPOLI','NOLA','BATTIPAGLIA','MARCIANISE',"POMIGLIANO D'ARCO",'CASTEL SAN GIORGIO','SAN GIUSEPPE VESUVIANO'],every:9,second:5,services:3},
   lungo:{clients:['CONSORZIO INTERPROVINCIALE TRASPORTI E LOGISTICA DEL MEZZOGIORNO S.C.A.R.L.','INTERNATIONAL CONTAINER TERMINAL SERVICES MEDITERRANEAN','LOGISTICA INTEGRATA MERIDIONALE S.R.L.','ALFA','AGROALIMENTARE CAMPANA SOCIETÀ COOPERATIVA AGRICOLA'],
    cities:['SAN GIUSEPPE VESUVIANO','CASTELLAMMARE DI STABIA',"SANT'ANTONIO ABATE","POMIGLIANO D'ARCO",'MONTECORVINO PUGLIANO'],every:4,second:3,services:3},
   riferimento:{clients:['ROSSI MANGIMI SPA','AZIONE FERENTINO - CENTRO LOGISTICO','DE SANTIS AGROALIMENTARE S.P.A','LOGISTICA DUE EUROPE 5.3','LEONARDI S.P.A. GROTTAGLIE','NAPOLETANA LOGISTICA SRL','PRIORE SRL','LAVORATO PORTO','ALTERNA ITALIA SRL UNIPERSONALE','ANTONIO TAMMARO GROUP SRL'],
    cities:['NOLA','FERENTINO (FR)','FLUMERI','MADDALONI','GROTTAGLIE','CASTEL SAN GIORGIO','FRIGENTO','NAPOLI/SALERNO','MORRA DE SANCTIS','AREA SVILUPPO INDUSTRIALE TEVEROLA'],every:17,second:0,services:1},
   // Beyond the physical limit: every trip with two pickups, three services, long notes on one trip in three.
   estremo:{clients:['LOGISTICA INTEGRATA MERIDIONALE S.R.L.','CONSORZIO TRASPORTI CAMPANI','INTERPORTO SUD EUROPA SPA','SUD CONTAINER SRL'],
    cities:['SAN GIUSEPPE VESUVIANO',"POMIGLIANO D'ARCO",'BATTIPAGLIA','CASTEL SAN GIORGIO','MARCIANISE'],every:3,second:1,services:3,full:true},
  };
  const notes=['ATTESA 2 ORE AL CANCELLO',"CONTAINER CONSEGNATO CON SIGILLO SOSTITUITO, VERBALE FIRMATO DAL MAGAZZINIERE DI TURNO E FOTO INVIATE ALL'UFFICIO OPERATIVO. RICHIESTO RIMBORSO PEDAGGIO EXTRA PER DEVIAZIONE.",'RITIRO DOCUMENTI DOGANALI PRESSO LO SPEDIZIONIERE PRIMA DELLO SCARICO'];
  const cases=[...['realistico','lungo'].flatMap(mode=>[10,20,30,36,40,50,60,80,100].map(n=>[mode,n])),['riferimento',36],['estremo',100]];
  const out=[];
  for(const [mode,n] of cases){
   const set=sets[mode];
   let state={...D.emptyState(),profile:{firstName:'Pasquale Mario',lastName:'Rossi Esposito'}};
   const trips=[];
   for(let i=0;i<n;i++){
    const input={id:`${mode}-${n}-${i}`,date:`2026-11-${String(1+i%30).padStart(2,'0')}`,
     container:mode==='riferimento'&&i%9===4?'ND':'MSCU'+String(1000000+i*7919).slice(0,7),
     client:set.clients[i%set.clients.length],city:set.cities[i%set.cities.length],
     services:set.full?[services[i%7],services[(i+2)%7],services[(i+4)%7]]:services.slice(0,i%(set.services+1)).map((_,k)=>services[(i+k)%7]),
     note:'NOTA PRIVATA '+i,adminNote:i%set.every===(set.full?0:1)?notes[set.full?1:i%3]+' #'+i:''};
    if(set.second&&i%set.second===0){input.secondClient=set.clients[(i+2)%set.clients.length];input.secondCity=set.cities[(i+3)%set.cities.length];}
    trips.push(D.createTrip(input,state));
   }
   state={...state,trips};
   const report=P.generateMonthlyPdf({state,month:'2026-11',logoDataUrl:logo,jsPDF:SpyPdf});
   const doc=SpyPdf.last;
   const raw=new TextDecoder('latin1').decode(new Uint8Array(await report.blob.arrayBuffer()));
   const lines=doc.drawn.map(item=>item.text);
   const tokens=new Set(lines.flatMap(line=>line.split(/\s+/)).flatMap(token=>[token,token.replace(/[·,]$/u,'')]));
   const words=new Set();
   for(const row of P.reportRows(state,'2026-11'))for(const cell of row)for(const word of String(cell).split(/\s+/))if(word&&!['1.','2.','—'].includes(word))words.add(word);
   for(const trip of trips.filter(trip=>trip.adminNote))for(const word of trip.adminNote.split(/\s+/))words.add(word);
   out.push({mode,n,pages:report.pages,singlePage:report.singlePage,fontSize:report.fontSize,layout:report.layout,
    legibility:report.legibility,tripCount:report.tripCount,docPages:doc.getNumberOfPages(),
    width:doc.internal.pageSize.getWidth(),height:doc.internal.pageSize.getHeight(),
    pageObjects:(raw.match(/\/Type \/Page\b/g)||[]).length,a4MediaBox:/\/MediaBox \[0 0 595\.(?:28|279\d*) 841\.(?:89|889\d*)\]/.test(raw),
    headerRows:lines.filter(line=>line==='DATA').length,
    fragmented:[...words].filter(word=>!tokens.has(word)).slice(0,5),
    danglingMarker:lines.filter(line=>/(^| )[12]\.$/u.test(line)).length,
    outside:doc.drawn.filter(item=>!(item.x>=5&&item.x<=205&&item.y>=5&&item.y<=292)).length,
    privateLeak:lines.some(line=>line.includes('NOTA PRIVATA')),countLine:lines.some(line=>line.includes('Viaggi: '+n)),
    footer:lines.includes(`Pagina 1 / ${report.pages}`)});
  }
  return out;
 });
 for(const result of results){
  const label=`${result.mode} ${result.n}`;
  // Common to every month: whole words, nothing outside the sheet, privacy, counts.
  assert.deepEqual(result.fragmented,[],label+': every row and note word drawn whole');
  assert.equal(result.danglingMarker,0,label+': no pickup marker alone at a line end');
  assert.equal(result.outside,0,label+': no text outside the printable sheet');
  assert.equal(result.privateLeak,false,label+': private notes stay out');
  assert.equal(result.countLine,true,label+': monthly trip count');
  assert.equal(result.footer,true,label+': page footer');
  assert.equal(result.tripCount,result.n,label);
  assert.ok(Math.abs(result.width-210)<0.01&&Math.abs(result.height-297)<0.01,label+': A4 portrait');
  assert.equal(result.a4MediaBox,true,label+': A4 MediaBox');
  assert.equal(result.docPages,result.pages,label);
  assert.equal(result.pageObjects,result.pages,label);
  // One full-width trip table: its header appears once, or once per page it spans.
  assert.ok(result.singlePage?result.headerRows===1:result.headerRows>=1&&result.headerRows<=result.pages,label+': one full-width trip table');
  if(result.mode==='estremo'){
   // Physically impossible at 3 pt or more in one table: continues, says so, omits nothing.
   if(!result.singlePage)assert.match(result.legibility.message,/senza omettere/);
   console.log(`  ${label}: ${result.pages} page(s), ${result.fontSize} pt, ${result.legibility.level} (physical limit, all data kept)`);
   continue;
  }
  assert.equal(result.pages,1,label+': exactly one page');
  assert.equal(result.singlePage,true,label);
  assert.ok(result.fontSize>=3,label+': font above the hard floor');
  if(result.fontSize<7)assert.ok(result.legibility.message.length>0,label+': small type is signalled');
  else assert.equal(result.legibility.level,'standard',label);
  console.log(`  ${label}: 1 page A4, ${result.fontSize} pt, margin ${result.layout.margin} mm, ${result.layout.inline?'inline':'stacked'}, ${result.legibility.level}`);
 }
 // Small months keep the original look at full size.
 assert.deepEqual(results.filter(r=>r.n===10).map(r=>[r.fontSize,r.layout.compactHeader,r.layout.inline]),[[9.1,false,false],[9.1,false,false]]);
 // The 36-trip reference-shaped month stays comfortably readable in one table.
 assert.ok(results.find(r=>r.mode==='riferimento').fontSize>=7,'reference month at or above 7 pt');
 assert.deepEqual(errors,[]);
 console.log(`PASS ${engine} monthly PDF AutoFit: ${results.length} datasets (10-100 trips), one table, no split words, text inside the sheet`);
}finally{
 await browser?.close();
 await new Promise(ok=>server.close(ok));
}
