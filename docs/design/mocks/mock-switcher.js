/* Preset switcher for Newswire static mocks.
 * Applies all preset attributes (data-preset, data-theme, data-density, data-layout,
 * data-radius, data-motion, data-depth-lines, data-scores, data-favicons, data-thumbnails,
 * data-rank, data-comments-first, --nw-split) to <html>.
 * Supports ?preset=<id>&theme=<light|dark> query params for headless visual checks.
 */
(function () {
  const PRESETS = {
    'classic-plus': {
      theme: 'light',
      density: 'compact',
      layout: 'table',
      radius: 'sm',
      motion: 'full',
      depthLines: 'mono',
      scores: 'show',
      favicons: 'hide',
      thumbnails: 'hide',
      rank: 'show',
      commentsFirst: 'false',
      split: '0.5',
    },
    compact: {
      theme: 'light',
      density: 'compact',
      layout: 'table',
      radius: 'none',
      motion: 'full',
      depthLines: 'color',
      scores: 'show',
      favicons: 'show',
      thumbnails: 'hide',
      rank: 'show',
      commentsFirst: 'false',
      split: '0.55',
    },
    reader: {
      theme: 'light',
      density: 'spacious',
      layout: 'list',
      radius: 'md',
      motion: 'full',
      depthLines: 'mono',
      scores: 'hover',
      favicons: 'hide',
      thumbnails: 'hide',
      rank: 'hide',
      commentsFirst: 'false',
      split: '0.65',
    },
    'comments-first': {
      theme: 'light',
      density: 'comfortable',
      layout: 'list',
      radius: 'sm',
      motion: 'full',
      depthLines: 'color',
      scores: 'show',
      favicons: 'show',
      thumbnails: 'hide',
      rank: 'show',
      commentsFirst: 'true',
      split: '0.38',
    },
    'content-first': {
      theme: 'light',
      density: 'comfortable',
      layout: 'cards',
      radius: 'lg',
      motion: 'full',
      depthLines: 'mono',
      scores: 'show',
      favicons: 'show',
      thumbnails: 'show',
      rank: 'hide',
      commentsFirst: 'false',
      split: '0.64',
    },
    'night-amoled': {
      theme: 'dark',
      density: 'comfortable',
      layout: 'list',
      radius: 'md',
      motion: 'full',
      depthLines: 'color',
      scores: 'show',
      favicons: 'show',
      thumbnails: 'hide',
      rank: 'show',
      commentsFirst: 'false',
      split: '0.5',
    },
    'high-contrast-eink': {
      theme: 'light',
      density: 'spacious',
      layout: 'list',
      radius: 'none',
      motion: 'reduced',
      depthLines: 'pattern',
      scores: 'show',
      favicons: 'hide',
      thumbnails: 'hide',
      rank: 'show',
      commentsFirst: 'false',
      split: '0.5',
    },
    focus: {
      theme: 'light',
      density: 'comfortable',
      layout: 'list',
      radius: 'sm',
      motion: 'reduced',
      depthLines: 'mono',
      scores: 'hide',
      favicons: 'hide',
      thumbnails: 'hide',
      rank: 'hide',
      commentsFirst: 'false',
      split: '0.55',
    },
  };

  function applyPreset(id, overrideTheme) {
    const p = PRESETS[id] || PRESETS['classic-plus'];
    const root = document.documentElement;
    root.dataset.preset = id;
    root.dataset.theme = overrideTheme || p.theme;
    root.dataset.density = p.density;
    root.dataset.layout = p.layout;
    root.dataset.radius = p.radius;
    root.dataset.motion = p.motion;
    root.dataset.depthLines = p.depthLines;
    root.dataset.scores = p.scores;
    root.dataset.favicons = p.favicons;
    root.dataset.thumbnails = p.thumbnails;
    root.dataset.rank = p.rank;
    root.dataset.commentsFirst = p.commentsFirst;
    root.style.setProperty('--nw-split', p.split);

    const sel = document.getElementById('nw-preset-select');
    if (sel) sel.value = id;
    const themeBtn = document.getElementById('nw-theme-toggle');
    if (themeBtn) {
      const isDark = root.dataset.theme === 'dark';
      themeBtn.setAttribute('aria-pressed', String(isDark));
      themeBtn.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
    }
    window.dispatchEvent(new CustomEvent('nw:preset-change', { detail: { id, preset: p } }));
  }

  window.NewswireMock = { PRESETS, applyPreset };

  document.addEventListener('DOMContentLoaded', () => {
    const params = new URLSearchParams(window.location.search);
    const defaultPreset = document.documentElement.dataset.preset || 'classic-plus';
    const initialPreset = params.get('preset') || defaultPreset;
    const initialTheme = params.get('theme') || null;
    applyPreset(initialPreset, initialTheme);

    const sel = document.getElementById('nw-preset-select');
    if (sel) {
      sel.addEventListener('change', (e) => applyPreset(e.target.value));
    }

    const themeBtn = document.getElementById('nw-theme-toggle');
    if (themeBtn) {
      themeBtn.addEventListener('click', () => {
        const cur = document.documentElement.dataset.theme;
        const next = cur === 'dark' ? 'light' : 'dark';
        document.documentElement.dataset.theme = next;
        themeBtn.setAttribute('aria-pressed', String(next === 'dark'));
      });
    }

    // Mobile split-view pane switcher
    document.querySelectorAll('[data-split-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pane = btn.dataset.splitTab;
        const split = document.querySelector('.nw-split');
        if (split) split.dataset.mobilePane = pane;
        document
          .querySelectorAll('[data-split-tab]')
          .forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      });
    });

    // Interactive split divider drag
    const divider = document.querySelector('.nw-divider');
    const splitEl = document.querySelector('.nw-split');
    if (divider && splitEl) {
      let dragging = false;
      divider.addEventListener('pointerdown', (e) => {
        dragging = true;
        divider.setPointerCapture(e.pointerId);
      });
      divider.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const rect = splitEl.getBoundingClientRect();
        const ratio = Math.min(0.8, Math.max(0.2, (e.clientX - rect.left) / rect.width));
        document.documentElement.style.setProperty('--nw-split', ratio.toFixed(3));
        divider.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
      });
      divider.addEventListener('pointerup', () => {
        dragging = false;
      });
      divider.addEventListener('dblclick', () => {
        const cur = PRESETS[document.documentElement.dataset.preset] || PRESETS['classic-plus'];
        document.documentElement.style.setProperty('--nw-split', cur.split);
      });
    }
  });
})();
