'use client';
import {useEffect,useRef,useState} from 'react';
import {startAuthentication} from '@simplewebauthn/browser';
type Appointment={id:string;company_id:string;recipient_email?:string;name:string;version:number;state:string;profiles:string[];warehouse_ids:string[];expires_at:string;live?:string;warehouses?:{id:string;name:string}[]};
type Inventory={companyId?:string;name?:string;profiles?:string[];warehouses?:{id:string;name:string}[];items?:Appointment[];appointment?:Appointment;nextCursor?:string|null;warehouseInventoryTruncated?:boolean};
const labels:Record<string,string>={'operational-clerk.v1':'Clerk','operational-dispatcher.v1':'Dispatcher','operational-warehouse.v1':'Warehouse staff'};
type ControlCall=<T=Record<string,unknown>>(path:string,body?:unknown)=>Promise<T>;
type ActionOptions={ceremonyId:string;options:Parameters<typeof startAuthentication>[0]['optionsJSON']};
export default function AccessManagers({realm,call,completed}:{realm:string;call:ControlCall;completed:(result:Record<string,unknown>)=>void}){
 const [data,setData]=useState<Inventory|null>(null),[message,setMessage]=useState('Loading access managers…'),[busy,setBusy]=useState(false),[email,setEmail]=useState(''),[profiles,setProfiles]=useState<string[]>([]),[warehouses,setWarehouses]=useState<string[]>([]),[reason,setReason]=useState(''),[receipt,setReceipt]=useState('');
 const live=useRef(true),working=useRef(false),operation=useRef('');const button='rounded bg-emerald-900 px-4 py-2 text-white disabled:opacity-50',input='w-full rounded border bg-white p-3';
 async function run(fn:()=>Promise<void>){if(working.current)return;working.current=true;setBusy(true);try{await fn();}catch(e){if(live.current)setMessage(e instanceof Error?e.message:'Unconfirmed. Check the original receipt before retrying.');}finally{working.current=false;if(live.current)setBusy(false);}}
 async function load(cursor?:string){const r=await call<Inventory>('managers'+(cursor?'?cursor='+encodeURIComponent(cursor):''));if(live.current){setData(r);setMessage('Authority comes from the accepted appointment, not a role label.');}}
 useEffect(()=>{live.current=true;void run(()=>load());return()=>{live.current=false;};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);
 async function command(action:Record<string,unknown>){operation.current=String(action.operationId);setReceipt('');const p=await call<ActionOptions>('managers/options',action),response=await startAuthentication({optionsJSON:p.options});
  const proof=await call<{approvalId:string}>('managers/verify',{ceremonyId:p.ceremonyId,response}),r=await call('managers/command',{action,approvalId:proof.approvalId});
  if(!live.current)return;setReceipt(JSON.stringify(r,null,2));if(r.loginRequired){completed(r);return;}await load();setMessage('Authoritative manager receipt confirmed.');}
 const selectedWarehouse=profiles.includes('operational-warehouse.v1');
 return <section className="space-y-4 rounded-xl border bg-white p-5" aria-label="Access managers"><h2 className="text-2xl font-bold">Access managers</h2><p role="status">{message}</p>
 <p>Appointments grant access administration only. Shipment, finance, cash, driver, location and linehaul execution require their separate authorized workflows.</p>
 {realm==='owner'&&data&&<>
 <h3 className="font-bold">Appoint an operational access manager in {data.name}</h3><p>Use an existing identity. The person must verify their email, complete MFA and explicitly accept. Changing the ceiling requires revocation and a new accepted appointment.</p>
 <label>Manager email<input className={input} type="email" value={email} onChange={e=>setEmail(e.target.value)}/></label>
 <fieldset><legend>Profiles the manager may assign</legend>{data.profiles?.map(p=><label className="block" key={p}><input type="checkbox" checked={profiles.includes(p)} onChange={e=>{setProfiles(v=>e.target.checked?[...v,p]:v.filter(x=>x!==p));if(p==='operational-warehouse.v1'&&!e.target.checked)setWarehouses([]);}}/> {labels[p]??p} {p==='operational-warehouse.v1'?'— selected warehouses':'— exact company'}</label>)}</fieldset>
 {selectedWarehouse&&<fieldset><legend>Exact warehouse ceiling</legend>{data.warehouses?.map(w=><label className="block" key={w.id}><input type="checkbox" checked={warehouses.includes(w.id)} onChange={e=>setWarehouses(v=>e.target.checked?[...v,w.id]:v.filter(x=>x!==w.id))}/> {w.name}</label>)}{data.warehouseInventoryTruncated&&<p>First50 warehouses only. Do not infer this is a full directory.</p>}</fieldset>}
 <label>Appointment or revocation reason<input className={input} value={reason} onChange={e=>setReason(e.target.value)} maxLength={500}/></label>
 <button className={button} disabled={busy||!email||!profiles.length||reason.trim().length<8||selectedWarehouse&&!warehouses.length} onClick={()=>void run(()=>command({kind:'manager.appoint',operationId:crypto.randomUUID(),companyId:data.companyId,email:email.trim().toLowerCase(),profiles:[...profiles].sort(),warehouseIds:selectedWarehouse?[...warehouses].sort():[],reason:reason.trim()}))}>Confirm appointment with passkey</button>
 <div className="space-y-3">{data.items?.map(a=><article key={a.id} className="space-y-2 rounded border p-4"><h3>{a.name} · {a.recipient_email}</h3><p>{a.state}{a.state==='accepted'&&a.live!=='true'?' — dependency/security state blocked':''} · {a.profiles.map(p=>labels[p]??p).join(', ')}</p><p>{a.warehouse_ids.length?a.warehouse_ids.map(id=>data.warehouses?.find(w=>w.id===id)?.name??'Warehouse '+id.slice(0,8)).join(', '):'Exact company'}</p><details><summary>Technical details</summary><p>{a.id} · version {a.version}</p></details>
 {['pending','accepted'].includes(a.state)&&<button className={button} disabled={busy||reason.trim().length<8} onClick={()=>void run(()=>command({kind:'manager.revoke',operationId:crypto.randomUUID(),companyId:data.companyId,appointmentId:a.id,expectedVersion:a.version,reason:reason.trim()}))}>{a.state==='pending'?'Cancel pending appointment':'Revoke appointment and dependent operational access'}</button>}</article>)}</div>
 {data.nextCursor&&<button className={button} disabled={busy} onClick={()=>void run(()=>load(data.nextCursor!))}>Next managers</button>}
 </>}
 {data?.appointment&&<><h3 className="font-bold">Your appointment in {data.appointment.name}</h3><p>{data.appointment.state} · {data.appointment.profiles.map(p=>labels[p]??p).join(', ')}</p><p>Company profiles apply only to this company. Warehouse profile ceiling: {data.appointment.warehouses?.map(w=>w.name).join(', ')||'none'}.</p>
 <p>Owner or manager security-generation changes freeze this dependency. Recovery does not silently restore it. Revocation removes dependent operational access and sessions; unrelated access is preserved.</p>
 {realm==='manager_invitation'&&<button className={button} disabled={busy} onClick={()=>void run(()=>command({kind:'manager.accept',operationId:crypto.randomUUID(),companyId:data.appointment!.company_id,appointmentId:data.appointment!.id,expectedVersion:data.appointment!.version}))}>Explicitly accept manager appointment with passkey</button>}
 {realm==='manager'&&<a href="/login" className="underline">Sign in to the dashboard, then open Users &amp; access</a>}
 </>}
 {operation.current&&<button className={button} disabled={busy} onClick={()=>void run(async()=>setReceipt(JSON.stringify(await call('result',{operationId:operation.current}),null,2)))}>Check manager operation receipt</button>}
 {receipt&&<pre className="whitespace-pre-wrap break-all rounded border p-3">{receipt}</pre>}
 </section>;
}
