import {serviceEnabled} from '../lib/admin-control.js';
import meleHandler from '../lib/mele-plans-handler.js';
import {ensureSchema,json,currentUser} from '../lib/db.js';
const cached=new Map();
const allowed=new Set(['mtn','airtel','glo','t2mobile','smile']);
export default async function handler(req,res){
 if(req.query?.provider==='mele')return meleHandler(req,res);
 if(req.method!=='GET'){res.setHeader('Allow','GET');return json(res,405,{error:'Method not allowed'});}
 try{
  await ensureSchema();if(!await currentUser(req))return json(res,401,{error:'Please sign in.'});
  if(!await serviceEnabled('data'))return json(res,503,{error:'Data service disabled.'});
  const network=String(req.query?.network||'').toLowerCase();
  if(!allowed.has(network))return json(res,400,{error:'Invalid network.'});
  const key=process.env.VTU_NG_SECRET_KEY;
  if(!key||!/^vtu_sk_(live|test)_/.test(key))return json(res,503,{error:'Data service is not configured.'});
  const base=key.startsWith('vtu_sk_test_')?'https://sandbox.vtu.ng/v1':'https://api.vtu.ng/v1';
  const recent=cached.get(network);
  if(recent&&recent.expires>Date.now())return json(res,200,recent.payload);
  const ctrl=new AbortController();const timeout=setTimeout(()=>ctrl.abort(),9000);
  let response;try{response=await fetch(base+'/bills/data-plans?network='+encodeURIComponent(network),{headers:{Authorization:'Bearer '+key,Accept:'application/json'},signal:ctrl.signal});}finally{clearTimeout(timeout)}
  if(!response.ok){let code='provider_unavailable';try{const e=await response.json();code=String(e?.error?.code||code).slice(0,70)}catch{};return json(res,502,{error:'Unable to retrieve data plans.',providerStatus:response.status,providerCode:code})}
  const body=await response.json();const list=Array.isArray(body?.data)?body.data:Array.isArray(body?.data?.plans)?body.data.plans:Array.isArray(body?.plans)?body.plans:[];
  const plans=list.filter(p=>p&&typeof p.variation_code==='string'&&Number.isFinite(Number(p.amount))&&Number(p.amount)>0).map(p=>({variation_code:p.variation_code,name:String(p.name||p.variation_code),amount:Number(p.amount),fixed_price:!!p.fixed_price}));
  const payload={network,provider:'network-service',mode:'read-only',plans};cached.set(network,{payload,expires:Date.now()+60000});return json(res,200,payload);
 }catch(e){const cause=String(e?.cause?.code||'');const category=e?.name==='AbortError'?'provider_timeout':e instanceof TypeError?'provider_network_error':'internal_error';console.error('VTU data plans error',category,cause.slice(0,40));return json(res,503,{error:category==='provider_network_error'?'Data service connection failed. Please retry shortly.':category==='provider_timeout'?'Data service took too long to respond.':'Unable to load live plans right now.',diagnosticCode:category})}
}
