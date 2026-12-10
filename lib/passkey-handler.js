import {cookies,currentUser,json} from './db.js';
import {passkeyAction,validOrigin} from './passkeys.js';
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
 if(!validOrigin(req))return json(res,403,{error:'Invalid origin'});
 if(!cookies(req).yr_session)return json(res,401,{error:'Sign in first'});
 try{const user=await currentUser(req);if(!user)return json(res,401,{error:'Sign in first'});
 const result=await passkeyAction(req,user,req.body||{});return json(res,200,result);
 }catch(e){console.error('Passkey operation failed',e.name);return json(res,400,{error:'Verification failed. Use your PIN or try again.'});}
}
