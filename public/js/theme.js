'use strict';

export const THEME_STORAGE_KEY = 'misk-theme';

export const THEMES = Object.freeze([
  { id: 'dawn', name: 'شفق', color: '#6C3BFF' },
  { id: 'night', name: 'ليل', color: '#2560E6' },
  { id: 'emerald', name: 'زمرد', color: '#0C855C' },
  { id: 'warm', name: 'دافئ', color: '#C2410C' },
  { id: 'gold', name: 'ذهبي', color: '#8A6A2F' }
]);

const themeIds = new Set(THEMES.map(theme => theme.id));

function validTheme(value) {
  return themeIds.has(value);
}

export function getTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return validTheme(saved) ? saved : 'gold';
  } catch {
    return 'gold';
  }
}

function updateThemeColor() {
  const color = getComputedStyle(document.documentElement)
    .getPropertyValue('--bg').trim();

  let meta = document.querySelector('meta[name="theme-color"]');

  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.appendChild(meta);
  }

  if (color) meta.content = color;
}

export function applyTheme(themeId) {
  const selected = validTheme(themeId) ? themeId : 'dawn';

  document.documentElement.dataset.theme = selected;

  try {
    const params = new URLSearchParams(window.location.search);
    const pageOverride = params.get('theme');

    // URL override is temporary and must not replace the saved preference.
    if (!validTheme(pageOverride)) {
      localStorage.setItem(THEME_STORAGE_KEY, selected);
    }
  } catch {
    // Theme remains active for this page session.
  }

  updateThemeColor();

  document.dispatchEvent(new CustomEvent('misk:themechange', {
    detail: { theme: selected }
  }));

  return selected;
}

export function initTheme() {
  let override = null;

  try {
    override = new URLSearchParams(window.location.search).get('theme');
  } catch {
    override = null;
  }

  return applyTheme(validTheme(override) ? override : getTheme());
}

export function themeOptionsHtml(selected = getTheme()) {
  const active = validTheme(selected) ? selected : 'dawn';

  return THEMES.map(theme => `
    <button
      type="button"
      class="theme-swatch"
      data-act="theme"
      data-theme="${theme.id}"
      style="--swatch-color:${theme.color}"
      aria-pressed="${theme.id === active ? 'true' : 'false'}"
      aria-label="المظهر ${theme.name}"
      title="${theme.name}"
    >
      <span class="theme-chip" aria-hidden="true"></span>
      <span>${theme.name}</span>
    </button>
  `).join('');
}
