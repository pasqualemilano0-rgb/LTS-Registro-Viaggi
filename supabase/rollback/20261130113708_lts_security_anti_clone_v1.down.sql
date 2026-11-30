-- Non-destructive emergency rollback for LTS Security Anti-Clone V1.0.
-- Security events, registered public keys and revocations are deliberately
-- retained: deleting them would destroy audit evidence or re-authorize a
-- compromised installation. Reverting the Git release and Edge Function plus
-- these flags fully removes enforcement without touching user documents.

update public.lts_release_flags
   set value='off', updated_at=clock_timestamp(),
       note='Anti-Clone V1 rollback: enforcement disabled; audit and revocation evidence retained.'
 where name in (
  'LTS_SECURITY_DEVICE_BINDING_MODE',
  'LTS_SECURITY_PASSKEY_MODE',
  'LTS_SECURITY_RELEASE_SIGNATURE_MODE'
 );

revoke execute on function public.lts_security_consume_nonce(uuid,uuid,uuid,text,text,text) from service_role;
revoke execute on function public.lts_security_revoke_session(uuid,uuid) from service_role;
revoke execute on function public.lts_security_admin_snapshot() from service_role;
