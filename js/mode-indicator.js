// TALLY Privacy Bridge v33 — Live Privacy Mode Indicator (STRICTLY RAM-ONLY).
// Tracks active execution mode across local work, deterministic math engine calls,
// and anonymized AI calls with ref-counting (no flicker) and a RAM-only activity log.
// Never uses localStorage, sessionStorage, IndexedDB, or any network API.

export const MAX_ACTIVITY_ENTRIES = 15;
export const SETTLE_DELAY_MS = 800;

export const MODE_META = {
  local: {
    key: 'local',
    badge: 'Local',
    label: 'Local only · Names stay on your device',
    icon: '🔒',
  },
  math: {
    key: 'math',
    badge: 'Math',
    label: 'Math engine · Anonymized math only, no AI',
    icon: '∑',
  },
  ai: {
    key: 'ai',
    badge: 'Safe AI',
    label: 'Safe AI active · Anonymized content, no names',
    icon: '✦',
  },
};

const modeState = {
  activeCounts: { local: 0, math: 0, ai: 0 },
  activityLog: [], // newest-first, capped at MAX_ACTIVITY_ENTRIES, strictly RAM-only
  settleTimer: null,
  displayedMode: 'local',
  initialized: false,
};

/**
 * Pure precedence resolver: ai > math > local.
 */
export function resolveActiveMode(counts = {}) {
  if ((Number(counts.ai) || 0) > 0) return 'ai';
  if ((Number(counts.math) || 0) > 0) return 'math';
  return 'local';
}

/**
 * Pure formatter for a RAM-only activity log entry.
 */
export function formatActivityEntry(mode, message, now = new Date()) {
  const safeMode = MODE_META[mode] ? mode : 'local';
  const dt = now instanceof Date ? now : new Date(now);
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  const ss = String(dt.getSeconds()).padStart(2, '0');
  const cleanMsg = String(message ?? '').trim().slice(0, 160) || MODE_META[safeMode].label;
  return {
    timestamp: `${hh}:${mm}:${ss}`,
    mode: safeMode,
    badge: MODE_META[safeMode].badge,
    message: cleanMsg,
  };
}

/**
 * Pure helper to prepend an entry and cap the list at maxEntries.
 */
export function appendActivityEntry(log, entry, maxEntries = MAX_ACTIVITY_ENTRIES) {
  const next = [entry, ...(Array.isArray(log) ? log : [])];
  const limit = Math.max(1, Number(maxEntries) || MAX_ACTIVITY_ENTRIES);
  return next.slice(0, limit);
}

function getIndicatorEls() {
  if (typeof document === 'undefined') return null;
  return {
    body: document.body,
    pill: document.getElementById('privacy-mode-pill'),
    label: document.getElementById('privacy-mode-label'),
    icon: document.getElementById('privacy-mode-icon'),
    popover: document.getElementById('privacy-activity-popover'),
    list: document.getElementById('privacy-activity-list'),
    closeBtn: document.getElementById('privacy-activity-close'),
    clearBtn: document.getElementById('privacy-activity-clear'),
    countBadge: document.getElementById('privacy-activity-count'),
  };
}

function renderActivityList() {
  const dom = getIndicatorEls();
  if (!dom || !dom.list) return;
  dom.list.innerHTML = '';

  if (dom.countBadge) {
    const n = modeState.activityLog.length;
    dom.countBadge.textContent = n > 0 ? String(n) : '';
    dom.countBadge.classList.toggle('hidden', n === 0);
  }

  if (modeState.activityLog.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'pm-activity-empty';
    empty.textContent = 'No recent activity yet — everything stays local until you run an action.';
    dom.list.appendChild(empty);
    return;
  }

  for (const item of modeState.activityLog) {
    const li = document.createElement('li');
    li.className = `pm-activity-item is-${item.mode}`;

    const meta = document.createElement('div');
    meta.className = 'pm-activity-meta';

    const badge = document.createElement('span');
    badge.className = `pm-mode-badge is-${item.mode}`;
    badge.textContent = item.badge;

    const time = document.createElement('span');
    time.className = 'pm-activity-time';
    time.textContent = item.timestamp;

    meta.append(badge, time);

    const msg = document.createElement('div');
    msg.className = 'pm-activity-msg';
    msg.textContent = item.message;

    li.append(meta, msg);
    dom.list.appendChild(li);
  }
}

function applyModeToDom(mode) {
  const safeMode = MODE_META[mode] ? mode : 'local';
  modeState.displayedMode = safeMode;
  const dom = getIndicatorEls();
  if (!dom) return;

  if (dom.body) {
    dom.body.dataset.executionMode = safeMode;
  }
  const info = MODE_META[safeMode];
  if (dom.pill) {
    dom.pill.dataset.mode = safeMode;
  }
  if (dom.icon) {
    dom.icon.textContent = info.icon;
  }
  if (dom.label) {
    dom.label.textContent = info.label;
  }
}

