import {GONGOZCONCEPT_CATALOG} from '../lib/gongozconcept-catalog.js';
import {ensureSchema,json,currentUser} from '../lib/db.js';

// Serves the dashboard snapshot for UI/catalog integration only.
// It is deliberately separate from purchase enablement and is not a live-price guarantee.
export default async function handler(req,res){
 if(req.method!=='GET'){res.setHeader('Allow','GET');return json(res,405,{error:'Method not allowed'});}
 if(process.env.GONGOZCONCEPT_CATALOG_ENABLED!=='true')return json(res,503,{error:'GONGOZCONCEPT catalogue is not enabled.',plans:[]});
 try{
  await ensureSchema();
  if(!await currentUser(req))return json(res,401,{error:'Please sign in.'});
  const network=String(req.query?.network||'').trim().toLowerCase();
  if(!GONGOZCONCEPT_CATALOG.networks.some(n=>n.name.toLowerCase()===network))return json(res,400,{error:'Invalid network.'});
  const plans=GONGOZCONCEPT_CATALOG.dataPlans
   .filter(p=>p.network===network)
   .map(p=>({variation_code:String(p.id),name:p.networkName+' '+p.type+' '+p.size+' · '+p.validity,amount:p.amount,fixed_price:true,plan_type:p.type,size:p.size,validity:p.validity}));
  res.setHeader('Cache-Control','private, max-age=60');
  return json(res,200,{network,provider:'GONGOZCONCEPT',mode:'dashboard-catalog-snapshot',priceVerificationRequired:true,plans});
 }catch(e){
  console.error('GONGOZCONCEPT catalogue error',e?.message||e);
  return json(res,503,{error:'Unable to load GONGOZCONCEPT catalogue.'});
 }
}
