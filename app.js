import {
  formatTeacherPrefsSummary,
  getInitialPrefsDrawerOpen,
  hasSavedTeacherPrefs,
  saveTeacherPrefs,
  resetTeacherPrefs } from './js/triage.js';
import { initModeIndicator, updateNextStepHighlights } from './js/mode-indicator.js';
// TALLY Privacy Bridge v32 — Thin ES module bootstrapper & tab router.

import {
  teacherPrefsState,
  API_KEY_SESSION_KEY,
  API_URL_STORAGE_KEY,
  LOCAL_PDFJS_PATH,
  LOCAL_PDFJS_WORKER_PATH,
  LOCAL_PDFLIB_PATH,
  els,
  fbState,
  hooks,
  liveState,
  rcState,
  state,
  tallyMountState,
  sumState,
} from './js/state.js';
import {
  validateAndParseRubricJson,
  getClusterEditKey,
  inferMaxPointsForProblem,
  showInlineError,
  tallySet,
  triggerDownload,
  trimTrailingSlash,
  wireDropzone,
} from './js/utils.js';
import {
  clearOcrCheckpoint,
  initApiSettings,
  loadOcrCheckpoint,
  loadReviewStateFromStorage,
  saveReviewStateToStorage,
  testApiConnection,
  updateOcrCheckpointBanner,
} from './js/api.js';
import { bindNameMatchEvents } from './js/name-match.js';
import {
  applyFeedbackDataToStep3,
  exportAnnotatedPdf,
  getFbStudentChunks,
  handleFbCsvSelected,
  handleFbJsonSelected,
  handleFbPdfSelected,
  renderFbPreviewPage,
  showAllFbPreviewStudents,
  updateFbControls,
  updateFbSummaryUI,
} from './js/pdf-export.js';
import {
  buildMergedFeedbackJson,
  downloadMergedFeedback,
  exportReviewStateFile,
  handleRcClustersSelected,
  handleRcFbSelected,
  importReviewStateFile,
  renderRcClusters,
  renderRcProblemPills,
  sendMergedFeedbackToTab2,
  triggerTallyForClusterScore,
  updateRcButtons,
} from './js/review.js';
import {
  carryOverStep1ToStep3,
  checkLocalFileExists,
  clearAllBoxes,
  configurePdfWorker,
  deleteBoxById,
  getChunkCount,
  handleDownloadCsv,
  handleDownloadPdf,
  handlePdfSelected,
  refreshAllVisibleOffsets,
  renderPreviewChunk,
  renderSanitizedThumbsPage,
  runSanitization,
  syncClonesFromPage1,
  updateBadgePreview,
  updateControls,
  updateStep3InputsVisibility,
} from './js/redaction.js';
import { autoPopulateSummaryFromCurrentSession, bindSummaryEvents, renderSummaryBatchList, renderClassSummary, syncCurrentSessionToSummary, updateSummaryControls } from './js/summary.js';
import {
  addBlankRubricProblem,
  applyRawRubricJson,
  autoDraftRubricFromPage1,
  cancelLiveOcr,
  downloadOcrJson,
  downloadRubricJson,
  handlePresanitizedPdfSelected,
  importOcrJsonFile,
  loadRubricFile,
  renderRubricEditor,
  runCluster,
  runDraftRubric,
  runGradeAllPages,
  downloadSafeSnapshotZip,
  normalizeRubricData,
  runLiveOcr,
  runRegrade,
  syncRawRubricTextarea,
  bindResumeOcrEvents,
  updateLiveControls,
} from './js/live-workflow.js';

