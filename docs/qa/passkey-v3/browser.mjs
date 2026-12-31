import {createClient} from '@supabase/supabase-js';
import {createPasskeyQaContract,QA_SDK_OPTIONS} from '../passkey-v2/qa-contract.mjs';

window.qaInit = ({url,key,firstId,secondId}) => {
  if(location.origin!=='http://localhost:4173'||url!=='http://127.0.0.1:54321'||!key)throw Error('wrong QA endpoint');
  const auth=createClient(url,key,QA_SDK_OPTIONS).auth;
  let online=true, verifiedCalls=0;
  const verifyDriver=async token=>{
    verifiedCalls++;
    const response=await fetch('/verify',{method:'POST',headers:{authorization:'Bearer '+token}});
    if(!response.ok)return {live:false};
    return response.json();
  };
  const make=id=>createPasskeyQaContract({enabled:true,origin:location.origin,expectedQaUserId:id,auth,verifyDriver,isOnline:()=>online});
  const contract=make(firstId),wrong=make(secondId);
  const state=async()=>{const {data,error}=await auth.getSession();return {ok:!error,active:!!data?.session,user:data?.session?.user?.id??null}};
  window.qa={
    password:async(email,password)=>{const {data,error}=await auth.signInWithPassword({email,password});return {ok:!error,user:data?.user?.id??null}},
    logout:async()=>!(await auth.signOut({scope:'local'})).error,
    state, register:()=>contract.register(),list:()=>contract.list(),login:()=>contract.login(),
    wrong:()=>wrong.login(),remove:id=>contract.remove(id),online:value=>{online=value},calls:()=>verifiedCalls
  };
};
