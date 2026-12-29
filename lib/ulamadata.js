const BASE_URL = 'https://ulamadata.ng/api';

function authorization() {
  const value = process.env.ULAMADATA_AUTHORIZATION || '';
  if (!value || /your[_ -]?api|placeholder|change[_ -]?me/i.test(value)) {
    throw new Error('ULAMADATA_AUTHORIZATION is not configured');
  }
  return value;
}

export async function ulamaRequest(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) {
    throw new Error('Invalid Ulamadata API path');
  }
  const response = await fetch(BASE_URL + path, {
    method: 'GET',
    headers: {
      Authorization: authorization(),
      Accept: 'application/json',
    },
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(12000),
  });
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error('Ulamadata returned invalid JSON'); }
  if (!response.ok) throw new Error('Ulamadata HTTP ' + response.status);
  return data;
}

export async function ulamaAccount() {
  const data = await ulamaRequest('/user');
  if (!data || (data.status !== 'success' && data.status !== true)) {
    throw new Error('Ulamadata account response was not successful');
  }
  return data;
}

export async function ulamaNetworks(service = 'data') {
  if (!['data', 'airtime'].includes(service)) throw new Error('Unsupported network service');
  const data = await ulamaRequest('/get-networks?service=' + encodeURIComponent(service));
  if (!Array.isArray(data) || data.some(x => !x || !Number.isInteger(Number(x.id)) || !x.network)) {
    throw new Error('Invalid Ulamadata network catalog');
  }
  return data.map(x => ({ id: Number(x.id), network: String(x.network), prefix: String(x.prefix || '') }));
}

export async function ulamaDataPlans() {
  const data = await ulamaRequest('/data_plans');
  if (!Array.isArray(data)) throw new Error('Invalid Ulamadata data-plan catalog');
  return data.map(x => {
    const plan = {
      id: Number(x.plan_id),
      network: String(x.network || ''),
      type: String(x.type || ''),
      size: String(x.datasize || ''),
      validityDays: Number(x.day),
      priceNaira: Number(x.price),
    };
    if (!Number.isSafeInteger(plan.id) || plan.id <= 0 ||
        !plan.network || !plan.size ||
        !Number.isFinite(plan.validityDays) || plan.validityDays <= 0 ||
        !Number.isFinite(plan.priceNaira) || plan.priceNaira <= 0) {
      throw new Error('Invalid entry in Ulamadata data-plan catalog');
    }
    return plan;
  });
}
