import React,{useState,useEffect} from 'react';
import Admin from './Admin.jsx';
import './Admin.css';
const url='/api/wallet?admin=1&section=session';
export default function AdminGate(){
 const [state,setState]=useState('loading'),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{fetch(url,{cache:'no-store',credentials:'same-origin'}).then(r=>setState(r.ok?'ready':'login')).catch(()=>{setError('Unable to check session.');setState('login')})},[]);
 async function submit(e){e.preventDefault();setBusy(true);setError('');const b=Object.fromEntries(new FormData(e.currentTarget));try{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({...b,action:'login'})});const d=await r.json();if(!r.ok)throw Error(d.error||'Unable to sign in');setState('ready')}catch(e){setError(e.message)}finally{setBusy(false)}}
 async function logout(){try{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({action:'logout'})});if(!r.ok&&r.status!==401)throw Error('Sign-out failed');setState('login')}catch(e){setError(e.message)}}
 if(state==='ready')return <><div className="yr-admin-session"><span>Super Admin · secure session</span><button onClick={logout}>Sign out</button>{error&&<span role="alert">{error}</span>}</div><Admin onExpired={()=>setState('login')}/></>;
 if(state==='loading')return <main className="yr-admin-login"><p>Checking secure session…</p></main>;
 return <main className="yr-admin-login"><form onSubmit={submit}><img src="/logo.svg" alt="EL YARIMA"/><small>EL YARIMA DATA SUB</small><h1>Admin Portal</h1><p>Authorized administrators only.</p><label>Email or admin username<input name="username" required autoComplete="username" maxLength={254}/></label><label>Password<input name="password" required type="password" autoComplete="current-password" maxLength={128}/></label><label>Authenticator code<input name="otp" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code"/></label>{error&&<p role="alert">{error}</p>}<button disabled={busy}>{busy?'Verifying…':'Secure sign in'}</button><a href="/admin-setup.html">First-time admin credential setup</a><a href="/">Return to EL YARIMA</a></form></main>;
}