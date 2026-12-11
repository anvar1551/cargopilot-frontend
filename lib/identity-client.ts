import {authContext,authEpoch} from './auth';
export type IdentityView={contract:'identity.v1';context:string;stage:string;methods?:string[];pendingLogin?:boolean};
export async function identityRequest(path:string,body:Record<string,unknown>={},expected?:string){
 const epoch=authEpoch(),snapshot=await fetch('/api/auth/session',{cache:'no-store',credentials:'same-origin'}).then(r=>r.json());
 if(expected&&snapshot.mfa?.context!==expected)throw Error('Identity changed. Reopen security or sign in again.');
 const headers:Record<string,string>={'Content-Type':'application/json','X-CSRF-Token':snapshot.csrf};
 const business=authContext();if(business)headers['X-Session-Context']=business;
 if(snapshot.mfa)headers['X-Identity-Context']=snapshot.mfa.context;
 const response=await fetch('/api/auth/'+path,{method:'POST',headers,body:JSON.stringify(body),credentials:'same-origin',cache:'no-store'});
 const data=await response.json();if(epoch!==authEpoch())throw Error('Session changed; response discarded.');
 if(!response.ok)throw Error(data.error??'Operation not confirmed. Retry using its original review.');return data;
}
