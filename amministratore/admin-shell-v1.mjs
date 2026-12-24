/* LTS Admin Control Center V1.0 (Fase A): presentazione della shell. Nessuna API, sessione o permesso nuovo. */
const dashboard=document.getElementById('dashboard');
const net=document.getElementById('admin-net'),profile=document.getElementById('admin-profile');
const yard=document.getElementById('admin-yard-panel'),yardTab=document.getElementById('nav-yard'),statusTab=document.getElementById('nav-status');
const planning=document.getElementById('admin-planning-panel'),planningTab=document.getElementById('nav-planning');
if(dashboard&&yard&&yardTab&&statusTab&&planning&&planningTab){
  const own=[yardTab,statusTab,planningTab];
  function mark(active){
    for(const button of own){const on=button===active;button.classList.toggle('selected',on);button.setAttribute('aria-pressed',String(on));button.setAttribute('aria-current',on?'page':'false');}
    if(active)for(const button of dashboard.querySelectorAll('.admin-switch-button:not(#nav-yard):not(#nav-status):not(#nav-planning)')){button.classList.remove('selected');button.setAttribute('aria-pressed','false');button.setAttribute('aria-current','false');}
  }
  function shell(name){
    if(name)dashboard.dataset.shell=name;else delete dashboard.dataset.shell;
    yard.hidden=name!=='yard';planning.hidden=name!=='planning';
    mark({yard:yardTab,status:statusTab,planning:planningTab}[name]||null);
  }
  // Ogni voce esistente riporta la vista reale: il suo gestore autorizzato resta l'unico a decidere.
  dashboard.querySelector('.admin-switch').addEventListener('click',event=>{
    const target=event.target.closest('.admin-switch-button');
    if(target&&!own.includes(target))shell(null);
  },true);
  yardTab.addEventListener('click',()=>{
    if(dashboard.hidden||dashboard.inert)return;
    shell('yard');document.title='LTS · Piazzale e booking';
  });
  planningTab.addEventListener('click',()=>{
    if(dashboard.hidden||dashboard.inert)return;
    shell('planning');document.title='LTS · Smart Planning';
  });
  statusTab.addEventListener('click',()=>{
    const security=document.getElementById('security-tab');
    if(dashboard.hidden||dashboard.inert||!security)return;
    security.click();
    if(dashboard.dataset.view!=='security')return;
    shell('status');document.title='LTS · Stato dei servizi';
    const title=document.getElementById('workspace-title'),text=document.getElementById('workspace-description');
    if(title)title.textContent='Stato servizi e sincronizzazione';
    if(text)text.textContent='Disponibilità e ultimo aggiornamento effettivi, senza falsi stati verdi.';
  });
  new MutationObserver(()=>{if(dashboard.hidden||(dashboard.dataset.shell==='status'&&dashboard.dataset.view!=='security'))shell(null);})
    .observe(dashboard,{attributes:true,attributeFilter:['hidden','data-view']});
}
if(dashboard&&net&&profile){
  const sync=()=>{
    const shown=!dashboard.hidden;net.hidden=profile.hidden=!shown;
    const online=navigator.onLine!==false;
    net.textContent=online?'Online':'Offline';net.dataset.state=online?'online':'offline';
  };
  addEventListener('online',sync);addEventListener('offline',sync);
  new MutationObserver(sync).observe(dashboard,{attributes:true,attributeFilter:['hidden']});
  sync();
}
