const fs = require('node:fs');
const path = require('node:path');

const BUSINESS_COUNT = 10464;
const formatted = BUSINESS_COUNT.toLocaleString('en-US');
const file = path.join(__dirname, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const slots = [
  /(The Sentinel Business Index lists )[\d,]+( local businesses)/,
  /(The Sentinel Business Index brings )[\d,]+( local businesses)/,
  /(<h2>)[\d,]+( Marion County Businesses<\/h2>)/,
];

let updated = html;
for (const slot of slots) {
  if (updated.match(new RegExp(slot, "g"))?.length !== 1) throw new Error('Expected one count for ' + slot);
  updated = updated.replace(slot, (_, before, after) => before + formatted + after);
}
if (/find verified local businesses/i.test(updated)) throw new Error('Check verification wording');
if (process.argv.includes('--check')) {
  if (updated !== html) throw new Error('Run node sync-home-count.cjs to refresh index.html');
} else if (updated !== html) {
  fs.writeFileSync(file, updated);
}
