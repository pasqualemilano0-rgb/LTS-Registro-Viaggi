// Presentation only: keeps the existing guarded action handlers in a native disclosure.
// Each list has a single expanded menu; no mutation, data loading or permission logic.
export function createRecordActionMenu(group,label){
 const menu=document.createElement('details');
 menu.className='record-action-menu';
 const summary=document.createElement('summary');
 summary.textContent='Gestisci ⋯';
 summary.setAttribute('aria-label','Gestisci '+String(label||'elemento'));
 const body=document.createElement('div');
 body.className='record-action-options';
 menu.append(summary,body);
 menu.addEventListener('toggle',()=>{
  if(menu.open){for(const other of group.querySelectorAll('.record-action-menu[open]')){
   if(other!==menu)other.open=false;
  }}
 });
 return {menu,body,summary};
}
