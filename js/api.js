// TALLY Privacy Bridge v32 — API settings, Cloud Run HTTP helpers & OCR checkpointing.

import {
  API_KEY_SESSION_KEY,
  API_URL_STORAGE_KEY,
  OCR_CHECKPOINT_KEY,
  OCR_CHECKPOINT_LS_KEY,
  OCR_CHECKPOINT_STORE,
  RC_STATE_STORAGE_KEY,
  els,
  hooks,
  liveState,
  rcState,
  state,
} from './state.js';
import { openCheckpointDb, sanitizePageForCheckpoint, tallySet, trimTrailingSlash } from './utils.js';

export function initApiSettings() {
  try {
    const savedUrl = localStorage.getItem(API_URL_STORAGE_KEY) || '';
    const savedKey = sessionStorage.getItem(API_KEY_SESSION_KEY) || '';
    els.apiBaseUrl.value = savedUrl;
    els.apiAccessKey.value = savedKey;
  } catch {
    // Storage may be disabled in strict privacy contexts
  }
}

export function setApiStatus(text, kind) {
  els.apiStatusPill.textContent = text;
  els.apiStatusPill.classList.remove('hidden', 'is-ok', 'is-error');
  if (kind === 'ok') els.apiStatusPill.classList.add('is-ok');
  if (kind === 'error') els.apiStatusPill.classList.add('is-error');
}

export async function testApiConnection() {
  const baseUrl = trimTrailingSlash(els.apiBaseUrl.value);
  els.apiBaseUrl.value = baseUrl;
  if (!baseUrl) {
    setApiStatus('Enter an API Base URL first.', 'error');
    return;
  }

  try {
    localStorage.setItem(API_URL_STORAGE_KEY, baseUrl);
  } catch {
    // Ignore storage errors
  }

  const headers = {};
  const key = els.apiAccessKey.value.trim();
  if (key) headers['X-Tally-Key'] = key;

  setApiStatus('Testing…', '');
  tallySet('thinking', 'Checking the server connection…');
  els.apiTestBtn.disabled = true;

  try {
    const resp = await fetch(`${baseUrl}/health`, { method: 'GET', headers });
    const bodyText = await resp.text();
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}: ${bodyText.slice(0, 120)}`);
    }
    let data = {};
    try {
      data = JSON.parse(bodyText);
    } catch {
      data = {};
    }
    const backends = Array.isArray(data.backends)
      ? data.backends.join(', ')
      : typeof data.active_backends === 'object' && data.active_backends !== null
        ? Object.keys(data.active_backends).filter((k) => data.active_backends[k]).join(', ')
        : Array.isArray(data.active_backends)
          ? data.active_backends.join(', ')
          : 'ok';
    const authLabel = data.auth_enabled === true ? 'auth: on' : data.auth_enabled === false ? 'auth: off' : '';
    const summary = authLabel ? `OK · ${backends} · ${authLabel}` : `OK · ${backends}`;
    setApiStatus(summary, 'ok');
    tallySet('happy', 'Connected! Everything looks healthy.');
  } catch (err) {
    setApiStatus(`Error: ${err.message}`, 'error');
    tallySet('oops', 'Couldn’t reach that server — check the URL and key.');
  } finally {
    els.apiTestBtn.disabled = false;
  }
}

export function saveReviewStateToStorage() {
  try {
    const payload = {
      version: 1,
      updated_at: new Date().toISOString(),
      activeProblemKey: rcState.activeProblemKey,
      clusterEdits: rcState.clusterEdits,
      studentOverrides: rcState.studentOverrides,
    };
    localStorage.setItem(RC_STATE_STORAGE_KEY, JSON.stringify(payload));
    els.rcAutosaveStatus.textContent = `Saved locally at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch {
    els.rcAutosaveStatus.textContent = 'Autosave unavailable in this browser context';
  }
  hooks.onReviewStateSaved();
}

