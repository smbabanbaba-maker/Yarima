import React from 'react';
import {Eye,EyeOff,Plus} from 'lucide-react';
export default function WalletCard({balance,visible,onToggle,onFund}){
 return <section className="yr-wallet-card" aria-label="Wallet balance">
  <div><div className="yr-wallet-label">Wallet balance <button type="button" onClick={onToggle} aria-label={visible?'Hide balance':'Show balance'}>{visible?<Eye size={17}/>:<EyeOff size={17}/>}</button></div>
  <strong>{visible?balance:'₦ ••••••'}</strong></div>
  <button className="yr-fund" type="button" onClick={onFund}><Plus size={16}/> Fund Wallet</button>
 </section>;
}
