import React from 'react';
import {Eye,EyeOff,Plus,Copy} from 'lucide-react';
export default function WalletCard({balance,visible,onToggle,onFund,bankAccount,onCopy}){
 const ready=bankAccount?.state==='ready'&&/^\\d{10}$/.test(String(bankAccount?.accountNumber||''));
 return <section className={'yr-wallet-card'+(ready?' yr-wallet-card-with-bank':'')} aria-label="Wallet balance">
  <span className="yr-wallet-orbit yr-wallet-orbit-one" aria-hidden="true"/>
  <span className="yr-wallet-orbit yr-wallet-orbit-two" aria-hidden="true"/>
  <div className="yr-wallet-main">
   <div className="yr-wallet-balance">
    <div className="yr-wallet-label">Available balance <button type="button" onClick={onToggle} aria-label={visible?'Hide balance':'Show balance'}>{visible?<Eye size={17}/>:<EyeOff size={17}/>}</button></div>
    <strong>{visible?balance:'₦ ••••••'}</strong>
   </div>
   {ready&&<div className="yr-wallet-bank" aria-label="Personal Wema bank account">
    <span className="yr-wallet-bank-name">{bankAccount.bankName||'Wema Bank'}</span>
    <small>{bankAccount.accountName||'Account holder'}</small>
    <b>{bankAccount.accountNumber}</b>
    <button type="button" onClick={onCopy} aria-label="Copy Wema account number"><Copy size={14}/> Copy</button>
   </div>}
  </div>
  <button className="yr-fund" type="button" onClick={onFund}><Plus size={16}/> Fund Wallet</button>
 </section>;
}
