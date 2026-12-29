const API_BASE = 'https://www.gongozconcept.com/api';

function getToken() {
  const token = process.env.GONGOZCONCEPT_API_TOKEN;
  if (!token) throw new Error('GONGOZCONCEPT_API_TOKEN is not configured');
  return token;
}

async function request(path, { method = 'GET', query, body } = {}) {
  const url = new URL(path, API_BASE + '/');
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      url.searchParams.set(key, String(value));
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: 'Token ' + getToken(),
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
      cache: 'no-store',
    });

    const raw = await response.text();
    let data = null;
    if (raw) {
      try { data = JSON.parse(raw); }
      catch { data = { raw: raw.slice(0, 2000) }; }
    }
    if (!response.ok) {
      const error = new Error('GONGOZCONCEPT request failed');
      error.status = response.status;
      error.providerResponse = data;
      throw error;
    }
    return { httpStatus: response.status, data };
  } catch (error) {
    if (error.name === 'AbortError') {
      const timeoutError = new Error('GONGOZCONCEPT request timed out');
      timeoutError.code = 'PROVIDER_TIMEOUT';
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export function validateIuc({ smartCardNumber, cableNameId }) {
  if (!/^\d{8,20}$/.test(String(smartCardNumber || ''))) {
    throw new Error('Invalid smart card number');
  }
  if (!String(cableNameId || '').trim()) throw new Error('Cable provider is required');
  return request('validateiuc', {
    query: { smart_card_number: smartCardNumber, cablename: cableNameId },
  });
}

export function validateMeter({ meterNumber, discoId, meterType }) {
  if (!/^\d{8,20}$/.test(String(meterNumber || ''))) {
    throw new Error('Invalid meter number');
  }
  if (!String(discoId || '').trim()) throw new Error('Electricity distribution company is required');
  if (!String(meterType || '').trim()) throw new Error('Meter type is required');
  return request('validatemeter', {
    query: { meternumber: meterNumber, disconame: discoId, mtype: meterType },
  });
}

export function printRechargePins({ networkId, amountId, quantity, nameOnCard }) {
  const count = Number(quantity);
  if (!String(networkId || '').trim()) throw new Error('Network is required');
  if (!String(amountId || '').trim()) throw new Error('Recharge amount is required');
  if (![1, 2, 5].includes(count)) {
    throw new Error('Recharge PIN quantity must be 1, 2, or 5');
  }
  if (!String(nameOnCard || '').trim()) throw new Error('Name on card is required');
  return request('rechargepin/', {
    method: 'POST',
    body: {
      network: String(networkId),
      network_amount: String(amountId),
      quantity: String(count),
      name_on_card: String(nameOnCard).trim().slice(0, 80),
    },
  });
}

export function getAllDataTransactions() {
  return request('data/');
}

export function queryCableSubscription(transactionId) {
  const id = String(transactionId || '').trim();
  if (!/^\d+$/.test(id)) throw new Error('Invalid GONGOZCONCEPT cable transaction ID');
  return request('cablesub/' + encodeURIComponent(id));
}

export function buyCable({ cableNameId, cablePlanId, smartCardNumber }) {
  if (!String(cableNameId || '').trim()) throw new Error('Cable provider is required');
  if (!String(cablePlanId || '').trim()) throw new Error('Cable package is required');
  if (!/^\d{8,20}$/.test(String(smartCardNumber || ''))) {
    throw new Error('Invalid smart card number');
  }
  return request('cablesub/', {
    method: 'POST',
    body: {
      cablename: cableNameId,
      cableplan: cablePlanId,
      smart_card_number: smartCardNumber,
    },
  });
}

export function queryBillPayment(transactionId) {
  const id = String(transactionId || '').trim();
  if (!/^\d+$/.test(id)) throw new Error('Invalid GONGOZCONCEPT bill transaction ID');
  return request('billpayment/' + encodeURIComponent(id));
}

export function buyElectricity({ discoName, amount, meterNumber, meterType }) {
  if (!String(discoName || '').trim()) throw new Error('Electricity disco is required');
  if (!/^\d{8,20}$/.test(String(meterNumber || ''))) {
    throw new Error('Invalid meter number');
  }
  const value = Number(amount);
  if (!Number.isSafeInteger(value) || value < 1 || value > 1000000) {
    throw new Error('Invalid electricity amount');
  }
  const type = Number(meterType);
  if (![1, 2].includes(type)) throw new Error('Meter type must be 1 (prepaid) or 2 (postpaid)');
  return request('billpayment/', {
    method: 'POST',
    body: {
      disco_name: discoName,
      amount: value,
      meter_number: meterNumber,
      MeterType: type,
    },
  });
}

export function buyAirtime({ networkId, amount, mobileNumber, portedNumber = true, airtimeType = 'VTU' }) {
  if (!String(networkId || '').trim()) throw new Error('Network is required');
  if (!/^0[789][01]\d{8}$/.test(String(mobileNumber || ''))) {
    throw new Error('Invalid mobile number');
  }
  const value = Number(amount);
  if (!Number.isSafeInteger(value) || value < 50 || value > 50000) {
    throw new Error('Invalid airtime amount');
  }
  if (!['VTU'].includes(String(airtimeType))) throw new Error('Unsupported airtime type');
  return request('topup/', {
    method: 'POST',
    body: {
      network: networkId,
      amount: value,
      mobile_number: mobileNumber,
      Ported_number: Boolean(portedNumber),
      airtime_type: airtimeType,
    },
  });
}

// Provider documentation lists the same /api/data/{id} route for airtime queries.
// Keep this explicit alias until GONGOZCONCEPT confirms whether airtime shares the data transaction resource.
export function queryAirtimeTransaction(transactionId) {
  const id = String(transactionId || '').trim();
  if (!/^\d+$/.test(id)) throw new Error('Invalid GONGOZCONCEPT airtime transaction ID');
  return request('data/' + encodeURIComponent(id));
}

export function queryDataTransaction(transactionId) {
  const id = String(transactionId || '').trim();
  if (!/^\d+$/.test(id)) throw new Error('Invalid GONGOZCONCEPT data transaction ID');
  return request('data/' + encodeURIComponent(id));
}

export function buyData({ networkId, mobileNumber, planId, portedNumber = true }) {
  if (!String(networkId || '').trim()) throw new Error('Network is required');
  if (!/^0[789][01]\d{8}$/.test(String(mobileNumber || ''))) {
    throw new Error('Invalid mobile number');
  }
  if (!String(planId || '').trim()) throw new Error('Data plan is required');
  return request('data/', {
    method: 'POST',
    body: {
      network: networkId,
      mobile_number: mobileNumber,
      plan: planId,
      Ported_number: Boolean(portedNumber),
    },
  });
}
