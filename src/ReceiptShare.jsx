import React,{useState} from 'react';
import {Share2} from 'lucide-react';
export function receiptStatus(status){
 if(['success','successful'].includes(status))return 'Successful';
 if(['failed','cancelled','refunded','reversed'].includes(status))return status[0].toUpperCase()+status.slice(1);
 return 'Pending confirmation';
}
export default function ReceiptShare({receipt}){
 const [fallback,setFallback]=useState(false),[copied,setCopied]=useState(false);
 const text=['EL YARIMA SUB DATA',receipt.productName||receipt.detail||receipt.type,'Amount: '+receipt.amount,'Status: '+receiptStatus(receipt.status),receipt.recipient&&'Recipient: '+receipt.recipient,receipt.date,receipt.reference&&'Reference: '+receipt.reference].filter(Boolean).join('\n');
 async function share(){
  if(navigator.share){try{await navigator.share({title:'EL YARIMA receipt',text});return}catch(e){if(e.name==='AbortError')return}}
  setFallback(true);
 }
 return <div className="yr-share"><button type="button" className="yr-share-btn" onClick={share}><Share2 size={17}/> Share receipt</button>
 {fallback&&<div><a target="_blank" rel="noopener noreferrer" href={'https://wa.me/?text='+encodeURIComponent(text)}>Share to WhatsApp</a><button onClick={async()=>{try{await navigator.clipboard.writeText(text);setCopied(true)}catch{window.prompt('Copy your receipt',text)}}}>{copied?'Copied':'Copy receipt'}</button></div>}</div>
}
