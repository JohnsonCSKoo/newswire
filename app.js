(() => {
  const PRESETS = {
    'classic-plus': {
      desc: 'Compact numbered rows with Inter type, muted domains, light and dark themes, and a 50/50 split view.',
      spec: '1 / 8 · Table · Compact',
    },
    compact: {
      desc: 'Full-width compact rows with smaller type, inline site badges, and tabular vote and comment counts.',
      spec: '2 / 8 · Table · Full width',
    },
    reader: {
      desc: 'Narrow single column with Newsreader serif titles, generous spacing, and no ranks or vote scores.',
      spec: '3 / 8 · List · Spacious',
    },
    'comments-first': {
      desc: 'Comfortable list with inline site badges, coloured comment depth rails, and a wider comments pane in split view.',
      spec: '4 / 8 · List · 38/62 split',
    },
    'content-first': {
      desc: 'Three-column card grid with Newsreader serif titles, site badges, and no rank numbers.',
      spec: '5 / 8 · Cards · 3 columns',
    },
    'night-amoled': {
      desc: 'Pure black background with dark list surfaces, warm off-white text, inline site badges, and coloured depth rails.',
      spec: '6 / 8 · List · True black',
    },
    'high-contrast-eink': {
      desc: 'Pure black ink on white with sharp borders, larger Atkinson Hyperlegible type, no site badges, and zero motion.',
      spec: '7 / 8 · List · Zero motion',
    },
    focus: {
      desc: 'Narrow muted-slate column that hides ranks, vote scores, comment counts, and site badges.',
      spec: '8 / 8 · List · Scores hidden',
    },
  };

  const tablist = document.querySelector('.preset-tabs');
  const tabs = tablist ? Array.from(tablist.querySelectorAll('[role="tab"]')) : [];
  const panels = Array.from(document.querySelectorAll('.preset-panel'));
  const descEl = document.getElementById('preset-desc');
  const specEl = document.getElementById('preset-spec');

  function warmImage(id) {
    const panel = document.getElementById(`panel-${id}`);
    if (!panel) return;
    const img = panel.querySelector('img');
    if (img && img.loading === 'lazy') {
      img.loading = 'eager';
    }
  }

  function activate(id, focusTab) {
    const meta = PRESETS[id];
    if (!meta) return;

    tabs.forEach((tab) => {
      const selected = tab.dataset.preset === id;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      tab.tabIndex = selected ? 0 : -1;
      if (selected && focusTab) {
        tab.focus();
      }
    });

    panels.forEach((panel) => {
      const active = panel.id === `panel-${id}`;
      panel.dataset.active = active ? 'true' : 'false';
      if (active) {
        const img = panel.querySelector('img');
        if (img && img.loading === 'lazy') {
          img.loading = 'eager';
        }
      }
    });

    if (descEl) descEl.textContent = meta.desc;
    if (specEl) specEl.textContent = meta.spec;
  }

  tabs.forEach((tab, index) => {
    const id = tab.dataset.preset;
    tab.addEventListener('click', () => activate(id, false));
    tab.addEventListener('pointerenter', () => warmImage(id));
    tab.addEventListener('focus', () => warmImage(id));

    tab.addEventListener('keydown', (event) => {
      let nextIndex = null;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        nextIndex = (index + 1) % tabs.length;
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        nextIndex = (index - 1 + tabs.length) % tabs.length;
      } else if (event.key === 'Home') {
        nextIndex = 0;
      } else if (event.key === 'End') {
        nextIndex = tabs.length - 1;
      }

      if (nextIndex !== null) {
        event.preventDefault();
        activate(tabs[nextIndex].dataset.preset, true);
      }
    });
  });

  const copyBtn = document.getElementById('copy-install');
  const codeEl = document.getElementById('install-commands');
  if (copyBtn && codeEl && navigator.clipboard) {
    let resetTimer = null;
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(codeEl.textContent.trim());
        copyBtn.textContent = 'Copied';
        clearTimeout(resetTimer);
        resetTimer = setTimeout(() => {
          copyBtn.textContent = 'Copy';
        }, 1800);
      } catch {
        copyBtn.textContent = 'Copy failed';
      }
    });
  } else if (copyBtn) {
    copyBtn.style.display = 'none';
  }
})();