export function loadReviewStateFromStorage() {
  try {
    const raw = localStorage.getItem(RC_STATE_STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (data && typeof data === 'object') {
      if (data.clusterEdits && typeof data.clusterEdits === 'object') {
        rcState.clusterEdits = data.clusterEdits;
      }
      if (data.studentOverrides && typeof data.studentOverrides === 'object') {
        rcState.studentOverrides = data.studentOverrides;
      }
      if (typeof data.activeProblemKey === 'string') {
        rcState.activeProblemKey = data.activeProblemKey;
      }
    }
  } catch {
    // Ignore malformed saved state
  }
}

export async function saveOcrCheckpoint(totalPages, orderedResults) {
  const safePages = [];
  const completedIndices = [];
  for (let i = 0; i < orderedResults.length; i += 1) {
    if (orderedResults[i]) {
      completedIndices.push(i);
      safePages.push(sanitizePageForCheckpoint(orderedResults[i], i));
    }
  }
  const payload = {
    version: 1,
    saved_at: new Date().toISOString(),
    file_stem: String(state.fileStem || 'document'),
    total_pages: totalPages,
    completed_indices: completedIndices,
    pages: safePages,
  };

  try {
    const db = await openCheckpointDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(OCR_CHECKPOINT_STORE, 'readwrite');
      tx.objectStore(OCR_CHECKPOINT_STORE).put(payload, OCR_CHECKPOINT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    try {
      localStorage.setItem(OCR_CHECKPOINT_LS_KEY, JSON.stringify(payload));
    } catch {
      // Graceful quota-exceeded fallback: keep checkpoint in memory only
    }
  }
  liveState.savedCheckpoint = payload;
  updateOcrCheckpointBanner();
}

export async function loadOcrCheckpoint() {
  try {
    const db = await openCheckpointDb();
    const rec = await new Promise((resolve, reject) => {
      const tx = db.transaction(OCR_CHECKPOINT_STORE, 'readonly');
      const r = tx.objectStore(OCR_CHECKPOINT_STORE).get(OCR_CHECKPOINT_KEY);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    });
    db.close();
    if (rec && Array.isArray(rec.pages)) {
      liveState.savedCheckpoint = rec;
      return rec;
    }
  } catch {
    // Fallback to localStorage below
  }
  try {
    const raw = localStorage.getItem(OCR_CHECKPOINT_LS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.pages)) {
        liveState.savedCheckpoint = parsed;
        return parsed;
      }
    }
  } catch {}
  return null;
}

export async function clearOcrCheckpoint() {
  liveState.savedCheckpoint = null;
  try {
    const db = await openCheckpointDb();
    await new Promise((resolve) => {
      const tx = db.transaction(OCR_CHECKPOINT_STORE, 'readwrite');
      tx.objectStore(OCR_CHECKPOINT_STORE).delete(OCR_CHECKPOINT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {}
  try {
    localStorage.removeItem(OCR_CHECKPOINT_LS_KEY);
  } catch {}
  updateOcrCheckpointBanner();
}

export function updateOcrCheckpointBanner() {
  if (!els.ocrCheckpointBanner || !els.ocrCheckpointTitle || !els.ocrCheckpointText) return;
  const cp = liveState.savedCheckpoint;
  const count = cp && Array.isArray(cp.pages) ? cp.pages.length : 0;
  const total = cp ? Number(cp.total_pages) || count : 0;
  const show = Boolean(count > 0 && !liveState.ocrRunning);
  els.ocrCheckpointBanner.classList.toggle('hidden', !show);
  if (show) {
    els.ocrCheckpointTitle.textContent = `Saved OCR checkpoint: ${count} of ${total} anonymous page${total === 1 ? '' : 's'}`;
    els.ocrCheckpointText.textContent = `Sanitized SUB-xxxx JSON only (zero student names saved) · ${cp.saved_at ? new Date(cp.saved_at).toLocaleTimeString() : 'saved locally'}`;
    if (els.ocrResumeBtn) {
      const canResume = liveState.sanitizedPages.length > 0 && liveState.sanitizedPages.length === total && count < total;
      els.ocrResumeBtn.disabled = !canResume;
    }
  }
}

export function getApiConfig() {
  const baseUrl = trimTrailingSlash(els.apiBaseUrl.value);
  els.apiBaseUrl.value = baseUrl;
  const apiKey = els.apiAccessKey.value.trim();
  return { baseUrl, apiKey };
}

export function buildApiHeaders(includeJsonContentType = false) {
  const { apiKey } = getApiConfig();
  const headers = {};
  if (apiKey) headers['X-Tally-Key'] = apiKey;
  if (includeJsonContentType) headers['Content-Type'] = 'application/json';
  return headers;
}

export function formatApiError(err, status = 0, bodyText = '') {
  if (err && err.name === 'AbortError') {
    return 'Stopped by teacher before finishing.';
  }
  if (status === 401 || status === 403) {
    return 'API key missing or rejected — check Advanced → API Settings.';
  }
  if (status >= 400) {
    let detail = '';
    try {
      const parsed = JSON.parse(bodyText);
      detail = parsed.detail || parsed.error || parsed.message || '';
    } catch {
      detail = bodyText.slice(0, 160);
    }
    return detail ? `Server returned HTTP ${status}: ${detail}` : `Server returned HTTP ${status}.`;
  }
  if (err instanceof TypeError) {
    return 'Couldn’t reach the server — check your connection, API Base URL, and CORS settings in Advanced.';
  }
  return err?.message || 'Unexpected request error.';
}
