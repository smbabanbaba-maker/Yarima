import {sql} from './db.js';

// Claim the transition and post both sides of the wallet ledger atomically.
export async function settleOrder(reference,provider,status,providerReference=null,confirmedCostKobo=null){
 if(confirmedCostKobo!==null&&(!Number.isSafeInteger(confirmedCostKobo)||confirmedCostKobo<=0))throw Error('Invalid confirmed cost');
 if(!['successful','failed','refunded'].includes(status))throw Error('Invalid settlement status');
 await sql`WITH claimed AS (
   UPDATE yarima_app.orders SET status=${status},updated_at=now(),
     provider_reference=COALESCE(NULLIF(provider_reference,''),${providerReference}),
     provider_response=CASE WHEN ${status}='successful' AND ${confirmedCostKobo}::bigint IS NOT NULL THEN provider_response||jsonb_build_object('costKobo',${confirmedCostKobo}::bigint,'costSource','provider-confirmed') ELSE provider_response END
   WHERE reference=${reference} AND provider=${provider}
     AND (status IN ('pending','processing') OR (status='successful' AND ${status}='refunded') OR (status='successful' AND ${status}='successful' AND ${confirmedCostKobo}::bigint IS NOT NULL AND provider_response->>'costKobo' IS NULL))
   RETURNING user_id,transaction_id,amount_kobo,service_type,reference,provider
 ), ledger AS (
   UPDATE yarima_app.transactions t SET status=CASE WHEN ${status}='successful' THEN 'successful' ELSE 'reversed' END,updated_at=now()
   FROM claimed c WHERE t.id=c.transaction_id RETURNING t.id
 ), restored AS (
   UPDATE yarima_app.wallets w SET balance_kobo=w.balance_kobo+c.amount_kobo,updated_at=now()
   FROM claimed c WHERE w.user_id=c.user_id AND ${status}<>'successful'
   RETURNING w.user_id,w.id,w.balance_kobo,c.amount_kobo,c.service_type,c.reference,c.provider
 ) INSERT INTO yarima_app.transactions(user_id,wallet_id,reference,type,category,amount_kobo,balance_before_kobo,balance_after_kobo,status,description,provider)
 SELECT user_id,id,reference||'-refund','reversal',service_type,amount_kobo,balance_kobo-amount_kobo,balance_kobo,'successful','Purchase refund',provider FROM restored`;
}
