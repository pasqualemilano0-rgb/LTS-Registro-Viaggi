/** Custom driver menu. The native <select> stays in the DOM as the single source of truth. */
const fold=s=>String(s).normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();
const make=(tag,cls='',txt='')=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt)e.textContent=txt;return e;};
let uid=0;

export function setupDriverPicker(select){
 const id='drv-picker-'+(++uid);
 const root=make('div','drv-picker');
 const trigger=make('button','drv-trigger');
 trigger.type='button';trigger.setAttribute('aria-haspopup','listbox');trigger.setAttribute('aria-expanded','false');
 trigger.setAttribute('aria-label',select.getAttribute('aria-label')||'Autista');
 trigger.setAttribute('aria-controls',id);
 const label=make('span','drv-trigger-label');
 trigger.append(label,make('span','drv-caret'));
 trigger.lastChild.setAttribute('aria-hidden','true');
 const panel=make('div','drv-panel');panel.hidden=true;
 const search=make('input','drv-search');
 search.type='search';search.placeholder='Cerca nome o cognome';search.autocomplete='off';
 search.setAttribute('aria-label','Cerca autista');search.setAttribute('aria-controls',id);
 search.setAttribute('role','combobox');search.setAttribute('aria-autocomplete','list');search.setAttribute('aria-expanded','false');
 const list=make('ul','drv-list');list.id=id;list.setAttribute('role','listbox');list.tabIndex=-1;
 panel.append(search,list);root.append(trigger,panel);
 select.classList.add('drv-native');select.tabIndex=-1;select.setAttribute('aria-hidden','true');
 select.parentNode.insertBefore(root,select.nextSibling);

 const items=()=>[...select.options].filter(o=>o.value!==''&&!o.disabled).map(o=>({
  id:o.value,name:o.textContent,removed:o.dataset.removed==='1'}));
 let rows=[],active=-1,gesture=null,suppressClick=false;

 function sync(){
  const current=select.selectedOptions[0];
  label.textContent=current&&current.value!==''?current.textContent:'Seleziona un autista';
  label.classList.toggle('drv-placeholder',!current||current.value==='');
  trigger.disabled=select.disabled;
  if(select.disabled||!items().length)close(false);
  else if(!panel.hidden)render();
 }
 function setActive(index,scroll=true){
  if(rows[active])rows[active].el.classList.remove('drv-active');
  active=index;
  const row=rows[active];
  if(!row){search.removeAttribute('aria-activedescendant');return;}
  row.el.classList.add('drv-active');search.setAttribute('aria-activedescendant',row.el.id);
  if(scroll)row.el.scrollIntoView({block:'nearest'});
 }
 function render(){
  const terms=fold(search.value).split(/\s+/).filter(Boolean);
  const all=items().filter(x=>terms.every(t=>fold(x.name).includes(t)))
   .sort((a,b)=>a.name.localeCompare(b.name,'it',{sensitivity:'base'}));
  list.replaceChildren();rows=[];
  const groups=[['',all.filter(x=>!x.removed)],['Autisti rimossi · sola consultazione',all.filter(x=>x.removed)]];
  for(const [title,group] of groups){
   if(!group.length)continue;
   if(title){const h=make('li','drv-group',title);h.setAttribute('role','presentation');list.append(h);}
   for(const item of group){
    const el=make('li','drv-option');
    el.id=id+'-opt-'+rows.length;el.setAttribute('role','option');
    const selected=item.id===select.value;
    el.setAttribute('aria-selected',String(selected));
    el.classList.toggle('drv-selected',selected);el.classList.toggle('drv-removed',item.removed);
    el.append(make('span','drv-name',item.name));
    if(selected){const ok=make('span','drv-check','✓');ok.setAttribute('aria-hidden','true');el.append(ok);}
    el.addEventListener('pointerdown',e=>{
     suppressClick=false;gesture={id:e.pointerId,x:e.clientX,y:e.clientY};
     if(e.pointerType==='mouse')e.preventDefault();
    });
    el.addEventListener('click',()=>{if(suppressClick){suppressClick=false;return;}choose(item.id);});
    list.append(el);rows.push({id:item.id,el});
   }
  }
  if(!rows.length){const empty=make('li','drv-empty','Nessun autista trovato');empty.setAttribute('role','presentation');list.append(empty);}
  const sel=rows.findIndex(r=>r.id===select.value);
  setActive(sel>=0?sel:(rows.length?0:-1));
 }
 function open(){
  if(select.disabled||!panel.hidden)return;
  gesture=null;suppressClick=false;search.value='';render();panel.hidden=false;
  trigger.setAttribute('aria-expanded','true');search.setAttribute('aria-expanded','true');root.classList.add('drv-open');
  search.focus({preventScroll:true});
  if(rows[active])rows[active].el.scrollIntoView({block:'center'});
  document.addEventListener('pointerdown',outside,true);
 }
 function close(refocus=true){
  if(panel.hidden)return;
  panel.hidden=true;trigger.setAttribute('aria-expanded','false');search.setAttribute('aria-expanded','false');root.classList.remove('drv-open');
  search.removeAttribute('aria-activedescendant');gesture=null;
  document.removeEventListener('pointerdown',outside,true);
  if(refocus)trigger.focus({preventScroll:true});
 }
 function outside(e){if(e.target===root||!root.contains(e.target))close(false);}
 function trackGesture(e){if(gesture?.id===e.pointerId&&Math.hypot(e.clientX-gesture.x,e.clientY-gesture.y)>12)suppressClick=true;}
 list.addEventListener('pointermove',trackGesture);
 list.addEventListener('pointerup',e=>{trackGesture(e);gesture=null;});
 list.addEventListener('pointercancel',()=>{suppressClick=true;gesture=null;});
 function choose(value){
  if(select.disabled||!items().some(x=>x.id===value)){sync();return;}
  close();
  if(value===select.value)return;
  select.value=value;sync();
  select.dispatchEvent(new Event('change',{bubbles:true}));
 }
 trigger.addEventListener('click',()=>panel.hidden?open():close());
 trigger.addEventListener('keydown',e=>{
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();open();}
 });
 search.addEventListener('input',render);
 search.addEventListener('keydown',e=>{
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}
  else if(e.key==='ArrowDown'){e.preventDefault();if(rows.length)setActive((active+1)%rows.length);}
  else if(e.key==='ArrowUp'){e.preventDefault();if(rows.length)setActive((active-1+rows.length)%rows.length);}
  else if(e.key==='Home'&&!search.value){e.preventDefault();setActive(0);}
  else if(e.key==='End'&&!search.value){e.preventDefault();setActive(rows.length-1);}
  else if(e.key==='Enter'){e.preventDefault();if(rows[active])choose(rows[active].id);}
  else if(e.key==='Tab')close(false);
 });
 select.addEventListener('change',sync);
 new MutationObserver(sync).observe(select,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','value','data-removed']});
 sync();
 return {sync,close};
}
