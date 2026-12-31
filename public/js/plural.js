/* جمع الأعداد بالعربي — مكان واحد للمشروع كله.
   ١ → مفرد · ٢ → مثنى · ٣–١٠ → جمع (فواتير/أصناف) · ١١+ → مفرد (فاتورة/صنف) */
export function plural(count, one, two, few, many) {
  const n = Math.abs(Number(count) || 0);

  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return few;

  return many;
}

const NOUNS = {
  invoice:  ['فاتورة', 'فاتورتان', 'فواتير', 'فاتورة'],
  return:   ['مرتجع', 'مرتجعان', 'مرتجعات', 'مرتجع'],
  customer: ['عميل', 'عميلان', 'عملاء', 'عميل'],
  item:     ['صنف', 'صنفين', 'أصناف', 'صنف'],
  piece:    ['قطعة', 'قطعتين', 'قطع', 'قطعة']
};

export function noun(count, key) {
  const forms = NOUNS[key];
  if (!forms) return '';
  return plural(count, forms[0], forms[1], forms[2], forms[3]);
}
