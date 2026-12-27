// TALLY Privacy Bridge v32 — Pure, DOM-safe helpers and shared UI primitives.

import {
  OCR_CHECKPOINT_DB,
  OCR_CHECKPOINT_STORE,
  els,
  fbState,
  katexRetryState,
  rawRubricMetaMap,
  rcState,
  tallyBarState,
  tallyMountState,
} from './state.js';

export function promoteTallyBarToTop() {
  if (tallyBarState.promoted) return;
  const bar = els.tallyStickyBar;
  const header = els.siteHeader;
  if (!bar || !header) return;
  tallyBarState.promoted = true;
  if (header.parentNode) {
    header.parentNode.insertBefore(bar, header);
  }
  bar.classList.remove('is-below-header');
  bar.classList.add('is-promoted');
}

export function setGenericProgress(wrap, labelEl, pctEl, trackEl, fillEl, current, total, labelText) {
  if (!wrap || !labelEl || !pctEl || !trackEl || !fillEl) return;
  const safeTotal = Math.max(1, Number(total) || 1);
  const clamped = Math.max(0, Math.min(safeTotal, Number(current) || 0));
  const pct = Math.round((clamped / safeTotal) * 100);
  wrap.classList.remove('hidden');
  labelEl.textContent = labelText;
  pctEl.textContent = `${pct}%`;
  trackEl.setAttribute('aria-valuenow', String(pct));
  fillEl.style.width = `${pct}%`;
}

export function tallySet(nextState, optionalLine) {
  if (tallyMountState.initialMountDone) {
    promoteTallyBarToTop();
  }
  if (window.TallyCompanion && typeof window.TallyCompanion.setState === 'function') {
    window.TallyCompanion.setState(nextState, optionalLine);
  }
}

export function wrapBareLatexEnvs(text) {
  const s = String(text ?? '');
  if (!s.includes('\\begin{')) return s;
  if (/(\$\$|\$|\\\[|\\\()/.test(s)) return s;
  return s.replace(
    /(\\begin\{(?:align\*?|aligned|equation\*?|gather\*?|gathered|cases|matrix|pmatrix|bmatrix)\}[\s\S]*?\\end\{(?:align\*?|aligned|equation\*?|gather\*?|gathered|cases|matrix|pmatrix|bmatrix)\})/g,
    '$$$$\n$1\n$$$$',
  );
}

export function renderMathIn(el) {
  if (!el || typeof window.renderMathInElement !== 'function') return;
  try {
    if (el.childElementCount === 0 && typeof el.textContent === 'string' && el.textContent.includes('\\begin{')) {
      const wrapped = wrapBareLatexEnvs(el.textContent);
      if (wrapped !== el.textContent) {
        el.textContent = wrapped;
      }
    }
    window.renderMathInElement(el, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false },
        { left: '\\(', right: '\\)', display: false },
        { left: '\\[', right: '\\]', display: true },
      ],
      throwOnError: false,
    });
  } catch {
    // Graceful fallback: keep raw text untouched
  }
}

export function scheduleKatexRetryForRubric() {
  if (katexRetryState.bound) return;
  katexRetryState.bound = true;
  window.addEventListener(
    'load',
    () => {
      document.querySelectorAll('.rubric-math-preview[data-raw-math], .rc-expected-math[data-raw-math]').forEach((el) => {
        renderRubricMathPreview(el, el.getAttribute('data-raw-math') || '');
      });
    },
    { once: true },
  );
}

