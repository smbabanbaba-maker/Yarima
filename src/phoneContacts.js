// Contact selection is opt-in and only the selected number is returned to the recipient field.
export function normalizeNigerianPhone(value) {
  if (typeof value !== 'string' || !/^\+?[\d\s().-]+$/.test(value.trim())) return '';
  let number=value.replace(/\D/g,'');
  if (number.startsWith('00234')) number=number.slice(2);
  if (number.startsWith('234')) number='0'+number.slice(3).replace(/^0/,'');
  return /^0[789][01][0-9]{8}$/.test(number)?number:'';
}
export function selectedPhoneNumbers(contacts) {
  if (!Array.isArray(contacts)) return [];
  return [...new Set(contacts.flatMap(contact=>Array.isArray(contact?.tel)?contact.tel:[]).map(normalizeNigerianPhone).filter(Boolean))];
}
export async function pickContactNumbers(contactManager,secure=true) {
  if (!secure || typeof contactManager?.select!=='function') return {status:'unsupported',numbers:[]};
  try {
    const contacts=await contactManager.select(['tel'],{multiple:false});
    const numbers=selectedPhoneNumbers(contacts);
    return {status:numbers.length?'selected':contacts?.length?'invalid':'cancelled',numbers};
  } catch (error) {
    return {status:error?.name==='AbortError'?'cancelled':'unavailable',numbers:[]};
  }
}
