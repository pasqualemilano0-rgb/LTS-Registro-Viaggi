/* LTS Admin Control Center V1.0 (Fase A): pagine interne. Solo lettura del DOM già autorizzato; nessuna API, sessione o archiviazione. */
const dashboard=document.getElementById('dashboard'),bar=document.getElementById('workspace-bar');
const $=q=>dashboard.querySelector(q),$$=q=>[...dashboard.querySelectorAll(q)];
const txt=e=>e?[...e.childNodes].map(n=>n.textContent.trim()).filter(Boolean).join(' · '):'';
const count=q=>String($$(q).length);
const loaded=(q,fail)=>{const box=$(q);return Boolean(box?.children.length)&&!(fail&&fail.test(box.textContent));};
const NA='Non disponibile';
const pairs=(row,list)=>list.map(([label,q])=>[label,txt(row.querySelector(q))]);
const tripFields=row=>[...[...row.cells].filter(c=>c.dataset.label&&c.dataset.label!=='Altri dettagli').map(c=>[c.dataset.label,txt(c)]),
  ...[...row.querySelectorAll('.report-row-details p')].map(p=>{const k=p.querySelector('strong')?.textContent||'';return [k.replace(/:\s*$/,''),p.textContent.slice(k.length).trim()];})];
const severity={critical:'Alta',danger:'Alta',warning:'Da verificare',info:'Informativa'};
const svcTime=()=>($('#customer-overview-sync-status')?.textContent.match(/alle (\d{1,2}[:.]\d{2})/)||[])[1];
const status=id=>{const v=$(id)?.textContent.trim();return v&&v!=='—'?v:'';};

const PAGES={
  trips:{act:['Report PDF / Excel','#exports-tab'],card:'.report-register',rows:'.report-register tbody tr',
    title:r=>'Viaggio '+(txt(r.querySelector('[data-label="Container"]'))||''),fields:tripFields,open:['Apri dettagli','details>summary']},
  customers:{act:['+ Nuovo cliente','.customer-directory-heading-actions .primary'],card:'#customer-overview-list',rows:'#customer-overview-list>article',
    title:r=>txt(r.querySelector('.customer-directory-site-name')),
    fields:r=>pairs(r,[['Località','.customer-directory-city'],['Indirizzo','.customer-directory-address'],['Stato','.customer-directory-chip']]),
    open:['Imposta compenso','.customer-directory-set-rate']},
  drivers:{act:['+ Invita autista','#invite-first'],card:'.main-grid>.main-column',rows:'#roster>article',
    title:r=>txt(r.querySelector('.driver-name')),fields:r=>[['Ruolo','Autista'],...pairs(r,[['Telefono','.driver-phone'],['Stato','.status']])],
    open:['Apri dati e viaggi','.driver-actions .primary']},
  rates:{act:['+ Nuova tariffa','#company-rates-form input,#company-rates-form select'],kpis:()=>{const ok=loaded('#company-rates-list',/non riuscito/i),ex=loaded('#company-extra-list');
    const due=$('#company-sites-count')?.textContent.match(/(\d+) ancora da tariffare/);
    return [['Tariffe clienti',ok?count('.company-rate-row'):NA,'Catalogo corrente'],['Servizi extra',ex?count('form.company-extra-row'):NA,'Tariffario unico'],
      ['Da completare',due?due[1]:NA,'Sedi senza compenso'],['Richieste Maps',$('#maps-approvals-count')?.textContent.trim()||NA,'Da approvare']];}},
  payroll:{act:['+ Carica documento','#upload-form select,#upload-form input'],kpis:()=>{const ok=loaded('#documents');
    const n=q=>ok?count(q):NA;return [['Documenti',n('.document-row'),'Nella selezione'],['Pubblicati',n('.document-row .status.published'),'Disponibili agli interessati'],
      ['Bozze',n('.document-row .status.draft'),'Non condivise'],['Revocati',n('.document-row .status.archived'),'PDF disabilitato']];}},
  analysis:{act:['Esporta report','#exports-tab']},
  alerts:{card:'.pro-alerts-panel',rows:'#pro-alerts>.pro-alert-item',
    title:r=>txt(r.querySelector('strong')),fields:r=>[['Riferimento',txt(r.querySelector('small'))],['Priorità',severity[r.dataset.severity]||'Da verificare'],['Origine','Registro viaggi'],['Stato','Aperta']],
    open:['Apri nella fonte','']},
  security:{kpis:()=>{const ok=$('#security-center-details')&&!$('#security-center-details').hidden;
    const v=(id,h)=>[ $(id)?.previousElementSibling?.textContent.trim()||'',ok&&status(id)||NA,h];
    return [v('#security-count-installations','Dispositivi registrati'),v('#security-count-sessions','Verificate dal backend'),
      v('#security-count-suspicious','Richieste bloccate'),v('#security-count-replays','Protezione anti-replay')];}},
  status:{act:['Aggiorna stato','#admin-status-refresh'],kpis:()=>[['Registro',status('#admin-status-monitor')||'Non verificato','Monitor servizi'],
    ['Clienti',svcTime()?'Sync '+svcTime():'Non verificato','Catalogo condiviso'],['Planning','Da collegare','App separata'],['Piazzale','Non attivo','Modulo in sviluppo']],
    fill:()=>{const t=status('#admin-status-time'),m=status('#admin-status-monitor'),c=svcTime();
      return {'#svc-reg-time':t||'Non verificato','#svc-reg-state':m||'Non verificato','#svc-cat-time':c?'Oggi '+c:'Non verificato','#svc-cat-state':c?'Aggiornato':'Non verificato'};}}
};

