/* اللوجو القابل للتغيير.
   بيقرأ /api/branding (بدون تسجيل دخول) ولو فيه لوجو مرفوع بيحطه في كل مكان:
   أي <img data-brand-logo> وأي <link data-brand-icon> (favicon). */
(function () {
  'use strict';

  var state = { custom: false, rev: null, mime: null, url: null };

  function apply(root) {
    var scope = root || document;

    if (!state.url) return;

    var images = scope.querySelectorAll('img[data-brand-logo]');

    for (var i = 0; i < images.length; i += 1) {
      if (images[i].getAttribute('src') !== state.url) {
        images[i].setAttribute('src', state.url);
      }
    }

    var icons = scope.querySelectorAll('link[data-brand-icon]');

    for (var j = 0; j < icons.length; j += 1) {
      if (icons[j].getAttribute('href') !== state.url) {
        icons[j].setAttribute('href', state.url);
        icons[j].removeAttribute('type');
      }
    }
  }

  window.MiskBranding = {
    get custom() { return state.custom; },
    get rev() { return state.rev; },
    get mime() { return state.mime; },
    get url() { return state.url; },
    apply: apply,
    refresh: load
  };

  function load() {
    fetch('/api/branding', {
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
