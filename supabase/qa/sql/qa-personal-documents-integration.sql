-- «I miei documenti» — archivio personale: collaudo DB QA-only (LTS-Booking-Auth-QA).
-- Requires migration 20261130120000_driver_personal_documents.sql already applied.
-- ALWAYS ends with an exception: every synthetic row is rolled back.
-- Success: SQLSTATE QAP00 "QA_PASS ..."; failure: QAF01 or a native error.
do $qa$
declare
 orig text := current_user; n int := 0; c int; r record;
 a uuid := 'aaaaaaaa-0000-4000-8000-0000000000a1';
 b uuid := 'bbbbbbbb-0000-4000-8000-0000000000b1';
 m uuid := 'cccccccc-0000-4000-8000-0000000000c1';
 d1 uuid := 'e0000000-0000-4000-8000-000000000001';
 d2 uuid := 'e0000000-0000-4000-8000-000000000002';
 d3 uuid := 'e0000000-0000-4000-8000-000000000003';
 h text := repeat('a',64);
 -- Verbatim copy of supabase/rollback/20261130120000_driver_personal_documents.down.sql (logic).
 down text := $down$
do $g$
begin
  if exists (select 1 from public.lts_driver_personal_documents)
     or exists (select 1 from storage.objects where bucket_id = 'lts-driver-personal-private') then
    raise exception 'Rollback refused: personal documents exist. Back them up and decide explicitly.';
  end if;
