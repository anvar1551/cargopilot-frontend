"use client";
import {useEffect,useRef,useState} from 'react';
import {startRegistration} from '@simplewebauthn/browser';
import {identityRequest,type IdentityView} from '@/lib/identity-client';
import {identityErrorMessage} from '@/lib/identity-errors';
/** Shared first-factor UI for restricted login and Account Security; authority stays server-side. */
export default function FirstPasskeyEnrollment({view,onComplete}:{view:IdentityView;onComplete:(value:unknown)=>void}){
 const[verified,setVerified]=useState(false),[challenge,setChallenge]=useState(''),[code,setCode]=useState(''),[message,setMessage]=useState('Checking restricted enrollment…'),[error,setError]=useState(''),[busy,setBusy]=useState(false),[attempted,setAttempted]=useState(false);
 const working=useRef(false),context=useRef(view.context),mounted=useRef(true);context.current=view.context;
 useEffect(()=>{mounted.current=true;const at=view.context;working.current=false;setBusy(false);setVerified(false);setChallenge('');setCode('');setAttempted(false);setError('');setMessage('Checking restricted enrollment…');void identityRequest('identity/info',{},at).then(info=>{if(mounted.current&&context.current===at){setVerified(info.verified);setMessage('Verify your security email, then confirm your first passkey. Business access remains unavailable until enrollment succeeds.');}}).catch(e=>{if(mounted.current&&context.current===at)setError(identityErrorMessage(e));});return()=>{mounted.current=false;};},[view.context]);
 async function run(action:'email'|'confirm'|'passkey'){
  if(working.current)return;working.current=true;setBusy(true);setError('');const at=view.context;
  try{
   if(action==='email'){
    setAttempted(true);const r=await identityRequest('identity/email/begin',{},at);if(!mounted.current||context.current!==at)return;
    setChallenge(r.ceremonyId);setMessage(r.delivery==='isolated-private-sink'?'Verification is in the private test sink; no email was sent.':'Verification accepted by the mail server. Enter its code privately here; do not request another email.');
   }else if(action==='confirm'){
    const value=code;setCode('');await identityRequest('identity/email/complete',{ceremonyId:challenge,code:value},at);if(!mounted.current||context.current!==at)return;setVerified(true);setMessage('Security email verified. Confirm your first passkey with Windows Hello or your security key.');
   }else{
    const options=await identityRequest('identity/options',{purpose:'passkey.enroll.v1'},at);const response=await startRegistration({optionsJSON:options.options});
    if(!mounted.current||context.current!==at)return;const result=await identityRequest('identity/verify',{purpose:'passkey.enroll.v1',ceremonyId:options.ceremonyId,response},at);
    if(!mounted.current||context.current!==at)return;if(!result.user)throw Error('Enrollment was not confirmed. Cancel and sign in fresh.');onComplete(result);
   }
  }catch(e){if(mounted.current&&context.current===at)setError(identityErrorMessage(e));}
  finally{if(context.current===at){working.current=false;if(mounted.current)setBusy(false);}}
 }
 return <section aria-label="Restricted first-factor enrollment" className="rounded border p-5 space-y-3"><h2 className="text-xl font-semibold">Set up your first passkey</h2><p role="status">{message}</p>
 {!verified&&<><button type="button" disabled={busy||attempted} className="rounded border px-4 py-2" onClick={()=>void run('email')}>Verify email</button>
 {challenge&&<form onSubmit={e=>{e.preventDefault();void run('confirm');}} className="space-y-3"><label>Email verification code<input aria-label="Email verification code" type="password" autoComplete="off" value={code} onChange={e=>setCode(e.target.value)} className="border p-3 block w-full"/></label><button disabled={busy||!code} className="rounded border px-4 py-2">Confirm email</button></form>}</>}
 <button type="button" disabled={busy||!verified} className="rounded bg-emerald-800 text-white px-4 py-2" onClick={()=>void run('passkey')}>Enroll first passkey</button>
 {error&&<p role="alert" className="rounded border border-red-300 p-3">{error}{attempted&&!challenge?' No additional email will be requested automatically. Stop and report this result.':''}</p>}</section>;
}
