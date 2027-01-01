(() => {
  'use strict';

  const KINDS = { oil: 'زيت', bottle: 'زجاجة', supply: 'مستلزمات', resale: 'إعادة بيع' };

  const FIELDS = [
    { key: 'name', label: 'الاسم', required: true },
    { key: 'kind', label: 'النوع', options: KINDS },
    { key: 'unit', label: 'الوحدة', required: true },
    { key: 'category', label: 'التصنيف' },
    { key: 'manufacturer', label: 'الشركة المصنعة' },
    { key: 'code', label: 'كود الصنف' },
    { key: 'barcode', label: 'الباركود' },
    { key: 'stock_qty', label: 'الكمية بالمخزون', number: true, initial: 0 },
    { key: 'cost_per_unit', label: 'تكلفة الوحدة', number: true, initial: 0 },
    { key: 'sale_price', label: 'سعر البيع', number: true, initial: 0 },
    { key: 'wholesale_price', label: 'سعر الجملة', number: true, nullable: true },
    { key: 'size_ml', label: 'الحجم (مل) - اختياري', number: true, nullable: true },
    { key: 'min_qty', label: 'الحد الأدنى', number: true, initial: 0 },
    { key: 'pack_unit', label: 'اسم الوحدة الكبيرة (علبة/دستة) - اختياري' },
    { key: 'pack_factor', label: 'كام قطعة في الوحدة الكبيرة', number: true, initial: 0 },
    { key: 'pack_price', label: 'سعر الوحدة الكبيرة', number: true, initial: 0 },
    { key: 'allow_pack_break', label: 'يسمح بفتح الوحدة الكبيرة', options: { '1': 'نعم', '0': 'لا' } },
  { key: 'description', label: 'وصف قصير (اختياري)', maxLength: 160 },
  ];

  // أرقام عربية/فارسية وفاصلة عشرية عربية -> صيغة إنجليزية
  const normalizeDigits = (s) => s
    .replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x0660)
    .replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 0x06f0)
    .replace(/٫/g, '.')
    .trim();

  function parseField(field, raw) {
    if (!field.number) {
      const text = raw.trim();
      if (field.required && !text) throw new Error(`${field.label} مطلوب`);
      if (field.options && !Object.hasOwn(field.options, text)) throw new Error('اختار نوع صحيح');
      return text;
    }
    const text = normalizeDigits(raw);
    if (!text) {
      if (field.nullable) return null;
      throw new Error(`${field.label} مطلوب`);
    }
    const n = Number(text);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${field.label} لازم يكون رقم مش سالب`);
    return n;
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...options,
      headers: { 'Content-Type': 'application/json', ...options.headers },
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const code = body?.error?.code || body?.code || body?.error;

      const messages = {
        invalid_product: 'بيانات المنتج غير صحيحة',
        duplicate_product_code: 'الكود مستخدم بالفعل',
        duplicate_product_barcode: 'الباركود مستخدم بالفعل'
      };

      const message = body?.error?.message ||
        body?.message ||
        messages[code] ||
        `حصل خطأ (${res.status})`;

      throw new Error(message);
    }
    if (!body) throw new Error('رد غير متوقع من السيرفر');
    return body;
  }

  const notifyChanged = () => document.dispatchEvent(new CustomEvent('products:changed'));

// public/js/product-form.js — image helpers
async function resizeImage(file) {
  if (!file || !file.type.startsWith('image/')) {
    throw new Error('اختار ملف صورة صالح');
  }

  const MAX_BYTES = 200 * 1024;
  const MAX_SIDE = 900;

  let source;
  let bitmap = null;

  if (typeof createImageBitmap === 'function') {
    try {
      bitmap = await createImageBitmap(file);
      source = bitmap;
    } catch (_) {
      source = null;
    }
  }

  if (!source) {
    source = await new Promise((resolve, reject) => {
      const image = new Image();
      const url = URL.createObjectURL(file);

      image.onload = () => {
        URL.revokeObjectURL(url);
        resolve(image);
      };

      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('تعذر قراءة الصورة'));
      };

      image.src = url;
    });
  }

  try {
    const ratio = Math.min(
      1,
      MAX_SIDE / Math.max(source.width, source.height)
    );

    const width = Math.max(1, Math.round(source.width * ratio));
    const height = Math.max(1, Math.round(source.height * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext('2d');
    if (!context) throw new Error('تعذر معالجة الصورة');

    context.drawImage(source, 0, 0, width, height);

    function toBlob(type, quality) {
      return new Promise((resolve, reject) => {
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error('تعذر تحويل الصورة'));
              return;
            }
            resolve(blob);
          },
          type,
          quality
        );
      });
    }

    let blob = await toBlob('image/webp', 0.8);

    if (blob.type !== 'image/webp') {
      blob = await toBlob('image/jpeg', 0.85);
    }

    if (blob.size <= MAX_BYTES) return blob;

    const type = blob.type;
    for (const quality of [0.6, 0.45, 0.3]) {
      blob = await toBlob(type, quality);
      if (blob.size <= MAX_BYTES) return blob;
    }

    throw new Error('الصورة كبيرة، اختار صورة أصغر');
  } finally {
    if (bitmap) bitmap.close();
  }
}

async function uploadImage(productId, blob) {
  const response = await fetch(
    `/api/products/${encodeURIComponent(productId)}/image`,
    {
      method: 'POST',
      headers: {
        'Content-Type': blob.type
      },
      body: blob
    }
  );

  if (!response.ok) {
    let message = 'فشل رفع الصورة';
    try {
      const data = await response.json();
      if (data.error) message = data.error;
    } catch (_) {}
    throw new Error(message);
  }

  const data = await response.json();

  if (!data.rev || !/^[a-f0-9]{8}$/i.test(data.rev)) {
    throw new Error('استجابة رفع الصورة غير صالحة');
  }

  return data.rev;
}

  // بنقرأ أحدث حالة قبل الحفظ علشان مانرجعش بيانات قديمة
  async function save(id, values) {
    const state = await api('/api/state');
    const products = [...state.products];

    if (id === null) {
      products.push({ id: null, ...values });
    } else {
      const i = products.findIndex((p) => p.id === id);
      if (i === -1) throw new Error('المنتج ده اتحذف، حدّث الصفحة');
      products[i] = { ...products[i], ...values };
    }

    await api('/api/state', {
      method: 'POST',
      /* intent: المنتج ده بيقول للسيرفر إن الطلب ده كتابة أصناف.
         حفظ الإعدادات مش بيبعت الفلاج ده، فقائمة أصناف قديمة جوه حفظ
         إعدادات بتتطنّش بدل ما ترجّع أسعار المحل لورا. */
      body: JSON.stringify({ intent: 'products', settings: state.settings, products }),
    });
  }

  function open(product = null) {
    const isEdit = product !== null;
    const dialog = document.createElement('dialog');
    dialog.dir = 'rtl';
    dialog.className = 'pf-dialog';
    const form = document.createElement('form');
    form.noValidate = true;

    const title = document.createElement('h3');
    title.textContent = isEdit ? 'تعديل منتج' : 'منتج جديد';
    form.append(title);

    const inputs = {};
    const initial = {};
    // في التعديل: الرصيد بيتغير من كارت الصنف في شاشة المخزون بسبب مكتوب
    const fields = isEdit ? FIELDS.filter((f) => f.key !== 'stock_qty') : FIELDS;
    for (const field of fields) {
      const label = document.createElement('label');
      label.style.display = 'block';
      label.style.marginBottom = '8px';
      label.append(`${field.label} `);

      const input = document.createElement(field.options ? 'select' : 'input');
      if (field.options) {
        for (const [value, text] of Object.entries(field.options)) input.add(new Option(text, value));
      } else {
        input.type = 'text';
        if (field.number) input.inputMode = 'decimal';
      }
      input.name = field.key;
      if (field.maxLength) input.maxLength = field.maxLength;
      if (field.number) {
        input.dataset.numberField = 'true';
        input.addEventListener('input', () => {
          const start = input.selectionStart;
          const next = input.value;
          if (next !== input.value) {
            const diff = next.length - input.value.length;
            input.value = next;
            if (start !== null) input.setSelectionRange(start + diff, start + diff);
          }
        });
      }
      const value = isEdit ? product[field.key] : field.initial;
      if (value !== null && value !== undefined) {
        const raw = String(value);
        input.value = raw;
      }

      initial[field.key] = input.value;
      inputs[field.key] = input;
      label.append(input);
      form.append(label);
    }

// public/js/product-form.js — image section inside open(product), after form creation
const imageSection = document.createElement('section');
imageSection.className = 'product-image-section';

let pendingImage = null;
let clearImage = false;
let currentKey = isEdit ? (product.image_key || '') : '';
let currentRev = isEdit ? (product.rev || '') : '';
let previewUrl = null;

const imagePreview = document.createElement('div');
imagePreview.className = 'product-image-preview';

const previewImage = document.createElement('img');
previewImage.alt = 'معاينة صورة المنتج';
previewImage.width = 96;
previewImage.height = 96;

const previewEmpty = document.createElement('span');
previewEmpty.className = 'product-image-empty';
previewEmpty.textContent = 'بدون صورة';

imagePreview.append(previewImage, previewEmpty);

const imageInput = document.createElement('input');
imageInput.type = 'file';
imageInput.accept = 'image/jpeg,image/webp,image/png';
imageInput.hidden = true;

const imageActions = document.createElement('div');
imageActions.className = 'product-image-actions';

const chooseImageButton = document.createElement('button');
chooseImageButton.type = 'button';
chooseImageButton.className = 'product-image-choose';
chooseImageButton.textContent = 'اختيار صورة';

const clearImageButton = document.createElement('button');
clearImageButton.type = 'button';
clearImageButton.className = 'product-image-clear';
clearImageButton.textContent = 'مسح الصورة';

const imageSpinner = document.createElement('span');
imageSpinner.className = 'product-image-spinner';
imageSpinner.textContent = 'جاري رفع الصورة...';
imageSpinner.hidden = true;
imageSpinner.setAttribute('role', 'status');

imageActions.append(chooseImageButton, clearImageButton);
imageSection.append(imagePreview, imageInput, imageActions, imageSpinner);

function updateImagePreview() {
  if (previewUrl) {
    URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  }

  if (pendingImage) {
    previewUrl = URL.createObjectURL(pendingImage);
    previewImage.src = previewUrl;
    previewImage.hidden = false;
    previewEmpty.hidden = true;
  } else if (!clearImage && currentKey && currentRev && isEdit) {
    previewImage.src =
      `/img/${encodeURIComponent(product.id)}?v=${encodeURIComponent(currentRev)}`;
    previewImage.hidden = false;
    previewEmpty.hidden = true;
  } else {
    previewImage.removeAttribute('src');
    previewImage.hidden = true;
    previewEmpty.hidden = false;
  }

  clearImageButton.hidden = !(
    pendingImage || (!clearImage && currentKey && currentRev)
  );
}

chooseImageButton.addEventListener('click', () => imageInput.click());

imageInput.addEventListener('change', async () => {
  const file = imageInput.files && imageInput.files[0];
  if (!file) return;

  try {
    pendingImage = await resizeImage(file);
    clearImage = false;
    updateImagePreview();
  } catch (error) {
    // استخدم آلية عرض الأخطاء الموجودة في النموذج.
    const alert = form.querySelector('[role="alert"]');
    if (alert) alert.textContent = error.message;
  } finally {
    imageInput.value = '';
  }
});

clearImageButton.addEventListener('click', () => {
  pendingImage = null;
  clearImage = true;
  updateImagePreview();
});

updateImagePreview();

// أضف قسم الصورة إلى النموذج قبل أزرار الحفظ والإلغاء.
form.appendChild(imageSection);

    const error = document.createElement('p');
    error.setAttribute('role', 'alert');
    error.style.color = '#b00020';

    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.textContent = 'حفظ';

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'إلغاء';
    cancel.addEventListener('click', () => dialog.close());

    form.append(error, submit, ' ', cancel);
    dialog.append(form);
    document.body.append(dialog);
    dialog.addEventListener('close', () => dialog.remove());

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      error.textContent = '';
      try {
        const values = {};
        for (const field of fields) {
          const raw = inputs[field.key].value;
          // في التعديل بنبعت الحقول اللي اتغيرت بس
          if (isEdit && raw === initial[field.key]) continue;
          values[field.key] = parseField(field, raw);
        }
        submit.disabled = true;

        if (!isEdit) {
          const beforeState = await api('/api/state');
          const beforeIds = new Set((beforeState.products || []).map((item) => String(item.id)));

          await save(null, values);

          if (pendingImage) {
            const afterState = await api('/api/state');
            const newProducts = (afterState.products || []).filter(
              (item) => !beforeIds.has(String(item.id))
            );

            if (!newProducts.length) throw new Error('تم حفظ المنتج لكن تعذر تحديد رقمه');

            newProducts.sort((a, b) => Number(b.id) - Number(a.id));

            const productId = newProducts[0].id;

            imageSpinner.hidden = false;
            const rev = await uploadImage(productId, pendingImage);
            imageSpinner.hidden = true;

            const finalState = await api('/api/state');
            const products = [...finalState.products];
            const index = products.findIndex((item) => String(item.id) === String(productId));

            if (index === -1) throw new Error('المنتج غير موجود بعد رفع الصورة');

            products[index] = {
              ...products[index],
              image_key: String(productId),
              rev
            };

            await api('/api/state', {
              method: 'POST',
              body: JSON.stringify({ settings: finalState.settings, products })
            });
          }
        } else {
          if (pendingImage) {
            imageSpinner.hidden = false;
            const rev = await uploadImage(product.id, pendingImage);
            imageSpinner.hidden = true;
            values.image_key = String(product.id);
            values.rev = rev;
          } else if (clearImage) {
            const response = await fetch(
              `/api/products/${encodeURIComponent(product.id)}/image`,
              { method: 'DELETE' }
            );

            if (!response.ok) throw new Error('فشل مسح صورة المنتج');

            values.image_key = '';
            values.rev = '';
          }

          await save(product.id, values);
        }

        if (previewUrl) {
          URL.revokeObjectURL(previewUrl);
          previewUrl = null;
        }

        dialog.close();
        notifyChanged();
      } catch (err) {
        error.textContent = err.message;
        submit.disabled = false;
        imageSpinner.hidden = true;
      }
    });

    dialog.showModal();
  }

  async function remove(product) {
    if (!confirm(`تحذف "${product.name}"؟`)) return false;
    try {
      await api(`/api/products/${product.id}`, { method: 'DELETE' });
      notifyChanged();
      return true;
    } catch (err) {
      alert(err.message);
      return false;
    }
  }

  window.ProductForm = { open, remove };
})();