export function renderRubricMathPreview(el, rawText) {
  if (!el) return;
  const trimmed = String(rawText ?? '').trim();
  el.setAttribute('data-raw-math', trimmed);
  if (!trimmed) {
    el.textContent = '—';
    return;
  }

  const hasDelimiters = /(\$\$|\$|\\\(|\\\[)/.test(trimmed);
  const hasBareEnv = trimmed.includes('\\begin{');

  if (hasDelimiters || hasBareEnv) {
    el.textContent = hasBareEnv && !hasDelimiters ? wrapBareLatexEnvs(trimmed) : trimmed;
    if (typeof window.renderMathInElement === 'function') {
      renderMathIn(el);
    } else {
      scheduleKatexRetryForRubric();
    }
    return;
  }

  if (window.katex && typeof window.katex.render === 'function') {
    try {
      window.katex.render(trimmed, el, { throwOnError: false, displayMode: false });
      return;
    } catch {
      // Fall back to plain text below
    }
  } else {
    scheduleKatexRetryForRubric();
  }

  el.textContent = trimmed;
}

export function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

export function getFileStem(filename) {
  const withoutExt = filename.replace(/\.pdf$/i, '').trim();
  const safe = withoutExt.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return safe || 'document';
}

export function getNormalizedPrefix(raw) {
  return raw.trim().replace(/[^a-zA-Z0-9_-]+/g, '');
}

export function csvEscape(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function cryptoRandomInt(maxExclusive) {
  if (maxExclusive <= 1) return 0;
  const array = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  let value;
  do {
    crypto.getRandomValues(array);
    value = array[0];
  } while (value >= limit);
  return value % maxExclusive;
}

export function showInlineError(el, message) {
  if (!message) {
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
}

export function setProgress(current, total, label) {
  const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
  els.progressLabel.textContent = label;
  els.progressPercent.textContent = `${pct}%`;
  els.progressBarTrack.setAttribute('aria-valuenow', String(pct));
  els.progressBarFill.style.width = `${pct}%`;
}

export function setFbProgress(current, total, label) {
  const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
  els.fbProgressLabel.textContent = label;
  els.fbProgressPercent.textContent = `${pct}%`;
  els.fbProgressTrack.setAttribute('aria-valuenow', String(pct));
  els.fbProgressFill.style.width = `${pct}%`;
}

export function triggerDownload(url, filename) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function canvasToJpegBytes(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode canvas to JPEG.'));
          return;
        }
        blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
      },
      'image/jpeg',
      quality
    );
  });
}

export function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function parseLookupCsv(text) {
  const cleaned = text.replace(/^\uFEFF/, '');
  const rawRows = parseCsvRows(cleaned).filter((r) => r.some((cell) => cell.trim() !== ''));
  if (rawRows.length < 2) {
    throw new Error('Lookup CSV must contain a header row and at least one data row.');
  }

  const headers = rawRows[0].map((h) => h.trim());
  const pageIdIdx = headers.indexOf('page_id');
  const origPageIdx = headers.indexOf('original_page_number');
  const subIdIdx = headers.indexOf('submission_id');
  const chunkIdx = headers.indexOf('chunk_index');
  const offsetIdx = headers.indexOf('page_offset');

  if (pageIdIdx === -1 || origPageIdx === -1) {
    throw new Error('Lookup CSV is missing required columns: page_id and original_page_number.');
  }

  const map = new Map();
  for (let i = 1; i < rawRows.length; i += 1) {
    const r = rawRows[i];
    const pageId = String(r[pageIdIdx] ?? '').trim();
    const origPage = parseInt(String(r[origPageIdx] ?? '').trim(), 10);
    if (!pageId || !Number.isFinite(origPage) || origPage < 1) continue;

    map.set(pageId, {
      page_id: pageId,
      submission_id: subIdIdx >= 0 ? String(r[subIdIdx] ?? '').trim() : '',
      original_page_number: origPage,
      chunk_index: chunkIdx >= 0 ? parseInt(String(r[chunkIdx] ?? ''), 10) || null : null,
      page_offset: offsetIdx >= 0 ? parseInt(String(r[offsetIdx] ?? ''), 10) || null : null,
    });
  }

  if (map.size === 0) {
    throw new Error('No valid page_id rows were found in the lookup CSV.');
  }
  return map;
}

export function formatScoreNum(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '';
  return Number.isInteger(num) ? String(num) : String(Number(num.toFixed(2)));
}

