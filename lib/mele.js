const base='https://api.meledata.ng/api/v1/developer';
export async function meleSandbox(path,body){
 const key=process.env.MELE_TEST_SECRET_KEY||'';
 if(!key.startsWith('mele_test_')||key.startsWith('mele_test_pub_'))throw new Error('Sandbox secret unavailable');
 const response=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Token '+key,Accept:'application/json','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw new Error('MELE HTTP '+response.status);
 return response.json();
}
export async function melePlans(mode='sandbox'){
 let result;
 if(mode==='live'){
 const key=process.env.MELE_LIVE_SECRET_KEY||'';
 if(!key||key.startsWith('mele_test_')||key.includes('_pub_'))throw new Error('Live secret unavailable');
 const response=await fetch(base+'/data/plans',{headers:{Authorization:'Token '+key,Accept:'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw new Error('MELE live catalog HTTP '+response.status);
 result=await response.json();
 }else result=await meleSandbox('/data/plans');
 if(result.status!==true||!Array.isArray(result.data?.plans))throw new Error('Invalid catalog');
 return result.data.plans.filter(p=>Number.isSafeInteger(Number(p.plan_id))&&Number(p.price)>0&&Number.isFinite(Number(p.price))).map(p=>({id:Number(p.plan_id),network:String(p.network),name:String(p.plan_name),size:String(p.data_size),validity:String(p.validity),price:Number(p.price)}));
}

export function retailKobo(cost){
 const kobo=Math.round(Number(cost)*100);
 if(!Number.isSafeInteger(kobo)||kobo<=0)throw Error('Invalid wholesale price');
 return Math.round(kobo*105/100);
}
export async function meleLive(path,body){
 const key=process.env.MELE_LIVE_SECRET_KEY;
 if(!key||key.includes('_test_')||key.includes('_pub_'))throw Error('Live key unavailable');
 return fetch(base+path,{method:body?'POST':'GET',redirect:'error',cache:'no-store',
  headers:{Authorization:'Token '+key,Accept:'application/json','Content-Type':'application/json'},
  ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10000)});
}
export function meleStatus(result,ref){
 const data=result?.data;
 if(data?.reference!==ref||data.livemode===false||data.mode==='sandbox')return 'pending';
 const status=String(data.status||'').toLowerCase();
 if(['success','successful','delivered'].includes(status))return 'successful';
 if(['failed','refunded'].includes(status))return status;
 return 'pending';
}
let cachedCatalog,expires=0;
export async function displayCatalog(){
 if(cachedCatalog&&Date.now()<expires)return cachedCatalog;
 cachedCatalog=await melePlans('live');
 expires=Date.now()+60000;
 return cachedCatalog;
}