end
$g$;
drop trigger if exists lts_driver_personal_documents_guard_change on public.lts_driver_personal_documents;
drop trigger if exists lts_driver_personal_documents_guard_insert on public.lts_driver_personal_documents;
drop table if exists public.lts_driver_personal_document_events;
drop table if exists public.lts_driver_personal_documents;
drop function if exists public.lts_driver_personal_documents_guard();
$down$;
begin
 -- 1. Rollback drill on the EMPTY archive: the down script drops everything (subtransaction undone).
 select count(*) into c from public.lts_driver_personal_documents;
 if c<>0 then raise exception using errcode='QAF01', message='FAIL QA archive not empty before test'; end if;
 begin
  execute down;
  if to_regclass('public.lts_driver_personal_documents') is not null then
   raise exception using errcode='QAF01', message='FAIL down script did not drop table'; end if;
  raise exception using errcode='QAR00', message='undo drill';
 exception when sqlstate 'QAR00' then n:=n+1; end;
 if to_regclass('public.lts_driver_personal_documents') is null then
  raise exception using errcode='QAF01', message='FAIL drill not undone'; end if;
 -- 2. Synthetic identities.
 insert into auth.users(id,aud,role,email,instance_id) values
  (a,'authenticated','authenticated','qa-personal-a@example.test','00000000-0000-0000-0000-000000000000'),
  (b,'authenticated','authenticated','qa-personal-b@example.test','00000000-0000-0000-0000-000000000000'),
  (m,'authenticated','authenticated','qa-personal-admin@example.test','00000000-0000-0000-0000-000000000000');
 -- 3. Edge backend role (service_role): create, constraints, CAS, trash/restore, audit.
 perform set_config('role','service_role',true);
 insert into public.lts_driver_personal_documents(id,owner_id,title,folder,original_filename,mime_type,object_path,file_size,sha256_hex)
  values (d1,a,'Patente','patente','p.pdf','application/pdf',a||'/'||d1||'.pdf',1000,h);
 select count(*) into c from public.lts_driver_personal_document_events where document_id=d1 and event='upload';
 if c<>1 then raise exception using errcode='QAF01', message='FAIL upload audit'; end if; n:=n+1;
 begin insert into public.lts_driver_personal_documents(id,owner_id,title,original_filename,mime_type,object_path,file_size,sha256_hex)
   values (d2,a,'x','x.pdf','application/pdf',b||'/'||d2||'.pdf',1000,repeat('b',64));
  raise exception using errcode='QAF01', message='FAIL path of another owner accepted';
 exception when check_violation then n:=n+1; end;
 begin insert into public.lts_driver_personal_documents(id,owner_id,title,original_filename,mime_type,object_path,file_size,sha256_hex)
   values (d2,a,'x','x.exe','application/x-msdownload',a||'/'||d2||'.png',1000,repeat('b',64));
  raise exception using errcode='QAF01', message='FAIL executable mime accepted';
 exception when check_violation then n:=n+1; end;
 begin insert into public.lts_driver_personal_documents(id,owner_id,title,folder,original_filename,mime_type,object_path,file_size,sha256_hex)
   values (d2,a,'x','../etc','x.pdf','application/pdf',a||'/'||d2||'.pdf',1000,repeat('b',64));
  raise exception using errcode='QAF01', message='FAIL invalid folder accepted';
 exception when check_violation then n:=n+1; end;
 begin insert into public.lts_driver_personal_documents(id,owner_id,title,original_filename,mime_type,object_path,file_size,sha256_hex,version)
   values (d2,a,'x','x.pdf','application/pdf',a||'/'||d2||'.pdf',1000,repeat('b',64),7);
  raise exception using errcode='QAF01', message='FAIL insert at version 7 accepted';
 exception when raise_exception then n:=n+1; end;
 begin insert into public.lts_driver_personal_documents(id,owner_id,title,original_filename,mime_type,object_path,file_size,sha256_hex)
   values (d2,a,'dup','d.pdf','application/pdf',a||'/'||d2||'.pdf',1000,h);
  raise exception using errcode='QAF01', message='FAIL active duplicate accepted';
 exception when unique_violation then n:=n+1; end;
 insert into public.lts_driver_personal_documents(id,owner_id,title,original_filename,mime_type,object_path,file_size,sha256_hex)
  values (d3,b,'Stesso file altro autista','s.pdf','application/pdf',b||'/'||d3||'.pdf',1000,h);
 n:=n+1;
 update public.lts_driver_personal_documents set title='Patente C',folder='patente',version=2,updated_at=now()
  where id=d1 and owner_id=a and version=1;
 get diagnostics c=row_count; if c<>1 then raise exception using errcode='QAF01', message='FAIL CAS rename'; end if; n:=n+1;
 update public.lts_driver_personal_documents set title='Vecchio',version=2 where id=d1 and owner_id=a and version=1;
 get diagnostics c=row_count; if c<>0 then raise exception using errcode='QAF01', message='FAIL stale device overwrote'; end if; n:=n+1;
 update public.lts_driver_personal_documents set title='Altrui',version=3 where id=d1 and owner_id=b and version=2;
 get diagnostics c=row_count; if c<>0 then raise exception using errcode='QAF01', message='FAIL cross-owner update (IDOR)'; end if; n:=n+1;
 begin update public.lts_driver_personal_documents set version=9 where id=d1;
  raise exception using errcode='QAF01', message='FAIL version jump accepted';
 exception when raise_exception then n:=n+1; end;
 begin update public.lts_driver_personal_documents set owner_id=b,version=3 where id=d1;
  raise exception using errcode='QAF01', message='FAIL owner reassignment accepted';
 exception when raise_exception then n:=n+1; end;
 begin update public.lts_driver_personal_documents set sha256_hex=repeat('f',64),version=3 where id=d1;
  raise exception using errcode='QAF01', message='FAIL content swap accepted';
 exception when raise_exception then n:=n+1; end;
 update public.lts_driver_personal_documents set deleted_at=now(),version=3 where id=d1 and owner_id=a and version=2;
 insert into public.lts_driver_personal_documents(id,owner_id,title,original_filename,mime_type,object_path,file_size,sha256_hex)
  values (d2,a,'Ricaricato','r.pdf','application/pdf',a||'/'||d2||'.pdf',1000,h);
 begin update public.lts_driver_personal_documents set deleted_at=null,version=4 where id=d1 and version=3;
  raise exception using errcode='QAF01', message='FAIL restore created active duplicate';
 exception when unique_violation then n:=n+1; end;
 select string_agg(event,',' order by id) into r from public.lts_driver_personal_document_events where document_id=d1;
 if r.string_agg<>'upload,rename,trash' then raise exception using errcode='QAF01', message='FAIL audit trail '||r.string_agg; end if; n:=n+1;
 begin delete from public.lts_driver_personal_documents where id=d1;
  raise exception using errcode='QAF01', message='FAIL service_role hard delete';
 exception when insufficient_privilege then n:=n+1; end;
 begin delete from public.lts_driver_personal_document_events;
  raise exception using errcode='QAF01', message='FAIL service_role deletes audit';
 exception when insufficient_privilege then n:=n+1; end;
 begin update public.lts_driver_personal_document_events set event='download';
  raise exception using errcode='QAF01', message='FAIL service_role rewrites audit';
 exception when insufficient_privilege then n:=n+1; end;
 perform set_config('role',orig,true);
 -- 4. Even the table owner cannot hard-delete a document (guard trigger).
 begin delete from public.lts_driver_personal_documents where id=d1;
  raise exception using errcode='QAF01', message='FAIL owner hard delete';
 exception when raise_exception then n:=n+1; end;
 -- 5. Rollback refuses while documents exist (no data loss).
 begin
  execute down;
  raise exception using errcode='QAF01', message='FAIL rollback ran with documents present';
 exception when raise_exception then n:=n+1; end;
 -- 6. Client roles (driver A's JWT claims, anon): no table, audit or bucket access.
 for r in select unnest(array['authenticated','anon']) as rl loop
  perform set_config('request.jwt.claims',json_build_object('sub',a,'role',r.rl)::text,true);
  perform set_config('role',r.rl,true);
  begin perform 1 from public.lts_driver_personal_documents; raise exception using errcode='QAF01', message='FAIL '||r.rl||' reads documents';
  exception when insufficient_privilege then n:=n+1; end;
  begin perform 1 from public.lts_driver_personal_document_events; raise exception using errcode='QAF01', message='FAIL '||r.rl||' reads audit';
  exception when insufficient_privilege then n:=n+1; end;
  begin update public.lts_driver_personal_documents set title='x'; raise exception using errcode='QAF01', message='FAIL '||r.rl||' updates';
  exception when insufficient_privilege then n:=n+1; end;
  begin
   select count(*) into c from storage.objects where bucket_id='lts-driver-personal-private';
   if c<>0 then raise exception using errcode='QAF01', message='FAIL '||r.rl||' lists private bucket'; end if; n:=n+1;
  exception when insufficient_privilege then n:=n+1; end;
  perform set_config('role',orig,true);
 end loop;
 -- 7. Administrator identity has no database path either (same client roles; no admin policy).
 select count(*) into c from pg_policies where tablename like 'lts_driver_personal%';
 if c<>0 then raise exception using errcode='QAF01', message='FAIL unexpected policy'; end if; n:=n+1;
 select count(*) into c from storage.buckets where id='lts-driver-personal-private' and public;
 if c<>0 then raise exception using errcode='QAF01', message='FAIL bucket public'; end if; n:=n+1;
 raise exception using errcode='QAP00', message=format('QA_PASS personal_archive checks=%s rolled_back=yes',n);
end
$qa$;
