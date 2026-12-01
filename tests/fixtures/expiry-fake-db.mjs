/**
 * In-memory stand-in for the Supabase client used by the Smart Scadenze Edge
 * code. Reproduces the guarantees of migration 20261201100000 that the code
 * relies on (owner-bound attachments, version CAS, renewal moving forward,
 * unique notice per record/expiry/step, receipt claim/lease). The real SQL is
 * verified separately by scripts/qa-document-expiry-postgres-isolated.sh.
 */
import {effectiveExpiry,currentThreshold,daysUntil} from '../../shared/document-expiry.mjs';

export function fakeDb({now=()=>Date.now()}={}){
 const t={lts_driver_document_records:[],lts_driver_personal_documents:[],lts_driver_expiry_notifications:[],
  lts_driver_push_subscriptions:[],lts_account_access:[],lts_driver_push_receipts:[],lts_driver_document_record_events:[]};
 const calls=[];
 let seq=0;
 const uuid=()=>'90000000-0000-4000-8000-'+String(++seq).padStart(12,'0');
 const guard=(row,old)=>{
  row.effective_expires_on=effectiveExpiry(row);
  for(const id of [row.front_document_id,row.back_document_id].filter(Boolean)){
   if(old&&id===old.front_document_id||old&&id===old.back_document_id)continue;
   const f=t.lts_driver_personal_documents.find(d=>d.id===id);
   if(!f||f.owner_id!==row.owner_id||f.deleted_at)return {message:'LTS_RECORD_ATTACHMENT_NOT_OWNED',code:'P0001'};
  }
  if(!old){
   if(t.lts_driver_document_records.filter(r=>r.owner_id===row.owner_id&&!r.deleted_at).length>=50)
    return {message:'LTS_RECORD_LIMIT',code:'P0001'};
   return null;
  }
  if(row.owner_id!==old.owner_id||row.kind!==old.kind)return {message:'Immutable document record identity.'};
  if(row.version!==old.version+1)return {message:'Document record version must advance by exactly one.'};
  if(row.renewal_count===old.renewal_count+1&&(!row.effective_expires_on||(old.effective_expires_on&&row.effective_expires_on<=old.effective_expires_on)))
   return {message:'LTS_RECORD_RENEWAL_NOT_LATER',code:'P0001'};
  return null;
 };
 class Q{
  constructor(table){this.table=table;this.filters=[];this.op='select';this.lim=Infinity;}
  select(cols,opts={}){if(this.op==='select'||!this.op)this.op='select';this.cols=cols;this.head=opts.head;this.count=opts.count;this.returning=true;return this;}
  eq(k,v){this.filters.push(r=>r[k]===v);return this;}
  neq(k,v){this.filters.push(r=>r[k]!==v);return this;}
  is(k,v){this.filters.push(r=>(r[k]??null)===v);return this;}
  not(k,op,v){this.filters.push(r=>(r[k]??null)!==v);return this;}
  in(k,v){this.filters.push(r=>v.includes(r[k]));return this;}
  gte(k,v){this.filters.push(r=>r[k]>=v);return this;}
  order(k,{ascending=true}={}){this.sort=[k,ascending];return this;}
  limit(n){this.lim=n;return this;}
  insert(row){this.op='insert';this.row=row;return this;}
  update(patch){this.op='update';this.patch=patch;return this;}
  upsert(row,opts){this.op='upsert';this.row=row;this.conflict=opts?.onConflict;return this;}
  delete(){this.op='delete';return this;}
  match(){return t[this.table].filter(r=>this.filters.every(f=>f(r)));}
  pick(r){
   if(!this.cols||this.cols==='*')return {...r};
   return Object.fromEntries(this.cols.split(',').map(c=>[c,r[c]??null]));
  }
  async exec(){
   calls.push({table:this.table,op:this.op});
   const rows=t[this.table];
   if(this.op==='insert'){
    const row={version:1,renewal_count:0,deleted_at:null,created_at:new Date(now()).toISOString(),updated_at:new Date(now()).toISOString(),...this.row};
    if(this.table==='lts_driver_document_records'){const e=guard(row,null);if(e)return {data:null,error:e};}
    rows.push(row);return {data:[this.pick(row)],error:null};
   }
   if(this.op==='upsert'){
    const existing=rows.find(r=>r[this.conflict]===this.row[this.conflict]);
    if(existing)Object.assign(existing,this.row);else rows.push({id:uuid(),created_at:new Date(now()).toISOString(),...this.row});
    return {data:null,error:null};
   }
   if(this.op==='update'){
    const out=[];
    for(const r of this.match()){
     const next={...r,...this.patch};
     if(this.table==='lts_driver_document_records'){const e=guard(next,r);if(e)return {data:null,error:e};}
     if(this.table==='lts_driver_expiry_notifications'&&Object.keys(this.patch).some(k=>!['read_at','pushed_at'].includes(k)))
      return {data:null,error:{code:'42501',message:'permission denied'}};
     Object.assign(r,next);out.push(this.pick(r));
     if(this.table==='lts_driver_document_records'&&(r.deleted_at||next.effective_expires_on!==undefined))
      for(const n of t.lts_driver_expiry_notifications)if(n.record_id===r.id&&!n.read_at&&(r.deleted_at||n.expires_on!==r.effective_expires_on))n.read_at=new Date(now()).toISOString();
    }
    return {data:this.returning?out:null,error:null};
   }
   if(this.op==='delete'){
    if(this.table!=='lts_driver_push_subscriptions')return {data:null,error:{code:'42501'}};
    const doomed=new Set(this.match());
    t[this.table]=rows.filter(r=>!doomed.has(r));
    return {data:null,error:null};
   }
   let found=this.match();
   if(this.sort){const [k,asc]=this.sort;found=[...found].sort((a,b)=>((a[k]??'￿')<(b[k]??'￿')?-1:(a[k]??'￿')>(b[k]??'￿')?1:0)*(asc?1:-1));}
   found=found.slice(0,this.lim);
   if(this.head)return {data:null,count:found.length,error:null};
   return {data:found.map(r=>this.pick(r)),error:null};
  }
  async maybeSingle(){const r=await this.exec();if(r.error)return r;return {data:r.data?.[0]??null,error:null};}
  async single(){const r=await this.exec();if(r.error)return r;return r.data?.length===1?{data:r.data[0],error:null}:{data:null,error:{message:'not single'}};}
  then(ok,ko){return this.exec().then(ok,ko);}
 }
 const rpc=async(name,args)=>{
  calls.push({rpc:name,args});
  if(name==='lts_driver_expiry_generate'){
   let n=0;
   for(const r of t.lts_driver_document_records){
    if(r.deleted_at||!r.effective_expires_on||(args.p_owner&&r.owner_id!==args.p_owner))continue;
    const step=currentThreshold(daysUntil(r.effective_expires_on,args.p_today),r.reminder_days);
    if(step===null)continue;
    if(t.lts_driver_expiry_notifications.some(x=>x.record_id===r.id&&x.expires_on===r.effective_expires_on&&x.threshold<=step))continue;
    t.lts_driver_expiry_notifications.push({id:uuid(),owner_id:r.owner_id,record_id:r.id,expires_on:r.effective_expires_on,
     threshold:step,created_at:new Date(now()).toISOString(),read_at:null,pushed_at:null});
    n++;
   }
   return {data:n,error:null};
  }
  if(name==='lts_driver_push_claim'){
   const key=args.p_subscription+'|'+args.p_local_date;
   let r=t.lts_driver_push_receipts.find(x=>x.key===key);
   if(!r){t.lts_driver_push_receipts.push({key,state:'sending',claim:args.p_claim,lease:now()+120000,attempts:1});return {data:true,error:null};}
   if(r.attempts<3&&(r.state==='retry'||(r.state==='sending'&&r.lease<=now()))){Object.assign(r,{state:'sending',claim:args.p_claim,lease:now()+120000,attempts:r.attempts+1});return {data:true,error:null};}
   return {data:false,error:null};
  }
  if(name==='lts_driver_push_finish'){
   const r=t.lts_driver_push_receipts.find(x=>x.key===args.p_subscription+'|'+args.p_local_date&&x.claim===args.p_claim&&x.state==='sending');
   if(!r)return {data:false,error:null};
   r.state=args.p_state;r.lease=now();return {data:true,error:null};
  }
  return {data:null,error:{message:'unknown rpc'}};
 };
 return {tables:t,calls,from:table=>new Q(table),rpc};
}