export function normalizeRotation(angle) {
  const rounded = Math.round(Number(angle) || 0);
  const mod = ((rounded % 360) + 360) % 360;
  if (mod === 90 || mod === 180 || mod === 270) return mod;
  return 0;
}

/**
 * Map a visual normalized top-left point (u, v) in [0..1] onto
 * unrotated PDF bottom-left user space (x, y).
 */

export function visualPointToPdfPoint(u, v, W, H, rot) {
  if (rot === 90) {
    return { x: v * W, y: u * H };
  }
  if (rot === 180) {
    return { x: (1 - u) * W, y: v * H };
  }
  if (rot === 270) {
    return { x: (1 - v) * W, y: (1 - u) * H };
  }
  return { x: u * W, y: (1 - v) * H };
}

/**
 * Map a visual normalized rect [u1, v1, u2, v2] to unrotated PDF rect coords.
 */

export function wireDropzone(dropEl, onFile) {
  dropEl.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropEl.classList.add('is-dragover');
  });
  dropEl.addEventListener('dragleave', () => {
    dropEl.classList.remove('is-dragover');
  });
  dropEl.addEventListener('drop', (e) => {
    e.preventDefault();
    dropEl.classList.remove('is-dragover');
    const file = e.dataTransfer?.files?.[0] ?? null;
    if (file) onFile(file);
  });
}

export function trimTrailingSlash(url) {
  return String(url ?? '').trim().replace(/\/+$/, '');
}

export function normalizeProblemLabelKey(raw) {
  return String(raw ?? '').trim().replace(/^problem\s+/i, '');
}

export function inferMaxPointsForProblem(problemKey) {
  const normKey = normalizeProblemLabelKey(problemKey);
  const target = normKey.toLowerCase();
  let best = 0;

  const probEntry = rcState.problemsMap.get(normKey);
  if (probEntry && Number.isFinite(probEntry.maxPoints) && probEntry.maxPoints > best) {
    best = probEntry.maxPoints;
  }

  const fb = rcState.feedbackData || fbState.feedbackData;
  if (fb && Array.isArray(fb.pages)) {
    for (const page of fb.pages) {
      const anns = Array.isArray(page?.annotations) ? page.annotations : [];
      for (const ann of anns) {
        if (!ann || typeof ann !== 'object') continue;
        const annProb = normalizeProblemLabelKey(ann.problem_label ?? ann.problem ?? '').toLowerCase();
        if (annProb !== target) continue;
        const mp = Number(ann.points_max ?? ann.max_points ?? ann.points_possible);
        if (Number.isFinite(mp) && mp > best) best = mp;
      }
    }
  }

  // Ensure inferred max is at least the highest teacher-entered cluster or override score for this problem.
  const prefix = `${normKey}::`;
  for (const [k, ed] of Object.entries(rcState.clusterEdits || {})) {
    if (!k.startsWith(prefix)) continue;
    const p = Number(ed?.points);
    if (ed?.points !== '' && Number.isFinite(p) && p > best) best = p;
  }
  for (const [k, ov] of Object.entries(rcState.studentOverrides || {})) {
    if (!k.startsWith(prefix)) continue;
    const p = Number(ov?.points);
    if (ov?.points !== '' && Number.isFinite(p) && p > best) best = p;
  }

  return best > 0 ? best : null;
}

export function getClusterEditKey(problemKey, clusterId) {
  return `${problemKey}::${clusterId}`;
}

export function formatQuickScoreLabel(val, maxPts) {
  if (maxPts !== null && Math.abs(maxPts - 1) < 1e-9 && Math.abs(val - 0.5) < 1e-9) {
    return '1/2';
  }
  return formatScoreNum(val);
}

