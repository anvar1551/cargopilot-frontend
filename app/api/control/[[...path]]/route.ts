import {NextRequest} from 'next/server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
async function forward(request:NextRequest,context:{params:Promise<{path?:string[]}>}){
 if(process.env.CARGOPILOT_PREVIEW_MODE==='1')return Response.json({error:'Control plane unavailable'},{status:404});
 if(process.env.CARGOPILOT_CONTROL_WEB_ENABLED!=='true')return Response.json({error:'Control plane unavailable'},{status:404});
 const segments=(await context.params).path??[];
 if(!segments.length||segments.some(p=>! /^[a-z-]+$/.test(p)))return Response.json({error:'Invalid route'},{status:404});
 const backend=new URL(process.env.CARGOPILOT_CONTROL_BACKEND_URL??'');
 if(!['127.0.0.1','localhost'].includes(backend.hostname)||backend.protocol!=='http:')throw Error('Private control backend required');
 const headers=new Headers();
 for(const name of ['origin','content-type','x-csrf-token']){const value=request.headers.get(name);if(value)headers.set(name,value);}
 // No business cookie, bearer credentials or arbitrary forwarding headers cross realms.
 const cookie=request.cookies.get('__Host-cargopilot-control')?.value;
 if(cookie&&/^[A-Za-z0-9_-]{43}$/.test(cookie))headers.set('Cookie','__Host-cargopilot-control='+cookie);
 const body=request.method==='POST'?await request.text():undefined;
 if(body&&Buffer.byteLength(body)>32768)return Response.json({error:'Input too large'},{status:413});
 try{
  const response=await fetch(new URL('/api/auth/control/'+segments.join('/')+request.nextUrl.search,backend),{
   method:request.method,headers,body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
  const result=new Headers({'Content-Type':'application/json','Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
  const setCookie=response.headers.get('set-cookie');if(setCookie?.startsWith('__Host-cargopilot-control='))result.set('Set-Cookie',setCookie);
  return new Response(await response.text(),{status:response.status,headers:result});
 }catch{return Response.json({error:'Result unconfirmed. Check the operation receipt before retrying.'},{status:503,headers:{'Cache-Control':'no-store'}});}
}
export const GET=forward;
export const POST=forward;
