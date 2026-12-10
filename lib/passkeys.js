import {generateRegistrationOptions,verifyRegistrationResponse,generateAuthenticationOptions,verifyAuthenticationResponse} from '@simplewebauthn/server';
import {randomBytes,createHash,scrypt as cb,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {sql,cookies} from './db.js';
const scrypt=promisify(cb);
const rpID='alyarimasub.com.ng';
const origins=['https://alyarimasub.com.ng','https://www.alyarimasub.com.ng'];
const digest=v=>createHash('sha256').update(v).digest('hex');
export const validOrigin=req=>origins.includes(req.headers.origin);
export const sessionHash=req=>digest(cookies(req).yr_session||'');
export async function passkeySchema(){
 await sql`CREATE TABLE IF NOT EXISTS yarima_app.passkeys(id TEXT PRIMARY KEY,user_id UUID NOT NULL REFERENCES yarima_app.users(id) ON DELETE CASCADE,public_key TEXT NOT NULL,counter BIGINT NOT NULL DEFAULT 0,created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
 await sql`CREATE TABLE IF NOT EXISTS yarima_app.passkey_challenges(id TEXT PRIMARY KEY,user_id UUID NOT NULL REFERENCES yarima_app.users(id) ON DELETE CASCADE,session_hash TEXT NOT NULL,purpose TEXT NOT NULL,challenge TEXT NOT NULL,binding TEXT NOT NULL,expires_at TIMESTAMPTZ NOT NULL)`;
 await sql`CREATE TABLE IF NOT EXISTS yarima_app.passkey_grants(token_hash TEXT PRIMARY KEY,user_id UUID NOT NULL REFERENCES yarima_app.users(id) ON DELETE CASCADE,session_hash TEXT NOT NULL,binding TEXT NOT NULL,expires_at TIMESTAMPTZ NOT NULL)`;
}
export function purchaseBinding(b){
 const kind=String(b.kind||''),network=String(b.network||'').toLowerCase(),phone=String(b.phone||'');
 const code=kind!=='airtime'?String(b.variationCode||''):'';
 const amount=Number(b.amount);
 if(['tv','electricity','exam_pin'].includes(kind)){
  if(!/^[-a-z0-9]{1,30}$/.test(network)||!/^\d{5,20}$/.test(phone)||!code||code.length>100||!Number.isFinite(amount)||amount<=0||amount>100000)throw Error('Invalid bill details');
  return JSON.stringify([kind,network,phone,code,Math.round(amount*100)]);
 }
 if(!['data','airtime'].includes(kind)||!['mtn','airtel','glo','t2mobile'].includes(network)||!/^0[789][01]\d{8}$/.test(phone)||!Number.isSafeInteger(Math.round(amount*100))||amount<=0||amount>100000|| (kind==='data'&&(!code||code.length>100)))throw Error('Invalid purchase details');
 return JSON.stringify([kind,network,phone,code,Math.round(amount*100)]);
}
async function challenge(req,user,purpose,options,binding=''){
 const id=randomBytes(32).toString('hex');
 await sql`DELETE FROM yarima_app.passkey_challenges WHERE user_id=${user.id} AND expires_at<=now()`;
 await sql`INSERT INTO yarima_app.passkey_challenges(id,user_id,session_hash,purpose,challenge,binding,expires_at) VALUES(${id},${user.id},${sessionHash(req)},${purpose},${options.challenge},${binding},now()+interval '3 minutes')`;
 return {id,options};
}
async function take(req,user,id,purpose){
 const r=await sql`DELETE FROM yarima_app.passkey_challenges WHERE id=${String(id||'')} AND user_id=${user.id} AND session_hash=${sessionHash(req)} AND purpose=${purpose} AND expires_at>now() RETURNING challenge,binding`;
 if(!r[0])throw Error('Verification expired. Try again.');return r[0];
}
async function verifyPassword(user,password){
 const rows=await sql`SELECT password_hash FROM yarima_app.users WHERE id=${user.id}`;
 const [salt,hash]=String(rows[0]?.password_hash||'').split(':');if(!salt||!hash||typeof password!=='string'||password.length>128)return false;
 const a=Buffer.from(await scrypt(password,salt,64)),b=Buffer.from(hash,'hex');return a.length===b.length&&timingSafeEqual(a,b);
}
export async function passkeyAction(req,user,b){
 await passkeySchema();
 const keys=await sql`SELECT id,public_key,counter FROM yarima_app.passkeys WHERE user_id=${user.id}`;
 if(b.action==='status')return {configured:keys.length>0};
 if(b.action==='disable'){
 if(!await verifyPassword(user,b.password))throw Error('Incorrect account password.');
 await sql`DELETE FROM yarima_app.passkeys WHERE user_id=${user.id}`;
 await sql`DELETE FROM yarima_app.passkey_grants WHERE user_id=${user.id}`;
 await sql`DELETE FROM yarima_app.passkey_challenges WHERE user_id=${user.id}`;return {configured:false};
 }
 if(b.action==='register-options'){
 if(!await verifyPassword(user,b.password))throw Error('Incorrect account password.');
 if(keys.length>=10)throw Error('Maximum devices reached.');
 const options=await generateRegistrationOptions({rpName:'ALYARIMA DATA SUB',rpID,userID:Buffer.from(user.id),userName:user.email,attestationType:'none',excludeCredentials:keys.map(k=>({id:k.id})),authenticatorSelection:{authenticatorAttachment:'platform',residentKey:'preferred',userVerification:'required'}});
 return challenge(req,user,'register',options);
 }
 if(b.action==='register-verify'){
 const c=await take(req,user,b.id,'register');
 const result=await verifyRegistrationResponse({response:b.response,expectedChallenge:c.challenge,expectedOrigin:origins,expectedRPID:rpID,requireUserVerification:true});
 if(!result.verified||!result.registrationInfo)throw Error('Registration not verified.');
 const k=result.registrationInfo.credential;
 await sql`INSERT INTO yarima_app.passkeys(id,user_id,public_key,counter) VALUES(${k.id},${user.id},${Buffer.from(k.publicKey).toString('base64url')},${k.counter})`;return {configured:true};
 }
 const purpose=b.purpose==='unlock'?'unlock':b.purpose==='purchase'?'purchase':'';
 if(!purpose)throw Error('Invalid verification purpose.');
 if(b.action==='authenticate-options'){
 if(!keys.length)throw Error('Enable passkeys in Settings first.');
 const binding=purpose==='purchase'?purchaseBinding(b.purchase||{}):'';
 const options=await generateAuthenticationOptions({rpID,allowCredentials:keys.map(k=>({id:k.id})),userVerification:'required'});
 return challenge(req,user,purpose,options,binding);
 }
 if(b.action==='authenticate-verify'){
 const c=await take(req,user,b.id,purpose);
 const k=keys.find(k=>k.id===b.response?.id);if(!k)throw Error('Unknown credential.');
 const result=await verifyAuthenticationResponse({response:b.response,expectedChallenge:c.challenge,expectedOrigin:origins,expectedRPID:rpID,credential:{id:k.id,publicKey:Buffer.from(k.public_key,'base64url'),counter:Number(k.counter)},requireUserVerification:true});
 if(!result.verified)throw Error('Verification failed.');
 const updated=await sql`UPDATE yarima_app.passkeys SET counter=${result.authenticationInfo.newCounter} WHERE id=${k.id} AND user_id=${user.id} AND counter=${k.counter} RETURNING id`;
 if(!updated.length)throw Error('Credential changed. Try again.');
 if(purpose==='unlock')return {ok:true};
 const token=randomBytes(32).toString('hex');
 await sql`INSERT INTO yarima_app.passkey_grants(token_hash,user_id,session_hash,binding,expires_at) VALUES(${digest(token)},${user.id},${sessionHash(req)},${c.binding},now()+interval '60 seconds')`;
 return {ok:true,token};
 }
 throw Error('Unknown action.');
}
export async function consumePurchaseGrant(req,user,token,b){
 if(!/^[a-f0-9]{64}$/.test(String(token)))return false;
 await passkeySchema();
 const binding=purchaseBinding(b);
 const rows=await sql`DELETE FROM yarima_app.passkey_grants WHERE token_hash=${digest(token)} AND user_id=${user.id} AND session_hash=${sessionHash(req)} AND binding=${binding} AND expires_at>now() RETURNING token_hash`;return rows.length===1;
}
