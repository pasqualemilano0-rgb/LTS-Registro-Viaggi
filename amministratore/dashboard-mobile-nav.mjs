/* LTS Admin navigation presentation only: move the original controls, never clone actions.
 * All their existing route handlers and authorization checks are retained. */
const dashboard=document.getElementById('dashboard');
const more=document.getElementById('admin-nav-more');
if(dashboard&&more){
 const query=window.matchMedia('(max-width: 1029px)');
 const nav=more.closest('nav'),summary=more.querySelector('summary'),items=document.getElementById('admin-nav-more-items');
 const primary=['overview-tab','management-tab','report-tab','customers-tab'];
 const groups=[
  ['Operatività',['overview-tab','report-tab','alerts-tab']],
  ['Anagrafiche',['management-tab','records-tab','customers-tab','rates-tab','approvals-tab']],
  ['Controllo',['analysis-tab','exports-tab']],
  ['Amministrazione',['payroll-tab','security-tab']]
 ];
 const extraViews=new Set(['records','alerts','rates','exports','security','analysis','payroll']);
 const buttons=new Map(groups.flatMap(([,ids])=>ids).map(id=>[id,document.getElementById(id)]));
 let mountedGroups=[];
 function makeGroup(label,ids){
  const group=document.createElement('div');group.className='admin-nav-category';
  group.setAttribute('role','group');group.setAttribute('aria-label',label);
  const title=document.createElement('p');title.className='admin-nav-category-title';title.textContent=label;group.append(title);
  for(const id of ids){const b=buttons.get(id);if(b)group.append(b);}
  mountedGroups.push(group);
  return group;
 }
 function syncMode(){
  if(!nav||!items||[...buttons.values()].some(b=>!b))return;
  const focused=document.activeElement,wasButton=[...buttons.values()].includes(focused);
  // Disconnect only group wrappers after moving their original buttons.
  const previous=mountedGroups;mountedGroups=[];
  if(query.matches){
   more.hidden=false;more.open=false;
   for(const id of primary)nav.insertBefore(buttons.get(id),more);
   for(const [label,ids] of groups){
    const others=ids.filter(id=>!primary.includes(id));
    if(others.length)items.append(makeGroup(label,others));
   }
  }else{
   more.open=true;more.hidden=true;
   for(const [label,ids] of groups)nav.insertBefore(makeGroup(label,ids),more);
  }
  for(const group of previous)group.remove();
  // Restore focus if still visible; mobile secondary destinations live under Altro.
  if(wasButton){
   if(query.matches&&!primary.includes(focused.id)){more.open=true;}
   focused.focus({preventScroll:true});
  }
 }
 // Keep only the two useful reciprocal customer/listino shortcuts. All other
 // section navigation already exists in the sidebar/menu; task actions stay in their own screens.
 const related=document.getElementById('workspace-related');
 const links={customers:[['Apri tariffario','#rates-tab']],rates:[['Apri anagrafica clienti','#customers-tab']]};
 let lastContext=null;
 function syncRelated(){
  if(!related)return;
  const view=dashboard.dataset.view==='overview'?dashboard.dataset.homeSection||'overview':dashboard.dataset.view;
  if(view===lastContext)return;
  lastContext=view;related.replaceChildren();
  const destinations=links[view]||[];related.hidden=!destinations.length;
  for(const [label,selector]of destinations){
   const b=document.createElement('button');b.type='button';b.textContent=label;b.dataset.relatedTarget=selector;
   b.addEventListener('click',()=>{if(dashboard.hidden||dashboard.inert||document.hidden)return;
    const target=document.querySelector(selector);if(target&&!target.disabled)target.click();});
   related.append(b);
  }
 }
 function syncSelection(){
  const customer=dashboard.dataset.view==='overview'&&dashboard.dataset.homeSection==='customers';
  const approvals=dashboard.dataset.view==='overview'&&dashboard.dataset.homeSection==='approvals';
  const active=extraViews.has(dashboard.dataset.view)||approvals;
  const home=buttons.get('overview-tab'),clients=buttons.get('customers-tab'),approvalButton=buttons.get('approvals-tab');
  const toggle=(button,selected)=>{if(!button)return;button.classList.toggle('selected',selected);button.setAttribute('aria-pressed',String(selected));button.setAttribute('aria-current',selected?'page':'false');};
  toggle(home,dashboard.dataset.view==='overview'&&!customer&&!approvals);
  toggle(clients,customer);toggle(approvalButton,approvals);
  syncRelated();more.classList.toggle('has-active-section',active);
  if(active)summary.setAttribute('aria-current','page');else summary.removeAttribute('aria-current');
 }
 syncMode();syncSelection();
 if(query.addEventListener)query.addEventListener('change',syncMode);else if(query.addListener)query.addListener(syncMode);
 new MutationObserver(syncSelection).observe(dashboard,{attributes:true,attributeFilter:['data-view','data-home-section']});
 for(const b of buttons.values())if(b)b.addEventListener('click',()=>{if(query.matches)more.open=false;});
 document.addEventListener('pointerdown',event=>{if(query.matches&&more.open&&!more.contains(event.target))more.open=false;});
 document.addEventListener('keydown',event=>{if(query.matches&&more.open&&event.key==='Escape'){
  more.open=false;summary.focus();event.preventDefault();
 }});
}
