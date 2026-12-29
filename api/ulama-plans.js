import {ensureSchema,json,currentUser} from '../lib/db.js';

const cache = new Map();
const allowed = new Set(['MTN','Airtel','Glo','9mobile']);

export default async function handler(req,res){
 if(req.method!=='GET'){res.setHeader('Allow','GET');return json(res,405,{error:'Method not allowed'});}
 try{
  await ensureSchema();
  if(!await currentUser(req))return json(res,401,{error:'Please sign in.'});
  const network=String(req.query?.network||'MTN');
  if(!allowed.has(network))return json(res,400,{error:'Invalid network.'});
  if(process.env.ULAMADATA_PLANS_ENABLED!=='true')return json(res,503,{error:'Ulamadata plan catalogue is not enabled yet.',plans:[]});
  const cached=cache.get(network);
  if(cached&&cached.expires>Date.now())return json(res,200,cached.payload);
  const authorization=process.env.ULAMADATA_AUTHORIZATION||'';
  if(!authorization||authorization.length<8)return json(res,503,{error:'Ulamadata API authorization is not configured.',plans:[]});
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),12000);
  let response;
  try{
   response=await fetch('https://ulamadata.ng/api/data_plans',{
    method:'GET',headers:{Authorization:authorization,Accept:'application/json'},
    redirect:'error',cache:'no-store',signal:controller.signal
   });
  }finally{clearTimeout(timer);}
  if(!response.ok)return json(res,502,{error:'Ulamadata could not return its data plans.',providerStatus:response.status,plans:[]});
  const body=await response.json();
  if(!Array.isArray(body))return json(res,502,{error:'Ulamadata returned an invalid plan catalogue.',plans:[]});
  const plans=body.filter(p=>p&&String(p.network).toLowerCase()===network.toLowerCase())
   .map(p=>({id:Number(p.plan_id),network:String(p.network),type:String(p.type||''),size:String(p.datasize||''),days:Number(p.day),price:Number(p.price)}))
   .filter(p=>Number.isSafeInteger(p.id)&&p.id>0&&p.size&&Number.isFinite(p.days)&&p.days>0&&Number.isFinite(p.price)&&p.price>0)
   .sort((a,b)=>a.price-b.price);
  const payload={provider:'ulamadata',mode:'live-catalog-read-only',network,plans};
  cache.set(network,{payload,expires:Date.now()+60000});
  return json(res,200,payload);
 }catch(error){
  const timedOut=error?.name==='AbortError';
  console.error('Ulamadata plans catalog failed',timedOut?'timeout':'request_error');
  return json(res,503,{error:timedOut?'Ulamadata plan request timed out.':'Unable to load Ulamadata plans right now.',plans:[]});
 }
}
