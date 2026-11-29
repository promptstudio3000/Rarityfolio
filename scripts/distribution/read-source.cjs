'use strict';
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('internal/deps/acorn/acorn/dist/acorn');
const base = process.argv[2];
const out = process.argv[3];
if (!base || !out) throw Error('Usage: node --expose-internals read-source.cjs REPO/data out.json');
function literal(node) {
  if (node.type === 'BinaryExpression' && node.operator === '+') return literal(node.left)+literal(node.right);
  if (node.type === 'Literal') return node.value;
  if (node.type === 'Identifier') return null; // imported Set or Serie references
  if (node.type === 'ArrayExpression') return node.elements.map(literal);
  if (node.type === 'ObjectExpression') return Object.fromEntries(node.properties.map(p=>[p.key.name ?? p.key.value,literal(p.value)]));
  if (node.type === 'UnaryExpression' && node.operator === '-') return -literal(node.argument);
  throw Error('Unsupported expression: '+node.type);
}
function read(file) {
  const text=fs.readFileSync(file,'utf8');
  const mat=/\bconst\s+\w+\s*:\s*(?:Set|Card)\s*=\s*/.exec(text);
  if(!mat) throw Error('Missing literal: '+file);
  try{return literal(acorn.parseExpressionAt(text,mat.index+mat[0].length,{ecmaVersion:'latest'}));}catch(e){throw Error(file+': '+e.message);}
}
const records=[];
for(const family of ['Sword & Shield','Scarlet & Violet','Mega Evolution']){
  const dir=path.join(base,family);
  for(const file of fs.readdirSync(dir).filter(x=>x.endsWith('.ts')).sort()){
    const set=read(path.join(dir,file)), folder=path.join(dir,file.slice(0,-3));
    if(!set.name?.en || !fs.existsSync(folder))continue;
    const cards=[];
    for(const cf of fs.readdirSync(folder).filter(x=>x.endsWith('.ts')).sort()){
      const c=read(path.join(folder,cf));
      if(!c.name?.en)continue;
      cards.push({file:cf,card:{name:c.name.en,category:c.category,rarity:c.rarity,variants:c.variants,thirdParty:c.thirdParty,types:c.types,localId:c.localId,lang:c.language}});
    }
    if(cards.length)records.push({family,folder:file.slice(0,-3),set,cards});
  }
}
fs.writeFileSync(out,JSON.stringify(records));
