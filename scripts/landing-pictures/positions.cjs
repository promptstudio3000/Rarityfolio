// Run after desks.py. Retain the same coordinates for every responsive image size.
const fs = require('node:fs');
const path = require('node:path');
const dir = process.env.RF_RENDER;
const views = ['welcome','welcome-phone','card','live','grade','pile','coin'];
const data = Object.fromEntries(views.map(view =>
  [view, JSON.parse(fs.readFileSync(path.join(dir, view + '-boxes.json'), 'utf8'))]));
fs.writeFileSync('public/assets/landing/positions.json', JSON.stringify(data, null, 2)+'\n');