if(dashboard&&bar){
  const action=Object.assign(document.createElement('button'),{type:'button',id:'admin-page-action',className:'button primary',hidden:true});
  bar.querySelector('.workspace-tools')?.prepend(action);
  const kpis=Object.assign(document.createElement('section'),{id:'admin-page-kpis',hidden:true});
  kpis.setAttribute('aria-label','Indicatori della sezione');bar.after(kpis);
  const detail=Object.assign(document.createElement('aside'),{id:'admin-page-detail',className:'surface',hidden:true});
  detail.setAttribute('aria-live','polite');detail.setAttribute('aria-labelledby','admin-page-detail-title');
  const own=[action,kpis,detail];
  let page=null,selected=null,timer=0;
  const key=()=>dashboard.dataset.shell==='status'?'status':dashboard.dataset.homeSection==='customers'?'customers':dashboard.dataset.view;
  function kpiCards(list){
    const sig=JSON.stringify(list);if(kpis.dataset.sig===sig)return;kpis.dataset.sig=sig;
    kpis.replaceChildren(...list.map(([label,value,hint])=>{const c=document.createElement('div');c.className='a1-kpi';
      for(const [tag,text] of [['span',label],['strong',value],['small',hint]])c.append(Object.assign(document.createElement(tag),{textContent:text}));
      if(/^(Non |Da collegare)/.test(value))c.dataset.state='na';return c;}));
  }
  function showDetail(row){
    selected=row;for(const r of $$('[data-a1-row][aria-current]'))if(r!==row)r.removeAttribute('aria-current');
    if(!row){detail.hidden=true;detail.replaceChildren();return;}
    row.setAttribute('aria-current','true');
    const h=Object.assign(document.createElement('h2'),{id:'admin-page-detail-title',textContent:page.title(row)||'Dettaglio'}),dl=document.createElement('dl');
    for(const [k,v] of page.fields(row))if(k&&v){const d=document.createElement('div');d.append(Object.assign(document.createElement('dt'),{textContent:k}),Object.assign(document.createElement('dd'),{textContent:v}));dl.append(d);}
    const parts=[h,dl],[label,q]=page.open||[];const target=q?row.querySelector(q):page.open?row:null;
    if(target){const b=Object.assign(document.createElement('button'),{type:'button',className:'button primary',textContent:label,disabled:Boolean(target.disabled)});
      b.addEventListener('click',()=>{if(target.isConnected&&selected===row)target.click();});parts.push(b);}
    detail.replaceChildren(...parts);detail.hidden=false;
  }
  function render(){
    timer=0;
    if(dashboard.hidden||dashboard.inert){page=null;action.hidden=kpis.hidden=true;kpis.replaceChildren();delete kpis.dataset.sig;showDetail(null);detail.remove();return;}
    const name=key(),next=PAGES[name]||null;
    if(next!==page){page=next;showDetail(null);for(const m of $$('[data-a1-master]'))delete m.dataset.a1Master;for(const m of $$('[data-a1-main]'))delete m.dataset.a1Main;}
    dashboard.dataset.a1Page=name||'';
    action.hidden=!page?.act;if(page?.act)action.textContent=page.act[0];
    if(page?.kpis){kpiCards(page.kpis());kpis.hidden=false;}else{kpis.hidden=true;}
    for(const [q,v] of Object.entries(page?.fill?.()||{})){const e=$(q);if(e&&e.textContent!==v){e.textContent=v;e.dataset.tone=/superato|aggiornato/i.test(v)?'ok':/anomalia/i.test(v)?'bad':'';}}
    const card=page?.card&&$(page.card);
    if(!card){detail.remove();showDetail(null);return;}
    if(detail.previousElementSibling!==card)card.after(detail);
    card.dataset.a1Main='';card.parentElement.dataset.a1Master='';
    const rows=$$(page.rows);
    for(const r of rows)if(!r.hasAttribute('data-a1-row')){r.dataset.a1Row='';if(!r.matches('button'))r.tabIndex=0;}
    showDetail(rows.includes(selected)?selected:rows[0]||null);
  }
  const later=()=>{if(!timer)timer=setTimeout(render,0);};
  new MutationObserver(records=>{
    if(records.some(r=>!own.some(n=>n.contains(r.target)||[...r.addedNodes,...r.removedNodes].includes(n))))later();
  }).observe(dashboard,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['hidden','inert','data-view','data-shell','data-home-section','disabled']});
  function choose(event){
    const row=page?.rows&&event.target.closest?.('[data-a1-row]');
    if(!row||(event.target!==row&&event.target.closest('a,button,summary,input,select,textarea,label')&&!row.matches('button')))return;
    if(event.type==='keydown'){if(event.key!=='Enter'&&event.key!==' ')return;if(!row.matches('button'))event.preventDefault();}
    showDetail(row);if(!matchMedia('(min-width:1100px)').matches)detail.scrollIntoView({block:'nearest'});
  }
  dashboard.addEventListener('click',choose);dashboard.addEventListener('keydown',choose);
  dashboard.addEventListener('click',event=>{const go=event.target.closest?.('[data-a1-go]');if(go)document.querySelector(go.dataset.a1Go)?.click();});
  action.addEventListener('click',()=>{
    const target=page?.act&&$(page.act[1]);if(!target)return;
    if(target.matches('input,select,textarea')){target.scrollIntoView({block:'center'});target.focus();}else target.click();
  });
  render();
}
