// Use provider-confirmed NGN amounts only, never advertised discounts.
export function vtuConfirmedCost(tx){
 if(tx?.status?.value!=='completed'||tx?.amount?.currency!=='NGN'||tx?.fee?.currency!=='NGN'||tx?.net_amount?.currency!=='NGN')return null;
 const a=tx.amount.raw,fee=tx.fee.raw,n=tx.net_amount.raw;
 if(typeof a!=='number'||typeof fee!=='number'||typeof n!=='number'||!Number.isFinite(a)||a<=0||fee!==0||a!==n)return null;
 const k=Math.round(a*100);return Number.isSafeInteger(k)&&k>0?k:null;
}
