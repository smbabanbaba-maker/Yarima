import React,{useState,useEffect} from 'react';
const labels={electricity:'Electricity',tv:'Cable TV',exam_pin:'Exam PIN'};
export default function BillCheckout({kind,jamb,onReview}){
 const [providers,setProviders]=useState([]),[provider,setProvider]=useState(''),[type,setType]=useState('prepaid'),[plans,setPlans]=useState([]),[code,setCode]=useState(''),[number,setNumber]=useState(''),[amount,setAmount]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{let active=true;const category={tv:'cable',electricity:'electricity',exam_pin:'education'}[kind];
 fetch('/api/vtu-catalog?type='+category).then(r=>r.json()).then(d=>{if(!active)return;const items=(d.catalog?.data||[]).flatMap(g=>g.providers||[]).filter(p=>kind!=='exam_pin'||(jamb?p.slug==='jamb':p.slug!=='jamb'));setProviders(items);if(!items.length)setError('Provider catalog unavailable.');}).catch(()=>active&&setError('Catalog unavailable'));return()=>{active=false}},[kind,jamb]);
 useEffect(()=>{let active=true;setPlans([]);setCode('');setAmount('');if(!provider||kind==='electricity')return;const q=new URLSearchParams({billOptions:kind,provider,type});
 fetch('/api/vtu-catalog?'+q).then(r=>r.json()).then(d=>{if(active){setPlans(d.plans||[]);setError(d.error||'');}}).catch(()=>active&&setError('Plans unavailable'));return()=>{active=false}},[kind,provider,type]);
 async function review(e){e.preventDefault();setBusy(true);setError('');const b={kind,network:provider,phone:number,amount:Number(amount),variationCode:kind==='electricity'?type:type+':'+code};try{
 const r=await fetch('/api/vtu-catalog?quote=1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});const d=await r.json();if(!r.ok)throw Error(d.error||'Unable to verify');
 onReview({...b,requestId:crypto.randomUUID(),cost:b.amount,detail:[d.name,d.customer].filter(Boolean).join(' · ')});
 }catch(err){setError(err.message)}finally{setBusy(false)}}
 const types=providers.find(p=>p.slug===provider)?.service_types||[];
 return <form className="panel purchase-panel" onSubmit={review}><h2>{labels[kind]}</h2><label className="field-label">Provider<select required value={provider} onChange={e=>{const p=providers.find(x=>x.slug===e.target.value);setProvider(e.target.value);setType(kind==='electricity'?'prepaid':kind==='tv'?'change':p?.service_types?.[0]||'result_checker')}}><option value="">Select provider</option>{providers.map(p=><option key={p.slug} value={p.slug}>{p.name}</option>)}</select></label>
 {(kind==='electricity'||types.length>0)&&kind!=='tv'&&<label className="field-label">Type<select value={type} onChange={e=>setType(e.target.value)}>{(kind==='electricity'?['prepaid','postpaid']:types).map(t=><option key={t}>{t}</option>)}</select></label>}
 {kind!=='electricity'&&<label className="field-label">Package<select required value={code} onChange={e=>{setCode(e.target.value);setAmount(plans.find(x=>x.variation_code===e.target.value)?.amount||'')}}><option value="">Select package</option>{plans.map(p=><option key={p.variation_code} value={p.variation_code}>{p.name} · ₦{p.amount}</option>)}</select></label>}
 <label className="field-label">{kind==='electricity'?'Meter number':kind==='tv'?'Smartcard number':jamb?'JAMB profile ID':'Contact phone'}<input required inputMode="numeric" pattern="[0-9]{5,20}" value={number} onChange={e=>setNumber(e.target.value)}/></label>
 <label className="field-label">Amount (₦)<input required type="number" min="0.01" max="100000" step="0.01" readOnly={kind!=='electricity'} value={amount} onChange={e=>setAmount(e.target.value)}/></label>
 {error&&<p role="alert">{error}</p>}<button className="btn btn-primary" disabled={busy}>{busy?'Verifying…':'Verify and review'}</button></form>
}