export function switchTab(tab) {
  state.activeTab = tab;
  const isHide = tab === 'redact' || tab === 'hide';
  const isReview = tab === 'review';
  const isDownload = tab === 'feedback' || tab === 'download';
  const isSummary = tab === 'summary';

  els.stepBtn1.classList.toggle('is-active', isHide);
  els.stepBtn1.setAttribute('aria-selected', String(isHide));
  els.panelHide.classList.toggle('hidden', !isHide);

  els.stepBtn2.classList.toggle('is-active', isReview);
  els.stepBtn2.setAttribute('aria-selected', String(isReview));
  els.panelReview.classList.toggle('hidden', !isReview);

  els.stepBtn3.classList.toggle('is-active', isDownload);
  els.stepBtn3.setAttribute('aria-selected', String(isDownload));
  els.panelDownload.classList.toggle('hidden', !isDownload);

  if (els.stepBtn4 && els.panelSummary) {
    els.stepBtn4.classList.toggle('is-active', isSummary);
    els.stepBtn4.setAttribute('aria-selected', String(isSummary));
    els.panelSummary.classList.toggle('hidden', !isSummary);
  }
  if (isSummary) {
    syncCurrentSessionToSummary();
    renderSummaryBatchList();
    updateSummaryControls();
  }

  if (isDownload) {
    if (!state.isPresanitizedImport && !state.hasAutoCarryover && state.pdfBytes && Array.isArray(state.lastCsvRows) && state.lastCsvRows.length > 0) {
      carryOverStep1ToStep3(state.lastCsvRows);
    } else {
      updateStep3InputsVisibility();
    }
    const baseFeedback = rcState.feedbackData || fbState.feedbackData;
    const hasClusterWork =
      rcState.problemsMap.size > 0 ||
      Object.keys(rcState.clusterEdits || {}).length > 0 ||
      Object.keys(rcState.studentOverrides || {}).length > 0;
    if (baseFeedback && hasClusterWork) {
      try {
        if (!rcState.feedbackData) rcState.feedbackData = baseFeedback;
        const { merged } = buildMergedFeedbackJson();
        rcState.lastMergedFeedback = merged;
        applyFeedbackDataToStep3(merged, rcState.feedbackFileName || 'feedback_merged.json', { fromStep2: true });
      } catch (err) {
        showInlineError(els.fbError, `Could not merge cluster grades for Step 3: ${err.message}`);
      }
    } else if (rcState.feedbackData && rcState.feedbackData !== fbState.feedbackData) {
      try {
        applyFeedbackDataToStep3(rcState.feedbackData, rcState.feedbackFileName || 'feedback_step2.json', { fromStep2: true });
      } catch (err) {
        showInlineError(els.fbError, `Could not sync feedback from Step 2: ${err.message}`);
      }
    }
  }
}

// --- Page 1 auto-cloning helpers ---

export async function initLibraries() {
  const missing = [];

  if (!window.PDFLib) {
    missing.push(`${LOCAL_PDFLIB_PATH} (pdf-lib global bundle)`);
  } else {
    state.pdfLib = window.PDFLib;
  }

  let pdfjsLib = null;
  try {
    pdfjsLib = await import(LOCAL_PDFJS_PATH);
  } catch {
    missing.push(`${LOCAL_PDFJS_PATH} (PDF.js ES module)`);
  }

  const workerOk =
    (typeof window.__PDF_WORKER_SOURCE__ === 'string' && window.__PDF_WORKER_SOURCE__.length > 0) ||
    (await checkLocalFileExists(LOCAL_PDFJS_WORKER_PATH));
  if (!workerOk) {
    missing.push(`${LOCAL_PDFJS_WORKER_PATH} (PDF.js worker module)`);
  }

  if (missing.length > 0) {
    els.missingList.innerHTML = '';
    for (const item of missing) {
      const li = document.createElement('li');
      li.textContent = item;
      els.missingList.appendChild(li);
    }
    els.missingBanner.classList.remove('hidden');
    state.libsReady = false;
    updateControls();
    updateFbControls();
    return;
  }

  configurePdfWorker(pdfjsLib);
  state.pdfjsLib = pdfjsLib;
  state.libsReady = true;
  els.missingBanner.classList.add('hidden');
  updateControls();
  updateFbControls();
}

