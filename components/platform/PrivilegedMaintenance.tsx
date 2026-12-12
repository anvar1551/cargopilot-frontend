'use client';
import {useEffect,useRef,useState} from 'react';
import {startAuthentication,startRegistration} from '@simplewebauthn/browser';
type State={profile:string;policyVersion:number;keys?:string[];intentId?:string;kind?:string;reason?:string;expiresAt?:string;candidates?:{id:string}[];requiredKeys?:string[];codesSaved?:boolean};
export default function PrivilegedMaintenance({call,done,restricted}:{call:(path:string,body?:unknown)=>Promise<any>;done:()=>Promise<void>;restricted:boolean}){
 const [state,setState]=useState<State|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[target,setTarget]=useState(''),[reason,setReason]=useState('');
 const [codes,setCodes]=useState<string[]>([]),[setId,setSetId]=useState(''),[saved,setSaved]=useState(false),[review,setReview]=useState(''),[request,setRequest]=useState('');
 const [proofs,setProofs]=useState<Record<string,string>>({}),[reviewId,setReviewId]=useState('');const live=useRef(true),working=useRef(false),operation=useRef('');
 const button='rounded bg-emerald-900 text-white px-4 py-2 disabled:opacity-50',input='border rounded p-3 w-full bg-white';
 async function load(){const r=await call('maintenance/status');if(live.current){setState(r);setTarget(v=>v||r.keys?.[0]||'');}}
 async function run(fn:()=>Promise<void>){if(working.current)return;working.current=true;setBusy(true);try{await fn();}catch(e){if(live.current)setMessage(e instanceof Error?e.message:'Not confirmed. Check the receipt before retrying.');}finally{working.current=false;if(live.current)setBusy(false);}}
 useEffect(()=>{live.current=true;void run(load);return()=>{live.current=false;};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);
 async function prove(purpose:'codes'|'complete'){const p=await call('maintenance/proof/options',{purpose});const response=await startAuthentication({optionsJSON:p.options});return call('maintenance/proof/verify',{ceremonyId:p.ceremonyId,response});}
 return <section className="bg-white border rounded-xl p-5 space-y-4" aria-label="Privileged authenticator maintenance">
 <h2 className="text-xl font-bold">Privileged authenticator maintenance</h2><p>No business access is issued here. Quarantine revokes your sessions; completing maintenance requires fresh sign-in.</p>
 <p role="status">{message}</p>
 {!state?<p>Loading current policy…</p>:!state.intentId?<>
 <p>{state.profile} · policy version {state.policyVersion}. Use a surviving reviewed passkey. Losing all factors requires your password and a saved recovery code; there is no support bypass.</p>
 <label>Authenticator being replaced<select className={input} value={target} onChange={e=>setTarget(e.target.value)} disabled={busy}>{state.keys?.map((k,i)=><option key={k} value={k}>Reviewed authenticator {i+1} · {k.slice(0,12)}</option>)}</select></label>
 <details><summary>Exact credential identifiers</summary>{state.keys?.map(k=><p className="break-all" key={k}>{k}</p>)}</details>
 <label>Reason<input className={input} value={reason} onChange={e=>setReason(e.target.value)} maxLength={500}/></label>
 <button className={button} disabled={busy||reason.trim().length<8||!target} onClick={()=>void run(async()=>{operation.current=crypto.randomUUID();const action={operationId:operation.current,targetId:target,expectedPolicyVersion:state.policyVersion,reason:reason.trim()};
 const p=await call('maintenance/repair/options',action),response=await startAuthentication({optionsJSON:p.options}),a=await call('maintenance/repair/verify',{ceremonyId:p.ceremonyId,response});
 await call('maintenance/repair/begin',{action,approvalId:a.approvalId});await done();await load();setMessage('Quarantined. Old sessions are revoked.');})}>Prove surviving key and quarantine</button>
 </>:<>
 <p><strong>Restricted {state.kind}</strong> · {state.profile} · deadline {state.expiresAt}. Closing this page does not release quarantine. Resume requires fresh password plus a surviving key or another saved code.</p>
 <p>{state.candidates?.length??0} staged replacements. {state.kind==='repair'?'One new authenticator':'Two new authenticators'} required. Operator keys must be device-bound and physically independent; two credentials on one device do not meet the policy.</p>
 <button className={button} disabled={busy||(state.candidates?.length??0)>=(state.kind==='repair'?1:2)} onClick={()=>void run(async()=>{const p=await call('maintenance/candidate/options',{}),response=await startRegistration({optionsJSON:p.options});await call('maintenance/candidate/confirm',{ceremonyId:p.ceremonyId,response});setProofs({});setReviewId('');await load();setMessage('Candidate staged only. Authority remains quarantined.');})}>Enroll replacement candidate</button>
 <button className={button} disabled={busy||!state.candidates?.length} onClick={()=>void run(async()=>{const p=await prove('codes'),r=await call('maintenance/codes/generate',{proofId:p.proofId});setCodes(r.codes);setSetId(r.setId);setSaved(false);setProofs({});setReviewId('');await load();})}>Prove new key and prepare recovery codes</button>
 {codes.length>0&&<div data-secret className="border p-4"><p>Displayed once. Save privately; never send these to a witness or support.</p><pre>{codes.join('\n')}</pre><label><input type="checkbox" checked={saved} onChange={e=>setSaved(e.target.checked)}/> I saved them privately</label><button className={button} disabled={busy||!saved} onClick={()=>void run(async()=>{await call('maintenance/codes/acknowledge',{setId,saved:true});setCodes([]);setSaved(false);await load();})}>Acknowledge and hide codes</button></div>}
 {state.codesSaved&&<><p>Prove each required key separately, then obtain the independent witness’s signed review of this exact session, candidate set and action. Proofs/review expire after five minutes.</p>
 <button className={button} disabled={busy} onClick={()=>void run(async()=>{const p=await prove('complete');setProofs(v=>({...v,[p.credentialId]:p.proofId}));setMessage('Key proof recorded. Use a different required authenticator for the next proof.');})}>Prove a required authenticator</button>
 <p>{Object.keys(proofs).length} of {state.requiredKeys?.length} exact key proofs</p>
 <button className={button} disabled={busy} onClick={()=>void run(async()=>{setRequest(JSON.stringify(await call('maintenance/review-intent'),null,2));})}>Prepare witness review request</button>
 {request&&<details open><summary>Non-secret exact review request</summary><pre className="whitespace-pre-wrap break-all">{request}</pre><p>The independently configured witness signs this request offline after checking the actual devices. No key is supplied to CargoPilot.</p></details>}
 <label>Signed witness response (JSON)<textarea className={input} value={review} onChange={e=>setReview(e.target.value)} rows={4}/></label>
 <button className={button} disabled={busy||!review} onClick={()=>void run(async()=>{const r=await call('maintenance/review',JSON.parse(review));setReviewId(r.reviewId);setReview('');setMessage('Signed review accepted for this context.');})}>Validate signed review</button>
 <button className={button} disabled={busy||!reviewId||Object.keys(proofs).length!==state.requiredKeys?.length} onClick={()=>void run(async()=>{operation.current=crypto.randomUUID();const r=await call('maintenance/complete',{operationId:operation.current,proofIds:Object.values(proofs),reviewId});setCodes([]);setProofs({});setReviewId('');setMessage(r.restored?'Server confirmed policy restoration. Sign out and authenticate fresh.':'Result unconfirmed; check receipt.');})}>Confirm exact policy restoration</button>
 </>}
 </>}
 {operation.current&&<button className={button} disabled={busy} onClick={()=>void run(async()=>{const r=await call('result',{operationId:operation.current});setMessage(JSON.stringify(r));})}>Check maintenance receipt</button>}
 {restricted&&<p>Shipment, finance, location, delegation and company administration remain unavailable during maintenance.</p>}
 </section>;
}
