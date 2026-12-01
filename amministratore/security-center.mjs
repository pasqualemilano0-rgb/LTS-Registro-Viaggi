import {createSecurityClient} from '../security-client.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const text=(tag,className='',value='')=>{const node=document.createElement(tag);if(className)node.className=className;node.textContent=value;return node;};
const short=value=>typeof value==='string'?value.slice(0,8)+'…':'—';
const date=value=>{try{return new Intl.DateTimeFormat('it-IT',{dateStyle:'short',timeStyle:'short'}).format(new Date(value));}catch{return '—';}};

export function setupSecurityCenter(account,{onCurrentSessionRevoked=()=>{}}={}){
 const root=document.getElementById('lts-security-center'),dashboard=document.getElementById('dashboard');
 if(!root||!dashboard)return {refresh:async()=>false,heartbeat:async()=>false,reset:()=>{}};
 const client=createSecurityClient(account),status=document.getElementById('security-center-status');
 const refreshButton=document.getElementById('security-center-refresh');
 const details=document.getElementById('security-center-details');
 const installations=document.getElementById('security-installations');
 const sessions=document.getElementById('security-sessions');
 const events=document.getElementById('security-events');
 const releases=document.getElementById('security-releases');
 let busy=false,lastSnapshot=null;
 function reset(){
  lastSnapshot=null;details.hidden=true;
  for(const id of ['installations','sessions','suspicious','replays'])document.getElementById('security-count-'+id).textContent='—';
  for(const node of [installations,sessions,events,releases])node.replaceChildren();
  status.textContent=client.enabled()
   ?'Dati non ancora richiesti al backend.'
   :'Rollout avanzato non attivo: nessun dato locale viene presentato come verifica backend.';
 }
 function revokeButton(kind,id){
  const button=text('button','button outline security-revoke',kind==='session'?'Revoca sessione':'Revoca installazione');
  button.type='button';button.dataset.securityRevoke=kind;button.dataset.targetId=id;
  return button;
 }
 function render(snapshot){
  const installRows=Array.isArray(snapshot.installations)?snapshot.installations:[];
  const sessionRows=Array.isArray(snapshot.sessions)?snapshot.sessions:[];
  const eventRows=Array.isArray(snapshot.events)?snapshot.events:[];
  const releaseRows=Array.isArray(snapshot.authorizedReleases)?snapshot.authorizedReleases:[];
  const suspicious=eventRows.filter(row=>['warning','high'].includes(row.severity));
  const replays=eventRows.filter(row=>row.eventType==='replay_rejected');
  document.getElementById('security-count-installations').textContent=String(installRows.filter(x=>!x.revokedAt).length);
  document.getElementById('security-count-sessions').textContent=String(sessionRows.length);
  document.getElementById('security-count-suspicious').textContent=String(suspicious.length);
  document.getElementById('security-count-replays').textContent=String(replays.length);
  installations.replaceChildren();
  for(const row of installRows){
   const card=text('article','security-record');
   card.append(text('strong','',row.label||'Installazione LTS'),
    text('span','',short(row.ownerId)+' · '+(row.role||'ruolo non disponibile')),
    text('span','',row.platform||'Piattaforma non dichiarata'),
    text('span','',row.revokedAt?'Revocata '+date(row.revokedAt):'Ultima attività '+date(row.lastActivityAt)));
   if(!row.revokedAt&&UUID.test(row.id||''))card.append(revokeButton('installation',row.id));
   installations.append(card);
  }
  if(!installRows.length)installations.append(text('p','hint','Nessuna installazione registrata dal backend.'));
  sessions.replaceChildren();
  for(const row of sessionRows){
   const card=text('article','security-record');
   card.append(text('strong','',short(row.id)+' · '+(row.role||'ruolo non disponibile')),
    text('span','',short(row.ownerId)+' · '+(row.aal||'AAL non disponibile')),
    text('span','',String(row.installationCount||0)+' installazioni associate'),
    text('span','','Ultima attività '+date(row.lastActivityAt)));
   if(UUID.test(row.id||''))card.append(revokeButton('session',row.id));
   sessions.append(card);
  }
  if(!sessionRows.length)sessions.append(text('p','hint','Nessuna sessione attiva restituita dal backend.'));
  events.replaceChildren();
  for(const row of eventRows.slice(0,50)){
   const card=text('article','security-event security-event-'+(row.severity||'info'));
   card.append(text('strong','',row.eventType||'evento'),text('span','',date(row.occurredAt)),
    text('span','',row.details?.reason||row.details?.purpose||row.severity||'info'));
   events.append(card);
  }
  if(!eventRows.length)events.append(text('p','hint','Nessun evento di sicurezza registrato dal backend.'));
  releases.replaceChildren();
  for(const row of releaseRows){
   releases.append(text('li','',`${row.releaseId} · ${row.status} · firma ${row.publicKeyId||'non configurata'}`));
  }
  if(!releaseRows.length)releases.append(text('li','hint','Nessuna versione firmata autorizzata.'));
  document.getElementById('security-passkey-state').textContent=snapshot.policy?.passkeyMode==='optional'
   ?'Disponibile come opzione; non obbligatoria per gli autisti.'
   :'Non attiva. Nessun nuovo requisito di accesso.';
  document.getElementById('security-device-mode').textContent=snapshot.policy?.deviceBindingMode||'off';
  document.getElementById('security-signature-mode').textContent=snapshot.policy?.releaseSignatureMode||'off';
  details.hidden=false;
 }
 async function refresh(){
  if(busy||dashboard.hidden||dashboard.dataset.view!=='security'||!account.isVerified()||account.getRole()!=='admin')return false;
  if(!client.enabled()){reset();return false;}
  busy=true;refreshButton.disabled=true;status.textContent='Lettura verificata dal backend in corso…';
  try{
   const result=await client.adminSnapshot();lastSnapshot=result.snapshot;render(lastSnapshot);
   status.textContent='Dati verificati dal backend · aggiornati '+date(lastSnapshot.generatedAt);
   return true;
  }catch(error){
   details.hidden=true;status.textContent=error?.offline
    ?'Offline: i dati locali restano disponibili, il Security Center non mostra dati non verificati.'
    :(error?.message||'Security Center non disponibile.');
   return false;
  }finally{busy=false;refreshButton.disabled=false;}
 }
 async function heartbeat(){
  if(!client.enabled()||!account.isVerified()||account.getRole()!=='admin')return false;
  try{await client.heartbeat();return true;}catch{return false;}
 }
 root.addEventListener('click',async event=>{
  const button=event.target.closest('[data-security-revoke]');if(!button||busy)return;
  const kind=button.dataset.securityRevoke,id=button.dataset.targetId;
  if(!UUID.test(id||'')||!confirm(kind==='session'?'Revocare questa sessione? I dati salvati non verranno eliminati.':'Revocare questa installazione?'))return;
  busy=true;button.disabled=true;status.textContent='Revoca backend in corso…';
  try{
   const result=kind==='session'?await client.revokeSession(id):await client.revokeInstallation(id);
   if(result.currentSession){onCurrentSessionRevoked();return;}
   busy=false;await refresh();
  }catch(error){status.textContent=error?.message||'Revoca non riuscita.';}
  finally{busy=false;button.disabled=false;}
 });
 refreshButton.addEventListener('click',refresh);
 new MutationObserver(()=>{if(!dashboard.hidden&&dashboard.dataset.view==='security')void refresh();})
  .observe(dashboard,{attributes:true,attributeFilter:['hidden','data-view']});
 reset();
 return {refresh,heartbeat,reset};
}
