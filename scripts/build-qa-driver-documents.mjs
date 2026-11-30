/**
 * QA-ONLY build of supabase/functions/lts-driver-documents for LTS-Booking-Auth-QA.
 * Exactly ONE change: the fail-closed release switch is forced ON, because the
 * QA project secret LTS_DRIVER_DOCS_ENABLED is not set. Authentication, live
 * session, driver-only role, owner binding, file admission, CAS and audit stay
 * byte-identical. Production deploys the UNMODIFIED source (switch stays off
 * until the production secret is set after authorization).
 */
import {readFileSync} from 'node:fs';
const SWITCH="const ENABLED=Deno.env.get('LTS_DRIVER_DOCS_ENABLED')==='yes';";
const QA_SWITCH="const ENABLED=true; // QA-ONLY build (scripts/build-qa-driver-documents.mjs): release switch forced on for LTS-Booking-Auth-QA.";
export function buildQaDriverDocuments(source){
 if(typeof source!=='string'||source.split(SWITCH).length!==2)
  throw Error('QA build refused: release switch anchor missing or duplicated');
 return source.replace(SWITCH,QA_SWITCH);
}
if(process.argv[1]&&import.meta.url.endsWith(process.argv[1].split('/').pop())){
 const src=readFileSync(new URL('../supabase/functions/lts-driver-documents/index.ts',import.meta.url),'utf8');
 process.stdout.write(buildQaDriverDocuments(src));
}
