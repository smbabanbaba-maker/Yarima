import {vtuConfirmedCost} from './provider-cost.js';
import {recordVisit} from './community.js';
import {sql,json} from './db.js';
import {meleLive,meleStatus,melePlans} from './mele.js';
import {vtuRead} from './bills.js';
import {settleOrder} from './order-settlement.js';

let initialized;
function opsSchema(){if(!initialized)initialized=(async()=>{
 await sql`CREATE TABLE IF NOT EXISTS yarima_app.funding_intents(reference TEXT PRIMARY KEY,user_id UUID NOT NULL REFERENCES yarima_app.users(id),amount_kobo BIGINT NOT NULL CHECK(amount_kobo>0),status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','successful')),created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
 await sql`CREATE TABLE IF NOT EXISTS yarima_app.operational_settings(id integer PRIMARY KEY CHECK(id=1),maintenance boolean NOT NULL DEFAULT false,funding_enabled boolean NOT NULL DEFAULT true,min_funding integer NOT NULL DEFAULT 10000,max_funding integer NOT NULL DEFAULT 10000000,support_contact text NOT NULL DEFAULT '',CHECK(min_funding>=10000 AND max_funding<=10000000 AND min_funding<=max_funding))`;
 await sql`CREATE TABLE IF NOT EXISTS yarima_app.announcements(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),title text NOT NULL,body text NOT NULL,active boolean NOT NULL DEFAULT true,created_at timestamptz NOT NULL DEFAULT now())`;
 await sql`CREATE TABLE IF NOT EXISTS yarima_app.support_tickets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES yarima_app.users(id) ON DELETE CASCADE,subject text NOT NULL,message text NOT NULL,status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),reply text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now())`;
})().catch(e=>{initialized=undefined;throw e});return initialized}
async function operationalSettings(){await opsSchema();const [s]=await sql`SELECT maintenance,funding_enabled,min_funding,max_funding,support_contact FROM yarima_app.operational_settings WHERE id=1`;return s||{maintenance:false,funding_enabled:true,min_funding:10000,max_funding:10000000,support_contact:''}}
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s);
const clean=(v,max)=>typeof v==='string'?v.trim().slice(0,max):'';
async function log(user,action,details){await sql`INSERT INTO yarima_app.audit_logs(user_id,action,details) VALUES(${user.id},${action},${JSON.stringify(details)}::jsonb)`}
async function customerOps(req,res,user){
 await opsSchema();
 if(req.method==='GET'){
 await recordVisit(user);
 const settings=await operationalSettings();
 const announcements=await sql`SELECT id,title,body,created_at FROM yarima_app.announcements WHERE active ORDER BY created_at DESC LIMIT 10`;
 const tickets=await sql`SELECT id,subject,message,status,reply,created_at,updated_at FROM yarima_app.support_tickets WHERE user_id=${user.id} ORDER BY created_at DESC LIMIT 30`;
 return json(res,200,{settings,announcements,tickets});
 }
 if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
 try{const o=new URL(req.headers.origin);if(o.protocol!=='https:'||o.host!==req.headers.host)throw Error()}catch{return json(res,403,{error:'Invalid origin'})}
 const subject=clean(req.body?.subject,100),message=clean(req.body?.message,2000);
 if(subject.length<3||message.length<10)return json(res,400,{error:'Enter a subject and at least 10 characters.'});
 const [r]=await sql`INSERT INTO yarima_app.support_tickets(user_id,subject,message) SELECT ${user.id},${subject},${message} WHERE (SELECT count(*) FROM yarima_app.support_tickets WHERE user_id=${user.id} AND created_at>now()-interval '1 day')<10 RETURNING id`;
 return json(res,r?201:429,r?{ok:true,id:r.id}:{error:'Daily ticket limit reached.'})
}
async function verifyOrder(ref){
 const [o]=await sql`SELECT reference,provider,status FROM yarima_app.orders WHERE reference=${ref}`;
 if(!o)throw Error('Order not found.');
 if(!['pending','processing','successful'].includes(o.status))return o.status;
 let status='pending',providerRef=ref,confirmedCost=null;
 if(o.provider==='MELE'){
 const r=await meleLive('/transaction/status?ref='+encodeURIComponent(ref));
 if(!r.ok)throw Error('MELE verification unavailable.');
 status=meleStatus(await r.json(),ref);
 }else if(o.provider==='VTU.ng'){
 const r=await vtuRead('transactions/'+encodeURIComponent(ref)+'?type=bill_payment');const t=r.data||r.transaction;
 if(!t||t.idempotency_key!==ref)throw Error('Provider reference could not be verified.');
 status={completed:'successful',failed:'failed',cancelled:'failed',refunded:'refunded'}[t.status?.value]||'pending';providerRef=String(t.reference||'').slice(0,150);confirmedCost=vtuConfirmedCost(t);
 }else throw Error('Unsupported provider.');
 if(status!=='pending'&&(o.status!=='successful'||status==='refunded'||confirmedCost!==null))await settleOrder(ref,o.provider,status,providerRef,confirmedCost);
 const [fresh]=await sql`SELECT status FROM yarima_app.orders WHERE reference=${ref}`;return fresh.status;
}
async function verifyFunding(ref,user,reason){
 const [intent]=await sql`SELECT reference,amount_kobo,status FROM yarima_app.funding_intents WHERE reference=${ref}`;
 if(!intent)throw Error('Funding reference not found.');
 if(intent.status==='successful')return 'successful';
 const secret=process.env.PAYSTACK_SECRET_KEY||'';
 if(!/^sk_(live|test)_/.test(secret))throw Error('Paystack not configured.');
 const r=await fetch('https://api.paystack.co/transaction/verify/'+encodeURIComponent(ref),{headers:{Authorization:'Bearer '+secret,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(9000)});
 if(!r.ok)throw Error('Paystack verification unavailable.');
 const v=(await r.json())?.data;
 if(v?.status!=='success'||v.reference!==ref||v.currency!=='NGN'||!Number.isSafeInteger(v.amount)||v.amount!==Number(intent.amount_kobo)||v.domain!==(secret.startsWith('sk_live_')?'live':'test'))throw Error('Provider did not confirm matching successful payment.');
 await sql`WITH eligible AS MATERIALIZED (SELECT w.id,w.user_id FROM yarima_app.wallets w JOIN yarima_app.funding_intents f ON f.user_id=w.user_id WHERE f.reference=${ref} AND w.status='active' FOR UPDATE OF w), claimed AS (UPDATE yarima_app.funding_intents f SET status='successful',updated_at=now() WHERE f.reference=${ref} AND f.amount_kobo=${v.amount} AND f.status='pending' AND EXISTS(SELECT 1 FROM eligible e WHERE e.user_id=f.user_id) RETURNING f.reference,f.user_id,f.amount_kobo), credited AS (UPDATE yarima_app.wallets w SET balance_kobo=w.balance_kobo+c.amount_kobo,updated_at=now() FROM claimed c WHERE w.user_id=c.user_id AND w.status='active' RETURNING w.id,w.user_id,w.balance_kobo,c.amount_kobo,c.reference), recorded AS (INSERT INTO yarima_app.transactions(user_id,wallet_id,reference,type,category,amount_kobo,balance_before_kobo,balance_after_kobo,status,description,provider,provider_reference) SELECT user_id,id,reference,'credit','wallet_funding',amount_kobo,balance_kobo-amount_kobo,balance_kobo,'successful','Verified Paystack funding','Paystack',reference FROM credited RETURNING id) INSERT INTO yarima_app.audit_logs(user_id,action,details) SELECT ${user.id},'admin.verify_funding',${JSON.stringify({reference:ref,reason})}::jsonb FROM recorded`;
 const [fresh]=await sql`SELECT status FROM yarima_app.funding_intents WHERE reference=${ref}`;return fresh.status;
}
const sections=['payments','resolution','announcements','support','settings','providers'];
async function adminOps(req,res,user,section,b,reason){
 if(!sections.includes(section))return null;
 await opsSchema();
 if(req.method==='GET'){
 if(section==='payments'){const rows=await sql`SELECT f.reference,f.amount_kobo::text,f.status,f.created_at,u.username FROM yarima_app.funding_intents f JOIN yarima_app.users u ON u.id=f.user_id ORDER BY f.created_at DESC LIMIT 100`;return json(res,200,{rows})}
 if(section==='resolution'){const rows=await sql`SELECT o.reference,o.provider,o.status,o.amount_kobo::text,o.created_at,u.username FROM yarima_app.orders o JOIN yarima_app.users u ON u.id=o.user_id ORDER BY (o.status IN ('pending','processing')) DESC,o.created_at DESC LIMIT 100`;return json(res,200,{rows})}
 if(section==='announcements')return json(res,200,{rows:await sql`SELECT * FROM yarima_app.announcements ORDER BY created_at DESC LIMIT 100`});
 if(section==='support')return json(res,200,{rows:await sql`SELECT t.*,u.username FROM yarima_app.support_tickets t JOIN yarima_app.users u ON u.id=t.user_id ORDER BY (t.status='open') DESC,t.created_at DESC LIMIT 100`});
 if(section==='settings')return json(res,200,{settings:await operationalSettings()});
 if(section==='providers')return json(res,200,{rows:[{name:'MELE',configured:!!process.env.MELE_LIVE_SECRET_KEY},{name:'VTU.ng',configured:!!process.env.VTU_NG_SECRET_KEY},{name:'Paystack',configured:!!process.env.PAYSTACK_SECRET_KEY}]});
 }
 if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
 try{
 if(section==='payments'&&b.action==='verify-funding'&&/^yrfund_[a-f0-9]{32}$/.test(b.reference||'')){const status=await verifyFunding(b.reference,user,reason);return json(res,200,{ok:true,status})}
 if(section==='resolution'&&b.action==='verify-order'&&uuid(b.reference)){await log(user,'admin.verify_order_requested',{reference:b.reference,reason});const status=await verifyOrder(b.reference);return json(res,200,{ok:true,status})}
 if(section==='providers'&&b.action==='test-provider'){
 let reachable=false;
 if(b.name==='MELE'){const plans=await melePlans('live');reachable=Array.isArray(plans)}
 else if(b.name==='VTU.ng'){await vtuRead('bills/catalog');reachable=true}
 else if(b.name==='Paystack'){const key=process.env.PAYSTACK_SECRET_KEY||'';if(!/^sk_(live|test)_/.test(key))throw Error('Paystack not configured');const r=await fetch('https://api.paystack.co/transaction?perPage=1',{headers:{Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(9000)});reachable=r.ok}
 else throw Error('Unknown provider.');
 await log(user,'admin.provider_test',{provider:b.name,reachable,reason});return json(res,200,{ok:true,status:reachable?'Authenticated response':'Connection failed'});
 }
 if(section==='settings'&&b.action==='save-settings'){
 const s=b.settings||{},min=s.min_funding,max=s.max_funding;
 if(typeof s.maintenance!=='boolean'||typeof s.funding_enabled!=='boolean'||!Number.isSafeInteger(min)||!Number.isSafeInteger(max)||min<10000||max>10000000||min>max)return json(res,400,{error:'Invalid funding limits or settings.'});
 const contact=clean(s.support_contact,200);
 await sql`WITH changed AS (INSERT INTO yarima_app.operational_settings(id,maintenance,funding_enabled,min_funding,max_funding,support_contact) VALUES(1,${s.maintenance},${s.funding_enabled},${min},${max},${contact}) ON CONFLICT(id) DO UPDATE SET maintenance=EXCLUDED.maintenance,funding_enabled=EXCLUDED.funding_enabled,min_funding=EXCLUDED.min_funding,max_funding=EXCLUDED.max_funding,support_contact=EXCLUDED.support_contact RETURNING id) INSERT INTO yarima_app.audit_logs(user_id,action,details) SELECT ${user.id},'admin.settings',${JSON.stringify({reason,maintenance:s.maintenance,funding_enabled:s.funding_enabled,min,max,contact})}::jsonb FROM changed`;
 return json(res,200,{ok:true})
 }
 if(section==='announcements'&&b.action==='publish'){
 const title=clean(b.title,100),body=clean(b.body,1500);if(title.length<3||body.length<5)return json(res,400,{error:'Enter title and message.'});
 await sql`WITH changed AS (INSERT INTO yarima_app.announcements(title,body) VALUES(${title},${body}) RETURNING id) INSERT INTO yarima_app.audit_logs(user_id,action,details) SELECT ${user.id},'admin.announcement',jsonb_build_object('id',id,'reason',${reason}::text) FROM changed`;return json(res,201,{ok:true})
 }
 if(section==='announcements'&&b.action==='announcement-status'&&uuid(b.id)&&typeof b.active==='boolean'){
 await sql`WITH changed AS (UPDATE yarima_app.announcements SET active=${b.active} WHERE id=${b.id}::uuid RETURNING id) INSERT INTO yarima_app.audit_logs(user_id,action,details) SELECT ${user.id},'admin.announcement_status',jsonb_build_object('id',id,'active',${b.active}::boolean,'reason',${reason}::text) FROM changed`;return json(res,200,{ok:true})
 }
 if(section==='support'&&b.action==='reply-ticket'&&uuid(b.id)){
 const reply=clean(b.reply,2000);if(reply.length<3||!['open','resolved'].includes(b.status))return json(res,400,{error:'Enter a reply and valid status.'});
 await sql`WITH changed AS (UPDATE yarima_app.support_tickets SET reply=${reply},status=${b.status},updated_at=now() WHERE id=${b.id}::uuid RETURNING id) INSERT INTO yarima_app.audit_logs(user_id,action,details) SELECT ${user.id},'admin.ticket_reply',jsonb_build_object('id',id,'status',${b.status}::text,'reason',${reason}::text) FROM changed`;return json(res,200,{ok:true})
 }
 return json(res,400,{error:'Invalid operation.'})
 }catch(e){console.error('Admin operation failed',e?.name||'Error');return json(res,409,{error:'Operation could not be completed or verified. Check records before retrying.'})}
}

export {opsSchema,operationalSettings,customerOps,adminOps,sections};