export function sanitizePageForCheckpoint(pageObj, fallbackIdx) {
  const src = pageObj && typeof pageObj === 'object' ? pageObj : {};
  const tr = src.page_transcription && typeof src.page_transcription === 'object' ? src.page_transcription : src;
  return {
    sanitized_page_number: Number(src.sanitized_page_number) || (fallbackIdx + 1),
    page_id: String(src.page_id ?? ''),
    submission_id: String(src.submission_id ?? ''),
    rendered_width_px: src.rendered_width_px ?? null,
    rendered_height_px: src.rendered_height_px ?? null,
    page_transcription: tr,
  };
}

export function openCheckpointDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(OCR_CHECKPOINT_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OCR_CHECKPOINT_STORE)) {
        db.createObjectStore(OCR_CHECKPOINT_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

export function parseRetryAfterMs(headerVal) {
  if (!headerVal) return null;
  const sec = Number(headerVal);
  if (Number.isFinite(sec) && sec >= 0) return Math.min(30000, Math.round(sec * 1000));
  const dt = Date.parse(headerVal);
  if (Number.isFinite(dt)) {
    const diff = dt - Date.now();
    if (diff > 0) return Math.min(30000, diff);
  }
  return null;
}

export function showStatusBanner(bannerEl, textEl, message, isWarn = false) {
  if (!message) {
    bannerEl.classList.add('hidden');
    textEl.textContent = '';
    bannerEl.classList.remove('is-warn');
    return;
  }
  textEl.textContent = message;
  bannerEl.classList.toggle('is-warn', Boolean(isWarn));
  bannerEl.classList.remove('hidden');
}

export function extractExpectedAnswerFromCheckpoints(obj) {
  const lists = [obj.checkpoints, obj.steps, obj.rubric_steps];
  for (const list of lists) {
    if (!Array.isArray(list) || list.length === 0) continue;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const item = list[i];
      if (!item || typeof item !== 'object') continue;
      const val =
        item.expected_answer ??
        item.canonical_latex ??
        item.target_latex ??
        item.answer_latex ??
        item.final_answer ??
        item.expected_latex ??
        item.expression ??
        '';
      if (String(val).trim()) return String(val).trim();
    }
  }
  return '';
}

export function normalizeRubricProblem(raw, idx, explicitKey) {
  const obj = raw && typeof raw === 'object' ? { ...raw } : {};
  const rawKeys = new Set(Object.keys(obj));
  const problemId = String(explicitKey ?? obj.problem_id ?? obj.id ?? idx + 1);
  const modeRaw = String(obj.grading_mode ?? obj.mode ?? 'cas').toLowerCase();
  const gradingMode = modeRaw === 'manual_review' || modeRaw === 'manual' ? 'manual_review' : 'cas';
  const promptVal =
    obj.problem_text ??
    obj.prompt_text ??
    obj.prompt ??
    obj.description ??
    obj.problem_statement ??
    obj.title ??
    obj.question ??
    '';
  const directAnswer =
    obj.canonical_latex ??
    obj.expected_answer ??
    obj.target_latex ??
    obj.answer_latex ??
    obj.final_answer ??
    obj.expected_latex ??
    obj.answer ??
    '';
  const expectedVal = String(directAnswer).trim() || extractExpectedAnswerFromCheckpoints(obj);
  const pointsVal = obj.total_points ?? obj.max_points ?? obj.points ?? 1;
  const normalized = {
    ...obj,
    problem_id: problemId,
    label: String(obj.label ?? obj.title ?? `Problem ${problemId}`),
    prompt: String(promptVal),
    expected_answer: String(expectedVal),
    points: pointsVal,
    numeric_tolerance: obj.numeric_tolerance ?? obj.tolerance ?? 0.01,
    unit_penalty_ratio: obj.unit_penalty_ratio ?? 0.25,
    grading_mode: gradingMode,
  };
  rawRubricMetaMap.set(normalized, { rawObj: obj, rawKeys });
  return normalized;
}

export function getSubmissionKeyForOcrPage(rawPage) {
  if (!rawPage || typeof rawPage !== 'object') return '';
  const inner =
    rawPage.page_transcription && typeof rawPage.page_transcription === 'object'
      ? rawPage.page_transcription
      : rawPage;
  const sub = String(rawPage.submission_id ?? inner.submission_id ?? '').trim();
  if (sub && sub !== 'IMPORTED') return sub;
  const pid = String(inner.page_id_detected ?? rawPage.page_id_detected ?? rawPage.page_id ?? '').trim();
  if (pid) return pid.replace(/-P\d+$/i, '');
  return '';
}

export function suggestBatchLabel(fileName, fallbackIdx = 1) {
  const stem = String(fileName ?? '')
    .replace(/\.json$/i, '')
    .replace(/^feedback[_\-\s]*/i, '')
    .replace(/[_\-\s]*feedback$/i, '')
    .replace(/[_\-\s]*merged$/i, '')
    .replace(/[_\-]+/g, ' ')
    .trim();
  if (!stem) return `Batch ${fallbackIdx}`;
  return stem.replace(/\b\w/g, (ch) => ch.toUpperCase()).slice(0, 48);
}

export function getFeedbackBatchCounts(fb) {
  const pages = Array.isArray(fb?.pages) ? fb.pages : [];
  const subs = new Set();
  for (const p of pages) {
    const sid = String(p?.submission_id ?? '').trim() || String(p?.page_id ?? '').trim().replace(/-P\d+$/i, '');
    if (sid) subs.add(sid);
  }
  if (Array.isArray(fb?.submissions)) {
    for (const s of fb.submissions) {
      if (s?.submission_id) subs.add(String(s.submission_id).trim());
    }
  }
  return { pageCount: pages.length, studentCount: subs.size };
}

export function propToColor(prop) {
  // Colorblind-safe diverging-to-sequential ramp (terracotta -> warm amber -> teal -> deep green)
  const p = Math.max(0, Math.min(1, Number(prop) || 0));
  if (p >= 0.999) return { bg: '#0f766e', fg: '#ffffff' };
  if (p >= 0.75) return { bg: '#2a9d8f', fg: '#ffffff' };
  if (p >= 0.5) return { bg: '#e9c46a', fg: '#1e293b' };
  if (p >= 0.25) return { bg: '#f4a261', fg: '#1e293b' };
  return { bg: '#d66853', fg: '#ffffff' };
}

export function fmtPct(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return `${Math.round(n * (n <= 1.001 && n >= 0 ? 100 : 1))}%`;
}

export function fmtStat(val, digits = 2) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return Number(n.toFixed(digits)).toString();
}

