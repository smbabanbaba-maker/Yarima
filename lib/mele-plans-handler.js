import {publicMelePlans} from './admin-control.js';
import {currentUser,ensureSchema,json} from './db.js';
import {melePlans,meleSandbox,displayCatalog,retailKobo} from './mele.js';
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(!['GET','POST'].includes(req.method))return json(res,405,{error:'Method not allowed'});
 try{
 await ensureSchema();const user=await currentUser(req);if(!user)return json(res,401,{error:'Please sign in'});
 if(req.method==='POST'){
 const origin=req.headers.origin;
 if(origin!=='https://alyarimasub.com.ng'&&origin!=='https://www.alyarimasub.com.ng')return json(res,403,{error:'Invalid origin'});
 const b=typeof req.body==='string'?JSON.parse(req.body):req.body||{};
 const phone=String(b.phone||'');const id=Number(b.plan);const ref=String(b.reference||'');
 if(!/^0\d{10}$/.test(phone)||!Number.isSafeInteger(id)||!/^yrtest_[a-f0-9-]{36}$/.test(ref))return json(res,400,{error:'Invalid test request'});
 const plan=(await melePlans()).find(p=>p.id===id);
 if(!plan)return json(res,400,{error:'Plan unavailable'});
 const result=await meleSandbox('/data',{network:plan.network,phone,plan:id,'request-id':ref});
 return json(res,200,{mode:'sandbox',success:result.status===true,status:String(result.data?.status||'unknown'),reference:String(result.data?.reference||ref)});
 }
 const network=String(req.query?.network||'').toUpperCase();
 const normalize=n=>['9MOBILE','T2MOBILE','T2'].includes(n)?'T2':n;
 const plans=(await displayCatalog()).filter(p=>!network||normalize(p.network.toUpperCase())===normalize(network));
 return json(res,200,{mode:'live-catalog',purchasesEnabled:true,plans:await publicMelePlans(plans,user.id)});
 }catch(e){console.error('MELE catalog unavailable',e.name);return json(res,503,{error:'MELE live catalog unavailable'});}
}
