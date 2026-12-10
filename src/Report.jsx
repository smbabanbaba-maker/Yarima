import React,{useEffect,useState} from 'react';
import {ArrowLeft,BarChart3,CalendarDays,Clock,Layers,RotateCcw,ShoppingCart,Users} from 'lucide-react';
import './Report.css';
const money=k=>'₦'+(Number(k)/100).toLocaleString('en-NG',{maximumFractionDigits:2});
const serviceNames={airtime:'Airtime',data:'Data',electricity:'Electricity',tv:'Cable TV',exam_pin:'Exam PIN'};
const localTime=t=>new Date(t).toLocaleString('en-NG',{timeZone:'Africa/Lagos',dateStyle:'short',timeStyle:'short'});
function Metric({Icon,label,value}){
 return <div className="report-metric"><Icon size={22}/><div><small>{label}</small><strong>{value}</strong></div></div>;
}
function DailySales({daily,start,end}){
 const values=[];
 for(let t=Date.parse(start);t<=Date.parse(end);t+=86400000)values.push(Number(daily?.[new Date(t).toISOString().slice(0,10)]||0));
 const max=Math.max(1,...values),x=i=>4+(values.length===1?140:280*i/(values.length-1)),y=v=>76-70*v/max;
 return <section><h3>Daily sales</h3><svg viewBox="0 0 288 82" role="img" aria-label={'Daily sales, peak '+money(Math.max(...values))}><path d="M4 76H284 M4 41H284 M4 6H284" fill="none" stroke="#e6e9ef"/><polyline fill="none" stroke="#152e60" strokeWidth="2.5" points={values.map((v,i)=>x(i)+','+y(v)).join(' ')}/>{values.length<32&&values.map((v,i)=><circle key={i} cx={x(i)} cy={y(v)} r="2.8" fill="#152e60"><title>{money(v)}</title></circle>)}</svg><small className="report-range">{start}<span>{end}</span></small></section>;
}
export default function Report({admin=false,onBack,version=0}){
 const [days,setDays]=useState('7'),[start,setStart]=useState(''),[end,setEnd]=useState(''),[data,setData]=useState(null),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 const custom=days==='custom',ready=!custom||(start&&end&&start<=end);
 useEffect(()=>{
  const controller=new AbortController();setData(null);setError('');
  if(!ready)return;
  const q=new URLSearchParams(admin?{admin:'1',section:'analytics'}:{section:'spending'});
  if(custom){q.set('start',start);q.set('end',end)}else q.set('days',days);
  fetch('/api/wallet?'+q,{cache:'no-store',signal:controller.signal}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error||'Report unavailable');if(!controller.signal.aborted)setData(d)}).catch(e=>{if(!controller.signal.aborted)setError(e.message)});
  return()=>controller.abort();
 },[days,start,end,admin,ready,custom,version,retry]);
 const a=data?.admin,services=data?.services||[];
 return <div className="yr-report">
 {!admin&&<><button className="report-back" onClick={onBack}><ArrowLeft size={17}/> Activity</button><h2>My Spending</h2></>}
 <div className="report-tabs">{[['1','Today'],['7','7 days'],['30','30 days'],['custom','Choose dates']].map(([v,l])=><button key={v} aria-label={l} aria-pressed={days===v} onClick={()=>setDays(v)}>{v==='custom'?<CalendarDays size={18}/>:l}</button>)}</div>
 {custom&&<div className="report-dates"><label>From<input type="date" value={start} max={end||undefined} onChange={e=>setStart(e.target.value)}/></label><label>To<input type="date" value={end} min={start||undefined} onChange={e=>setEnd(e.target.value)}/></label></div>}
 {!ready?<p>Select a start and end date.</p>:error?<p role="alert">{error} <button onClick={()=>setRetry(retry+1)}>Retry</button></p>:!data?<p role="status">Loading report…</p>:<>
 <div className="report-metrics"><Metric Icon={Layers} label={admin?'Sales':'Total spent'} value={money(data.sales)}/>{admin?<><Metric Icon={BarChart3} label="Gross profit" value={a.profit===null&&Number(a.uncosted)>0?'Unavailable':money(a.profit||0)}/><Metric Icon={Users} label="Buyers" value={a.buyers}/><Metric Icon={RotateCcw} label="Refunds" value={money(data.refunded)}/></>:<Metric Icon={ShoppingCart} label="Completed purchases" value={data.purchases}/>}</div>
 {admin?<>{a.uncosted>0&&<small>Wholesale cost missing for {a.uncosted} completed purchase(s). Gross profit includes recorded costs only.</small>}
 <details className="report-highlight"><summary><Clock size={18}/> {a.pending} pending orders · {money(a.pendingAmount)}</summary>{(a.pendingRows||[]).map(p=><p key={p.reference}>{p.provider} · {money(p.amount_kobo)}<small>{localTime(p.created_at)} · {p.reference}</small></p>)}{a.pending>20&&<small>Showing the 20 oldest orders in this period.</small>}</details>
 <DailySales daily={a.daily} start={data.start} end={data.end}/><section><h3>Data providers</h3>{(a.providers||[]).map(p=><div className="report-row" key={p.label}><span>{p.label}<small>{p.completed} completed / {p.attempts} orders</small></span><b>{money(p.total)}</b></div>)}{!a.providers?.length&&<p>No data orders in this period.</p>}</section></>:<>
 <section><h3>Spending by service</h3>{services.map((v,i)=><div className="report-bar" key={v.label}><span>{serviceNames[v.label]||v.label}</span><i style={{width:(100*Number(v.total)/Number(services[0].total))+'%',background:['#142d60','#c09224','#158779'][i%3]}}/><b>{money(v.total)}</b></div>)}{!services.length&&<p>No completed purchases in this period.</p>}</section><div className="report-highlight"><RotateCcw size={19}/> Refunds received <b>{money(data.refunded)}</b></div>
 <section><h3>Recent activity</h3>{(data.recent||[]).map(v=><details key={v.reference}><summary>{v.label||'Purchase'}<b>{v.status==='wallet refund'?'+':''}{money(v.amount_kobo)}</b></summary><small>{v.status} · {localTime(v.created_at)} · {v.reference}</small></details>)}{!data.recent?.length&&<p>No purchases or refunds in this period.</p>}</section></>}
 </>}</div>
}
