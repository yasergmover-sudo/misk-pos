// tests/fixes/49-stock-add-hidden.mjs
// Fix 49 — تست ساكن: زرار إضافة صنف مخفي عن الكاشير، وحقول السعر/الخصم مقفولة في شاشة البيع.
import fs from 'node:fs';
import { check, summary } from './h.mjs';
import { ROOT } from '../lib.mjs';

const stockJs = fs.readFileSync(`${ROOT}/../public/pages/stock.js`, 'utf8');
const saleJs = fs.readFileSync(`${ROOT}/../public/pages/sale.js`, 'utf8');

// 1) hasPermission مستوردة في stock.js من /js/role.js
const stockImport = /import\s*\{[^}]*\bhasPermission\b[^}]*\}\s*from\s*['"][^'"]*\/js\/role\.js['"]/;
check('stock.js بيستورد hasPermission من /js/role.js',
  stockImport.test(stockJs),
  { matched: stockImport.test(stockJs) });

// 2) زرار data-stock-add ملفوف في شرط stockAccess/hasPermission('stock')
const addButtonWrapped = /\$\{\s*(?:stockAccess|hasPermission\(\s*['"]stock['"]\s*\))\s*\?\s*`[\s\S]*?data-stock-add[\s\S]*?`\s*:\s*''\s*\}/;
check('زرار data-stock-add ملفوف في شرط صلاحية stock',
  addButtonWrapped.test(stockJs),
  { matched: addButtonWrapped.test(stockJs) });

// 3) sale.js بيفحص صلاحيتي السعر والخصم
check("sale.js بيفحص hasPermission('line_price')",
  /hasPermission\(\s*['"]line_price['"]\s*\)/.test(saleJs),
  { matched: /hasPermission\(\s*['"]line_price['"]\s*\)/.test(saleJs) });

check("sale.js بيفحص hasPermission('line_discount')",
  /hasPermission\(\s*['"]line_discount['"]\s*\)/.test(saleJs),
  { matched: /hasPermission\(\s*['"]line_discount['"]\s*\)/.test(saleJs) });

// 4) الحقول الثلاثة فيها ${... ? 'disabled' : ''}
for (const field of ['cart-price', 'cart-discount-value', 'cart-discount-mode']) {
  const fieldPattern = new RegExp(
    `data-field="${field}"[\\s\\S]{0,300}?\\$\\{[^}]*\\?\\s*'disabled'\\s*:\\s*''\\s*\\}`
  );
  check(`حقل ${field} فيه تعطيل مشروط`, fieldPattern.test(saleJs),
    { matched: fieldPattern.test(saleJs) });
}

// 5) معالجة forbidden_price / forbidden_discount في بلوك !response.ok
const forbiddenHandling = /forbidden_price[\s\S]*forbidden_discount|forbidden_discount[\s\S]*forbidden_price/;
check('sale.js بيعالج forbidden_price وforbidden_discount',
  forbiddenHandling.test(saleJs),
  { matched: forbiddenHandling.test(saleJs) });

summary('Fix 49 — إخفاء زرار إضافة الصنف وقفل حقول السعر/الخصم');
