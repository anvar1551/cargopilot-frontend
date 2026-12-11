"use client";
import {useState,useRef} from 'react';
import {startAuthentication} from '@simplewebauthn/browser';
import {identityRequest,type IdentityView} from '@/lib/identity-client';
import FirstPasskeyEnrollment from './FirstPasskeyEnrollment';
import {identityErrorMessage} from '@/lib/identity-errors';
export default function MfaContinuation({view,onComplete,onCancel}:{view:IdentityView;onComplete:(value:unknown)=>void;onCancel:()=>void}){
 const [code,setCode]=useState(''),[error,setError]=useState(''),[working,setWorking]=useState(false),busy=useRef(false);
 async function run(method:'totp'|'passkey'|'cancel'){
  if(busy.current)return;busy.current=true;setWorking(true);setError('');
  try{
   if(method==='cancel'){await identityRequest('identity/logout',{},view.context);onCancel();return;}
   let result;
   if(method==='totp'){const value=code;setCode('');result=await identityRequest('mfa/totp',{code:value},view.context);}
   else{const options=await identityRequest('identity/options',{purpose:'passkey.login.v1'},view.context);
    const response=await startAuthentication({optionsJSON:options.options});
    result=await identityRequest('identity/verify',{purpose:'passkey.login.v1',ceremonyId:options.ceremonyId,response},view.context);}
   if(!result.user)throw Error('Login was not confirmed. Cancel and start again.');onComplete(result);
  }catch(e){setError(identityErrorMessage(e));}
  finally{busy.current=false;setWorking(false);}
 }
 if(view.stage==='enrollment')return <section className="space-y-4"><FirstPasskeyEnrollment view={view} onComplete={onComplete}/><button type="button" disabled={working} onClick={()=>void run('cancel')}>Cancel sign-in</button>{error&&<p role="alert">{error}</p>}</section>;
 return <section className="space-y-4" aria-label="Complete authentication"><h2 className="text-xl font-semibold">Complete authentication</h2>
 <p>Your password was accepted. Business access remains unavailable until MFA succeeds.</p>
 {(view.methods??[]).includes('passkey')&&<button type="button" disabled={working} onClick={()=>void run('passkey')} className="rounded bg-emerald-800 text-white p-3">Use passkey</button>}
 {(view.methods??[]).includes('totp')&&<form onSubmit={e=>{e.preventDefault();void run('totp');}} className="space-y-3"><label htmlFor="mfa-code">Authenticator code</label><input id="mfa-code" type="password" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e=>setCode(e.target.value)} className="border rounded w-full p-3"/><button disabled={working||code.length!==6} className="rounded bg-emerald-800 text-white p-3">Confirm code</button></form>}
 {!(view.methods??[]).length&&<p>No supported enrolled method is available. Emergency recovery is unavailable.</p>}
 <a href="/recover" className="underline block">Use a saved recovery code</a><button type="button" disabled={working} onClick={()=>void run('cancel')} className="underline">Cancel sign-in</button>
 {error&&<p role="alert" aria-live="assertive" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm font-medium text-red-900">{error}</p>}</section>;
}
