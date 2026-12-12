"use client";
import {useEffect,useState} from 'react';

/** Secret stays in component memory. Never use a remote QR renderer or browser storage. */
export default function AuthenticatorQR({uri}:{uri:string}){
 const [image,setImage]=useState(''),[failed,setFailed]=useState(false);
 useEffect(()=>{
  let current=true;setImage('');setFailed(false);
  if(!uri.startsWith('otpauth://totp/')){setFailed(true);return;}
  void import('qrcode').then(qr=>qr.toDataURL(uri,{width:256,margin:4,errorCorrectionLevel:'M'}))
   .then(value=>{if(current)setImage(value);}).catch(()=>{if(current)setFailed(true);});
  return()=>{current=false;};
 },[uri]);
 return <div data-secret aria-label="Private authenticator setup">
  {image?<>
   {/* Local data URI only; Next image optimization must never receive the enrollment secret. */}
   {/* eslint-disable-next-line @next/next/no-img-element */}
   <img src={image} width={256} height={256} alt="Private authenticator enrollment QR" className="max-w-full"/>
   <p>Scan this code directly with your authenticator app. Keep it private.</p>
  </>:<p role="status">{failed?'QR unavailable. Use the manual setup key below.':'Preparing private QR…'}</p>}
 </div>;
}
