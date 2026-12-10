import React,{useState} from 'react';
export default function Developer(){
 const [password,setPassword]=useState(''),[issued,setIssued]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 async function manage(action){
  setBusy(true);setMessage('');setIssued('');
  try{
   const response=await fetch('/api/account',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,currentPassword:password})});
   const result=await response.json();
   if(!response.ok)throw Error(result.error||'Key update failed');
   setIssued(result.key||'');setMessage(result.key?'Save your key now. Generating another key replaces this one.':'API access revoked.');
  }catch(e){setMessage(e.message)}finally{setBusy(false);setPassword('')}
 }
 return <section className="panel"><h2>Developer API</h2><p>Use your server to send an Authorization header containing Bearer followed by your key.</p>
 <label>Account password<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>
 <button disabled={busy||!password} onClick={()=>manage('issue-api-key')}>Generate or replace key</button>
 <button disabled={busy||!password} onClick={()=>manage('revoke-api-key')}>Revoke key</button>
 {message&&<p role="status">{message}</p>}{issued&&<textarea aria-label="New API key" readOnly value={issued}/>}
 <p><code>GET /api/v1/wallet</code> — wallet balance in kobo.</p>
 <p><code>GET /api/v1/plans</code> — MELE plan IDs and retail prices in naira.</p>
 <p><code>POST /api/v1/purchase</code> — send JSON with kind, network, phone, amount in naira, your purchase PIN and a unique UUID requestId. For data include variationCode as mele: followed by the plan ID. Reuse the same requestId when retrying.</p>
 <p><code>GET /api/v1/purchase?reference=UUID</code> — check your order.</p></section>;
}