function syncActiveMode(immediate = false) {
  const next = resolveActiveMode(modeState.activeCounts);
  if (next !== 'local') {
    if (modeState.settleTimer) {
      clearTimeout(modeState.settleTimer);
      modeState.settleTimer = null;
    }
    applyModeToDom(next);
    return;
  }
  if (immediate || modeState.displayedMode === 'local') {
    if (modeState.settleTimer) {
      clearTimeout(modeState.settleTimer);
      modeState.settleTimer = null;
    }
    applyModeToDom('local');
    return;
  }
  // Brief settle so fast calls remain noticeable before fading back to local.
  if (modeState.settleTimer) {
    clearTimeout(modeState.settleTimer);
  }
  modeState.settleTimer = setTimeout(() => {
    modeState.settleTimer = null;
    if (resolveActiveMode(modeState.activeCounts) === 'local') {
      applyModeToDom('local');
    }
  }, SETTLE_DELAY_MS);
}

/**
 * Append a plain-English entry to the RAM-only activity log without changing
 * active in-flight mode ref-counts.
 */
export function logModeEvent(mode, message) {
  const entry = formatActivityEntry(mode, message);
  modeState.activityLog = appendActivityEntry(modeState.activityLog, entry, MAX_ACTIVITY_ENTRIES);
  renderActivityList();
  return entry;
}

/**
 * Begin an execution mode (ref-counted so overlapping calls never flicker).
 * Returns an idempotent end() closure to call in a finally block.
 */
export function beginMode(mode, label) {
  const safeMode = MODE_META[mode] ? mode : 'local';
  modeState.activeCounts[safeMode] = (modeState.activeCounts[safeMode] || 0) + 1;
  if (label) {
    logModeEvent(safeMode, label);
  }
  syncActiveMode(true);

  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    modeState.activeCounts[safeMode] = Math.max(0, (modeState.activeCounts[safeMode] || 0) - 1);
    syncActiveMode(false);
  };
}

export function getActivityLog() {
  return modeState.activityLog.slice();
}

export function resetModeIndicatorState() {
  if (modeState.settleTimer) {
    clearTimeout(modeState.settleTimer);
    modeState.settleTimer = null;
  }
  modeState.activeCounts = { local: 0, math: 0, ai: 0 };
  modeState.activityLog = [];
  applyModeToDom('local');
  renderActivityList();
}

export function initModeIndicator() {
  if (typeof document === 'undefined') return;
  const dom = getIndicatorEls();
  applyModeToDom(resolveActiveMode(modeState.activeCounts));
  renderActivityList();

  if (modeState.initialized || !dom || !dom.pill || !dom.popover) return;
  modeState.initialized = true;

  const setOpen = (open) => {
    dom.popover.classList.toggle('hidden', !open);
    dom.pill.setAttribute('aria-expanded', String(open));
    if (open) renderActivityList();
  };

  dom.pill.addEventListener('click', (event) => {
    event.stopPropagation();
    const isHidden = dom.popover.classList.contains('hidden');
    setOpen(isHidden);
  });

  if (dom.closeBtn) {
    dom.closeBtn.addEventListener('click', () => setOpen(false));
  }
  if (dom.clearBtn) {
    dom.clearBtn.addEventListener('click', () => {
      modeState.activityLog = [];
      renderActivityList();
    });
  }
  document.addEventListener('click', (event) => {
    if (dom.popover.classList.contains('hidden')) return;
    if (!dom.popover.contains(event.target) && !dom.pill.contains(event.target)) {
      setOpen(false);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !dom.popover.classList.contains('hidden')) {
      setOpen(false);
    }
  });
}


/**
 * Pure helper: determines which sub-step card ID should receive soft
 * mode-colored focus signaling (`data-next-step="true"`).
 */
export function computeNextSubStep(snap = {}) {
  const tab = String(snap.activeTab ?? 'hide');
  if (tab === 'hide' || tab === 'step1') {
    if (!snap.hasPdf) return 's1-choose-pdf-card';
    return 's1-sanitize-card';
  }
  if (tab === 'review' || tab === 'step2') {
    if (!snap.hasRubric) return 's2-rubric-card';
    if (!snap.hasGrades) return 's2-grade-card';
    return 's2-next-step3-card';
  }
  if (tab === 'download' || tab === 'step3') {
    return 's3-export-card';
  }
  if (tab === 'summary' || tab === 'step4') {
    if (snap.hasSummary) return 'sum-triage-card';
    if (snap.hasBatches) return 'sum-cta-panel';
    return null;
  }
  return null;
}

export function updateNextStepHighlights(snap = {}) {
  if (typeof document === 'undefined') return null;
  const targetId = computeNextSubStep(snap);
  document.querySelectorAll('[data-next-step="true"]').forEach((el) => {
    el.removeAttribute('data-next-step');
  });
  if (targetId) {
    const el = document.getElementById(targetId);
    if (el) el.setAttribute('data-next-step', 'true');
  }
  return targetId;
}
