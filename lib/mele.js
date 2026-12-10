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
