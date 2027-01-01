import {report} from '../lib/reports.js';
import {sql,ensureSchema,json,currentUser} from '../lib/db.js';

const WEMA_SLUG='wema-bank';
function paystackPhone(value){const d=String(value||'').replace(/\D/g,'');if(/^0[789][01]\d{8}$/.test(d))return '+234'+d.slice(1);if(/^234[789][01]\d{8}$/.test(d))return '+'+d;return '';}
function nameParts(value){const parts=String(value||'').trim().split(/\s+/);return {first_name:parts.shift()||'',last_name:parts.join(' ')||'Customer'};}
async function paystackCall(path,secret,options={}){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);try{const response=await fetch('https://api.paystack.co'+path,{...options,headers:{Authorization:'Bearer '+secret,Accept:'application/json','Content-Type':'application/json',...(options.headers||{})},signal:controller.signal});const body=await response.json();if(!response.ok||body?.status!==true)throw Error(body?.message||'Paystack request failed');return body.data;}finally{clearTimeout(timer)}}
async function wemaSchema(){await sql`CREATE TABLE IF NOT EXISTS yarima_app.dedicated_accounts(id UUID PRIMARY KEY DEFAULT gen_random_uuid(),user_id UUID NOT NULL UNIQUE REFERENCES yarima_app.users(id) ON DELETE CASCADE,customer_code TEXT,account_number TEXT UNIQUE,account_name TEXT,bank_name TEXT,bank_slug TEXT NOT NULL DEFAULT 'wema-bank',state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN('pending','ready','review','failed')),consent_at TIMESTAMPTZ NOT NULL,consent_version TEXT NOT NULL DEFAULT '2027-01',paystack_dva_id TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`;await sql`CREATE UNIQUE INDEX IF NOT EXISTS yarima_dva_customer_code_unique_idx ON yarima_app.dedicated_accounts(customer_code) WHERE customer_code IS NOT NULL`;await sql`CREATE TABLE IF NOT EXISTS yarima_app.dva_webhook_claims(reference TEXT PRIMARY KEY,user_id UUID NOT NULL REFERENCES yarima_app.users(id),amount_kobo BIGINT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;}
async function reconcileWemaAccount(u,row,secret){
 if(!row||!secret||!/^sk_live_/.test(secret))return row;
 const lookup=String(row.customer_code||u.email||'').trim();if(!lookup)return row;
 let customer;try{customer=await paystackCall('/customer/'+encodeURIComponent(lookup),secret)}catch(e){await sql`UPDATE yarima_app.dedicated_accounts SET updated_at=now() WHERE user_id=${u.id} AND state IN ('pending','review')`;throw e;}
 const a=customer?.dedicated_account;
 const emailMatches=String(customer?.email||'').trim().toLowerCase()===String(u.email||'').trim().toLowerCase();
 const valid=customer?.domain==='live'&&emailMatches&&/^CUS_[A-Za-z0-9]+$/.test(String(customer?.customer_code||''))&&a?.active===true&&a?.assigned===true&&a?.currency==='NGN'&&a?.bank?.slug===WEMA_SLUG&&Number.isSafeInteger(a?.id)&&a.id>0&&/^\d{10}$/.test(String(a?.account_number||''))&&typeof a?.account_name==='string'&&!!a.account_name.trim()&&typeof a?.bank?.name==='string'&&!!a.bank.name.trim();
 if(!valid){await sql`UPDATE yarima_app.dedicated_accounts SET updated_at=now() WHERE user_id=${u.id} AND state IN ('pending','review')`;return row;}
 const updated=await sql`UPDATE yarima_app.dedicated_accounts SET customer_code=${customer.customer_code},account_number=${String(a.account_number)},account_name=${a.account_name.trim()},bank_name=${a.bank.name.trim()},bank_slug=${WEMA_SLUG},state='ready',paystack_dva_id=${String(a.id)},updated_at=now() WHERE user_id=${u.id} AND (customer_code IS NULL OR customer_code=${customer.customer_code}) AND (account_number IS NULL OR account_number=${String(a.account_number)}) RETURNING state,account_number,account_name,bank_name,bank_slug,customer_code,paystack_dva_id`;
 return updated[0]||row;
}
async function wemaAccount(req,res,u){await wemaSchema();if(req.method==='GET'){
 const rows=await sql`SELECT state,account_number,account_name,bank_name,bank_slug,customer_code,paystack_dva_id,updated_at FROM yarima_app.dedicated_accounts WHERE user_id=${u.id} LIMIT 1`;
 let a=rows[0]||null;
 if(a&&a.state!=='ready'&&(!a.updated_at||Date.now()-new Date(a.updated_at).getTime()>30000)){try{a=await reconcileWemaAccount(u,a,process.env.PAYSTACK_SECRET_KEY||'')}catch(e){console.error('Wema account reconciliation pending',e?.name||'Error')}}
 return json(res,200,{enabled:process.env.PAYSTACK_DVA_ENABLED==='true',account:a?{state:a.state,accountNumber:a.account_number,accountName:a.account_name,bankName:a.bank_name,bankSlug:a.bank_slug}:null,needsPhone:!paystackPhone(u.phone)});}
if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
if(req.body?.action==='sync-wema-customer'){
 const phone=paystackPhone(u.phone);if(!phone)return json(res,400,{error:'Add a valid Nigerian phone number to your Profile first.'});
 const secret=process.env.PAYSTACK_SECRET_KEY||'';if(!/^sk_live_/.test(secret))return json(res,503,{error:'Live Paystack configuration is required.'});
 try{
  const rows=await sql`SELECT customer_code,state FROM yarima_app.dedicated_accounts WHERE user_id=${u.id} LIMIT 1`;
  if(!rows[0]||!['pending','review'].includes(rows[0].state))return json(res,409,{error:'No pending Wema account request was found to sync.'});
  const {first_name,last_name}=nameParts(u.full_name);
  const customer=rows[0].customer_code?{customer_code:rows[0].customer_code}:await paystackCall('/customer/'+encodeURIComponent(u.email),secret);
  const code=String(customer?.customer_code||'');if(!/^CUS_[A-Za-z0-9]+$/.test(code))return json(res,502,{error:'Paystack customer record could not be matched safely.'});
  const updated=await paystackCall('/customer/'+encodeURIComponent(code),secret,{method:'PUT',body:JSON.stringify({first_name,last_name,phone})});
  if(paystackPhone(updated?.phone)!==phone)return json(res,502,{error:'Paystack did not confirm the phone number update.'});
  await sql`UPDATE yarima_app.dedicated_accounts SET customer_code=${code},updated_at=now() WHERE user_id=${u.id}`;
  return json(res,200,{ok:true,phoneSynced:true,state:rows[0].state,message:'Your phone number has been synced with your existing Paystack customer. Wema assignment is still being confirmed.'});
 }catch(e){console.error('Wema customer sync failed',e?.name||'Error');return json(res,502,{error:'Could not update the existing Paystack customer. Please contact support before requesting another account.'});}
}
if(process.env.PAYSTACK_DVA_ENABLED!=='true')return json(res,503,{error:'Wema virtual accounts are not enabled yet.'});if(req.body?.consent!==true)return json(res,400,{error:'You must agree before requesting a personal bank account.'});const phone=paystackPhone(u.phone);if(!phone)return json(res,400,{error:'Add a valid Nigerian phone number in your Profile before continuing.'});const secret=process.env.PAYSTACK_SECRET_KEY||'';if(!/^sk_live_/.test(secret))return json(res,503,{error:'Live Paystack configuration is required.'});const existing=await sql`SELECT state,account_number FROM yarima_app.dedicated_accounts WHERE user_id=${u.id} LIMIT 1`;if(existing[0])return json(res,200,{ok:true,state:existing[0].state,accountNumber:existing[0].account_number});const {first_name,last_name}=nameParts(u.full_name);const claim=await sql`INSERT INTO yarima_app.dedicated_accounts(user_id,state,consent_at,consent_version,bank_slug) VALUES(${u.id},'pending',now(),'2027-01',${WEMA_SLUG}) ON CONFLICT(user_id) DO NOTHING RETURNING id`;if(!claim.length)return json(res,409,{error:'An account request already exists. Refresh Wallet to check its status.'});try{const providers=await paystackCall('/dedicated_account/available_providers',secret);const available=Array.isArray(providers)&&providers.some(p=>p?.provider_slug===WEMA_SLUG||p?.slug===WEMA_SLUG);if(!available){await sql`UPDATE yarima_app.dedicated_accounts SET state='review',updated_at=now() WHERE user_id=${u.id}`;return json(res,503,{error:'Wema Bank is not available for this merchant. No other bank will be selected.'});}const data=await paystackCall('/dedicated_account/assign',secret,{method:'POST',body:JSON.stringify({email:u.email,first_name,last_name,phone,preferred_bank:WEMA_SLUG,country:'NG'})});await sql`UPDATE yarima_app.dedicated_accounts SET customer_code=${data?.customer?.customer_code||data?.customer_code||null},paystack_dva_id=${data?.dedicated_account?.id||data?.id?String(data?.dedicated_account?.id||data?.id):null},updated_at=now() WHERE user_id=${u.id}`;return json(res,202,{ok:true,state:'pending',message:'Request sent to Wema Bank. Your account number will appear after Paystack confirms assignment.'});}catch(e){await sql`UPDATE yarima_app.dedicated_accounts SET state='review',updated_at=now() WHERE user_id=${u.id}`;console.error('Wema DVA request needs review',e?.name||'Error');return json(res,503,{error:'Paystack could not confirm the request. It is under review to prevent duplicate assignment.'});}}

export default async function handler(req,res){try{await ensureSchema();const u=await currentUser(req);if(!u)return json(res,401,{error:'Please sign in.'});if(req.query?.section==='wema-account'||['wema-account','sync-wema-customer'].includes(req.body?.action))return await wemaAccount(req,res,u);if(req.method!=='GET'){res.setHeader('Allow','GET, POST');return json(res,405,{error:'Method not allowed'});}if(req.query?.admin==='1'){
const adminEmail=String(process.env.YARIMA_ADMIN_EMAIL||'').trim().toLowerCase();
const adminId=String(process.env.YARIMA_ADMIN_USER_ID||'').trim().toLowerCase();
const allowed=adminEmail?String(u.email||'').trim().toLowerCase()===adminEmail:(adminId&&String(u.id).toLowerCase()===adminId);
if(!allowed)return json(res,403,{error:'You do not have admin access.'});
  const section=String(req.query?.section||'overview');
  if(section==='analytics')return await report(req,res,u.id,true);
  if(section==='control'){
   const [events,audit]=await Promise.all([
    sql`SELECT * FROM (
      SELECT 'New user' AS kind,COALESCE(full_name,username,'User') AS detail,'info' AS level,created_at FROM yarima_app.users
      UNION ALL
      SELECT 'New order' AS kind,COALESCE(service_type,'Service')||' · '||COALESCE(network,'') AS detail,'info' AS level,created_at FROM yarima_app.orders
      UNION ALL
      SELECT 'Failed transaction' AS kind,COALESCE(reference,'Transaction') AS detail,'warning' AS level,created_at FROM yarima_app.transactions WHERE status='failed'
      UNION ALL
      SELECT 'Pending transaction' AS kind,COALESCE(reference,'Transaction') AS detail,'warning' AS level,created_at FROM yarima_app.transactions WHERE status='pending'
    ) activity ORDER BY created_at DESC LIMIT 30`,
    sql`SELECT a.action,a.created_at,u.username FROM yarima_app.audit_logs a LEFT JOIN yarima_app.users u ON u.id=a.user_id ORDER BY a.created_at DESC LIMIT 20`
   ]);
   return json(res,200,{events,audit});
  }
  if(section==='overview'){
   const [users,wallets,tx,orders]=await Promise.all([
    sql`SELECT COUNT(*)::int AS total,COUNT(*) FILTER (WHERE status='active')::int AS active FROM yarima_app.users`,
    sql`SELECT COALESCE(SUM(balance_kobo),0)::text AS total_kobo,COUNT(*)::int AS count FROM yarima_app.wallets`,
    sql`SELECT COUNT(*)::int AS total,COUNT(*) FILTER (WHERE status='pending')::int AS pending,COALESCE(SUM(amount_kobo) FILTER (WHERE type='credit' AND status='successful'),0)::text AS deposits_kobo FROM yarima_app.transactions`,
    sql`SELECT COUNT(*)::int AS total,COUNT(*) FILTER (WHERE status='pending' OR status='processing')::int AS pending,COUNT(*) FILTER (WHERE status='failed')::int AS failed FROM yarima_app.orders`
   ]);
   return json(res,200,{users:users[0],wallets:wallets[0],transactions:tx[0],orders:orders[0]});
  }
  if(section==='finance'){
   const [activity,services,daily,network,balances]=await Promise.all([
    sql`SELECT (SELECT COALESCE(SUM(amount_kobo-(provider_response->>'costKobo')::bigint),0) FROM yarima_app.orders WHERE status='successful' AND provider_response->>'costKobo' IS NOT NULL)::text AS gross_profit_kobo,COUNT(*)::int AS transactions,COALESCE(SUM(amount_kobo) FILTER (WHERE type='credit' AND status='successful'),0)::text AS credited_kobo,COALESCE(SUM(amount_kobo) FILTER (WHERE type='debit'),0)::text AS debited_kobo,COALESCE(SUM(amount_kobo) FILTER (WHERE type='reversal' AND status='successful'),0)::text AS reversals_kobo,COUNT(*) FILTER (WHERE status='pending')::int AS pending FROM yarima_app.transactions`,
    sql`SELECT service_type,COUNT(*)::int AS orders,COUNT(*) FILTER (WHERE status='successful')::int AS successful,COUNT(*) FILTER (WHERE status='failed')::int AS failed,COUNT(*) FILTER (WHERE status IN ('pending','processing'))::int AS pending,COALESCE(SUM(amount_kobo) FILTER (WHERE status='successful'),0)::text AS successful_kobo FROM yarima_app.orders GROUP BY service_type ORDER BY orders DESC`,
    sql`SELECT (created_at AT TIME ZONE 'Africa/Lagos')::date::text AS day,COUNT(*)::int AS orders,COALESCE(SUM(amount_kobo) FILTER (WHERE status='successful'),0)::text AS sales_kobo FROM yarima_app.orders WHERE created_at>=now()-interval '30 days' GROUP BY 1 ORDER BY 1`,
    sql`SELECT COALESCE(network,'Other') AS network,COUNT(*)::int AS orders,COALESCE(SUM(amount_kobo) FILTER (WHERE status='successful'),0)::text AS sales_kobo FROM yarima_app.orders GROUP BY network ORDER BY orders DESC`,
    sql`SELECT status,COUNT(*)::int AS wallets,COALESCE(SUM(balance_kobo),0)::text AS balance_kobo FROM yarima_app.wallets GROUP BY status`
   ]);
   return json(res,200,{activity:activity[0],services, daily,networks:network,wallets:balances,provider:{name:'VTU.ng',balanceAvailable:false,message:'Provider account balance is not connected. This dashboard must not guess your VTU.ng funds.'}});
  }
  if(section==='users'){
   const rows=await sql`SELECT u.id,u.full_name,u.username,u.email,u.phone,u.status,u.created_at,COALESCE(w.balance_kobo,0)::text AS balance_kobo FROM yarima_app.users u LEFT JOIN yarima_app.wallets w ON w.user_id=u.id ORDER BY u.created_at DESC LIMIT 100`;
   return json(res,200,{rows});
  }
  if(section==='transactions'){
   const rows=await sql`SELECT t.id,t.reference,t.type,t.category,t.amount_kobo::text AS amount_kobo,t.status,t.description,t.created_at,u.username,u.email FROM yarima_app.transactions t JOIN yarima_app.users u ON u.id=t.user_id ORDER BY t.created_at DESC LIMIT 100`;
   return json(res,200,{rows});
  }
  if(section==='orders'){
   const rows=await sql`SELECT o.id,o.reference,o.service_type,o.network,o.recipient,o.product_name,o.amount_kobo::text AS amount_kobo,o.status,o.created_at,u.username FROM yarima_app.orders o JOIN yarima_app.users u ON u.id=o.user_id ORDER BY o.created_at DESC LIMIT 100`;
   return json(res,200,{rows});
  }
  if(section==='audit'){
   const rows=await sql`SELECT a.id,a.action,a.created_at,u.username FROM yarima_app.audit_logs a LEFT JOIN yarima_app.users u ON u.id=a.user_id ORDER BY a.created_at DESC LIMIT 100`;
   return json(res,200,{rows});
  }
  return json(res,400,{error:'Unknown section.'});
}
if(req.query?.section==='spending')return await report(req,res,u.id);
const w=await sql`SELECT id,currency,balance_kobo,status FROM yarima_app.wallets WHERE user_id=${u.id} LIMIT 1`;if(!w[0])return json(res,404,{error:'Wallet not found.'});const rows=await sql`SELECT t.id,t.reference,t.type,t.category,t.amount_kobo,t.balance_before_kobo,t.balance_after_kobo,t.status,t.description,t.created_at,o.status AS order_status,o.network,o.recipient,o.product_name,o.provider_reference FROM yarima_app.transactions t LEFT JOIN yarima_app.orders o ON o.transaction_id=t.id AND o.user_id=t.user_id WHERE t.user_id=${u.id} ORDER BY t.created_at DESC LIMIT 100`;return json(res,200,{wallet:{id:w[0].id,currency:w[0].currency,balanceKobo:String(w[0].balance_kobo),status:w[0].status},transactions:rows.map(t=>({id:t.id,reference:t.reference,type:t.type,category:t.category,amountKobo:String(t.amount_kobo),balanceBeforeKobo:String(t.balance_before_kobo),balanceAfterKobo:String(t.balance_after_kobo),status:t.order_status||t.status,description:t.description,network:t.network,recipient:t.recipient,productName:t.product_name,providerReference:t.provider_reference,createdAt:t.created_at}))});}catch(e){console.error('wallet endpoint error',e?.message||e);return json(res,500,{error:'Wallet service is temporarily unavailable.'});}}