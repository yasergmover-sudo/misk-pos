import { money as formatMoney, quantity, digits } from './money.js';

// فاتورة بيع: عرض وطباعة — بتستخدم /api/sales/:id
const CURRENCY_FALLBACK = '';

function number(value) {
  return quantity(value);
}

function money(value, currency) {
  const amount = formatMoney(value);
  return currency ? `${amount} ${currency}` : amount;
}

function timeText(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';

  const day = new Intl.DateTimeFormat('en-EG-u-nu-latn', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Africa/Cairo'
  }).format(date);

  const time = new Intl.DateTimeFormat('en-EG-u-nu-latn', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Cairo'
  }).format(date);

  return `${day} · ${time}`;
}

/* fallback للطباعة: كلاس على body بدل الاعتماد على :has() لوحده */
if (typeof window !== 'undefined' && !window.__miskPrintHook) {
  window.__miskPrintHook = true;

  window.addEventListener('beforeprint', () => {
    document.body.classList.add('is-printing');
  });

  window.addEventListener('afterprint', () => {
    document.body.classList.remove('is-printing');
  });
}

export async function openInvoice(saleId, {
  invoiceNo = '',
  currency = CURRENCY_FALLBACK,
  shopName = '',
  shopPhone = '',
  shopAddress = '',
  receiptTitle = '',
  receiptFooter = '',
  tagline = '',
  commercialRegister = '',
  taxNumber = '',
  paperSize = ''
} = {}) {
  /* لو الشاشة ما مرّرتش بيانات العلامة، بنقراها من MiskBranding */
  const brandInfo = (window.MiskBranding && window.MiskBranding.brand) || {};

  tagline = tagline || String(brandInfo.shop_tagline || '');
  commercialRegister = commercialRegister || String(brandInfo.commercial_register || '');
  taxNumber = taxNumber || String(brandInfo.tax_number || '');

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

  const saleReturns = Array.isArray(data.returns) ? data.returns : [];
  const returnsGross = saleReturns.reduce(
    (sum, item) => sum + (Number(item.total) || 0),
    0
  );
  const invoiceGross = (Number(sale.total) || 0) +
    ((Number(sale.tax_rate) || 0) > 0 ? (Number(sale.tax_amount) || 0) : 0);
  const netAfterReturns = Math.max(0, invoiceGross - returnsGross);

  const narrow = paperSize === '80mm';

  const dialog = document.createElement('dialog');
  dialog.className = narrow ? 'invoice-dialog is-80mm' : 'invoice-dialog';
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
      <div class="invoice-logo-row">
        <img class="invoice-logo" data-brand-logo
          src="/brand/misk-mono-black-1024.png"
          alt="${escapeHtml(shopName.trim() || 'شعار المحل')}">
      </div>

      <header class="invoice-head">
        <div>
          ${receiptTitle.trim() ? `<p class="invoice-title">${escapeHtml(receiptTitle.trim())}</p>` : ''}
          ${shopName.trim() ? `<h3>${escapeHtml(shopName.trim())}</h3>` : ''}
          ${tagline.trim() ? `<p class="invoice-tagline">${escapeHtml(tagline.trim())}</p>` : ''}
          ${shopPhone.trim() ? `<p class="invoice-shop-line"><bdi dir="ltr">${escapeHtml(shopPhone.trim())}</bdi></p>` : ''}
          ${shopAddress.trim() ? `<p class="invoice-shop-line">${escapeHtml(shopAddress.trim())}</p>` : ''}
          ${commercialRegister.trim() ? `<p class="invoice-shop-line invoice-shop-legal">السجل التجاري: <bdi dir="ltr">${escapeHtml(commercialRegister.trim())}</bdi></p>` : ''}
          ${taxNumber.trim() ? `<p class="invoice-shop-line invoice-shop-legal">الرقم الضريبي: <bdi dir="ltr">${escapeHtml(taxNumber.trim())}</bdi></p>` : ''}
          <p>فاتورة #${escapeHtml(invoiceNo ? digits(invoiceNo) : '—')}</p>
        </div>
        <div class="invoice-meta">
          <time>${escapeHtml(timeText(sale.at))}</time>
          <span>${digits((items || []).length)} بند</span>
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
        <tbody>${(() => {
          const itemRows = (items || []).map((item) => {
            const lineDiscount = Number(item.line_discount) || 0;
            const netTotal = Number(item.net_line_total);
            const displayTotal = Number.isFinite(netTotal)
              ? netTotal
              : Math.max(0, (Number(item.line_total) || 0) - lineDiscount);

            const qtyText = `${number(item.qty)}${item.unit_label ? ` ${escapeHtml(item.unit_label)}` : ''}`;

            return `
              <tr>
                <td>${escapeHtml(item.name)}${narrow ? `<span class="invoice-line-meta">${qtyText} × ${money(item.price, currency)}</span>` : ''}</td>
                <td class="numeric">${qtyText}</td>
                <td class="money">${money(item.price, currency)}</td>
                <td class="money">${money(displayTotal, currency)}${lineDiscount > 0 ? `<br><small class="invoice-line-discount">خصم ${money(lineDiscount, currency)}</small>` : ''}</td>
              </tr>
            `;
          }).join('');

          return itemRows || '<tr><td colspan="4" class="invoice-empty">مفيش بنود.</td></tr>';
        })()}</tbody>
      </table>

      <footer class="invoice-totals">
        ${(() => {
          const subtotal = Number(sale.subtotal) || 0;
          const total = Number(sale.total) || 0;
          const lineDiscountTotal = Number(sale.line_discount_total) || 0;
          const invoiceDiscount = Number(sale.discount) || 0;
          const anyDiscount = lineDiscountTotal + invoiceDiscount > 0;

          const rows = [];

          if (subtotal > 0 && subtotal !== total) {
            rows.push(`<div><span>الإجمالي الفرعي</span><strong>${money(subtotal, currency)}</strong></div>`);
          }

          if (lineDiscountTotal > 0 && invoiceDiscount > 0) {
            rows.push(`<div><span>خصم أصناف</span><strong>− ${money(lineDiscountTotal, currency)}</strong></div>`);
            rows.push(`<div><span>خصم الفاتورة</span><strong>− ${money(invoiceDiscount, currency)}</strong></div>`);
          } else if (anyDiscount) {
            rows.push(`<div><span>الخصم</span><strong>− ${money(lineDiscountTotal + invoiceDiscount, currency)}</strong></div>`);
          }

          const taxRate = Number(sale.tax_rate) || 0;
          const taxAmount = Number(sale.tax_amount) || 0;

          if (taxRate > 0) {
            rows.push(`<div><span>الإجمالي قبل الضريبة</span><strong>${money(total, currency)}</strong></div>`);
            rows.push(`<div><span>الضريبة (${number(taxRate)}٪)</span><strong>${money(taxAmount, currency)}</strong></div>`);
          }

          return rows.join('');
        })()}
        <div class="invoice-total-row"><span>الإجمالي</span><strong>${money((Number(sale.tax_rate) || 0) > 0 ? (Number(sale.total) || 0) + (Number(sale.tax_amount) || 0) : sale.total, currency)}</strong></div>
        ${(() => {
          if (!Number.isFinite(Number(sale.paid))) return '';

          const paidAmount = Number(sale.paid) || 0;
          const remainingAmount = Number(sale.remaining) || 0;

          if (remainingAmount > 0.005) {
            return `
              <div class="invoice-paid-row"><span>المدفوع</span><strong>${money(paidAmount, currency)}</strong></div>
              <div class="invoice-paid-row invoice-remaining-row"><span>المتبقي</span><strong>${money(remainingAmount, currency)}</strong></div>
            `;
          }

          return `
            <div class="invoice-paid-row"><span>المدفوع</span><strong>${money(paidAmount, currency)}</strong></div>
          `;
        })()}
      </footer>

      ${saleReturns.length ? `
        <section class="invoice-returns">
          <p class="invoice-returns-title">مرتجعات</p>
          <table class="invoice-returns-table">
            <thead>
              <tr>
                <th scope="col">التاريخ</th>
                <th scope="col" class="money">قيمة المرتجع</th>
                <th scope="col" class="money">المردود</th>
              </tr>
            </thead>
            <tbody>
              ${saleReturns.map(item => `
                <tr>
                  <td>${escapeHtml(timeText(item.at))}</td>
                  <td class="money">${money(item.total, currency)}</td>
                  <td class="money">${money(item.refund, currency)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
          <div class="invoice-total-row"><span>مرتجع</span><strong>&minus;&nbsp;${money(returnsGross, currency)}</strong></div>
          <div class="invoice-total-row invoice-net-row"><span>الصافي بعد المرتجع&nbsp;</span><strong>&nbsp;${money(netAfterReturns, currency)}</strong></div>
        </section>
      ` : ''}

      ${receiptFooter.trim() ? `<p class="invoice-footer">${escapeHtml(receiptFooter.trim())}</p>` : ''}

      <div class="invoice-actions">
        <button type="button" class="invoice-print">طباعة</button>
        <button type="button" class="invoice-close">إغلاق</button>
      </div>
    </div>
  `;

  document.body.append(dialog);

  /* مقاس الورق: A4 افتراضيًا زي invoice.css، و80mm لو الإعداد كده */
  const pageStyle = document.createElement('style');
  pageStyle.id = 'invoice-page-size';
  document.head.append(pageStyle);

  /* ارتفاع ورق 80mm = ارتفاع الإيصال نفسه. قبل كده كان 297mm ثابت، فكل
     إيصال قصير كان بيطلّع ~٣٠ سم ورق فاضي وراه والبكرة بتخلص بسرعة.
     القياس بيحصل بعرض الطباعة الحقيقي (72mm) مش بعرض الشاشة، وبعدين بنحوّل
     البكسل لمليمتر (96 بكسل = بوصة). */
  const sheet = dialog.querySelector('.invoice-sheet');
  const MM_PER_PX = 25.4 / 96;
  const MIN_PAGE_HEIGHT_MM = 60;
  const PAGE_MARGIN_MM = 4;

  function receiptHeightMm() {
    if (!sheet) return 120;

    const previousWidth = sheet.style.width;
    const previousMaxHeight = sheet.style.maxHeight;

    sheet.style.width = '72mm';
    sheet.style.maxHeight = 'none';

    const heightPx = sheet.getBoundingClientRect().height;

    sheet.style.width = previousWidth;
    sheet.style.maxHeight = previousMaxHeight;

    return Math.ceil(heightPx * MM_PER_PX) + 2;
  }

  function applyPageSize() {
    if (paperSize !== '80mm') {
      pageStyle.textContent = '@media print { @page { size: A4; margin: 12mm; } }';
      return;
    }

    const height = Math.max(
      MIN_PAGE_HEIGHT_MM,
      receiptHeightMm() + PAGE_MARGIN_MM * 2
    );

    pageStyle.textContent = `@media print { @page { size: 80mm ${height}mm; margin: ${PAGE_MARGIN_MM}mm; } }`;
  }

  applyPageSize();
  /* إعادة القياس قبل الطباعة: الصور والخطوط ممكن تكون اتأخرت عن اللحظة
     اللي الديالوج اتفتح فيها. */
  window.addEventListener('beforeprint', applyPageSize);

  dialog.addEventListener('close', () => {
    dialog.remove();
    pageStyle.remove();
    window.removeEventListener('beforeprint', applyPageSize);
  });

  dialog.querySelector('.invoice-print').addEventListener('click', () => window.print());
  dialog.querySelector('.invoice-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });

  if (window.MiskBranding && typeof window.MiskBranding.apply === 'function') {
    window.MiskBranding.apply(dialog);
  }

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
