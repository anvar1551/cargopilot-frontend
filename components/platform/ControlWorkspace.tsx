'use client';
import {useEffect,useRef,useState} from 'react';
import {startAuthentication,startRegistration} from '@simplewebauthn/browser';
import AuthenticatorQR from '@/components/security/AuthenticatorQR';
import PrivilegedMaintenance from './PrivilegedMaintenance';
import AccessManagers from './AccessManagers';
type Company={id:string;name:string;code:string;state:string;version:number;invitation_id?:string;recipient?:string;delivery_status?:string;feedback_status?:string};
type Info={realm:string;stage:string;email:string;verified:boolean;securityVersion:number;csrf:string;factors:{id:string;type:string}[];passkeys:number;backup:boolean;recoveryCodesSaved:boolean};
export default function ControlWorkspace(){
 const [info,setInfo]=useState<Info|null>(null),[message,setMessage]=useState('Sign in to the separate onboarding workspace.'),[busy,setBusy]=useState(false);
 const [realm,setRealm]=useState('platform'),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[authorization,setAuthorization]=useState('');
 const [proof,setProof]=useState(''),[ceremony,setCeremony]=useState(''),[newEnrollment,setNewEnrollment]=useState(''),[name,setName]=useState('');
 const [otp,setOtp]=useState(''),[seed,setSeed]=useState(''),[uri,setUri]=useState(''),[factor,setFactor]=useState('');
 const [codes,setCodes]=useState<string[]>([]),[setId,setSetId]=useState(''),[saved,setSaved]=useState(false);
 const [companies,setCompanies]=useState<Company[]>([]),[cursor,setCursor]=useState<string|null>(null),[selected,setSelected]=useState<Company|null>(null);
 const [companyName,setCompanyName]=useState(''),[companyCode,setCompanyCode]=useState(''),[recipient,setRecipient]=useState('');
 const [review,setReview]=useState<{id:string;company_id:string;name:string;version:number}|null>(null),[receipt,setReceipt]=useState('');
 const working=useRef(false),epoch=useRef(0),csrf=useRef(''),mounted=useRef(true),operation=useRef(''),pendingInvite=useRef(''),pendingManagerInvite=useRef('');
 const button='rounded bg-emerald-900 text-white px-4 py-2 disabled:opacity-50';
 const input='border rounded p-3 w-full bg-white';
 function clear(){setPassword('');setOtp('');setSeed('');setUri('');setCodes([]);setProof('');setAuthorization('');setSaved(false);}
 function clearContext(){clear();setReceipt('');operation.current='';setSelected(null);setCompanies([]);setReview(null);setCursor(null);}
 async function call(path:string,body?:unknown){const at=epoch.current;
  const response=await fetch('/api/control/'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',
   headers:body===undefined?{}:{'Content-Type':'application/json','X-CSRF-Token':csrf.current},body:body===undefined?undefined:JSON.stringify(body)});
  const data=await response.json();if(!mounted.current||at!==epoch.current)throw Error('Context changed. Reopen this workspace.');
  if(!response.ok)throw Error(data.error??'Not confirmed');return data;
 }
 async function load(){const value=await call('info');csrf.current=value.csrf;setInfo(value);return value as Info;}
 async function run(work:()=>Promise<void>){if(working.current)return;working.current=true;setBusy(true);try{await work();}catch(e){setMessage(e instanceof Error?e.message:'Not confirmed');}
  finally{working.current=false;if(mounted.current)setBusy(false);}}
 // One initial read only: later commands reload explicitly. Re-running this effect on
 // every render would erase an in-progress factor ceremony. All responses have an epoch fence.
 useEffect(()=>{mounted.current=true;const generation=epoch;
  const invite=new URLSearchParams(window.location.hash.slice(1)).get('invitation');
  const managerInvite=new URLSearchParams(window.location.hash.slice(1)).get('managerInvitation');
  if(managerInvite&&/^[A-Za-z0-9_-]{43}$/.test(managerInvite)){pendingManagerInvite.current=managerInvite;setRealm('manager_invitation');setAuthorization(managerInvite);window.history.replaceState(null,'',window.location.pathname);}
  if(invite&&/^[A-Za-z0-9_-]{43}$/.test(invite)){pendingInvite.current=invite;setRealm('invitation');setAuthorization(invite);window.history.replaceState(null,'',window.location.pathname);}
  void run(async()=>{await load();setMessage('Separate governance session. No business access is granted here.');});return()=>{mounted.current=false;generation.current++;};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);
 async function login(){const value=password;setPassword('');const proof=authorization||(realm==='invitation'?pendingInvite.current:realm==='manager_invitation'?pendingManagerInvite.current:'');
  if(realm==='maintenance_recovery'){const code=authorization;setAuthorization('');await call('maintenance/recover',{email,password:value,code,operationId:crypto.randomUUID()});}
  else if(realm==='maintenance_entry')await call('maintenance/login',{email,password:value});
  else await call('login',{email,password:value,realm,authorization:proof||undefined});if(realm==='invitation')pendingInvite.current=proof;if(realm==='manager_invitation')pendingManagerInvite.current=proof;clearContext();await load();setMessage('Complete account verification and security before continuing.');}
 async function passkey(purpose:'passkey.enroll.v1'|'passkey.login.v1'){
  const prepared=await call('security/options',{purpose});const response=purpose==='passkey.enroll.v1'?await startRegistration({optionsJSON:prepared.options}):await startAuthentication({optionsJSON:prepared.options});
  await call('security/verify',{purpose,ceremonyId:prepared.ceremonyId,response});await load();setMessage('Passkey confirmed.');
 }
 async function step(kind:string){const current=await load();const action={operationId:crypto.randomUUID(),kind,expectedVersion:current.securityVersion};
  const prepared=await call('security/options',{purpose:'security.manage.v1',action});
  const response=await startAuthentication({optionsJSON:prepared.options});const approval=await call('security/verify',{purpose:'security.manage.v1',ceremonyId:prepared.ceremonyId,response});return {action,approvalId:approval.approvalId};
 }
 async function change(kind:string){const body=await step(kind);
  if(kind==='passkey.add'){const p=await call('security/passkey-prepare',body);const response=await startRegistration({optionsJSON:p.options});await call('security/passkey-confirm',{ceremonyId:p.ceremonyId,response});clear();setInfo(null);setMessage('Factor confirmed. Sign in fresh in the same realm.');}
  if(kind==='totp.add'){const r=await call('security/totp-add',{...body,operationId:body.action.operationId});setSeed(r.setupKey??r.secret??r.seed);setUri(r.uri??r.otpauthUri);setFactor(r.factorId);}
  if(kind==='codes.regenerate'){const r=await call('security/codes-generate',body);setCodes(r.codes);setSetId(r.setId);setSaved(false);}
 }
 async function command(action:Record<string,unknown>){operation.current=String(action.operationId);setReceipt('');
  const p=await call('action/options',action);const response=await startAuthentication({optionsJSON:p.options});const a=await call('action/verify',{ceremonyId:p.ceremonyId,response});
  const r=await call('command',{action,approvalId:a.approvalId});setReceipt(JSON.stringify(r,null,2));
  if(r.loginRequired){clear();setInfo(null);setMessage('Authority accepted. Sign in fresh; the restricted session was revoked.');return;}
  await list();setSelected(null);setMessage('Server receipt confirmed.');
 }
 async function list(next?:string){const r=await call('companies'+(next?'?cursor='+encodeURIComponent(next):''));setCompanies(r.companies);setCursor(r.nextCursor);}
 const ready=info?.stage==='identity'&&!info.realm.startsWith('maintenance');
 return <main className="min-h-screen bg-[#faf8f1] text-slate-900 p-5 md:p-10"><div className="max-w-5xl mx-auto space-y-5">
 <header><a href="/login" className="underline">CargoPilot business sign-in</a><h1 className="text-3xl font-bold mt-4">Company onboarding</h1><p>Platform control and company ownership never grant shipment, finance, warehouse or location access.</p></header>
 <p role="status" className="rounded border bg-white p-4">{message}</p>
 {!info?<section className="bg-white rounded-xl border p-5 space-y-3 max-w-xl"><h2 className="font-bold">Platform / owner sign-in</h2>
 <label>Workspace<select className={input} value={realm} onChange={e=>{epoch.current++;pendingInvite.current='';pendingManagerInvite.current='';clearContext();setRealm(e.target.value);}} disabled={busy}><option value="platform">Platform operator</option><option value="bootstrap">Protected first operator setup</option><option value="invitation">Nominated first owner</option><option value="owner">Company owner</option><option value="manager_invitation">Invited access manager</option><option value="manager">Accepted access manager</option><option value="maintenance_entry">Repair with surviving passkey</option><option value="maintenance_recovery">Restricted privileged recovery</option></select></label>
 <label>Email<input className={input} type="email" value={email} onChange={e=>setEmail(e.target.value)} autoComplete="username"/></label>
 <label>Password<input className={input} type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete="current-password"/></label>
 {['bootstrap','invitation','manager_invitation'].includes(realm)&&<label>Private setup authorization / invitation<input className={input} type="password" value={authorization} onChange={e=>setAuthorization(e.target.value)} autoComplete="off"/></label>}
 {realm==='maintenance_recovery'&&<label>Single-use saved recovery code<input className={input} type="password" value={authorization} onChange={e=>setAuthorization(e.target.value)} autoComplete="off"/><span>Fresh password plus code opens restricted recovery only. Interrupted recovery needs another code. All factors and codes lost: emergency recovery unavailable.</span></label>}
 <button className={button} disabled={busy} onClick={()=>void run(login)}>Sign in</button>
 {realm==='invitation'&&<><p>New recipient? Verify the nominated mailbox before choosing credentials. Existing accounts must sign in.</p><button className={button} disabled={busy} onClick={()=>void run(async()=>{const r=await call('new/begin',{authorization});setNewEnrollment(r.enrollment);setMessage('Separate mailbox proof queued to the private test sink.');})}>Begin new recipient verification</button>
 {newEnrollment&&<><label>Separate email proof<input className={input} type="password" value={proof} onChange={e=>setProof(e.target.value)}/></label><label>Your name<input className={input} value={name} onChange={e=>setName(e.target.value)}/></label><button className={button} disabled={busy} onClick={()=>void run(async()=>{const p=password;setPassword('');await call('new/complete',{authorization,enrollment:newEnrollment,proof,name,password:p});clear();await load();})}>Verify and create my identity</button></>}</>}
 </section>:<>
 <div className="flex justify-between gap-3"><p>{info.email} · {info.realm} · {info.stage}</p><button className={button} disabled={busy} onClick={()=>void run(async()=>{await call('logout',{});epoch.current++;csrf.current='';pendingInvite.current='';pendingManagerInvite.current='';clearContext();setInfo(null);setMessage('Server confirmed sign-out.');})}>Sign out</button></div>
 {!info.verified&&<section className="border rounded-xl p-5 space-y-3"><h2>Verify your exact current email</h2><button className={button} disabled={busy} onClick={()=>void run(async()=>{const r=await call('security/email-begin',{});setCeremony(r.ceremonyId);setMessage('Verification sent only to the private sink.');})}>Prepare verification</button><input className={input} aria-label="Private email proof" type="password" value={proof} onChange={e=>setProof(e.target.value)}/><button className={button} disabled={busy||!ceremony} onClick={()=>void run(async()=>{const code=proof;setProof('');await call('security/email-complete',{ceremonyId:ceremony,code});await load();})}>Confirm email</button></section>}
 {info.verified&&info.stage==='enrollment'&&<button className={button} disabled={busy} onClick={()=>void run(()=>passkey('passkey.enroll.v1'))}>Enroll first passkey</button>}
 {info.verified&&info.stage==='primary'&&<section className="space-y-3"><button className={button} disabled={busy} onClick={()=>void run(()=>passkey('passkey.login.v1'))}>Authenticate with passkey</button>{info.realm!=='maintenance_entry'&&<><label>Authenticator code<input className={input} type="password" autoComplete="one-time-code" value={otp} onChange={e=>setOtp(e.target.value)}/></label><button className={button} disabled={busy} onClick={()=>void run(async()=>{const p=await call('security/totp-options',{}),code=otp;setOtp('');const f=info.factors.find(f=>f.type==='totp');if(!f)throw Error('Use your enrolled passkey.');await call('security/totp-verify',{ceremonyId:p.ceremonyId,factorId:f.id,code});await load();})}>Authenticate with authenticator</button></>}</section>}
 {(info.realm==='maintenance'||info.stage==='identity'&&['platform','owner','maintenance_entry'].includes(info.realm))&&<PrivilegedMaintenance key={'maintenance:'+info.realm+info.securityVersion} call={call} done={async()=>{await load();}} restricted={info.realm==='maintenance'}/>}
 {ready&&<section className="bg-white border rounded-xl p-5 space-y-3"><h2 className="font-bold">Secure this account</h2><p>{info.passkeys} passkeys · Backup {info.backup?'present':'required'} · Recovery codes {info.recoveryCodesSaved?'saved':'required'}</p><p>First operators require two independently reviewed hardware authenticators. Registering two keys alone does not establish that evidence.</p><div className="flex gap-3 flex-wrap">{[['passkey.add','Add passkey'],['totp.add','Add authenticator'],['codes.regenerate','Generate recovery codes']].map(([kind,label])=><button key={kind} className={button} disabled={busy} onClick={()=>void run(()=>change(kind))}>{label}</button>)}</div>
 {seed&&<div data-secret><AuthenticatorQR uri={uri}/><p className="break-all">{seed}</p><label>New authenticator code<input className={input} type="password" value={otp} onChange={e=>setOtp(e.target.value)}/></label><button className={button} disabled={busy} onClick={()=>void run(async()=>{const code=otp;setOtp('');await call('security/totp-confirm',{operationId:crypto.randomUUID(),factorId:factor,code});clear();setInfo(null);setMessage('Authenticator confirmed. Sign in fresh.');})}>Confirm authenticator</button></div>}
 {codes.length>0&&<div data-secret><p>Save these codes privately. They are displayed once.</p><pre>{codes.join('\n')}</pre><label><input type="checkbox" checked={saved} onChange={e=>setSaved(e.target.checked)}/> Saved privately</label><button className={button} disabled={busy||!saved} onClick={()=>void run(async()=>{await call('security/codes-acknowledge',{setId,saved:true});setCodes([]);setSaved(false);await load();})}>Acknowledge and hide</button></div>}
 </section>}
 {ready&&info.realm==='bootstrap'&&<button className={button} disabled={busy} onClick={()=>void run(()=>command({kind:'bootstrap.complete',operationId:crypto.randomUUID()}))}>Review and confirm first operator with passkey</button>}
 {ready&&info.realm==='platform'&&<section className="space-y-4"><h2 className="text-2xl font-bold">Companies</h2><button className={button} disabled={busy} onClick={()=>void run(()=>list())}>Refresh companies</button><div className="grid md:grid-cols-2 gap-4"><div className="space-y-2">{companies.map(c=><button className="block w-full bg-white border rounded p-4 text-left" disabled={busy} key={c.id} onClick={()=>{epoch.current++;setSelected(c);setRecipient(c.recipient??'');}}>{c.name}<span className="block">{c.state} · {c.delivery_status??'No pending invitation'}{c.feedback_status?' · Feedback: '+c.feedback_status:''}</span></button>)}{cursor&&<button className={button} disabled={busy} onClick={()=>void run(()=>list(cursor))}>Next page</button>}</div><div className="bg-white border rounded p-5 space-y-3"><h3>Create pending company</h3><input className={input} aria-label="Company name" value={companyName} onChange={e=>setCompanyName(e.target.value)}/><input className={input} aria-label="Company code" value={companyCode} onChange={e=>setCompanyCode(e.target.value)}/><button className={button} disabled={busy} onClick={()=>void run(()=>command({kind:'company.create',operationId:crypto.randomUUID(),name:companyName,code:companyCode}))}>Review and create with passkey</button>
 {selected?.state==='pending_owner'&&<><h3>First owner for {selected.name}</h3><label>Exact recipient email<input className={input} type="email" value={recipient} onChange={e=>setRecipient(e.target.value)}/></label><p>Nomination creates no business access. Reissue explicitly supersedes the old invitation.</p><button className={button} disabled={busy} onClick={()=>void run(()=>command({kind:selected.invitation_id?'owner.reissue':'owner.nominate',operationId:crypto.randomUUID(),companyId:selected.id,expectedVersion:selected.version,email:recipient,...(selected.invitation_id?{invitationId:selected.invitation_id}:{})}))}>{selected.invitation_id?'Reissue invitation':'Nominate first owner'}</button>{selected.invitation_id&&<button className={button} disabled={busy} onClick={()=>void run(()=>command({kind:'owner.cancel',operationId:crypto.randomUUID(),companyId:selected.id,expectedVersion:selected.version,invitationId:selected.invitation_id}))}>Cancel this pending invitation</button>}</>}
 </div></div></section>}
 {ready&&info.realm==='invitation'&&<section className="space-y-3"><button className={button} disabled={busy} onClick={()=>void run(async()=>setReview(await call('review')))}>Review nominated company</button>{review&&<><h2>Accept ownership of {review.name}</h2><p>This enables MFA policy for your identity and revokes older sessions. It grants company governance only. Transfer, delegation and emergency replacement are unavailable.</p><button className={button} disabled={busy} onClick={()=>void run(()=>command({kind:'owner.accept',operationId:crypto.randomUUID(),companyId:review.company_id,expectedVersion:review.version,invitationId:review.id}))}>Explicitly accept with passkey</button></>}</section>}
 {ready&&['owner','manager','manager_invitation'].includes(info.realm)&&<AccessManagers key={'managers:'+info.realm+info.securityVersion} realm={info.realm} call={call} completed={r=>{operation.current=String(r.operationId);setReceipt(JSON.stringify(r,null,2));clear();setInfo(null);pendingManagerInvite.current='';setRealm('manager');setMessage('Manager appointment accepted. Older sessions were revoked; sign in fresh with MFA.');}}/>}
 {ready&&info.realm==='owner'&&<p>Ownership transfer and additional governance remain unavailable.</p>}
 </>}
 {operation.current&&<button className={button} disabled={busy} onClick={()=>void run(async()=>setReceipt(JSON.stringify(await call('result',{operationId:operation.current}),null,2)))}>Check last operation receipt</button>}
 {receipt&&<pre className="bg-white border rounded p-4 whitespace-pre-wrap break-all">{receipt}</pre>}
 </div></main>;
}