export function bindEvents() {
  // Advanced Drawer (API settings, Show Tally, state export/load)
  els.advancedToggle.addEventListener('click', () => {
    const willOpen = els.advancedDrawer.classList.contains('hidden');
    els.advancedDrawer.classList.toggle('hidden', !willOpen);
    els.advancedToggle.setAttribute('aria-expanded', String(willOpen));
  });
  els.tallyVisibleToggle.addEventListener('change', () => {
    if (window.TallyCompanion) {
      window.TallyCompanion.setVisible(els.tallyVisibleToggle.checked);
    }
  });
  els.apiBaseUrl.addEventListener('change', () => {
    const trimmed = trimTrailingSlash(els.apiBaseUrl.value);
    els.apiBaseUrl.value = trimmed;
    try {
      localStorage.setItem(API_URL_STORAGE_KEY, trimmed);
    } catch {
      // Ignore storage errors
    }
  });
  els.apiAccessKey.addEventListener('input', () => {
    try {
      sessionStorage.setItem(API_KEY_SESSION_KEY, els.apiAccessKey.value);
    } catch {
      // Ignore storage errors
    }
  });
  els.apiKeyClearBtn.addEventListener('click', () => {
    els.apiAccessKey.value = '';
    try {
      sessionStorage.removeItem(API_KEY_SESSION_KEY);
    } catch {
      // Ignore storage errors
    }
  });
  els.apiTestBtn.addEventListener('click', testApiConnection);

  // 3-step wizard navigation
  els.stepBtn1.addEventListener('click', () => switchTab('redact'));
  els.stepBtn2.addEventListener('click', () => switchTab('review'));
  els.stepBtn3.addEventListener('click', () => switchTab('feedback'));
  if (els.stepBtn4) {
    els.stepBtn4.addEventListener('click', () => switchTab('summary'));
  }

  // Tab 1: Redact
  els.pdfInput.addEventListener('change', () => {
    handlePdfSelected(els.pdfInput.files?.[0] ?? null);
  });
  els.presanitizedPdfInput.addEventListener('change', () => {
    handlePresanitizedPdfSelected(els.presanitizedPdfInput.files?.[0] ?? null);
    els.presanitizedPdfInput.value = '';
  });

  els.pagesPerSubmission.addEventListener('change', () => {
    const parsed = parseInt(els.pagesPerSubmission.value, 10);
    const clamped = Number.isFinite(parsed) ? Math.max(1, Math.min(50, parsed)) : 1;
    els.pagesPerSubmission.value = String(clamped);
    state.pagesPerSubmission = clamped;
    if (state.clonePage1Boxes) {
      syncClonesFromPage1();
    }
    const maxChunk = Math.max(0, getChunkCount() - 1);
    if (state.previewChunkIndex > maxChunk) {
      state.previewChunkIndex = maxChunk;
    }
    updateControls();
    renderPreviewChunk();
  });

  els.idPrefix.addEventListener('input', () => {
    state.idPrefix = els.idPrefix.value;
    updateBadgePreview();
  });

  els.clonePage1Toggle.addEventListener('change', () => {
    state.clonePage1Boxes = els.clonePage1Toggle.checked;
    if (state.clonePage1Boxes) {
      syncClonesFromPage1();
    }
    refreshAllVisibleOffsets();
  });

  els.prevChunkBtn.addEventListener('click', () => {
    if (state.previewChunkIndex > 0) {
      state.previewChunkIndex -= 1;
      updateControls();
      renderPreviewChunk();
    }
  });

  els.nextChunkBtn.addEventListener('click', () => {
    if (state.previewChunkIndex < getChunkCount() - 1) {
      state.previewChunkIndex += 1;
      updateControls();
      renderPreviewChunk();
    }
  });

  els.clearAllBtn.addEventListener('click', () => {
    clearAllBoxes();
    refreshAllVisibleOffsets();
  });

  els.sanitizeBtn.addEventListener('click', runSanitization);
  els.downloadPdfBtn.addEventListener('click', handleDownloadPdf);
  els.downloadCsvBtn.addEventListener('click', handleDownloadCsv);

  document.addEventListener('keydown', (event) => {
    if (state.activeTab !== 'redact' || state.isProcessing || !state.selectedBox) return;
    if (event.key !== 'Delete' && event.key !== 'Backspace') return;
    const active = document.activeElement;
    if (
      active &&
      (active.tagName === 'INPUT' ||
        active.tagName === 'TEXTAREA' ||
        active.tagName === 'SELECT' ||
        active.isContentEditable)
    ) {
      return;
    }
    event.preventDefault();
    const { offset, boxId } = state.selectedBox;
    if (deleteBoxById(offset, boxId)) {
      refreshAllVisibleOffsets();
    }
  });

  // Tab 2: Apply Feedback
  els.fbPdfInput.addEventListener('change', () => {
    handleFbPdfSelected(els.fbPdfInput.files?.[0] ?? null);
  });
  els.fbCsvInput.addEventListener('change', () => {
    handleFbCsvSelected(els.fbCsvInput.files?.[0] ?? null);
  });
  els.fbJsonInput.addEventListener('change', () => {
    handleFbJsonSelected(els.fbJsonInput.files?.[0] ?? null);
  });

  wireDropzone(els.fbPdfDrop, handleFbPdfSelected);
  wireDropzone(els.fbCsvDrop, handleFbCsvSelected);
  wireDropzone(els.fbJsonDrop, handleFbJsonSelected);

  els.fbOptBadges.addEventListener('change', () => {
    fbState.showBadges = els.fbOptBadges.checked;
    updateFbSummaryUI();
    renderFbPreviewPage();
  });
  els.fbOptNotes.addEventListener('change', () => {
    fbState.showNotes = els.fbOptNotes.checked;
    renderFbPreviewPage();
  });
  els.fbOptScore.addEventListener('change', () => {
    fbState.showScore = els.fbOptScore.checked;
    renderFbPreviewPage();
  });


  els.fbPrevPageBtn.addEventListener('click', () => {
    if (fbState.previewIndex > 0) {
      fbState.previewIndex -= 1;
      fbState.chunkSubPage = 0;
      updateFbControls();
      renderFbPreviewPage();
    }
  });
  els.fbNextPageBtn.addEventListener('click', () => {
    const chunks = getFbStudentChunks();
    if (fbState.previewIndex < chunks.length - 1) {
      fbState.previewIndex += 1;
      fbState.chunkSubPage = 0;
      updateFbControls();
      renderFbPreviewPage();
    }
  });

  els.fbDownloadBtn.addEventListener('click', exportAnnotatedPdf);

  // Tab 3: Review & Clusters
  els.rcFbInput.addEventListener('change', () => {
    handleRcFbSelected(els.rcFbInput.files?.[0] ?? null);
  });
  els.rcClustersInput.addEventListener('change', () => {
    handleRcClustersSelected(els.rcClustersInput.files?.[0] ?? null);
  });
  wireDropzone(els.rcFbDrop, handleRcFbSelected);
  wireDropzone(els.rcClustersDrop, handleRcClustersSelected);

  els.rcExportStateBtn.addEventListener('click', exportReviewStateFile);
  els.rcImportStateInput.addEventListener('change', () => {
    importReviewStateFile(els.rcImportStateInput.files?.[0] ?? null);
    els.rcImportStateInput.value = '';
  });
  els.rcDownloadFbBtn.addEventListener('click', downloadMergedFeedback);
  els.rcSendToFbBtn.addEventListener('click', sendMergedFeedbackToTab2);

  // Live OCR & Advanced OCR JSON listeners
  els.ocrRunBtn.addEventListener('click', runLiveOcr);
  els.ocrCancelBtn.addEventListener('click', cancelLiveOcr);
  els.ocrGoStep2Btn.addEventListener('click', () => switchTab('review'));
  els.ocrDownloadBtn.addEventListener('click', downloadOcrJson);
  els.ocrImportInput.addEventListener('change', () => {
    importOcrJsonFile(els.ocrImportInput.files?.[0] ?? null);
    els.ocrImportInput.value = '';
  });

  // Step 2 Rubric Editor & Live API listeners
  els.rubricToggleBtn.addEventListener('click', () => {
    const isHidden = els.rubricBody.classList.toggle('hidden');
    els.rubricToggleBtn.textContent = isHidden ? 'Show Editor' : 'Hide Editor';
    els.rubricToggleBtn.setAttribute('aria-expanded', String(!isHidden));
  });
  els.rubricDraftImageInput.addEventListener('change', () => {
    const f = els.rubricDraftImageInput.files?.[0] ?? null;
    liveState.rubricDraftImageFile = f;
    els.rubricDraftImageName.textContent = f ? f.name : 'No image attached';
  });
  els.rubricAutodraftBtn.addEventListener('click', () => autoDraftRubricFromPage1({ silentSwitch: false }));
  els.rubricDraftBtn.addEventListener('click', runDraftRubric);
  els.rubricFileInput.addEventListener('change', () => {
    loadRubricFile(els.rubricFileInput.files?.[0] ?? null);
    els.rubricFileInput.value = '';
  });
  els.rubricAddProblemBtn.addEventListener('click', addBlankRubricProblem);
  els.rubricDownloadBtn.addEventListener('click', downloadRubricJson);
  els.rubricRawToggleBtn.addEventListener('click', () => {
    liveState.rubricRawOpen = !liveState.rubricRawOpen;
    els.rubricRawWrap.classList.toggle('hidden', !liveState.rubricRawOpen);
    els.rubricRawToggleBtn.setAttribute('aria-expanded', String(liveState.rubricRawOpen));
    if (liveState.rubricRawOpen) syncRawRubricTextarea();
  });
  els.rubricRawApplyBtn.addEventListener('click', applyRawRubricJson);
  els.rubricRegradeBtn.addEventListener('click', runRegrade);
  els.rubricClusterBtn.addEventListener('click', runCluster);
  if (els.rcRunClusterBtn) els.rcRunClusterBtn.addEventListener('click', runCluster);
  if (els.rcEmptyClusterBtn) els.rcEmptyClusterBtn.addEventListener('click', runCluster);
  els.rubricGradeAllBtn.addEventListener('click', runGradeAllPages);
  if (els.ocrResumeBtn) {
    els.ocrResumeBtn.addEventListener('click', () => runLiveOcr({ resume: true }));
  }
  if (els.ocrPartialBtn) {
    els.ocrPartialBtn.addEventListener('click', () => {
      if (liveState.savedCheckpoint && Array.isArray(liveState.savedCheckpoint.pages)) {
        const blob = new Blob([JSON.stringify({ schema_version: '1.0', partial: true, ...liveState.savedCheckpoint }, null, 2)], { type: 'application/json' });
        triggerDownload(URL.createObjectURL(blob), `ocr_partial_${state.fileStem || 'document'}.json`);
      } else {
        downloadOcrJson();
      }
    });
  }
  if (els.ocrClearCheckpointBtn) {
    els.ocrClearCheckpointBtn.addEventListener('click', () => {
      clearOcrCheckpoint();
      tallySet('idle', 'Cleared saved OCR checkpoint.');
    });
  }
  if (els.sanThumbsPrev) {
    els.sanThumbsPrev.addEventListener('click', () => {
      state.sanThumbsPage = Math.max(0, (Number(state.sanThumbsPage) || 0) - 1);
      renderSanitizedThumbsPage();
    });
  }
  if (els.sanThumbsNext) {
    els.sanThumbsNext.addEventListener('click', () => {
      state.sanThumbsPage = (Number(state.sanThumbsPage) || 0) + 1;
      renderSanitizedThumbsPage();
    });
  }
  if (els.fbChunkPrev) {
    els.fbChunkPrev.addEventListener('click', () => {
      fbState.chunkSubPage = Math.max(0, (Number(fbState.chunkSubPage) || 0) - 1);
      renderFbPreviewPage();
    });
  }
  if (els.fbChunkNext) {
    els.fbChunkNext.addEventListener('click', () => {
      fbState.chunkSubPage = (Number(fbState.chunkSubPage) || 0) + 1;
      renderFbPreviewPage();
    });
  }
  if (els.rubricGoStep3Btn) {
    els.rubricGoStep3Btn.addEventListener('click', () => switchTab('feedback'));
  }
  if (els.step1BlankQuizInput) {
    els.step1BlankQuizInput.addEventListener('change', async () => {
      const f = els.step1BlankQuizInput.files?.[0] ?? null;
      if (!f) return;
      const isJson = String(f.name || '').toLowerCase().endsWith('.json') || f.type === 'application/json';
      if (isJson) {
        try {
          const parsed = validateAndParseRubricJson(await f.text());
          if (!parsed.ok) {
            if (els.step1BlankQuizName) els.step1BlankQuizName.textContent = parsed.error;
            tallySet('oops', 'Could not read that rubric file — check the format.');
            return;
          }
          liveState.rubricDraftImageFile = null;
          liveState.rubric = normalizeRubricData(parsed.data);
          liveState.rubricFileName = f.name;
          liveState.rubricLoadedFromStep1 = true;
          renderRubricEditor();
          updateLiveControls();
          const n = liveState.rubric.problems.length;
          const msg = `Rubric loaded (${n} problem${n === 1 ? '' : 's'}) — will skip rubric generation`;
          if (els.step1BlankQuizName) els.step1BlankQuizName.textContent = msg;
          if (els.step1BlankQuizClearBtn) els.step1BlankQuizClearBtn.classList.remove('hidden');
          if (els.s1OptionalDetails) els.s1OptionalDetails.open = false;
          if (els.s1OptionalSummaryLine) els.s1OptionalSummaryLine.textContent = `Rubric loaded · ${f.name} (click to change)`;
          tallySet('happy', `${msg}!`);
        } catch (err) {
          if (els.step1BlankQuizName) els.step1BlankQuizName.textContent = err?.message || 'Could not parse rubric file.';
          tallySet('oops', 'Could not read that rubric file.');
        }
        return;
      }
      liveState.rubricLoadedFromStep1 = false;
      liveState.rubricDraftImageFile = f;
      if (els.step1BlankQuizName) els.step1BlankQuizName.textContent = f.name;
      if (els.rubricDraftImageName) els.rubricDraftImageName.textContent = f.name;
      if (els.step1BlankQuizClearBtn) els.step1BlankQuizClearBtn.classList.toggle('hidden', !f);
      if (els.s1OptionalDetails) els.s1OptionalDetails.open = false;
      if (els.s1OptionalSummaryLine) els.s1OptionalSummaryLine.textContent = `Blank quiz attached · ${f.name} (click to change)`;
      tallySet('happy', `Got your blank copy (${f.name}) — I'll use it for a cleaner rubric!`);
    });
  }
  if (els.step1BlankQuizClearBtn) {
    els.step1BlankQuizClearBtn.addEventListener('click', () => {
      liveState.rubricDraftImageFile = null;
      if (liveState.rubricLoadedFromStep1) {
        liveState.rubric = null;
        liveState.rubricFileName = '';
        liveState.rubricLoadedFromStep1 = false;
        renderRubricEditor();
        updateLiveControls();
      }
      if (els.step1BlankQuizInput) els.step1BlankQuizInput.value = '';
      if (els.step1BlankQuizName) els.step1BlankQuizName.textContent = 'No blank copy or rubric attached (Tally will draft one from Student 1)';
      if (els.rubricDraftImageName) els.rubricDraftImageName.textContent = 'No file attached';
      els.step1BlankQuizClearBtn.classList.add('hidden');
      if (els.s1OptionalDetails) els.s1OptionalDetails.open = true;
      if (els.s1OptionalSummaryLine) els.s1OptionalSummaryLine.textContent = 'Skips or improves rubric drafting';
    });
  }
  if (els.fbReplaceFilesBtn) {
    els.fbReplaceFilesBtn.addEventListener('click', () => {
      state.fbReplaceExpanded = !state.fbReplaceExpanded;
      els.fbReplaceFilesBtn.textContent = state.fbReplaceExpanded ? 'Hide upload boxes' : 'Replace files';
      updateStep3InputsVisibility();
    });
  }

  // Step 2 keyboard-first review shortcuts (J/K or arrows, 0-5 score, Enter next)
  document.addEventListener('keydown', (event) => {
    if (state.activeTab !== 'review') return;
    const active = document.activeElement;
    if (
      active &&
      (active.tagName === 'INPUT' ||
        active.tagName === 'TEXTAREA' ||
        active.tagName === 'SELECT' ||
        active.isContentEditable)
    ) {
      return;
    }
    const prob = rcState.activeProblemKey ? rcState.problemsMap.get(rcState.activeProblemKey) : null;
    if (!prob || prob.clusters.length === 0) return;

    const key = event.key;
    if (key === 'j' || key === 'J' || key === 'ArrowDown') {
      event.preventDefault();
      rcState.activeClusterIndex = Math.min(prob.clusters.length - 1, rcState.activeClusterIndex + 1);
      renderRcClusters();
      const target = els.rcClustersContainer.querySelector(`[data-cluster-index="${rcState.activeClusterIndex}"]`);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else if (key === 'k' || key === 'K' || key === 'ArrowUp') {
      event.preventDefault();
      rcState.activeClusterIndex = Math.max(0, rcState.activeClusterIndex - 1);
      renderRcClusters();
      const target = els.rcClustersContainer.querySelector(`[data-cluster-index="${rcState.activeClusterIndex}"]`);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else if (/^[0-5]$/.test(key)) {
      const cluster = prob.clusters[rcState.activeClusterIndex];
      if (!cluster) return;
      const cid = String(cluster?.cluster_id ?? cluster?.id ?? 'unknown');
      const cKey = getClusterEditKey(prob.key, cid);
      if (!rcState.clusterEdits[cKey]) rcState.clusterEdits[cKey] = { points: '', feedback: String(cluster?.draft_feedback ?? '') };
      const inferredMax = inferMaxPointsForProblem(prob.key);
      const val = inferredMax !== null ? Math.min(inferredMax, Number(key)) : Number(key);
      rcState.clusterEdits[cKey].points = String(val);
      saveReviewStateToStorage();
      renderRcClusters();
      triggerTallyForClusterScore(cluster, val, inferredMax);
    } else if (key === 'Enter') {
      event.preventDefault();
      rcState.activeClusterIndex = (rcState.activeClusterIndex + 1) % prob.clusters.length;
      renderRcClusters();
      const target = els.rcClustersContainer.querySelector(`[data-cluster-index="${rcState.activeClusterIndex}"]`);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  });
}


hooks.onNameMatchChanged = () => {
  updateSummaryControls();
  if (sumState.lastSummary) {
    renderClassSummary(sumState.lastSummary);
  }
};
hooks.onReviewStateSaved = updateRcButtons;
hooks.autoPopulateSummary = autoPopulateSummaryFromCurrentSession;
hooks.restoreReviewState = (data) => {
  if (!data || typeof data !== 'object') return;
  rcState.clusterEdits = data.clusterEdits && typeof data.clusterEdits === 'object' ? data.clusterEdits : {};
  rcState.studentOverrides = data.studentOverrides && typeof data.studentOverrides === 'object' ? data.studentOverrides : {};
  if (typeof data.activeProblemKey === 'string' && rcState.problemsMap.has(data.activeProblemKey)) {
    rcState.activeProblemKey = data.activeProblemKey;
  }
  saveReviewStateToStorage();
  renderRcProblemPills();
  renderRcClusters();
  updateRcButtons();
};
hooks.restoreTeacherPrefs = (prefs) => {
  if (!prefs || typeof prefs !== 'object') return;
  teacherPrefsState.current = saveTeacherPrefs(prefs);
  fbState.stampTriage = Boolean(teacherPrefsState.current.stampTriageSticker);
  syncPrefsToDom();
  if (rcState.problemsMap.size > 0) renderRcClusters();
  if (fbState.pdfDoc && fbState.matchedPages.length > 0) renderFbPreviewPage();
  if (sumState.lastSummary) renderClassSummary(sumState.lastSummary);
};
hooks.restoreSummary = (summary) => {
  if (!summary || typeof summary !== 'object') return;
  sumState.lastSummary = summary;
  renderClassSummary(summary);
  updateSummaryControls();
};
hooks.switchTab = switchTab;
hooks.updateLiveControls = updateLiveControls;


function syncPrefsToDom() {
  const p = teacherPrefsState.current;
  if (els.s2PrefsSummaryLine) {
    const presetLabel = p.gradingStyle === 'mastery'
      ? 'Mastery (4-level)'
      : p.gradingStyle === 'discrete'
        ? 'Discrete Partial'
        : p.gradingStyle === 'binary'
          ? 'Binary'
          : 'Traditional';
    els.s2PrefsSummaryLine.innerHTML = '';
    const mkPill = (cls, text) => {
      const s = document.createElement('span');
      s.className = `tier-pill ${cls}`;
      s.textContent = text;
      return s;
    };
    els.s2PrefsSummaryLine.append(
      mkPill('tier-pill-style', presetLabel),
      mkPill('tier-pill-ready', `Ready ≥${p.triageCutoffs.ready}%`),
      mkPill('tier-pill-almost', `Almost ≥${p.triageCutoffs.almost}%`),
      mkPill('tier-pill-notyet', `Not Yet <${p.triageCutoffs.almost}%`),
    );
  }
  if (els.prefGradingStyle) els.prefGradingStyle.value = p.gradingStyle;
  if (els.prefCutoffReady) els.prefCutoffReady.value = String(p.triageCutoffs.ready);
  if (els.prefCutoffAlmost) els.prefCutoffAlmost.value = String(p.triageCutoffs.almost);
  if (els.prefMasteryRow) {
    els.prefMasteryRow.classList.toggle('hidden', p.gradingStyle !== 'mastery');
  }
  [els.prefMastery0, els.prefMastery1, els.prefMastery2, els.prefMastery3].forEach((inp, i) => {
    if (inp) inp.value = p.masteryLabels[i] ?? '';
  });
  if (els.fbOptTriage) els.fbOptTriage.checked = Boolean(fbState.stampTriage);
}

function bindTeacherPrefsEvents() {
  if (els.s2PrefsDetails) {
    els.s2PrefsDetails.open = getInitialPrefsDrawerOpen(hasSavedTeacherPrefs());
  }
  syncPrefsToDom();
  const persistAndRefresh = () => {
    const next = {
      gradingStyle: els.prefGradingStyle?.value || 'traditional',
      masteryLabels: [
        els.prefMastery0?.value || 'Beginning',
        els.prefMastery1?.value || 'Progressing',
        els.prefMastery2?.value || 'Achieving',
        els.prefMastery3?.value || 'Extending',
      ],
      triageCutoffs: {
        ready: Number(els.prefCutoffReady?.value ?? 80),
        almost: Number(els.prefCutoffAlmost?.value ?? 50),
      },
      stampTriageSticker: Boolean(fbState.stampTriage),
    };
    teacherPrefsState.current = saveTeacherPrefs(next);
    syncPrefsToDom();
    if (rcState.problemsMap.size > 0) renderRcClusters();
    if (fbState.pdfDoc && fbState.matchedPages.length > 0) renderFbPreviewPage();
    if (sumState.lastSummary) renderClassSummary(sumState.lastSummary);
  };

  [els.prefGradingStyle, els.prefCutoffReady, els.prefCutoffAlmost, els.prefMastery0, els.prefMastery1, els.prefMastery2, els.prefMastery3].forEach((el) => {
    if (el) el.addEventListener('change', persistAndRefresh);
  });
  if (els.fbOptTriage) {
    els.fbOptTriage.addEventListener('change', () => {
      fbState.stampTriage = Boolean(els.fbOptTriage.checked);
      persistAndRefresh();
    });
  }
  if (els.prefResetBtn) {
    els.prefResetBtn.addEventListener('click', () => {
      teacherPrefsState.current = resetTeacherPrefs();
      fbState.stampTriage = teacherPrefsState.current.stampTriageSticker;
      syncPrefsToDom();
      if (rcState.problemsMap.size > 0) renderRcClusters();
      if (fbState.pdfDoc && fbState.matchedPages.length > 0) renderFbPreviewPage();
      if (sumState.lastSummary) renderClassSummary(sumState.lastSummary);
    });
  }
}

initModeIndicator();
bindTeacherPrefsEvents();
bindSummaryEvents();
let currentActiveTab = 'hide';
function syncNextStep() {
  updateNextStepHighlights({
    activeTab: currentActiveTab,
    hasPdf: Boolean(state.pdfDoc),
    hasRubric: Boolean(liveState.rubric && Array.isArray(liveState.rubric.problems) && liveState.rubric.problems.length > 0),
    hasGrades: Boolean(rcState.lastMergedFeedback || rcState.feedbackData || fbState.feedbackData),
    hasBatches: sumState.batches.length > 0,
    hasSummary: Boolean(sumState.lastSummary),
  });
}
hooks.switchTab = (tab) => {
  currentActiveTab = tab;
  switchTab(tab);
  syncNextStep();
};
hooks.syncNextStep = syncNextStep;
if (els.fbShowAllBtn) {
  els.fbShowAllBtn.addEventListener('click', showAllFbPreviewStudents);
}
bindNameMatchEvents();
bindResumeOcrEvents();
initApiSettings();
loadReviewStateFromStorage();
if (window.TallyCompanion && els.tallyMount) {
  window.TallyCompanion.mount(els.tallyMount);
  els.tallyVisibleToggle.checked = window.TallyCompanion.isVisible();
  tallyMountState.initialMountDone = true;
}
bindEvents();
updateBadgePreview();
updateRcButtons();
updateLiveControls();
renderRubricEditor();
initLibraries();
loadOcrCheckpoint().then(() => updateOcrCheckpointBanner());
syncNextStep();

function bindPilotTermsModal() {
  const trigger = document.getElementById('pilot-terms-btn');
  const modal = document.getElementById('pilot-terms-modal');
  const closeBtn = document.getElementById('pilot-terms-close-btn');
  const closeX = document.getElementById('pilot-terms-close-x');
  if (!trigger || !modal) return;

  const openModal = () => {
    modal.classList.remove('hidden');
    if (closeBtn) closeBtn.focus();
  };
  const closeModal = () => {
    if (modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    trigger.focus();
  };

  trigger.addEventListener('click', openModal);
  if (closeBtn) closeBtn.addEventListener('click', closeModal);
  if (closeX) closeX.addEventListener('click', closeModal);
  modal.addEventListener('click', (event) => {
    if (event.target === modal) closeModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !modal.classList.contains('hidden')) {
      event.preventDefault();
      closeModal();
    }
  });
}
bindPilotTermsModal();


function bindFooterDownloadsDrawer() {
  if (els.footerOcrExportBtn && els.ocrDownloadBtn) {
    els.footerOcrExportBtn.addEventListener('click', () => els.ocrDownloadBtn.click());
  }
  if (els.footerRubricExportBtn) {
    els.footerRubricExportBtn.addEventListener('click', downloadRubricJson);
  }
  if (els.footerReviewExportBtn) {
    els.footerReviewExportBtn.addEventListener('click', exportReviewStateFile);
  }
  if (els.footerSnapshotExportBtn) {
    els.footerSnapshotExportBtn.addEventListener('click', downloadSafeSnapshotZip);
  }
  if (els.footerSummaryExportBtn && els.sumExportBtn) {
    els.footerSummaryExportBtn.addEventListener('click', () => els.sumExportBtn.click());
  }
}
bindFooterDownloadsDrawer();
