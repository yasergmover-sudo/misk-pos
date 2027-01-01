// One money formatter for the whole app: the shared module must behave, and no screen
// may keep its own number formatter.
//
//   node tests/money-format.mjs
//
import fs from 'node:fs';
import path from 'node:path';

const ROOT = '/workspace/misk-fix';
let failures = 0;
let checks = 0;

function check(name, ok, detail) {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (detail !== undefined) console.log('      ' + JSON.stringify(detail));
}

/* 1. the module exists and behaves */
const modPath = path.join(ROOT, 'public/js/money.js');
let mod = null;
try {
  mod = await import(modPath + '?v=' + Date.now());
} catch (error) {
  check('public/js/money.js exists and imports', false, String(error.message).slice(0, 160));
}

if (mod) {
  check('public/js/money.js exists and imports', true);
  const cases = [
    ['money(14810)', mod.money(14810), '14,810.00'],
    ['money(1.5)', mod.money(1.5), '1.50'],
    ['money(625)', mod.money(625), '625.00'],
    ['money(0)', mod.money(0), '0.00'],
    ['money("12.345")', mod.money('12.345'), '12.35'],
    ['money(null)', mod.money(null), '0.00'],
    ['quantity(300)', mod.quantity(300), '300'],
    ['quantity(2.5)', mod.quantity(2.5), '2.5'],
    ['digits(2026)', mod.digits(2026), '2026']
  ];
  /* the owner's decision: a headline shows whole numbers when there are no piastres,
     a table, a cart line, a receipt and the drawer always show two decimals */
  if (typeof mod.headline === 'function') {
    cases.push(['headline(118)', mod.headline(118), '118']);
    cases.push(['headline(625)', mod.headline(625), '625']);
    cases.push(['headline(1.5)', mod.headline(1.5), '1.50']);
    cases.push(['headline(14810)', mod.headline(14810), '14,810']);
    cases.push(['headline(0)', mod.headline(0), '0']);
  } else {
    check('the module exposes a headline mode for whole amounts', false, Object.keys(mod));
  }
  for (const [label, got, want] of cases) {
    check(`${label} → ${want}`, String(got) === want, { got, want });
  }
  check('no Arabic-Indic digits anywhere in the module output',
    !/[٠-٩]/.test([mod.money(14810), mod.quantity(300), mod.digits(2026)].join('')),
    [mod.money(14810), mod.quantity(300), mod.digits(2026)]);
}

/* 2. nothing else formats numbers its own way */
const files = [
  ...fs.readdirSync(path.join(ROOT, 'public/js')).filter(f => f.endsWith('.js')).map(f => `public/js/${f}`),
  ...fs.readdirSync(path.join(ROOT, 'public/pages')).filter(f => f.endsWith('.js')).map(f => `public/pages/${f}`)
];

const offenders = [];
for (const rel of files) {
  if (rel.endsWith('public/js/money.js')) continue;
  // number-input.js is the typing helper: it formats the value inside an input field
  // and parses Arabic-Indic and Latin digits back. It is not a screen formatter.
  if (rel.endsWith('public/js/number-input.js')) continue;
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const hits = [];
  if (/new Intl\.NumberFormat\(\s*['"]ar-EG['"]/.test(src)) hits.push("Intl.NumberFormat('ar-EG')");
  if (/new Intl\.NumberFormat\(\s*['"]en-US['"]/.test(src)) hits.push("Intl.NumberFormat('en-US')");
  if (/function toArabicDigits\s*\(/.test(src)) hits.push('local toArabicDigits');
  if (/function (formatMoney|money|formatNumber|moneyText)\s*\(/.test(src)) hits.push('local money/number function');
  if (/from ['"]\.{1,2}\/.*money\.js['"]|from ['"]\/js\/money\.js['"]/.test(src)) hits.length = 0;
  if (hits.length) offenders.push(`${rel}: ${hits.join(', ')}`);
}
check('no screen keeps its own number formatter', offenders.length === 0, offenders);

/* 3. the receipt and the stock-in dialog use the shared one */
for (const rel of ['public/js/invoice.js', 'public/js/stock-in.js']) {
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  check(`${rel} imports the shared formatter`, /money\.js/.test(src), rel);
}

console.log(`\nMoney format: ${checks - failures}/${checks} checks passed`);
console.log(failures ? 'RESULT: FAIL' : 'RESULT: PASS');
process.exitCode = failures ? 1 : 0;
