import {vtuAdmin,providerEnabled,customerSegment} from './vtu-controls.js';
import {communityAdmin} from './community.js';
import {adminOps,sections} from './operations.js';
import {randomBytes,createHash} from 'node:crypto';
import {uuid,ownerSelector,equal as eq,validPasswordHash,verifyAdminPassword,makeAdminPasswordHash,credentialKey,activationValid,encryptAdminSecret,decryptAdminSecret,totpCounter,passwordOnlyEnabled,passwordOnlyMarker,adminPasswordRecovery,validNewAdminPassword} from './admin-credentials.js';
import {sql,json,cookies} from './db.js';
import {displayCatalog} from './mele.js';

let ready;
function adminSchema(){if(!ready)ready=(async()=>{
await sql`CREATE TABLE IF NOT EXISTS yarima_app.admin_sessions(token_hash text PRIMARY KEY,user_id uuid NOT NULL REFERENCES yarima_app.users(id) ON DELETE CASCADE,expires_at timestamptz NOT NULL)`;
await sql`ALTER TABLE yarima_app.admin_sessions ADD COLUMN IF NOT EXISTS credential_tag text`;
await sql`CREATE TABLE IF NOT EXISTS yarima_app.admin_guard(user_id uuid PRIMARY KEY REFERENCES yarima_app.users(id),window_start timestamptz NOT NULL DEFAULT now(),attempts int NOT NULL DEFAULT 0,last_counter bigint NOT NULL DEFAULT -1)`;
await sql`CREATE TABLE IF NOT EXISTS yarima_app.service_controls(service text PRIMARY KEY,enabled boolean NOT NULL)`;
await sql`CREATE TABLE IF NOT EXISTS yarima_app.mele_price_controls(plan_id bigint PRIMARY KEY,price_kobo bigint NOT NULL CHECK(price_kobo>0),enabled boolean NOT NULL)`;
await sql`CREATE TABLE IF NOT EXISTS yarima_app.mele_tier_price_controls(plan_id bigint NOT NULL,segment text NOT NULL CHECK(segment IN ('subscriber','agent','vendor')),price_kobo bigint NOT NULL CHECK(price_kobo>0),enabled boolean NOT NULL,PRIMARY KEY(plan_id,segment))`;
})().catch(e=>{ready=undefined;throw e});return ready}
const digest=s=>createHash('sha256').update(s).digest('hex');
async function adminOwner(){
 const owner=ownerSelector();if(!owner)return null;
 if(owner.email){const [u]=await sql`SELECT id FROM yarima_app.users WHERE lower(email)=${owner.email} AND status='active' AND (${owner.id}='' OR id::text=${owner.id}) AND (SELECT count(*) FROM yarima_app.users WHERE lower(email)=${owner.email})=1`;return u||null;}
 const [u]=await sql`SELECT id FROM yarima_app.users WHERE id=${owner.id}::uuid AND status='active'`;return u||null;
}
const cookie=(res,t,age)=>res.setHeader('Set-Cookie','__Host-yr_admin='+t+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+age);
const services=['data','airtime','tv','electricity','exam_pin'];
function sameOrigin(req){try{const u=new URL(req.headers.origin);return u.protocol==='https:'&&u.host===req.headers.host}catch{return false}}
let credentialsReady;
async function credentialSchema(){if(!credentialsReady)credentialsReady=(async()=>{await sql`CREATE TABLE IF NOT EXISTS yarima_app.admin_owner_credentials(slot boolean PRIMARY KEY DEFAULT true CHECK(slot),user_id uuid NOT NULL UNIQUE REFERENCES yarima_app.users(id) ON DELETE RESTRICT,password_hash text NOT NULL,totp_cipher text NOT NULL,created_at timestamptz NOT NULL DEFAULT now())`;await sql`ALTER TABLE yarima_app.admin_owner_credentials ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false`;await sql`ALTER TABLE yarima_app.admin_owner_credentials ADD COLUMN IF NOT EXISTS temporary_expires_at timestamptz`;await sql`CREATE TABLE IF NOT EXISTS yarima_app.admin_recovery_uses(recovery_id text PRIMARY KEY,user_id uuid NOT NULL REFERENCES yarima_app.users(id) ON DELETE RESTRICT,used_at timestamptz NOT NULL DEFAULT now())`;})().catch(e=>{credentialsReady=undefined;throw e});return credentialsReady}
async function adminCredentials(owner){
 const hash=String(process.env.YARIMA_ADMIN_PASSWORD_HASH||''),secret=String(process.env.YARIMA_ADMIN_TOTP_HEX||'');
 if(hash||secret)return validPasswordHash(hash)&&/^[a-f0-9]{40,128}$/i.test(secret)&&secret.length%2===0?{hash,secret,passwordOnly:false}:null;
 const key=credentialKey();if(!key)return null;
 await credentialSchema();
 const [r]=await sql`SELECT password_hash,totp_cipher,must_change_password,temporary_expires_at FROM yarima_app.admin_owner_credentials WHERE slot=true AND user_id=${owner.id}::uuid`;
 if(!r||!validPasswordHash(r.password_hash))return null;
 if(r.totp_cipher===passwordOnlyMarker){if(!passwordOnlyEnabled()||r.must_change_password&&(!r.temporary_expires_at||Date.parse(r.temporary_expires_at)<=Date.now()))return null;return {hash:r.password_hash,passwordOnly:true,mustChangePassword:r.must_change_password===true};}
 const decrypted=decryptAdminSecret(r.totp_cipher,owner.id,key);return decrypted?{hash:r.password_hash,secret:decrypted,passwordOnly:false}:null;
}
async function activate(res,b){
 // Activation is deliberately supported only in protected Preview with an expiring operator-generated code.
 if(!activationValid(b.code))return json(res,403,{error:'Invalid, expired or unavailable activation code.'});
 if(process.env.YARIMA_ADMIN_PASSWORD_HASH||process.env.YARIMA_ADMIN_TOTP_HEX)return json(res,409,{error:'Admin credentials are already configured.'});
 const configured=ownerSelector(),passwordOnly=passwordOnlyEnabled(),email=typeof b.email==='string'?b.email.trim().toLowerCase():'';
 if(!configured?.email||!passwordOnly&&!eq(email,configured.email))return json(res,403,{error:'Invalid owner email or activation code.'});
 const password=typeof b.password==='string'?b.password:'',secret=typeof b.secret==='string'?b.secret:'',otp=typeof b.otp==='string'?b.otp:'';
 if(password.length<16||password.length>128)return json(res,400,{error:'Choose a password of at least 16 characters.'});
 if(!passwordOnly&&!/^[a-f0-9]{40}$/.test(secret))return json(res,400,{error:'Generate an authenticator key.'});
 const counter=passwordOnly?-1:totpCounter(secret,otp);if(!passwordOnly&&counter<0)return json(res,400,{error:'Authenticator code is incorrect.'});
 const owner=await adminOwner();if(!owner)return json(res,409,{error:'The configured email must belong to one existing active EL YARIMA account. Register or activate that account first.'});
 await credentialSchema();
 const hash=makeAdminPasswordHash(password),cipher=passwordOnly?passwordOnlyMarker:encryptAdminSecret(secret,owner.id,credentialKey()),token=randomBytes(32).toString('hex'),sessionSeconds=passwordOnly?900:1800;
 const [r]=await sql`WITH enrolled AS (
  INSERT INTO yarima_app.admin_owner_credentials(slot,user_id,password_hash,totp_cipher)
  SELECT true,u.id,${hash},${cipher} FROM yarima_app.users u WHERE u.id=${owner.id}::uuid AND lower(u.email)=${configured.email} AND u.status='active' AND (SELECT count(*) FROM yarima_app.users WHERE lower(email)=${configured.email})=1
  ON CONFLICT DO NOTHING RETURNING user_id
 ), guarded AS (
  INSERT INTO yarima_app.admin_guard(user_id,attempts,last_counter) SELECT user_id,0,${counter} FROM enrolled
  ON CONFLICT(user_id) DO UPDATE SET attempts=0,last_counter=GREATEST(yarima_app.admin_guard.last_counter,EXCLUDED.last_counter) RETURNING user_id
 ), session AS (
  INSERT INTO yarima_app.admin_sessions(token_hash,user_id,expires_at,credential_tag) SELECT ${digest(token)},user_id,now()+make_interval(secs=>${sessionSeconds}::int),${digest(hash)} FROM guarded RETURNING user_id
 ), logged AS (
  INSERT INTO yarima_app.audit_logs(user_id,action) SELECT user_id,'admin.activated' FROM session RETURNING id
 ) SELECT count(*)::int AS count FROM logged`;
 if(r.count!==1)return json(res,409,{error:'This admin has already been activated, or the owner account is unavailable. Use the normal admin sign-in.'});
 cookie(res,token,sessionSeconds);return json(res,201,{ok:true});
}
async function adminUser(req,allowPasswordChange=false){
 await adminSchema();const t=cookies(req)['__Host-yr_admin'];if(!/^[a-f0-9]{64}$/.test(t||''))return null;
 const owner=await adminOwner();if(!owner)return null;const credentials=await adminCredentials(owner);
 if(!credentials||credentials.mustChangePassword&&!allowPasswordChange)return null;
 const [u]=await sql`SELECT u.id FROM yarima_app.admin_sessions s JOIN yarima_app.users u ON u.id=s.user_id WHERE s.token_hash=${digest(t)} AND s.credential_tag=${digest(credentials.hash)} AND s.expires_at>now() AND u.status='active' AND u.id=${owner.id}::uuid`;return u?{...u,mustChangePassword:!!credentials.mustChangePassword}:null;
}
async function attempt(id){
 const [g]=await sql`INSERT INTO yarima_app.admin_guard(user_id,attempts) SELECT id,1 FROM yarima_app.users WHERE id=${id}::uuid AND status='active' ON CONFLICT(user_id) DO UPDATE SET attempts=CASE WHEN yarima_app.admin_guard.window_start<now()-interval '15 minutes' THEN 1 ELSE LEAST(yarima_app.admin_guard.attempts+1,1000000) END,window_start=CASE WHEN yarima_app.admin_guard.window_start<now()-interval '15 minutes' THEN now() ELSE yarima_app.admin_guard.window_start END RETURNING attempts,last_counter`;return g;
}
async function availableRecovery(owner){
 const r=adminPasswordRecovery();if(!r)return null;await credentialSchema();
 const [eligible]=await sql`SELECT NOT EXISTS(SELECT 1 FROM yarima_app.admin_recovery_uses WHERE recovery_id=${r.id}) AND NOT EXISTS(SELECT 1 FROM yarima_app.admin_owner_credentials WHERE slot=true AND (user_id<>${owner.id}::uuid OR totp_cipher<>${passwordOnlyMarker})) AS allowed`;
 return eligible?.allowed===true?r:null;
}
async function recoverLogin(res,owner,r){
 const id=owner.id,t=randomBytes(32).toString('hex'),sessionSeconds=900;
 // Consume the recovery exactly once. No business records are modified. Existing MFA credentials cannot be downgraded.
 const [result]=await sql`WITH claimed AS (
  UPDATE yarima_app.admin_guard SET attempts=0 WHERE user_id=${id}::uuid AND attempts BETWEEN 1 AND 5 AND ${r.expires}::timestamptz>now() AND NOT EXISTS(SELECT 1 FROM yarima_app.admin_owner_credentials WHERE slot=true AND (user_id<>${id}::uuid OR totp_cipher<>${passwordOnlyMarker})) RETURNING user_id
 ), used AS (
  INSERT INTO yarima_app.admin_recovery_uses(recovery_id,user_id) SELECT ${r.id},user_id FROM claimed ON CONFLICT DO NOTHING RETURNING user_id
 ), updated AS (
  INSERT INTO yarima_app.admin_owner_credentials(slot,user_id,password_hash,totp_cipher,must_change_password,temporary_expires_at)
  SELECT true,user_id,${r.hash},${passwordOnlyMarker},true,${r.expires}::timestamptz FROM used
  ON CONFLICT(slot) DO UPDATE SET password_hash=EXCLUDED.password_hash,must_change_password=true,temporary_expires_at=EXCLUDED.temporary_expires_at
  WHERE yarima_app.admin_owner_credentials.user_id=EXCLUDED.user_id AND yarima_app.admin_owner_credentials.totp_cipher=${passwordOnlyMarker} RETURNING user_id
 ), revoked AS (
  DELETE FROM yarima_app.admin_sessions WHERE user_id IN (SELECT user_id FROM updated) RETURNING user_id
 ), session AS (
  INSERT INTO yarima_app.admin_sessions(token_hash,user_id,expires_at,credential_tag) SELECT ${digest(t)},user_id,LEAST(now()+interval '15 minutes',${r.expires}::timestamptz),${digest(r.hash)} FROM updated RETURNING user_id
 ), logged AS (
  INSERT INTO yarima_app.audit_logs(user_id,action) SELECT user_id,'admin.password_recovery' FROM session RETURNING id
 ) SELECT count(*)::int AS count FROM logged`;
 if(result.count!==1)return json(res,409,{error:'Temporary password is expired or already used. Try normal sign-in.'});cookie(res,t,sessionSeconds);return json(res,200,{ok:true,mustChangePassword:true});
}
async function login(res,b){
 const name=String(process.env.YARIMA_ADMIN_USERNAME||process.env.YARIMA_ADMIN_EMAIL||'').trim().toLowerCase();
 if(!ownerSelector()||!name)return json(res,503,{error:'Admin credentials are not configured.'});
 const owner=await adminOwner();if(!owner)return json(res,503,{error:'Admin account unavailable.'});const id=owner.id;
 const credentials=await adminCredentials(owner),recovery=await availableRecovery(owner);if(!credentials&&!recovery)return json(res,503,{error:'Activate your admin credentials first.'});
 const g=await attempt(id);if(!g)return json(res,503,{error:'Admin account unavailable.'});if(g.attempts>5)return json(res,429,{error:'Too many attempts. Try again in 15 minutes.'});
 const p=typeof b.password==='string'?b.password:'',n=typeof b.username==='string'?b.username.trim().toLowerCase():'',otp=String(b.otp||'');
 if(p.length<12||p.length>128||n.length>254||!(eq(n,name)||ownerSelector()?.email&&eq(n,ownerSelector().email)))return json(res,401,{error:'Invalid credentials or code.'});
 if(recovery&&p.length>=16&&verifyAdminPassword(p,recovery.hash))return recoverLogin(res,owner,recovery);
 if(!credentials)return json(res,401,{error:'Invalid credentials or code.'});
 const {hash,secret,passwordOnly,mustChangePassword}=credentials;
 if(p.length<(passwordOnly?16:12)||!passwordOnly&&!/^\d{6}$/.test(otp))return json(res,401,{error:'Invalid credentials or code.'});
 const valid=verifyAdminPassword(p,hash),counter=passwordOnly?-1:totpCounter(secret,otp);
 if(!valid||!passwordOnly&&(counter<0||counter<=Number(g.last_counter)))return json(res,401,{error:'Invalid credentials or code.'});
 const t=randomBytes(32).toString('hex'),sessionSeconds=passwordOnly?900:1800;
 const [r]=await sql`WITH claimed AS (UPDATE yarima_app.admin_guard SET last_counter=CASE WHEN ${passwordOnly}::boolean THEN last_counter ELSE ${counter} END,attempts=0 WHERE user_id=${id}::uuid AND (${passwordOnly}::boolean OR last_counter<${counter}) AND attempts<=5 RETURNING user_id), session AS (INSERT INTO yarima_app.admin_sessions(token_hash,user_id,expires_at,credential_tag) SELECT ${digest(t)},user_id,now()+make_interval(secs=>${sessionSeconds}::int),${digest(hash)} FROM claimed RETURNING user_id), logged AS (INSERT INTO yarima_app.audit_logs(user_id,action) SELECT user_id,'admin.login' FROM session RETURNING id) SELECT count(*)::int AS count FROM logged`;
 if(r.count!==1)return json(res,401,{error:'Code already used. Wait for the next code.'});
 cookie(res,t,sessionSeconds);return json(res,200,{ok:true,mustChangePassword:!!mustChangePassword});
}
async function changeAdminPassword(res,b,owner){
 if(process.env.YARIMA_ADMIN_PASSWORD_HASH||process.env.YARIMA_ADMIN_TOTP_HEX)return json(res,409,{error:'This credential is managed by the operator.'});
 const credentials=await adminCredentials(owner);if(!credentials?.passwordOnly)return json(res,409,{error:'This operation requires a password-only admin credential.'});
 const current=typeof b.currentPassword==='string'?b.currentPassword:'',next=b.newPassword,confirmation=b.confirmPassword;
 if(!validNewAdminPassword(current,next,confirmation))return json(res,400,{error:'Choose a different password of 16–128 characters and confirm it.'});
 const g=await attempt(owner.id);if(!g||g.attempts>5)return json(res,429,{error:'Too many attempts. Try again in 15 minutes.'});
 if(!verifyAdminPassword(current,credentials.hash))return json(res,403,{error:'Current password is incorrect.'});
 const hash=makeAdminPasswordHash(next);
 const [r]=await sql`WITH changed AS (
 UPDATE yarima_app.admin_owner_credentials SET password_hash=${hash},must_change_password=false,temporary_expires_at=NULL WHERE slot=true AND user_id=${owner.id}::uuid AND password_hash=${credentials.hash} AND totp_cipher=${passwordOnlyMarker} AND (NOT must_change_password OR temporary_expires_at>now()) RETURNING user_id
 ), revoked AS (
 DELETE FROM yarima_app.admin_sessions WHERE user_id IN (SELECT user_id FROM changed) RETURNING user_id
 ), reset_guard AS (
 UPDATE yarima_app.admin_guard SET attempts=0 WHERE user_id IN (SELECT user_id FROM changed) RETURNING user_id
 ), logged AS (
 INSERT INTO yarima_app.audit_logs(user_id,action) SELECT user_id,'admin.password_changed' FROM changed RETURNING id
 ) SELECT count(*)::int AS count FROM logged`;
 if(r.count!==1)return json(res,409,{error:'Password changed or session expired. Sign in again.'});cookie(res,'',0);return json(res,200,{ok:true});
}
async function serviceEnabled(kind){await adminSchema();const [r]=await sql`SELECT enabled FROM yarima_app.service_controls WHERE service=${kind}`;return r?.enabled!==false}
const tiers=['subscriber','agent','vendor'];
async function priceControls(segment='subscriber'){await adminSchema();
 if(!tiers.includes(segment))throw Error('Invalid segment');
 const [legacy,overrides]=await Promise.all([sql`SELECT plan_id::text,price_kobo::text,enabled FROM yarima_app.mele_price_controls`,sql`SELECT plan_id::text,price_kobo::text,enabled FROM yarima_app.mele_tier_price_controls WHERE segment=${segment}`]);
 return new Map([...legacy,...overrides].map(r=>[Number(r.plan_id),r]));
}
function effectiveMelePrice(p,c){const r=c.get(p.id),cost=Math.round(p.price*100),price=r?Number(r.price_kobo):Math.round(cost*105/100);return r?.enabled!==false&&Number.isSafeInteger(price)&&price>=cost&&price<=10000000?price:null}
async function publicMelePlans(plans,userId){if(!await serviceEnabled('data')||!await providerEnabled('mele'))return [];const c=await priceControls(userId?await customerSegment(userId):'subscriber');return plans.flatMap(p=>{const price=effectiveMelePrice(p,c);return price===null?[]:[{...p,price:price/100}]})}
async function adminRequest(req,res){
 await adminSchema();const b=req.body&&typeof req.body==='object'?req.body:{},section=String(req.query?.section||'');
 if(req.method==='POST'&&!sameOrigin(req))return json(res,403,{error:'Invalid origin.'});
 if(req.method==='GET'&&section==='login-mode'){
 const owner=await adminOwner(),credentials=owner?await adminCredentials(owner):null;
 const recovery=owner?await availableRecovery(owner):null;
 return json(res,200,{passwordOnly:credentials?credentials.passwordOnly:passwordOnlyEnabled(),...(process.env.VERCEL_ENV==='preview'?{ownerReady:!!owner,recoveryReady:!!recovery}:{} )});
 }
 if(req.method==='POST'&&b.action==='activate')return activate(res,b);
 if(req.method==='POST'&&b.action==='login')return login(res,b);
 const passwordAction=req.method==='POST'&&['change-admin-password','logout'].includes(b.action)&&section==='session';
 const u=await adminUser(req,passwordAction||req.method==='GET'&&section==='session');if(!u)return json(res,401,{error:'Admin sign-in required.'});
 if(req.method==='POST'&&b.action==='change-admin-password'&&section==='session')return changeAdminPassword(res,b,u);
 if(req.method==='GET'&&['vtu-wallet','vtu-pricing'].includes(section))return vtuAdmin(req,res,u,section,b,'');
 if(req.method==='GET'&&['community','system-users'].includes(section))return communityAdmin(req,res,u,section,b,'');
 if(req.method==='GET'&&sections.includes(section))return adminOps(req,res,u,section,b,'');
 if(req.method==='GET'&&section==='session')return json(res,200,{ok:true,mustChangePassword:u.mustChangePassword});
 if(req.method==='GET'&&section==='controls'){
 const flags=await sql`SELECT service,enabled FROM yarima_app.service_controls`;
 return json(res,200,{services:services.map(service=>({service,enabled:flags.find(f=>f.service===service)?.enabled!==false})),providers:{MELE:!!process.env.MELE_LIVE_SECRET_KEY,'VTU.ng':!!process.env.VTU_NG_SECRET_KEY,Paystack:!!process.env.PAYSTACK_SECRET_KEY}});
 }
 if(req.method==='GET'&&section==='pricing'){const segment=String(req.query?.segment||'subscriber');if(!tiers.includes(segment))return json(res,400,{error:'Invalid customer type'});const c=await priceControls(segment);return json(res,200,{plans:(await displayCatalog()).map(p=>({...p,cost_kobo:Math.round(p.price*100),retail_kobo:effectiveMelePrice(p,c),override_kobo:c.get(p.id)?.price_kobo||null,enabled:c.get(p.id)?.enabled!==false}))})}
 if(req.method!=='POST')return json(res,405,{error:'Method not allowed.'});
 if(b.action==='logout'){await sql`DELETE FROM yarima_app.admin_sessions WHERE token_hash=${digest(cookies(req)['__Host-yr_admin'])}`;cookie(res,'',0);return json(res,200,{ok:true})}
 if(process.env.VERCEL_ENV!=='production')return json(res,403,{error:'Non-production admin is read-only. No business changes are allowed.'});
 const reason=String(b.reason||'').trim();if(reason.length<5||reason.length>300)return json(res,400,{error:'Enter a reason (5–300 characters).'});
 if(['vtu-wallet','vtu-pricing'].includes(section))return vtuAdmin(req,res,u,section,b,reason);
 if(['community','system-users'].includes(section)||b.action==='segment')return communityAdmin(req,res,u,section,b,reason);
 if(sections.includes(section))return adminOps(req,res,u,section,b,reason);
 const detail=JSON.stringify({target:b.userId||null,reason});
 if(['user-status','wallet-status'].includes(b.action)){
 const target=b.userId,status=String(b.status||'');if(!uuid(target)||target.toLowerCase()===u.id.toLowerCase())return json(res,400,{error:'Invalid target or protected admin.'});
 let r;
 if(b.action==='user-status'){if(!['active','suspended'].includes(status))return json(res,400,{error:'Invalid status.'});
 [r]=await sql`WITH changed AS (UPDATE yarima_app.users SET status=${status},updated_at=now() WHERE id=${target}::uuid AND status<>${status} RETURNING id), revoked AS (DELETE FROM yarima_app.sessions WHERE user_id IN (SELECT id FROM changed) AND ${status}='suspended'), logged AS (INSERT INTO yarima_app.audit_logs(user_id,action,details) SELECT ${u.id}::uuid,'admin.user_status',${detail}::jsonb||jsonb_build_object('status',${status}::text) FROM changed RETURNING id) SELECT count(*)::int AS count FROM logged`;
 }else{if(!['active','locked'].includes(status))return json(res,400,{error:'Invalid wallet status.'});
 [r]=await sql`WITH changed AS (UPDATE yarima_app.wallets SET status=${status},updated_at=now() WHERE user_id=${target}::uuid AND status<>${status} RETURNING id), logged AS (INSERT INTO yarima_app.audit_logs(user_id,action,details) SELECT ${u.id}::uuid,'admin.wallet_status',${detail}::jsonb||jsonb_build_object('status',${status}::text) FROM changed RETURNING id) SELECT count(*)::int AS count FROM logged`;
 }return json(res,r.count===1?200:409,r.count===1?{ok:true}:{error:'No change made.'});
 }
 if(b.action==='wallet-adjust'){
 const target=b.userId,ref=b.reference,d=b.direction,a=b.amountKobo;
 if(!uuid(target)||target.toLowerCase()===u.id.toLowerCase()||!uuid(ref)||!['credit','debit'].includes(d)||!Number.isSafeInteger(a)||a<1||a>10000000)return json(res,400,{error:'Invalid adjustment (maximum ₦100,000).'});
 const delta=d==='credit'?a:-a,reference='admin-'+ref;
 try{const [r]=await sql`WITH changed AS (UPDATE yarima_app.wallets SET balance_kobo=balance_kobo+${delta},updated_at=now() WHERE user_id=${target}::uuid AND status='active' AND balance_kobo+${delta}>=0 AND NOT EXISTS(SELECT 1 FROM yarima_app.transactions WHERE reference=${reference}) RETURNING id,user_id,balance_kobo), tx AS (INSERT INTO yarima_app.transactions(user_id,wallet_id,reference,type,category,amount_kobo,balance_before_kobo,balance_after_kobo,status,description,metadata) SELECT user_id,id,${reference},'adjustment','admin_adjustment',${a},balance_kobo-${delta},balance_kobo,'successful',${reason},jsonb_build_object('direction',${d}::text,'admin_id',${u.id}::text) FROM changed RETURNING id), logged AS (INSERT INTO yarima_app.audit_logs(user_id,action,details) SELECT ${u.id}::uuid,'admin.wallet_adjust',${detail}::jsonb||jsonb_build_object('reference',${reference}::text,'direction',${d}::text,'amount_kobo',${a}::bigint) FROM tx RETURNING id) SELECT count(*)::int AS count FROM logged`;
 return json(res,r.count===1?200:409,r.count===1?{ok:true,reference}:{error:'No adjustment made. Check wallet and reference.'});}catch(e){if(e.code==='23505')return json(res,409,{error:'Reference already processed. Check history.'});throw e}
 }
 if(b.action==='service'){if(!services.includes(b.service)||typeof b.enabled!=='boolean')return json(res,400,{error:'Invalid service.'});
 await sql`WITH changed AS (INSERT INTO yarima_app.service_controls(service,enabled) VALUES(${b.service},${b.enabled}) ON CONFLICT(service) DO UPDATE SET enabled=EXCLUDED.enabled RETURNING service) INSERT INTO yarima_app.audit_logs(user_id,action,details) SELECT ${u.id}::uuid,'admin.service',${JSON.stringify({service:b.service,enabled:b.enabled,reason})}::jsonb FROM changed`;return json(res,200,{ok:true})}
 if(b.action==='price'){const id=b.planId,p=b.priceKobo,segment=String(b.segment||'subscriber');if(!tiers.includes(segment))return json(res,400,{error:'Invalid customer type'});if(!Number.isSafeInteger(id)||!Number.isSafeInteger(p)||p<1||p>10000000||typeof b.enabled!=='boolean')return json(res,400,{error:'Invalid price.'});
 const plan=(await displayCatalog()).find(x=>x.id===id);if(!plan||p<Math.round(plan.price*100))return json(res,409,{error:'Plan unavailable or price below cost.'});
 await sql`WITH changed AS (INSERT INTO yarima_app.mele_tier_price_controls(plan_id,segment,price_kobo,enabled) VALUES(${id},${segment},${p},${b.enabled}) ON CONFLICT(plan_id,segment) DO UPDATE SET price_kobo=EXCLUDED.price_kobo,enabled=EXCLUDED.enabled RETURNING plan_id) INSERT INTO yarima_app.audit_logs(user_id,action,details) SELECT ${u.id}::uuid,'admin.price',${JSON.stringify({planId:id,segment,priceKobo:p,enabled:b.enabled,reason})}::jsonb FROM changed`;return json(res,200,{ok:true})}
 return json(res,400,{error:'Unknown action.'});
}

export {adminUser,adminRequest,serviceEnabled,priceControls,effectiveMelePrice,publicMelePlans};
