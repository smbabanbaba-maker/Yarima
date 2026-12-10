import {sql,json} from './db.js';

const dayMs=86400000;
const isoDay=time=>new Date(time).toISOString().slice(0,10);
const validDay=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&isoDay(Date.parse(value))===value;

export async function report(req,res,userId,admin=false){
 const today=isoDay(Date.now()+3600000);
 const days=Number(req.query.days??7);
 let start,end;
 if(req.query.start!==undefined||req.query.end!==undefined){
  start=req.query.start;end=req.query.end;
  if(!validDay(start)||!validDay(end)||start>end||end>today||Date.parse(end)-Date.parse(start)>365*dayMs)return json(res,400,{error:'Select a valid date range of up to 366 days.'});
 }else{
  if(![1,7,30].includes(days))return json(res,400,{error:'Invalid period.'});
  start=isoDay(Date.parse(today)-(days-1)*dayMs);end=today;
 }
 const from=start+'T00:00:00+01:00',until=isoDay(Date.parse(end)+dayMs)+'T00:00:00+01:00';
 const scope=admin?null:userId;
 const [result]=await sql`
 WITH orders AS MATERIALIZED (
  SELECT * FROM yarima_app.orders WHERE created_at>=${from}::timestamptz AND created_at<${until}::timestamptz
   AND (${scope}::uuid IS NULL OR user_id=${scope}::uuid)
 ), sales AS (SELECT * FROM orders WHERE status='successful'),
 refunds AS MATERIALIZED (
  SELECT amount_kobo,created_at,reference,description FROM yarima_app.transactions
  WHERE type='reversal' AND status='successful' AND created_at>=${from}::timestamptz AND created_at<${until}::timestamptz
   AND (${scope}::uuid IS NULL OR user_id=${scope}::uuid)
 ), daily AS (
  SELECT (created_at AT TIME ZONE 'Africa/Lagos')::date AS day,SUM(amount_kobo) AS total FROM sales GROUP BY 1
 ), services AS (
  SELECT service_type AS label,SUM(amount_kobo) AS total FROM sales GROUP BY 1 ORDER BY total DESC
 ), providers AS (
  SELECT COALESCE(provider,'Unknown') AS label,COUNT(*) AS attempts,COUNT(*) FILTER(WHERE status='successful') AS completed,
   COALESCE(SUM(amount_kobo) FILTER(WHERE status='successful'),0) AS total FROM orders WHERE service_type='data' GROUP BY 1 ORDER BY total DESC
 ), recent AS (
  SELECT reference,product_name AS label,created_at,amount_kobo,status FROM orders
  UNION ALL SELECT reference,description,created_at,amount_kobo,'wallet refund' FROM refunds
  ORDER BY created_at DESC LIMIT 8
 )
 SELECT (SELECT COALESCE(SUM(amount_kobo),0) FROM sales) AS sales,(SELECT COUNT(*) FROM sales) AS purchases,
 (SELECT COALESCE(SUM(amount_kobo),0) FROM refunds) AS refunded,
 (SELECT json_agg(services) FROM services) AS services,(SELECT json_agg(recent) FROM recent) AS recent,
 CASE WHEN ${admin} THEN json_build_object(
 'buyers',(SELECT COUNT(DISTINCT user_id) FROM sales),
 'profit',(SELECT SUM(amount_kobo-(provider_response->>'costKobo')::bigint) FROM sales WHERE provider_response->>'costKobo' IS NOT NULL),
 'uncosted',(SELECT COUNT(*) FROM sales WHERE provider_response->>'costKobo' IS NULL),
 'pending',(SELECT COUNT(*) FROM orders WHERE status IN ('pending','processing')),
 'pendingAmount',(SELECT COALESCE(SUM(amount_kobo),0) FROM orders WHERE status IN ('pending','processing')),
 'pendingRows',(SELECT json_agg(p) FROM (SELECT reference,created_at,amount_kobo,provider FROM orders WHERE status IN ('pending','processing') ORDER BY created_at LIMIT 20) p),
 'providers',(SELECT json_agg(providers) FROM providers),'daily',(SELECT json_object_agg(day,total) FROM daily)
 ) END AS admin`;
 return json(res,200,{...result,start,end});
}
