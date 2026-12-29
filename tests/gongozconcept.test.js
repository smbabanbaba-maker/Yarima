import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buyData,
  queryDataTransaction,
  getAllDataTransactions,
  buyAirtime,
  queryAirtimeTransaction,
  buyElectricity,
  queryBillPayment,
  buyCable,
  queryCableSubscription,
  validateIuc,
  validateMeter,
} from '../lib/gongozconcept.js';

const originalFetch = globalThis.fetch;
const originalToken = process.env.GONGOZCONCEPT_API_TOKEN;
let calls;

function mockProvider(status = 200, data = { ok: true }) {
  calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: new URL(url), init });
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}

test.beforeEach(() => {
  process.env.GONGOZCONCEPT_API_TOKEN = 'test-token';
  mockProvider();
});
test.afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalToken === undefined) delete process.env.GONGOZCONCEPT_API_TOKEN;
  else process.env.GONGOZCONCEPT_API_TOKEN = originalToken;
});

test('Buy Data uses documented route and payload', async () => {
  await buyData({ networkId: 1, mobileNumber: '08012345678', planId: 91 });
  assert.equal(calls[0].url.pathname, '/api/data/');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    network: 1, mobile_number: '08012345678', plan: 91, Ported_number: true,
  });
  assert.equal(calls[0].init.headers.Authorization, 'Token test-token');
});

test('Data list and single transaction query use documented routes', async () => {
  await getAllDataTransactions();
  assert.equal(calls[0].url.pathname, '/api/data/');
  await queryDataTransaction(58);
  assert.equal(calls[1].url.pathname, '/api/data/58');
});

test('Airtime purchase uses documented payload', async () => {
  await buyAirtime({ networkId: 1, amount: 100, mobileNumber: '08012345678' });
  assert.equal(calls[0].url.pathname, '/api/topup/');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    network: 1, amount: 100, mobile_number: '08012345678',
    Ported_number: true, airtime_type: 'VTU',
  });
});

test('Airtime query follows the URL shown in provider documentation', async () => {
  await queryAirtimeTransaction(58);
  assert.equal(calls[0].url.pathname, '/api/data/58');
});

test('Electricity purchase and query use documented routes', async () => {
  await buyElectricity({ discoName: 4, amount: 5000, meterNumber: '12345678901', meterType: 1 });
  assert.equal(calls[0].url.pathname, '/api/billpayment/');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    disco_name: 4, amount: 5000, meter_number: '12345678901', MeterType: 1,
  });
  await queryBillPayment(58);
  assert.equal(calls[1].url.pathname, '/api/billpayment/58');
});

test('Cable purchase and query use documented routes', async () => {
  await buyCable({ cableNameId: 2, cablePlanId: 74, smartCardNumber: '1234567890' });
  assert.equal(calls[0].url.pathname, '/api/cablesub/');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    cablename: 2, cableplan: 74, smart_card_number: '1234567890',
  });
  await queryCableSubscription(58);
  assert.equal(calls[1].url.pathname, '/api/cablesub/58');
});

test('IUC and meter validation use documented query parameter names', async () => {
  await validateIuc({ smartCardNumber: '1234567890', cableNameId: 2 });
  assert.equal(calls[0].url.pathname, '/api/validateiuc');
  assert.equal(calls[0].url.searchParams.get('smart_card_number'), '1234567890');
  assert.equal(calls[0].url.searchParams.get('cablename'), '2');
  await validateMeter({ meterNumber: '12345678901', discoId: 4, meterType: 1 });
  assert.equal(calls[1].url.pathname, '/api/validatemeter');
  assert.equal(calls[1].url.searchParams.get('meternumber'), '12345678901');
  assert.equal(calls[1].url.searchParams.get('disconame'), '4');
  assert.equal(calls[1].url.searchParams.get('mtype'), '1');
});

test('Invalid recipient and transaction inputs are rejected before provider calls', async () => {
  await assert.rejects(() => buyData({ networkId: 1, mobileNumber: '123', planId: 91 }));
  await assert.rejects(() => buyAirtime({ networkId: 1, amount: 100, mobileNumber: '123' }));
  await assert.rejects(() => queryDataTransaction('../58'));
  await assert.rejects(() => queryBillPayment('../58'));
  assert.equal(calls.length, 0);
});
