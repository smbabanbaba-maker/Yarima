import React,{useState} from 'react';
import {Contact, X} from 'lucide-react';
import {normalizeNigerianPhone,pickContactNumbers} from './phoneContacts.js';

export function pastePhone(event,onPick) {
  const value=normalizeNigerianPhone(event.clipboardData?.getData('text'));
  if(value){event.preventDefault();onPick(value);}
}
export default function PhoneContactPicker({onPick}) {
  const [message,setMessage]=useState('');
  const [numbers,setNumbers]=useState([]);
  const [busy,setBusy]=useState(false);
  const close=()=>{setNumbers([]);setMessage('');};
  const choose=number=>{onPick(number);close();};
  async function select() {
    if(busy)return;
    if(message||numbers.length){close();return;}
    setBusy(true);
    try {
      const result=await pickContactNumbers(navigator.contacts,window.isSecureContext);
      if(result.status==='selected'){
        if(result.numbers.length===1) choose(result.numbers[0]);
        else setNumbers(result.numbers);
      } else if(result.status==='unsupported') setMessage('Contacts are not available in this browser. Type or paste the phone number instead.');
      else if(result.status==='invalid') setMessage('No valid Nigerian mobile number was found in the selected contact.');
      else if(result.status==='unavailable') setMessage('Could not access contacts. Check permissions, or type or paste the number.');
    } finally {setBusy(false);}
  }
  return <div className="yr-contact-picker" onKeyDown={e=>{if(e.key==='Escape')close();}}>
    <button className="yr-contact-button" type="button" aria-label="Choose phone number from contacts" title="Choose from contacts" aria-expanded={!!(message||numbers.length)} disabled={busy} onClick={select}><Contact size={20} aria-hidden="true"/></button>
    {(message||numbers.length>0)&&<div className="yr-contact-popover" role="group" aria-label="Phone contacts">
      <div className="yr-contact-popover-heading"><strong>{numbers.length?'Choose a phone number':'Contacts'}</strong><button type="button" onClick={close} aria-label="Close contacts"><X size={17}/></button></div>
      {message&&<p role="status">{message}</p>}
      {numbers.map(number=><button className="yr-contact-option" type="button" key={number} onClick={()=>choose(number)}>{number}</button>)}
    </div>}
  </div>;
}
