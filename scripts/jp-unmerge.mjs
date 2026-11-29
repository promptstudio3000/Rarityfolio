// Rollback helper for the Japanese cards in the main catalogue (server/jp-catalogue.mjs, schema 20).
// Before activating a release older than schema 20: writes the current Japanese holdings back to
// jp_holdings (what the separate Japanese tab of those releases reads) and removes the Japanese sets,
// cards and printings with everything that refers to them. Back the database up first.
//   RARITYFOLIO_DB=/path/rarityfolio.sqlite node scripts/jp-unmerge.mjs [--keep-catalogue]
// --keep-catalogue only writes the collection back (the Japanese catalogue stays in the tables).
const { unmergeJp } = await import('../server/jp-catalogue.mjs');
const report = unmergeJp({ keepCatalogue: process.argv.includes('--keep-catalogue') });
console.log(JSON.stringify(report));
