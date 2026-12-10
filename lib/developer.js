import {createHash} from 'node:crypto';
import {sql} from './db.js';
export const keyDigest=key=>createHash('sha256').update(key).digest('hex');
export async function developerUser(req){
 const match=/^Bearer (yr_sk_[a-f0-9]{64})$/.exec(req.headers.authorization||'');
 if(!match)return null;
 const [user]=await sql`SELECT u.id FROM yarima_app.developer_keys k JOIN yarima_app.users u ON u.id=k.user_id WHERE k.digest=${keyDigest(match[1])} AND u.status='active'`;
 return user;
}
