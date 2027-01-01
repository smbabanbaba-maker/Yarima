import {createHmac,timingSafeEqual} from 'node:crypto';
import {sql,ensureSchema,json} from '../lib/db.js';
export const config={api:{bodyParser:false}};
async function rawBody(req){const parts=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>131072)throw Error('too_large');parts.push(chunk)}return Buffer.concat(parts)}
export default async function handler(req,res){
 if(req.method!=='POST'){res.setHeader('Allow','POST');return json(res,405,{error:'Method not allowed'});}
 const secret=process.env.PAYSTACK_SECRET_KEY;
 if(!secret)return json(res,503,{error:'Payment verification is not configured'});
 let raw;try{raw=await rawBody(req)}catch{return json(res,413,{error:'Payload too large'})}
 const signature=String(req.headers['x-paystack-signature']||'');
 const digest=createHmac('sha512',secret).update(raw).digest('hex');
 if(!/^[a-f0-9]{128}$/i.test(signature)||!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(digest,'hex')))return json(res,401,{error:'Invalid signature'});
 let event;try{event=JSON.parse(raw.toString('utf8'))}catch{return json(res,400,{error:'Invalid JSON'})}
 const eventName=String(event?.event||'');
 if(eventName==='dedicatedaccount.assign.success'){
  const d=event?.data||{}, dva=d?.dedicated_account||d?.account||{}, customerCode=String(d?.customer?.customer_code||d?.customer_code||''), customerEmail=String(d?.customer?.email||d?.email||'').trim().toLowerCase(), accountNumber=String(dva?.account_number||d?.account_number||''), accountName=String(dva?.account_name||d?.account_name||''), bankName=String(dva?.bank?.name||d?.bank?.name||d?.bank_name||'Wema Bank'), dvaId=dva?.id||d?.id;
  if(!/^\d{10}$/.test(accountNumber)||(!customerCode&&!customerEmail))return json(res,200,{ok:true,ignored:true});
  try{
   await ensureSchema();
   let updated=customerCode
    ? await sql`UPDATE yarima_app.dedicated_accounts SET customer_code=${customerCode},account_number=${accountNumber},account_name=${accountName||'Account holder'},bank_name=${bankName},bank_slug=${String(dva?.bank?.slug||'wema-bank')},state='ready',paystack_dva_id=${dvaId?String(dvaId):null},updated_at=now() WHERE customer_code=${customerCode} AND state IN ('pending','review') RETURNING user_id`
    : [];
   // The assignment-success webhook can arrive before the assign API response
   // stores customer_code. Fall back to the signed webhook's customer email.
   if(!updated.length&&customerEmail){
    updated=await sql`UPDATE yarima_app.dedicated_accounts a SET customer_code=COALESCE(a.customer_code,${customerCode||null}),account_number=${accountNumber},account_name=${accountName||'Account holder'},bank_name=${bankName},bank_slug=${String(dva?.bank?.slug||'wema-bank')},state='ready',paystack_dva_id=${dvaId?String(dvaId):null},updated_at=now() FROM yarima_app.users u WHERE a.user_id=u.id AND lower(u.email)=${customerEmail} AND a.state IN ('pending','review') RETURNING a.user_id`;
   }
   if(!updated.length){console.error('Wema DVA webhook customer did not match a pending account');return json(res,200,{ok:true,matched:false});}
  }catch(e){console.error('Wema DVA success webhook error',e?.name||'Error');return json(res,503,{error:'Unable to record account assignment'});}
  return json(res,200,{ok:true,assigned:true});
 }
 if(eventName==='dedicatedaccount.assign.failed'){
  const customerCode=String(event?.data?.customer?.customer_code||event?.data?.customer_code||'');
  const customerEmail=String(event?.data?.customer?.email||event?.data?.email||'').trim().toLowerCase();
  try{await ensureSchema();if(customerCode)await sql`UPDATE yarima_app.dedicated_accounts SET customer_code=${customerCode},state='failed',updated_at=now() WHERE customer_code=${customerCode} AND state IN ('pending','review')`;if(customerEmail)await sql`UPDATE yarima_app.dedicated_accounts a SET customer_code=COALESCE(a.customer_code,${customerCode||null}),state='failed',updated_at=now() FROM yarima_app.users u WHERE a.user_id=u.id AND lower(u.email)=${customerEmail} AND a.state IN ('pending','review')`;}catch(e){return json(res,503,{error:'Unable to record assignment failure'});}
  return json(res,200,{ok:true,assignmentFailed:true});
 }
 if(eventName!=='charge.success')return json(res,200,{ok:true,ignored:true});
 const ref=String(event?.data?.reference||'');
 if(event?.data?.authorization?.channel==='dedicated_nuban'){
  let verifiedDva;
  try{const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),9000);try{const response=await fetch('https://api.paystack.co/transaction/verify/'+encodeURIComponent(ref),{headers:{Authorization:'Bearer '+secret,Accept:'application/json'},signal:controller.signal});if(!response.ok)throw Error('verification_failed');const result=await response.json();verifiedDva=result?.data;}finally{clearTimeout(timer)}}catch(e){return json(res,503,{error:'Verification temporarily unavailable'});}
  if(verifiedDva?.domain!=='live'||verifiedDva?.status!=='success'||verifiedDva?.reference!==ref||verifiedDva?.currency!=='NGN'||verifiedDva?.authorization?.channel!=='dedicated_nuban'||!Number.isSafeInteger(verifiedDva?.id)||String(verifiedDva.id)!==String(event?.data?.id)||!Number.isSafeInteger(verifiedDva?.amount)||verifiedDva.amount<=0||Number(event?.data?.amount)!==verifiedDva.amount)return json(res,200,{ok:true,ignored:true});
  const customerCode=String(verifiedDva?.customer?.customer_code||event?.data?.customer?.customer_code||'');
  const receiver=String(verifiedDva?.authorization?.receiver_bank_account_number||verifiedDva?.authorization?.receiver?.account_number||verifiedDva?.receiver?.account_number||event?.data?.authorization?.receiver_bank_account_number||event?.data?.authorization?.receiver?.account_number||'');
  if(!customerCode||!/^\d{10}$/.test(receiver))return json(res,200,{ok:true,ignored:true});
  try{await ensureSchema();await sql`CREATE TABLE IF NOT EXISTS yarima_app.dva_webhook_claims(reference TEXT PRIMARY KEY,user_id UUID NOT NULL REFERENCES yarima_app.users(id),amount_kobo BIGINT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
   const result=await sql`
    WITH target AS MATERIALIZED (SELECT a.user_id,w.id AS wallet_id FROM yarima_app.dedicated_accounts a JOIN yarima_app.wallets w ON w.user_id=a.user_id WHERE a.customer_code=${customerCode} AND a.account_number=${receiver} AND a.state='ready' AND w.status='active' FOR UPDATE OF w),
    claim AS (INSERT INTO yarima_app.dva_webhook_claims(reference,user_id,amount_kobo) SELECT ${ref},t.user_id,${verifiedDva.amount} FROM target t ON CONFLICT(reference) DO NOTHING RETURNING user_id,amount_kobo,reference),
    credit AS (UPDATE yarima_app.wallets w SET balance_kobo=w.balance_kobo+c.amount_kobo,updated_at=now() FROM claim c WHERE w.user_id=c.user_id AND w.status='active' RETURNING w.id AS wallet_id,w.user_id,w.balance_kobo,c.amount_kobo,c.reference),
    record AS (INSERT INTO yarima_app.transactions(user_id,wallet_id,reference,type,category,amount_kobo,balance_before_kobo,balance_after_kobo,status,description,provider,provider_reference,metadata) SELECT c.user_id,c.wallet_id,'yrdva_'||substr(md5(c.reference),1,32),'credit','wallet_funding',c.amount_kobo,c.balance_kobo-c.amount_kobo,c.balance_kobo,'successful','Paystack bank transfer','Paystack',c.reference,jsonb_build_object('channel','dedicated_nuban','paystack_reference',c.reference) FROM credit c ON CONFLICT(reference) DO NOTHING RETURNING id) SELECT count(*)::int AS processed FROM record`;
   return json(res,200,{ok:true,processed:Number(result[0]?.processed||0)});
  }catch(e){console.error('Wema transfer credit error',e?.name||'Error');return json(res,503,{error:'Unable to record bank transfer'});}
 }
 if(!/^yrfund_[a-f0-9]{32}$/.test(ref))return json(res,200,{ok:true,ignored:true});
 // Verify directly against Paystack, not just the webhook payload.
 let verified;
 try{
  const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),9000);
  try{const response=await fetch('https://api.paystack.co/transaction/verify/'+encodeURIComponent(ref),{headers:{Authorization:'Bearer '+secret,Accept:'application/json'},signal:controller.signal});if(!response.ok)throw Error('verification_failed');const result=await response.json();verified=result?.data;}finally{clearTimeout(timer)}
 }catch(e){console.error('Paystack verification unavailable',e?.name||'Error');return json(res,503,{error:'Verification temporarily unavailable'})}
 if(verified?.status!=='success'||verified?.reference!==ref||verified?.currency!=='NGN'||!Number.isSafeInteger(verified?.amount)||verified.amount<=0)return json(res,200,{ok:true,ignored:true});
 try{
  await ensureSchema();
  await sql`CREATE TABLE IF NOT EXISTS yarima_app.funding_intents(reference TEXT PRIMARY KEY,user_id UUID NOT NULL REFERENCES yarima_app.users(id),amount_kobo BIGINT NOT NULL CHECK(amount_kobo>0),status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','successful')),created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  // A single database statement claims the reference exactly once and credits the wallet.
  const result=await sql`
   WITH eligible_wallet AS MATERIALIZED (
      SELECT w.id,w.user_id FROM yarima_app.wallets w JOIN yarima_app.funding_intents i ON i.user_id=w.user_id WHERE i.reference=${ref} AND w.status='active' FOR UPDATE OF w
     ), claimed AS (
    UPDATE yarima_app.funding_intents f SET status='successful',updated_at=now()
    WHERE f.reference=${ref} AND f.amount_kobo=${verified.amount} AND f.status='pending'
    AND EXISTS(SELECT 1 FROM eligible_wallet w WHERE w.user_id=f.user_id)
    RETURNING f.reference,f.user_id,f.amount_kobo
   ), credited AS (
    UPDATE yarima_app.wallets w SET balance_kobo=w.balance_kobo+c.amount_kobo,updated_at=now()
    FROM claimed c WHERE w.user_id=c.user_id AND w.status='active'
    RETURNING w.id AS wallet_id,w.user_id,w.balance_kobo,c.amount_kobo,c.reference
   ), recorded AS (
    INSERT INTO yarima_app.transactions(user_id,wallet_id,reference,type,category,amount_kobo,balance_before_kobo,balance_after_kobo,status,description,provider,provider_reference)
    SELECT c.user_id,c.wallet_id,c.reference,'credit','wallet_funding',c.amount_kobo,c.balance_kobo-c.amount_kobo,c.balance_kobo,'successful','Paystack wallet funding','Paystack',c.reference FROM credited c
    ON CONFLICT(reference) DO NOTHING RETURNING id
   ) SELECT count(*)::int AS processed FROM recorded`;
  return json(res,200,{ok:true,processed:Number(result[0]?.processed||0)});
 }catch(e){console.error('Paystack wallet credit error',e?.name||'Error');return json(res,503,{error:'Unable to record payment'})}
}
