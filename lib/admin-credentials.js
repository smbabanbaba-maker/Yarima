import {pbkdf2Sync,scryptSync,timingSafeEqual} from 'node:crypto';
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
