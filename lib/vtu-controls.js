import {meleWallet,nairaKobo} from './provider-wallets.js';
import {sql,json} from './db.js';
import {communitySchema} from './community.js';

 const networks=['mtn','airtel','glo','t2mobile'];
 const segments=['subscriber','agent','vendor'];
 let ready;
 function vtuSchema(){if(!ready)ready=(async()=>{
 await communitySchema();
 await sql`CREATE TABLE IF NOT EXISTS yarima_app.vtu_price_rules(network text NOT NULL,code text NOT NULL,segment text NOT NULL,price_kobo bigint NOT NULL CHECK(price_kobo>0),enabled boolean NOT NULL DEFAULT true,PRIMARY KEY(network,code,segment))`;
 await sql`CREATE TABLE IF NOT EXISTS yarima_app.provider_switches(provider text PRIMARY KEY,enabled boolean NOT NULL)`;
 })().catch(e=>{ready=undefined;throw e});return ready}
 async function providerEnabled(provider){await vtuSchema();const [r]=await sql`SELECT enabled FROM yarima_app.provider_switches WHERE provider=${provider}`;return r?.enabled!==false}
 async function customerSegment(id){await vtuSchema();const [r]=await sql`SELECT segment FROM yarima_app.customer_segments WHERE user_id=${id}`;return segments.includes(r?.segment)?r.segment:'subscriber'}
 function config(){const key=process.env.VTU_NG_SECRET_KEY||'';if(!/^vtu_sk_(live|test)_/.test(key))throw Error('VTU API not configured');return {key,environment:key.startsWith('vtu_sk_live_')?'live':'sandbox',base:key.startsWith('vtu_sk_live_')?'https://api.vtu.ng/v1':'https://sandbox.vtu.ng/v1'}}
 async function read(path){const {base,key}=config();const r=await fetch(base+'/'+path,{headers:{Authorization:'Bearer '+key,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(9000)});if(!r.ok){const e=new Error('VTU HTTP '+r.status);e.status=r.status;throw e}return r.json()}
 const cache=new Map();
 async function cached(path,ttl){const hit=cache.get(path);if(hit&&hit.until>Date.now())return hit.data;const data=await read(path);cache.set(path,{data,until:Date.now()+ttl});return data}
 function kobo(n){return typeof n==='number'&&Number.isFinite(n)&&n>=0&&Number.isSafeInteger(Math.round(n*100))?Math.round(n*100):null}
 async function vtuWallet(){try{const {environment}=config(),d=await cached('wallet',60000);const w=d.data?.wallet||d.wallet||d.data||d;const balance=nairaKobo(w.balance),withdrawable=nairaKobo(w.withdrawable_balance);if(balance===null||(w.currency&&w.currency!=='NGN'))throw Error('Unrecognized balance response');return {available:true,environment,balance_kobo:balance,withdrawable_kobo:withdrawable,checkedAt:new Date(cache.get('wallet').until-60000).toISOString()}}catch(e){return {available:false,environment:(process.env.VTU_NG_SECRET_KEY||'').startsWith('vtu_sk_test_')?'sandbox':'unknown',message:e.status?'VTU HTTP '+e.status:'Balance unavailable; check configuration or response shape'}}}
 async function vtuCatalog(network,fresh=false){if(!networks.includes(network))throw Error('Unsupported network');const path='bills/data-plans?network='+network;const b=fresh?await read(path):await cached(path,60000);const list=Array.isArray(b.data)?b.data:Array.isArray(b.data?.plans)?b.data.plans:Array.isArray(b.plans)?b.plans:null;if(!list)throw Error('Invalid provider catalog');return list.flatMap(p=>{const amount=kobo(Number(p.amount));return typeof p.variation_code==='string'&&amount>0?[{variation_code:p.variation_code,name:String(p.name||p.variation_code),base_kobo:amount,fixed_price:!!p.fixed_price}]:[]})}
 async function rules(network,segment){await vtuSchema();return new Map((await sql`SELECT code,price_kobo::text,enabled FROM yarima_app.vtu_price_rules WHERE network=${network} AND segment=${segment}`).map(r=>[r.code,r]))}
 function retail(plan,rule){if(rule?.enabled===false)return null;const p=rule?Number(rule.price_kobo):plan.base_kobo;return Number.isSafeInteger(p)&&p>=plan.base_kobo&&p<=10000000?p:null}
 async function vtuCustomerPlans(network,id){if(!await providerEnabled('vtu'))return [];const [plans,segment]=await Promise.all([vtuCatalog(network),customerSegment(id)]);const r=await rules(network,segment);return plans.flatMap(p=>{const price=retail(p,r.get(p.variation_code));return price===null?[]:[{variation_code:p.variation_code,name:p.name,amount:price/100,fixed_price:p.fixed_price}]})}
 async function vtuPurchasePrice(network,code,id){const plans=await vtuCatalog(network,true);const p=plans.find(x=>x.variation_code===code);if(!p)return null;const r=await rules(network,await customerSegment(id));const price=retail(p,r.get(code));return price===null?null:{price,name:p.name}}
 async function vtuAdmin(req,res,u,section,b,reason){
 await vtuSchema();
 if(req.method==='GET'){
 if(section==='vtu-wallet'){const [wallet,mele,vtuEnabled,meleEnabled]=await Promise.all([vtuWallet(),meleWallet(),providerEnabled('vtu'),providerEnabled('mele')]);return json(res,200,{wallet,mele,vtuEnabled,meleEnabled,purchaseEnabled:process.env.VTU_PURCHASES_ENABLED==='true'});}
 if(section==='vtu-pricing'){const network=String(req.query.network||'mtn'),segment=String(req.query.segment||'subscriber');if(!networks.includes(network)||!segments.includes(segment))return json(res,400,{error:'Invalid filter'});try{const [plans,r]=await Promise.all([vtuCatalog(network),rules(network,segment)]);return json(res,200,{network,segment,plans:plans.map(p=>({...p,retail_kobo:retail(p,r.get(p.variation_code)),enabled:r.get(p.variation_code)?.enabled!==false,override_kobo:r.get(p.variation_code)?.price_kobo||null}))})}catch(e){return json(res,503,{error:'VTU catalog unavailable. Check API key and bills:read scope.'})}}
 }
 if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
 if(section==='vtu-wallet'&&b.action==='provider-switch'&&['vtu','mele'].includes(b.provider)&&typeof b.enabled==='boolean'){
 await sql`WITH changed AS (INSERT INTO yarima_app.provider_switches(provider,enabled) VALUES(${b.provider},${b.enabled}) ON CONFLICT(provider) DO UPDATE SET enabled=EXCLUDED.enabled RETURNING provider) INSERT INTO yarima_app.audit_logs(user_id,action,details) SELECT ${u.id},'admin.provider_switch',${JSON.stringify({provider:b.provider,enabled:b.enabled,reason})}::jsonb FROM changed`;
 return json(res,200,{ok:true});
 }
 if(section==='vtu-pricing'&&b.action==='vtu-price'){
 const {network,segment,code,priceKobo,enabled}=b;if(!networks.includes(network)||!segments.includes(segment)||typeof code!=='string'||!Number.isSafeInteger(priceKobo)||priceKobo<1||priceKobo>10000000||typeof enabled!=='boolean')return json(res,400,{error:'Invalid pricing rule'});
 let p;try{p=(await vtuCatalog(network,true)).find(x=>x.variation_code===code)}catch{return json(res,503,{error:'Provider catalog unavailable'})}
 if(!p||priceKobo<p.base_kobo)return json(res,409,{error:'Plan unavailable or price below provider listed amount'});
 await sql`WITH changed AS (INSERT INTO yarima_app.vtu_price_rules(network,code,segment,price_kobo,enabled) VALUES(${network},${code},${segment},${priceKobo},${enabled}) ON CONFLICT(network,code,segment) DO UPDATE SET price_kobo=EXCLUDED.price_kobo,enabled=EXCLUDED.enabled RETURNING code) INSERT INTO yarima_app.audit_logs(user_id,action,details) SELECT ${u.id},'admin.vtu_price',${JSON.stringify({network,segment,code,priceKobo,enabled,reason})}::jsonb FROM changed`;
 return json(res,200,{ok:true})
 }
 return json(res,400,{error:'Unknown operation'});
 }

export {vtuWallet,vtuAdmin,vtuCustomerPlans,vtuPurchasePrice,providerEnabled,customerSegment};
