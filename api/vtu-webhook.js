import {vtuConfirmedCost} from '../lib/provider-cost.js';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {settleOrder} from '../lib/order-settlement.js';
import {ensureSchema,json} from '../lib/db.js';
export const config={api:{bodyParser:false}};
async function readRaw(req){const chunks=[];let n=0;for await(const c of req){n+=c.length;if(n>128*1024)throw Error('payload_too_large');chunks.push(c)}return Buffer.concat(chunks)}
export default async function handler(req,res){
 if(req.method!=='POST'){res.setHeader('Allow','POST');return json(res,405,{error:'Method not allowed'})}
 const mele=req.query?.provider==='mele'||!!req.headers['x-mele-signature'];
 const secret=mele?process.env.MELE_WEBHOOK_SECRET:process.env.VTU_WEBHOOK_SECRET;
 if(!secret)return json(res,503,{error:'Webhook not configured'});
 let raw;try{raw=await readRaw(req)}catch{return json(res,413,{error:'Invalid payload'})}
 const digest=createHmac(mele?'sha512':'sha256',secret).update(raw).digest('hex');
 const header=String(req.headers[mele?'x-mele-signature':'x-vtu-signature-256']||'');
 const supplied=header.startsWith('sha256=')?header.slice(7):header;
 if(supplied.length!==digest.length||!/^[a-f0-9]+$/i.test(supplied)||!timingSafeEqual(Buffer.from(supplied,'hex'),Buffer.from(digest,'hex')))return json(res,401,{error:'Invalid signature'});
 // Timestamp header is optional; when provided reject stale deliveries.
 const timestampHeader=req.headers['x-vtu-timestamp'];
 if(timestampHeader!==undefined){const ts=Number(timestampHeader);if(!Number.isFinite(ts)||Math.abs(Date.now()/1000-ts)>300)return json(res,401,{error:'Expired delivery'});}
 let payload;try{payload=JSON.parse(raw.toString('utf8'))}catch{return json(res,400,{error:'Invalid JSON'})}
 const event=String(payload.event||'');const d=payload.data||{};
 if(mele){
  if(event!=='transaction.updated'||!['delivered','failed','refunded'].includes(d.status)||typeof d.reference!=='string'||d.reference.length!==36)return json(res,200,{ignored:true});
  try{await ensureSchema();await settleOrder(d.reference,'MELE',d.status==='delivered'?'successful':d.status,d.reference);return json(res,200,{ok:true});}
  catch{return json(res,503,{error:'Settlement temporarily unavailable'});}
 }
 if(event==='ping')return json(res,200,{ok:true});
 if(!['transaction.completed','transaction.failed','transaction.refunded','transaction.cancelled'].includes(event))return json(res,200,{ok:true,ignored:true});
 const key=String(d.idempotency_key||'');
 if(!/^[a-f0-9-]{36}$/i.test(key))return json(res,200,{ok:true,ignored:true});
 try{
  await ensureSchema();
  // Correlate by our immutable order reference. Never create a credit or debit from a webhook.
  const status=event==='transaction.completed'?'successful':event==='transaction.refunded'?'refunded':event==='transaction.cancelled'?'failed':'failed';
  await settleOrder(key,'VTU.ng',status,String(d.reference||'').slice(0,150),vtuConfirmedCost(d));
  return json(res,200,{ok:true});
 }catch(e){console.error('VTU webhook error',e?.name||'Error');return json(res,503,{error:'Unable to process event'})}
}
