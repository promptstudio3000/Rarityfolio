// Barcodes on items of own collections (field type "barcode", server/collections.mjs): EAN-13,
// EAN-8, UPC-A, GTIN-14 and ISBN. Shared by the browser (form, scanner) and the server (validation),
// so it has no imports.
//
// A stored code is digits only. ISBN-10 is turned into its ISBN-13 (978…), so a book is found by
// one key whether the barcode or the copyright page was read; UPC-A stays 12 digits.

/** GS1 check digit (EAN-8, UPC-A, EAN-13, GTIN-14): weights 3,1,3,1… from the right. */
function gs1Valid(d) {
  let sum = 0;
  for (let i = d.length - 2, w = 3; i >= 0; i--, w = 4 - w) sum += Number(d[i]) * w;
  return (10 - (sum % 10)) % 10 === Number(d[d.length - 1]);
}
function isbn10Valid(d) {
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (d[i] === 'X' ? 10 : Number(d[i])) * (10 - i);
  return sum % 11 === 0;
}
function isbn10to13(d) {
  const body = '978' + d.slice(0, 9);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(body[i]) * (i % 2 ? 3 : 1);
  return body + ((10 - (sum % 10)) % 10);
}

/**
 * Normalizes what was typed or read: spaces and dashes go, an "ISBN" prefix goes.
 * Returns { code, kind } with kind isbn / ean13 / ean8 / upca / gtin14, or null when the code is
 * not one of them or its check digit is wrong.
 */
export function normalizeBarcode(raw) {
  if (raw == null) return null;
  const s = String(raw).toUpperCase().replace(/^\s*ISBN(?:-1[03])?:?/, '').replace(/[\s-]/g, '');
  if (/^\d{9}[\dX]$/.test(s)) return isbn10Valid(s) ? { code: isbn10to13(s), kind: 'isbn' } : null;
  if (!/^\d+$/.test(s)) return null;
  const kind = { 8: 'ean8', 12: 'upca', 13: 'ean13', 14: 'gtin14' }[s.length];
  if (!kind || !gs1Valid(s)) return null;
  if (kind === 'ean13' && /^97[89]/.test(s)) return { code: s, kind: 'isbn' };
  return { code: s, kind };
}

/** Groups for reading: 9780140328721 → "978 0140 32872 1", UPC-A 1 + 5 + 5 + 1, EAN-8 4 + 4. */
export function formatBarcode(code) {
  const s = String(code ?? '');
  if (s.length === 13) return s.slice(0, 3) + ' ' + s.slice(3, 7) + ' ' + s.slice(7, 12) + ' ' + s.slice(12);
  if (s.length === 12) return s[0] + ' ' + s.slice(1, 6) + ' ' + s.slice(6, 11) + ' ' + s.slice(11);
  if (s.length === 8) return s.slice(0, 4) + ' ' + s.slice(4);
  return s;
}
