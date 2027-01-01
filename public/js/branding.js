/* العلامة التجارية: اللوجو + الاسم + اللون + بيانات الإيصال.
   بيقرأ /api/branding (بدون تسجيل دخول) ويطبّق:
   - اللوجو على أي <img data-brand-logo> وأي <link data-brand-icon>
   - الاسم/السطر على الشل والإيصال وعنوان التاب
   - اللون الأساسي على الأزرار الأساسية وهيدر السايدبار والعنصر النشط وعنوان الإيصال */
(function () {
  'use strict';

  var INK = '#1E1A13';
  var WHITE = '#FFFFFF';

  var state = {
    custom: false,
    rev: null,
    mime: null,
    url: null,
    brand: null
  };

  /* نسبة التباين حسب WCAG: (الأفتح + 0.05) / (الأغمق + 0.05) */
  function luminance(hex) {
    var clean = String(hex || '').replace('#', '');

    if (clean.length !== 6) return 0;

    var parts = [0, 2, 4].map(function (start) {
      var value = parseInt(clean.slice(start, start + 2), 16) / 255;
      return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
    });

    return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2];
  }

  function contrast(a, b) {
    var la = luminance(a);
    var lb = luminance(b);
    var lighter = Math.max(la, lb);
    var darker = Math.min(la, lb);
    return (lighter + 0.05) / (darker + 0.05);
  }

  /* النص الغامق ولا الأبيض — اللي نسبته أعلى */
  function onColor(hex) {
    return contrast(hex, WHITE) >= contrast(hex, INK) ? WHITE : INK;
  }

  function brandStyle() {
    var brand = state.brand || {};
    var color = String(brand.primary_color || '').trim();

    var existing = document.getElementById('misk-brand-style');

    if (!/^#[0-9a-fA-F]{6}$/.test(color)) {
      if (existing) existing.remove();
      return;
    }

    var text = onColor(color);

    var css = [
      ':root{--brand-primary:' + color + ';--brand-on-primary:' + text + ';}',
      /* الأزرار الأساسية */
      '.settings-primary-button,.stock-add-button,.stock-primary,.products-new,.stock-in-save,',
      '.dash-retry,.acc-submit,.stock-empty button,.stock-error button,.products-error button,',
      '.dash-shift-panel > button[data-shift-action="open"],',
      '.dashboard-page .dash-panel[data-shift-card] > button[data-shift-action],',
      '.n-switch button.active,.n-switch button[aria-pressed="true"]{',
      'background:var(--brand-primary);border-color:var(--brand-primary);color:var(--brand-on-primary);}',
      /* هيدر السايدبار */
      '.sidebar .brand{background:var(--brand-primary);color:var(--brand-on-primary);border-radius:14px;padding:10px;}',
      '.sidebar .brand-copy span,.sidebar .brand-copy strong{color:var(--brand-on-primary);}',
      /* العنصر النشط في القائمة */
      '.sidebar .nav-item[aria-current="page"]{background:var(--brand-primary);color:var(--brand-on-primary);border-color:transparent;',
      'box-shadow:inset 0 0 0 1px color-mix(in srgb, var(--brand-on-primary) 35%, transparent);}',
      '.sidebar .nav-item[aria-current="page"]::before{background:var(--brand-on-primary);}',
      '.nav-item[aria-current="page"] .ico-tile{color:var(--brand-on-primary);}',
      /* عنوان الإيصال */
      '.invoice-title{color:var(--brand-primary) !important;}'
    ].join('');

    if (existing) {
      existing.textContent = css;
      return;
    }

    var node = document.createElement('style');
    node.id = 'misk-brand-style';
    node.textContent = css;
    (document.head || document.documentElement).appendChild(node);
  }

  /* اللوجو المدمج بيتحفظ أول مرة لكل عنصر، عشان لما صاحب المحل
     يرجع للأصلي الصورة ترجع فورًا بدل ما تفضل على رابط ميت لحد الريلود. */
  function builtIn(element, attribute, key) {
    if (!element.dataset[key]) {
      element.dataset[key] = element.getAttribute(attribute) || '';
    }

    return element.dataset[key];
  }

  function apply(root) {
    var scope = root || document;
    var images = scope.querySelectorAll('img[data-brand-logo]');

    for (var i = 0; i < images.length; i += 1) {
      /* بنسجّل الأصل قبل أي تبديل — لو سجّلناه وقت وجود لوجو مرفوع
         كان هيسجّل رابط اللوجو المرفوع نفسه */
      var def = builtIn(images[i], 'src', 'brandDefaultSrc');
      var want = state.url || def;

      if (want && images[i].getAttribute('src') !== want) {
        images[i].setAttribute('src', want);
      }
    }

    var icons = scope.querySelectorAll('link[data-brand-icon]');

    for (var j = 0; j < icons.length; j += 1) {
      var defIcon = builtIn(icons[j], 'href', 'brandDefaultHref');
      var wantIcon = state.url || defIcon;

      if (wantIcon && icons[j].getAttribute('href') !== wantIcon) {
        icons[j].setAttribute('href', wantIcon);
      }

      if (state.url) {
        icons[j].removeAttribute('type');
      } else {
        var type = builtIn(icons[j], 'type', 'brandDefaultType');

        if (type) {
          icons[j].setAttribute('type', type);
        } else {
          icons[j].removeAttribute('type');
        }
      }
    }

    brandStyle();

    var brand = state.brand || {};
    var name = String(brand.shop_name || '').trim();
    var tagline = String(brand.shop_tagline || '').trim();

    scope.querySelectorAll('[data-brand-name]').forEach(function (node) {
      if (name) node.textContent = name;
    });

    scope.querySelectorAll('[data-brand-tagline]').forEach(function (node) {
      node.textContent = tagline;
      node.hidden = !tagline;
    });
  }

  window.MiskBranding = {
    get custom() { return state.custom; },
    get rev() { return state.rev; },
    get mime() { return state.mime; },
    get url() { return state.url; },
    get brand() { return state.brand || {}; },
    apply: apply,
    refresh: load,
    onColor: onColor,
    contrast: contrast
  };

  function load() {
    return fetch('/api/branding', {
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store'
    })
      .then(function (response) {
        return response.ok ? response.json() : null;
      })
      .then(function (body) {
        if (body && body.custom && body.rev) {
          state.custom = true;
          state.rev = body.rev;
          state.mime = body.mime || null;
          state.url = '/api/branding/logo?v=' + encodeURIComponent(body.rev);
        } else {
          state.custom = false;
          state.rev = null;
          state.mime = null;
          state.url = null;
        }

        state.brand = body && body.brand ? body.brand : null;

        apply();
        document.dispatchEvent(new CustomEvent('misk:branding', { detail: body || {} }));
      })
      .catch(function () {});
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { apply(); });
  } else {
    apply();
  }

  load();
})();
