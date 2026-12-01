/**
 * Release switches for LTS documents. The database owner controls them in
 * public.lts_release_flags (service_role may only SELECT); the Edge environment
 * is a fallback for names without a row. Fail-closed: if the table cannot be
 * read, every switch is null (off) — the environment is NOT consulted then.
 * Identical copy in each function folder (checked by tests).
 */
export const RELEASE_FLAG_NAMES=['LTS_DRIVER_DOCS_ENABLED','LTS_PAYROLL_ENABLED',
 'LTS_PAYROLL_AUDIENCE','LTS_PAYROLL_DRIVER_PDF_ACCESS'];
export async function readReleaseFlags(db,env){
 let rows=null;
 try{
  const {data,error}=await db.from('lts_release_flags').select('name,value').in('name',RELEASE_FLAG_NAMES);
  if(!error&&Array.isArray(data))rows=data;
 }catch{rows=null;}
 const flags={};
 for(const name of RELEASE_FLAG_NAMES){
  if(rows===null){flags[name]=null;continue;}
  const row=rows.find(r=>r&&r.name===name&&typeof r.value==='string');
  const fallback=typeof env==='function'?env(name):null;
  flags[name]=row?row.value:(typeof fallback==='string'&&fallback!==''?fallback:null);
 }
 return flags;
}
