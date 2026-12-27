// TALLY Privacy Bridge v35.1 — Live Cloud Run workflow (/ocr-page, /regrade, /cluster, /generate-rubric).

import { getGradingStylePromptNote } from './triage.js';
import { beginMode, getActivityLog, logModeEvent } from './mode-indicator.js';
import { buildSafeSnapshotPackage, parseSnapshotZip } from './snapshot.js';
import {
  sumState,
  teacherPrefsState,
  API_URL_STORAGE_KEY,
  BLANK_PDF_MAX_HEIGHT,
  EXPORT_DPI,
  EXPORT_JPEG_QUALITY,
  MAX_BLANK_PDF_PAGES,
  OCR_BATCH_SIZE,
  OCR_CONCURRENCY,
  OCR_MAX_RETRIES,
  els,
  fbState,
  hooks,
  liveState,
  rawRubricMetaMap,
  rcState,
  state,
} from './state.js';
import {
  canvasToJpegBytes,
  getFileStem,
  getSubmissionKeyForOcrPage,
  normalizeRubricProblem,
  parseRetryAfterMs,
  renderRubricMathPreview,
  setGenericProgress,
  setProgress,
  parseSavedOcrJson,
  stripUnsupportedRubricFieldsForApi,
  validateAndParseRubricJson,
  showInlineError,
  showStatusBanner,
  tallySet,
  triggerDownload,
} from './utils.js';
import {
  buildApiHeaders,
  clearOcrCheckpoint,
  formatApiError,
  getApiConfig,
  saveOcrCheckpoint,
  updateOcrCheckpointBanner,
} from './api.js';
import { applyFeedbackDataToStep3, handleFbPdfSelected } from './pdf-export.js';
import { applyReviewClustersData, clearStaleReviewStateIfMismatch, renderRcClusters, renderRcProblemPills, updateRcButtons, updateRcProgressUI } from './review.js';
import { updateStep3InputsVisibility } from './redaction.js';

export const OCR_BASE_BACKOFF_MS = 1000;

/**
 * Pure helper: returns true when a valid rubric is already loaded (e.g. from Step 1 upload),
 * so Gemini rubric generation should be skipped.
 */
export function shouldSkipRubricDraft(rubricState) {
  return Boolean(rubricState && Array.isArray(rubricState.problems) && rubricState.problems.length > 0);
}

