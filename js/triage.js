// TALLY Privacy Bridge v35 — Triage Tiers, Stickers & Grading Style Preferences.
// Pure helpers & non-PII preferences (localStorage only stores grading style and
// percentage cutoffs — never student names, IDs, or scan data). Zero imports.

export const PREFS_STORAGE_KEY = 'tally_teacher_prefs_v1';

export const DEFAULT_TRIAGE_CUTOFFS = {
  ready: 80,
  almost: 50,
};

export const DEFAULT_TRIAGE_TIERS = {
  ready: {
    key: 'ready',
    label: 'Ready to Roll',
    shortLabel: 'READY TO ROLL',
    asset: './assets/tally/tally-triage-ready.png',
    color: '#0f766e',
    bg: '#f0fdfa',
    border: '#99f6e4',
  },
  almost: {
    key: 'almost',
    label: 'Almost There',
    shortLabel: 'ALMOST THERE',
    asset: './assets/tally/tally-triage-almost.png',
    color: '#b45309',
    bg: '#fffbeb',
    border: '#fde68a',
  },
  notyet: {
    key: 'notyet',
    label: 'Not Yet',
    shortLabel: 'NOT YET',
    asset: './assets/tally/tally-triage-notyet.png',
    color: '#c2410c',
    bg: '#fff7ed',
    border: '#fed7aa',
  },
};

export const DEFAULT_MASTERY_LABELS = [
  'Beginning',
  'Progressing',
  'Achieving',
  'Extending',
];

export const GRADING_STYLE_PRESETS = {
  traditional: {
    key: 'traditional',
    label: 'Traditional Step-Based Points',
    shortLabel: 'Traditional',
    promptNote: '',
  },
  discrete: {
    key: 'discrete',
    label: 'Discrete Partial Credit (0 / 1 / half / full)',
    shortLabel: 'Discrete Partial',
    promptNote: 'Grading style preference: use discrete partial-credit tiers (0 blank/incorrect, 1 attempt, half credit, full credit).',
  },
  mastery: {
    key: 'mastery',
    label: 'Mastery / Standards-Based (4 levels)',
    shortLabel: 'Mastery (4-level)',
    promptNote: 'Grading style preference: structure checkpoints around a 4-level mastery rubric.',
  },
  binary: {
    key: 'binary',
    label: 'Binary / Check-off (Not yet / Met)',
    shortLabel: 'Binary',
    promptNote: 'Grading style preference: use binary check-off scoring (0 = Not yet, full points = Met).',
  },
};

export const DEFAULT_TEACHER_PREFS = {
  gradingStyle: 'traditional',
  masteryLabels: [...DEFAULT_MASTERY_LABELS],
  triageCutoffs: { ...DEFAULT_TRIAGE_CUTOFFS },
  stampTriageSticker: true,
};

function clampCutoff(val, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function normalizeTriageCutoffs(cutoffs) {
  const ready = clampCutoff(cutoffs?.ready, DEFAULT_TRIAGE_CUTOFFS.ready);
  const almostRaw = clampCutoff(cutoffs?.almost, DEFAULT_TRIAGE_CUTOFFS.almost);
  return {
    ready,
    almost: Math.min(almostRaw, ready),
  };
}

export function normalizeTeacherPrefs(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const styleKey = GRADING_STYLE_PRESETS[src.gradingStyle] ? src.gradingStyle : 'traditional';
  const rawLabels = Array.isArray(src.masteryLabels) ? src.masteryLabels : [];
  const masteryLabels = DEFAULT_MASTERY_LABELS.map((def, idx) => {
    const val = String(rawLabels[idx] ?? '').trim();
    return val ? val.slice(0, 24) : def;
  });
  return {
    gradingStyle: styleKey,
    masteryLabels,
    triageCutoffs: normalizeTriageCutoffs(src.triageCutoffs),
    stampTriageSticker: src.stampTriageSticker !== false,
  };
}

export function loadTeacherPrefs() {
  if (typeof localStorage === 'undefined') {
    return normalizeTeacherPrefs(DEFAULT_TEACHER_PREFS);
  }
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return normalizeTeacherPrefs(DEFAULT_TEACHER_PREFS);
    return normalizeTeacherPrefs(JSON.parse(raw));
  } catch {
    return normalizeTeacherPrefs(DEFAULT_TEACHER_PREFS);
  }
}

