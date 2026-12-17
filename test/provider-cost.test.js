import test from 'node:test';
import assert from 'node:assert/strict';
import {vtuConfirmedCost} from '../lib/provider-cost.js';
const completed={status:{value:'completed'},amount:{raw:4900,currency:'NGN'},fee:{raw:0,currency:'NGN'},net_amount:{raw:4900,currency:'NGN'}};
test('provider NGN converts to kobo once',()=>assert.equal(vtuConfirmedCost(completed),490000));
test('pending or failed orders do not yield a confirmed cost',()=>{for(const value of ['processing','failed','refunded'])assert.equal(vtuConfirmedCost({...completed,status:{value}}),null)});
test('nonzero or unknown fees are not guessed',()=>{assert.equal(vtuConfirmedCost({...completed,fee:{raw:100,currency:'NGN'}}),null);assert.equal(vtuConfirmedCost({...completed,fee:undefined}),null)});
test('currency mismatch and net mismatch are rejected',()=>{assert.equal(vtuConfirmedCost({...completed,net_amount:{raw:4900,currency:'USD'}}),null);assert.equal(vtuConfirmedCost({...completed,net_amount:{raw:5000,currency:'NGN'}}),null)});
test('invalid monetary fields do not enter ledger',()=>{for(const raw of [NaN,-1,0,'4900',Infinity])assert.equal(vtuConfirmedCost({...completed,amount:{raw,currency:'NGN'}}),null)});