export function formatTracksOverall(rIt) {
  if (rIt === null || rIt === undefined || rIt === '') return '—';
  const n = Number(rIt);
  if (!Number.isFinite(n)) return '—';
  const rawRounded = Math.round(n * 100) / 100;
  const rounded = rawRounded === 0 ? 0 : rawRounded;
  const abs = Math.abs(rounded);
  let numStr;
  if (abs >= 1) {
    numStr = rounded.toFixed(1);
  } else {
    const fixed = abs.toFixed(2);
    const noLead = fixed.startsWith('0.') ? fixed.slice(1) : fixed;
    numStr = (rounded < 0 ? '-' : '') + noLead;
  }
  const label = rounded >= 0.30 ? 'Strong' : (rounded >= 0 ? 'Mixed' : 'Check item');
  return `${label} (${numStr})`;
}

export function parseRosterText(rawText) {
  const lines = String(rawText ?? '').split(/\r?\n/);
  const HEADER_RE = /^(?:student\s*name|full\s*name|name|student|learner|last\s*,\s*first|first\s+last)$/i;
  const seen = new Set();
  const out = [];

  for (let rawLine of lines) {
    let line = rawLine.trim();
    if (!line) continue;

    let name = '';
    if (line.includes('\t')) {
      const cols = line.split('\t').map((c) => c.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
      if (cols.length >= 2) {
        name = `${cols[0]} ${cols[1]}`;
      } else if (cols.length === 1) {
        name = cols[0];
      }
    } else if (line.includes(',')) {
      const cols = line.split(',').map((c) => c.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
      if (cols.length === 2 && !cols[0].includes(' ') && !cols[1].includes(' ')) {
        // Handle "Last, First" -> "First Last"
        name = `${cols[1]} ${cols[0]}`;
      } else if (cols.length >= 1) {
        name = cols[0];
      }
    } else {
      name = line.replace(/^["']|["']$/g, '').trim();
    }

    name = name.replace(/\s+/g, ' ').trim();
    if (!name || HEADER_RE.test(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

export function getFuzzyRosterMatches(query, rosterList) {
  const q = String(query ?? '').trim().toLowerCase();
  const list = Array.isArray(rosterList) ? rosterList : [];
  if (!q) return list.slice(0, 8);
  const scored = [];
  for (const name of list) {
    const low = name.toLowerCase();
    const words = low.split(/\s+/);
    let score = -1;
    if (low === q) score = 100;
    else if (low.startsWith(q)) score = 90;
    else if (words.some((w) => w.startsWith(q))) score = 75;
    else if (low.includes(q)) score = 50;
    if (score >= 0) scored.push({ name, score });
  }
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return scored.slice(0, 8).map((s) => s.name);
}

/**
 * Assign a student name to a submission ID with strict 1-to-1 uniqueness.
 * If another submission already holds that name (case-insensitive), it is cleared.
 */
export function assignNameInMap(map, subId, rawName) {
  const sid = String(subId ?? '').trim();
  const name = String(rawName ?? '').trim();
  if (!sid || !name) return false;
  const targetLow = name.toLowerCase();
  for (const [otherSid, otherName] of Array.from(map.entries())) {
    if (otherSid !== sid && String(otherName).toLowerCase() === targetLow) {
      map.delete(otherSid);
    }
  }
  map.set(sid, name);
  return true;
}

/**
 * Remove the assigned student name for a single submission ID.
 */
export function unassignNameInMap(map, subId) {
  return map.delete(String(subId ?? '').trim());
}

/**
 * Clear all assigned student names (and optional crop mode map).
 */
export function clearNameMap(assignedMap, cropModeMap = null) {
  assignedMap.clear();
  if (cropModeMap) cropModeMap.clear();
}

/**
 * Normalize a POST /summarize response payload into a consistent shape
 * matching the live backend schema (overall_summary, batch_summaries,
 * problem_summaries, grouping.clusters, grouping.heatmap).
 */
export function normalizeSummaryPayload(summary) {
  const src = summary && typeof summary === 'object' ? summary : {};
  const overall = src.overall_summary || src.overall || src.stats || {};
  const ts = overall.total_score_stats || {};
  const batchSummaries = Array.isArray(src.batch_summaries)
    ? src.batch_summaries
    : (Array.isArray(src.batches) ? src.batches : []);
  const problemSummaries = Array.isArray(src.problem_summaries)
    ? src.problem_summaries
    : (Array.isArray(src.items) ? src.items : (Array.isArray(src.problems) ? src.problems : []));
  const grouping = src.grouping && typeof src.grouping === 'object' ? src.grouping : {};
  const clusters = Array.isArray(grouping.clusters)
    ? grouping.clusters
    : (Array.isArray(src.student_groups) ? src.student_groups : (Array.isArray(src.groups) ? src.groups : []));
  const rawHm = grouping.heatmap && typeof grouping.heatmap === 'object' ? grouping.heatmap : null;
  const heatmap = rawHm && Array.isArray(rawHm.student_ids) && Array.isArray(rawHm.problem_labels) && Array.isArray(rawHm.values)
    ? {
        student_ids: rawHm.student_ids,
        problem_labels: rawHm.problem_labels,
        values: rawHm.values,
        cluster_ids: Array.isArray(rawHm.cluster_ids) ? rawHm.cluster_ids : [],
        total_scores: Array.isArray(rawHm.total_scores) ? rawHm.total_scores : [],
      }
    : null;
  return {
    schema_version: String(src.schema_version ?? '1.0'),
    batch_labels: Array.isArray(src.batch_labels) ? src.batch_labels : [],
    problem_labels: Array.isArray(src.problem_labels) ? src.problem_labels : [],
    overall: {
      n_students: Number(overall.n_students ?? overall.student_count ?? overall.n ?? 0),
      n_review_flagged: Number(overall.n_review_flagged ?? overall.flagged_count ?? overall.needs_review_count ?? 0),
      max_possible: ts.max_possible !== undefined && ts.max_possible !== null ? Number(ts.max_possible) : null,
      mean: ts.mean !== undefined && ts.mean !== null ? Number(ts.mean) : (overall.mean_score ?? overall.mean ?? null),
      median: ts.median !== undefined && ts.median !== null ? Number(ts.median) : (overall.median_score ?? overall.median ?? null),
      q1: ts.q1 !== undefined && ts.q1 !== null ? Number(ts.q1) : (overall.q1 ?? null),
      q3: ts.q3 !== undefined && ts.q3 !== null ? Number(ts.q3) : (overall.q3 ?? null),
      iqr: ts.iqr !== undefined && ts.iqr !== null ? Number(ts.iqr) : (overall.iqr ?? null),
      sd: ts.sd !== undefined && ts.sd !== null ? Number(ts.sd) : (overall.sd_score ?? overall.sd ?? overall.std_dev ?? null),
    },
    batchSummaries,
    problemSummaries: problemSummaries.map((item) => ({
      ...item,
      problem_label: String(item.problem_label ?? item.label ?? item.problem ?? 'Problem'),
      max_points: Number(item.max_points ?? item.points_max ?? 1) || 1,
      tracks_overall_raw: item.corrected_item_total_correlation ?? item.r_it ?? item.corrected_item_total_r ?? null,
    })),
    clusters,
    heatmap,
    recommendations: Array.isArray(src.instructional_recommendations) ? src.instructional_recommendations : [],
    ai_status: String(src.ai_status ?? ''),
  };
}

/**
 * Assign a typed or matched student name directly on a Match Names card.
 * If an unassigned fuzzy match exists in `roster`, selects the top match;
 * otherwise assigns the typed text directly and appends it to the returned
 * roster copy (deduplicated case-insensitively).
 */
export function assignDirectOrMatchedName(roster, assignedMap, subId, rawInput) {
  const sid = String(subId ?? '').trim();
  const typed = String(rawInput ?? '').trim();
  if (!sid || !typed) {
    return { assignedName: null, addedToRoster: false, nextRoster: Array.isArray(roster) ? roster.slice() : [] };
  }
  const currentRoster = Array.isArray(roster) ? roster.slice() : [];
  const assignedSet = new Set(Array.from(assignedMap.values()).map((n) => String(n).toLowerCase()));
  const pool = currentRoster.filter((n) => !assignedSet.has(String(n).toLowerCase()));
  const topMatch = getFuzzyRosterMatches(typed, pool)[0];
  const existingExact = currentRoster.find((n) => String(n).toLowerCase() === typed.toLowerCase());
  const chosen = topMatch || existingExact || typed;

  let addedToRoster = false;
  const chosenLow = chosen.toLowerCase();
  if (!currentRoster.some((n) => String(n).toLowerCase() === chosenLow)) {
    currentRoster.push(chosen);
    addedToRoster = true;
  }
  assignNameInMap(assignedMap, sid, chosen);
  return { assignedName: chosen, addedToRoster, nextRoster: currentRoster };
}


/**
 * Parse and validate a saved OCR JSON payload (ocr_pages_*.json or bare array).
 * Never throws: returns { ok: true, pages, pageCount, submissionIds, studentCount }
 * or { ok: false, error }.
 */
export function parseSavedOcrJson(rawText) {
  const text = String(rawText ?? '').trim();
  if (!text) {
    return { ok: false, error: 'The selected file is empty.' };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${err?.message || 'could not parse file.'}` };
  }

  const rawPages = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.ocr_pages)
      ? parsed.ocr_pages
      : Array.isArray(parsed?.pages)
        ? parsed.pages
        : null;

  if (!rawPages || rawPages.length === 0) {
    return {
      ok: false,
      error: 'Expected a JSON array of pages or an object with a non-empty ocr_pages array.',
    };
  }

  const normalizedPages = [];
  const subSet = new Set();

  for (let i = 0; i < rawPages.length; i += 1) {
    const item = rawPages[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: `Page entry #${i + 1} is not a valid object.` };
    }
    const pageId = String(item.page_id ?? item.page_id_detected ?? '').trim();
    let subId = String(item.submission_id ?? '').trim();
    if (!subId && pageId) {
      subId = pageId.replace(/-P\d+$/i, '') || pageId;
    }
    if (subId) {
      subSet.add(subId);
    }
    const copy = subId && !item.submission_id ? { ...item, submission_id: subId } : { ...item };
    if (pageId && !copy.page_id) {
      copy.page_id = pageId;
    }
    normalizedPages.push(copy);
  }

  const submissionIds = Array.from(subSet);
  return {
    ok: true,
    pages: normalizedPages,
    pageCount: normalizedPages.length,
    submissionIds,
    studentCount: submissionIds.length,
  };
}


/**
 * Validate and parse a rubric.json payload without throwing.
 * Accepts { problems: [...] }, { rubrics: { ... } }, or a bare array of problems.
 * Returns { ok: true, data, problemCount } or { ok: false, error }.
 */
export function validateAndParseRubricJson(rawText) {
  const text = String(rawText ?? '').trim();
  if (!text) {
    return { ok: false, error: 'Rubric JSON file is empty.' };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: `Invalid rubric JSON: ${err?.message || 'could not parse file.'}` };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Rubric JSON must be an object or array of problems.' };
  }
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return { ok: false, error: 'Rubric array has no problems.' };
    return { ok: true, data: parsed, problemCount: parsed.length };
  }
  if (Array.isArray(parsed.problems)) {
    if (parsed.problems.length === 0) return { ok: false, error: 'Rubric "problems" array is empty.' };
    return { ok: true, data: parsed, problemCount: parsed.problems.length };
  }
  if (parsed.rubrics && typeof parsed.rubrics === 'object' && !Array.isArray(parsed.rubrics)) {
    const count = Object.keys(parsed.rubrics).length;
    if (count === 0) return { ok: false, error: 'Rubric "rubrics" map is empty.' };
    return { ok: true, data: parsed, problemCount: count };
  }
  if (parsed.problems && typeof parsed.problems === 'object' && !Array.isArray(parsed.problems)) {
    const count = Object.keys(parsed.problems).length;
    if (count === 0) return { ok: false, error: 'Rubric "problems" map is empty.' };
    return { ok: true, data: parsed, problemCount: count };
  }
  return { ok: false, error: 'Rubric JSON must include a "problems" or "rubrics" field.' };
}


export const UNSUPPORTED_API_RUBRIC_FIELDS = Object.freeze([
  'numeric_tolerance',
  'unit_penalty_ratio',
  'grading_mode',
]);

/**
 * Return a shallow-cloned rubric map with unsupported UI/snapshot fields stripped
 * so payloads sent to strict backend ProblemRubric (extra="forbid") never 422/500.
 */
export function stripUnsupportedRubricFieldsForApi(rubricMap) {
  if (!rubricMap || typeof rubricMap !== 'object' || Array.isArray(rubricMap)) {
    return rubricMap;
  }
  const cleaned = {};
  for (const [key, entry] of Object.entries(rubricMap)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      cleaned[key] = entry;
      continue;
    }
    const copy = { ...entry };
    for (const badKey of UNSUPPORTED_API_RUBRIC_FIELDS) {
      delete copy[badKey];
    }
    cleaned[key] = copy;
  }
  return cleaned;
}
