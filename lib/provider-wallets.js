import {meleLive} from './mele.js';

function nairaKobo(value){
 if(typeof value!=='number'&&!(typeof value==='string'&&/^\d+(?:\.\d{1,2})?$/.test(value)))return null;
 const n=Number(value),k=Math.round(n*100);return Number.isFinite(n)&&n>=0&&Number.isSafeInteger(k)?k:null;
}
let cachedMele;
async function meleWallet(){
 if(!process.env.MELE_LIVE_SECRET_KEY)return {available:false,environment:'unconfigured',message:'MELE live key not available in this deployment environment'};
 if(cachedMele&&Date.now()-Date.parse(cachedMele.checkedAt)<60000)return cachedMele;
 try{
 const r=await meleLive('/user');
 if(!r.ok)return {available:false,environment:'live',message:'MELE HTTP '+r.status};
 const d=await r.json();
 if(![true,'success'].includes(d.status)||d.data?.currency!=='NGN')throw Error('Unverified MELE wallet response');
 const balance=nairaKobo(d.data?.balance),other=nairaKobo(d.user?.wallet_balance);
 if(balance===null||(other!==null&&other!==balance))throw Error('Invalid MELE balance');
 return cachedMele={available:true,environment:'live',balance_kobo:balance,checkedAt:new Date().toISOString()};
 }catch{return {available:false,environment:'live',message:'MELE wallet response unavailable or unverified'};}
}

export {meleWallet,nairaKobo};
