const kinds=new Set(['electricity','tv','exam_pin']);
export const isBill=kind=>kinds.has(kind);
export async function vtuRead(path,body){
 const key=process.env.VTU_NG_SECRET_KEY||'';
 if(!key.startsWith('vtu_sk_live_'))throw Error('VTU live access unavailable');
 const r=await fetch('https://api.vtu.ng/v1/'+path,{method:body?'POST':'GET',redirect:'error',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(9000)});
 if(!r.ok)throw Error('Provider could not verify this request');
 return r.json();
}
export async function billOptions(kind,provider,type){
 if(!isBill(kind)||!/^[-a-z0-9]{1,30}$/.test(provider))throw Error('Invalid provider');
 const params=new URLSearchParams({provider});
 if(kind==='exam_pin'){if(!['jamb','registration','result_checker'].includes(type))throw Error('Invalid education product');params.set('service_type',type);}
 const route=kind==='tv'?'cable-packages':'education-plans';
 return (await vtuRead('bills/'+route+'?'+params)).data;
}
export async function billQuote(b){
 const {kind,network,phone,variationCode}=b;
 if(!isBill(kind)||typeof network!=='string'||!/^[-a-z0-9]{1,30}$/.test(network)||typeof phone!=='string'||!/^\d{5,20}$/.test(phone))throw Error('Invalid bill details');
 const amount=Number(b.amount);
 if(!Number.isFinite(amount)||amount<=0||amount>100000||Math.abs(amount*100-Math.round(amount*100))>0.00001)throw Error('Invalid bill amount');
 let path,body,name,checked;
 if(kind==='electricity'){
  if(!['prepaid','postpaid'].includes(variationCode))throw Error('Select meter type');
  body={disco_slug:network,meter_number:phone,meter_type:variationCode};
  checked=(await vtuRead('bills/electricity/verify-meter',body)).verification;
  if(!checked?.customer_name||amount<Number(checked.minimum_purchase_amount||0))throw Error('Check meter and minimum amount');
  path='electricity';name=network.toUpperCase()+' electricity';
 }else{
  const [type,...parts]=String(variationCode||'').split(':');const code=parts.join(':');
  if(!code||code.length>80)throw Error('Choose a package');
  const plan=(await billOptions(kind,network,type)).find(p=>p.variation_code===code);
  if(!plan||Number(plan.amount)!==amount)throw Error('Package price changed. Select a current plan.');
  name=plan.name;
  if(kind==='tv'){
   checked=(await vtuRead('bills/cable-tv/verify-smartcard',{provider:network,smartcard_number:phone})).verification;
   if(!checked?.customer_name)throw Error('Smartcard verification unavailable');
   path='cable-tv';body={provider:network,smartcard_number:phone,variation_code:code,subscription_type:'change'};
  }else{
   path='education';body={provider:network,variation_code:code,service_type:type};
   if(network==='jamb'){body.profile_id=phone;const r=await vtuRead('bills/education/verify-jamb',{profile_id:phone,variation_code:code});checked=r.verification;if(!checked||!Object.keys(checked).length)throw Error('JAMB verification unavailable');}
  }
 }
 return {path,body:{...body,amount},name:String(name).slice(0,120),customer:checked?.customer_name||checked?.name||'',amount};
}
