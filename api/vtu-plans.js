import meleHandler from '../lib/mele-plans-handler.js';
import {ensureSchema,json,currentUser} from '../lib/db.js';
const cached=new Map();
const allowed=new Set(['mtn','airtel','glo','t2mobile','smile']);
export default async function handler(req,res){
 if(req.query?.provider==='ulamadata'){
  if(req.method!=='GET'){res.setHeader('Allow','GET');return json(res,405,{error:'Method not allowed'});}
  try{
   await ensureSchema();if(!await currentUser(req))return json(res,401,{error:'Please sign in.'});
   const network=String(req.query?.network||'MTN');
   if(!['MTN','Airtel','Glo','9mobile'].includes(network))return json(res,400,{error:'Invalid network.'});
   if(process.env.ULAMADATA_PLANS_ENABLED!=='true')return json(res,503,{error:'Ulamadata plan catalogue is not enabled yet.',plans:[]});
   const authorization=process.env.ULAMADATA_AUTHORIZATION||'';
   if(!authorization||authorization.length<8)return json(res,503,{error:'Ulamadata API authorization is not configured.',plans:[]});
   const cacheKey='ulamadata:'+network;const cachedUlama=cached.get(cacheKey);
   if(cachedUlama&&cachedUlama.expires>Date.now())return json(res,200,cachedUlama.payload);
   const ctrl=new AbortController();const timeout=setTimeout(()=>ctrl.abort(),12000);
   let response;try{response=await fetch('https://ulamadata.ng/api/data_plans',{headers:{Authorization:authorization,Accept:'application/json'},redirect:'error',cache:'no-store',signal:ctrl.signal});}finally{clearTimeout(timeout);}
   if(!response.ok)return json(res,502,{error:'Ulamadata could not return its data plans.',providerStatus:response.status,plans:[]});
   const body=await response.json();if(!Array.isArray(body))return json(res,502,{error:'Ulamadata returned an invalid plan catalogue.',plans:[]});
   const plans=body.filter(p=>p&&String(p.network).toLowerCase()===network.toLowerCase()).map(p=>({id:Number(p.plan_id),network:String(p.network),type:String(p.type||''),size:String(p.datasize||''),days:Number(p.day),price:Number(p.price)})).filter(p=>Number.isSafeInteger(p.id)&&p.id>0&&p.size&&Number.isFinite(p.days)&&p.days>0&&Number.isFinite(p.price)&&p.price>0).sort((a,b)=>a.price-b.price);
   const payload={provider:'ulamadata',mode:'live-catalog-read-only',network,plans};cached.set(cacheKey,{payload,expires:Date.now()+60000});return json(res,200,payload);
  }catch(e){console.error('Ulamadata plan catalogue error',e?.name==='AbortError'?'timeout':'request_error');return json(res,503,{error:e?.name==='AbortError'?'Ulamadata plan request timed out.':'Unable to load Ulamadata plans right now.',plans:[]});}
 }

 // MELE is the only enabled data catalogue; keep it independent of the legacy VTU switch.
 if(req.query?.provider==='mele')return meleHandler(req,res);
 if(process.env.VTU_PURCHASES_ENABLED!=='true')return json(res,503,{error:'Data plans are temporarily hidden.',plans:[]});
 if(req.method!=='GET'){res.setHeader('Allow','GET');return json(res,405,{error:'Method not allowed'});}
 try{
  await ensureSchema();if(!await currentUser(req))return json(res,401,{error:'Please sign in.'});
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
