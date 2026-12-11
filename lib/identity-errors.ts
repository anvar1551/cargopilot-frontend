/** Describe denied proof without revealing a factor match or echoing sensitive input. */
export function identityErrorMessage(error:unknown):string{
 const code=error instanceof Error?error.message:'';
 if(code==='totp_proof')return 'Code not accepted. Use a fresh code from your current authenticator. Codes from a replaced authenticator no longer work.';
 if(code==='recovery_proof')return 'Recovery code not accepted. Use an unused code from your current saved set.';
 if(['session','primary_required','recovery_expired','pending_factor'].includes(code))return 'This authentication check expired or is no longer available. Reopen sign-in or security and try again.';
 return code||'Authentication was not confirmed. Please try again.';
}
