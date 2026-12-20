(() => {
  const PRESETS = {
    'dense-grid': {
      name: 'Dense Grid',
      desc: 'Full-width ruled rows with rank tiles and compact spacing.',
      feed: 'assets/shots/feed-dense-grid.png',
      split: 'assets/shots/split-dense-grid.png',
    },
    'classic-plus': {
      name: 'Classic+',
      desc: 'Soft slate frame, balanced spacing, and Hacker News orange.',
      feed: 'assets/shots/feed-classic-plus.png',
      split: 'assets/shots/split-classic-plus.png',
    },
    'field-atlas': {
      name: 'Field Atlas',
      desc: 'Dark slate-green top bar with contour lines for comment depth.',
      feed: 'assets/shots/feed-field-atlas.png',
      split: 'assets/shots/split-field-atlas.png',
    },
    'star-atlas': {
      name: 'Star Atlas',
      desc: 'Midnight blue with serif articles and dots sized by story score.',
      feed: 'assets/shots/feed-star-atlas.png',
      split: 'assets/shots/split-star-atlas.png',
    },
    'ruled-inlay': {
      name: 'Ruled Inlay',
      desc: 'Paper tones ruled in cobalt and vermilion, with serif articles.',
      feed: 'assets/shots/feed-ruled-inlay.png',
      split: 'assets/shots/split-ruled-inlay.png',
    },
    'factory-catalog': {
      name: 'Factory Catalog',
      desc: 'Near-black index with large story numbers and serif articles.',
      feed: 'assets/shots/feed-factory-catalog.png',
      split: 'assets/shots/split-factory-catalog.png',
    },
    'high-contrast-eink': {
      name: 'High-contrast / E-ink',
      desc: 'Pure black and white, Atkinson Hyperlegible, patterned depth lines, and no motion.',
      feed: 'assets/shots/feed-high-contrast-eink.png',
      split: 'assets/shots/split-high-contrast-eink.png',
    },
    focus: {
      name: 'Focus',
      desc: 'Hides scores, ranks, counters, and stories you have read.',
      feed: 'assets/shots/feed-focus.png',
      split: 'assets/shots/split-focus.png',
    },
  };

  let activePreset = 'dense-grid';
  let activeView = 'feed';
  let swapSeq = 0;

  const presetTabs = Array.from(document.querySelectorAll('.preset-btn[data-preset]'));
  const viewBtns = Array.from(document.querySelectorAll('.seg__btn[data-view]'));
  const descEl = document.getElementById('preset-desc');
  const imgEl = document.getElementById('preset-img');

  function swapImage(src, alt) {
    if (!imgEl || !src) return;
    const token = ++swapSeq;
    if (imgEl.getAttribute('src') === src) {
      imgEl.alt = alt;
      imgEl.classList.remove('is-swapping');
      return;
    }
    imgEl.classList.add('is-swapping');
    const loader = document.createElement('img');
    loader.onload = () => {
      if (token !== swapSeq) return;
      imgEl.src = src;
      imgEl.alt = alt;
      imgEl.classList.remove('is-swapping');
    };
    loader.onerror = () => {
      if (token !== swapSeq) return;
      imgEl.src = src;
      imgEl.alt = alt;
      imgEl.classList.remove('is-swapping');
    };
    loader.src = src;
  }

  function render(id, focusTab) {
    const preset = PRESETS[id];
    if (!preset) return;
    activePreset = id;

    presetTabs.forEach((tab) => {
      const selected = tab.dataset.preset === id;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      tab.tabIndex = selected ? 0 : -1;
      if (selected && focusTab) tab.focus();
    });

    viewBtns.forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.dataset.view === activeView ? 'true' : 'false');
    });

    if (descEl) descEl.textContent = preset.desc;

    const isSplit = activeView === 'split';
    const src = isSplit ? preset.split : preset.feed;
    const alt = isSplit
      ? `Newswire ${preset.name} split view`
      : `Newswire ${preset.name} front page`;
    swapImage(src, alt);
  }

  presetTabs.forEach((tab, index) => {
    tab.addEventListener('click', () => render(tab.dataset.preset, false));
    tab.addEventListener('keydown', (event) => {
      let next = null;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        next = (index + 1) % presetTabs.length;
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        next = (index - 1 + presetTabs.length) % presetTabs.length;
      } else if (event.key === 'Home') {
        next = 0;
      } else if (event.key === 'End') {
        next = presetTabs.length - 1;
      }
      if (next !== null) {
        event.preventDefault();
        render(presetTabs[next].dataset.preset, true);
      }
    });
  });

  viewBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeView = btn.dataset.view;
      render(activePreset, false);
    });
  });

  const copyBtn = document.getElementById('copy-install');
  const codeEl = document.getElementById('install-commands');
  if (copyBtn && codeEl && navigator.clipboard) {
    let timer = null;
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(codeEl.textContent.trim());
        copyBtn.textContent = 'Copied';
        clearTimeout(timer);
        timer = setTimeout(() => {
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
