import meleHandler from '../lib/mele-plans-handler.js';
import {ensureSchema,json,currentUser} from '../lib/db.js';
import {serviceEnabled} from '../lib/admin-control.js';
import {vtuCustomerPlans} from '../lib/vtu-controls.js';
export default async function handler(req,res){
 if(req.query?.provider==='mele')return meleHandler(req,res);
 if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
 try{await ensureSchema();const u=await currentUser(req);if(!u)return json(res,401,{error:'Please sign in.'});
 const network=String(req.query?.network||'').toLowerCase();if(!['mtn','airtel','glo','t2mobile'].includes(network))return json(res,400,{error:'Invalid network'});
 if(!await serviceEnabled('data'))return json(res,503,{error:'Data service disabled.'});
 return json(res,200,{network,provider:'VTU.ng',mode:'read-only',plans:await vtuCustomerPlans(network,u.id)});
 }catch(e){console.error('VTU catalog',e?.name||'Error');return json(res,503,{error:'VTU data catalog unavailable.'})}
}