export function saveTeacherPrefs(prefs) {
  const normalized = normalizeTeacherPrefs(prefs);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage quota/private-browsing errors
    }
  }
  return normalized;
}

export function resetTeacherPrefs() {
  const fresh = normalizeTeacherPrefs(DEFAULT_TEACHER_PREFS);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(PREFS_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  return fresh;
}

/**
 * Classify a student score into 'ready' | 'almost' | 'notyet' | 'ungraded'.
 * Accepts either (earned, maxPts, cutoffs) or (percent0to100, null/undefined, cutoffs).
 */
export function classifyTriageTier(percentOrEarned, maxPts = null, cutoffs = DEFAULT_TRIAGE_CUTOFFS) {
  if (percentOrEarned === null || percentOrEarned === undefined || percentOrEarned === '') {
    return 'ungraded';
  }
  const val = Number(percentOrEarned);
  if (!Number.isFinite(val)) return 'ungraded';

  let pct;
  if (maxPts !== null && maxPts !== undefined && maxPts !== '') {
    const maxN = Number(maxPts);
    if (!Number.isFinite(maxN) || maxN <= 0) return 'ungraded';
    pct = (val / maxN) * 100;
  } else {
    pct = val;
  }

  const norm = normalizeTriageCutoffs(cutoffs);
  if (pct >= norm.ready) return 'ready';
  if (pct >= norm.almost) return 'almost';
  return 'notyet';
}

/**
 * Bucket students into { ready, almost, notyet, ungraded }.
 * Each student object may carry { id / submission_id, total_score / score / earned, max_score / max_points, pct }.
 */
export function bucketStudentsByTriage(students, cutoffs = DEFAULT_TRIAGE_CUTOFFS) {
  const buckets = { ready: [], almost: [], notyet: [], ungraded: [] };
  const list = Array.isArray(students) ? students : [];
  const norm = normalizeTriageCutoffs(cutoffs);

  for (const st of list) {
    if (!st || typeof st !== 'object') continue;
    const id = String(st.submission_id ?? st.id ?? '').trim();
    const earned = st.total_score ?? st.earned ?? st.score ?? null;
    const maxPts = st.max_score ?? st.max_points ?? null;
    const hasExplicitPct = st.pct !== undefined && st.pct !== null && Number.isFinite(Number(st.pct));

    let pct = null;
    let tier = 'ungraded';
    if (earned !== null && earned !== undefined && maxPts !== null && maxPts !== undefined && Number(maxPts) > 0) {
      pct = (Number(earned) / Number(maxPts)) * 100;
      tier = classifyTriageTier(earned, maxPts, norm);
    } else if (hasExplicitPct) {
      const rawPct = Number(st.pct);
      pct = rawPct <= 1.001 && rawPct >= 0 ? rawPct * 100 : rawPct;
      tier = classifyTriageTier(pct, null, norm);
    }

    buckets[tier].push({
      id,
      earned: earned !== null && earned !== undefined && Number.isFinite(Number(earned)) ? Number(earned) : null,
      maxPts: maxPts !== null && maxPts !== undefined && Number.isFinite(Number(maxPts)) ? Number(maxPts) : null,
      pct,
      tier,
      raw: st,
    });
  }

  const byScoreDescThenId = (a, b) => {
    const ap = a.pct === null ? -Infinity : a.pct;
    const bp = b.pct === null ? -Infinity : b.pct;
    if (Math.abs(bp - ap) > 1e-6) return bp - ap;
    return a.id.localeCompare(b.id);
  };
  buckets.ready.sort(byScoreDescThenId);
  buckets.almost.sort(byScoreDescThenId);
  buckets.notyet.sort(byScoreDescThenId);
  buckets.ungraded.sort((a, b) => a.id.localeCompare(b.id));

  return buckets;
}

function fmtShortNum(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '';
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

/**
 * Build quick-score button descriptors [{ value, label, title }] for the active
 * grading_style preset mapped cleanly onto the problem's max points.
 */
export function buildQuickScoreOptionsForStyle(
  inferredMax,
  gradingStyle = 'traditional',
  masteryLabels = DEFAULT_MASTERY_LABELS,
) {
  const style = GRADING_STYLE_PRESETS[gradingStyle] ? gradingStyle : 'traditional';
  const maxN = inferredMax !== null && Number.isFinite(Number(inferredMax)) && Number(inferredMax) > 0
    ? Number(Number(inferredMax).toFixed(2))
    : null;

  if (style === 'binary') {
    const full = maxN ?? 1;
    return [
      { value: 0, label: 'Not yet (0)', title: 'Not yet met' },
      { value: full, label: `Met (${fmtShortNum(full)})`, title: 'Criterion met' },
    ];
  }

  if (style === 'mastery') {
    const labels = DEFAULT_MASTERY_LABELS.map((def, i) => String(masteryLabels?.[i] ?? '').trim() || def);
    const full = maxN ?? 4;
    const ratios = [0.25, 0.5, 0.75, 1];
    return labels.map((lbl, idx) => {
      const val = Number((full * ratios[idx]).toFixed(2));
      return { value: val, label: lbl, title: `${lbl} (${fmtShortNum(val)})` };
    });
  }

  if (style === 'discrete') {
    const full = maxN ?? 2;
    const half = Number((full * 0.5).toFixed(2));
    const candidates = [
      { value: 0, label: '0', title: 'Blank / incorrect' },
      { value: Math.min(1, full), label: fmtShortNum(Math.min(1, full)), title: 'Attempt' },
      { value: half, label: fmtShortNum(half), title: 'Half credit' },
      { value: full, label: fmtShortNum(full), title: 'Full credit' },
    ];
    const seen = new Set();
    return candidates
      .filter((c) => {
        const k = c.value.toFixed(4);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .sort((a, b) => a.value - b.value);
  }

  // Traditional (preserves exact v24 quick-score behavior)
  if (maxN === null) {
    return [0, 1, 2, 3].map((v) => ({ value: v, label: String(v), title: `${v} pts` }));
  }
  if (Math.abs(maxN - 1) < 1e-9) {
    return [
      { value: 0, label: '0', title: '0 pts' },
      { value: 0.5, label: '1/2', title: '0.5 pts' },
      { value: 1, label: '1', title: '1 pt' },
    ];
  }
  if (maxN > 1 && maxN <= 10) {
    const vals = [];
    const topInt = Math.floor(maxN);
    for (let v = 0; v <= topInt; v += 1) vals.push(v);
    if (Math.abs(maxN - topInt) > 1e-9) vals.push(maxN);
    return vals.map((v) => ({ value: v, label: fmtShortNum(v), title: `${fmtShortNum(v)} pts` }));
  }
  return [0, Math.round(maxN * 0.5 * 2) / 2, maxN].map((v) => ({
    value: v,
    label: fmtShortNum(v),
    title: `${fmtShortNum(v)} pts`,
  }));
}

/**
 * Return a concise prompt-note instruction for /generate-rubric without adding
 * any unknown top-level JSON key (preserves strict extra="forbid" backend schema).
 */
export function getGradingStylePromptNote(gradingStyle = 'traditional', masteryLabels = DEFAULT_MASTERY_LABELS) {
  const style = GRADING_STYLE_PRESETS[gradingStyle];
  if (!style || !style.promptNote) return '';
  if (style.key === 'mastery') {
    const labels = DEFAULT_MASTERY_LABELS.map((def, i) => String(masteryLabels?.[i] ?? '').trim() || def);
    return `Grading style preference: structure checkpoints around a 4-level mastery rubric (${labels.join(' / ')}).`;
  }
  return style.promptNote;
}


/**
 * Returns true when teacher preferences have previously been saved to localStorage.
 */
export function hasSavedTeacherPrefs() {
  if (typeof localStorage === 'undefined') return false;
  try {
    return Boolean(localStorage.getItem(PREFS_STORAGE_KEY));
  } catch {
    return false;
  }
}

/**
 * Pure helper: Step 2 prefs drawer opens expanded when no saved prefs exist,
 * and collapsed to a one-line summary once saved prefs exist.
 */
export function getInitialPrefsDrawerOpen(hasSaved) {
  return !Boolean(hasSaved);
}

/**
 * Pure helper: concise one-line summary of the active grading style and triage cutoffs.
 */
export function formatTeacherPrefsSummary(prefs = DEFAULT_TEACHER_PREFS) {
  const norm = normalizeTeacherPrefs(prefs);
  const preset = GRADING_STYLE_PRESETS[norm.gradingStyle] || GRADING_STYLE_PRESETS.traditional;
  return `${preset.shortLabel} · Ready ≥${norm.triageCutoffs.ready}% · Almost ≥${norm.triageCutoffs.almost}%`;
}
