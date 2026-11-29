// Environment settings of Rarityfolio. Every variable is RARITYFOLIO_<NAME>; the former
// POKELANDIA_<NAME> still works as an alias so existing servers and scripts keep running.
// RARITYFOLIO_* wins when both are set. An empty value counts as set (e.g. RARITYFOLIO_DB='').
export const env = (name) => process.env['RARITYFOLIO_' + name] ?? process.env['POKELANDIA_' + name];
