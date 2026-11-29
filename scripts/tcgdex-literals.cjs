// Read public card definitions as data without executing the source repository.
const { readFileSync, readdirSync } = require('node:fs');
const acorn = require('internal/deps/acorn/acorn/dist/acorn');
// Physical English series of the catalogue v1. Kept for reproducing the original 69-set build.
const v1Series = ['Sword & Shield', 'Scarlet & Violet', 'Mega Evolution'];
// TCG Pocket is a digital game; its cards have no physical printing to collect.
const excludedSeries = ['Pokémon TCG Pocket'];
// Every series folder of a cards-database `data` directory, in a stable order.
function seriesIn(dir) {
  return readdirSync(dir)
    .filter((n) => n.endsWith('.ts'))
    .map((n) => n.slice(0, -3))
    .filter((n) => !excludedSeries.includes(n))
    .sort();
}
function literal(n) {
  switch (n.type) {
    case 'Literal':
      return n.value;
    case 'Identifier':
      return null;
    case 'ArrayExpression':
      return n.elements.map(literal);
    case 'ObjectExpression':
      return Object.fromEntries(
        n.properties
          .filter((p) => p.type === 'Property')
          .map((p) => [p.key.name || p.key.value, literal(p.value)]),
      );
    default:
      return null;
  }
}
function read(path) {
  const raw = readFileSync(path, 'utf8'),
    match = raw.match(/\b(?:const|let)\s+[\w\d_]+\s*:\s*(?:Card|Set)\s*=\s*/);
  if (!match) throw Error('Missing card or set declaration in ' + path);
  return literal(
    acorn.parseExpressionAt(raw, match.index + match[0].length, { ecmaVersion: 'latest' }),
  );
}

module.exports = { read, series: v1Series, v1Series, excludedSeries, seriesIn };
