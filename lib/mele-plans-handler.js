import {currentUser,ensureSchema,json} from './db.js';
import {melePlans} from './mele.js';
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
 try{
 await ensureSchema();if(!await currentUser(req))return json(res,401,{error:'Please sign in'});
 const network=String(req.query?.network||'').toUpperCase();
 const plans=(await melePlans()).filter(p=>!network||p.network.toUpperCase()===network);
 return json(res,200,{mode:'sandbox',purchasesEnabled:false,plans:plans.map(p=>({...p,price:Math.ceil(p.price*1.25)}))});
 }catch(e){console.error('MELE catalog unavailable',e.name);return json(res,503,{error:'Sandbox catalog unavailable'});}
}
