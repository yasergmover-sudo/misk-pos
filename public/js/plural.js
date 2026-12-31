/* جمع الأعداد بالعربي — مكان واحد للمشروع كله.
   ١ → مفرد · ٢ → مثنى · ٣–١٠ → جمع (فواتير/أصناف) · ١١+ → مفرد (فاتورة/صنف) */
export function plural(count, one, two, few, many) {
  const n = Math.abs(Number(count) || 0);

  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return few;

  return many;
}
