// Indonesian local numbers use +62. Explicit international prefixes are kept.
export function normalizePhoneNumber(value) {
  let number = value.trim().replace(/[\s().-]/g, '');
  if (number.startsWith('00')) number = `+${number.slice(2)}`;
  else if (number.startsWith('0')) number = `+62${number.slice(1)}`;
  else if (number.startsWith('62')) number = `+${number}`;
  return /^\+[1-9]\d{7,14}$/.test(number) ? number : null;
}

export function loginKey(value) {
  const identifier = value.trim();
  if (identifier.includes('@')) return `email:${identifier.toLowerCase()}`;
  const phone = normalizePhoneNumber(identifier);
  return phone ? `phone:${phone}` : `biduk:${identifier.toUpperCase()}`;
}
