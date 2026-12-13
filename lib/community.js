import {sql,json} from './db.js';

let ready;
function communitySchema(){if(!ready)ready=(async()=>{
 await sql`CREATE TABLE IF NOT EXISTS yarima_app.customer_segments(user_id uuid PRIMARY KEY REFERENCES yarima_app.users(id) ON DELETE CASCADE,segment text NOT NULL CHECK(segment IN ('subscriber','agent','vendor')))`;
 await sql`CREATE TABLE IF NOT EXISTS yarima_app.referral_links(referred_id uuid PRIMARY KEY REFERENCES yarima_app.users(id) ON DELETE CASCADE,referrer_id uuid NOT NULL REFERENCES yarima_app.users(id) ON DELETE CASCADE,created_at timestamptz NOT NULL DEFAULT now(),CHECK(referred_id<>referrer_id))`;
 await sql`CREATE TABLE IF NOT EXISTS yarima_app.daily_customer_visits(user_id uuid NOT NULL REFERENCES yarima_app.users(id) ON DELETE CASCADE,day date NOT NULL,PRIMARY KEY(user_id,day))`;
})().catch(e=>{ready=undefined;throw e});return ready}
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
async function recordVisit(user){await communitySchema();await sql`INSERT INTO yarima_app.daily_customer_visits(user_id,day) VALUES(${user.id},(now() AT TIME ZONE 'Africa/Lagos')::date) ON CONFLICT DO NOTHING`}
async function communitySummary(){
 await communitySchema();
 const [groups,referrals,visits]=await Promise.all([
 sql`SELECT COALESCE(s.segment,'subscriber') AS segment,count(*)::int AS users,COALESCE(sum(w.balance_kobo),0)::text AS balance_kobo FROM yarima_app.users u LEFT JOIN yarima_app.customer_segments s ON s.user_id=u.id LEFT JOIN yarima_app.wallets w ON w.user_id=u.id GROUP BY 1`,
 sql`SELECT count(*)::int AS total FROM yarima_app.referral_links`,
 sql`SELECT count(*)::int AS total FROM yarima_app.daily_customer_visits WHERE day=(now() AT TIME ZONE 'Africa/Lagos')::date`
 ]);
 return {groups:['subscriber','agent','vendor'].map(segment=>groups.find(g=>g.segment===segment)||{segment,users:0,balance_kobo:'0'}),referrals:referrals[0].total,referralWallet:null,visitsToday:visits[0].total};
}
async function communityAdmin(req,res,user,section,b,reason){
 await communitySchema();
 if(req.method==='GET'){
 if(section==='community'){const rows=await sql`SELECT r.referred_id AS id,r.created_at,u.username AS referred,v.username AS referrer FROM yarima_app.referral_links r JOIN yarima_app.users u ON u.id=r.referred_id JOIN yarima_app.users v ON v.id=r.referrer_id ORDER BY r.created_at DESC LIMIT 100`;return json(res,200,{rows,summary:await communitySummary()})}
 if(section==='system-users')return json(res,200,{rows:await sql`SELECT id,username,full_name,email,status FROM yarima_app.users WHERE id=${user.id}`,role:'Super Admin',multiAdmin:false});
 return json(res,400,{error:'Unknown section'});
 }
 if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
 if(b.action==='segment'){
 if(!uuid(b.userId)||!['subscriber','agent','vendor'].includes(b.segment))return json(res,400,{error:'Invalid account type'});
 if(b.userId.toLowerCase()===user.id.toLowerCase())return json(res,400,{error:'Protected admin account'});
 const [r]=await sql`WITH changed AS (INSERT INTO yarima_app.customer_segments(user_id,segment) SELECT id,${b.segment} FROM yarima_app.users WHERE id=${b.userId}::uuid ON CONFLICT(user_id) DO UPDATE SET segment=EXCLUDED.segment RETURNING user_id) INSERT INTO yarima_app.audit_logs(user_id,action,details) SELECT ${user.id},'admin.customer_segment',jsonb_build_object('target',user_id,'segment',${b.segment}::text,'reason',${reason}::text) FROM changed RETURNING id`;
 return json(res,r?200:404,r?{ok:true}:{error:'User not found'});
 }
 if(section==='community'&&b.action==='link-referral'){
 const referred=String(b.referred||'').trim().toLowerCase(),referrer=String(b.referrer||'').trim().toLowerCase();
 if(!/^[a-z][a-z0-9_]{2,29}$/.test(referred)||!/^[a-z][a-z0-9_]{2,29}$/.test(referrer)||referred===referrer)return json(res,400,{error:'Enter two different existing usernames.'});
 const [r]=await sql`WITH changed AS (INSERT INTO yarima_app.referral_links(referred_id,referrer_id) SELECT u.id,v.id FROM yarima_app.users u CROSS JOIN yarima_app.users v WHERE u.username=${referred} AND v.username=${referrer} AND u.id<>v.id ON CONFLICT(referred_id) DO NOTHING RETURNING referred_id,referrer_id) INSERT INTO yarima_app.audit_logs(user_id,action,details) SELECT ${user.id},'admin.referral_link',jsonb_build_object('referred',referred_id,'referrer',referrer_id,'reason',${reason}::text) FROM changed RETURNING id`;
 return json(res,r?201:409,r?{ok:true}:{error:'User not found or referral already linked.'})
 }
 return json(res,400,{error:'Unknown action'});
}

export {communitySchema,communitySummary,communityAdmin,recordVisit};