export function sleepWithSignal(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      const e = new Error('Aborted');
      e.name = 'AbortError';
      reject(e);
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const e = new Error('Aborted');
      e.name = 'AbortError';
      reject(e);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function fetchOcrPageWithRetry(url, form, signal) {
  const endMode = beginMode('ai', 'OCR on anonymized page (no names)');
  try {
  const retryableStatuses = new Set([429, 502, 503, 504]);
  for (let attempt = 0; attempt <= OCR_MAX_RETRIES; attempt += 1) {
    let resp;
    try {
      resp = await fetch(url, {
        method: 'POST',
        headers: buildApiHeaders(false),
        body: form,
        signal,
      });
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      if (attempt < OCR_MAX_RETRIES) {
        const delay = OCR_BASE_BACKOFF_MS * (2 ** attempt) + Math.floor(Math.random() * 250);
        await sleepWithSignal(delay, signal);
        continue;
      }
      throw err;
    }

    if (resp.ok || !retryableStatuses.has(resp.status) || attempt >= OCR_MAX_RETRIES) {
      return resp;
    }

    const retryAfterMs = parseRetryAfterMs(resp.headers.get('Retry-After'));
    const delay = retryAfterMs ?? (OCR_BASE_BACKOFF_MS * (2 ** attempt) + Math.floor(Math.random() * 250));
    await sleepWithSignal(delay, signal);
  }
  throw new Error('Max retries exceeded for /ocr-page');
  } finally { endMode(); }
}

export const BLANK_PDF_TARGET_WIDTH = 1400;

export const BLANK_PDF_JPEG_QUALITY = 0.88;

export function setOcrProgress(current, total, label) {
  const pct = total > 0 ? Math.round((current / total) * 100) : 0;
  els.ocrProgressLabel.textContent = label;
  els.ocrProgressPercent.textContent = `${pct}%`;
  els.ocrProgressTrack.setAttribute('aria-valuenow', String(pct));
  els.ocrProgressFill.style.width = `${pct}%`;
}

export function countUniqueOcrStudents(ocrPages = liveState.ocrPages) {
  const list = Array.isArray(ocrPages) ? ocrPages : [];
  const ids = new Set();
  for (const p of list) {
    const direct = String(p?.submission_id ?? '').trim();
    if (direct) {
      ids.add(direct);
      continue;
    }
    const pid = String(p?.page_id ?? '').trim();
    if (pid) ids.add(pid.replace(/-P\d+$/i, '') || pid);
  }
  return ids.size;
}

export function shouldShowClusterButtons(studentCount) {
  return Number(studentCount) >= 5;
}

export function buildStepCollapseSummary(kind, meta = {}) {
  if (kind === 's1-redact') {
    const pages = Number(meta.pages) || 0;
    return `Names redacted · ${pages} page${pages === 1 ? '' : 's'} prepared (click to adjust)`;
  }
  if (kind === 's1-optional') {
    const fileName = String(meta.fileName ?? '').trim();
    if (meta.isRubric && fileName) return `Rubric loaded · ${fileName} (click to change)`;
    if (fileName) return `Blank quiz attached · ${fileName} (click to change)`;
    return 'Skips or improves rubric drafting';
  }
  if (kind === 's2-rubric') {
    const count = Number(meta.problems) || 0;
    return `Rubric & settings applied · ${count} problem${count === 1 ? '' : 's'} (click to adjust)`;
  }
  return '';
}

export function buildGradedCompleteMessages(pageCount, uniqueStudentCount) {
  const p = Number(pageCount) || 0;
  const pLabel = `${p} page${p === 1 ? '' : 's'}`;
  if (shouldShowClusterButtons(uniqueStudentCount)) {
    return {
      banner: `Graded all ${pLabel}! Save Results in Step 3 right away, or click Group Similar Answers → to review faster.`,
      tally: 'Graded all pages! Want me to group similar answers so you can review faster?',
    };
  }
  return {
    banner: `Graded all ${pLabel}! Your results are ready to review — Step 4 summary is pre-loaded.`,
    tally: `Graded all ${pLabel}! Your results are ready to review — Step 4 summary is pre-loaded.`,
  };
}

export function collapseStep2SetupPanels(problemCount = null) {
  if (els.s2PrefsDetails) els.s2PrefsDetails.open = false;
  if (els.s2RubricDetails) els.s2RubricDetails.open = false;
  if (els.s2RubricSummaryLine) {
    const count = problemCount ?? (Array.isArray(liveState.rubric?.problems) ? liveState.rubric.problems.length : 0);
    els.s2RubricSummaryLine.textContent = buildStepCollapseSummary('s2-rubric', { problems: count });
  }
}

export function updateLiveControls() {
  const hasSanitized = liveState.sanitizedPages.length > 0;
  const hasOcr = liveState.ocrPages.length > 0;
  const hasRubric = Boolean(liveState.rubric && Array.isArray(liveState.rubric.problems) && liveState.rubric.problems.length > 0);
  const busy = liveState.isDraftingRubric || liveState.isRegrading || liveState.isClustering || liveState.isGradingAll;
  const showCluster = shouldShowClusterButtons(countUniqueOcrStudents(liveState.ocrPages));

  els.ocrRunBtn.disabled = !hasSanitized || liveState.ocrRunning;
  els.ocrRunBtn.textContent = liveState.ocrRunning ? 'Reading…' : hasOcr ? 'Re-read Pages with Tally' : 'Send Pages to Tally →';
  els.ocrCancelBtn.classList.toggle('hidden', !liveState.ocrRunning);
  if (liveState.ocrRunning && !liveState.ocrPauseRequested) els.ocrCancelBtn.textContent = 'Pause / Stop';

  els.ocrDownloadBtn.disabled = !hasOcr;
  els.rcOcrChip.textContent = hasOcr
    ? `${liveState.ocrPages.length} OCR page${liveState.ocrPages.length === 1 ? '' : 's'} ready`
    : 'No OCR pages loaded';
  els.rcOcrChip.classList.toggle('is-ready', hasOcr);

  els.rubricAutodraftBtn.disabled = !hasOcr || busy;
  els.rubricDownloadBtn.disabled = !hasRubric;
  els.rubricDraftBtn.disabled = busy;
  els.rubricDraftBtn.textContent = liveState.isDraftingRubric ? 'Drafting…' : 'Draft Rubric with Tally';
  els.rubricRegradeBtn.disabled = !hasOcr || !hasRubric || busy;
  els.rubricRegradeBtn.textContent = liveState.isRegrading ? 'Regrading…' : 'Regrade (Zero AI)';
  const canCluster = hasOcr && hasRubric && showCluster && !busy;
  els.rubricClusterBtn.classList.toggle('hidden', !showCluster);
  els.rubricClusterBtn.disabled = !canCluster;
  els.rubricClusterBtn.textContent = liveState.isClustering ? 'Grouping…' : 'Group Open-Ended Responses';
  if (els.rcRunClusterBtn) {
    els.rcRunClusterBtn.classList.toggle('hidden', !showCluster);
    els.rcRunClusterBtn.disabled = !canCluster;
    els.rcRunClusterBtn.textContent = liveState.isClustering ? 'Grouping…' : 'Group Similar Answers →';
  }
  if (els.rcEmptyClusterBtn) {
    els.rcEmptyClusterBtn.classList.toggle('hidden', !showCluster);
    els.rcEmptyClusterBtn.disabled = !canCluster;
    els.rcEmptyClusterBtn.textContent = liveState.isClustering ? 'Grouping…' : 'Group Similar Answers →';
  }
  const hasGraded = Boolean(rcState.feedbackData || fbState.feedbackData);
  els.rubricGradeAllBtn.disabled = !hasOcr || !hasRubric || busy;
  els.rubricGradeAllBtn.textContent = liveState.isGradingAll
    ? 'Grading…'
    : (hasGraded ? 'Re-grade All Pages' : 'Grade All Pages →');
  els.rubricGradeAllBtn.classList.toggle('btn-primary', !hasGraded);
  els.rubricGradeAllBtn.classList.toggle('btn-secondary', hasGraded);
  if (els.rubricGoStep3Btn) {
    els.rubricGoStep3Btn.classList.toggle('hidden', !hasGraded);
    els.rubricGoStep3Btn.classList.toggle('btn-primary', hasGraded);
    els.rubricGoStep3Btn.classList.toggle('btn-secondary', !hasGraded);
  }
  if (els.gradeAllBarTitle) {
    els.gradeAllBarTitle.textContent = hasGraded
      ? 'Grading complete — re-grade or continue to Step 3'
      : 'Ready to grade?';
  }
  if (els.gradeAllBarHint) {
    els.gradeAllBarHint.textContent = hasGraded
      ? 'Adjust the rubric above to re-grade, review results below, or advance to Step 3.'
      : 'Runs zero-AI grading, then automatically groups any open-ended responses for review.';
  }

  if (hasRubric) {
    const count = liveState.rubric.problems.length;
    els.rubricStatusPill.textContent = `${count} problem${count === 1 ? '' : 's'}`;
    els.rubricStatusPill.classList.remove('hidden', 'is-error');
    els.rubricStatusPill.classList.add('is-ok');
  } else {
    els.rubricStatusPill.classList.add('hidden');
  }
}

export async function runLiveOcr(opts = {}) {
  if (liveState.ocrRunning || liveState.sanitizedPages.length === 0) return;

  const { baseUrl } = getApiConfig();
  if (!baseUrl) {
    showInlineError(els.ocrError, 'Enter your API Base URL in Advanced → API Settings first.');
    tallySet('eye-roll', 'Add your API Base URL under Advanced first.');
    return;
  }

  try {
    localStorage.setItem(API_URL_STORAGE_KEY, baseUrl);
  } catch {}

  const total = liveState.sanitizedPages.length;
  const totalBatches = Math.max(1, Math.ceil(total / OCR_BATCH_SIZE));
  const batchSuffix = (batchNum) => (totalBatches > 1 ? ` • Batch ${batchNum}/${totalBatches}` : '');
  const orderedResults = new Array(total);
  let preCompleted = 0;

  if (opts.resume && liveState.savedCheckpoint && Array.isArray(liveState.savedCheckpoint.pages)) {
    const cp = liveState.savedCheckpoint;
    const indices = Array.isArray(cp.completed_indices) ? cp.completed_indices : [];
    for (let k = 0; k < cp.pages.length; k += 1) {
      const idx = Number.isInteger(indices[k]) ? indices[k] : k;
      if (idx >= 0 && idx < total && cp.pages[k]) {
        orderedResults[idx] = cp.pages[k];
        preCompleted += 1;
      }
    }
  }

  // Automatically collapse the first-student redaction preview once Send to Tally is clicked
  if (els.firstStudentPreviewDetails) {
    els.firstStudentPreviewDetails.open = false;
  }

  liveState.ocrRunning = true;
  liveState.ocrPauseRequested = false;
  liveState.ocrAbortController = new AbortController();
  liveState.ocrPages = orderedResults.filter(Boolean);
  showInlineError(els.ocrError, '');
  showStatusBanner(els.ocrStatusBanner, els.ocrStatusText, '');
  els.ocrGoStep2Btn.classList.add('hidden');
  els.ocrProgressWrap.classList.remove('hidden');
  updateOcrCheckpointBanner();
  updateLiveControls();

  const workerCount = Math.min(OCR_CONCURRENCY, total);
  let completed = preCompleted;
  let reviewFlagCount = 0;
  let firstError = null;
  let currentBatchNum = 1;
  const signal = liveState.ocrAbortController.signal;

  setOcrProgress(
    completed,
    total,
    preCompleted > 0
      ? `Resuming at page ${completed + 1} of ${total}${batchSuffix(1)}`
      : `Page 0 of ${total}${batchSuffix(1)} (${workerCount} at a time)…`,
  );
  tallySet('focused', `Reading ${total - completed} remaining page${total - completed === 1 ? '' : 's'} in batches of ${OCR_BATCH_SIZE}…`);

  try {
    for (let batchIdx = 0; batchIdx < totalBatches; batchIdx += 1) {
      if (liveState.ocrPauseRequested || signal.aborted || firstError) break;
      currentBatchNum = batchIdx + 1;
      const bStart = batchIdx * OCR_BATCH_SIZE;
      const bEnd = Math.min(total, bStart + OCR_BATCH_SIZE);
      const pendingIndices = [];
      for (let i = bStart; i < bEnd; i += 1) {
        if (!orderedResults[i]) pendingIndices.push(i);
      }
      if (pendingIndices.length === 0) continue;

      let cursor = 0;
      let inFlight = 0;

      async function waveWorker() {
        while (true) {
          if (liveState.ocrPauseRequested || signal.aborted || firstError) return;
          const pos = cursor;
          cursor += 1;
          if (pos >= pendingIndices.length) return;

          const i = pendingIndices[pos];
          const p = liveState.sanitizedPages[i];
          inFlight += 1;
          setOcrProgress(
            completed,
            total,
            `Page ${completed} of ${total}${batchSuffix(currentBatchNum)} (${inFlight} active)…`,
          );

          const form = new FormData();
          form.append('file', p.jpegBlob, p.fileName);
          form.append('page_id', p.page_id);
          form.append('submission_id', p.submission_id);
          form.append('page_offset', String(p.page_offset));
          form.append('width_px', String(p.width_px));
          form.append('height_px', String(p.height_px));

          let resp;
          try {
            resp = await fetchOcrPageWithRetry(`${baseUrl}/ocr-page`, form, signal);
          } catch (err) {
            inFlight = Math.max(0, inFlight - 1);
            if (err && err.name === 'AbortError') return;
            firstError = firstError || new Error(formatApiError(err));
            return;
          }

          const bodyText = await resp.text();
          if (!resp.ok) {
            inFlight = Math.max(0, inFlight - 1);
            firstError = firstError || new Error(formatApiError(null, resp.status, bodyText));
            return;
          }

          let data;
          try {
            data = JSON.parse(bodyText);
          } catch {
            inFlight = Math.max(0, inFlight - 1);
            firstError = firstError || new Error(`Invalid JSON returned for ${p.page_id}.`);
            return;
          }

          const innerTr = data.page_transcription && typeof data.page_transcription === 'object' ? data.page_transcription : data;
          const detectedPageId = String(innerTr.page_id_detected ?? data.page_id_detected ?? '').trim();
          const resolvedPageId = detectedPageId || data.page_id || p.page_id;
          const derivedSubId = detectedPageId
            ? detectedPageId.replace(/-P\d+$/i, '')
            : (data.submission_id ?? p.submission_id);

          const normalizedPage = {
            ...data,
            sanitized_page_number: data.sanitized_page_number ?? i + 1,
            page_id: resolvedPageId,
            submission_id: derivedSubId,
            rendered_width_px: data.rendered_width_px ?? p.width_px,
            rendered_height_px: data.rendered_height_px ?? p.height_px,
          };
          orderedResults[i] = normalizedPage;
          inFlight = Math.max(0, inFlight - 1);
          completed += 1;
          liveState.ocrPages = orderedResults.filter(Boolean);
    const freshOcrIds = liveState.ocrPages.map((pg) => String(pg?.submission_id ?? '').trim()).filter(Boolean);
    if (clearStaleReviewStateIfMismatch(freshOcrIds)) {
      logModeEvent('local', 'Cleared stale review state from previous quiz (new submission IDs detected)');
    }

          const conf = Number(normalizedPage.ocr_confidence ?? normalizedPage.confidence ?? NaN);
          const flagged =
            Boolean(normalizedPage.needs_transcription_review) ||
            Boolean(normalizedPage.needs_human_review) ||
            (Number.isFinite(conf) && conf < 0.75);
          if (flagged) reviewFlagCount += 1;

          const labelText = `Page ${completed} of ${total}${batchSuffix(currentBatchNum)}`;
          setOcrProgress(completed, total, labelText);
          if (completed % 5 === 0) {
            saveOcrCheckpoint(total, orderedResults);
          }
          tallySet(completed % 2 === 0 ? 'focused' : 'thinking', labelText);
        }
      }

      const workers = [];
      for (let w = 0; w < Math.min(workerCount, pendingIndices.length); w += 1) {
        workers.push(waveWorker());
      }
      await Promise.all(workers);
      await saveOcrCheckpoint(total, orderedResults);
    }

    if (liveState.ocrPauseRequested) {
      await saveOcrCheckpoint(total, orderedResults);
      showStatusBanner(
        els.ocrStatusBanner,
        els.ocrStatusText,
        `Paused at ${completed} of ${total} pages. Anonymous checkpoint saved — click Resume saved OCR anytime.`,
        true,
      );
      tallySet('idle', `Paused at ${completed}/${total} pages — checkpoint saved!`);
      return;
    }

    if (firstError) {
      await saveOcrCheckpoint(total, orderedResults);
      throw firstError;
    }

    liveState.ocrPages = orderedResults.filter(Boolean);
    await clearOcrCheckpoint();
    setOcrProgress(total, total, `Finished reading ${total} page${total === 1 ? '' : 's'}${totalBatches > 1 ? ` • ${totalBatches} batches` : ''}.`);
    els.ocrGoStep2Btn.classList.remove('hidden');

    const hasRubricLoaded = shouldSkipRubricDraft(liveState.rubric);
    if (!hasRubricLoaded && liveState.sanitizedPages.length > 0) {
      showStatusBanner(
        els.ocrStatusBanner,
        els.ocrStatusText,
        `Read ${total} page${total === 1 ? '' : 's'}. Drafting starter rubric from your assignment…`,
        false,
      );
      tallySet('thinking', 'Drafting a starter rubric from your assignment…');
      const drafted = await autoDraftRubricFromPage1({ silentSwitch: true });
      if (drafted) {
        showStatusBanner(
          els.ocrStatusBanner,
          els.ocrStatusText,
          `Read ${total} page${total === 1 ? '' : 's'} and drafted a starter rubric! Tweak it in Step 2, then click Grade All Pages →.`,
          reviewFlagCount > 0,
        );
      } else {
        showStatusBanner(
          els.ocrStatusBanner,
          els.ocrStatusText,
          `Read ${total} page${total === 1 ? '' : 's'}. Couldn’t auto-draft a rubric — open Step 2 to upload your blank quiz or paste the prompt.`,
          true,
        );
      }
    } else if (reviewFlagCount > 0) {
      showStatusBanner(
        els.ocrStatusBanner,
        els.ocrStatusText,
        `Read ${total} page${total === 1 ? '' : 's'}. ${reviewFlagCount} page${reviewFlagCount === 1 ? '' : 's'} flagged for double-checking handwriting.`,
        true,
      );
      tallySet('confused', `Done! ${reviewFlagCount} page${reviewFlagCount === 1 ? '' : 's'} could use a quick handwriting check.`);
    } else {
      showStatusBanner(
        els.ocrStatusBanner,
        els.ocrStatusText,
        `Read ${total} page${total === 1 ? '' : 's'} cleanly! Head to Step 2 to grade or group responses.`,
        false,
      );
      tallySet('happy', `Read all ${total} pages cleanly! Ready for Step 2.`);
    }
  } catch (err) {
    if (err && err.name === 'AbortError') {
      await saveOcrCheckpoint(total, orderedResults);
      showStatusBanner(
        els.ocrStatusBanner,
        els.ocrStatusText,
        `Paused after reading ${liveState.ocrPages.length} of ${total} page${total === 1 ? '' : 's'}. Checkpoint saved.`,
        true,
      );
      tallySet('idle', 'Paused OCR — checkpoint saved so you can resume anytime.');
    } else {
      showInlineError(els.ocrError, `${err.message} (Saved ${completed} of ${total} pages in checkpoint.)`);
      tallySet('oops', 'Hit a snag — progress is saved so you can resume.');
    }
  } finally {
    liveState.ocrRunning = false;
    liveState.ocrPauseRequested = false;
    liveState.ocrAbortController = null;
    updateOcrCheckpointBanner();
    updateLiveControls();
  }
}

export function cancelLiveOcr() {
  liveState.ocrPauseRequested = true;
  if (els.ocrCancelBtn) els.ocrCancelBtn.textContent = 'Pausing…';
  tallySet('idle', 'Finishing in-flight pages and saving checkpoint…');
}

export function downloadOcrJson() {
  if (liveState.ocrPages.length === 0) return;
  const payload = {
    schema_version: '1.0',
    exported_at: new Date().toISOString(),
    page_count: liveState.ocrPages.length,
    ocr_pages: liveState.ocrPages,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, `ocr_pages_${state.fileStem || 'tally'}.json`);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function importOcrJsonFile(file) {
  if (!file) return;
  showInlineError(els.rubricError, '');
  try {
    const raw = JSON.parse(await file.text());
    const pages = Array.isArray(raw)
      ? raw
      : Array.isArray(raw?.ocr_pages)
        ? raw.ocr_pages
        : Array.isArray(raw?.pages)
          ? raw.pages
          : null;
    if (!pages || pages.length === 0) {
      throw new Error('Could not find an ocr_pages array in that JSON file.');
    }
    liveState.ocrPages = pages;
    showStatusBanner(
      els.rubricStatusBanner,
      els.rubricStatusText,
      `Loaded ${pages.length} OCR page${pages.length === 1 ? '' : 's'} from ${file.name}.`,
      false,
    );
    updateLiveControls();
    tallySet('happy', `Loaded ${pages.length} OCR pages — ready to regrade or cluster.`);
  } catch (err) {
    showInlineError(els.rubricError, `Could not load OCR JSON: ${err.message}`);
    tallySet('oops', 'That OCR JSON didn’t look quite right.');
  }
}

export function buildApiRubricPayload(rubricState = liveState.rubric) {
  const problems = Array.isArray(rubricState?.problems) ? rubricState.problems : [];
  const rubrics = {};

  problems.forEach((p, idx) => {
    const key = String(p.problem_id ?? idx + 1).trim() || String(idx + 1);
    const meta = rawRubricMetaMap.get(p);
    const rawKeys = meta ? meta.rawKeys : new Set();
    const base = meta ? { ...meta.rawObj } : {};

    // Start from the original raw backend ProblemRubric so valid fields like
    // checkpoints, table_targets, numeric_tolerance, unit_penalty_ratio stay verbatim.
    // ALWAYS strip forbidden extra keys (problem_id, UI-only aliases) because
    // ProblemRubric enforces extra="forbid" in api/main.py.
    const alwaysForbiddenKeys = [
      'problem_id',
      'id',
      'prompt',
      'expected_answer',
      'points',
      'label',
      'grading_mode',
      'numeric_tolerance',
      'unit_penalty_ratio',
      'max_points',
      'prompt_text',
      'problem_statement',
      'description',
      'title',
      'question',
      'target_latex',
      'answer_latex',
      'final_answer',
      'expected_latex',
      'answer',
      'tolerance',
      'mode',
    ];
    for (const k of alwaysForbiddenKeys) {
      delete base[k];
    }

    // Write canonical required Pydantic fields with latest teacher edits
    base.problem_text = String(p.prompt ?? base.problem_text ?? '').trim();
    base.canonical_latex = String(p.expected_answer ?? base.canonical_latex ?? '').trim();
    const parsedPts = Number(p.points ?? base.total_points ?? 1);
    base.total_points = Number.isFinite(parsedPts) ? parsedPts : 1;
    rubrics[key] = base;
  });

  return { rubrics: stripUnsupportedRubricFieldsForApi(rubrics) };
}

export function buildApiOcrPagesPayload(ocrPages = liveState.ocrPages) {
  const list = Array.isArray(ocrPages) ? ocrPages : [];
  const forbiddenInnerKeys = ['sanitized_page_number', 'page_id', 'submission_id', 'rendered_width_px', 'rendered_height_px'];

  return list.map((pageRaw, idx) => {
    const obj = pageRaw && typeof pageRaw === 'object' ? pageRaw : {};
    const hasNested = obj.page_transcription && typeof obj.page_transcription === 'object' && !Array.isArray(obj.page_transcription);
    const rawPageNum = Number(obj.sanitized_page_number ?? obj.page_number ?? idx + 1);
    const pageNum = Number.isFinite(rawPageNum) && rawPageNum > 0 ? Math.round(rawPageNum) : idx + 1;

    const trSource = hasNested ? obj.page_transcription : obj;
    const cleanTr = { ...trSource };
    for (const k of forbiddenInnerKeys) {
      delete cleanTr[k];
    }

    return {
      sanitized_page_number: pageNum,
      page_transcription: cleanTr,
    };
  });
}

export const CLUSTER_MIN_OCR_CONF = 0.85;

export const CLUSTER_DEFAULT_MODEL = 'gemini-3.5-flash-lite';

export function buildClusterRequestBody(ocrPages = liveState.ocrPages, rubricState = liveState.rubric) {
  return {
    ocr_pages: buildApiOcrPagesPayload(ocrPages),
    rubric: buildApiRubricPayload(rubricState),
    min_ocr_conf: CLUSTER_MIN_OCR_CONF,
    model: CLUSTER_DEFAULT_MODEL,
  };
}

export function normalizeRubricData(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Rubric JSON must be an object or array of problems.');
  }
  if (Array.isArray(raw)) {
    return { problems: raw.map((p, idx) => normalizeRubricProblem(p, idx)) };
  }
  if (raw.rubrics && typeof raw.rubrics === 'object' && !Array.isArray(raw.rubrics)) {
    const entries = Object.entries(raw.rubrics).map(([k, v], idx) => {
      const obj = v && typeof v === 'object' ? v : {};
      return normalizeRubricProblem(obj, idx, k);
    });
    return { problems: entries };
  }
  if (Array.isArray(raw.problems)) {
    return {
      ...raw,
      problems: raw.problems.map((p, idx) => normalizeRubricProblem(p, idx)),
    };
  }
  if (raw.problems && typeof raw.problems === 'object') {
    const entries = Object.entries(raw.problems).map(([k, v], idx) =>
      normalizeRubricProblem({ problem_id: k, ...(v && typeof v === 'object' ? v : {}) }, idx),
    );
    return { ...raw, problems: entries };
  }
  if (raw.rubric && typeof raw.rubric === 'object') {
    return normalizeRubricData(raw.rubric);
  }
  // Single ProblemRubric object returned directly by POST /generate-rubric
  if (
    raw.problem_text != null ||
    raw.problem_id != null ||
    raw.label != null ||
    raw.prompt != null ||
    raw.expected_answer != null ||
    raw.canonical_latex != null ||
    raw.checkpoints != null ||
    raw.total_points != null ||
    raw.max_points != null ||
    raw.points != null
  ) {
    return { problems: [normalizeRubricProblem(raw, 0)] };
  }
  throw new Error('Rubric JSON must include a "problems" or "rubrics" field.');
}

export function syncRawRubricTextarea() {
  if (!els.rubricRawTextarea) return;
  els.rubricRawTextarea.value = liveState.rubric
    ? JSON.stringify(liveState.rubric, null, 2)
    : '';
}

export function renderRubricEditor() {
  const problems = liveState.rubric?.problems ?? [];
  els.rubricProblemsContainer.innerHTML = '';

  if (problems.length === 0) {
    els.rubricEmpty.classList.remove('hidden');
    els.rubricFileName.textContent = liveState.rubricFileName || 'No rubric loaded';
    syncRawRubricTextarea();
    updateLiveControls();
    return;
  }

  els.rubricEmpty.classList.add('hidden');
  els.rubricFileName.textContent = liveState.rubricFileName || 'Unsaved rubric edits';

  problems.forEach((prob, idx) => {
    const card = document.createElement('div');
    card.className = 'rubric-problem-item';

    const head = document.createElement('div');
    head.className = 'rubric-problem-head';
    const title = document.createElement('span');
    title.className = 'rubric-problem-title';
    title.textContent = `${prob.label || `Problem ${prob.problem_id}`} (${prob.points} pt${Number(prob.points) === 1 ? '' : 's'})`;
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn btn-ghost btn-sm';
    removeBtn.textContent = 'Remove';
    removeBtn.addEventListener('click', () => {
      liveState.rubric.problems.splice(idx, 1);
      renderRubricEditor();
    });
    head.appendChild(title);
    head.appendChild(removeBtn);

    const grid = document.createElement('div');
    grid.className = 'rubric-problem-grid';

    const makeField = (labelText, inputEl, extraClass = '') => {
      const wrap = document.createElement('div');
      wrap.className = extraClass ? `rubric-field ${extraClass}` : 'rubric-field';
      const lbl = document.createElement('label');
      lbl.textContent = labelText;
      wrap.appendChild(lbl);
      wrap.appendChild(inputEl);
      return wrap;
    };

    const idInput = document.createElement('input');
    idInput.type = 'text';
    idInput.value = prob.problem_id;
    idInput.addEventListener('input', () => {
      prob.problem_id = idInput.value.trim();
      syncRawRubricTextarea();
    });

    const ptsInput = document.createElement('input');
    ptsInput.type = 'number';
    ptsInput.step = '0.5';
    ptsInput.min = '0';
    ptsInput.value = String(prob.points ?? 1);
    ptsInput.addEventListener('input', () => {
      const n = Number(ptsInput.value);
      prob.points = Number.isFinite(n) ? n : 0;
      title.textContent = `${prob.label || `Problem ${prob.problem_id}`} (${prob.points} pt${prob.points === 1 ? '' : 's'})`;
      syncRawRubricTextarea();
    });

    const modeSelect = document.createElement('select');
    const optCas = document.createElement('option');
    optCas.value = 'cas';
    optCas.textContent = 'Auto math check (cas)';
    const optManual = document.createElement('option');
    optManual.value = 'manual_review';
    optManual.textContent = 'Teacher review (manual_review)';
    modeSelect.appendChild(optCas);
    modeSelect.appendChild(optManual);
    modeSelect.value = prob.grading_mode === 'manual_review' ? 'manual_review' : 'cas';
    modeSelect.addEventListener('change', () => {
      prob.grading_mode = modeSelect.value;
      syncRawRubricTextarea();
    });

    const tolInput = document.createElement('input');
    tolInput.type = 'number';
    tolInput.step = '0.001';
    tolInput.min = '0';
    tolInput.value = String(prob.numeric_tolerance ?? 0.01);
    tolInput.addEventListener('input', () => {
      const n = Number(tolInput.value);
      prob.numeric_tolerance = Number.isFinite(n) ? n : 0;
      syncRawRubricTextarea();
    });

    const unitInput = document.createElement('input');
    unitInput.type = 'number';
    unitInput.step = '0.05';
    unitInput.min = '0';
    unitInput.max = '1';
    unitInput.value = String(prob.unit_penalty_ratio ?? 0.25);
    unitInput.addEventListener('input', () => {
      const n = Number(unitInput.value);
      prob.unit_penalty_ratio = Number.isFinite(n) ? n : 0;
      syncRawRubricTextarea();
    });

    const ansInput = document.createElement('input');
    ansInput.type = 'text';
    ansInput.placeholder = 'e.g. $5x - 4$ or 12 m';
    ansInput.value = prob.expected_answer ?? '';
    const ansPreview = document.createElement('div');
    ansPreview.className = 'rubric-math-preview';
    renderRubricMathPreview(ansPreview, prob.expected_answer);
    ansInput.addEventListener('input', () => {
      prob.expected_answer = ansInput.value;
      renderRubricMathPreview(ansPreview, ansInput.value);
      syncRawRubricTextarea();
    });

    const promptInput = document.createElement('input');
    promptInput.type = 'text';
    promptInput.placeholder = 'Optional question prompt (supports $LaTeX$)';
    promptInput.value = prob.prompt ?? '';
    promptInput.addEventListener('input', () => {
      prob.prompt = promptInput.value;
      syncRawRubricTextarea();
    });

    grid.appendChild(makeField('Problem ID', idInput));
    grid.appendChild(makeField('Points', ptsInput));
    grid.appendChild(makeField('Grading mode', modeSelect, 'rubric-problem-wide'));
    grid.appendChild(makeField('Numeric tolerance', tolInput));
    grid.appendChild(makeField('Unit penalty ratio', unitInput));
    const ansFieldWrap = makeField('Expected answer', ansInput, 'rubric-problem-wide');
    const inlineAnsPreview = document.createElement('div');
    inlineAnsPreview.className = 'rubric-math-preview rubric-inline-math-preview';
    renderRubricMathPreview(inlineAnsPreview, prob.expected_answer);
    ansInput.addEventListener('input', () => {
      renderRubricMathPreview(inlineAnsPreview, ansInput.value);
    });
    ansFieldWrap.appendChild(inlineAnsPreview);
    grid.appendChild(ansFieldWrap);

    const ansPreviewWrap = document.createElement('div');
    ansPreviewWrap.className = 'rubric-field rubric-problem-full';
    const previewLbl = document.createElement('label');
    previewLbl.textContent = 'Target math preview';
    ansPreviewWrap.appendChild(previewLbl);
    ansPreviewWrap.appendChild(ansPreview);
    grid.appendChild(ansPreviewWrap);

    grid.appendChild(makeField('Prompt / question note', promptInput, 'rubric-problem-full'));

    card.appendChild(head);
    card.appendChild(grid);
    els.rubricProblemsContainer.appendChild(card);
  });

  syncRawRubricTextarea();
  updateLiveControls();
}

export function addBlankRubricProblem() {
  if (!liveState.rubric) {
    liveState.rubric = { problems: [] };
  }
  const nextNum = liveState.rubric.problems.length + 1;
  liveState.rubric.problems.push(
    normalizeRubricProblem(
      {
        problem_id: String(nextNum),
        label: `Problem ${nextNum}`,
        prompt: '',
        expected_answer: '',
        points: 1,
        numeric_tolerance: 0.01,
        unit_penalty_ratio: 0.25,
        grading_mode: 'cas',
      },
      nextNum - 1,
    ),
  );
  liveState.rubricFileName = liveState.rubricFileName || 'rubric.json';
  renderRubricEditor();
}

export async function loadRubricFile(file) {
  if (!file) return;
  showInlineError(els.rubricError, '');
  try {
    const text = await file.text();
    const res = validateAndParseRubricJson(text);
    if (!res.ok) {
      throw new Error(res.error);
    }
    liveState.rubric = normalizeRubricData(res.data);
    liveState.rubricFileName = file.name;
    renderRubricEditor();
    logModeEvent('local', `Imported rubric JSON (${liveState.rubric.problems.length} problem${liveState.rubric.problems.length === 1 ? '' : 's'}) locally`);
    showStatusBanner(
      els.rubricStatusBanner,
      els.rubricStatusText,
      `Loaded ${liveState.rubric.problems.length} problem${liveState.rubric.problems.length === 1 ? '' : 's'} from ${file.name}.`,
      false,
    );
    tallySet('happy', 'Rubric loaded! Ready to regrade or group responses.');
    if (typeof hooks.syncNextStep === 'function') hooks.syncNextStep();
  } catch (err) {
    showInlineError(els.rubricError, `Could not load rubric JSON: ${err.message}`);
    tallySet('oops', 'Couldn’t read that rubric file — check the JSON format.');
  }
}

/**
 * Pure helper: builds the authoritative exportable rubric object from current
 * UI state and optional raw JSON textarea text (if the user edited raw JSON
 * directly before clicking Export without pressing "Apply JSON").
 * Preserves all user edits (checkpoints, points, answers, descriptions).
 */
export function buildExportableRubricState(rubricState = liveState.rubric, rawTextareaValue = '') {
  const rawText = String(rawTextareaValue ?? '').trim();
  const baseStr = rubricState ? JSON.stringify(rubricState, null, 2).trim() : '';

  let sourceRubric = rubricState;
  let usedRawTextarea = false;

  if (rawText && rawText !== baseStr) {
    const res = validateAndParseRubricJson(rawText);
    if (!res.ok) {
      throw new Error(`Fix the syntax error in Raw Rubric JSON before exporting: ${res.error}`);
    }
    sourceRubric = normalizeRubricData(res.data);
    usedRawTextarea = true;
  }

  if (!sourceRubric || !Array.isArray(sourceRubric.problems)) {
    return { rubric: null, usedRawTextarea: false };
  }

  // Mirror latest UI field edits into canonical backend alias keys when present
  // while keeping checkpoints, table_targets, and all user-edited fields intact.
  const problems = sourceRubric.problems.map((p) => {
    const copy = { ...p };
    if (p.points !== undefined && Number.isFinite(Number(p.points))) {
      copy.points = Number(p.points);
      if ('total_points' in copy || 'max_points' in copy) {
        copy.total_points = Number(p.points);
      }
    }
    if (p.expected_answer !== undefined && 'canonical_latex' in copy) {
      copy.canonical_latex = String(p.expected_answer);
    }
    if (p.prompt !== undefined && 'problem_text' in copy) {
      copy.problem_text = String(p.prompt);
    }
    if (Array.isArray(p.checkpoints)) {
      copy.checkpoints = p.checkpoints.map((cp) => (cp && typeof cp === 'object' ? { ...cp } : cp));
    }
    return copy;
  });

  return {
    rubric: { ...sourceRubric, problems },
    usedRawTextarea,
  };
}

export function downloadRubricJson() {
  showInlineError(els.rubricError, '');
  let built;
  try {
    built = buildExportableRubricState(
      liveState.rubric,
      els.rubricRawTextarea ? els.rubricRawTextarea.value : '',
    );
  } catch (err) {
    showInlineError(els.rubricError, err?.message || 'Could not export rubric JSON.');
    tallySet('oops', 'Fix the Raw Rubric JSON syntax error before exporting.');
    return;
  }
  if (!built.rubric) return;

  // Flush synced state back into liveState.rubric (and re-render if raw JSON changed)
  liveState.rubric = built.rubric;
  if (built.usedRawTextarea) {
    renderRubricEditor();
  } else {
    syncRawRubricTextarea();
  }

  const blob = new Blob([JSON.stringify(built.rubric, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const outName = liveState.rubricFileName || 'rubric.json';
  triggerDownload(url, outName);
  logModeEvent('local', `Exported ${outName} locally (${built.rubric.problems.length} problem${built.rubric.problems.length === 1 ? '' : 's'})`);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function applyRawRubricJson() {
  showInlineError(els.rubricError, '');
  try {
    const parsed = JSON.parse(els.rubricRawTextarea.value);
    liveState.rubric = normalizeRubricData(parsed);
    renderRubricEditor();
    showStatusBanner(els.rubricStatusBanner, els.rubricStatusText, 'Applied raw JSON rubric edits.', false);
    tallySet('happy', 'Rubric JSON updated!');
  } catch (err) {
    showInlineError(els.rubricError, `Invalid rubric JSON: ${err.message}`);
    tallySet('oops', 'That JSON has a syntax error — fix it and click Apply again.');
  }
}

export async function convertPdfToSingleJpegBlob(file) {
  if (!state.pdfjsLib) {
    throw new Error('Local PDF engine is still loading — wait a moment and try again.');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pdfDoc = await state.pdfjsLib.getDocument({ data: bytes }).promise;
  const totalPages = pdfDoc.numPages;
  const pagesToRender = Math.min(totalPages, MAX_BLANK_PDF_PAGES);
  const separatorPx = 8;

  const renderedCanvases = [];
  for (let p = 1; p <= pagesToRender; p += 1) {
    const page = await pdfDoc.getPage(p);
    const baseVp = page.getViewport({ scale: 1 });
    const scale = BLANK_PDF_TARGET_WIDTH / Math.max(1, baseVp.width);
    const vp = page.getViewport({ scale });

    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(vp.width));
    c.height = Math.max(1, Math.round(vp.height));
    const ctx = c.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    renderedCanvases.push(c);
  }

  let rawTotalH = renderedCanvases.reduce((acc, c) => acc + c.height, 0) + separatorPx * Math.max(0, pagesToRender - 1);
  let maxW = renderedCanvases.reduce((acc, c) => Math.max(acc, c.width), 1);
  const shrink = rawTotalH > BLANK_PDF_MAX_HEIGHT ? BLANK_PDF_MAX_HEIGHT / rawTotalH : 1;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = Math.max(1, Math.round(maxW * shrink));
  outCanvas.height = Math.max(1, Math.round(rawTotalH * shrink));
  const outCtx = outCanvas.getContext('2d', { alpha: false });
  outCtx.fillStyle = '#e5e7eb';
  outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);

  let y = 0;
  for (const c of renderedCanvases) {
    const dw = Math.round(c.width * shrink);
    const dh = Math.round(c.height * shrink);
    outCtx.drawImage(c, Math.round((outCanvas.width - dw) / 2), y, dw, dh);
    y += dh + Math.round(separatorPx * shrink);
  }

  const blob = await new Promise((resolve, reject) => {
    outCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode blank PDF as JPEG.'))),
      'image/jpeg',
      BLANK_PDF_JPEG_QUALITY,
    );
  });

  const stem = getFileStem(file.name);
  return {
    blob,
    fileName: `${stem}_p1-${pagesToRender}.jpg`,
    pagesUsed: pagesToRender,
    totalPages,
  };
}

export function rubricHasManualReview(rubric) {
  const problems = rubric?.problems;
  if (!Array.isArray(problems)) return false;
  return problems.some((p) => {
    const m = String(p?.grading_mode ?? p?.mode ?? '').toLowerCase();
    return m === 'manual_review' || m === 'manual';
  });
}

export const RUBRIC_CONCURRENCY = 3;

export const RUBRIC_CROP_MAX_WIDTH = 1200;

export const RUBRIC_CROP_JPEG_QUALITY = 0.85;

export const RUBRIC_CROP_MARGIN = 0.03;

export const VISUAL_ELEMENT_KEYWORDS = ['graph', 'diagram', 'figure', 'chart', 'table'];

export function shouldAttachRubricImage(problem) {
  const elems = problem?.visual_elements;
  if (!Array.isArray(elems) || elems.length === 0) return false;
  return elems.some((el) => {
    const token = String(el ?? '').trim().toLowerCase();
    return VISUAL_ELEMENT_KEYWORDS.some((kw) => token === kw || token.includes(kw));
  });
}

export function computePaddedCropRect(bbox, margin = RUBRIC_CROP_MARGIN) {
  if (!bbox || typeof bbox !== 'object') return null;
  const xMin = Number(bbox.x_min);
  const yMin = Number(bbox.y_min);
  const xMax = Number(bbox.x_max);
  const yMax = Number(bbox.y_max);
  if (![xMin, yMin, xMax, yMax].every(Number.isFinite)) return null;
  if (xMax <= xMin || yMax <= yMin) return null;
  const m = Number.isFinite(Number(margin)) && Number(margin) >= 0 ? Number(margin) : 0;
  return {
    x_min: Math.max(0, Math.min(1, xMin - m)),
    y_min: Math.max(0, Math.min(1, yMin - m)),
    x_max: Math.max(0, Math.min(1, xMax + m)),
    y_max: Math.max(0, Math.min(1, yMax + m)),
  };
}

export async function loadImageSourceFromBlob(blob) {
  if (typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(blob);
    return {
      source: bmp,
      width: bmp.width,
      height: bmp.height,
      cleanup: () => {
        if (typeof bmp.close === 'function') bmp.close();
      },
    };
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode page image for cropping.'));
      el.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

export async function cropProblemImageForRubric(problem, sanitizedPageEntry) {
  const blob = sanitizedPageEntry?.jpegBlob;
  if (!blob) return null;

  let loaded = null;
  try {
    loaded = await loadImageSourceFromBlob(blob);
    const imgW = loaded.width;
    const imgH = loaded.height;
    if (!imgW || !imgH) return null;

    const padded = computePaddedCropRect(problem?.problem_bbox, RUBRIC_CROP_MARGIN) || {
      x_min: 0,
      y_min: 0,
      x_max: 1,
      y_max: 1,
    };

    const sx = Math.floor(padded.x_min * imgW);
    const sy = Math.floor(padded.y_min * imgH);
    const sw = Math.max(1, Math.min(imgW - sx, Math.ceil((padded.x_max - padded.x_min) * imgW)));
    const sh = Math.max(1, Math.min(imgH - sy, Math.ceil((padded.y_max - padded.y_min) * imgH)));

    const scale = sw > RUBRIC_CROP_MAX_WIDTH ? RUBRIC_CROP_MAX_WIDTH / sw : 1;
    const dw = Math.max(1, Math.round(sw * scale));
    const dh = Math.max(1, Math.round(sh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = dw;
    canvas.height = dh;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, dw, dh);
    ctx.drawImage(loaded.source, sx, sy, sw, sh, 0, 0, dw, dh);

    const dataUrl = canvas.toDataURL('image/jpeg', RUBRIC_CROP_JPEG_QUALITY);
    const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
    if (!base64) return null;
    return {
      image_base64: base64,
      image_mime_type: 'image/jpeg',
    };
  } catch (err) {
    console.warn('cropProblemImageForRubric failed; falling back to text-only:', err);
    return null;
  } finally {
    if (loaded && typeof loaded.cleanup === 'function') {
      loaded.cleanup();
    }
  }
}

export function parseTargetPointsFromText(text) {
  const m = String(text ?? '').match(/\(\s*(\d+(?:\.\d+)?)\s*(?:pts?|points?)\s*\)/i);
  if (!m) return null;
  const val = Number(m[1]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

export function extractUniqueProblemsFromOcrPages(ocrPages) {
  const pages = Array.isArray(ocrPages) ? ocrPages : [];
  if (pages.length === 0) return [];

  const firstSubKey = getSubmissionKeyForOcrPage(pages[0]);
  const primaryPages = firstSubKey
    ? pages.filter((p) => getSubmissionKeyForOcrPage(p) === firstSubKey)
    : pages;
  const secondaryPages = firstSubKey
    ? pages.filter((p) => getSubmissionKeyForOcrPage(p) !== firstSubKey)
    : [];

  const byLabel = new Map();

  function collectFromPageList(pageList, onlyIfMissing) {
    for (const rawPage of pageList) {
      if (!rawPage || typeof rawPage !== 'object') continue;
      const pageIndex = pages.indexOf(rawPage);
      const inner =
        rawPage.page_transcription && typeof rawPage.page_transcription === 'object'
          ? rawPage.page_transcription
          : rawPage;
      const pageIdRef = String(inner.page_id_detected ?? rawPage.page_id_detected ?? rawPage.page_id ?? '').trim();
      if (!Array.isArray(inner.problems)) continue;

      for (let idx = 0; idx < inner.problems.length; idx += 1) {
        const prob = inner.problems[idx];
        if (!prob || typeof prob !== 'object') continue;
        const label = String(prob.problem_label ?? prob.problem_id ?? idx + 1).trim();
        if (!label) continue;
        if (onlyIfMissing && byLabel.has(label)) continue;

        const text = String(
          prob.problem_text_detected ??
            prob.prompt_text ??
            prob.problem_text ??
            prob.prompt ??
            prob.problem_statement ??
            prob.description ??
            '',
        ).trim();
        const latex = String(
          prob.problem_statement_detected ??
            prob.canonical_latex ??
            prob.expected_latex ??
            prob.target_latex ??
            '',
        ).trim();

        const visualElements = Array.isArray(prob.visual_elements) ? [...prob.visual_elements] : [];
        const problemBbox = prob.problem_bbox && typeof prob.problem_bbox === 'object' ? { ...prob.problem_bbox } : null;

        const existing = byLabel.get(label);
        if (!existing) {
          byLabel.set(label, {
            problem_label: label,
            prompt_text: text,
            canonical_latex: latex,
            target_total_points: parseTargetPointsFromText(text),
            visual_elements: visualElements,
            problem_bbox: problemBbox,
            source_page_id: pageIdRef,
            source_page_index: pageIndex,
          });
        } else {
          // Prefer longest non-empty problem_text_detected
          if (text.length > existing.prompt_text.length) {
            existing.prompt_text = text;
            const parsedPts = parseTargetPointsFromText(text);
            if (parsedPts !== null) existing.target_total_points = parsedPts;
          }
          if (!existing.canonical_latex && latex) {
            existing.canonical_latex = latex;
          }
          if (existing.target_total_points === null) {
            const parsedPts = parseTargetPointsFromText(existing.prompt_text);
            if (parsedPts !== null) existing.target_total_points = parsedPts;
          }
          if (existing.visual_elements.length === 0 && visualElements.length > 0) {
            existing.visual_elements = visualElements;
          }
          if (!existing.problem_bbox && problemBbox) {
            existing.problem_bbox = problemBbox;
            existing.source_page_id = pageIdRef;
            existing.source_page_index = pageIndex;
          }
        }
      }
    }
  }

  // First pass: collect all problems across the first submission's pages
  collectFromPageList(primaryPages, false);
  // Second pass: pick up any problem labels missing from the first submission
  if (secondaryPages.length > 0) {
    collectFromPageList(secondaryPages, true);
  }

  // Sort naturally (1, 2, 3, ..., 10, 1a, 1b)
  return Array.from(byLabel.values())
    .filter((item) => item.prompt_text.length > 0 || item.canonical_latex.length > 0)
    .sort((a, b) => a.problem_label.localeCompare(b.problem_label, undefined, { numeric: true, sensitivity: 'base' }));
}

export function extractPromptFromOcrPages(ocrPages) {
  const pages = Array.isArray(ocrPages) ? ocrPages : [];
  if (pages.length === 0) {
    return { prompt_text: '', canonical_latex: '' };
  }

  // Use the first submission's pages (or just the first page if no submission_id)
  const firstSub = pages[0]?.submission_id;
  const samplePages = firstSub
    ? pages.filter((p) => p?.submission_id === firstSub).slice(0, 3)
    : [pages[0]];

  const promptParts = [];
  const latexParts = [];

  for (const rawPage of samplePages) {
    if (!rawPage || typeof rawPage !== 'object') continue;
    const page =
      rawPage.page_transcription && typeof rawPage.page_transcription === 'object'
        ? rawPage.page_transcription
        : rawPage;

    // 1. Direct page-level prompt / problem statement fields
    for (const pk of ['prompt_text', 'problem_text', 'problem_statement']) {
      if (typeof page[pk] === 'string' && page[pk].trim()) {
        promptParts.push(page[pk].trim());
      }
    }
    if (typeof page.canonical_latex === 'string' && page.canonical_latex.trim()) {
      latexParts.push(page.canonical_latex.trim());
    }

    // 2. Problem-level statements if present
    if (Array.isArray(page.problems)) {
      for (const prob of page.problems) {
        if (!prob || typeof prob !== 'object') continue;
        const pText = String(
          prob.problem_text_detected ??
            prob.prompt_text ??
            prob.problem_text ??
            prob.prompt ??
            prob.problem_statement ??
            prob.description ??
            '',
        ).trim();
        if (pText) promptParts.push(pText);
        const pLatex = String(
          prob.problem_statement_detected ??
            prob.canonical_latex ??
            prob.expected_latex ??
            prob.target_latex ??
            '',
        ).trim();
        if (pLatex) latexParts.push(pLatex);
      }
    }

    // 3. Step-level lines — prioritize step_index === 0 or prompt/statement roles
    const steps = Array.isArray(page.steps) ? page.steps : Array.isArray(page.annotations) ? page.annotations : [];
    const primarySteps = steps.filter((s) => {
      if (!s || typeof s !== 'object') return false;
      const role = String(s.role ?? s.kind ?? s.step_type ?? s.status ?? '').toLowerCase();
      return s.step_index === 0 || role.includes('prompt') || role.includes('statement') || s.is_prompt === true;
    });
    const candidateSteps = primarySteps.length > 0 ? primarySteps : steps;

    for (const s of candidateSteps) {
      if (!s || typeof s !== 'object') continue;
      const t = String(s.text ?? s.ocr_text ?? s.transcription ?? s.prompt_text ?? s.feedback_text ?? '').trim();
      if (t) promptParts.push(t);
      const lx = String(s.canonical_latex ?? s.latex ?? '').trim();
      if (lx) latexParts.push(lx);
    }

    // 4. Fallback to raw page OCR text fields if nothing structured was found
    if (promptParts.length === 0) {
      for (const k of ['raw_text', 'ocr_text', 'transcription', 'text', 'full_text']) {
        if (typeof page[k] === 'string' && page[k].trim()) {
          promptParts.push(page[k].trim());
          break;
        }
      }
    }
  }

  // Deduplicate exact repeated lines while preserving order
  const seenP = new Set();
  const dedupPrompt = promptParts.filter((line) => {
    if (seenP.has(line)) return false;
    seenP.add(line);
    return true;
  });
  const seenL = new Set();
  const dedupLatex = latexParts.filter((line) => {
    if (seenL.has(line)) return false;
    seenL.add(line);
    return true;
  });

  return {
    prompt_text: dedupPrompt.join('\n').trim(),
    canonical_latex: dedupLatex.join(' ; ').trim(),
  };
}

export async function extractTextFromPdfClientSide(file, maxPages = MAX_BLANK_PDF_PAGES) {
  if (!state.pdfjsLib) {
    throw new Error('Local PDF engine is still loading — wait a moment and try again.');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pdfDoc = await state.pdfjsLib.getDocument({ data: bytes }).promise;
  const totalPages = pdfDoc.numPages;
  const pagesUsed = Math.min(totalPages, maxPages);
  const pageTexts = [];

  for (let p = 1; p <= pagesUsed; p += 1) {
    const page = await pdfDoc.getPage(p);
    const content = await page.getTextContent();
    const text = (content.items || [])
      .map((item) => (typeof item.str === 'string' ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) pageTexts.push(text);
  }

  return {
    text: pageTexts.join('\n').trim(),
    pagesUsed,
    totalPages,
  };
}

export async function ocrSingleImageForRubric(blob, fileName, widthPx = 0, heightPx = 0) {
  const { baseUrl } = getApiConfig();
  const form = new FormData();
  form.append('file', blob, fileName || 'rubric_sample.jpg');
  form.append('page_id', 'RUBRIC-SAMPLE-P1');
  form.append('submission_id', 'RUBRIC-SAMPLE');
  form.append('page_offset', '1');
  form.append('width_px', String(widthPx || 0));
  form.append('height_px', String(heightPx || 0));

  const endMode = beginMode('ai', 'OCR on anonymized page (no names)');
  let resp;
  try {
    resp = await fetch(`${baseUrl}/ocr-page`, {
      method: 'POST',
      headers: buildApiHeaders(false),
      body: form,
    });
  } finally {
    endMode();
  }
  const bodyText = await resp.text();
  if (!resp.ok) {
    throw new Error(formatApiError(null, resp.status, bodyText));
  }
  return JSON.parse(bodyText);
}

export async function callGenerateRubricJson({
  prompt_text,
  canonical_latex = '',
  target_total_points = null,
  image_base64 = '',
  image_mime_type = 'image/jpeg',
}) {
  const { baseUrl } = getApiConfig();
  const payload = {
    prompt_text: String(prompt_text ?? '').trim(),
    canonical_latex: String(canonical_latex ?? '').trim(),
    target_total_points:
      typeof target_total_points === 'number' && Number.isFinite(target_total_points)
        ? target_total_points
        : null,
  };
  if (image_base64) {
    payload.image_base64 = String(image_base64).replace(/^data:image\/[^;]+;base64,/, '');
    payload.image_mime_type = image_mime_type || 'image/jpeg';
  }
  if (!payload.prompt_text) {
    throw new Error('Could not find problem text to send to /generate-rubric.');
  }
  const styleNote = getGradingStylePromptNote(
    teacherPrefsState.current.gradingStyle,
    teacherPrefsState.current.masteryLabels,
  );
  if (styleNote) {
    payload.prompt_text = `${payload.prompt_text}\n\n${styleNote}`;
  }

  const endMode = beginMode('ai', 'Drafting rubric from anonymized prompt');
  let resp;
  try {
    resp = await fetch(`${baseUrl}/generate-rubric`, {
      method: 'POST',
      headers: buildApiHeaders(true),
      body: JSON.stringify(payload),
    });
  } finally {
    endMode();
  }
  const bodyText = await resp.text();
  if (!resp.ok) {
    throw new Error(formatApiError(null, resp.status, bodyText));
  }
  return JSON.parse(bodyText);
}

export async function handlePresanitizedPdfSelected(file) {
  if (!file) return;
  showInlineError(els.pdfError, '');
  if (!state.pdfjsLib) {
    showInlineError(els.pdfError, 'Local PDF engine is still loading — wait a moment and try again.');
    return;
  }

  try {
    els.presanitizedStatus.textContent = 'Loading sanitized PDF…';
    tallySet('focused', 'Loading your pre-sanitized PDF…');
    const arrayBuffer = await file.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    const pdfDoc = await state.pdfjsLib.getDocument({ data: bytes.slice() }).promise;
    const totalPages = pdfDoc.numPages;
    const scale = EXPORT_DPI / 72;

    const renderedPages = [];
    const offscreen = document.createElement('canvas');
    const offCtx = offscreen.getContext('2d', { alpha: false });

    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
      els.presanitizedStatus.textContent = `Preparing page ${pageNumber} of ${totalPages}…`;
      const page = await pdfDoc.getPage(pageNumber);
      const viewport = page.getViewport({ scale });
      offscreen.width = Math.max(1, Math.round(viewport.width));
      offscreen.height = Math.max(1, Math.round(viewport.height));
      offCtx.fillStyle = '#ffffff';
      offCtx.fillRect(0, 0, offscreen.width, offscreen.height);
      await page.render({ canvasContext: offCtx, viewport }).promise;

      const jpegBytes = await canvasToJpegBytes(offscreen, EXPORT_JPEG_QUALITY);
      // Neutral transport placeholder — authoritative page_id_detected from /ocr-page replaces it after OCR.
      const submissionId = 'IMPORTED';
      const pageId = `IMPORTED-P${pageNumber}`;
      renderedPages.push({
        page_id: pageId,
        submission_id: submissionId,
        page_offset: 1,
        chunk_index: pageNumber,
        jpegBlob: new Blob([jpegBytes], { type: 'image/jpeg' }),
        width_px: offscreen.width,
        height_px: offscreen.height,
        fileName: `${pageId}.jpg`,
      });
    }

    const stem = getFileStem(file.name).replace(/^sanitized_/, '');
    state.fileName = file.name;
    state.fileStem = stem || 'document';
    state.lastPdfBlob = new Blob([bytes], { type: 'application/pdf' });
    state.lastPdfName = file.name;
    state.lastPdfUrl = URL.createObjectURL(state.lastPdfBlob);
    liveState.sanitizedPages = renderedPages;
    liveState.ocrPages = [];

    // Also pre-load PDF bytes into Step 3 for convenience
    try {
      await handleFbPdfSelected(file);
    } catch {
      // Non-fatal if Step 3 preview isn't ready yet
    }

    state.isPresanitizedImport = true;
    state.hasAutoCarryover = false;
    state.fbReplaceExpanded = false;
    updateStep3InputsVisibility();
    els.pdfOutName.textContent = file.name;
    els.csvOutName.textContent = `lookup_${state.fileStem}.csv`;
    // Harmonize both download cards cleanly for pre-sanitized import mode
    els.stepPdfCard.classList.remove('is-active', 'is-done');
    els.stepCsvCard.classList.remove('is-active', 'is-done');
    els.pdfStepStatus.textContent = 'Already sanitized';
    els.csvStepStatus.textContent = 'Not needed';
    els.downloadPdfBtn.disabled = true;
    els.downloadCsvBtn.disabled = true;
    els.downloadPdfBtn.textContent = 'Already Sanitized';
    els.downloadCsvBtn.textContent = 'Use Existing Lookup CSV';
    els.bothDownloadedNote.classList.add('hidden');
    els.doneSummary.textContent =
      `Loaded! ${totalPages} pre-sanitized page${totalPages === 1 ? '' : 's'} ready to send to Tally.`;
    els.doneBanner.classList.remove('hidden');
    els.progressWrap.classList.remove('hidden');
    setProgress(totalPages, totalPages, `Done! ${totalPages} pre-sanitized page${totalPages === 1 ? '' : 's'} ready.`);
    els.presanitizedStatus.textContent = `Ready (${totalPages} page${totalPages === 1 ? '' : 's'})`;
    updateLiveControls();
    els.ocrRunBtn.focus();
    tallySet('wave', `Loaded ${totalPages} pre-sanitized page${totalPages === 1 ? '' : 's'}! Click Send Pages to Tally.`);
  } catch (err) {
    els.presanitizedStatus.textContent = '';
    showInlineError(els.pdfError, `Could not load sanitized PDF: ${err.message}`);
    tallySet('oops', 'Couldn’t open that sanitized PDF — check the file and try again.');
  }
}

export async function extractTextFromDocxClientSide(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  // Locate End of Central Directory record (0x06054b50)
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('This file does not appear to be a valid .docx archive.');
  }

  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const decoder = new TextDecoder('utf-8');

  let pos = cdOffset;
  let xmlBytes = null;

  while (pos + 46 <= cdOffset + cdSize && pos + 46 <= buf.length) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;
    const compression = view.getUint16(pos + 10, true);
    const compSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);

    const name = decoder.decode(buf.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (name !== 'word/document.xml') continue;

    if (localOffset + 30 > buf.length || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error('Corrupt .docx local header for word/document.xml.');
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const compSlice = buf.subarray(dataStart, dataStart + compSize);

    if (compression === 0) {
      xmlBytes = compSlice;
    } else if (compression === 8) {
      if (typeof DecompressionStream !== 'function') {
        throw new Error('Your browser does not support built-in .docx unzipping — save the Word file as PDF first.');
      }
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      writer.write(compSlice);
      writer.close();
      xmlBytes = new Uint8Array(await new Response(ds.readable).arrayBuffer());
    } else {
      throw new Error(`Unsupported .docx compression method (${compression}) — save as PDF first.`);
    }
    break;
  }

  if (!xmlBytes) {
    throw new Error('Could not find word/document.xml inside this .docx file.');
  }

  const xmlText = decoder.decode(xmlBytes);
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
  const paragraphs = Array.from(xmlDoc.getElementsByTagName('w:p'));
  const lines = [];
  for (const p of paragraphs) {
    const runs = Array.from(p.getElementsByTagName('w:t'));
    const line = runs.map((r) => r.textContent || '').join('').trim();
    if (line) lines.push(line);
  }
  return lines.join('\n').trim();
}

export async function autoDraftRubricFromPage1(opts = {}) {
  if (liveState.isDraftingRubric) return false;

  const { baseUrl } = getApiConfig();
  if (!baseUrl) {
    console.warn('autoDraftRubricFromPage1: missing API base URL');
    showInlineError(els.rubricError, 'Enter your API Base URL in Advanced → API Settings first.');
    tallySet('eye-roll', 'Add your API Base URL under Advanced first.');
    return false;
  }
  if (liveState.ocrPages.length === 0) {
    console.warn('autoDraftRubricFromPage1: no OCR pages in memory');
    tallySet('confused', 'No OCR pages in memory yet — read your pages first.');
    return false;
  }

  liveState.isDraftingRubric = true;
  showInlineError(els.rubricError, '');
  showStatusBanner(els.rubricStatusBanner, els.rubricStatusText, 'Scanning problems to draft your rubrics…', false);
  setGenericProgress(
    els.rubricDraftProgressWrap,
    els.rubricDraftProgressLabel,
    els.rubricDraftProgressPercent,
    els.rubricDraftProgressTrack,
    els.rubricDraftProgressFill,
    0,
    1,
    'Scanning problems to draft your rubrics…',
  );
  updateLiveControls();
  tallySet('thinking', 'Scanning problems to draft your rubrics…');

  // If teacher attached an optional blank assessment in Step 1 or Step 2, prefer it for clean rubric drafting!
  if (liveState.rubricDraftImageFile) {
    try {
      const f = liveState.rubricDraftImageFile;
      const lower = f.name.toLowerCase();
      setGenericProgress(
        els.rubricDraftProgressWrap,
        els.rubricDraftProgressLabel,
        els.rubricDraftProgressPercent,
        els.rubricDraftProgressTrack,
        els.rubricDraftProgressFill,
        1,
        3,
        `Reading blank assessment (${f.name})…`,
      );
      let blankPrompt = '';
      if (lower.endsWith('.tex')) {
        blankPrompt = (await f.text()).trim();
      } else if (lower.endsWith('.docx')) {
        blankPrompt = await extractTextFromDocxClientSide(f);
      } else if (f.type === 'application/pdf' || lower.endsWith('.pdf')) {
        const res = await extractTextFromPdfClientSide(f, MAX_BLANK_PDF_PAGES);
        blankPrompt = res.text || '';
      }
      if (blankPrompt && blankPrompt.trim().length >= 20) {
        setGenericProgress(
          els.rubricDraftProgressWrap,
          els.rubricDraftProgressLabel,
          els.rubricDraftProgressPercent,
          els.rubricDraftProgressTrack,
          els.rubricDraftProgressFill,
          2,
          3,
          'Drafting rubric from your blank assessment…',
        );
        const parsed = await callGenerateRubricJson({
          prompt_text: blankPrompt,
          canonical_latex: '',
          target_total_points: parseTargetPointsFromText(blankPrompt),
        });
        liveState.rubric = normalizeRubricData(parsed);
        liveState.rubricFileName = 'rubric_from_blank.json';
        renderRubricEditor();
        const cnt = liveState.rubric.problems.length;
        setGenericProgress(
          els.rubricDraftProgressWrap,
          els.rubricDraftProgressLabel,
          els.rubricDraftProgressPercent,
          els.rubricDraftProgressTrack,
          els.rubricDraftProgressFill,
          3,
          3,
          `Drafted ${cnt} problem${cnt === 1 ? '' : 's'} from your blank assessment.`,
        );
        showStatusBanner(
          els.rubricStatusBanner,
          els.rubricStatusText,
          `Drafted ${cnt} problem${cnt === 1 ? '' : 's'} from your blank assessment (${f.name}). Review points and expected answers below.`,
          false,
        );
        nextTallyState = 'happy';
        nextTallyLine = `Drafted ${cnt} problem${cnt === 1 ? '' : 's'} from your blank assessment!`;
        return true;
      }
    } catch (blankErr) {
      console.warn('Blank assessment extraction fell back to Student 1 OCR:', blankErr);
    }
  }

  let nextTallyState = 'confused';
  let nextTallyLine = "Couldn't find problem text on Page 1 — upload your blank quiz or paste the prompt below.";

  try {
    const uniqueProblems = extractUniqueProblemsFromOcrPages(liveState.ocrPages);

    if (uniqueProblems.length === 0) {
      // Single-problem / unstructured fallback
      const { prompt_text, canonical_latex } = extractPromptFromOcrPages(liveState.ocrPages);
      if (!prompt_text || prompt_text.trim().length < 5) {
        const firstPage = liveState.ocrPages[0] && typeof liveState.ocrPages[0] === 'object' ? liveState.ocrPages[0] : {};
        const firstTr = firstPage.page_transcription && typeof firstPage.page_transcription === 'object' ? firstPage.page_transcription : firstPage;
        console.warn(
          'autoDraftRubricFromPage1: empty or too-short prompt_text extracted from OCR',
          { firstPageKeys: Object.keys(firstPage), firstTrKeys: Object.keys(firstTr), sample: firstPage },
        );
        const msg = "Couldn't find problem text on Page 1 — upload your blank quiz or paste the prompt below.";
        showInlineError(els.rubricError, msg);
        showStatusBanner(els.rubricStatusBanner, els.rubricStatusText, msg, true);
        nextTallyState = 'confused';
        nextTallyLine = msg;
        return false;
      }
      uniqueProblems.push({
        problem_label: '1',
        prompt_text,
        canonical_latex,
        target_total_points: parseTargetPointsFromText(prompt_text),
      });
    }

    const total = uniqueProblems.length;
    const workerCount = Math.min(RUBRIC_CONCURRENCY, total);
    const resultsByLabel = new Array(total);
    const failedLabels = [];
    let nextIdx = 0;
    let completed = 0;
    let visualCropCount = 0;

    showStatusBanner(
      els.rubricStatusBanner,
      els.rubricStatusText,
      `Drafting rubric for problem 1 of ${total}…`,
      false,
    );
    tallySet('thinking', `Drafting rubric for problem 1 of ${total}…`);

    async function rubricWorker() {
      while (true) {
        const i = nextIdx;
        nextIdx += 1;
        if (i >= total) return;

        const prob = uniqueProblems[i];
        try {
          let imagePayload = null;
          if (shouldAttachRubricImage(prob) && liveState.sanitizedPages.length > 0) {
            const pageMatch =
              liveState.sanitizedPages.find((sp) => sp.page_id === prob.source_page_id) ||
              (prob.source_page_index >= 0 ? liveState.sanitizedPages[prob.source_page_index] : null) ||
              null;
            if (pageMatch) {
              imagePayload = await cropProblemImageForRubric(prob, pageMatch);
              if (imagePayload) visualCropCount += 1;
            }
          }
          const parsed = await callGenerateRubricJson({
            prompt_text: prob.prompt_text,
            canonical_latex: prob.canonical_latex,
            target_total_points: prob.target_total_points,
            ...(imagePayload || {}),
          });
          // Unwrap single rubric if backend wrapped it under { rubric: ... } or { rubrics: { ... } }
          let single = parsed;
          if (parsed && typeof parsed === 'object') {
            if (parsed.rubric && typeof parsed.rubric === 'object') {
              single = parsed.rubric;
            } else if (parsed.rubrics && typeof parsed.rubrics === 'object') {
              const vals = Object.values(parsed.rubrics);
              if (vals.length > 0 && typeof vals[0] === 'object') single = vals[0];
            }
          }
          resultsByLabel[i] = { label: prob.problem_label, rubric: single };
        } catch (err) {
          console.warn(`autoDraftRubricFromPage1: failed for problem ${prob.problem_label}`, err);
          failedLabels.push(prob.problem_label);
        } finally {
          completed += 1;
          const statusMsg = `Drafted ${completed} of ${total} problem rubric${total === 1 ? '' : 's'}…`;
          setGenericProgress(
            els.rubricDraftProgressWrap,
            els.rubricDraftProgressLabel,
            els.rubricDraftProgressPercent,
            els.rubricDraftProgressTrack,
            els.rubricDraftProgressFill,
            completed,
            total,
            statusMsg,
          );
          showStatusBanner(els.rubricStatusBanner, els.rubricStatusText, statusMsg, false);
          tallySet('thinking', statusMsg);
        }
      }
    }

    const workers = [];
    for (let w = 0; w < workerCount; w += 1) {
      workers.push(rubricWorker());
    }
    await Promise.all(workers);

    const combinedRubrics = {};
    let okCount = 0;
    for (const item of resultsByLabel) {
      if (item && item.rubric && typeof item.rubric === 'object') {
        combinedRubrics[item.label] = item.rubric;
        okCount += 1;
      }
    }

    if (okCount === 0) {
      throw new Error('All rubric generation requests failed — check your API settings or try pasting a single prompt.');
    }

    console.debug('Combined auto-drafted rubrics:', { rubrics: combinedRubrics });
    liveState.rubric = normalizeRubricData({ rubrics: combinedRubrics });
    liveState.rubricFileName = 'rubric_starter.json';
    renderRubricEditor();

    if (failedLabels.length > 0) {
      showStatusBanner(
        els.rubricStatusBanner,
        els.rubricStatusText,
        `Drafted ${okCount} of ${total} problem rubrics (failed: ${failedLabels.join(', ')}). Review them, then click Grade All Pages →.`,
        true,
      );
      nextTallyState = 'confused';
      nextTallyLine = `Drafted ${okCount} of ${total} rubrics — a couple need a quick manual look.`;
    } else {
      const cropNote = visualCropCount > 0
        ? ` (${visualCropCount} drafted from visual crop — double-check graph/diagram answers.)`
        : '';
      showStatusBanner(
        els.rubricStatusBanner,
        els.rubricStatusText,
        `Drafted ${okCount} problem rubric${okCount === 1 ? '' : 's'}!${cropNote} Give them a quick look, then click Grade All Pages →.`,
        false,
      );
      nextTallyState = 'happy';
      nextTallyLine = `Drafted ${okCount} problem rubric${okCount === 1 ? '' : 's'} — give them a quick look, then hit Grade All Pages!`;
    }

    if (opts.silentSwitch) {
      hooks.switchTab('review');
    }
    return true;
  } catch (err) {
    console.warn('autoDraftRubricFromPage1 failed:', err);
    showInlineError(els.rubricError, formatApiError(err));
    nextTallyState = 'oops';
    nextTallyLine = 'Couldn’t auto-draft starter rubrics — you can load or edit one manually.';
    return false;
  } finally {
    liveState.isDraftingRubric = false;
    updateLiveControls();
    tallySet(nextTallyState, nextTallyLine);
  }
}

export async function runGradeAllPages() {
  if (liveState.isGradingAll) return;
  const { baseUrl } = getApiConfig();
  if (!baseUrl) {
    showInlineError(els.rubricError, 'Enter your API Base URL in Advanced → API Settings first.');
    tallySet('eye-roll', 'Add your API Base URL under Advanced first.');
    return;
  }
  if (liveState.ocrPages.length === 0 || !liveState.rubric) {
    showInlineError(els.rubricError, 'Read pages in Step 1 (or load OCR JSON) and load a rubric first.');
    tallySet('eye-roll', 'I need OCR pages and a rubric before grading.');
    return;
  }

  liveState.isGradingAll = true;
  showInlineError(els.rubricError, '');
  const gradeTotalSteps = Math.max(2, (liveState.rubric?.problems?.length || 1) + 2);
  setGenericProgress(
    els.gradeAllProgressWrap,
    els.gradeAllProgressLabel,
    els.gradeAllProgressPercent,
    els.gradeAllProgressTrack,
    els.gradeAllProgressFill,
    1,
    gradeTotalSteps,
    'Grading all pages…',
  );
  showStatusBanner(els.rubricStatusBanner, els.rubricStatusText, 'Grading all pages…', false);
  updateLiveControls();
  tallySet('focused', 'Grading all pages right now…');

  try {
    // 1. Instant zero-AI /regrade
    const endRegradeMode = beginMode('math', 'Deterministic math engine check');
    let regradeResp;
    try {
      regradeResp = await fetch(`${baseUrl}/regrade`, {
        method: 'POST',
        headers: buildApiHeaders(true),
        body: JSON.stringify({
          ocr_pages: buildApiOcrPagesPayload(),
          rubric: buildApiRubricPayload(),
        }),
      });
    } finally {
      endRegradeMode();
    }
    const regradeText = await regradeResp.text();
    if (!regradeResp.ok) {
      throw new Error(formatApiError(null, regradeResp.status, regradeText));
    }
    const regradeData = JSON.parse(regradeText);
    const updatedFeedback = regradeData.feedback && typeof regradeData.feedback === 'object' ? regradeData.feedback : regradeData;

    rcState.feedbackData = updatedFeedback;
    rcState.feedbackFileName = 'feedback_graded.json';
    els.rcFbName.textContent = rcState.feedbackFileName;

    const freshFbIds = [
      ...(Array.isArray(updatedFeedback?.submissions) ? updatedFeedback.submissions.map((s) => s?.submission_id) : []),
      ...(Array.isArray(updatedFeedback?.pages) ? updatedFeedback.pages.map((pg) => pg?.submission_id) : []),
    ].filter(Boolean);
    clearStaleReviewStateIfMismatch(freshFbIds);
    applyFeedbackDataToStep3(updatedFeedback, rcState.feedbackFileName, { fromStep2: true });
    if (els.rubricGoStep3Btn) {
      els.rubricGoStep3Btn.classList.remove('hidden');
    }
    setGenericProgress(
      els.gradeAllProgressWrap,
      els.gradeAllProgressLabel,
      els.gradeAllProgressPercent,
      els.gradeAllProgressTrack,
      els.gradeAllProgressFill,
      gradeTotalSteps - 1,
      gradeTotalSteps,
      'Checking open-ended responses…',
    );

    updateRcButtons();
    updateRcProgressUI();
    renderRcProblemPills();
    renderRcClusters();
    if (typeof hooks.autoPopulateSummary === 'function') {
      try { hooks.autoPopulateSummary(); } catch { /* non-fatal */ }
    }

    const pageCount = Array.isArray(updatedFeedback.pages) ? updatedFeedback.pages.length : liveState.ocrPages.length;

    // 2. If rubric has any manual_review checkpoints, automatically run /cluster
    if (rubricHasManualReview(liveState.rubric)) {
      showStatusBanner(
        els.rubricStatusBanner,
        els.rubricStatusText,
        `Graded ${pageCount} page${pageCount === 1 ? '' : 's'}. Grouping open-ended responses for quick review…`,
        false,
      );
      tallySet('thinking', 'Grouping open-ended responses…');

      const endClusterMode = beginMode('ai', 'Clustering anonymous student errors');
      let clusterResp;
      try {
        clusterResp = await fetch(`${baseUrl}/cluster`, {
          method: 'POST',
          headers: buildApiHeaders(true),
          body: JSON.stringify(buildClusterRequestBody()),
        });
      } finally {
        endClusterMode();
      }
      const clusterText = await clusterResp.text();
      if (!clusterResp.ok) {
        throw new Error(formatApiError(null, clusterResp.status, clusterText));
      }
      const clusterData = JSON.parse(clusterText);
      const clustersPayload = clusterData.review_clusters && typeof clusterData.review_clusters === 'object' ? clusterData.review_clusters : clusterData;

      const map = applyReviewClustersData(clustersPayload, 'review_clusters_live.json', {
        fromLiveApi: true,
        resetActive: true,
      });

      const pCount = map.size;
      setGenericProgress(
        els.gradeAllProgressWrap,
        els.gradeAllProgressLabel,
        els.gradeAllProgressPercent,
        els.gradeAllProgressTrack,
        els.gradeAllProgressFill,
        gradeTotalSteps,
        gradeTotalSteps,
        `Done! Graded ${pageCount} page${pageCount === 1 ? '' : 's'} and grouped ${pCount} problem${pCount === 1 ? '' : 's'}.`,
      );
      showStatusBanner(
        els.rubricStatusBanner,
        els.rubricStatusText,
        `Graded ${pageCount} page${pageCount === 1 ? '' : 's'} and grouped ${pCount} open-ended problem${pCount === 1 ? '' : 's'}. Review groups below!`,
        false,
      );
      tallySet('happy', `Grouped responses across ${pCount} problem${pCount === 1 ? '' : 's'} — click a problem to review!`);
      collapseStep2SetupPanels(Array.isArray(liveState.rubric?.problems) ? liveState.rubric.problems.length : 0);
      els.rcClustersContainer.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      setGenericProgress(
        els.gradeAllProgressWrap,
        els.gradeAllProgressLabel,
        els.gradeAllProgressPercent,
        els.gradeAllProgressTrack,
        els.gradeAllProgressFill,
        gradeTotalSteps,
        gradeTotalSteps,
        `Done! Graded ${pageCount} page${pageCount === 1 ? '' : 's'}.`,
      );
      const gradedMsgs = buildGradedCompleteMessages(pageCount, countUniqueOcrStudents(liveState.ocrPages));
      showStatusBanner(
        els.rubricStatusBanner,
        els.rubricStatusText,
        gradedMsgs.banner,
        false,
      );
      tallySet('happy', gradedMsgs.tally);
      collapseStep2SetupPanels(Array.isArray(liveState.rubric?.problems) ? liveState.rubric.problems.length : 0);
      if (els.s2GradeCard && typeof els.s2GradeCard.scrollIntoView === 'function') {
        els.s2GradeCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  } catch (err) {
    showInlineError(els.rubricError, formatApiError(err));
    tallySet('oops', 'Grading hit a snag — see details below.');
  } finally {
    liveState.isGradingAll = false;
    updateLiveControls();
  }
}

export async function runDraftRubric() {
  if (liveState.isDraftingRubric) return;
  const { baseUrl } = getApiConfig();
  if (!baseUrl) {
    showInlineError(els.rubricError, 'Enter your API Base URL in Advanced → API Settings first.');
    tallySet('eye-roll', 'Add your API Base URL under Advanced first.');
    return;
  }

  const typedPrompt = els.rubricDraftPrompt.value.trim();
  const attachedFile = liveState.rubricDraftImageFile;
  if (!typedPrompt && !attachedFile) {
    showInlineError(els.rubricError, 'Enter worksheet notes or attach a blank PDF/image before drafting a rubric.');
    tallySet('eye-roll', 'Give me a question prompt, PDF, or image first!');
    return;
  }

  liveState.isDraftingRubric = true;
  showInlineError(els.rubricError, '');
  showStatusBanner(els.rubricStatusBanner, els.rubricStatusText, '', false);
  updateLiveControls();
  tallySet('thinking', 'Drafting your rubric…');

  let sourceNote = '';
  let nextTallyState = 'confused';
  let nextTallyLine = 'Finished drafting — double-check the fields below.';
  let promptTextToSend = typedPrompt;
  let canonicalLatexToSend = '';

  try {
    if (attachedFile) {
      const lowerName = attachedFile.name.toLowerCase();
      const isPdf = attachedFile.type === 'application/pdf' || lowerName.endsWith('.pdf');
      const isTex = lowerName.endsWith('.tex') || attachedFile.type === 'application/x-tex';
      const isDocx = lowerName.endsWith('.docx') || attachedFile.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      let extractedFromFile = '';

      if (isTex) {
        showStatusBanner(els.rubricStatusBanner, els.rubricStatusText, 'Reading LaTeX text from your .tex file…', false);
        extractedFromFile = (await attachedFile.text()).trim();
      } else if (isDocx) {
        showStatusBanner(els.rubricStatusBanner, els.rubricStatusText, 'Extracting text from your Word .docx file…', false);
        extractedFromFile = await extractTextFromDocxClientSide(attachedFile);
      } else if (isPdf) {
        // Fast path: client-side PDF text extraction (zero OCR cost)
        showStatusBanner(els.rubricStatusBanner, els.rubricStatusText, 'Reading text from your PDF in the browser…', false);
        const pdfTextResult = await extractTextFromPdfClientSide(attachedFile, MAX_BLANK_PDF_PAGES);
        if (pdfTextResult.totalPages > pdfTextResult.pagesUsed) {
          sourceNote = ` (Used first ${pdfTextResult.pagesUsed} of ${pdfTextResult.totalPages} PDF pages.)`;
        }
        if (pdfTextResult.text.length >= 20) {
          extractedFromFile = pdfTextResult.text;
        } else {
          // Scanned PDF fallback: stitch to JPEG and run through verified /ocr-page first
          showStatusBanner(els.rubricStatusBanner, els.rubricStatusText, 'Scanned PDF detected — reading page text with Tally…', false);
          const converted = await convertPdfToSingleJpegBlob(attachedFile);
          const ocrData = await ocrSingleImageForRubric(converted.blob, converted.fileName);
          const ext = extractPromptFromOcrPages([ocrData]);
          extractedFromFile = ext.prompt_text;
          canonicalLatexToSend = ext.canonical_latex;
        }
      } else {
        // Image upload: run through verified /ocr-page first to extract prompt_text
        showStatusBanner(els.rubricStatusBanner, els.rubricStatusText, 'Reading text from your image with Tally…', false);
        const ocrData = await ocrSingleImageForRubric(attachedFile, attachedFile.name);
        const ext = extractPromptFromOcrPages([ocrData]);
        extractedFromFile = ext.prompt_text;
        canonicalLatexToSend = ext.canonical_latex;
      }

      if (typedPrompt && extractedFromFile) {
        promptTextToSend = `${typedPrompt}\n\n${extractedFromFile}`;
      } else {
        promptTextToSend = extractedFromFile || typedPrompt;
      }
    }

    if (!promptTextToSend.trim()) {
      throw new Error('Could not extract problem text from that file — try pasting the prompt text above.');
    }

    showStatusBanner(els.rubricStatusBanner, els.rubricStatusText, 'Drafting rubric from extracted problem text…', false);
    const parsed = await callGenerateRubricJson({
      prompt_text: promptTextToSend,
      canonical_latex: canonicalLatexToSend,
      target_total_points: null,
    });
    console.debug('Rubric payload:', parsed);

    liveState.rubric = normalizeRubricData(parsed);
    liveState.rubricFileName = 'rubric_draft.json';
    renderRubricEditor();
    const count = liveState.rubric.problems.length;
    const hasContent = liveState.rubric.problems.some((p) => p.prompt || p.expected_answer);
    if (count > 0 && hasContent) {
      showStatusBanner(
        els.rubricStatusBanner,
        els.rubricStatusText,
        `Drafted ${count} problem${count === 1 ? '' : 's'}.${sourceNote} Review points and expected answers before grading.`,
        false,
      );
      nextTallyState = 'happy';
      nextTallyLine = 'Rubric drafted! Double-check the expected answers.';
    } else {
      showStatusBanner(
        els.rubricStatusBanner,
        els.rubricStatusText,
        `Drafted rubric looks sparse (${count} problem${count === 1 ? '' : 's'}). Check Raw JSON or fill in fields below.`,
        true,
      );
      nextTallyState = 'confused';
      nextTallyLine = 'Rubric looks a bit sparse — peek at Raw JSON or edit the fields below.';
    }
  } catch (err) {
    showInlineError(els.rubricError, formatApiError(err));
    nextTallyState = 'oops';
    nextTallyLine = 'Couldn’t draft that rubric — see details below.';
  } finally {
    liveState.isDraftingRubric = false;
    updateLiveControls();
    tallySet(nextTallyState, nextTallyLine);
  }
}

export async function runRegrade() {
  if (liveState.isRegrading) return;
  const { baseUrl } = getApiConfig();
  if (!baseUrl) {
    showInlineError(els.rubricError, 'Enter your API Base URL in Advanced → API Settings first.');
    tallySet('eye-roll', 'Add your API Base URL under Advanced first.');
    return;
  }
  if (liveState.ocrPages.length === 0 || !liveState.rubric) {
    showInlineError(els.rubricError, 'Read pages in Step 1 (or load OCR JSON) and load a rubric first.');
    tallySet('eye-roll', 'I need OCR pages and a rubric before regrading.');
    return;
  }

  liveState.isRegrading = true;
  showInlineError(els.rubricError, '');
  showStatusBanner(els.rubricStatusBanner, els.rubricStatusText, '');
  updateLiveControls();
  tallySet('focused', 'Regrading with your rubric (zero AI)…');

  try {
    const endMode = beginMode('math', 'Deterministic math engine check');
    let resp;
    try {
      resp = await fetch(`${baseUrl}/regrade`, {
        method: 'POST',
        headers: buildApiHeaders(true),
        body: JSON.stringify({
          ocr_pages: buildApiOcrPagesPayload(),
          rubric: buildApiRubricPayload(),
        }),
      });
    } finally {
      endMode();
    }
    const bodyText = await resp.text();
    if (!resp.ok) {
      throw new Error(formatApiError(null, resp.status, bodyText));
    }
    const data = JSON.parse(bodyText);
    const updatedFeedback = data.feedback && typeof data.feedback === 'object' ? data.feedback : data;

    rcState.feedbackData = updatedFeedback;
    rcState.feedbackFileName = 'feedback_regraded.json';
    els.rcFbName.textContent = rcState.feedbackFileName;

    // Also update Step 3 preview state in memory if ready
    const freshFbIds = [
      ...(Array.isArray(updatedFeedback?.submissions) ? updatedFeedback.submissions.map((s) => s?.submission_id) : []),
      ...(Array.isArray(updatedFeedback?.pages) ? updatedFeedback.pages.map((pg) => pg?.submission_id) : []),
    ].filter(Boolean);
    clearStaleReviewStateIfMismatch(freshFbIds);
    applyFeedbackDataToStep3(updatedFeedback, rcState.feedbackFileName, { fromStep2: true });

    updateRcButtons();
    updateRcProgressUI();
    renderRcProblemPills();
    renderRcClusters();
    if (typeof hooks.autoPopulateSummary === 'function') {
      try { hooks.autoPopulateSummary(); } catch { /* non-fatal */ }
    }
    collapseStep2SetupPanels(Array.isArray(liveState.rubric?.problems) ? liveState.rubric.problems.length : 0);

    const pageCount = Array.isArray(updatedFeedback.pages) ? updatedFeedback.pages.length : liveState.ocrPages.length;
    showStatusBanner(
      els.rubricStatusBanner,
      els.rubricStatusText,
      `Regraded ${pageCount} page${pageCount === 1 ? '' : 's'} with zero AI calls.`,
      false,
    );
    tallySet('impressed', 'Regrade complete! Scores and badges updated.');
  } catch (err) {
    showInlineError(els.rubricError, formatApiError(err));
    tallySet('oops', 'Regrade failed — check the message below.');
  } finally {
    liveState.isRegrading = false;
    updateLiveControls();
  }
}

export function buildSingleProblemClusterBody(problemLabel, rubricEntry, ocrPages = liveState.ocrPages) {
  const target = String(problemLabel ?? '').trim().toLowerCase();
  const apiPages = buildApiOcrPagesPayload(ocrPages);
  const filteredPages = [];
  for (const page of apiPages) {
    const tr = page.page_transcription;
    if (tr && Array.isArray(tr.problems)) {
      const matchingProbs = tr.problems.filter((pr) => {
        const pl = String(pr?.problem_label ?? pr?.problem_id ?? '').trim().toLowerCase();
        return !target || !pl || pl === target;
      });
      if (matchingProbs.length > 0) {
        filteredPages.push({
          sanitized_page_number: page.sanitized_page_number,
          page_transcription: { ...tr, problems: matchingProbs },
        });
      }
    } else {
      filteredPages.push(page);
    }
  }
  return {
    ocr_pages: filteredPages.length > 0 ? filteredPages : apiPages,
    rubric: { rubrics: { [problemLabel]: rubricEntry } },
    min_ocr_conf: CLUSTER_MIN_OCR_CONF,
    model: CLUSTER_DEFAULT_MODEL,
  };
}

export async function runCluster() {
  if (liveState.isClustering) return;
  const { baseUrl } = getApiConfig();
  if (!baseUrl) {
    showInlineError(els.rubricError, 'Enter your API Base URL in Advanced → API Settings first.');
    tallySet('eye-roll', 'Add your API Base URL under Advanced first.');
    return;
  }
  if (liveState.ocrPages.length === 0 || !liveState.rubric) {
    showInlineError(els.rubricError, 'Read pages in Step 1 (or load OCR JSON) and load a rubric first.');
    tallySet('eye-roll', 'I need OCR pages and a rubric before grouping responses.');
    return;
  }

  liveState.isClustering = true;
  showInlineError(els.rubricError, '');
  showInlineError(els.rcError, '');
  updateLiveControls();

  const fullRubric = buildApiRubricPayload();
  const rubricEntries = Object.entries(fullRubric.rubrics || {});
  const totalProbs = rubricEntries.length;
  const mergedProblems = {};
  const failedLabels = [];
  let succeededCount = 0;

  try {
    if (totalProbs === 0) {
      throw new Error('No rubric problems found to cluster.');
    }

    for (let idx = 0; idx < totalProbs; idx += 1) {
      const [label, entry] = rubricEntries[idx];
      const msg = `Clustering problem ${idx + 1} of ${totalProbs} (${label})…`;
      showStatusBanner(els.rubricStatusBanner, els.rubricStatusText, msg, false);
      tallySet('thinking', msg);

      try {
        const endMode = beginMode('ai', `Clustering anonymous student errors (Problem ${label})`);
        let resp;
        try {
          resp = await fetch(`${baseUrl}/cluster`, {
            method: 'POST',
            headers: buildApiHeaders(true),
            body: JSON.stringify(buildSingleProblemClusterBody(label, entry, liveState.ocrPages)),
          });
        } finally {
          endMode();
        }
        const bodyText = await resp.text();
        if (!resp.ok) {
          throw new Error(formatApiError(null, resp.status, bodyText));
        }
        const data = JSON.parse(bodyText);
        const payload = data.review_clusters && typeof data.review_clusters === 'object' ? data.review_clusters : data;

        if (payload && payload.problems && typeof payload.problems === 'object') {
          Object.assign(mergedProblems, payload.problems);
          succeededCount += 1;
        } else if (payload && (Array.isArray(payload.clusters) || Array.isArray(payload.assignments))) {
          mergedProblems[label] = {
            problem_label: payload.problem_label ?? label,
            clusters: Array.isArray(payload.clusters) ? payload.clusters : [],
            assignments: Array.isArray(payload.assignments) ? payload.assignments : [],
          };
          succeededCount += 1;
        }
      } catch (probErr) {
        console.warn(`Cluster failed for problem ${label}:`, probErr);
        failedLabels.push(label);
      }
    }

    if (succeededCount === 0) {
      throw new Error(`All ${totalProbs} problem clustering requests failed — check your API settings.`);
    }

    const map = applyReviewClustersData({ problems: mergedProblems }, 'review_clusters_live.json', {
      fromLiveApi: true,
      resetActive: true,
    });

    const pCount = map.size;
    if (failedLabels.length > 0) {
      const warnMsg = `Grouped ${pCount} of ${totalProbs} problems (skipped: ${failedLabels.join(', ')}). Pick a problem below to review!`;
      showStatusBanner(els.rubricStatusBanner, els.rubricStatusText, warnMsg, true);
      showInlineError(els.rcError, `Note: clustering failed for problem${failedLabels.length === 1 ? '' : 's'} ${failedLabels.join(', ')}. Other groups loaded cleanly.`);
      tallySet('confused', `Grouped ${pCount} of ${totalProbs} problems — a few skipped, see note.`);
    } else {
      showStatusBanner(
        els.rubricStatusBanner,
        els.rubricStatusText,
        `Grouped responses across ${pCount} problem${pCount === 1 ? '' : 's'}. Pick a problem below to review!`,
        false,
      );
      tallySet('happy', `Grouped responses across ${pCount} problem${pCount === 1 ? '' : 's'} — click a problem to review!`);
    }
    if (els.rubricGoStep3Btn && fbState.feedbackData) {
      els.rubricGoStep3Btn.classList.remove('hidden');
    }
    if (els.rcProblemPills) {
      els.rcProblemPills.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  } catch (err) {
    const msg = formatApiError(err);
    showInlineError(els.rubricError, msg);
    showInlineError(els.rcError, msg);
    showStatusBanner(els.rubricStatusBanner, els.rubricStatusText, '', false);
    tallySet('oops', 'Clustering hit a snag — see details below.');
  } finally {
    liveState.isClustering = false;
    updateLiveControls();
  }
}


// ============================================================
// v38: Quiet Step 1 "Resume from saved OCR JSON" drawer
// ============================================================

let pendingResumeOcr = null;
let pendingResumeSnapshot = null;
let pendingResumeRubric = null;
let pendingResumeReview = null;

function updateResumeExtrasStatus() {
  if (!els.resumeExtrasStatus) return;
  const parts = [];
  if (pendingResumeRubric) parts.push(`Rubric: ${pendingResumeRubric.problemCount} problem${pendingResumeRubric.problemCount === 1 ? '' : 's'} (${pendingResumeRubric.fileName})`);
  if (pendingResumeReview) parts.push(`Review state: ${pendingResumeReview.fileName}`);
  els.resumeExtrasStatus.textContent = parts.length > 0 ? parts.join(' · ') : 'Optional: attach rubric.json or review_state.json to restore more of your session.';
}

export function downloadSafeSnapshotZip() {
  showInlineError(els.rubricError, '');
  let flushedRubric = null;
  if (liveState.rubric) {
    try {
      const built = buildExportableRubricState(
        liveState.rubric,
        els.rubricRawTextarea ? els.rubricRawTextarea.value : '',
      );
      if (built.rubric) {
        flushedRubric = built.rubric;
        liveState.rubric = built.rubric;
        if (built.usedRawTextarea) {
          renderRubricEditor();
        } else {
          syncRawRubricTextarea();
        }
      }
    } catch (err) {
      showInlineError(els.rubricError, err?.message || 'Fix Raw Rubric JSON before exporting snapshot.');
      showInlineError(els.resumeOcrError, err?.message || 'Fix Raw Rubric JSON before exporting snapshot.');
      tallySet('oops', 'Fix the Raw Rubric JSON syntax error before exporting snapshot.');
      return null;
    }
  }

  const hasReview = Boolean(
    (rcState.clusterEdits && Object.keys(rcState.clusterEdits).length > 0)
    || (rcState.studentOverrides && Object.keys(rcState.studentOverrides).length > 0)
    || rcState.activeProblemKey,
  );
  const reviewStatePayload = hasReview
    ? {
        version: 1,
        exported_at: new Date().toISOString(),
        activeProblemKey: rcState.activeProblemKey || null,
        clusterEdits: rcState.clusterEdits || {},
        studentOverrides: rcState.studentOverrides || {},
      }
    : null;

  const feedbackPayload = rcState.lastMergedFeedback || rcState.feedbackData || fbState.feedbackData || null;
  const summaryPayload = sumState.lastSummary || null;
  const prefsPayload = teacherPrefsState.current ? { ...teacherPrefsState.current } : null;
  const activityPayload = getActivityLog();

  try {
    const pkg = buildSafeSnapshotPackage({
      ocrPages: Array.isArray(liveState.ocrPages) && liveState.ocrPages.length > 0 ? liveState.ocrPages : null,
      rubric: flushedRubric,
      reviewState: reviewStatePayload,
      feedback: feedbackPayload,
      summary: summaryPayload,
      teacherPrefs: prefsPayload,
      activityLog: activityPayload,
    });
    const blob = new Blob([pkg.bytes], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    triggerDownload(url, pkg.filename);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    logModeEvent(
      'local',
      `Exported safe snapshot ${pkg.filename} (${pkg.includedFiles.length} anonymized files — no PDF, names, or keys)`,
    );
    tallySet('happy', `Downloaded safe snapshot ${pkg.filename} (anonymized only).`);
    return pkg;
  } catch (err) {
    const msg = err?.message || 'Could not build safe snapshot ZIP.';
    showInlineError(els.resumeOcrError, msg);
    showInlineError(els.rubricError, msg);
    tallySet('sad', 'Could not create snapshot ZIP.');
    return null;
  }
}

export async function handleResumeOcrFile(file) {
  pendingResumeOcr = null;
  pendingResumeSnapshot = null;
  if (els.resumeOcrApplyBtn) els.resumeOcrApplyBtn.disabled = true;
  showInlineError(els.resumeOcrError, '');
  if (!file) {
    if (els.resumeOcrStatus) els.resumeOcrStatus.textContent = 'No file selected yet.';
    return;
  }
  const lowerName = String(file.name || '').toLowerCase();
  const isZip = lowerName.endsWith('.zip') || file.type === 'application/zip' || file.type === 'application/x-zip-compressed';
  try {
    if (isZip) {
      const buf = new Uint8Array(await file.arrayBuffer());
      const res = parseSnapshotZip(buf);
      if (!res.ok) {
        if (els.resumeOcrStatus) els.resumeOcrStatus.textContent = 'Could not load snapshot ZIP.';
        showInlineError(els.resumeOcrError, res.error);
        return;
      }
      pendingResumeSnapshot = { ...res, fileName: file.name };
      if (els.resumeOcrStatus) {
        els.resumeOcrStatus.textContent = res.summaryText;
      }
      if (els.resumeOcrApplyBtn) {
        els.resumeOcrApplyBtn.textContent = (res.ocrPages?.length || res.rubric || res.reviewState)
          ? 'Restore snapshot & skip to Step 2'
          : 'Restore snapshot & open Step 4';
        els.resumeOcrApplyBtn.disabled = false;
      }
      return;
    }

    const text = await file.text();
    const res = parseSavedOcrJson(text);
    if (!res.ok) {
      if (els.resumeOcrStatus) els.resumeOcrStatus.textContent = 'Could not load that file.';
      showInlineError(els.resumeOcrError, res.error);
      return;
    }
    pendingResumeOcr = { ...res, fileName: file.name };
    const pWord = res.pageCount === 1 ? 'page' : 'pages';
    const sWord = res.studentCount === 1 ? 'student' : 'students';
    const idsPreview = res.submissionIds.length > 0
      ? ` (${res.submissionIds.slice(0, 6).join(', ')}${res.submissionIds.length > 6 ? ', …' : ''})`
      : '';
    if (els.resumeOcrStatus) {
      els.resumeOcrStatus.textContent = `Loaded ${res.pageCount} ${pWord} · ${res.studentCount} ${sWord}${idsPreview}`;
    }
    if (els.resumeOcrApplyBtn) {
      els.resumeOcrApplyBtn.textContent = 'Use saved OCR & skip to rubric / grading';
      els.resumeOcrApplyBtn.disabled = false;
    }
  } catch (err) {
    if (els.resumeOcrStatus) els.resumeOcrStatus.textContent = 'Could not read that file.';
    showInlineError(els.resumeOcrError, err?.message || 'Unexpected error reading file.');
  }
}

export async function handleResumeRubricFile(file) {
  pendingResumeRubric = null;
  showInlineError(els.resumeOcrError, '');
  if (!file) {
    updateResumeExtrasStatus();
    return;
  }
  try {
    const res = validateAndParseRubricJson(await file.text());
    if (!res.ok) {
      showInlineError(els.resumeOcrError, res.error);
      updateResumeExtrasStatus();
      return;
    }
    pendingResumeRubric = { data: res.data, problemCount: res.problemCount, fileName: file.name };
    updateResumeExtrasStatus();
  } catch (err) {
    showInlineError(els.resumeOcrError, err?.message || 'Could not read rubric JSON.');
  }
}

export async function handleResumeReviewFile(file) {
  pendingResumeReview = null;
  showInlineError(els.resumeOcrError, '');
  if (!file) {
    updateResumeExtrasStatus();
    return;
  }
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Review state JSON must be an object.');
    }
    pendingResumeReview = { data: parsed, fileName: file.name };
    updateResumeExtrasStatus();
  } catch (err) {
    showInlineError(els.resumeOcrError, `Invalid review state JSON: ${err?.message || 'could not parse file.'}`);
  }
}

export function applySavedOcrAndSkip() {
  if (pendingResumeSnapshot) {
    const snap = pendingResumeSnapshot;
    const restored = [];
    if (snap.ocrPages && snap.ocrPages.length > 0) {
      liveState.ocrPages = snap.ocrPages;
      restored.push(`${snap.ocrPages.length} OCR page${snap.ocrPages.length === 1 ? '' : 's'}`);
    }
    if (snap.rubric) {
      liveState.rubric = normalizeRubricData(snap.rubric);
      liveState.rubricFileName = 'rubric.json';
      renderRubricEditor();
      restored.push(`rubric (${liveState.rubric.problems.length} problem${liveState.rubric.problems.length === 1 ? '' : 's'})`);
    }
    if (snap.feedback) {
      applyFeedbackDataToStep3(snap.feedback, 'feedback.json (snapshot)');
      rcState.feedbackData = snap.feedback;
      rcState.lastMergedFeedback = snap.feedback;
      restored.push('feedback');
    }
    if (snap.reviewState && typeof hooks.restoreReviewState === 'function') {
      hooks.restoreReviewState(snap.reviewState);
      restored.push('review state');
    }
    if (snap.teacherPrefs && typeof hooks.restoreTeacherPrefs === 'function') {
      hooks.restoreTeacherPrefs(snap.teacherPrefs);
      restored.push('preferences');
    }
    if (snap.summary && typeof hooks.restoreSummary === 'function') {
      hooks.restoreSummary(snap.summary);
      restored.push('class summary');
    } else if (snap.feedback && typeof hooks.autoPopulateSummary === 'function') {
      try { hooks.autoPopulateSummary(); } catch { /* non-fatal */ }
    }

    const goToSummary = Boolean(
      (snap.summary || snap.feedback)
      && !(snap.ocrPages && snap.ocrPages.length > 0)
      && !snap.rubric
      && !snap.reviewState,
    );
    showInlineError(els.resumeOcrError, '');
    showStatusBanner(
      els.rubricStatusBanner,
      els.rubricStatusText,
      `Restored ${restored.join(' · ')} from ${snap.fileName || 'snapshot.zip'} (zero OCR calls).`,
      false,
    );
    updateLiveControls();
    logModeEvent('local', `Restored snapshot ${snap.fileName || 'snapshot.zip'} (${restored.join(' · ')}) locally — skipped OCR`);
    tallySet('happy', `Restored ${restored.join(' · ')} from snapshot.`);
    if (typeof hooks.switchTab === 'function') {
      hooks.switchTab(goToSummary ? 'summary' : 'review');
    }
    if (typeof hooks.syncNextStep === 'function') {
      hooks.syncNextStep();
    }
    return;
  }

  if (!pendingResumeOcr || !Array.isArray(pendingResumeOcr.pages) || pendingResumeOcr.pages.length === 0) {
    return;
  }
  const { pages, pageCount, studentCount, fileName } = pendingResumeOcr;
  liveState.ocrPages = pages;
  const restored = [`${pageCount} OCR page${pageCount === 1 ? '' : 's'}`];

  if (pendingResumeRubric) {
    liveState.rubric = normalizeRubricData(pendingResumeRubric.data);
    liveState.rubricFileName = pendingResumeRubric.fileName;
    renderRubricEditor();
    restored.push(`rubric (${liveState.rubric.problems.length} problems)`);
  }
  if (pendingResumeReview && typeof hooks.restoreReviewState === 'function') {
    hooks.restoreReviewState(pendingResumeReview.data);
    restored.push('review state');
  }

  showInlineError(els.resumeOcrError, '');
  showStatusBanner(
    els.rubricStatusBanner,
    els.rubricStatusText,
    `Restored ${restored.join(' + ')} from ${fileName || 'saved JSON'} (skipped OCR).`,
    false,
  );
  updateLiveControls();
  logModeEvent('local', `Restored ${restored.join(' + ')} (${studentCount} student${studentCount === 1 ? '' : 's'}) locally — skipped OCR`);
  tallySet('happy', `Restored ${restored.join(' + ')} — ready to review or grade.`);
  if (typeof hooks.switchTab === 'function') {
    hooks.switchTab('review');
  }
  if (typeof hooks.syncNextStep === 'function') {
    hooks.syncNextStep();
  }
}

export function bindResumeOcrEvents() {
  if (els.resumeOcrInput) {
    els.resumeOcrInput.addEventListener('change', () => {
      const file = els.resumeOcrInput.files?.[0] ?? null;
      handleResumeOcrFile(file);
      els.resumeOcrInput.value = '';
    });
  }
  if (els.resumeRubricInput) {
    els.resumeRubricInput.addEventListener('change', () => {
      const file = els.resumeRubricInput.files?.[0] ?? null;
      handleResumeRubricFile(file);
      els.resumeRubricInput.value = '';
    });
  }
  if (els.resumeReviewInput) {
    els.resumeReviewInput.addEventListener('change', () => {
      const file = els.resumeReviewInput.files?.[0] ?? null;
      handleResumeReviewFile(file);
      els.resumeReviewInput.value = '';
    });
  }
  if (els.resumeOcrApplyBtn) {
    els.resumeOcrApplyBtn.addEventListener('click', applySavedOcrAndSkip);
  }
  if (els.snapshotExportBtn) {
    els.snapshotExportBtn.addEventListener('click', downloadSafeSnapshotZip);
  }
  if (els.resumeSnapshotExportBtn) {
    els.resumeSnapshotExportBtn.addEventListener('click', downloadSafeSnapshotZip);
  }
}
