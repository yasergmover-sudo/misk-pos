// فاتورة بيع: عرض وطباعة — بتستخدم /api/sales/:id
const CURRENCY_FALLBACK = '';

function toArabicDigits(value) {
  return String(value ?? '').replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
}

const numberFormatter = new Intl.NumberFormat('ar-EG', {
  maximumFractionDigits: 2
});

function number(value) {
  const n = Number(value);
  return Number.isFinite(n) ? numberFormatter.format(n) : '٠';
}

function money(value, currency) {
  return currency ? `${number(value)} ${currency}` : number(value);
}

function timeText(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';

  const day = new Intl.DateTimeFormat('ar-EG', {
    day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Africa/Cairo'
  }).format(date);

  const time = new Intl.DateTimeFormat('ar-EG', {
    hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo'
  }).format(date);

  return `${day} · ${time}`;
}

export async function openInvoice(saleId, { invoiceNo = '', currency = CURRENCY_FALLBACK, shopName = 'مسك' } = {}) {
  let data;

  try {
    const response = await fetch(`/api/sales/${encodeURIComponent(saleId)}`, {
      headers: { Accept: 'application/json' }
    });

    if (response.status === 404) {
      window.alert('الفاتورة مش موجودة.');
      return;
    }

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    data = await response.json();
  } catch (error) {
    console.error('Misk invoice:', error);
    window.alert('تعذّر تحميل الفاتورة، جرّب تاني.');
    return;
  }

  const { sale, items } = data;

  const dialog = document.createElement('dialog');
  dialog.className = 'invoice-dialog';
  dialog.dir = 'rtl';

  const rows = (items || []).map((item) => `
    <tr>
      <td>${escapeHtml(item.name)}</td>
      <td class="numeric">${number(item.qty)}${item.unit_label ? ` ${escapeHtml(item.unit_label)}` : ''}</td>
      <td class="money">${money(item.price, currency)}</td>
      <td class="money">${money(item.line_total, currency)}</td>
    </tr>
  `).join('');

  dialog.innerHTML = `
    <div class="invoice-sheet">
      <header class="invoice-head">
        <div>
          <h3>${escapeHtml(shopName)}</h3>
          <p>فاتورة #${escapeHtml(invoiceNo ? toArabicDigits(invoiceNo) : '—')}</p>
        </div>
        <div class="invoice-meta">
          <time>${escapeHtml(timeText(sale.at))}</time>
          <span>${number((items || []).length)} بند</span>
        </div>
      </header>

      <table class="invoice-table">
        <thead>
          <tr>
            <th scope="col">الصنف</th>
            <th scope="col" class="numeric">الكمية</th>
            <th scope="col" class="money">السعر</th>
            <th scope="col" class="money">الإجمالي</th>
          </tr>
        </thead>
        <tbody>${rows || '<tr><td colspan="4" class="invoice-empty">مفيش بنود.</td></tr>'}</tbody>
      </table>

      <footer class="invoice-totals">
        ${Number(sale.subtotal) > 0 && Number(sale.subtotal) !== Number(sale.total)
          ? `<div><span>الإجمالي الفرعي</span><strong>${money(sale.subtotal, currency)}</strong></div>`
          : ''}
        ${Number(sale.discount) > 0
          ? `<div><span>الخصم</span><strong>− ${money(sale.discount, currency)}</strong></div>`
          : ''}
        <div class="invoice-total-row"><span>الإجمالي</span><strong>${money(sale.total, currency)}</strong></div>
      </footer>

      <div class="invoice-actions">
        <button type="button" class="invoice-print">طباعة</button>
        <button type="button" class="invoice-close">إغلاق</button>
      </div>
    </div>
  `;

  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());

  dialog.querySelector('.invoice-print').addEventListener('click', () => window.print());
  dialog.querySelector('.invoice-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });

  dialog.showModal();
}

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(
    /[&<>"']/g,
    (character) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[character]
  );
}
