import {operationalSettings} from '../lib/operations.js';
import {serviceEnabled,priceControls,effectiveMelePrice} from '../lib/admin-control.js';
import {randomUUID,scrypt as scryptCb,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
const scrypt=promisify(scryptCb);
async function checkPin(pin,stored){const [salt,hash]=String(stored||'').split(':');if(!salt||!hash)return false;const expected=Buffer.from(hash,'hex');const actual=Buffer.from(await scrypt(pin,salt,64));return expected.length===actual.length&&timingSafeEqual(expected,actual);}

import {sql,ensureSchema,json,currentUser} from '../lib/db.js';
import {meleLive,melePlans,meleStatus,retailKobo} from '../lib/mele.js';
import {settleOrder} from '../lib/order-settlement.js';
import {developerUser} from '../lib/developer.js';
import {billQuote,isBill,vtuRead} from '../lib/bills.js';
const networks=new Set(['mtn','airtel','glo','t2mobile']);
export default async function handler(req,res){
 const developer=req.query?.developer==='purchase';
 const authenticate=developer?developerUser:currentUser;
 if(req.method==='GET'){try{await ensureSchema();const u=await authenticate(req);if(!u)return json(res,401,{error:'Please sign in.'});const ref=String(req.query?.reference||'');if(!/^[a-f0-9-]{36}$/i.test(ref))return json(res,400,{error:'Invalid reference.'});const rows=await sql`SELECT provider,status,reference,updated_at FROM yarima_app.orders WHERE user_id=${u.id} AND reference=${ref} LIMIT 1`;if(!rows[0])return json(res,404,{error:'Transaction not found.'});let delivery;
 if(rows[0].provider==='VTU.ng'&&['pending','processing','successful'].includes(rows[0].status)){
  try{
   const result=await vtuRead('transactions/'+encodeURIComponent(ref)+'?type=bill_payment');
   const tx=result.data||result.transaction;
   if(tx&&(!tx.idempotency_key||tx.idempotency_key===ref)){
    const status={completed:'successful',failed:'failed',cancelled:'failed',refunded:'refunded'}[tx.status?.value];
    if(status){await settleOrder(ref,'VTU.ng',status,tx.reference);const [record]=await sql`SELECT status,updated_at FROM yarima_app.orders WHERE reference=${ref}`;Object.assign(rows[0],record);
    if(record.status==='successful')delivery=tx.education_exam_pins||tx.metadata?.token||tx.metadata?.electricity_token;}
   }
  }catch{ /* Webhook or later query can finish settlement. */ }
 }
 if(rows[0].provider==='MELE'&&['pending','processing'].includes(rows[0].status)){
 try{
  const reply=await meleLive('/transaction/status?ref='+encodeURIComponent(ref));
  if(reply.ok){const status=meleStatus(await reply.json(),ref);if(status!=='pending'){await settleOrder(ref,'MELE',status,ref);const [actual]=await sql`SELECT status,updated_at FROM yarima_app.orders WHERE reference=${ref}`;Object.assign(rows[0],actual);}}
 }catch{ /* Retry on the next poll or signed webhook. */ }
 }res.setHeader('Cache-Control','no-store');return json(res,200,{delivery,reference:rows[0].reference,status:rows[0].status,updatedAt:rows[0].updated_at});}catch(e){console.error('Purchase status error',e?.message||e);return json(res,503,{error:'Status temporarily unavailable.'});}}
 if(req.method!=='POST'){res.setHeader('Allow','GET, POST');return json(res,405,{error:'Method not allowed'});}
 const mele=req.body?.kind==='data'&&/^mele:[0-9]+$/.test(req.body?.variationCode||'');
 const provider=mele?'MELE':'VTU.ng';
 if(!mele&&process.env.VTU_PURCHASES_ENABLED!=='true')return json(res,503,{error:'Purchases are temporarily unavailable. No wallet debit was made.'});
 const origin=String(req.headers.origin||'');
 try{if(!developer&&(!origin||new URL(origin).host!==req.headers.host||new URL(origin).protocol!=='https:'))return json(res,403,{error:'Invalid origin'});}catch{return json(res,403,{error:'Invalid origin'});}
 if(developer&&!req.body?.requestId)return json(res,400,{error:'A UUID requestId is required'});
 const kind=String(req.body?.kind||'');const network=String(req.body?.network||'').toLowerCase();const phone=String(req.body?.phone||'');
 if(!isBill(kind)&&(!['data','airtime'].includes(kind)||!networks.has(network)||!/^0[789][01]\d{8}$/.test(phone)))return json(res,400,{error:'Invalid purchase details'});
 const code=String(req.body?.variationCode||'');
 if(kind==='data'&&(!code||code.length>100))return json(res,400,{error:'Select a valid bundle'});
 const amount=Number(req.body?.amount);
 if(kind==='airtime'&&(!Number.isSafeInteger(amount)||amount<100||amount>50000))return json(res,400,{error:'Invalid airtime amount'});
 const key=process.env.VTU_NG_SECRET_KEY||'';
 if(!mele&&!/^vtu_sk_(live|test)_/.test(key))return json(res,503,{error:'Purchase service is not configured'});
 const base=key.startsWith('vtu_sk_test_')?'https://sandbox.vtu.ng/v1':'https://api.vtu.ng/v1';
 try{
  await ensureSchema();const user=await authenticate(req);if(!user)return json(res,401,{error:'Please sign in'});
  if((await operationalSettings()).maintenance)return json(res,503,{error:'Purchases paused for maintenance. No debit was made.'});
  if(!await serviceEnabled(kind))return json(res,503,{error:'Service temporarily disabled. No debit was made.'});
  const biometric=!!req.body?.passkeyToken;
  if(biometric){const {consumePurchaseGrant}=await import('../lib/passkeys.js');if(!await consumePurchaseGrant(req,user,req.body.passkeyToken,req.body))return json(res,401,{error:'Biometric approval expired. Verify again.'});}else{
  const pin=String(req.body?.pin||'');if(!/^\d{4}$/.test(pin))return json(res,400,{error:'Enter your 4-digit purchase PIN.'});
  const pinRows=await sql`SELECT pin_hash,pin_attempts,pin_locked_until FROM yarima_app.users WHERE id=${user.id}`;const pinRow=pinRows[0];if(!pinRow?.pin_hash)return json(res,428,{error:'Set up your purchase PIN before buying.',code:'PIN_SETUP_REQUIRED'});
  if(pinRow.pin_locked_until&&new Date(pinRow.pin_locked_until)>new Date())return json(res,429,{error:'Too many incorrect PIN attempts. Try again in 15 minutes.'});
  if(!(await checkPin(pin,pinRow.pin_hash))){await sql`UPDATE yarima_app.users SET pin_attempts=CASE WHEN pin_locked_until IS NOT NULL AND pin_locked_until<now() THEN 1 ELSE pin_attempts+1 END,pin_locked_until=CASE WHEN pin_attempts>=4 THEN now()+interval '15 minutes' ELSE NULL END WHERE id=${user.id}`;return json(res,401,{error:'Incorrect purchase PIN.'});}
  await sql`UPDATE yarima_app.users SET pin_attempts=0,pin_locked_until=NULL WHERE id=${user.id}`;
  }
  let priceKobo=amount*100;let name='Airtime';
  let costKobo=null,melePlan,bill;
  if(isBill(kind)){
   try{bill=await billQuote(req.body);name=bill.name;priceKobo=Math.round(bill.amount*100);}catch(e){return json(res,409,{error:e.message});}
  }
  if(mele){
   const id=Number(code.slice(5));
   const normalized=n=>['t2','9mobile','t2mobile'].includes(n.toLowerCase())?'t2mobile':n.toLowerCase();
   melePlan=(await melePlans('live')).find(p=>p.id===id&&normalized(p.network)===network);
   if(!melePlan)return json(res,409,{error:'Bundle unavailable. Select a current plan.'});
   costKobo=Math.round(melePlan.price*100);priceKobo=effectiveMelePrice(melePlan,await priceControls());if(priceKobo===null)return json(res,409,{error:'Plan unavailable. No debit was made.'});name=melePlan.name;
  }else if(kind==='data'){
   const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),9000);let response;
   try{response=await fetch(base+'/bills/data-plans?network='+encodeURIComponent(network),{headers:{Authorization:'Bearer '+key,Accept:'application/json'},signal:controller.signal})}finally{clearTimeout(timer)}
   if(!response.ok)return json(res,503,{error:'Unable to verify bundle price. No debit was made'});
   const body=await response.json();const plans=Array.isArray(body?.data)?body.data:Array.isArray(body?.data?.plans)?body.data.plans:Array.isArray(body?.plans)?body.plans:[];
   const plan=plans.find(p=>p?.variation_code===code);
   if(!plan||!Number.isSafeInteger(Math.round(Number(plan.amount)*100))||Number(plan.amount)<=0)return json(res,409,{error:'Bundle unavailable. No debit was made'});
   priceKobo=Math.round(Number(plan.amount)*100);name=String(plan.name||code).slice(0,120);
  }
  if(!Number.isSafeInteger(priceKobo)||priceKobo<1||priceKobo>10000000)return json(res,400,{error:'Invalid purchase amount'});
  if(priceKobo!==Math.round(Number(req.body.amount)*100))return json(res,409,{error:'Price changed. Review the latest price before purchasing.'});
  const ref=req.body?.requestId??randomUUID();
  if(typeof ref!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(ref))return json(res,400,{error:'Invalid request ID'});
  const [existing]=await sql`SELECT status,service_type,recipient,network,amount_kobo,product_code FROM yarima_app.orders WHERE reference=${ref} AND user_id=${user.id}`;
  if(existing){
   if(existing.service_type!==kind||existing.recipient!==phone||existing.network!==network||Number(existing.amount_kobo)!==priceKobo||(existing.product_code||'')!==code)return json(res,409,{error:'This request ID belongs to a different purchase.'});
   const declined=['failed','refunded'].includes(existing.status);
   return json(res,declined?409:200,{reference:ref,status:existing.status,error:declined?'This purchase was previously declined or refunded.':undefined});
  }
  const reserved=await sql`
   WITH debited AS (
    UPDATE yarima_app.wallets SET balance_kobo=balance_kobo-${priceKobo},updated_at=now()
    WHERE user_id=${user.id} AND status='active' AND balance_kobo>=${priceKobo}
    RETURNING id,user_id,balance_kobo
   ), logged AS (
    INSERT INTO yarima_app.transactions(user_id,wallet_id,reference,type,category,amount_kobo,balance_before_kobo,balance_after_kobo,status,description,provider)
    SELECT user_id,id,${ref},'debit',${kind},${priceKobo},balance_kobo+${priceKobo},balance_kobo,'pending',${name},${provider} FROM debited RETURNING id
   ), ordered AS (
    INSERT INTO yarima_app.orders(user_id,transaction_id,reference,service_type,network,recipient,product_code,product_name,amount_kobo,status,provider,provider_response)
    SELECT ${user.id},id,${ref},${kind},${network},${phone},${kind!=='airtime'?code:null},${name},${priceKobo},'pending',${provider},${JSON.stringify({costKobo})}::jsonb FROM logged RETURNING id
   ) SELECT count(*)::int AS count FROM ordered`;
  if(Number(reserved[0]?.count)!==1)return json(res,409,{error:'Insufficient wallet balance or wallet unavailable. No debit was made'});
  if(mele){
   let status='pending';
   try{
    const response=await meleLive('/data',{network:melePlan.network,phone,plan:melePlan.id,'request-id':ref});
    if(response.ok)status=meleStatus(await response.json(),ref);
    else if([400,401,404].includes(response.status))status='failed';
    if(status!=='pending')await settleOrder(ref,provider,status,ref);
   }catch{ return json(res,202,{reference:ref,status:'pending'}); }
   return json(res,status==='pending'?202:status==='successful'?200:409,{reference:ref,status,error:status==='failed'||status==='refunded'?'Provider declined the purchase. Your wallet was refunded.':undefined});
  }
  const body=bill?bill.body:kind==='data'?{network,phone,variation_code:code}:{network,phone,amount};
  try{
   const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),12000);let response;
   try{response=await fetch(base+'/bills/'+(bill?.path||kind),{method:'POST',headers:{Authorization:'Bearer '+key,'Idempotency-Key':ref,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body),signal:controller.signal})}finally{clearTimeout(timer)}
   if(response.status===201||response.status===200){
    const result=await response.json();const transaction=result?.transaction;
    const providerRef=String(transaction?.reference||'').slice(0,150);
    const finalStatus=transaction?.status?.value;
    if(['completed','failed','refunded','cancelled'].includes(finalStatus)){
     const status=finalStatus==='completed'?'successful':finalStatus==='cancelled'?'failed':finalStatus;
     await settleOrder(ref,provider,status,providerRef);
     return json(res,status==='successful'?200:409,{reference:ref,status,error:status==='successful'?undefined:'Purchase declined. Wallet refunded.'});
    }
    await sql`UPDATE yarima_app.orders SET status='processing',provider_reference=${providerRef},updated_at=now() WHERE reference=${ref} AND status='pending'`;
    return json(res,202,{reference:ref,status:'processing',message:'Purchase submitted. Check transaction status before trying again.'});
   }
   // A definitive validation/authentication failure did not submit a purchase.
   if([400,401,403,404,422].includes(response.status)){
    await settleOrder(ref,provider,'failed');
    return json(res,502,{reference:ref,status:'failed',message:'Purchase rejected. Wallet debit reversed.'});
   }
  }catch(e){console.error('Purchase submission uncertain',e?.name||'Error');}
  return json(res,202,{reference:ref,status:'pending',message:'Purchase outcome is being checked. Do not retry or pay again.'});
 }catch(e){console.error('Purchase processing error',e?.name||'Error');return json(res,503,{error:'Unable to complete purchase request. Check wallet history before retrying.'})}
}
