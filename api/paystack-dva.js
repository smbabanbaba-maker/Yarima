import {sql,ensureSchema,json,currentUser} from '../lib/db.js';

const PAYSTACK='https://api.paystack.co';
const bankSlug='titan-paystack';
function phoneForPaystack(value){const d=String(value||'').replace(/\D/g,'');if(/^0[789][01]\d{8}$/.test(d))return '+234'+d.slice(1);if(/^234[789][01]\d{8}$/.test(d))return '+'+d;return '';}
function splitName(value){const parts=String(value||'').trim().split(/\s+/);return {first_name:parts.shift()||'',last_name:parts.join(' ')||'Customer'};}
async function paystack(path,secret,options={}){const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),10000);try{const r=await fetch(PAYSTACK+path,{...options,headers:{Authorization:'Bearer '+secret,Accept:'application/json','Content-Type':'application/json',...(options.headers||{})},signal:controller.signal});const d=await r.json();if(!r.ok||d?.status!==true)throw Error(d?.message||'Paystack request failed');return d.data;}finally{clearTimeout(timer)}}
async function schema(){await ensureSchema();await sql`CREATE TABLE IF NOT EXISTS yarima_app.dedicated_accounts(id UUID PRIMARY KEY DEFAULT gen_random_uuid(),user_id UUID NOT NULL UNIQUE REFERENCES yarima_app.users(id) ON DELETE CASCADE,customer_code TEXT,account_number TEXT UNIQUE,account_name TEXT,bank_name TEXT,bank_slug TEXT NOT NULL DEFAULT 'titan-paystack',state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN('pending','ready','review','failed')),consent_at TIMESTAMPTZ NOT NULL,consent_version TEXT NOT NULL DEFAULT '2027-01',paystack_dva_id TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`;await sql`CREATE UNIQUE INDEX IF NOT EXISTS yarima_dva_customer_code_unique_idx ON yarima_app.dedicated_accounts(customer_code) WHERE customer_code IS NOT NULL`;await sql`CREATE TABLE IF NOT EXISTS yarima_app.dva_webhook_claims(reference TEXT PRIMARY KEY,user_id UUID NOT NULL REFERENCES yarima_app.users(id),amount_kobo BIGINT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;}
export default async function handler(req,res){try{await schema();const u=await currentUser(req);if(!u)return json(res,401,{error:'Please sign in.'});if(req.method==='GET'){const rows=await sql`SELECT state,account_number,account_name,bank_name,bank_slug,consent_at FROM yarima_app.dedicated_accounts WHERE user_id=${u.id} LIMIT 1`;const a=rows[0];return json(res,200,{enabled:process.env.PAYSTACK_DVA_ENABLED==='true',account:a?{state:a.state,accountNumber:a.account_number,accountName:a.account_name,bankName:a.bank_name,bankSlug:a.bank_slug}:null,needsPhone:!phoneForPaystack(u.phone)});}
if(req.method!=='POST'){res.setHeader('Allow','GET, POST');return json(res,405,{error:'Method not allowed'});}
if(process.env.PAYSTACK_DVA_ENABLED!=='true')return json(res,503,{error:'Titan virtual accounts are not enabled yet. Please try again later.'});
if(req.body?.consent!==true)return json(res,400,{error:'You must agree before requesting a personal bank account.'});
const phone=phoneForPaystack(u.phone);if(!phone)return json(res,400,{error:'Add a valid Nigerian phone number in your Profile before continuing.'});
const secret=process.env.PAYSTACK_SECRET_KEY||'';if(!/^sk_live_/.test(secret))return json(res,503,{error:'Live Paystack configuration is required.'});
const existing=await sql`SELECT state,account_number FROM yarima_app.dedicated_accounts WHERE user_id=${u.id} LIMIT 1`;if(existing[0])return json(res,200,{ok:true,state:existing[0].state,accountNumber:existing[0].account_number});
const {first_name,last_name}=splitName(u.full_name);
const claim=await sql`INSERT INTO yarima_app.dedicated_accounts(user_id,state,consent_at,consent_version,bank_slug) VALUES(${u.id},'pending',now(),'2027-01',${bankSlug}) ON CONFLICT(user_id) DO NOTHING RETURNING id`;
if(!claim.length)return json(res,409,{error:'An account request already exists. Refresh Wallet to check its status.'});
try{
 const providers=await paystack('/dedicated_account/available_providers',secret);
 const available=Array.isArray(providers)?providers.some(p=>p?.provider_slug===bankSlug||p?.slug===bankSlug):false;
 if(!available){await sql`UPDATE yarima_app.dedicated_accounts SET state='review',updated_at=now() WHERE user_id=${u.id}`;return json(res,503,{error:'Titan Paystack is not currently available for this merchant account. No other bank will be selected.'});}
 const data=await paystack('/dedicated_account/assign',secret,{method:'POST',body:JSON.stringify({email:u.email,first_name,last_name,phone,preferred_bank:bankSlug,country:'NG'})});
 await sql`UPDATE yarima_app.dedicated_accounts SET customer_code=${data?.customer?.customer_code||data?.customer_code||null},paystack_dva_id=${data?.id?String(data.id):null},updated_at=now() WHERE user_id=${u.id}`;
 return json(res,202,{ok:true,state:'pending',message:'Request sent to Titan Paystack. Your account number will appear after Paystack confirms assignment.'});
}catch(e){await sql`UPDATE yarima_app.dedicated_accounts SET state='review',updated_at=now() WHERE user_id=${u.id}`;console.error('Titan DVA assignment needs review',e?.name||'Error');return json(res,503,{error:'Paystack could not confirm the account request. It has been placed under review to prevent duplicate assignment.'});}
}catch(e){console.error('Titan DVA endpoint error',e?.message||e);return json(res,500,{error:'Virtual account service is temporarily unavailable.'});}}
