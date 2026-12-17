import {pbkdf2Sync,scryptSync,timingSafeEqual,randomBytes,createHash,createCipheriv,createDecipheriv,createHmac} from 'node:crypto';
export const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
export function ownerSelector(env=process.env){
 const id=String(env.YARIMA_ADMIN_USER_ID||'').trim().toLowerCase(),email=String(env.YARIMA_ADMIN_EMAIL||'').trim().toLowerCase();
 if(id&&!uuid(id)||email&&(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)||!id&&!email)return null;
 return {id,email};
}
export function equal(a,b){const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y)}
export function validPasswordHash(hash){return /^[a-f0-9]{32}:[a-f0-9]{128}$/.test(hash)||/^pbkdf2-sha256:600000:[a-f0-9]{32}:[a-f0-9]{64}$/.test(hash)}
export function verifyAdminPassword(password,hash){
 if(typeof password!=='string'||password.length<12||password.length>128||!validPasswordHash(hash))return false;
 const parts=hash.split(':');
 if(parts.length===2)return equal(scryptSync(password,parts[0],64).toString('hex'),parts[1]);
 return equal(pbkdf2Sync(password,Buffer.from(parts[2],'hex'),600000,32,'sha256').toString('hex'),parts[3]);
}

export function makeAdminPasswordHash(password){
 if(typeof password!=='string'||password.length<16||password.length>128)throw Error('Use a password with 16 to 128 characters.');
 const salt=randomBytes(16).toString('hex');
 return salt+':'+scryptSync(password,salt,64).toString('hex');
}
export function credentialKey(env=process.env){
 const k=String(env.YARIMA_ADMIN_CREDENTIAL_KEY||'');return /^[a-f0-9]{64}$/i.test(k)?Buffer.from(k,'hex'):null;
}
export function activationValid(code,env=process.env,now=Date.now()){
 const hash=String(env.YARIMA_ADMIN_SETUP_CODE_HASH||''),expires=Date.parse(env.YARIMA_ADMIN_SETUP_EXPIRES_AT||'');
 return env.VERCEL_ENV==='preview'&&!!credentialKey(env)&&!!ownerSelector(env)?.email&&typeof code==='string'&&/^[a-f0-9]{64}$/.test(code)&&/^[a-f0-9]{64}$/.test(hash)&&Number.isFinite(expires)&&now<expires&&equal(createHash('sha256').update(code).digest('hex'),hash);
}
export function encryptAdminSecret(secret,userId,key){
 if(!key||!uuid(userId)||!/^[a-f0-9]{40}$/.test(secret))throw Error('Invalid authenticator setup.');
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
 cipher.setAAD(Buffer.from('yarima-admin:'+userId.toLowerCase()));
 const data=Buffer.concat([cipher.update(Buffer.from(secret,'hex')),cipher.final()]);
 return 'v1.'+iv.toString('hex')+'.'+cipher.getAuthTag().toString('hex')+'.'+data.toString('hex');
}
export function decryptAdminSecret(value,userId,key){
 if(!key||!uuid(userId)||!/^v1\.[a-f0-9]{24}\.[a-f0-9]{32}\.[a-f0-9]{40}$/.test(value||''))return null;
 try{const [,iv,tag,data]=value.split('.'),dec=createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'hex'));
 dec.setAAD(Buffer.from('yarima-admin:'+userId.toLowerCase()));dec.setAuthTag(Buffer.from(tag,'hex'));return Buffer.concat([dec.update(Buffer.from(data,'hex')),dec.final()]).toString('hex');}catch{return null;}
}
export function totpCounter(secret,otp,now=Date.now()){
 if(!/^[a-f0-9]{40,128}$/i.test(secret||'')||secret.length%2||!/^\d{6}$/.test(otp||''))return -1;
 const current=Math.floor(now/30000);let matched=-1;
 for(const c of [current-1,current,current+1]){
  if(c<0)continue;const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(c));const h=createHmac('sha1',Buffer.from(secret,'hex')).update(b).digest();const value=String((h.readUInt32BE(h[19]&15)&0x7fffffff)%1000000).padStart(6,'0');if(equal(value,otp))matched=c;
 }return matched;
}

export const passwordOnlyEnabled=(env=process.env)=>env.YARIMA_ADMIN_PASSWORD_ONLY==='true';
export const passwordOnlyMarker='password-only-v1';
export function enrollmentMode(env=process.env){return passwordOnlyEnabled(env)?'password':'totp'}

// Operator-issued, expiring recovery is available exclusively on the protected preview branch.
export function adminPasswordRecovery(env=process.env,now=Date.now()){
 if(env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!=='feature/admin-control-center'||!passwordOnlyEnabled(env)||!credentialKey(env)||!ownerSelector(env)?.email||env.YARIMA_ADMIN_PASSWORD_HASH||env.YARIMA_ADMIN_TOTP_HEX)return null;
 try{const r=JSON.parse(env.YARIMA_ADMIN_RECOVERY||'null');if(!r||typeof r.id!=='string'||! /^[a-f0-9]{64}$/.test(r.id)||typeof r.hash!=='string'||!validPasswordHash(r.hash))return null;const expires=Date.parse(r.expires);if(!Number.isFinite(expires)||expires<=now)return null;return {id:r.id,hash:r.hash,expires:new Date(expires).toISOString()};}catch{return null;}
}
export function validNewAdminPassword(current,next,confirmation){return typeof current==='string'&&typeof next==='string'&&next.length>=16&&next.length<=128&&next!==current&&next===confirmation;}
