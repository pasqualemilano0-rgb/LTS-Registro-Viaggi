const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
function assurance(jwt){
 const part=typeof jwt==='string'?jwt.split('.')[1]:null;
 if(!part||part.length>8192||!/^[A-Za-z0-9_-]+$/.test(part))return 'aal1';
 try{
  const value=part.replace(/-/g,'+').replace(/_/g,'/');
  return JSON.parse(atob(value.padEnd(Math.ceil(value.length/4)*4,'=')))?.aal==='aal2'?'aal2':'aal1';
 }catch{return 'aal1';}
}
export async function requireAdminMfa(admin,jwt,userId){
 if(!UUID.test(userId||''))throw {status:401};
 const {data,error}=await admin.rpc('lts_admin_verified_totp_factor',{p_user_id:userId});
 if(error||!(data===null||data===undefined||UUID.test(data)))throw {status:503};
 if(!data||assurance(jwt)!=='aal2')throw {status:428};
 return true;
}
