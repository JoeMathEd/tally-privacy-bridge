// TALLY Companion Module — flat-geometric TA mascot with declarative state registry.
// All asset paths are relative under assets/tally/ for GitHub Pages subpath hosting.
// Falls back cleanly to a minimal inline SVG badge if an image file is missing.

(function () {
  const STORAGE_KEY = 'tally_companion_visible';
  const ASSET_BASE = 'assets/tally/';
  const IDLE_TIMEOUT_MS = 90000;

  const STATE_REGISTRY = {
    'idle-sassy': {
      file: 'tally-idle-sassy.png',
      accent: '#1a56db',
      glyph: 'T',
      lines: [
        'Ready when you are. Let’s get these papers graded.',
        'Coffee optional. Clean PDFs mandatory.',
        'Your silent grading assistant is standing by.',
      ],
    },
    wave: {
      file: 'tally-wave.png',
      accent: '#1a56db',
      glyph: 'Hi',
      lines: [
        'Hey there! Drop a scanned PDF to start.',
        'Welcome back! Names stay safely on your computer.',
      ],
    },
    happy: {
      file: 'tally-happy.png',
      accent: '#0f6b47',
      glyph: ':)',
      lines: [
        'Nice score! Moving right along.',
        'Clean and consistent — love to see it.',
      ],
    },
    impressed: {
      file: 'tally-impressed.png',
      accent: '#0f766e',
      glyph: '*',
      lines: [
        'Whoa, that cluster is spotless.',
        'Full marks? Solid math right there.',
      ],
    },
    confused: {
      file: 'tally-confused.png',
      accent: '#b45309',
      glyph: '?',
      lines: [
        'A few scans need a quick human double-check.',
        'Hmm… that handwriting is keeping me guessing.',
      ],
    },
    thinking: {
      file: 'tally-thinking.png',
      accent: '#4338ca',
      glyph: '...',
      lines: [
        'Checking the details…',
        'Testing the connection — one sec.',
      ],
    },
    focused: {
      file: 'tally-focused.png',
      accent: '#1d4ed8',
      glyph: '>',
      lines: [
        'On it — blacking out names right in your browser.',
        'Working hard on every page so nothing leaves your device.',
      ],
    },
    sad: {
      file: 'tally-sad.png',
      accent: '#64748b',
      glyph: ':(',
      lines: [
        'Aw, that file didn’t load cleanly. Want to try again?',
        'No luck on that one yet — check the message below.',
      ],
    },
    'eye-roll': {
      file: 'tally-eye-roll.png',
      accent: '#b45309',
      glyph: '-_-',
      lines: [
        'Missing units again. Classic.',
        'Great math… forgot the units!',
      ],
    },
    sleepy: {
      file: 'tally-sleepy.png',
      accent: '#64748b',
      glyph: 'zz',
      lines: [
        'Still here whenever you’re ready.',
        'Taking a quick breather… nudge me anytime.',
      ],
    },
    celebrate: {
      file: 'tally-celebrate.png',
      accent: '#0f6b47',
      glyph: '!',
      lines: [
        'All done! That stack is ready to hand back.',
        'BOOM — every group scored and ready to download!',
      ],
    },
    oops: {
      file: 'tally-oops.png',
      accent: '#b91c1c',
      glyph: '!',
      lines: [
        'Oops — hit a tiny snag. Take a look at the note below.',
        'Well, that wasn’t the plan. Details are right here.',
      ],
    },
  };

  let mountEl = null;
  let imgEl = null;
  let fallbackEl = null;
  let quipEl = null;
  let currentState = 'wave';
  let idleTimer = null;
  let visible = true;

  function loadVisiblePreference() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'false') return false;
      return true;
    } catch {
      return true;
    }
  }

  function saveVisiblePreference(val) {
    try {
      localStorage.setItem(STORAGE_KEY, String(Boolean(val)));
    } catch {
      // Ignore storage failures
    }
  }

  function pickLine(entry, optionalLine) {
    if (optionalLine && String(optionalLine).trim()) {
      return String(optionalLine).trim();
    }
    const list = entry.lines || [];
    if (list.length === 0) return '';
    return list[Math.floor(Math.random() * list.length)];
  }

  function renderFallbackSvg(entry) {
    const svg =
      '<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">' +
      '<rect x="4" y="4" width="40" height="40" rx="12" fill="' + entry.accent + '" opacity="0.14"/>' +
      '<rect x="8" y="8" width="32" height="32" rx="9" fill="' + entry.accent + '"/>' +
      '<text x="24" y="29" text-anchor="middle" fill="#ffffff" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="13" font-weight="700">' +
      entry.glyph +
      '</text></svg>';
    fallbackEl.innerHTML = svg;
  }

  function resetIdleTimer() {
    if (idleTimer) clearTimeout(idleTimer);
    if (!visible) return;
    idleTimer = setTimeout(() => {
      if (currentState !== 'focused' && currentState !== 'thinking') {
        setState('sleepy');
      }
    }, IDLE_TIMEOUT_MS);
  }

  function mount(containerEl) {
    if (!containerEl) return;
    mountEl = containerEl;
    visible = loadVisiblePreference();

    mountEl.innerHTML = '';
    mountEl.classList.add('tally-slot');
    mountEl.classList.toggle('is-hidden', !visible);
    const stickyBar = mountEl.closest('.tally-sticky-bar');
    if (stickyBar) stickyBar.classList.toggle('is-hidden', !visible);

    const avatarWrap = document.createElement('div');
    avatarWrap.className = 'tally-avatar';

    imgEl = document.createElement('img');
    imgEl.className = 'tally-img';
    imgEl.alt = 'Tally assistant';
    imgEl.width = 56;
    imgEl.height = 56;

    fallbackEl = document.createElement('div');
    fallbackEl.className = 'tally-fallback hidden';

    imgEl.addEventListener('error', () => {
      imgEl.classList.add('hidden');
      fallbackEl.classList.remove('hidden');
    });
    imgEl.addEventListener('load', () => {
      imgEl.classList.remove('hidden');
      fallbackEl.classList.add('hidden');
    });

    avatarWrap.append(imgEl, fallbackEl);

    quipEl = document.createElement('div');
    quipEl.className = 'tally-quip';
    quipEl.setAttribute('aria-live', 'polite');

    mountEl.append(avatarWrap, quipEl);

    ['pointerdown', 'keydown'].forEach((evtName) => {
      document.addEventListener(evtName, () => {
        if (currentState === 'sleepy') {
          setState('idle-sassy');
        } else {
          resetIdleTimer();
        }
      }, { passive: true });
    });

    setState('wave');
  }

  function setState(nextState, optionalLine) {
    const key = Object.prototype.hasOwnProperty.call(STATE_REGISTRY, nextState)
      ? nextState
      : 'idle-sassy';
    const entry = STATE_REGISTRY[key];
    const line = pickLine(entry, optionalLine);
    const imagePath = ASSET_BASE + entry.file;
    currentState = key;

    if (mountEl) {
      mountEl.dataset.tallyState = key;
      renderFallbackSvg(entry);
      if (imgEl.getAttribute('src') !== imagePath) {
        imgEl.setAttribute('src', imagePath);
      }
      if (quipEl) {
        quipEl.classList.add('is-swapping');
        setTimeout(() => {
          if (quipEl) {
            quipEl.textContent = line;
            quipEl.classList.remove('is-swapping');
          }
        }, 90);
      }
    }

    window.dispatchEvent(
      new CustomEvent('tally:state', {
        detail: { state: key, line, imagePath },
      })
    );

    if (key !== 'sleepy') {
      resetIdleTimer();
    }
  }

  function setVisible(show) {
    visible = Boolean(show);
    saveVisiblePreference(visible);
    if (mountEl) {
      mountEl.classList.toggle('is-hidden', !visible);
      const stickyBar = mountEl.closest('.tally-sticky-bar');
      if (stickyBar) stickyBar.classList.toggle('is-hidden', !visible);
    }
    if (visible) {
      resetIdleTimer();
    } else if (idleTimer) {
      clearTimeout(idleTimer);
    }
  }

  function isVisible() {
    return visible;
  }

  function getState() {
    return currentState;
  }

  window.TallyCompanion = {
    mount,
    setState,
    setVisible,
    isVisible,
    getState,
    states: Object.keys(STATE_REGISTRY),
  };
})();