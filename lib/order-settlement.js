import {sql} from './db.js';

// Claim the transition and post both sides of the wallet ledger atomically.
export async function settleOrder(reference,provider,status,providerReference=null){
 if(!['successful','failed','refunded'].includes(status))throw Error('Invalid settlement status');
 await sql`WITH claimed AS (
   UPDATE yarima_app.orders SET status=${status},updated_at=now(),
     provider_reference=COALESCE(NULLIF(provider_reference,''),${providerReference})
   WHERE reference=${reference} AND provider=${provider}
     AND (status IN ('pending','processing') OR (status='successful' AND ${status}='refunded'))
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
