// TALLY Privacy Bridge — zero-network, client-side redaction & feedback stamper.
// Dependencies must live locally in ./lib/:
//   - ./lib/pdf.min.mjs
//   - ./lib/pdf.worker.min.mjs
//   - ./lib/pdf-lib.min.js
// No CDN fallback is used so student PDFs never trigger external network requests.

const LOCAL_PDFJS_PATH = './lib/pdf.min.mjs';
const LOCAL_PDFJS_WORKER_PATH = './lib/pdf.worker.min.mjs';
const LOCAL_PDFLIB_PATH = './lib/pdf-lib.min.js';

const CSV_HEADERS = [
  'submission_id',
  'page_id',
  'original_page_number',
  'chunk_index',
  'page_offset',
  'redacted_box_count',
];

const PREVIEW_MAX_WIDTH = 900;
const MIN_BOX_FRACTION = 0.005;
const MIN_RESIZE_FRACTION = 0.02;
const EXPORT_DPI = 200;
const EXPORT_JPEG_QUALITY = 0.92;
const ASPECT_RATIO_WARN_THRESHOLD = 0.02;

const state = {
  activeTab: 'redact',
  pdfjsLib: null,
  pdfLib: null,
  libsReady: false,

  fileName: '',
  fileStem: 'document',
  pdfDoc: null,
  numPages: 0,

  pagesPerSubmission: 1,
  idPrefix: 'SUB',

  previewChunkIndex: 0, // 0-based
  clonePage1Boxes: true,
  nextBoxId: 1,
  boxesByOffset: new Map(),
  suppressedCloneIdsByOffset: new Map(),
  selectedBox: null,

  isProcessing: false,
  lastPdfBlob: null,
  lastCsvBlob: null,
  lastPdfUrl: null,
  lastCsvUrl: null,
  lastPdfName: '',
  lastCsvName: '',
  pdfDownloaded: false,
  csvDownloaded: false,
  isPresanitizedImport: false,
  renderToken: 0,
};

const fbState = {
  pdfBytes: null,
  pdfDoc: null,
  pdfFileName: '',
  pdfFileStem: 'document',
  numPages: 0,
  pageSizesByNum: new Map(), // 1-based -> { width, height, rot, dispW, dispH }

  lookupByPageId: new Map(), // page_id -> { submission_id, page_id, original_page_number, ... }
  lookupFileName: '',

  feedbackData: null,
  feedbackFileName: '',
  submissionsById: new Map(),

  matchedPages: [], // Array<{ pageId, submissionId, originalPageNumber, pageData, submissionData, aspectRatioDiff }>
  warnings: [],
  totalAnnotationsToStamp: 0,
  previewIndex: 0,
  renderToken: 0,

  showBadges: true,
  showNotes: true,
  showScore: true,
  includePrompt: false,
  isExporting: false,
};

const els = {
  // Advanced Drawer, Tally Toggle & 3-Step Wizard
  advancedToggle: document.getElementById('advanced-toggle'),
  advancedDrawer: document.getElementById('advanced-drawer'),
  tallyMount: document.getElementById('tally-companion-mount'),
  tallyVisibleToggle: document.getElementById('tally-visible-toggle'),

  apiBaseUrl: document.getElementById('api-base-url'),
  apiAccessKey: document.getElementById('api-access-key'),
  apiKeyClearBtn: document.getElementById('api-key-clear-btn'),
  apiTestBtn: document.getElementById('api-test-btn'),
  apiStatusPill: document.getElementById('api-status-pill'),

  stepBtn1: document.getElementById('step-btn-1'),
  stepBtn2: document.getElementById('step-btn-2'),
  stepBtn3: document.getElementById('step-btn-3'),
  stepBtn4: document.getElementById('step-btn-4'),
  panelHide: document.getElementById('panel-hide'),
  panelReview: document.getElementById('panel-review'),
  panelDownload: document.getElementById('panel-download'),
  panelSummary: document.getElementById('panel-summary'),
  sumDropzone: document.getElementById('sum-dropzone'),
  sumFilesInput: document.getElementById('sum-files-input'),
  sumAddCurrentBtn: document.getElementById('sum-add-current-btn'),
  sumCurrentHint: document.getElementById('sum-current-hint'),
  sumBatchList: document.getElementById('sum-batch-list'),
  sumMinGroupSize: document.getElementById('sum-min-group-size'),
  sumIncludeAi: document.getElementById('sum-include-ai'),
  sumShowNames: document.getElementById('sum-show-names'),
  sumGenerateBtn: document.getElementById('sum-generate-btn'),
  sumExportBtn: document.getElementById('sum-export-btn'),
  sumStatus: document.getElementById('sum-status'),
  sumError: document.getElementById('sum-error'),
  sumResults: document.getElementById('sum-results'),
  sumKpiStrip: document.getElementById('sum-kpi-strip'),
  sumBatchCompareCard: document.getElementById('sum-batch-compare-card'),
  sumBatchComparePlot: document.getElementById('sum-batch-compare-plot'),
  sumDistLegend: document.getElementById('sum-dist-legend'),
  sumDistributionsWrap: document.getElementById('sum-distributions-wrap'),
  sumReteachWrap: document.getElementById('sum-reteach-wrap'),
  sumGroupsMeta: document.getElementById('sum-groups-meta'),
  sumGroupsWrap: document.getElementById('sum-groups-wrap'),
  sumHeatmapWrap: document.getElementById('sum-heatmap-wrap'),
  nmDrawerDetails: document.getElementById('nm-drawer-details'),
  nmProgressPill: document.getElementById('nm-progress-pill'),
  nmExportCsvBtn: document.getElementById('nm-export-csv-btn'),
  nmClearBtn: document.getElementById('nm-clear-btn'),
  nmRosterInput: document.getElementById('nm-roster-input'),
  nmParseBtn: document.getElementById('nm-parse-btn'),
  nmRosterCount: document.getElementById('nm-roster-count'),
  nmRosterSearch: document.getElementById('nm-roster-search'),
  nmRosterChips: document.getElementById('nm-roster-chips'),
  nmUnmatchedOnly: document.getElementById('nm-unmatched-only'),
  nmCardsGrid: document.getElementById('nm-cards-grid'),

  missingBanner: document.getElementById('missing-libs-banner'),
  missingList: document.getElementById('missing-libs-list'),

  // Tab 1: Redact
  pdfInput: document.getElementById('pdf-input'),
  presanitizedPdfInput: document.getElementById('presanitized-pdf-input'),
  presanitizedStatus: document.getElementById('presanitized-status'),
  fileName: document.getElementById('file-name'),
  pdfSummary: document.getElementById('pdf-summary'),
  pdfError: document.getElementById('pdf-error'),

  pagesPerSubmission: document.getElementById('pages-per-submission'),
  idPrefix: document.getElementById('id-prefix'),
  badgePreview: document.getElementById('badge-preview'),
  chunkWarning: document.getElementById('chunk-warning'),
  chunkSummary: document.getElementById('chunk-summary'),

  prevChunkBtn: document.getElementById('prev-chunk-btn'),
  nextChunkBtn: document.getElementById('next-chunk-btn'),
  chunkIndicator: document.getElementById('chunk-indicator'),
  clonePage1Toggle: document.getElementById('clone-page1-toggle'),
  clearAllBtn: document.getElementById('clear-all-btn'),
  totalBoxesLabel: document.getElementById('total-boxes-label'),
  previewEmpty: document.getElementById('preview-empty'),
  previewGrid: document.getElementById('preview-grid'),

  sanitizeBtn: document.getElementById('sanitize-btn'),
  progressWrap: document.getElementById('progress-wrap'),
  progressLabel: document.getElementById('progress-label'),
  progressPercent: document.getElementById('progress-percent'),
  progressBarTrack: document.getElementById('progress-bar-track'),
  progressBarFill: document.getElementById('progress-bar-fill'),
  doneBanner: document.getElementById('done-banner'),
  doneSummary: document.getElementById('done-summary'),

  stepPdfCard: document.getElementById('step-pdf-card'),
  stepCsvCard: document.getElementById('step-csv-card'),
  pdfStepBadge: document.getElementById('pdf-step-badge'),
  csvStepBadge: document.getElementById('csv-step-badge'),
  pdfOutName: document.getElementById('pdf-out-name'),
  csvOutName: document.getElementById('csv-out-name'),
  pdfStepStatus: document.getElementById('pdf-step-status'),
  csvStepStatus: document.getElementById('csv-step-status'),
  downloadPdfBtn: document.getElementById('download-pdf-btn'),
  downloadCsvBtn: document.getElementById('download-csv-btn'),
  bothDownloadedNote: document.getElementById('both-downloaded-note'),
  sanitizeError: document.getElementById('sanitize-error'),

  // Tab 2: Apply Feedback
  fbPdfDrop: document.getElementById('fb-pdf-drop'),
  fbCsvDrop: document.getElementById('fb-csv-drop'),
  fbJsonDrop: document.getElementById('fb-json-drop'),
  fbPdfInput: document.getElementById('fb-pdf-input'),
  fbCsvInput: document.getElementById('fb-csv-input'),
  fbJsonInput: document.getElementById('fb-json-input'),
  fbPdfName: document.getElementById('fb-pdf-name'),
  fbCsvName: document.getElementById('fb-csv-name'),
  fbJsonName: document.getElementById('fb-json-name'),
  fbError: document.getElementById('fb-error'),

  fbStatPages: document.getElementById('fb-stat-pages'),
  fbStatStudents: document.getElementById('fb-stat-students'),
  fbStatAnnotations: document.getElementById('fb-stat-annotations'),
  fbStatWarnings: document.getElementById('fb-stat-warnings'),
  fbWarningsBox: document.getElementById('fb-warnings-box'),
  fbWarningsList: document.getElementById('fb-warnings-list'),

  fbOptBadges: document.getElementById('fb-opt-badges'),
  fbOptNotes: document.getElementById('fb-opt-notes'),
  fbOptScore: document.getElementById('fb-opt-score'),
  fbOptPrompt: document.getElementById('fb-opt-prompt'),

  fbPrevPageBtn: document.getElementById('fb-prev-page-btn'),
  fbNextPageBtn: document.getElementById('fb-next-page-btn'),
  fbPageIndicator: document.getElementById('fb-page-indicator'),
  fbPreviewEmpty: document.getElementById('fb-preview-empty'),
  fbPreviewWrap: document.getElementById('fb-preview-wrap'),
  fbPreviewMeta: document.getElementById('fb-preview-meta'),
  fbCanvasStage: document.getElementById('fb-canvas-stage'),

  fbDownloadBtn: document.getElementById('fb-download-btn'),
  fbOutNameHint: document.getElementById('fb-out-name-hint'),
  fbProgressWrap: document.getElementById('fb-progress-wrap'),
  fbProgressLabel: document.getElementById('fb-progress-label'),
  fbProgressPercent: document.getElementById('fb-progress-percent'),
  fbProgressTrack: document.getElementById('fb-progress-track'),
  fbProgressFill: document.getElementById('fb-progress-fill'),
  fbDoneBanner: document.getElementById('fb-done-banner'),
  fbDoneText: document.getElementById('fb-done-text'),

  // Tab 3: Review & Clusters
  rcFbDrop: document.getElementById('rc-fb-drop'),
  rcClustersDrop: document.getElementById('rc-clusters-drop'),
  rcFbInput: document.getElementById('rc-fb-input'),
  rcClustersInput: document.getElementById('rc-clusters-input'),
  rcFbName: document.getElementById('rc-fb-name'),
  rcClustersName: document.getElementById('rc-clusters-name'),
  rcExportStateBtn: document.getElementById('rc-export-state-btn'),
  rcImportStateInput: document.getElementById('rc-import-state-input'),
  rcAutosaveStatus: document.getElementById('rc-autosave-status'),
  rcError: document.getElementById('rc-error'),
  rcProgressSummary: document.getElementById('rc-progress-summary'),
  rcProgressBarWrap: document.getElementById('rc-progress-bar-wrap'),
  rcProgressFill: document.getElementById('rc-progress-fill'),
  rcProblemEmpty: document.getElementById('rc-problem-empty'),
  rcProblemPills: document.getElementById('rc-problem-pills'),
  rcClustersEmpty: document.getElementById('rc-clusters-empty'),
  rcClustersContainer: document.getElementById('rc-clusters-container'),
  rcDownloadFbBtn: document.getElementById('rc-download-fb-btn'),
  rcSendToFbBtn: document.getElementById('rc-send-to-fb-btn'),
  rcApplyStatus: document.getElementById('rc-apply-status'),
  rcApplyStatusText: document.getElementById('rc-apply-status-text'),

  // Advanced: OCR JSON download/import
  ocrDownloadBtn: document.getElementById('ocr-download-btn'),
  ocrImportInput: document.getElementById('ocr-import-input'),

  // Step 1: Live per-page OCR
  ocrRunBtn: document.getElementById('ocr-run-btn'),
  ocrCancelBtn: document.getElementById('ocr-cancel-btn'),
  ocrGoStep2Btn: document.getElementById('ocr-go-step2-btn'),
  ocrProgressWrap: document.getElementById('ocr-progress-wrap'),
  ocrProgressLabel: document.getElementById('ocr-progress-label'),
  ocrProgressPercent: document.getElementById('ocr-progress-percent'),
  ocrProgressTrack: document.getElementById('ocr-progress-track'),
  ocrProgressFill: document.getElementById('ocr-progress-fill'),
  ocrStatusBanner: document.getElementById('ocr-status-banner'),
  ocrStatusText: document.getElementById('ocr-status-text'),
  ocrError: document.getElementById('ocr-error'),

  // Step 2: Rubric Editor + Live Regrade / Cluster
  rcOcrChip: document.getElementById('rc-ocr-chip'),
  rubricStatusPill: document.getElementById('rubric-status-pill'),
  rubricToggleBtn: document.getElementById('rubric-toggle-btn'),
  rubricBody: document.getElementById('rubric-body'),
  rubricDraftPrompt: document.getElementById('rubric-draft-prompt'),
  rubricDraftImageInput: document.getElementById('rubric-draft-image-input'),
  rubricDraftImageName: document.getElementById('rubric-draft-image-name'),
  rubricAutodraftBtn: document.getElementById('rubric-autodraft-btn'),
  rubricDraftBtn: document.getElementById('rubric-draft-btn'),
  rubricFileInput: document.getElementById('rubric-file-input'),
  rubricAddProblemBtn: document.getElementById('rubric-add-problem-btn'),
  rubricDownloadBtn: document.getElementById('rubric-download-btn'),
  rubricFileName: document.getElementById('rubric-file-name'),
  rubricRawToggleBtn: document.getElementById('rubric-raw-toggle-btn'),
  rubricEmpty: document.getElementById('rubric-empty'),
  rubricProblemsContainer: document.getElementById('rubric-problems-container'),
  rubricRawWrap: document.getElementById('rubric-raw-wrap'),
  rubricRawTextarea: document.getElementById('rubric-raw-textarea'),
  rubricRawApplyBtn: document.getElementById('rubric-raw-apply-btn'),
  rubricRegradeBtn: document.getElementById('rubric-regrade-btn'),
  rubricClusterBtn: document.getElementById('rubric-cluster-btn'),
  rcRunClusterBtn: document.getElementById('rc-run-cluster-btn'),
  rcEmptyClusterBtn: document.getElementById('rc-empty-cluster-btn'),
  // v16 UX/UI upgrades
  tallyStickyBar: document.getElementById('tally-sticky-bar'),
  siteHeader: document.querySelector('.site-header'),
  step1BlankQuizInput: document.getElementById('step1-blank-quiz-input'),
  step1BlankQuizName: document.getElementById('step1-blank-quiz-name'),
  step1BlankQuizClearBtn: document.getElementById('step1-blank-quiz-clear-btn'),
  sanitizedSummaryLine: document.getElementById('sanitized-summary-line'),
  sanitizedPreviewsPanel: document.getElementById('sanitized-previews-panel'),
  firstStudentPreviewDetails: document.getElementById('first-student-preview-details'),
  firstStudentPreviewCaption: document.getElementById('first-student-preview-caption'),
  sanitizedThumbsGrid: document.getElementById('sanitized-thumbs-grid'),
  optionalBackupsDetails: document.getElementById('optional-backups-details'),
  rubricDraftProgressWrap: document.getElementById('rubric-draft-progress-wrap'),
  rubricDraftProgressLabel: document.getElementById('rubric-draft-progress-label'),
  rubricDraftProgressPercent: document.getElementById('rubric-draft-progress-percent'),
  rubricDraftProgressTrack: document.getElementById('rubric-draft-progress-track'),
  rubricDraftProgressFill: document.getElementById('rubric-draft-progress-fill'),
  gradeAllProgressWrap: document.getElementById('grade-all-progress-wrap'),
  gradeAllProgressLabel: document.getElementById('grade-all-progress-label'),
  gradeAllProgressPercent: document.getElementById('grade-all-progress-percent'),
  gradeAllProgressTrack: document.getElementById('grade-all-progress-track'),
  gradeAllProgressFill: document.getElementById('grade-all-progress-fill'),
  rubricGoStep3Btn: document.getElementById('rubric-go-step3-btn'),
  rcProblemExpectedBar: document.getElementById('rc-problem-expected-bar'),
  rcProblemExpectedMath: document.getElementById('rc-problem-expected-math'),
  fbCarryoverBanner: document.getElementById('fb-carryover-banner'),
  fbCarryoverSummary: document.getElementById('fb-carryover-summary'),
  fbReplaceFilesBtn: document.getElementById('fb-replace-files-btn'),
  fbInputsGrid: document.getElementById('fb-inputs-grid'),
  // v17 scalability / checkpoint / pagination refs
  ocrCheckpointBanner: document.getElementById('ocr-checkpoint-banner'),
  ocrCheckpointTitle: document.getElementById('ocr-checkpoint-title'),
  ocrCheckpointText: document.getElementById('ocr-checkpoint-text'),
  ocrResumeBtn: document.getElementById('ocr-resume-btn'),
  ocrPartialBtn: document.getElementById('ocr-partial-btn'),
  ocrClearCheckpointBtn: document.getElementById('ocr-clear-checkpoint-btn'),
  sanThumbsPager: document.getElementById('san-thumbs-pager'),
  sanThumbsPrev: document.getElementById('san-thumbs-prev'),
  sanThumbsInfo: document.getElementById('san-thumbs-info'),
  sanThumbsNext: document.getElementById('san-thumbs-next'),
  fbChunkPager: document.getElementById('fb-chunk-pager'),
  fbChunkPrev: document.getElementById('fb-chunk-prev'),
  fbChunkInfo: document.getElementById('fb-chunk-info'),
  fbChunkNext: document.getElementById('fb-chunk-next'),
  rubricGradeAllBtn: document.getElementById('rubric-grade-all-btn'),
  rubricStatusBanner: document.getElementById('rubric-status-banner'),
  rubricStatusText: document.getElementById('rubric-status-text'),
  rubricError: document.getElementById('rubric-error'),
};


let tallyBarPromoted = false;
let tallyInitialMountDone = false;

function promoteTallyBarToTop() {
  if (tallyBarPromoted) return;
  const bar = els.tallyStickyBar;
  const header = els.siteHeader;
  if (!bar || !header) return;
  tallyBarPromoted = true;
  if (header.parentNode) {
    header.parentNode.insertBefore(bar, header);
  }
  bar.classList.remove('is-below-header');
  bar.classList.add('is-promoted');
}

function setGenericProgress(wrap, labelEl, pctEl, trackEl, fillEl, current, total, labelText) {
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

function tallySet(nextState, optionalLine) {
  if (tallyInitialMountDone) {
    promoteTallyBarToTop();
  }
  if (window.TallyCompanion && typeof window.TallyCompanion.setState === 'function') {
    window.TallyCompanion.setState(nextState, optionalLine);
  }
}

function wrapBareLatexEnvs(text) {
  const s = String(text ?? '');
  if (!s.includes('\\begin{')) return s;
  if (/(\$\$|\$|\\\[|\\\()/.test(s)) return s;
  return s.replace(
    /(\\begin\{(?:align\*?|aligned|equation\*?|gather\*?|gathered|cases|matrix|pmatrix|bmatrix)\}[\s\S]*?\\end\{(?:align\*?|aligned|equation\*?|gather\*?|gathered|cases|matrix|pmatrix|bmatrix)\})/g,
    '$$$$\n$1\n$$$$',
  );
}

function renderMathIn(el) {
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

let katexRetryBound = false;

function scheduleKatexRetryForRubric() {
  if (katexRetryBound) return;
  katexRetryBound = true;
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

function renderRubricMathPreview(el, rawText) {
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

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

function createBoxId() {
  const id = `box_${state.nextBoxId}`;
  state.nextBoxId += 1;
  return id;
}

function getFileStem(filename) {
  const withoutExt = filename.replace(/\.pdf$/i, '').trim();
  const safe = withoutExt.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return safe || 'document';
}

function getNormalizedPrefix(raw) {
  return raw.trim().replace(/[^a-zA-Z0-9_-]+/g, '');
}

function getChunkCount() {
  if (!state.numPages) return 0;
  return Math.ceil(state.numPages / state.pagesPerSubmission);
}

function getBoxesForOffset(offset) {
  if (!state.boxesByOffset.has(offset)) {
    state.boxesByOffset.set(offset, []);
  }
  return state.boxesByOffset.get(offset);
}

function getSuppressedCloneIds(offset) {
  if (!state.suppressedCloneIdsByOffset.has(offset)) {
    state.suppressedCloneIdsByOffset.set(offset, new Set());
  }
  return state.suppressedCloneIdsByOffset.get(offset);
}

function getTotalBoxCount() {
  let total = 0;
  for (let offset = 0; offset < state.pagesPerSubmission; offset += 1) {
    total += getBoxesForOffset(offset).length;
  }
  return total;
}

function formatBoxCoords(box) {
  const pct = (v) => `${Math.round(v * 100)}%`;
  return `${pct(box.x)},${pct(box.y)} ${pct(box.w)}×${pct(box.h)}`;
}

// --- Tab Switching ---

function switchTab(tab) {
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

function syncClonesFromPage1() {
  if (!state.clonePage1Boxes) return;
  const page1Boxes = getBoxesForOffset(0);
  const pps = state.pagesPerSubmission;

  for (let offset = 1; offset < pps; offset += 1) {
    const targetBoxes = getBoxesForOffset(offset);
    const suppressed = getSuppressedCloneIds(offset);

    for (const srcBox of page1Boxes) {
      if (suppressed.has(srcBox.id)) continue;
      const existing = targetBoxes.find((b) => b.clonedFromId === srcBox.id);
      if (existing) {
        existing.x = srcBox.x;
        existing.y = srcBox.y;
        existing.w = srcBox.w;
        existing.h = srcBox.h;
      } else {
        targetBoxes.push({
          id: createBoxId(),
          x: srcBox.x,
          y: srcBox.y,
          w: srcBox.w,
          h: srcBox.h,
          clonedFromId: srcBox.id,
        });
      }
    }
  }
}

function addBoxToOffset(offset, rect) {
  const newBox = {
    id: createBoxId(),
    x: rect.x,
    y: rect.y,
    w: rect.w,
    h: rect.h,
    clonedFromId: null,
  };
  getBoxesForOffset(offset).push(newBox);
  state.selectedBox = { offset, boxId: newBox.id };

  if (offset === 0 && state.clonePage1Boxes) {
    syncClonesFromPage1();
  }
  return newBox;
}

function detachCloneIfNeeded(offset, box) {
  if (offset >= 1 && box.clonedFromId) {
    getSuppressedCloneIds(offset).add(box.clonedFromId);
    box.clonedFromId = null;
  }
}

function syncUpdatedPage1Box(page1Box) {
  if (!state.clonePage1Boxes) return;
  for (let offset = 1; offset < state.pagesPerSubmission; offset += 1) {
    if (getSuppressedCloneIds(offset).has(page1Box.id)) continue;
    const clone = getBoxesForOffset(offset).find((b) => b.clonedFromId === page1Box.id);
    if (clone) {
      clone.x = page1Box.x;
      clone.y = page1Box.y;
      clone.w = page1Box.w;
      clone.h = page1Box.h;
    }
  }
}

function removeLinkedClonesForPage1Box(page1BoxId) {
  for (const [offset, boxes] of state.boxesByOffset.entries()) {
    if (offset === 0) continue;
    const filtered = boxes.filter((b) => b.clonedFromId !== page1BoxId);
    if (filtered.length !== boxes.length) {
      state.boxesByOffset.set(offset, filtered);
      if (state.selectedBox && state.selectedBox.offset === offset) {
        const stillExists = filtered.some((b) => b.id === state.selectedBox.boxId);
        if (!stillExists) state.selectedBox = null;
      }
    }
    const suppressed = state.suppressedCloneIdsByOffset.get(offset);
    if (suppressed) {
      suppressed.delete(page1BoxId);
    }
  }
}

function deleteBoxById(offset, boxId) {
  const boxes = getBoxesForOffset(offset);
  const idx = boxes.findIndex((b) => b.id === boxId);
  if (idx === -1) return false;

  const [removed] = boxes.splice(idx, 1);

  if (state.selectedBox && state.selectedBox.offset === offset && state.selectedBox.boxId === boxId) {
    state.selectedBox = null;
  }

  if (offset === 0) {
    if (state.clonePage1Boxes) {
      removeLinkedClonesForPage1Box(removed.id);
    }
  } else if (removed.clonedFromId) {
    getSuppressedCloneIds(offset).add(removed.clonedFromId);
  }
  return true;
}

function clearOffsetBoxes(offset) {
  const boxes = getBoxesForOffset(offset);
  if (boxes.length === 0) return;

  if (offset === 0 && state.clonePage1Boxes) {
    for (const box of boxes) {
      removeLinkedClonesForPage1Box(box.id);
    }
  } else if (offset >= 1) {
    const suppressed = getSuppressedCloneIds(offset);
    for (const box of boxes) {
      if (box.clonedFromId) {
        suppressed.add(box.clonedFromId);
      }
    }
  }

  state.boxesByOffset.set(offset, []);
  if (state.selectedBox && state.selectedBox.offset === offset) {
    state.selectedBox = null;
  }
}

function clearAllBoxes() {
  state.boxesByOffset.clear();
  state.suppressedCloneIdsByOffset.clear();
  state.selectedBox = null;
}

function csvEscape(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsv(rows) {
  const lines = [CSV_HEADERS.map(csvEscape).join(',')];
  for (const row of rows) {
    lines.push(CSV_HEADERS.map((key) => csvEscape(row[key])).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

function cryptoRandomInt(maxExclusive) {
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

function generateSubmissionIds(chunkCount, prefix) {
  const cleanPrefix = getNormalizedPrefix(prefix);
  const formatId = (num, width) => {
    const padded = String(num).padStart(width, '0');
    return cleanPrefix ? `${cleanPrefix}-${padded}` : padded;
  };

  const digits = Math.max(4, String(chunkCount * 10).length);
  const maxNum = Math.pow(10, digits) - 1;
  const used = new Set();
  const ids = [];

  while (ids.length < chunkCount) {
    const candidate = 1 + cryptoRandomInt(maxNum);
    if (!used.has(candidate)) {
      used.add(candidate);
      ids.push(formatId(candidate, digits));
    }
  }
  return ids;
}

function updateBadgePreview() {
  const prefix = getNormalizedPrefix(state.idPrefix);
  els.badgePreview.textContent = prefix ? `${prefix}-0482-P1` : '0482-P1';
}

function showInlineError(el, message) {
  if (!message) {
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
}

function setProgress(current, total, label) {
  const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
  els.progressLabel.textContent = label;
  els.progressPercent.textContent = `${pct}%`;
  els.progressBarTrack.setAttribute('aria-valuenow', String(pct));
  els.progressBarFill.style.width = `${pct}%`;
}

function setFbProgress(current, total, label) {
  const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
  els.fbProgressLabel.textContent = label;
  els.fbProgressPercent.textContent = `${pct}%`;
  els.fbProgressTrack.setAttribute('aria-valuenow', String(pct));
  els.fbProgressFill.style.width = `${pct}%`;
}

function clearPreparedOutputs() {
  if (state.lastPdfUrl) {
    URL.revokeObjectURL(state.lastPdfUrl);
    state.lastPdfUrl = null;
  }
  if (state.lastCsvUrl) {
    URL.revokeObjectURL(state.lastCsvUrl);
    state.lastCsvUrl = null;
  }
  state.lastPdfBlob = null;
  state.lastCsvBlob = null;
  state.lastPdfName = '';
  state.lastCsvName = '';
  state.pdfDownloaded = false;
  state.csvDownloaded = false;
}

function triggerDownload(url, filename) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function updateDownloadStepUI() {
  const pdfDone = state.pdfDownloaded;
  const csvDone = state.csvDownloaded;
  const pdfActive = !pdfDone;
  const csvActive = pdfDone && !csvDone;

  els.stepPdfCard.classList.toggle('is-done', pdfDone);
  els.stepPdfCard.classList.toggle('is-active', pdfActive);
  els.pdfStepBadge.textContent = pdfDone ? '✓' : '1';
  els.pdfStepStatus.textContent = pdfDone ? 'Downloaded' : 'Next';
  els.downloadPdfBtn.classList.toggle('btn-primary', pdfActive);
  els.downloadPdfBtn.classList.toggle('btn-secondary', !pdfActive);

  els.stepCsvCard.classList.toggle('is-done', csvDone);
  els.stepCsvCard.classList.toggle('is-active', csvActive);
  els.csvStepBadge.textContent = csvDone ? '✓' : '2';
  els.csvStepStatus.textContent = csvDone ? 'Downloaded' : csvActive ? 'Next' : 'Ready';
  els.downloadCsvBtn.classList.toggle('btn-primary', csvActive);
  els.downloadCsvBtn.classList.toggle('btn-secondary', !csvActive);

  els.bothDownloadedNote.classList.toggle('hidden', !(pdfDone && csvDone));
}

function handleDownloadPdf() {
  if (!state.lastPdfUrl || !state.lastPdfName) return;
  triggerDownload(state.lastPdfUrl, state.lastPdfName);
  state.pdfDownloaded = true;
  updateDownloadStepUI();
  if (!state.csvDownloaded) {
    els.downloadCsvBtn.focus();
  }
}

function handleDownloadCsv() {
  if (!state.lastCsvUrl || !state.lastCsvName) return;
  triggerDownload(state.lastCsvUrl, state.lastCsvName);
  state.csvDownloaded = true;
  updateDownloadStepUI();
}

function configurePdfWorker(pdfjsLib) {
  if (!pdfjsLib?.GlobalWorkerOptions) return;

  if (typeof window.__PDF_WORKER_SOURCE__ === 'string' && window.__PDF_WORKER_SOURCE__.length > 0) {
    const workerBlob = new Blob([window.__PDF_WORKER_SOURCE__], { type: 'text/javascript' });
    pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(workerBlob);
    return;
  }

  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(LOCAL_PDFJS_WORKER_PATH, window.location.href).href;
}

async function checkLocalFileExists(url) {
  try {
    const resp = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    return resp.ok;
  } catch {
    return false;
  }
}

async function initLibraries() {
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

function updateChunkInfo() {
  const totalPages = state.numPages;
  const pps = state.pagesPerSubmission;
  const chunks = getChunkCount();

  if (!totalPages) {
    els.chunkWarning.classList.add('hidden');
    els.chunkSummary.textContent = '';
    els.chunkIndicator.textContent = 'Chunk —';
    return;
  }

  const remainder = totalPages % pps;
  if (remainder !== 0) {
    els.chunkWarning.textContent =
      `Warning: ${totalPages} page${totalPages === 1 ? '' : 's'} is not evenly divisible by ${pps} ` +
      `(${remainder} leftover page${remainder === 1 ? '' : 's'} in the final chunk). ` +
      `Double-check "Pages per submission" before exporting.`;
    els.chunkWarning.classList.remove('hidden');
  } else {
    els.chunkWarning.classList.add('hidden');
  }

  els.chunkSummary.textContent =
    `${chunks} submission chunk${chunks === 1 ? '' : 's'} · ${pps} page${pps === 1 ? '' : 's'} per submission`;
  els.chunkIndicator.textContent = `Chunk ${state.previewChunkIndex + 1} of ${chunks}`;
}

function updateTotalBoxesLabel() {
  const total = getTotalBoxCount();
  els.totalBoxesLabel.textContent = `${total} redaction box${total === 1 ? '' : 'es'} across all page offsets`;
  els.clearAllBtn.disabled = total === 0 || state.isProcessing;
}

function updateControls() {
  const hasDoc = Boolean(state.pdfDoc);
  const chunks = getChunkCount();

  els.pdfInput.disabled = state.isProcessing || !state.libsReady;
  els.pagesPerSubmission.disabled = state.isProcessing;
  els.idPrefix.disabled = state.isProcessing;
  els.clonePage1Toggle.disabled = state.isProcessing;

  els.prevChunkBtn.disabled = !hasDoc || state.isProcessing || state.previewChunkIndex <= 0;
  els.nextChunkBtn.disabled = !hasDoc || state.isProcessing || state.previewChunkIndex >= chunks - 1;

  els.sanitizeBtn.disabled = !state.libsReady || !hasDoc || state.isProcessing;

  updateChunkInfo();
  updateTotalBoxesLabel();
}

// --- Tab 1 Interactive DOM overlay rendering ---

function applyBoxGeometry(el, box) {
  el.style.left = `${box.x * 100}%`;
  el.style.top = `${box.y * 100}%`;
  el.style.width = `${box.w * 100}%`;
  el.style.height = `${box.h * 100}%`;
}

function renderOverlayBoxes(overlayLayer, offset, draftBox = null) {
  overlayLayer.innerHTML = '';
  const boxes = getBoxesForOffset(offset);

  boxes.forEach((box, idx) => {
    const isClone = offset >= 1 && Boolean(box.clonedFromId);
    const isSelected =
      state.selectedBox &&
      state.selectedBox.offset === offset &&
      state.selectedBox.boxId === box.id;

    const boxEl = document.createElement('div');
    boxEl.className = 'redaction-box';
    if (isClone) boxEl.classList.add('is-clone');
    if (isSelected) boxEl.classList.add('is-selected');
    boxEl.dataset.boxId = box.id;
    applyBoxGeometry(boxEl, box);

    const tag = document.createElement('span');
    tag.className = 'box-tag';
    tag.textContent = isClone ? `#${idx + 1} · from p.1` : `#${idx + 1}`;
    boxEl.appendChild(tag);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'box-delete-btn';
    delBtn.dataset.action = 'delete';
    delBtn.textContent = '×';
    delBtn.title = 'Delete this redaction box';
    delBtn.setAttribute('aria-label', `Delete redaction box ${idx + 1} on page ${offset + 1}`);
    delBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.isProcessing) return;
      deleteBoxById(offset, box.id);
      refreshAllVisibleOffsets();
    });
    boxEl.appendChild(delBtn);

    const handle = document.createElement('div');
    handle.className = 'box-resize-handle';
    handle.dataset.action = 'resize';
    handle.title = 'Drag to resize';
    boxEl.appendChild(handle);

    overlayLayer.appendChild(boxEl);
  });

  if (draftBox) {
    const draftEl = document.createElement('div');
    draftEl.className = 'redaction-box is-draft';
    applyBoxGeometry(draftEl, draftBox);
    overlayLayer.appendChild(draftEl);
  }
}

function updateOffsetCardMeta(offset, cardEl) {
  const boxes = getBoxesForOffset(offset);
  const countEl = cardEl.querySelector('.box-count');
  const undoBtn = cardEl.querySelector('.btn-undo');
  const clearBtn = cardEl.querySelector('.btn-clear-page');
  const listEl = cardEl.querySelector('.box-list');

  countEl.textContent = `${boxes.length} box${boxes.length === 1 ? '' : 'es'}`;
  undoBtn.disabled = boxes.length === 0 || state.isProcessing;
  clearBtn.disabled = boxes.length === 0 || state.isProcessing;

  listEl.innerHTML = '';
  boxes.forEach((box, idx) => {
    const isClone = offset >= 1 && Boolean(box.clonedFromId);
    const isSelected =
      state.selectedBox &&
      state.selectedBox.offset === offset &&
      state.selectedBox.boxId === box.id;

    const li = document.createElement('li');
    li.className = 'box-chip';
    if (isClone) li.classList.add('is-clone');
    if (isSelected) li.classList.add('is-selected');
    li.title = 'Click to select box';

    const labelSpan = document.createElement('span');
    labelSpan.textContent = `#${idx + 1} (${formatBoxCoords(box)})`;
    li.appendChild(labelSpan);

    if (isClone) {
      const origin = document.createElement('span');
      origin.className = 'chip-origin';
      origin.textContent = 'from p.1';
      li.appendChild(origin);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'chip-delete-btn';
    delBtn.textContent = '×';
    delBtn.setAttribute('aria-label', `Remove box ${idx + 1} on page ${offset + 1}`);
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.isProcessing) return;
      deleteBoxById(offset, box.id);
      refreshAllVisibleOffsets();
    });
    li.appendChild(delBtn);

    li.addEventListener('click', () => {
      state.selectedBox = { offset, boxId: box.id };
      refreshAllVisibleOffsets();
    });

    listEl.appendChild(li);
  });

  updateTotalBoxesLabel();
}

function refreshAllVisibleOffsets() {
  const cards = els.previewGrid.querySelectorAll('.page-card');
  cards.forEach((card) => {
    const offset = Number(card.dataset.offset);
    const overlayLayer = card.querySelector('.overlay-layer');
    if (overlayLayer) {
      renderOverlayBoxes(overlayLayer, offset);
    }
    updateOffsetCardMeta(offset, card);
  });
}

function attachOverlayInteractions(overlayLayer, offset) {
  let interaction = null;

  const getNormalizedPoint = (event) => {
    const rect = overlayLayer.getBoundingClientRect();
    return {
      x: clamp01((event.clientX - rect.left) / rect.width),
      y: clamp01((event.clientY - rect.top) / rect.height),
    };
  };

  overlayLayer.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || state.isProcessing) return;
    if (event.target.closest('[data-action="delete"]')) return;

    event.preventDefault();
    const pt = getNormalizedPoint(event);

    const resizeHandle = event.target.closest('[data-action="resize"]');
    const boxEl = event.target.closest('.redaction-box');

    if (resizeHandle && boxEl) {
      const boxId = boxEl.dataset.boxId;
      const box = getBoxesForOffset(offset).find((b) => b.id === boxId);
      if (!box) return;
      detachCloneIfNeeded(offset, box);
      state.selectedBox = { offset, boxId };
      interaction = {
        mode: 'resize',
        box,
        boxId,
        startX: pt.x,
        startY: pt.y,
        origX: box.x,
        origY: box.y,
        origW: box.w,
        origH: box.h,
      };
      overlayLayer.setPointerCapture(event.pointerId);
      refreshAllVisibleOffsets();
      return;
    }

    if (boxEl) {
      const boxId = boxEl.dataset.boxId;
      const box = getBoxesForOffset(offset).find((b) => b.id === boxId);
      if (!box) return;
      detachCloneIfNeeded(offset, box);
      state.selectedBox = { offset, boxId };
      interaction = {
        mode: 'move',
        box,
        boxId,
        startX: pt.x,
        startY: pt.y,
        origX: box.x,
        origY: box.y,
        origW: box.w,
        origH: box.h,
      };
      overlayLayer.setPointerCapture(event.pointerId);
      refreshAllVisibleOffsets();
      return;
    }

    state.selectedBox = null;
    interaction = {
      mode: 'draw',
      startX: pt.x,
      startY: pt.y,
      draft: { x: pt.x, y: pt.y, w: 0, h: 0 },
    };
    overlayLayer.setPointerCapture(event.pointerId);
    refreshAllVisibleOffsets();
  });

  overlayLayer.addEventListener('pointermove', (event) => {
    if (!interaction) return;
    const pt = getNormalizedPoint(event);

    if (interaction.mode === 'draw') {
      interaction.draft = {
        x: Math.min(interaction.startX, pt.x),
        y: Math.min(interaction.startY, pt.y),
        w: Math.abs(pt.x - interaction.startX),
        h: Math.abs(pt.y - interaction.startY),
      };
      renderOverlayBoxes(overlayLayer, offset, interaction.draft);
      return;
    }

    if (interaction.mode === 'move') {
      const dx = pt.x - interaction.startX;
      const dy = pt.y - interaction.startY;
      interaction.box.x = Math.max(0, Math.min(1 - interaction.origW, interaction.origX + dx));
      interaction.box.y = Math.max(0, Math.min(1 - interaction.origH, interaction.origY + dy));
      if (offset === 0) {
        syncUpdatedPage1Box(interaction.box);
      }
      refreshAllVisibleOffsets();
      return;
    }

    if (interaction.mode === 'resize') {
      const dx = pt.x - interaction.startX;
      const dy = pt.y - interaction.startY;
      const maxW = 1 - interaction.origX;
      const maxH = 1 - interaction.origY;
      interaction.box.w = Math.max(MIN_RESIZE_FRACTION, Math.min(maxW, interaction.origW + dx));
      interaction.box.h = Math.max(MIN_RESIZE_FRACTION, Math.min(maxH, interaction.origH + dy));
      if (offset === 0) {
        syncUpdatedPage1Box(interaction.box);
      }
      refreshAllVisibleOffsets();
    }
  });

  const finishInteraction = (event) => {
    if (!interaction) return;
    const finished = interaction;
    interaction = null;
    try {
      overlayLayer.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore if pointer capture already ended
    }

    if (finished.mode === 'draw' && finished.draft) {
      if (finished.draft.w >= MIN_BOX_FRACTION && finished.draft.h >= MIN_BOX_FRACTION) {
        addBoxToOffset(offset, finished.draft);
      }
    }
    refreshAllVisibleOffsets();
  };

  overlayLayer.addEventListener('pointerup', finishInteraction);
  overlayLayer.addEventListener('pointercancel', (event) => {
    if (!interaction) return;
    interaction = null;
    try {
      overlayLayer.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore if pointer capture already ended
    }
    refreshAllVisibleOffsets();
  });
}

async function renderPreviewChunk() {
  const token = ++state.renderToken;
  els.previewGrid.innerHTML = '';

  if (!state.pdfDoc) {
    els.previewEmpty.classList.remove('hidden');
    return;
  }
  els.previewEmpty.classList.add('hidden');

  const pps = state.pagesPerSubmission;
  const chunkStartPage = state.previewChunkIndex * pps + 1;

  for (let offset = 0; offset < pps; offset += 1) {
    const pageNumber = chunkStartPage + offset;
    const card = document.createElement('article');
    card.className = 'page-card';
    card.dataset.offset = String(offset);

    const header = document.createElement('div');
    header.className = 'page-card-header';

    const titleWrap = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'page-card-title';
    title.textContent = `Page ${offset + 1} of ${pps}`;
    const sub = document.createElement('div');
    sub.className = 'page-card-sub';
    sub.textContent = pageNumber <= state.numPages ? `PDF page ${pageNumber}` : 'No page in this chunk';
    titleWrap.append(title, sub);

    const countEl = document.createElement('span');
    countEl.className = 'box-count muted';
    header.append(titleWrap, countEl);
    card.appendChild(header);

    const stage = document.createElement('div');
    stage.className = 'canvas-stage';
    card.appendChild(stage);

    const footer = document.createElement('div');
    footer.className = 'page-card-footer';

    const actions = document.createElement('div');
    actions.className = 'page-card-actions';

    const btnGroup = document.createElement('div');
    btnGroup.className = 'btn-group';

    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'btn btn-ghost btn-sm btn-undo';
    undoBtn.textContent = 'Undo Last';

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-ghost btn-sm btn-clear-page';
    clearBtn.textContent = 'Clear Page';

    btnGroup.append(undoBtn, clearBtn);
    actions.append(btnGroup);

    const listEl = document.createElement('ul');
    listEl.className = 'box-list';

    footer.append(actions, listEl);
    card.appendChild(footer);
    els.previewGrid.appendChild(card);

    undoBtn.addEventListener('click', () => {
      const boxes = getBoxesForOffset(offset);
      if (boxes.length > 0) {
        const last = boxes[boxes.length - 1];
        deleteBoxById(offset, last.id);
        refreshAllVisibleOffsets();
      }
    });

    clearBtn.addEventListener('click', () => {
      clearOffsetBoxes(offset);
      refreshAllVisibleOffsets();
    });

    updateOffsetCardMeta(offset, card);

    if (pageNumber > state.numPages) {
      stage.classList.add('missing-page');
      stage.textContent = 'This chunk is short. Redaction boxes drawn on earlier chunks for this page offset still apply to full chunks.';
      continue;
    }

    try {
      const page = await state.pdfDoc.getPage(pageNumber);
      if (token !== state.renderToken) return;

      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(2, PREVIEW_MAX_WIDTH / baseViewport.width);
      const viewport = page.getViewport({ scale });

      const previewCanvas = document.createElement('canvas');
      previewCanvas.className = 'preview-canvas';
      previewCanvas.width = Math.round(viewport.width);
      previewCanvas.height = Math.round(viewport.height);

      const previewCtx = previewCanvas.getContext('2d');
      await page.render({ canvasContext: previewCtx, viewport }).promise;
      if (token !== state.renderToken) return;

      const overlayLayer = document.createElement('div');
      overlayLayer.className = 'overlay-layer';
      overlayLayer.setAttribute('aria-label', `Draw or edit redaction boxes on page ${offset + 1} of ${pps}`);

      stage.append(previewCanvas, overlayLayer);
      renderOverlayBoxes(overlayLayer, offset);
      attachOverlayInteractions(overlayLayer, offset);
    } catch (err) {
      if (token !== state.renderToken) return;
      stage.classList.add('missing-page');
      stage.textContent = `Could not render PDF page ${pageNumber}: ${err.message}`;
    }
  }
}

function stampIdBadge(ctx, canvasWidth, canvasHeight, pageId) {
  const fontSize = Math.max(18, Math.round(canvasWidth * 0.018));
  const padX = Math.round(fontSize * 0.65);
  const padY = Math.round(fontSize * 0.35);
  const margin = Math.max(16, Math.round(canvasWidth * 0.015));

  ctx.save();
  ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  const textWidth = ctx.measureText(pageId).width;

  const pillW = Math.ceil(textWidth + padX * 2);
  const pillH = Math.ceil(fontSize + padY * 2);
  const x = Math.max(margin, canvasWidth - pillW - margin);
  const y = margin;
  const radius = Math.min(8, Math.round(pillH * 0.25));

  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = Math.max(2, Math.round(fontSize * 0.08));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + pillW - radius, y);
  ctx.quadraticCurveTo(x + pillW, y, x + pillW, y + radius);
  ctx.lineTo(x + pillW, y + pillH - radius);
  ctx.quadraticCurveTo(x + pillW, y + pillH, x + pillW - radius, y + pillH);
  ctx.lineTo(x + radius, y + pillH);
  ctx.quadraticCurveTo(x, y + pillH, x, y + pillH - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#111827';
  ctx.textBaseline = 'middle';
  ctx.fillText(pageId, x + padX, y + pillH / 2 + 1);
  ctx.restore();
}

function canvasToJpegBytes(canvas, quality) {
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

async function handlePdfSelected(file) {
  showInlineError(els.pdfError, '');
  showInlineError(els.sanitizeError, '');
  els.doneBanner.classList.add('hidden');
  clearPreparedOutputs();

  if (!file) {
    state.pdfBytes = null;
    state.pdfDoc = null;
    state.numPages = 0;
    state.fileName = '';
    state.hasAutoCarryover = false;
    state.fbReplaceExpanded = false;
    state.lastCsvRows = null;
    updateStep3InputsVisibility();
    els.fileName.textContent = 'No file selected';
    els.pdfSummary.classList.add('hidden');
    updateControls();
    await renderPreviewChunk();
    return;
  }

  if (!state.libsReady) {
    showInlineError(els.pdfError, 'Place the local libraries in privacy-bridge/lib/ before loading a PDF.');
    return;
  }

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Keep a detached-safe copy of the original PDF bytes for automatic Step 1 -> Step 3 carry-over
    state.pdfBytes = new Uint8Array(bytes.slice());
    const loadingTask = state.pdfjsLib.getDocument({ data: bytes.slice() });
    const pdfDoc = await loadingTask.promise;

    state.pdfDoc = pdfDoc;
    state.numPages = pdfDoc.numPages;
    state.fileName = file.name;
    state.fileStem = getFileStem(file.name);
    state.previewChunkIndex = 0;
    state.selectedBox = null;
    state.isPresanitizedImport = false;
    state.hasAutoCarryover = false;
    state.fbReplaceExpanded = false;
    state.lastCsvRows = null;
    updateStep3InputsVisibility();

    els.fileName.textContent = file.name;
    els.pdfSummary.textContent = `${state.numPages} page${state.numPages === 1 ? '' : 's'} loaded`;
    els.pdfSummary.classList.remove('hidden');

    updateControls();
    await renderPreviewChunk();
  } catch (err) {
    state.pdfDoc = null;
    state.numPages = 0;
    els.pdfSummary.classList.add('hidden');
    showInlineError(els.pdfError, `Could not open PDF: ${err.message}`);
    updateControls();
    await renderPreviewChunk();
  }
}

async function runSanitization() {
  if (!state.libsReady || !state.pdfDoc || state.isProcessing) return;

  state.isProcessing = true;
  showInlineError(els.sanitizeError, '');
  els.doneBanner.classList.add('hidden');
  els.progressWrap.classList.remove('hidden');
  clearPreparedOutputs();
  updateControls();

  try {
    const { PDFDocument } = state.pdfLib;
    const outPdf = await PDFDocument.create();

    outPdf.setTitle('');
    outPdf.setAuthor('');
    outPdf.setSubject('');
    outPdf.setCreator('');
    outPdf.setProducer('');
    outPdf.setKeywords([]);

    const pps = state.pagesPerSubmission;
    const totalPages = state.numPages;
    const chunkCount = getChunkCount();
    const submissionIds = generateSubmissionIds(chunkCount, state.idPrefix);
    const scale = EXPORT_DPI / 72;

    const csvRows = [];
    const anonymizedPagesForOcr = [];
    const offscreen = document.createElement('canvas');
    const offCtx = offscreen.getContext('2d', { alpha: false });

    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
      const chunkIndex = Math.floor((pageNumber - 1) / pps);
      const pageOffset = (pageNumber - 1) % pps;
      const submissionId = submissionIds[chunkIndex];
      const pageId = `${submissionId}-P${pageOffset + 1}`;
      const boxes = getBoxesForOffset(pageOffset);

      setProgress(pageNumber - 1, totalPages, `Processing page ${pageNumber} of ${totalPages} (${pageId})…`);

      const page = await state.pdfDoc.getPage(pageNumber);
      const viewport = page.getViewport({ scale });
      const widthPt = viewport.width / scale;
      const heightPt = viewport.height / scale;

      offscreen.width = Math.max(1, Math.round(viewport.width));
      offscreen.height = Math.max(1, Math.round(viewport.height));

      offCtx.fillStyle = '#ffffff';
      offCtx.fillRect(0, 0, offscreen.width, offscreen.height);

      await page.render({ canvasContext: offCtx, viewport }).promise;

      offCtx.fillStyle = '#000000';
      for (const box of boxes) {
        const x = Math.floor(box.x * offscreen.width);
        const y = Math.floor(box.y * offscreen.height);
        const w = Math.ceil(box.w * offscreen.width);
        const h = Math.ceil(box.h * offscreen.height);
        offCtx.fillRect(x, y, w, h);
      }

      stampIdBadge(offCtx, offscreen.width, offscreen.height, pageId);

      const jpegBytes = await canvasToJpegBytes(offscreen, EXPORT_JPEG_QUALITY);
      anonymizedPagesForOcr.push({
        page_id: pageId,
        submission_id: submissionId,
        page_offset: pageOffset + 1,
        chunk_index: chunkIndex + 1,
        jpegBlob: new Blob([jpegBytes], { type: 'image/jpeg' }),
        width_px: offscreen.width,
        height_px: offscreen.height,
        fileName: `${pageId}.jpg`,
      });
      const embeddedJpeg = await outPdf.embedJpg(jpegBytes);

      const outPage = outPdf.addPage([widthPt, heightPt]);
      outPage.drawImage(embeddedJpeg, {
        x: 0,
        y: 0,
        width: widthPt,
        height: heightPt,
      });

      // Recycle decoded canvas bitmap & PDF.js page cache immediately for large stacks
      offscreen.width = 0;
      offscreen.height = 0;
      if (typeof page.cleanup === 'function') {
        try { page.cleanup(); } catch {}
      }

      csvRows.push({
        submission_id: submissionId,
        page_id: pageId,
        original_page_number: pageNumber,
        chunk_index: chunkIndex + 1,
        page_offset: pageOffset + 1,
        redacted_box_count: boxes.length,
      });

      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    setProgress(totalPages, totalPages, 'Finalizing files in memory…');
    tallySet('focused', 'Wrapping up your anonymous PDF…');

    const pdfBytes = await outPdf.save({ updateFieldAppearances: false });
    state.lastPdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
    state.lastCsvBlob = new Blob([buildCsv(csvRows)], { type: 'text/csv;charset=utf-8' });

    state.lastPdfName = `sanitized_${state.fileStem}.pdf`;
    state.lastCsvName = `lookup_${state.fileStem}.csv`;

    state.lastPdfUrl = URL.createObjectURL(state.lastPdfBlob);
    state.lastCsvUrl = URL.createObjectURL(state.lastCsvBlob);
    state.pdfDownloaded = false;
    state.csvDownloaded = false;
    state.isPresanitizedImport = false;
    els.downloadPdfBtn.disabled = false;
    els.downloadCsvBtn.disabled = false;

    liveState.sanitizedPages = anonymizedPagesForOcr;
    liveState.ocrPages = [];
    showInlineError(els.ocrError, '');
    els.ocrProgressWrap.classList.add('hidden');
    els.ocrStatusBanner.classList.add('hidden');
    els.ocrGoStep2Btn.classList.add('hidden');
    updateLiveControls();

    state.lastCsvRows = csvRows.slice();
    renderSanitizedStep1Previews(anonymizedPagesForOcr, csvRows);
    await carryOverStep1ToStep3(csvRows);

    els.pdfOutName.textContent = state.lastPdfName;
    els.csvOutName.textContent = state.lastCsvName;
    els.doneSummary.textContent =
      `Names hidden! ${totalPages} anonymized page${totalPages === 1 ? '' : 's'} ready (${chunkCount} student${chunkCount === 1 ? '' : 's'}).`;

    setProgress(totalPages, totalPages, `Done! ${totalPages} anonymized page${totalPages === 1 ? '' : 's'} ready.`);
    els.downloadPdfBtn.textContent = 'Download Sanitized PDF';
    els.downloadCsvBtn.textContent = 'Download Lookup CSV';
    updateDownloadStepUI();
    els.doneBanner.classList.remove('hidden');
    els.ocrRunBtn.focus();
    tallySet('wave', `Names hidden! Ready to read your ${totalPages} anonymized page${totalPages === 1 ? '' : 's'}.`);
  } catch (err) {
    showInlineError(els.sanitizeError, `Sanitization failed: ${err.message}`);
    tallySet('oops', 'Hit a snag preparing that PDF — details below.');
  } finally {
    state.isProcessing = false;
    updateControls();
  }
}

const SAN_THUMBS_PER_PAGE = 12;
let activeSanThumbUrls = [];

function revokeSanThumbUrls() {
  for (const u of activeSanThumbUrls) {
    try { URL.revokeObjectURL(u); } catch {}
  }
  activeSanThumbUrls = [];
}

function renderSanitizedThumbsPage() {
  if (!els.sanitizedThumbsGrid) return;
  revokeSanThumbUrls();
  els.sanitizedThumbsGrid.innerHTML = '';

  const pages = Array.isArray(state.sanThumbsData) ? state.sanThumbsData : [];
  const total = pages.length;
  if (total === 0) {
    if (els.sanThumbsPager) els.sanThumbsPager.classList.add('hidden');
    return;
  }

  const maxPage = Math.max(0, Math.ceil(total / SAN_THUMBS_PER_PAGE) - 1);
  const pageIdx = Math.max(0, Math.min(maxPage, Number(state.sanThumbsPage) || 0));
  state.sanThumbsPage = pageIdx;
  const start = pageIdx * SAN_THUMBS_PER_PAGE;
  const end = Math.min(total, start + SAN_THUMBS_PER_PAGE);

  for (let i = start; i < end; i += 1) {
    const p = pages[i];
    const card = document.createElement('div');
    card.className = 'sanitized-thumb-card';
    const img = document.createElement('img');
    img.alt = p.page_id || 'Sanitized page';
    img.loading = 'lazy';
    const url = URL.createObjectURL(p.jpegBlob);
    activeSanThumbUrls.push(url);
    img.src = url;
    const cap = document.createElement('div');
    cap.className = 'sanitized-thumb-cap';
    cap.textContent = p.page_id || `P${p.page_offset || ''}`;
    card.appendChild(img);
    card.appendChild(cap);
    els.sanitizedThumbsGrid.appendChild(card);
  }

  if (els.sanThumbsPager && els.sanThumbsInfo && els.sanThumbsPrev && els.sanThumbsNext) {
    els.sanThumbsPager.classList.toggle('hidden', total <= SAN_THUMBS_PER_PAGE);
    els.sanThumbsInfo.textContent = `Showing ${start + 1}–${end} of ${total} page${total === 1 ? '' : 's'}`;
    els.sanThumbsPrev.disabled = pageIdx <= 0;
    els.sanThumbsNext.disabled = pageIdx >= maxPage;
  }
}

function renderSanitizedStep1Previews(sanitizedPages, csvRows) {
  if (!els.sanitizedPreviewsPanel || !els.sanitizedThumbsGrid) return;

  const pages = Array.isArray(sanitizedPages) ? sanitizedPages : [];
  const rows = Array.isArray(csvRows) ? csvRows : [];

  if (pages.length === 0) {
    state.sanThumbsData = [];
    state.sanThumbsPage = 0;
    renderSanitizedThumbsPage();
    if (els.sanitizedSummaryLine) els.sanitizedSummaryLine.textContent = '';
    els.sanitizedPreviewsPanel.classList.add('hidden');
    return;
  }

  // Compact summary line replacing full default thumbnail grid & CSV table
  const uniqueSubs = new Set();
  for (const r of rows) {
    if (r?.submission_id) uniqueSubs.add(String(r.submission_id));
  }
  if (uniqueSubs.size === 0) {
    for (const p of pages) {
      const pid = String(p?.page_id ?? '').trim();
      const sid = p?.submission_id ? String(p.submission_id) : pid.replace(/-P\d+$/i, '');
      if (sid) uniqueSubs.add(sid);
    }
  }
  const studentCount = uniqueSubs.size || 1;
  if (els.sanitizedSummaryLine) {
    els.sanitizedSummaryLine.textContent = `${pages.length} page${pages.length === 1 ? '' : 's'} ready · ${studentCount} student${studentCount === 1 ? '' : 's'} assigned`;
  }

  // Show ONLY the first student's sanitized page(s) before Send to Tally
  const pps = Math.max(1, Number(els.pagesPerSubmission?.value) || 1);
  const firstPageId = String(pages[0]?.page_id ?? '').trim();
  const firstSubId = pages[0]?.submission_id
    ? String(pages[0].submission_id).trim()
    : (rows[0]?.submission_id ? String(rows[0].submission_id).trim() : firstPageId.replace(/-P\d+$/i, ''));

  let firstStudentPages = firstSubId
    ? pages.filter((p) => {
        const pid = String(p?.page_id ?? '').trim();
        const sid = p?.submission_id ? String(p.submission_id).trim() : pid.replace(/-P\d+$/i, '');
        return sid === firstSubId;
      })
    : [];
  if (firstStudentPages.length === 0) {
    firstStudentPages = pages.slice(0, pps);
  }

  if (els.firstStudentPreviewCaption) {
    const labelId = firstSubId ? ` (${firstSubId})` : '';
    els.firstStudentPreviewCaption.textContent = `First student${labelId} — ${firstStudentPages.length} sanitized page${firstStudentPages.length === 1 ? '' : 's'}`;
  }

  state.sanThumbsData = firstStudentPages;
  state.sanThumbsPage = 0;
  renderSanitizedThumbsPage();

  if (els.firstStudentPreviewDetails) els.firstStudentPreviewDetails.open = true;
  if (els.optionalBackupsDetails) els.optionalBackupsDetails.open = false;
  els.sanitizedPreviewsPanel.classList.remove('hidden');
}

function updateStep3InputsVisibility() {
  if (!els.fbCarryoverBanner || !els.fbInputsGrid) return;
  const shouldHideManual = Boolean(state.hasAutoCarryover && !state.isPresanitizedImport && !state.fbReplaceExpanded);
  els.fbCarryoverBanner.classList.toggle('hidden', !Boolean(state.hasAutoCarryover && !state.isPresanitizedImport));
  els.fbInputsGrid.classList.toggle('hidden', shouldHideManual);
}

async function carryOverStep1ToStep3(csvRows) {
  if (state.isPresanitizedImport || !state.pdfBytes || !state.pdfDoc || !state.libsReady) {
    state.hasAutoCarryover = false;
    updateStep3InputsVisibility();
    return;
  }
  try {
    const csvText = buildCsv(csvRows);
    const map = parseLookupCsv(csvText);

    const safeBytes = state.pdfBytes.slice();
    const libDoc = await state.pdfLib.PDFDocument.load(safeBytes.slice(), { ignoreEncryption: true });
    const sizeMap = new Map();
    libDoc.getPages().forEach((p, idx) => {
      const { width, height } = p.getSize();
      const rot = normalizeRotation(p.getRotation().angle);
      const dispW = rot === 90 || rot === 270 ? height : width;
      const dispH = rot === 90 || rot === 270 ? width : height;
      sizeMap.set(idx + 1, { width, height, rot, dispW, dispH });
    });

    fbState.pdfBytes = safeBytes;
    fbState.pdfDoc = state.pdfDoc;
    fbState.numPages = state.numPages;
    fbState.pdfFileName = state.fileName || `${state.fileStem}.pdf`;
    fbState.pdfFileStem = state.fileStem || 'document';
    fbState.pageSizesByNum = sizeMap;
    fbState.lookupByPageId = map;
    fbState.lookupFileName = state.lastCsvName || `lookup_${state.fileStem}.csv`;

    els.fbPdfName.textContent = `${fbState.pdfFileName} (from Step 1)`;
    els.fbPdfDrop.classList.add('is-loaded');
    els.fbCsvName.textContent = `${fbState.lookupFileName} (${map.size} mapping${map.size === 1 ? '' : 's'})`;
    els.fbCsvDrop.classList.add('is-loaded');

    state.hasAutoCarryover = true;
    state.fbReplaceExpanded = false;
    if (els.fbCarryoverSummary) {
      els.fbCarryoverSummary.textContent = `${fbState.pdfFileName} (${fbState.numPages} page${fbState.numPages === 1 ? '' : 's'}) and ${fbState.lookupFileName} loaded automatically in memory.`;
    }
    updateStep3InputsVisibility();
    rebuildFeedbackMatches();
  } catch (err) {
    console.warn('carryOverStep1ToStep3 failed:', err);
  }
}

// =====================================================================
// TAB 2: APPLY FEEDBACK
// =====================================================================

function parseCsvRows(text) {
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

function parseLookupCsv(text) {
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

function normalizeAnnotation(raw) {
  if (!raw || typeof raw !== 'object') return null;

  let xMin;
  let yMin;
  let xMax;
  let yMax;
  if (Array.isArray(raw.bbox) && raw.bbox.length === 4) {
    [xMin, yMin, xMax, yMax] = raw.bbox.map(Number);
  } else if (raw.bbox && typeof raw.bbox === 'object') {
    xMin = Number(raw.bbox.x_min ?? raw.bbox.x0 ?? raw.bbox.left);
    yMin = Number(raw.bbox.y_min ?? raw.bbox.y0 ?? raw.bbox.top);
    xMax = Number(raw.bbox.x_max ?? raw.bbox.x1 ?? raw.bbox.right);
    yMax = Number(raw.bbox.y_max ?? raw.bbox.y1 ?? raw.bbox.bottom);
  } else {
    xMin = Number(raw.x_min);
    yMin = Number(raw.y_min);
    xMax = Number(raw.x_max);
    yMax = Number(raw.y_max);
  }

  if (![xMin, yMin, xMax, yMax].every((n) => Number.isFinite(n))) {
    return null;
  }

  const u1 = clamp01(Math.min(xMin, xMax));
  const v1 = clamp01(Math.min(yMin, yMax));
  const u2 = clamp01(Math.max(xMin, xMax));
  const v2 = clamp01(Math.max(yMin, yMax));
  if (u2 <= u1 || v2 <= v1) return null;

  const status = String(raw.status ?? raw.kind ?? raw.type ?? 'note').toLowerCase().trim();
  const errorType = String(raw.error_type ?? '').toLowerCase().trim();
  const badgeLabel = String(raw.badge_label ?? '').trim();
  const noteText = String(raw.feedback_text ?? raw.feedback ?? raw.note_text ?? raw.note ?? raw.message ?? raw.comment ?? '').trim();
  const ptsEarnedRaw = raw.points_earned ?? raw.earned_points ?? raw.score ?? null;
  const ptsEarned = ptsEarnedRaw !== null && ptsEarnedRaw !== '' && Number.isFinite(Number(ptsEarnedRaw)) ? Number(ptsEarnedRaw) : null;
  let ptsMaxRaw = raw.points_max ?? raw.max_points ?? raw.points_possible ?? raw.pts_max ?? null;
  if ((ptsMaxRaw === null || ptsMaxRaw === '') && (raw.problem_label ?? raw.problem)) {
    const inferred = typeof inferMaxPointsForProblem === 'function' ? inferMaxPointsForProblem(String(raw.problem_label ?? raw.problem)) : null;
    if (inferred !== null && Number.isFinite(inferred) && inferred > 0) ptsMaxRaw = inferred;
  }
  const ptsMax = ptsMaxRaw !== null && ptsMaxRaw !== '' && Number.isFinite(Number(ptsMaxRaw)) ? Number(ptsMaxRaw) : null;

  return {
    u1,
    v1,
    u2,
    v2,
    status,
    errorType,
    badgeLabel,
    noteText,
    ptsEarned: ptsEarned !== null && ptsEarned !== '' && Number.isFinite(Number(ptsEarned)) ? Number(ptsEarned) : null,
    ptsMax: ptsMax !== null && ptsMax !== '' && Number.isFinite(Number(ptsMax)) ? Number(ptsMax) : null,
  };
}

function getAnnotationStyle(ann) {
  const unitErrors = ['missing_unit', 'unit_error'];
  let iconType = 'note';
  let label = '';
  let stroke = '#475569';
  let fill = 'rgba(71, 85, 105, 0.08)';
  let pdfStroke = [0.28, 0.33, 0.41];
  let pdfFill = [0.28, 0.33, 0.41];
  let pdfOpacity = 0.08;
  let isPrompt = false;

  const hasPts = ann.ptsEarned !== null && ann.ptsMax !== null;
  const ptsNum = Number(ann.ptsEarned);
  const maxNum = Number(ann.ptsMax);
  const isPartialScore = hasPts && Number.isFinite(ptsNum) && Number.isFinite(maxNum) && ptsNum > 0 && ptsNum < maxNum;

  if (ann.status === 'correct' && !isPartialScore) {
    iconType = 'check';
    label = '';
    stroke = '#15803d';
    fill = 'rgba(21, 128, 61, 0.12)';
    pdfStroke = [0.08, 0.5, 0.24];
    pdfFill = [0.08, 0.5, 0.24];
    pdfOpacity = 0.11;
  } else if (ann.status === 'partial' || isPartialScore) {
    iconType = 'partial';
    label = '';
    stroke = '#b45309';
    fill = 'rgba(217, 119, 6, 0.14)';
    pdfStroke = [0.71, 0.33, 0.04];
    pdfFill = [0.85, 0.47, 0.02];
    pdfOpacity = 0.13;
  } else if (ann.status === 'ecf') {
    iconType = 'partial';
    label = 'ECF';
    stroke = '#0f766e';
    fill = 'rgba(15, 118, 110, 0.12)';
    pdfStroke = [0.06, 0.46, 0.43];
    pdfFill = [0.06, 0.46, 0.43];
    pdfOpacity = 0.11;
  } else if (ann.status === 'error' && unitErrors.includes(ann.errorType)) {
    iconType = 'partial';
    label = 'UNIT';
    stroke = '#b45309';
    fill = 'rgba(217, 119, 6, 0.16)';
    pdfStroke = [0.71, 0.33, 0.04];
    pdfFill = [0.85, 0.47, 0.02];
    pdfOpacity = 0.15;
  } else if (ann.status === 'error') {
    iconType = 'cross';
    label = '';
    stroke = '#b91c1c';
    fill = 'rgba(185, 28, 28, 0.14)';
    pdfStroke = [0.73, 0.11, 0.11];
    pdfFill = [0.73, 0.11, 0.11];
    pdfOpacity = 0.13;
  } else if (ann.status === 'unverified') {
    iconType = 'review';
    label = '?';
    stroke = '#c2410c';
    fill = 'rgba(234, 88, 12, 0.14)';
    pdfStroke = [0.76, 0.25, 0.05];
    pdfFill = [0.92, 0.35, 0.05];
    pdfOpacity = 0.13;
  } else if (ann.status === 'prompt') {
    iconType = 'prompt';
    label = '';
    stroke = '#64748b';
    fill = 'rgba(100, 116, 139, 0.07)';
    pdfStroke = [0.39, 0.45, 0.55];
    pdfFill = [0.39, 0.45, 0.55];
    pdfOpacity = 0.06;
    isPrompt = true;
  }

  let badgeText = label;
  if (hasPts) {
    const scoreStr = `${formatScoreNum(ann.ptsEarned)}/${formatScoreNum(ann.ptsMax)}`;
    badgeText = label ? `${label} ${scoreStr}` : scoreStr;
  }

  return { iconType, label, badgeText, stroke, fill, pdfStroke, pdfFill, pdfOpacity, isPrompt };
}
function formatScoreNum(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '';
  return Number.isInteger(num) ? String(num) : String(Number(num.toFixed(2)));
}

function toWinAnsiSafe(text) {
  return String(text ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/\u00D7/g, 'x')
    .replace(/\u2713|\u2714/g, 'OK')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

const GENERIC_CORRECT_NOTE_PATTERNS = [
  /^expressions?\s+are\s+algebraically\s+equivalent\.?$/i,
  /^final\s+equations?\s+are\s+equivalent\.?$/i,
  /^equations?\s+are\s+equivalent\s+up\s+to\s+a\s+nonzero\s+scalar\s+factor\.?$/i,
  /^comma-separated\s+roots?\s+match(?:\s*\(order-independent\))?\.?$/i,
  /^antiderivatives?\s+agree\s+up\s+to\s+an\s+additive\s+constant\.?$/i,
  /^final\s+answer\s+matches\s+solved\s+equation\s+value\.?$/i,
  /^\d+\s*\/\s*\d+\s+cells?\s+correct\b/i,
  /^matches\s+expected\b/i,
  /^equivalent\s+to\s+expected\b/i,
  /^exact\s+match\.?$/i,
  /^numeric\s+value\s+matches\.?$/i,
  /^correct\.?$/i,
];

const NOISY_INTERMEDIATE_NOTE_PATTERNS = [
  /first\s+recorded\s+student\s+work\s+line\s*\(no\s+step\s+0\s+prompt\s+present\)/i,
  /explanation\s+skipped\s+from\s+sequential\s+grading/i,
  /scratchwork\s+skipped\s+from\s+sequential\s+grading/i,
  /new\s+sub-part\s+equation\s*\(prior\s+step\s+is\s+not\s+an\s+equation\)/i,
];

function shouldDisplayAnnotationNote(ann, style) {
  const note = String(ann?.noteText ?? '').trim();
  if (!note) return false;
  if (NOISY_INTERMEDIATE_NOTE_PATTERNS.some((re) => re.test(note))) {
    return false;
  }
  if (style?.iconType === 'check' && GENERIC_CORRECT_NOTE_PATTERNS.some((re) => re.test(note))) {
    return false;
  }
  return true;
}

function getVisibleAnnotations(pageData) {
  const rawList = Array.isArray(pageData?.annotations) ? pageData.annotations : [];
  const normalized = [];
  const dedupeIndex = new Map();
  for (const raw of rawList) {
    if (!raw || raw._suppressed_duplicate) continue;
    const ann = normalizeAnnotation(raw);
    if (!ann) continue;
    const style = getAnnotationStyle(ann);
    if (style.isPrompt && !fbState.includePrompt) continue;

    // Deduplicate repeated identical annotations (e.g., identical table-cell diagnostics on the same problem)
    const probNorm = String(ann.problemLabel ?? raw.problem_label ?? raw.problem ?? '').trim().toLowerCase().replace(/^problem\s+/i, '');
    const statusNorm = String(style.iconType ?? '').trim().toLowerCase();
    const badgeNorm = String(style.badgeText ?? '').trim().toLowerCase();
    const noteNorm = String(ann.noteText ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
    const isTableCellNote = /^\d+\s*\/\s*\d+\s+cells?\s+correct\b/i.test(noteNorm);
    const shouldDedupe = Boolean(noteNorm) && (isTableCellNote || (probNorm && badgeNorm));
    if (shouldDedupe) {
      const key = `${probNorm}||${statusNorm}||${badgeNorm}||${noteNorm}`;
      if (dedupeIndex.has(key)) {
        const kept = normalized[dedupeIndex.get(key)];
        kept.ann.u1 = Math.min(kept.ann.u1, ann.u1);
        kept.ann.v1 = Math.min(kept.ann.v1, ann.v1);
        kept.ann.u2 = Math.max(kept.ann.u2, ann.u2);
        kept.ann.v2 = Math.max(kept.ann.v2, ann.v2);
        continue;
      }
      dedupeIndex.set(key, normalized.length);
    }

    normalized.push({ ann, style });
  }
  return normalized;
}

/**
 * Normalize PDF /Rotate angle to 0, 90, 180, or 270 degrees CW.
 */
function normalizeRotation(angle) {
  const rounded = Math.round(Number(angle) || 0);
  const mod = ((rounded % 360) + 360) % 360;
  if (mod === 90 || mod === 180 || mod === 270) return mod;
  return 0;
}

/**
 * Map a visual normalized top-left point (u, v) in [0..1] onto
 * unrotated PDF bottom-left user space (x, y).
 */
function visualPointToPdfPoint(u, v, W, H, rot) {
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
function visualRectToPdfRect(u1, v1, u2, v2, W, H, rot) {
  const p1 = visualPointToPdfPoint(u1, v1, W, H, rot);
  const p2 = visualPointToPdfPoint(u2, v2, W, H, rot);
  return {
    x: Math.min(p1.x, p2.x),
    y: Math.min(p1.y, p2.y),
    width: Math.abs(p2.x - p1.x),
    height: Math.abs(p2.y - p1.y),
  };
}

function rebuildFeedbackMatches() {
  fbState.matchedPages = [];
  fbState.warnings = [];
  fbState.totalAnnotationsToStamp = 0;

  if (!fbState.pdfDoc || fbState.lookupByPageId.size === 0 || !fbState.feedbackData) {
    updateFbSummaryUI();
    updateFbControls();
    renderFbPreviewPage();
    return;
  }

  const pages = Array.isArray(fbState.feedbackData.pages) ? fbState.feedbackData.pages : [];
  const matchedStudents = new Set();

  for (const pageData of pages) {
    const pageId = String(pageData?.page_id ?? '').trim();
    if (!pageId) {
      fbState.warnings.push('Skipped an entry in feedback.json with a missing page_id.');
      continue;
    }

    const lookup = fbState.lookupByPageId.get(pageId);
    if (!lookup) {
      fbState.warnings.push(`Missing lookup mapping for page_id "${pageId}" (skipped).`);
      continue;
    }

    const origNum = lookup.original_page_number;
    if (origNum < 1 || origNum > fbState.numPages) {
      fbState.warnings.push(
        `page_id "${pageId}" maps to PDF page ${origNum}, which is outside 1..${fbState.numPages} (skipped).`
      );
      continue;
    }

    const sizeInfo = fbState.pageSizesByNum.get(origNum);
    let aspectRatioDiff = null;
    let rw = Number(pageData.rendered_width_px);
    let rh = Number(pageData.rendered_height_px);
    // Fall back to Step 1 OCR page dimensions when feedback.json carries missing or 1x1 sentinel values.
    if (!(Number.isFinite(rw) && Number.isFinite(rh) && rw > 1 && rh > 1) && Array.isArray(liveState.ocrPages)) {
      const ocrMatch = liveState.ocrPages.find(
        (op) => String(op?.page_id ?? op?.page_id_detected ?? '').trim() === pageId
      );
      if (ocrMatch) {
        const orw = Number(ocrMatch.rendered_width_px);
        const orh = Number(ocrMatch.rendered_height_px);
        if (Number.isFinite(orw) && Number.isFinite(orh) && orw > 1 && orh > 1) {
          rw = orw;
          rh = orh;
        }
      }
    }
    if (sizeInfo && Number.isFinite(rw) && Number.isFinite(rh) && rw > 1 && rh > 1) {
      const pdfAspect = sizeInfo.dispW / sizeInfo.dispH;
      const jsonAspect = rw / rh;
      aspectRatioDiff = Math.abs(pdfAspect - jsonAspect) / pdfAspect;
      if (aspectRatioDiff > ASPECT_RATIO_WARN_THRESHOLD) {
        fbState.warnings.push(
          `Aspect-ratio mismatch on ${pageId} (PDF p.${origNum}): ${(aspectRatioDiff * 100).toFixed(1)}% difference (PDF ${sizeInfo.dispW.toFixed(0)}×${sizeInfo.dispH.toFixed(0)} vs rendered ${rw}×${rh} px).`
        );
      }
    }

    const subId = lookup.submission_id || String(pageData.submission_id ?? '').trim();
    const submissionData = subId ? fbState.submissionsById.get(subId) ?? null : null;
    if (subId) matchedStudents.add(subId);

    const visibleAnns = getVisibleAnnotations(pageData);
    fbState.totalAnnotationsToStamp += visibleAnns.length;

    fbState.matchedPages.push({
      pageId,
      submissionId: subId,
      originalPageNumber: origNum,
      pageData,
      submissionData,
      aspectRatioDiff,
    });
  }

  // Keep preview index in bounds
  if (fbState.previewIndex >= fbState.matchedPages.length) {
    fbState.previewIndex = Math.max(0, fbState.matchedPages.length - 1);
  }

  // Update summary numbers
  els.fbStatPages.textContent = String(fbState.matchedPages.length);
  els.fbStatStudents.textContent = String(matchedStudents.size);
  els.fbStatAnnotations.textContent = String(fbState.totalAnnotationsToStamp);
  if (typeof updateNameMatchProgress === 'function') updateNameMatchProgress();
  els.fbStatWarnings.textContent = String(fbState.warnings.length);

  updateFbSummaryUI();
  updateFbControls();
  renderFbPreviewPage();
}

function updateFbSummaryUI() {
  if (!fbState.pdfDoc || fbState.lookupByPageId.size === 0 || !fbState.feedbackData) {
    els.fbStatPages.textContent = '—';
    els.fbStatStudents.textContent = '—';
    els.fbStatAnnotations.textContent = '—';
    els.fbStatWarnings.textContent = '—';
    els.fbWarningsBox.classList.add('hidden');
    return;
  }

  let totalVisible = 0;
  for (const mp of fbState.matchedPages) {
    totalVisible += getVisibleAnnotations(mp.pageData).length;
  }
  fbState.totalAnnotationsToStamp = totalVisible;
  els.fbStatAnnotations.textContent = String(totalVisible);

  if (fbState.warnings.length > 0) {
    els.fbWarningsList.innerHTML = '';
    for (const w of fbState.warnings) {
      const li = document.createElement('li');
      li.textContent = w;
      els.fbWarningsList.appendChild(li);
    }
    els.fbWarningsBox.classList.remove('hidden');
  } else {
    els.fbWarningsBox.classList.add('hidden');
  }
}

function updateFbControls() {
  const ready =
    state.libsReady &&
    Boolean(fbState.pdfDoc) &&
    fbState.matchedPages.length > 0 &&
    !fbState.isExporting;
  els.fbDownloadBtn.disabled = !ready;

  const total = fbState.matchedPages.length;
  els.fbPrevPageBtn.disabled = total === 0 || fbState.previewIndex <= 0;
  els.fbNextPageBtn.disabled = total === 0 || fbState.previewIndex >= total - 1;
  els.fbPageIndicator.textContent = total > 0 ? `Page ${fbState.previewIndex + 1} of ${total}` : 'Page —';

  els.fbOutNameHint.textContent = `annotated_${fbState.pdfFileStem}.pdf`;
}

function getFbStudentChunks() {
  const chunkSize = Math.max(1, Number(state.pagesPerSubmission) || 1);
  const bySub = new Map();
  fbState.matchedPages.forEach((mp, idx) => {
    const key = mp.submissionId || `chunk-${Math.floor(idx / chunkSize)}`;
    if (!bySub.has(key)) bySub.set(key, []);
    bySub.get(key).push(mp);
  });
  return Array.from(bySub.entries()).map(([id, pages]) => ({ id, pages }));
}

async function renderFbPreviewPage() {
  const token = ++fbState.renderToken;
  els.fbCanvasStage.innerHTML = '';

  if (fbState.matchedPages.length === 0 || !fbState.pdfDoc) {
    els.fbPreviewEmpty.classList.remove('hidden');
    els.fbPreviewWrap.classList.add('hidden');
    return;
  }

  els.fbPreviewEmpty.classList.add('hidden');
  els.fbPreviewWrap.classList.remove('hidden');

  const chunks = getFbStudentChunks();
  const safeChunkIdx = Math.max(0, Math.min(chunks.length - 1, fbState.previewIndex));
  fbState.previewIndex = safeChunkIdx;
  const chunk = chunks[safeChunkIdx];
  const totalAnn = chunk.pages.reduce((acc, p) => acc + getVisibleAnnotations(p.pageData).length, 0);
  els.fbPageIndicator.textContent = `Student ${safeChunkIdx + 1} of ${chunks.length}`;
  els.fbPrevPageBtn.disabled = safeChunkIdx <= 0;
  els.fbNextPageBtn.disabled = safeChunkIdx >= chunks.length - 1;
  const chunkSub = fbState.submissionsById.get(chunk.id) || chunk.pages.find((p) => p.submissionData)?.submissionData || null;
  const chunkScoreStr = chunkSub && chunkSub.total_score !== undefined && chunkSub.total_score !== null
    ? ` · Total: ${formatScoreNum(chunkSub.total_score)}${chunkSub.max_score !== undefined && chunkSub.max_score !== null ? `/${formatScoreNum(chunkSub.max_score)}` : ''}`
    : '';
  els.fbPreviewMeta.textContent = `${chunk.id}${chunkScoreStr} · ${chunk.pages.length} page${chunk.pages.length === 1 ? '' : 's'} · ${totalAnn} annotation${totalAnn === 1 ? '' : 's'}`;

  const toCssRgba = (rgbArr, alpha = 1) => {
    const r = Math.round((rgbArr?.[0] ?? 0) * 255);
    const g = Math.round((rgbArr?.[1] ?? 0) * 255);
    const b = Math.round((rgbArr?.[2] ?? 0) * 255);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  };

  const FB_THUMBS_PER_PAGE = 12;
  const cTotal = chunk.pages.length;
  const cMaxPage = Math.max(0, Math.ceil(cTotal / FB_THUMBS_PER_PAGE) - 1);
  const cPage = Math.max(0, Math.min(cMaxPage, Number(fbState.chunkSubPage) || 0));
  fbState.chunkSubPage = cPage;
  const cStart = cPage * FB_THUMBS_PER_PAGE;
  const cEnd = Math.min(cTotal, cStart + FB_THUMBS_PER_PAGE);
  const visibleChunkPages = chunk.pages.slice(cStart, cEnd);
  if (els.fbChunkPager && els.fbChunkInfo && els.fbChunkPrev && els.fbChunkNext) {
    els.fbChunkPager.classList.toggle('hidden', cTotal <= FB_THUMBS_PER_PAGE);
    els.fbChunkInfo.textContent = `Showing ${cStart + 1}–${cEnd} of ${cTotal} pages`;
    els.fbChunkPrev.disabled = cPage <= 0;
    els.fbChunkNext.disabled = cPage >= cMaxPage;
  }

  try {
    for (const item of visibleChunkPages) {
      if (token !== fbState.renderToken) return;
      const visible = getVisibleAnnotations(item.pageData);
      const page = await fbState.pdfDoc.getPage(item.originalPageNumber);
      if (token !== fbState.renderToken) return;

      const baseViewport = page.getViewport({ scale: 1 });
      // Render at crisp internal resolution for large, legible Step 3 thumbnails
      const renderTargetWidth = 860;
      const scale = Math.min(2.5, renderTargetWidth / baseViewport.width);
      const viewport = page.getViewport({ scale });

      const card = document.createElement('div');
      card.className = 'fb-chunk-thumb-card';
      const head = document.createElement('div');
      head.className = 'fb-chunk-thumb-head';
      head.textContent = `${item.pageId} (p.${item.originalPageNumber}) · ${visible.length}`;
      card.appendChild(head);

      const stage = document.createElement('div');
      stage.className = 'fb-chunk-thumb-stage';

      const canvas = document.createElement('canvas');
      canvas.className = 'preview-canvas';
      const W = Math.max(1, Math.round(viewport.width));
      const H = Math.max(1, Math.round(viewport.height));
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');

      await page.render({ canvasContext: ctx, viewport }).promise;
      if (token !== fbState.renderToken) return;

      // Helper: draw crisp vector micro icon + optional compact score pill on canvas
      const drawCanvasMicroIcon = (iconType, cx, cy, sz, fgCss) => {
        ctx.save();
        ctx.strokeStyle = fgCss;
        ctx.fillStyle = fgCss;
        ctx.lineWidth = Math.max(1.5, sz * 0.22);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const r = sz * 0.4;
        if (iconType === 'check') {
          ctx.beginPath();
          ctx.moveTo(cx - r * 0.85, cy + r * 0.05);
          ctx.lineTo(cx - r * 0.2, cy + r * 0.72);
          ctx.lineTo(cx + r * 0.9, cy - r * 0.65);
          ctx.stroke();
        } else if (iconType === 'cross') {
          ctx.beginPath();
          ctx.moveTo(cx - r * 0.68, cy - r * 0.68);
          ctx.lineTo(cx + r * 0.68, cy + r * 0.68);
          ctx.moveTo(cx + r * 0.68, cy - r * 0.68);
          ctx.lineTo(cx - r * 0.68, cy + r * 0.68);
          ctx.stroke();
        } else if (iconType === 'partial') {
          ctx.beginPath();
          ctx.moveTo(cx - r * 0.75, cy);
          ctx.lineTo(cx + r * 0.75, cy);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(cx, cy, r * 0.92, 0, Math.PI * 2);
          ctx.lineWidth = Math.max(1.2, sz * 0.14);
          ctx.stroke();
        } else if (iconType === 'review') {
          ctx.beginPath();
          ctx.arc(cx, cy, r * 0.88, 0, Math.PI * 2);
          ctx.lineWidth = Math.max(1.2, sz * 0.14);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(cx, cy + r * 0.45, Math.max(1, r * 0.18), 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(cx, cy, Math.max(1.5, r * 0.42), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      };

      const drawCanvasPill = (u, v, text, bgRgb, fgRgb, fontSize, iconType = 'note') => {
        const safeText = String(text ?? '').trim();
        ctx.save();
        ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
        const padX = Math.max(4, fontSize * 0.42);
        const padY = Math.max(2, fontSize * 0.3);
        const hasIcon = iconType && iconType !== 'prompt';
        const iconSize = hasIcon ? fontSize * 1.0 : 0;
        const gap = hasIcon && safeText ? Math.max(3, fontSize * 0.3) : 0;
        const tw = safeText ? ctx.measureText(safeText).width : 0;
        const pw = Math.max(iconSize + padX * 2, padX + iconSize + gap + tw + padX);
        const ph = fontSize + padY * 2;
        const px = Math.max(2, Math.min(W - pw - 2, u * W));
        const py = Math.max(2, Math.min(H - ph - 2, v * H));

        ctx.fillStyle = toCssRgba(bgRgb, 0.94);
        ctx.fillRect(px, py, pw, ph);
        const fgCss = toCssRgba(fgRgb, 1);
        if (hasIcon) {
          drawCanvasMicroIcon(iconType, px + padX + iconSize * 0.5, py + ph * 0.5, iconSize, fgCss);
        }
        if (safeText) {
          ctx.fillStyle = fgCss;
          ctx.textBaseline = 'top';
          ctx.fillText(safeText, px + padX + iconSize + gap, py + padY);
        }
        ctx.restore();
      };

      // Score header banner (top-left of displayed page, mirrors exportAnnotatedPdf)
      if (fbState.showScore && (item.submissionData || item.pageData.needs_human_review)) {
        const scoreFontSize = Math.max(10, Math.min(15, W * 0.024));
        let bannerText = '';
        if (item.submissionData && item.submissionData.total_score !== undefined) {
          const totalScore = formatScoreNum(item.submissionData.total_score);
          const maxScore = formatScoreNum(item.submissionData.max_score);
          bannerText = maxScore ? `Score: ${totalScore} / ${maxScore}` : `Score: ${totalScore}`;
        }
        if (item.pageData.needs_human_review) {
          bannerText = bannerText ? `${bannerText}  [Review flagged]` : 'Review flagged';
        }
        if (bannerText) {
          ctx.save();
          ctx.font = `700 ${scoreFontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
          const padX = 7;
          const padY = 5;
          const bw = ctx.measureText(bannerText).width + padX * 2;
          const bh = scoreFontSize + padY * 2;
          const bx = 0.02 * W;
          const by = 0.015 * H;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
          ctx.fillRect(bx, by, bw, bh);
          ctx.strokeStyle = 'rgba(30, 41, 59, 0.9)';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(bx, by, bw, bh);
          ctx.fillStyle = item.pageData.needs_human_review ? '#b45309' : '#111827';
          ctx.textBaseline = 'top';
          ctx.fillText(bannerText, bx + padX, by + padY);
          ctx.restore();
        }
      }

      // Draw every annotation rectangle, badge, and feedback note directly on canvas (~40% larger for readability)
      const badgeSize = Math.max(11, Math.min(17, W * 0.026));
      const noteSize = Math.max(10.5, Math.min(15.5, W * 0.0225));

      for (const { ann, style } of visible) {
        const x1 = clamp01(ann.u1) * W;
        const y1 = clamp01(ann.v1) * H;
        const x2 = clamp01(ann.u2) * W;
        const y2 = clamp01(ann.v2) * H;
        const rw = Math.max(4, x2 - x1);
        const rh = Math.max(4, y2 - y1);

        ctx.save();
        ctx.fillStyle = toCssRgba(style.pdfFill, style.pdfOpacity ?? 0.22);
        ctx.fillRect(x1, y1, rw, rh);
        ctx.strokeStyle = toCssRgba(style.pdfStroke, 0.92);
        ctx.lineWidth = Math.max(1.5, W * 0.003);
        ctx.strokeRect(x1, y1, rw, rh);
        ctx.restore();

        if (fbState.showBadges && (style.iconType !== 'prompt' || style.badgeText)) {
          const pillV = ann.v1 > 0.03 ? ann.v1 - (badgeSize + 6) / H : ann.v2 + 0.005;
          drawCanvasPill(ann.u1, pillV, style.badgeText, style.pdfStroke, [1, 1, 1], badgeSize, style.iconType);
        }

        if (fbState.showNotes && shouldDisplayAnnotationNote(ann, style)) {
          const rawNote = String(ann.noteText).trim();
          const clipped = rawNote.length > 72 ? `${rawNote.slice(0, 69)}...` : rawNote;
          if (clipped) {
            ctx.save();
            ctx.font = `500 ${noteSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
            const nw = Math.min(W - 8, ctx.measureText(clipped).width + 12);
            const nh = noteSize + 8;
            const nx = Math.max(4, Math.min(W - nw - 4, ann.u1 * W));
            const ny = Math.max(4, Math.min(H - nh - 4, ann.v2 * H + 4));
            ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
            ctx.fillRect(nx, ny, nw, nh);
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.9)';
            ctx.lineWidth = 1;
            ctx.strokeRect(nx, ny, nw, nh);
            ctx.fillStyle = '#1e293b';
            ctx.textBaseline = 'top';
            ctx.fillText(clipped, nx + 6, ny + 4, nw - 12);
            ctx.restore();
          }
        }
      }

      stage.appendChild(canvas);
      card.appendChild(stage);
      els.fbCanvasStage.appendChild(card);
    }
  } catch (err) {
    showInlineError(els.fbError, `Preview failed: ${err.message}`);
  }
}

async function handleFbPdfSelected(file) {
  showInlineError(els.fbError, '');
  els.fbDoneBanner.classList.add('hidden');
  if (!file) return;
  if (!state.libsReady) {
    showInlineError(els.fbError, 'Place the local libraries in privacy-bridge/lib/ first.');
    return;
  }

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const pdfDoc = await state.pdfjsLib.getDocument({ data: bytes.slice() }).promise;

    // Extract page sizes & /Rotate via pdf-lib for exact aspect-ratio checks
    const libDoc = await state.pdfLib.PDFDocument.load(bytes, { ignoreEncryption: true });
    const libPages = libDoc.getPages();
    const sizeMap = new Map();
    libPages.forEach((p, idx) => {
      const { width, height } = p.getSize();
      const rot = normalizeRotation(p.getRotation().angle);
      const dispW = rot === 90 || rot === 270 ? height : width;
      const dispH = rot === 90 || rot === 270 ? width : height;
      sizeMap.set(idx + 1, { width, height, rot, dispW, dispH });
    });

    fbState.pdfBytes = bytes;
    fbState.pdfDoc = pdfDoc;
    fbState.numPages = pdfDoc.numPages;
    fbState.pdfFileName = file.name;
    fbState.pdfFileStem = getFileStem(file.name);
    fbState.pageSizesByNum = sizeMap;

    els.fbPdfName.textContent = `${file.name} (${pdfDoc.numPages} page${pdfDoc.numPages === 1 ? '' : 's'})`;
    els.fbPdfDrop.classList.add('is-loaded');
    rebuildFeedbackMatches();
  } catch (err) {
    showInlineError(els.fbError, `Could not open original PDF: ${err.message}`);
  }
}

async function handleFbCsvSelected(file) {
  showInlineError(els.fbError, '');
  els.fbDoneBanner.classList.add('hidden');
  if (!file) return;

  try {
    const text = await file.text();
    const map = parseLookupCsv(text);
    fbState.lookupByPageId = map;
    fbState.lookupFileName = file.name;
    els.fbCsvName.textContent = `${file.name} (${map.size} page mapping${map.size === 1 ? '' : 's'})`;
    els.fbCsvDrop.classList.add('is-loaded');
    rebuildFeedbackMatches();
  } catch (err) {
    showInlineError(els.fbError, `Lookup CSV error: ${err.message}`);
  }
}

function applyFeedbackDataToStep3(data, displayName, opts = {}) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.pages)) {
    throw new Error('feedback.json must be an object containing a "pages" array.');
  }

  const subMap = new Map();
  if (Array.isArray(data.submissions)) {
    for (const s of data.submissions) {
      const sid = String(s?.submission_id ?? '').trim();
      if (sid) subMap.set(sid, s);
    }
  }

  const pageCount = data.pages.length;
  fbState.feedbackData = data;
  fbState.feedbackFileName = displayName || 'feedback.json';
  fbState.submissionsById = subMap;
  els.fbJsonName.textContent = opts.fromStep2
    ? `Ready from Step 2 (${pageCount} page${pageCount === 1 ? '' : 's'})`
    : `${fbState.feedbackFileName} (${pageCount} page${pageCount === 1 ? '' : 's'})`;
  els.fbJsonDrop.classList.add('is-loaded');
  showInlineError(els.fbError, '');
  rebuildFeedbackMatches();
  updateFbControls();
  if (fbState.pdfDoc && fbState.matchedPages.length > 0) {
    renderFbPreviewPage();
  }
}

async function handleFbJsonSelected(file) {
  showInlineError(els.fbError, '');
  els.fbDoneBanner.classList.add('hidden');
  if (!file) return;

  try {
    const text = await file.text();
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || !Array.isArray(data.pages)) {
      throw new Error('feedback.json must be an object containing a "pages" array.');
    }

    applyFeedbackDataToStep3(data, file.name, { fromStep2: false });
  } catch (err) {
    showInlineError(els.fbError, `feedback.json error: ${err.message}`);
  }
}

async function exportAnnotatedPdf() {
  if (!state.libsReady || !fbState.pdfBytes || fbState.matchedPages.length === 0 || fbState.isExporting) {
    return;
  }

  fbState.isExporting = true;
  showInlineError(els.fbError, '');
  els.fbDoneBanner.classList.add('hidden');
  els.fbProgressWrap.classList.remove('hidden');
  updateFbControls();

  try {
    const { PDFDocument, StandardFonts, rgb, degrees } = state.pdfLib;
    const pdfDoc = await PDFDocument.load(fbState.pdfBytes, { ignoreEncryption: true });
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const pages = pdfDoc.getPages();
    const total = fbState.matchedPages.length;

    for (let i = 0; i < total; i += 1) {
      const item = fbState.matchedPages[i];
      setFbProgress(i, total, `Stamping ${item.pageId} (PDF p.${item.originalPageNumber})…`);

      const page = pages[item.originalPageNumber - 1];
      if (!page) continue;

      const { width: W, height: H } = page.getSize();
      const rot = normalizeRotation(page.getRotation().angle);
      const dispW = rot === 90 || rot === 270 ? H : W;
      const dispH = rot === 90 || rot === 270 ? W : H;
      const textRotate = degrees(rot);

      const drawVisualPill = (u, v, text, bgRgb, fgRgb, fontSize, padX = 4, padY = 2) => {
        const safeText = toWinAnsiSafe(text);
        if (!safeText) return;
        const tw = fontBold.widthOfTextAtSize(safeText, fontSize);
        const pillW = tw + padX * 2;
        const pillH = fontSize + padY * 2;

        // Clamp inside visual page bounds
        const clampedU = Math.max(0.005, Math.min(1 - pillW / dispW - 0.005, u));
        const clampedV = Math.max(0.005, Math.min(1 - pillH / dispH - 0.005, v));

        const rect = visualRectToPdfRect(
          clampedU,
          clampedV,
          clampedU + pillW / dispW,
          clampedV + pillH / dispH,
          W,
          H,
          rot
        );

        page.drawRectangle({
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          color: rgb(bgRgb[0], bgRgb[1], bgRgb[2]),
          opacity: 0.94,
        });

        const textPt = visualPointToPdfPoint(
          clampedU + padX / dispW,
          clampedV + (pillH - padY) / dispH,
          W,
          H,
          rot
        );
        page.drawText(safeText, {
          x: textPt.x,
          y: textPt.y,
          size: fontSize,
          font: fontBold,
          color: rgb(fgRgb[0], fgRgb[1], fgRgb[2]),
          rotate: textRotate,
        });
      };

      // Score header banner (top-left of displayed page)
      if (fbState.showScore && (item.submissionData || item.pageData.needs_human_review)) {
        const scoreFontSize = Math.max(8, Math.min(11, dispW * 0.017));
        let bannerText = '';
        if (item.submissionData && item.submissionData.total_score !== undefined) {
          const totalScore = formatScoreNum(item.submissionData.total_score);
          const maxScore = formatScoreNum(item.submissionData.max_score);
          bannerText = maxScore ? `Score: ${totalScore} / ${maxScore}` : `Score: ${totalScore}`;
        }
        if (item.pageData.needs_human_review) {
          bannerText = bannerText ? `${bannerText}  [Review flagged]` : 'Review flagged';
        }
        if (bannerText) {
          const padX = 6;
          const padY = 4;
          const safeBanner = toWinAnsiSafe(bannerText);
          const bw = fontBold.widthOfTextAtSize(safeBanner, scoreFontSize) + padX * 2;
          const bh = scoreFontSize + padY * 2;
          const bu = 0.02;
          const bv = 0.015;
          const bRect = visualRectToPdfRect(bu, bv, bu + bw / dispW, bv + bh / dispH, W, H, rot);

          page.drawRectangle({
            x: bRect.x,
            y: bRect.y,
            width: bRect.width,
            height: bRect.height,
            color: rgb(1, 1, 1),
            borderColor: rgb(0.12, 0.16, 0.23),
            borderWidth: 1,
            opacity: 0.96,
          });

          const textPt = visualPointToPdfPoint(bu + padX / dispW, bv + (bh - padY) / dispH, W, H, rot);
          page.drawText(safeBanner, {
            x: textPt.x,
            y: textPt.y,
            size: scoreFontSize,
            font: fontBold,
            color: item.pageData.needs_human_review ? rgb(0.71, 0.33, 0.04) : rgb(0.07, 0.09, 0.15),
            rotate: textRotate,
          });
        }
      }

      // Stamp each annotation
      const visible = getVisibleAnnotations(item.pageData);
      const badgeSize = Math.max(9, Math.min(12, dispW * 0.0185));
      const noteSize = Math.max(8.5, Math.min(10.5, dispW * 0.0165));

      for (const { ann, style } of visible) {
        const pdfRect = visualRectToPdfRect(ann.u1, ann.v1, ann.u2, ann.v2, W, H, rot);
        page.drawRectangle({
          x: pdfRect.x,
          y: pdfRect.y,
          width: pdfRect.width,
          height: pdfRect.height,
          color: rgb(style.pdfFill[0], style.pdfFill[1], style.pdfFill[2]),
          opacity: style.pdfOpacity,
          borderColor: rgb(style.pdfStroke[0], style.pdfStroke[1], style.pdfStroke[2]),
          borderWidth: 1,
          borderOpacity: 0.85,
        });

        if (fbState.showBadges && (style.iconType !== 'prompt' || style.badgeText)) {
          const pillV = ann.v1 > 0.03 ? ann.v1 - (badgeSize + 6.5) / dispH : ann.v2 + 0.004;
          const safeText = toWinAnsiSafe(style.badgeText || '');
          const hasIcon = style.iconType && style.iconType !== 'prompt';
          const padX = 5;
          const padY = 3.2;
          const iconBox = hasIcon ? badgeSize * 0.95 : 0;
          const gap = hasIcon && safeText ? 3.5 : 0;
          const textW = safeText ? fontBold.widthOfTextAtSize(safeText, badgeSize) : 0;
          const pillW = Math.max(iconBox + padX * 2, padX + iconBox + gap + textW + padX);
          const pillH = badgeSize + padY * 2;
          const cU = Math.max(0.01, Math.min(1 - pillW / dispW - 0.01, ann.u1));
          const cV = Math.max(0.01, Math.min(1 - pillH / dispH - 0.01, pillV));
          const pRect = visualRectToPdfRect(cU, cV, cU + pillW / dispW, cV + pillH / dispH, W, H, rot);

          page.drawRectangle({
            x: pRect.x,
            y: pRect.y,
            width: pRect.width,
            height: pRect.height,
            color: rgb(style.pdfStroke[0], style.pdfStroke[1], style.pdfStroke[2]),
            opacity: 0.95,
          });

          if (hasIcon) {
            const icU = cU + (padX + iconBox * 0.5) / dispW;
            const icV = cV + (pillH * 0.5) / dispH;
            const rU = (iconBox * 0.34) / dispW;
            const rV = (iconBox * 0.34) / dispH;
            const pt = (u, v) => visualPointToPdfPoint(u, v, W, H, rot);
            const white = rgb(1, 1, 1);
            const thick = Math.max(1.0, badgeSize * 0.16);
            if (style.iconType === 'check') {
              page.drawLine({ start: pt(icU - rU * 0.9, icV + rV * 0.05), end: pt(icU - rU * 0.2, icV + rV * 0.72), thickness: thick, color: white });
              page.drawLine({ start: pt(icU - rU * 0.2, icV + rV * 0.72), end: pt(icU + rU * 0.9, icV - rV * 0.65), thickness: thick, color: white });
            } else if (style.iconType === 'cross') {
              page.drawLine({ start: pt(icU - rU * 0.7, icV - rV * 0.7), end: pt(icU + rU * 0.7, icV + rV * 0.7), thickness: thick, color: white });
              page.drawLine({ start: pt(icU + rU * 0.7, icV - rV * 0.7), end: pt(icU - rU * 0.7, icV + rV * 0.7), thickness: thick, color: white });
            } else if (style.iconType === 'partial') {
              page.drawLine({ start: pt(icU - rU * 0.75, icV), end: pt(icU + rU * 0.75, icV), thickness: thick, color: white });
              const cPt = pt(icU, icV);
              page.drawCircle({ x: cPt.x, y: cPt.y, size: iconBox * 0.42, borderColor: white, borderWidth: Math.max(0.8, badgeSize * 0.11) });
            } else {
              const cPt = pt(icU, icV);
              page.drawCircle({ x: cPt.x, y: cPt.y, size: Math.max(1.5, iconBox * 0.24), color: white });
            }
          }

          if (safeText) {
            const tPt = visualPointToPdfPoint(
              cU + (padX + iconBox + gap) / dispW,
              cV + (pillH - padY) / dispH,
              W,
              H,
              rot,
            );
            page.drawText(safeText, {
              x: tPt.x,
              y: tPt.y,
              size: badgeSize,
              font: fontBold,
              color: rgb(1, 1, 1),
              rotate: textRotate,
            });
          }
        }

        if (fbState.showNotes && shouldDisplayAnnotationNote(ann, style)) {
          const safeNote = toWinAnsiSafe(ann.noteText);
          let clipped = safeNote.length > 72 ? `${safeNote.slice(0, 69)}...` : safeNote;
          const maxNoteW = dispW * 0.96;
          while (clipped.length > 8 && fontRegular.widthOfTextAtSize(clipped, noteSize) + 10 > maxNoteW) {
            clipped = `${clipped.slice(0, -4)}...`;
          }
          if (clipped) {
            const nw = Math.min(maxNoteW, fontRegular.widthOfTextAtSize(clipped, noteSize) + 10);
            const nh = noteSize + 6;
            const nu = Math.max(0.01, Math.min(1 - nw / dispW - 0.01, ann.u1));
            const nv = Math.max(0.01, Math.min(1 - nh / dispH - 0.01, ann.v2 + 0.005));
            const nRect = visualRectToPdfRect(nu, nv, nu + nw / dispW, nv + nh / dispH, W, H, rot);

            page.drawRectangle({
              x: nRect.x,
              y: nRect.y,
              width: nRect.width,
              height: nRect.height,
              color: rgb(1, 1, 1),
              borderColor: rgb(0.58, 0.64, 0.72),
              borderWidth: 0.6,
              opacity: 0.94,
            });
            const nTextPt = visualPointToPdfPoint(nu + 5 / dispW, nv + (nh - 3.5) / dispH, W, H, rot);
            page.drawText(clipped, {
              x: nTextPt.x,
              y: nTextPt.y,
              size: noteSize,
              font: fontRegular,
              color: rgb(0.12, 0.16, 0.23),
              rotate: textRotate,
            });
          }
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    setFbProgress(total, total, 'Saving annotated PDF…');
    const outBytes = await pdfDoc.save();
    const outBlob = new Blob([outBytes], { type: 'application/pdf' });
    const outName = `annotated_${fbState.pdfFileStem}.pdf`;
    const url = URL.createObjectURL(outBlob);
    triggerDownload(url, outName);
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    els.fbDoneText.textContent = `Downloaded ${outName} (${total} page${total === 1 ? '' : 's'} stamped).`;
    els.fbDoneBanner.classList.remove('hidden');
    tallySet('celebrate', 'Annotated PDF downloaded! Ready to hand back.');
  } catch (err) {
    showInlineError(els.fbError, `Failed to export annotated PDF: ${err.message}`);
    tallySet('sad', 'Couldn’t finish stamping that PDF — see note below.');
  } finally {
    fbState.isExporting = false;
    updateFbControls();
  }
}

function wireDropzone(dropEl, onFile) {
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


// =====================================================================
// API SETTINGS BAR & TAB 3: REVIEW & CLUSTERS
// =====================================================================

const API_URL_STORAGE_KEY = 'tally_api_base_url';
const API_KEY_SESSION_KEY = 'tally_api_key';
const RC_STATE_STORAGE_KEY = 'tally_review_state_v1';

const rcState = {
  feedbackData: null,
  feedbackFileName: '',
  clustersRaw: null,
  clustersFileName: '',
  // Normalized map: problemKey -> { key, problemLabel, clusters: [], assignments: [] }
  problemsMap: new Map(),
  activeProblemKey: null,
  activeClusterIndex: 0,
  // Editable state persisted to localStorage / JSON export:
  // clusterEdits: { "<problemKey>::<clusterId>": { points: "", feedback: "" } }
  // studentOverrides: { "<problemKey>::<submissionId>": { points: "", note: "" } }
  clusterEdits: {},
  studentOverrides: {},
  lastMergedFeedback: null,
};

function trimTrailingSlash(url) {
  return String(url ?? '').trim().replace(/\/+$/, '');
}

function initApiSettings() {
  try {
    const savedUrl = localStorage.getItem(API_URL_STORAGE_KEY) || '';
    const savedKey = sessionStorage.getItem(API_KEY_SESSION_KEY) || '';
    els.apiBaseUrl.value = savedUrl;
    els.apiAccessKey.value = savedKey;
  } catch {
    // Storage may be disabled in strict privacy contexts
  }
}

function setApiStatus(text, kind) {
  els.apiStatusPill.textContent = text;
  els.apiStatusPill.classList.remove('hidden', 'is-ok', 'is-error');
  if (kind === 'ok') els.apiStatusPill.classList.add('is-ok');
  if (kind === 'error') els.apiStatusPill.classList.add('is-error');
}

async function testApiConnection() {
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

function saveReviewStateToStorage() {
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
  updateRcButtons();
}

function loadReviewStateFromStorage() {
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

function normalizeProblemLabelKey(raw) {
  return String(raw ?? '').trim().replace(/^problem\s+/i, '');
}

function parseReviewClustersJson(data) {
  const map = new Map();
  if (!data || typeof data !== 'object') {
    throw new Error('review_clusters.json must be a JSON object.');
  }

  // Shape A: combined multi-problem { problems: { "1": {...}, "3": {...} } }
  if (data.problems && typeof data.problems === 'object' && !Array.isArray(data.problems)) {
    for (const [rawKey, entry] of Object.entries(data.problems)) {
      if (!entry || typeof entry !== 'object') continue;
      const key = normalizeProblemLabelKey(rawKey);
      const rawMax = Number(entry.max_points ?? entry.points_max ?? entry.points_possible);
      map.set(key, {
        key,
        problemLabel: String(entry.problem_label ?? rawKey).trim(),
        maxPoints: Number.isFinite(rawMax) && rawMax > 0 ? rawMax : null,
        clusters: Array.isArray(entry.clusters) ? entry.clusters : [],
        assignments: Array.isArray(entry.assignments) ? entry.assignments : [],
      });
    }
  } else if (Array.isArray(data.clusters) || Array.isArray(data.assignments)) {
    // Shape B: single-problem { problem_label?, clusters: [...], assignments: [...] }
    const label = String(data.problem_label ?? data.problem ?? '1').trim();
    const key = normalizeProblemLabelKey(label) || '1';
    const rawMax = Number(data.max_points ?? data.points_max ?? data.points_possible);
    map.set(key, {
      key,
      problemLabel: label,
      maxPoints: Number.isFinite(rawMax) && rawMax > 0 ? rawMax : null,
      clusters: Array.isArray(data.clusters) ? data.clusters : [],
      assignments: Array.isArray(data.assignments) ? data.assignments : [],
    });
  } else {
    throw new Error('Expected either top-level "clusters"/"assignments" or a "problems" object.');
  }

  if (map.size === 0) {
    throw new Error('No problem clusters found in review_clusters.json.');
  }
  return map;
}

function inferMaxPointsForProblem(problemKey) {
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

function getClusterEditKey(problemKey, clusterId) {
  return `${problemKey}::${clusterId}`;
}

function getStudentOverrideKey(problemKey, submissionId) {
  return `${problemKey}::${submissionId}`;
}

function updateRcButtons() {
  const hasClusters = rcState.problemsMap.size > 0;
  const editCount = Object.values(rcState.clusterEdits || {}).filter(
    (e) => e && ((e.points !== '' && e.points !== null && e.points !== undefined) || String(e.feedback ?? '').trim() !== '')
  ).length;
  const ovCount = Object.values(rcState.studentOverrides || {}).filter(
    (o) => o && ((o.points !== '' && o.points !== null && o.points !== undefined) || String(o.note ?? '').trim() !== '')
  ).length;
  const hasAnyEdits = editCount > 0 || ovCount > 0;
  const hasFeedback = Boolean(rcState.feedbackData || fbState.feedbackData);
  const canSave = hasFeedback && (hasClusters || hasAnyEdits);
  if (els.rcExportStateBtn) els.rcExportStateBtn.disabled = !hasClusters && !hasAnyEdits;
  if (els.rcDownloadFbBtn) els.rcDownloadFbBtn.disabled = !canSave;
  if (els.rcSendToFbBtn) {
    els.rcSendToFbBtn.disabled = !canSave;
    els.rcSendToFbBtn.textContent = hasAnyEdits
      ? 'Update student grades & go to Step 3 →'
      : 'Go to Step 3 →';
  }
  if (hasAnyEdits && els.rcApplyStatus && els.rcApplyStatusText) {
    els.rcApplyStatusText.textContent = canSave
      ? `Saved locally: ${editCount} group grade${editCount === 1 ? '' : 's'}, ${ovCount} student override${ovCount === 1 ? '' : 's'}. Click "Update student grades & go to Step 3 →" to apply.`
      : `Saved locally: ${editCount} group grade${editCount === 1 ? '' : 's'}, ${ovCount} student override${ovCount === 1 ? '' : 's'}.`;
    els.rcApplyStatus.classList.remove('hidden');
  }
}

function getClusterProgressStats() {
  let totalGroups = 0;
  let scoredGroups = 0;
  let needsReadCount = 0;
  for (const [key, prob] of rcState.problemsMap.entries()) {
    for (const c of prob.clusters) {
      const cid = String(c?.cluster_id ?? c?.id ?? 'unknown');
      totalGroups += 1;
      const edit = rcState.clusterEdits[getClusterEditKey(key, cid)];
      if (edit && edit.points !== '') scoredGroups += 1;
    }
    for (const a of prob.assignments) {
      if (String(a?.triage_flag ?? '').toUpperCase().includes('NEED')) {
        needsReadCount += 1;
      }
    }
  }
  return { totalGroups, scoredGroups, left: Math.max(0, totalGroups - scoredGroups), needsReadCount };
}

function updateRcProgressUI() {
  const { totalGroups, scoredGroups, left } = getClusterProgressStats();
  if (totalGroups === 0) {
    els.rcProgressBarWrap.classList.add('hidden');
    els.rcProgressSummary.textContent = 'Load answer groups above to see your grading queue.';
    return;
  }
  els.rcProgressBarWrap.classList.remove('hidden');
  const pct = Math.round((scoredGroups / totalGroups) * 100);
  els.rcProgressFill.style.width = `${pct}%`;
  if (left === 0) {
    els.rcProgressSummary.textContent = `All ${totalGroups} answer groups scored! Save and move to Step 3.`;
  } else {
    els.rcProgressSummary.textContent = `${scoredGroups} of ${totalGroups} groups scored (${left} left to go)`;
  }
}

function renderRcProblemPills() {
  els.rcProblemPills.innerHTML = '';
  if (rcState.problemsMap.size === 0) {
    els.rcProblemEmpty.classList.remove('hidden');
    updateRcProgressUI();
    return;
  }
  els.rcProblemEmpty.classList.add('hidden');

  if (!rcState.activeProblemKey || !rcState.problemsMap.has(rcState.activeProblemKey)) {
    rcState.activeProblemKey = Array.from(rcState.problemsMap.keys())[0];
    rcState.activeClusterIndex = 0;
  }

  for (const [key, prob] of rcState.problemsMap.entries()) {
    const assignments = prob.assignments;
    const total = assignments.length;
    const needsRead = assignments.filter((a) => String(a?.triage_flag ?? '').toUpperCase().includes('NEED')).length;
    const clear = Math.max(0, total - needsRead);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rc-problem-pill';
    if (key === rcState.activeProblemKey) btn.classList.add('is-active');

    const title = document.createElement('span');
    title.className = 'rc-problem-pill-title';
    title.textContent = /^problem/i.test(prob.problemLabel) ? prob.problemLabel : `Problem ${prob.problemLabel}`;

    const meta = document.createElement('span');
    meta.className = 'rc-problem-pill-meta';
    meta.textContent = needsRead > 0
      ? `${total} papers · ${clear} ready · ${needsRead} double-check`
      : `${total} papers · all clear`;

    btn.append(title, meta);
    btn.addEventListener('click', () => {
      rcState.activeProblemKey = key;
      rcState.activeClusterIndex = 0;
      saveReviewStateToStorage();
      renderRcProblemPills();
      renderRcClusters();
    });
    els.rcProblemPills.appendChild(btn);
  }
  updateRcProgressUI();
}

function buildQuickScoreValues(inferredMax) {
  if (inferredMax === null || !Number.isFinite(inferredMax) || inferredMax <= 0) {
    return [0, 1, 2, 3];
  }
  if (Math.abs(inferredMax - 1) < 1e-9) {
    return [0, 0.5, 1];
  }
  if (inferredMax > 1 && inferredMax <= 10) {
    const vals = [];
    const topInt = Math.floor(inferredMax);
    for (let v = 0; v <= topInt; v += 1) {
      vals.push(v);
    }
    const cleanMax = Number(inferredMax.toFixed(2));
    if (Math.abs(cleanMax - topInt) > 1e-9) {
      vals.push(cleanMax);
    }
    return vals;
  }
  // Cap large maxPts (> 10) cleanly to avoid overflowing the card.
  return [0, Math.round(inferredMax * 0.5 * 2) / 2, Number(inferredMax.toFixed(2))];
}

function formatQuickScoreLabel(val, maxPts) {
  if (maxPts !== null && Math.abs(maxPts - 1) < 1e-9 && Math.abs(val - 0.5) < 1e-9) {
    return '1/2';
  }
  return formatScoreNum(val);
}

function triggerTallyForClusterScore(cluster, pointsNum, inferredMax) {
  const { left } = getClusterProgressStats();
  if (left === 0) {
    tallySet('celebrate', 'Every answer group is scored! Ready for Step 3.');
    return;
  }
  const text = `${cluster?.label ?? ''} ${cluster?.summary ?? ''} ${cluster?.draft_feedback ?? ''}`.toLowerCase();
  if (text.includes('unit')) {
    tallySet('eye-roll', 'Missing units again. Classic.');
  } else if (inferredMax !== null && pointsNum >= inferredMax) {
    tallySet('impressed', 'Full marks for that group — nice math!');
  } else {
    tallySet('happy');
  }
}

function updateRcExpectedAnswerBar(prob) {
  if (!els.rcProblemExpectedBar || !els.rcProblemExpectedMath) return;
  if (!prob || !liveState.rubric || !Array.isArray(liveState.rubric.problems)) {
    els.rcProblemExpectedBar.classList.add('hidden');
    return;
  }
  const targetKey = String(prob.problemLabel ?? prob.key ?? '').trim().toLowerCase();
  const match = liveState.rubric.problems.find((rp) => {
    const rid = String(rp.problem_id ?? '').trim().toLowerCase();
    const rlbl = String(rp.label ?? '').trim().toLowerCase();
    return (rid && rid === targetKey) || (rlbl && rlbl === targetKey);
  });
  const ans = match ? String(match.expected_answer ?? '').trim() : '';
  if (!ans) {
    els.rcProblemExpectedBar.classList.add('hidden');
    return;
  }
  els.rcProblemExpectedBar.classList.remove('hidden');
  renderRubricMathPreview(els.rcProblemExpectedMath, ans);
}

function renderRcClusters() {
  els.rcClustersContainer.innerHTML = '';
  const activeProbForAns = rcState.activeProblemKey ? rcState.problemsMap.get(rcState.activeProblemKey) : null;
  updateRcExpectedAnswerBar(activeProbForAns);
  const prob = rcState.activeProblemKey ? rcState.problemsMap.get(rcState.activeProblemKey) : null;
  if (!prob) {
    els.rcClustersEmpty.classList.remove('hidden');
    return;
  }
  els.rcClustersEmpty.classList.add('hidden');

  if (rcState.activeClusterIndex >= prob.clusters.length) {
    rcState.activeClusterIndex = Math.max(0, prob.clusters.length - 1);
  }

  const inferredMax = inferMaxPointsForProblem(prob.key);
  const assignmentsByCluster = new Map();
  for (const c of prob.clusters) {
    assignmentsByCluster.set(String(c?.cluster_id ?? c?.id ?? ''), []);
  }
  for (const a of prob.assignments) {
    const cid = String(a?.cluster_id ?? '');
    if (!assignmentsByCluster.has(cid)) assignmentsByCluster.set(cid, []);
    assignmentsByCluster.get(cid).push(a);
  }

  prob.clusters.forEach((cluster, clusterIdx) => {
    const cid = String(cluster?.cluster_id ?? cluster?.id ?? 'unknown');
    const cKey = getClusterEditKey(prob.key, cid);
    if (!rcState.clusterEdits[cKey]) {
      rcState.clusterEdits[cKey] = {
        points: '',
        feedback: String(cluster?.draft_feedback ?? ''),
      };
    }
    const edit = rcState.clusterEdits[cKey];
    const members = assignmentsByCluster.get(cid) || [];

    const card = document.createElement('article');
    card.className = 'rc-cluster-card';
    card.dataset.clusterIndex = String(clusterIdx);
    if (clusterIdx === rcState.activeClusterIndex) card.classList.add('is-focused');
    if (edit.points !== '') card.classList.add('is-scored');

    card.addEventListener('click', () => {
      if (rcState.activeClusterIndex !== clusterIdx) {
        rcState.activeClusterIndex = clusterIdx;
        els.rcClustersContainer.querySelectorAll('.rc-cluster-card').forEach((el, i) => {
          el.classList.toggle('is-focused', i === clusterIdx);
        });
      }
    });

    const header = document.createElement('div');
    header.className = 'rc-cluster-header';

    const titleRow = document.createElement('div');
    titleRow.className = 'rc-cluster-title-row';

    const h3 = document.createElement('h3');
    h3.className = 'rc-cluster-title';
    h3.textContent = String(cluster?.label ?? `Group ${cid}`);

    const countPill = document.createElement('span');
    countPill.className = 'pill';
    countPill.textContent = `${members.length} student${members.length === 1 ? '' : 's'}`;
    titleRow.append(h3, countPill);
    header.appendChild(titleRow);

    if (cluster?.summary) {
      const sumP = document.createElement('p');
      sumP.className = 'rc-cluster-summary math-render-target';
      sumP.textContent = String(cluster.summary);
      header.appendChild(sumP);
    }

    if (cluster?.suggested_rubric_alignment) {
      const rubDiv = document.createElement('div');
      rubDiv.className = 'rc-rubric-hint math-render-target';
      rubDiv.textContent = `Rubric hint: ${cluster.suggested_rubric_alignment}`;
      header.appendChild(rubDiv);
    }

    card.appendChild(header);

    const controls = document.createElement('div');
    controls.className = 'rc-cluster-controls';

    const ptsField = document.createElement('div');
    ptsField.className = 'field';
    const ptsLabel = document.createElement('label');
    ptsLabel.textContent = inferredMax !== null ? `Group Points (of ${formatScoreNum(inferredMax)})` : 'Group Points';
    const ptsInput = document.createElement('input');
    ptsInput.type = 'number';
    ptsInput.step = '0.25';
    ptsInput.min = '0';
    if (inferredMax !== null) ptsInput.max = String(inferredMax);
    ptsInput.placeholder = inferredMax !== null ? `0–${formatScoreNum(inferredMax)}` : 'e.g. 2';
    ptsInput.value = edit.points;

    const pillRow = document.createElement('div');
    pillRow.className = 'quick-score-pills';
    const quickVals = buildQuickScoreValues(inferredMax);

    const syncScoredUI = () => {
      const rawVal = String(edit.points ?? '').trim();
      const numVal = rawVal !== '' ? Number(rawVal) : NaN;
      const hasNum = rawVal !== '' && Number.isFinite(numVal);
      card.classList.toggle('is-scored', rawVal !== '');
      pillRow.querySelectorAll('.score-pill-btn').forEach((btn) => {
        const isMatch = hasNum && Math.abs(Number(btn.dataset.val) - numVal) < 1e-9;
        btn.classList.toggle('is-selected', isMatch);
        btn.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
      });
      updateRcProgressUI();
    };

    for (const val of quickVals) {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'score-pill-btn';
      pill.dataset.val = String(val);
      pill.textContent = formatQuickScoreLabel(val, inferredMax);
      const isInitMatch = String(edit.points ?? '').trim() !== '' && Number.isFinite(Number(edit.points)) && Math.abs(Number(edit.points) - val) < 1e-9;
      if (isInitMatch) pill.classList.add('is-selected');
      pill.setAttribute('aria-pressed', isInitMatch ? 'true' : 'false');
      pill.addEventListener('click', (e) => {
        e.stopPropagation();
        rcState.activeClusterIndex = clusterIdx;
        edit.points = String(val);
        ptsInput.value = String(val);
        saveReviewStateToStorage();
        syncScoredUI();
        triggerTallyForClusterScore(cluster, val, inferredMax);
      });
      pillRow.appendChild(pill);
    }

    ptsInput.addEventListener('input', () => {
      edit.points = ptsInput.value;
      saveReviewStateToStorage();
      syncScoredUI();
    });
    ptsField.append(ptsLabel, ptsInput, pillRow);

    const fbField = document.createElement('div');
    fbField.className = 'field';
    const fbLabel = document.createElement('label');
    fbLabel.textContent = 'Group Feedback Note';
    const fbInput = document.createElement('input');
    fbInput.type = 'text';
    fbInput.placeholder = cluster?.draft_feedback ? String(cluster.draft_feedback) : 'Short note stamped on each paper in this group…';
    fbInput.value = edit.feedback;
    fbInput.addEventListener('input', () => {
      edit.feedback = fbInput.value;
      saveReviewStateToStorage();
    });
    fbField.append(fbLabel, fbInput);

    controls.append(ptsField, fbField);
    card.appendChild(controls);

    const listDiv = document.createElement('div');
    listDiv.className = 'rc-students-list';

    for (const st of members) {
      const subId = String(st?.submission_id ?? '').trim();
      const sKey = getStudentOverrideKey(prob.key, subId);
      if (!rcState.studentOverrides[sKey]) {
        rcState.studentOverrides[sKey] = { points: '', note: '' };
      }
      const ov = rcState.studentOverrides[sKey];

      const row = document.createElement('div');
      row.className = 'rc-student-row';

      const top = document.createElement('div');
      top.className = 'rc-student-top';

      const idSpan = document.createElement('span');
      idSpan.className = 'rc-sub-id';
      idSpan.textContent = subId || '(unknown student)';
      top.appendChild(idSpan);

      const isNeeds = String(st?.triage_flag ?? 'CLEAR').toUpperCase().includes('NEED');
      const flagBadge = document.createElement('span');
      flagBadge.className = `rc-badge ${isNeeds ? 'rc-badge-needs' : 'rc-badge-clear'}`;
      flagBadge.textContent = isNeeds ? 'Double-check handwriting' : 'Ready to score';
      top.appendChild(flagBadge);

      const evVerified = Boolean(st?.evidence_verified);
      const evBadge = document.createElement('span');
      evBadge.className = `rc-badge ${evVerified ? 'rc-badge-verified' : 'rc-badge-unverified'}`;
      evBadge.textContent = evVerified ? 'Quote matched' : 'Check original scan';
      top.appendChild(evBadge);

      if (st?.min_ocr_conf !== undefined && st?.min_ocr_conf !== null && Number.isFinite(Number(st.min_ocr_conf))) {
        const confSpan = document.createElement('span');
        confSpan.className = 'rc-conf-meta';
        confSpan.textContent = `Handwriting clarity: ${Math.round(Number(st.min_ocr_conf) * 100)}%`;
        top.appendChild(confSpan);
      }

      row.appendChild(top);

      if (st?.claim_extracted) {
        const claimDiv = document.createElement('div');
        claimDiv.className = 'rc-student-detail math-render-target';
        claimDiv.textContent = `What they wrote: ${st.claim_extracted}`;
        row.appendChild(claimDiv);
      }

      if (st?.evidence_quote) {
        const quoteDiv = document.createElement('div');
        quoteDiv.className = 'rc-student-detail';
        const qLabel = document.createTextNode('Snippet: ');
        const qSpan = document.createElement('span');
        qSpan.className = 'rc-quote math-render-target';
        qSpan.textContent = String(st.evidence_quote);
        quoteDiv.append(qLabel, qSpan);
        row.appendChild(quoteDiv);
      }

      if (st?.triage_reason) {
        const reasonDiv = document.createElement('div');
        reasonDiv.className = 'rc-triage-reason';
        reasonDiv.textContent = `Why flagged: ${st.triage_reason}`;
        row.appendChild(reasonDiv);
      }

      const ovRow = document.createElement('div');
      ovRow.className = 'rc-override-row';

      const ovPtsWrap = document.createElement('div');
      ovPtsWrap.className = 'rc-override-pts-wrap';

      const ovPts = document.createElement('input');
      ovPts.type = 'number';
      ovPts.step = '0.25';
      ovPts.min = '0';
      if (inferredMax !== null) ovPts.max = String(inferredMax);
      ovPts.placeholder = 'Override pts';
      ovPts.value = ov.points;

      const ovPillRow = document.createElement('div');
      ovPillRow.className = 'quick-score-pills quick-score-pills--inline';

      const syncOverridePills = () => {
        const rawVal = String(ov.points ?? '').trim();
        const numVal = rawVal !== '' ? Number(rawVal) : NaN;
        const hasNum = rawVal !== '' && Number.isFinite(numVal);
        ovPillRow.querySelectorAll('.score-pill-btn').forEach((btn) => {
          const isMatch = hasNum && Math.abs(Number(btn.dataset.val) - numVal) < 1e-9;
          btn.classList.toggle('is-selected', isMatch);
          btn.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
        });
      };

      for (const val of quickVals) {
        const ovPill = document.createElement('button');
        ovPill.type = 'button';
        ovPill.className = 'score-pill-btn score-pill-btn--compact';
        ovPill.dataset.val = String(val);
        ovPill.textContent = formatQuickScoreLabel(val, inferredMax);
        const isInitMatch = String(ov.points ?? '').trim() !== '' && Number.isFinite(Number(ov.points)) && Math.abs(Number(ov.points) - val) < 1e-9;
        if (isInitMatch) ovPill.classList.add('is-selected');
        ovPill.setAttribute('aria-pressed', isInitMatch ? 'true' : 'false');
        ovPill.addEventListener('click', (e) => {
          e.stopPropagation();
          ov.points = String(val);
          ovPts.value = String(val);
          syncOverridePills();
          saveReviewStateToStorage();
        });
        ovPillRow.appendChild(ovPill);
      }

      ovPts.addEventListener('input', () => {
        ov.points = ovPts.value;
        syncOverridePills();
        saveReviewStateToStorage();
      });

      ovPtsWrap.append(ovPts, ovPillRow);

      const ovNote = document.createElement('input');
      ovNote.type = 'text';
      ovNote.placeholder = 'Optional note for this student only';
      ovNote.value = ov.note;
      ovNote.addEventListener('input', () => {
        ov.note = ovNote.value;
        saveReviewStateToStorage();
      });

      ovRow.append(ovPtsWrap, ovNote);
      row.appendChild(ovRow);
      listDiv.appendChild(row);
    }

    card.appendChild(listDiv);
    els.rcClustersContainer.appendChild(card);
    renderMathIn(card);
  });

  updateRcProgressUI();
}

function buildMergedFeedbackJson() {
  const sourceFeedback = rcState.feedbackData || fbState.feedbackData;
  if (!sourceFeedback) {
    throw new Error('Load feedback.json first (or click Grade All Pages → in Step 2).');
  }
  const copy = JSON.parse(JSON.stringify(sourceFeedback));
  const pages = Array.isArray(copy.pages) ? copy.pages : [];
  let updatedAnnotations = 0;

  const derivePageSubId = (page) => {
    const direct = String(page?.submission_id ?? '').trim();
    if (direct) return direct;
    const pid = String(page?.page_id ?? page?.page_id_detected ?? '').trim();
    if (pid) return pid.replace(/-P\d+$/i, '');
    return '';
  };

  for (const [, prob] of rcState.problemsMap.entries()) {
    const targetProb = normalizeProblemLabelKey(prob.key).toLowerCase();
    const inferredMax = inferMaxPointsForProblem(prob.key);

    for (const assignment of prob.assignments) {
      const subId = String(assignment?.submission_id ?? '').trim();
      const cid = String(assignment?.cluster_id ?? '').trim();
      if (!subId) continue;

      const clusterObj = prob.clusters.find((c) => String(c?.cluster_id ?? c?.id ?? '').trim() === cid) || null;
      const draftFb = String(clusterObj?.draft_feedback ?? '').trim();
      const cEdit = rcState.clusterEdits[getClusterEditKey(prob.key, cid)] || { points: '', feedback: '' };
      const sOv = rcState.studentOverrides[getStudentOverrideKey(prob.key, subId)] || { points: '', note: '' };

      const rawPts = sOv.points !== '' ? sOv.points : cEdit.points;
      const pts = rawPts !== '' && Number.isFinite(Number(rawPts)) ? Number(rawPts) : null;
      const note = (sOv.note || cEdit.feedback || draftFb || '').trim();
      if (pts === null && !note) continue;

      const computeBboxArea = (ann) => {
        const b = ann?.bbox ?? ann?.bounding_box ?? ann?.box;
        if (Array.isArray(b) && b.length === 4) {
          return Math.abs((Number(b[2]) - Number(b[0])) * (Number(b[3]) - Number(b[1]))) || 0;
        }
        if (b && typeof b === 'object') {
          const w = Number(b.width ?? b.w ?? ((b.x2 ?? b.xmax ?? 0) - (b.x1 ?? b.xmin ?? 0)));
          const h = Number(b.height ?? b.h ?? ((b.y2 ?? b.ymax ?? 0) - (b.y1 ?? b.ymin ?? 0)));
          return Math.abs(w * h) || 0;
        }
        return 0;
      };

      const applyToPrimaryAnn = (ann) => {
        if (pts !== null) {
          ann.points_earned = pts;
          const annMax = Number(ann.points_max ?? ann.max_points ?? ann.points_possible);
          let maxVal = Math.max(
            Number.isFinite(inferredMax) && inferredMax > 0 ? inferredMax : 0,
            Number.isFinite(annMax) && annMax > 0 ? annMax : 0,
            pts > 0 ? pts : 0
          );
          if (maxVal > 0) {
            ann.points_max = maxVal;
            ann.max_points = maxVal;
            ann.points_possible = maxVal;
            if (pts >= maxVal) ann.status = 'correct';
            else if (pts > 0) ann.status = 'partial';
            else ann.status = 'error';
          } else if (pts > 0) {
            ann.status = 'correct';
          } else {
            ann.status = 'error';
          }
        } else if (String(ann.status ?? '').toLowerCase() === 'unverified') {
          ann.status = 'note';
        }
        if (note) {
          ann.feedback_text = note;
          ann.feedback = note;
          ann.note_text = note;
        }
        ann.badge_label = '';
        ann._suppressed_duplicate = false;
        updatedAnnotations += 1;
      };

      const reviewCandidates = [];
      const fallbackCandidates = [];
      for (const page of pages) {
        const pageSubId = derivePageSubId(page);
        if (pageSubId && pageSubId !== subId) continue;

        const anns = Array.isArray(page?.annotations) ? page.annotations : [];
        for (const ann of anns) {
          if (!ann || typeof ann !== 'object') continue;
          const annProb = normalizeProblemLabelKey(ann.problem_label ?? ann.problem ?? '').toLowerCase();
          if (annProb && annProb !== targetProb) continue;

          const status = String(ann.status ?? '').toLowerCase();
          if (status === 'prompt') continue;
          const badge = String(ann.badge_label ?? '').toUpperCase();
          if (status === 'unverified' || badge === 'REVIEW' || badge === 'TEACHER') {
            reviewCandidates.push(ann);
          } else {
            fallbackCandidates.push(ann);
          }
        }
      }

      const pool = reviewCandidates.length > 0 ? reviewCandidates : fallbackCandidates;
      if (pool.length > 0) {
        // Apply each cluster/override grade & comment ONCE per (submission_id, problem_label).
        let primary = pool[0];
        let bestArea = computeBboxArea(primary);
        for (let i = 1; i < pool.length; i += 1) {
          const area = computeBboxArea(pool[i]);
          if (area > bestArea) {
            bestArea = area;
            primary = pool[i];
          }
        }
        applyToPrimaryAnn(primary);
        // Suppress duplicate review/teacher annotations on secondary explanation lines of the same problem.
        for (const sec of reviewCandidates) {
          if (sec === primary) continue;
          sec.points_earned = null;
          sec.points_max = null;
          sec.max_points = null;
          sec.points_possible = null;
          sec.badge_label = '';
          sec.feedback_text = '';
          sec.feedback = '';
          sec.note_text = '';
          sec.status = 'note';
          sec._suppressed_duplicate = true;
        }
      }
    }
  }

  if (!Array.isArray(copy.submissions)) {
    copy.submissions = [];
  }
  const subById = new Map();
  for (const s of copy.submissions) {
    const sid = String(s?.submission_id ?? '').trim();
    if (sid) subById.set(sid, s);
  }
  for (const page of pages) {
    const pid = derivePageSubId(page);
    if (pid && !subById.has(pid)) {
      const created = { submission_id: pid, total_score: 0, max_score: null, summary_text: '' };
      copy.submissions.push(created);
      subById.set(pid, created);
    }
  }

  for (const sub of copy.submissions) {
    const subId = String(sub?.submission_id ?? '').trim();
    if (!subId) continue;

    const problemTotals = new Map();
    let unlabeledTotal = 0;
    let unlabeledMax = 0;
    let hasMax = false;
    let counted = 0;
    let hasReviewLeft = false;
    for (const page of pages) {
      if (derivePageSubId(page) !== subId) continue;
      let pageReviewLeft = false;
      const anns = Array.isArray(page?.annotations) ? page.annotations : [];
      for (const ann of anns) {
        if (!ann || ann._suppressed_duplicate || String(ann.status ?? '').toLowerCase() === 'prompt') continue;
        const peRaw = ann?.points_earned;
        const hasEarned = peRaw !== null && peRaw !== undefined && peRaw !== '' && Number.isFinite(Number(peRaw));
        const pe = hasEarned ? Number(peRaw) : null;
        const pmRaw = Number(ann?.points_max ?? ann?.max_points ?? ann?.points_possible);
        const pm = Number.isFinite(pmRaw) && pmRaw > 0 ? pmRaw : null;

        const probKey = normalizeProblemLabelKey(ann?.problem_label ?? ann?.problem ?? '').toLowerCase();
        if (probKey) {
          if (hasEarned || pm !== null) {
            const existing = problemTotals.get(probKey) || { earned: null, max: null };
            if (hasEarned && (existing.earned === null || pe > existing.earned)) existing.earned = pe;
            if (pm !== null && (existing.max === null || pm > existing.max)) existing.max = pm;
            problemTotals.set(probKey, existing);
          }
        } else {
          if (hasEarned) {
            unlabeledTotal += pe;
            counted += 1;
          }
          if (pm !== null) {
            unlabeledMax += pm;
            hasMax = true;
          }
        }

        const st = String(ann?.status ?? '').toLowerCase();
        const bl = String(ann?.badge_label ?? '').toUpperCase();
        if (st === 'unverified' || bl === 'REVIEW') {
          pageReviewLeft = true;
          hasReviewLeft = true;
        }
      }
      if (page) page.needs_human_review = pageReviewLeft;
    }

    let total = unlabeledTotal;
    let maxTotal = unlabeledMax;
    for (const entry of problemTotals.values()) {
      if (entry.earned !== null) {
        total += entry.earned;
        counted += 1;
      }
      if (entry.max !== null) {
        maxTotal += Math.max(entry.max, entry.earned !== null ? entry.earned : 0);
        hasMax = true;
      } else if (entry.earned !== null) {
        maxTotal += entry.earned;
        hasMax = true;
      }
    }

    if (counted > 0) {
      sub.total_score = Number(total.toFixed(2));
      if (hasMax) {
        const safeMax = Math.max(maxTotal, total);
        sub.max_score = Number(safeMax.toFixed(2));
      }
      const maxStr = sub.max_score !== undefined && sub.max_score !== null ? ` / ${formatScoreNum(sub.max_score)}` : '';
      sub.summary_text = `Score: ${formatScoreNum(sub.total_score)}${maxStr} (teacher cluster grades applied).`;
    }
    sub.needs_human_review = hasReviewLeft;
  }

  return { merged: copy, updatedAnnotations };
}

async function handleRcFbSelected(file) {
  showInlineError(els.rcError, '');
  els.rcApplyStatus.classList.add('hidden');
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || typeof data !== 'object' || !Array.isArray(data.pages)) {
      throw new Error('feedback.json must contain a "pages" array.');
    }
    rcState.feedbackData = data;
    rcState.feedbackFileName = file.name;
    els.rcFbName.textContent = `${file.name} (${data.pages.length} page${data.pages.length === 1 ? '' : 's'})`;
    els.rcFbDrop.classList.add('is-loaded');
    renderRcClusters();
    updateRcButtons();
  } catch (err) {
    showInlineError(els.rcError, `feedback.json error: ${err.message}`);
  }
}

function applyReviewClustersData(data, displayName = 'review_clusters.json', opts = {}) {
  const map = parseReviewClustersJson(data);
  rcState.clustersRaw = data;
  rcState.clustersFileName = displayName;
  rcState.problemsMap = map;
  if (opts.resetActive || !rcState.activeProblemKey || !map.has(rcState.activeProblemKey)) {
    rcState.activeProblemKey = Array.from(map.keys())[0] ?? null;
    rcState.activeClusterIndex = 0;
  }
  els.rcClustersName.textContent = `${displayName} (${map.size} problem${map.size === 1 ? '' : 's'})`;
  els.rcClustersDrop.classList.add('is-loaded');
  updateRcButtons();
  updateRcProgressUI();
  renderRcProblemPills();
  renderRcClusters();
  return map;
}

async function handleRcClustersSelected(file) {
  showInlineError(els.rcError, '');
  els.rcApplyStatus.classList.add('hidden');
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    applyReviewClustersData(data, file.name, { fromLiveApi: false });
    const { needsReadCount } = getClusterProgressStats();
    if (needsReadCount > 0) {
      tallySet('confused', `${needsReadCount} scan${needsReadCount === 1 ? '' : 's'} need a quick double-check.`);
    } else {
      tallySet('happy', 'Groups loaded and ready to score!');
    }
  } catch (err) {
    showInlineError(els.rcError, `review_clusters.json error: ${err.message}`);
    tallySet('sad', 'Could not read review_clusters.json.');
  }
}

function exportReviewStateFile() {
  const payload = {
    version: 1,
    exported_at: new Date().toISOString(),
    activeProblemKey: rcState.activeProblemKey,
    clusterEdits: rcState.clusterEdits,
    studentOverrides: rcState.studentOverrides,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, 'review_state.json');
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function importReviewStateFile(file) {
  showInlineError(els.rcError, '');
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || typeof data !== 'object') {
      throw new Error('Invalid review state JSON.');
    }
    rcState.clusterEdits = data.clusterEdits && typeof data.clusterEdits === 'object' ? data.clusterEdits : {};
    rcState.studentOverrides = data.studentOverrides && typeof data.studentOverrides === 'object' ? data.studentOverrides : {};
    if (typeof data.activeProblemKey === 'string' && rcState.problemsMap.has(data.activeProblemKey)) {
      rcState.activeProblemKey = data.activeProblemKey;
    }
    saveReviewStateToStorage();
    renderRcProblemPills();
    renderRcClusters();
    els.rcAutosaveStatus.textContent = `Loaded state from ${file.name}`;
  } catch (err) {
    showInlineError(els.rcError, `Could not load review state: ${err.message}`);
  }
}

function downloadMergedFeedback() {
  showInlineError(els.rcError, '');
  try {
    const { merged, updatedAnnotations } = buildMergedFeedbackJson();
    rcState.lastMergedFeedback = merged;
    const blob = new Blob([JSON.stringify(merged, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    triggerDownload(url, 'feedback_updated.json');
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    els.rcApplyStatusText.textContent = `Downloaded feedback_updated.json (${updatedAnnotations} annotation${updatedAnnotations === 1 ? '' : 's'} updated).`;
    els.rcApplyStatus.classList.remove('hidden');
  } catch (err) {
    showInlineError(els.rcError, err.message);
  }
}

function sendMergedFeedbackToTab2() {
  showInlineError(els.rcError, '');
  try {
    const { merged, updatedAnnotations } = buildMergedFeedbackJson();
    rcState.lastMergedFeedback = merged;

    const subMap = new Map();
    if (Array.isArray(merged.submissions)) {
      for (const s of merged.submissions) {
        const sid = String(s?.submission_id ?? '').trim();
        if (sid) subMap.set(sid, s);
      }
    }

    applyFeedbackDataToStep3(merged, rcState.feedbackFileName || 'feedback_merged.json', { fromStep2: true });
    fbState.feedbackFileName = 'feedback_updated.json (from Review & Clusters)';
    fbState.submissionsById = subMap;
    els.fbJsonName.textContent = `feedback_updated.json (${merged.pages.length} pages · from Tab 3)`;
    els.fbJsonDrop.classList.add('is-loaded');

    els.rcApplyStatusText.textContent = `Sent updated feedback.json (${updatedAnnotations} annotation${updatedAnnotations === 1 ? '' : 's'} updated) to Apply Feedback.`;
    els.rcApplyStatus.classList.remove('hidden');

    switchTab('feedback');
    rebuildFeedbackMatches();
  } catch (err) {
    showInlineError(els.rcError, err.message);
  }
}


// =====================================================================
// LIVE CLOUD RUN API WORKFLOW: /ocr-page, /regrade, /cluster, /generate-rubric
// Privacy invariant: ONLY anonymized SUB-XXXX page images and rubric/OCR JSON
// ever leave the browser. Student names and lookup_*.csv NEVER leave the browser.
// =====================================================================

const OCR_CONCURRENCY = 3;
const OCR_BATCH_SIZE = 40;
const OCR_MAX_RETRIES = 3;
const OCR_BASE_BACKOFF_MS = 1000;
const OCR_CHECKPOINT_DB = 'tally_ocr_checkpoints_v1';
const OCR_CHECKPOINT_STORE = 'checkpoints';
const OCR_CHECKPOINT_KEY = 'latest_sanitized_ocr';
const OCR_CHECKPOINT_LS_KEY = 'tally_ocr_checkpoint_v1';

// Strictly sanitized-only checkpointing: stores ONLY anonymous SUB-xxxx OCR JSON.
// Never persists student names, original PDF bytes, or lookup_<stem>.csv data.
function sanitizePageForCheckpoint(pageObj, fallbackIdx) {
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

function openCheckpointDb() {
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

async function saveOcrCheckpoint(totalPages, orderedResults) {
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

async function loadOcrCheckpoint() {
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

async function clearOcrCheckpoint() {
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

function updateOcrCheckpointBanner() {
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

function parseRetryAfterMs(headerVal) {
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

function sleepWithSignal(ms, signal) {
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

async function fetchOcrPageWithRetry(url, form, signal) {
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
}

const liveState = {
  sanitizedPages: [], // Array<{ page_id, submission_id, page_offset, chunk_index, jpegBlob, width_px, height_px, fileName }>
  ocrPages: [],       // Array of /ocr-page response objects
  ocrRunning: false,
  ocrAbortController: null,

  rubric: null,       // Preserves extra backend fields on round-trip
  rubricFileName: '',
  rubricRawOpen: false,
  rubricDraftImageFile: null,

  isDraftingRubric: false,
  isRegrading: false,
  isClustering: false,
  isGradingAll: false,
};

const MAX_BLANK_PDF_PAGES = 3;
const BLANK_PDF_TARGET_WIDTH = 1400;
const BLANK_PDF_MAX_HEIGHT = 3600;
const BLANK_PDF_JPEG_QUALITY = 0.88;

function getApiConfig() {
  const baseUrl = trimTrailingSlash(els.apiBaseUrl.value);
  els.apiBaseUrl.value = baseUrl;
  const apiKey = els.apiAccessKey.value.trim();
  return { baseUrl, apiKey };
}

function buildApiHeaders(includeJsonContentType = false) {
  const { apiKey } = getApiConfig();
  const headers = {};
  if (apiKey) headers['X-Tally-Key'] = apiKey;
  if (includeJsonContentType) headers['Content-Type'] = 'application/json';
  return headers;
}

function formatApiError(err, status = 0, bodyText = '') {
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

function setOcrProgress(current, total, label) {
  const pct = total > 0 ? Math.round((current / total) * 100) : 0;
  els.ocrProgressLabel.textContent = label;
  els.ocrProgressPercent.textContent = `${pct}%`;
  els.ocrProgressTrack.setAttribute('aria-valuenow', String(pct));
  els.ocrProgressFill.style.width = `${pct}%`;
}

function showStatusBanner(bannerEl, textEl, message, isWarn = false) {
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

function updateLiveControls() {
  const hasSanitized = liveState.sanitizedPages.length > 0;
  const hasOcr = liveState.ocrPages.length > 0;
  const hasRubric = Boolean(liveState.rubric && Array.isArray(liveState.rubric.problems) && liveState.rubric.problems.length > 0);
  const busy = liveState.isDraftingRubric || liveState.isRegrading || liveState.isClustering || liveState.isGradingAll;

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
  const canCluster = hasOcr && hasRubric && !busy;
  els.rubricClusterBtn.disabled = !canCluster;
  els.rubricClusterBtn.textContent = liveState.isClustering ? 'Grouping…' : 'Group Open-Ended Responses';
  if (els.rcRunClusterBtn) {
    els.rcRunClusterBtn.disabled = !canCluster;
    els.rcRunClusterBtn.textContent = liveState.isClustering ? 'Grouping…' : 'Group Similar Answers →';
  }
  if (els.rcEmptyClusterBtn) {
    els.rcEmptyClusterBtn.disabled = !canCluster;
    els.rcEmptyClusterBtn.textContent = liveState.isClustering ? 'Grouping…' : 'Group Similar Answers →';
  }
  els.rubricGradeAllBtn.disabled = !hasOcr || !hasRubric || busy;
  els.rubricGradeAllBtn.textContent = liveState.isGradingAll ? 'Grading…' : 'Grade All Pages →';

  if (hasRubric) {
    const count = liveState.rubric.problems.length;
    els.rubricStatusPill.textContent = `${count} problem${count === 1 ? '' : 's'}`;
    els.rubricStatusPill.classList.remove('hidden', 'is-error');
    els.rubricStatusPill.classList.add('is-ok');
  } else {
    els.rubricStatusPill.classList.add('hidden');
  }
}

async function runLiveOcr(opts = {}) {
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

    const hasRubricLoaded = Boolean(liveState.rubric && Array.isArray(liveState.rubric.problems) && liveState.rubric.problems.length > 0);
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

function cancelLiveOcr() {
  liveState.ocrPauseRequested = true;
  if (els.ocrCancelBtn) els.ocrCancelBtn.textContent = 'Pausing…';
  tallySet('idle', 'Finishing in-flight pages and saving checkpoint…');
}

function downloadOcrJson() {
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

async function importOcrJsonFile(file) {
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

function extractExpectedAnswerFromCheckpoints(obj) {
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

const rawRubricMetaMap = new WeakMap();

function normalizeRubricProblem(raw, idx, explicitKey) {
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

function buildApiRubricPayload(rubricState = liveState.rubric) {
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
    if (rawKeys.has('numeric_tolerance')) {
      const n = Number(p.numeric_tolerance);
      if (Number.isFinite(n)) base.numeric_tolerance = n;
    }
    if (rawKeys.has('unit_penalty_ratio')) {
      const n = Number(p.unit_penalty_ratio);
      if (Number.isFinite(n)) base.unit_penalty_ratio = n;
    }
    if (rawKeys.has('grading_mode')) {
      base.grading_mode = p.grading_mode === 'manual_review' ? 'manual_review' : 'cas';
    }

    rubrics[key] = base;
  });

  return { rubrics };
}

function buildApiOcrPagesPayload(ocrPages = liveState.ocrPages) {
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

const CLUSTER_MIN_OCR_CONF = 0.85;
const CLUSTER_DEFAULT_MODEL = 'gemini-3.5-flash-lite';

function buildClusterRequestBody(ocrPages = liveState.ocrPages, rubricState = liveState.rubric) {
  return {
    ocr_pages: buildApiOcrPagesPayload(ocrPages),
    rubric: buildApiRubricPayload(rubricState),
    min_ocr_conf: CLUSTER_MIN_OCR_CONF,
    model: CLUSTER_DEFAULT_MODEL,
  };
}

function normalizeRubricData(raw) {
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

function syncRawRubricTextarea() {
  if (!els.rubricRawTextarea) return;
  els.rubricRawTextarea.value = liveState.rubric
    ? JSON.stringify(liveState.rubric, null, 2)
    : '';
}

function renderRubricEditor() {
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

function addBlankRubricProblem() {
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

async function loadRubricFile(file) {
  if (!file) return;
  showInlineError(els.rubricError, '');
  try {
    const raw = JSON.parse(await file.text());
    liveState.rubric = normalizeRubricData(raw);
    liveState.rubricFileName = file.name;
    renderRubricEditor();
    showStatusBanner(
      els.rubricStatusBanner,
      els.rubricStatusText,
      `Loaded ${liveState.rubric.problems.length} problem${liveState.rubric.problems.length === 1 ? '' : 's'} from ${file.name}.`,
      false,
    );
    tallySet('happy', 'Rubric loaded! Ready to regrade or group responses.');
  } catch (err) {
    showInlineError(els.rubricError, `Could not load rubric JSON: ${err.message}`);
    tallySet('oops', 'Couldn’t read that rubric file — check the JSON format.');
  }
}

function downloadRubricJson() {
  if (!liveState.rubric) return;
  const blob = new Blob([JSON.stringify(liveState.rubric, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, liveState.rubricFileName || 'rubric.json');
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function applyRawRubricJson() {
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

async function convertPdfToSingleJpegBlob(file) {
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

function rubricHasManualReview(rubric) {
  const problems = rubric?.problems;
  if (!Array.isArray(problems)) return false;
  return problems.some((p) => {
    const m = String(p?.grading_mode ?? p?.mode ?? '').toLowerCase();
    return m === 'manual_review' || m === 'manual';
  });
}

const RUBRIC_CONCURRENCY = 3;
const RUBRIC_CROP_MAX_WIDTH = 1200;
const RUBRIC_CROP_JPEG_QUALITY = 0.85;
const RUBRIC_CROP_MARGIN = 0.03;
const VISUAL_ELEMENT_KEYWORDS = ['graph', 'diagram', 'figure', 'chart', 'table'];

function shouldAttachRubricImage(problem) {
  const elems = problem?.visual_elements;
  if (!Array.isArray(elems) || elems.length === 0) return false;
  return elems.some((el) => {
    const token = String(el ?? '').trim().toLowerCase();
    return VISUAL_ELEMENT_KEYWORDS.some((kw) => token === kw || token.includes(kw));
  });
}

function computePaddedCropRect(bbox, margin = RUBRIC_CROP_MARGIN) {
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

async function loadImageSourceFromBlob(blob) {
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

async function cropProblemImageForRubric(problem, sanitizedPageEntry) {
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

function parseTargetPointsFromText(text) {
  const m = String(text ?? '').match(/\(\s*(\d+(?:\.\d+)?)\s*(?:pts?|points?)\s*\)/i);
  if (!m) return null;
  const val = Number(m[1]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

function getSubmissionKeyForOcrPage(rawPage) {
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

function extractUniqueProblemsFromOcrPages(ocrPages) {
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

function extractPromptFromOcrPages(ocrPages) {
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

async function extractTextFromPdfClientSide(file, maxPages = MAX_BLANK_PDF_PAGES) {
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

async function ocrSingleImageForRubric(blob, fileName, widthPx = 0, heightPx = 0) {
  const { baseUrl } = getApiConfig();
  const form = new FormData();
  form.append('file', blob, fileName || 'rubric_sample.jpg');
  form.append('page_id', 'RUBRIC-SAMPLE-P1');
  form.append('submission_id', 'RUBRIC-SAMPLE');
  form.append('page_offset', '1');
  form.append('width_px', String(widthPx || 0));
  form.append('height_px', String(heightPx || 0));

  const resp = await fetch(`${baseUrl}/ocr-page`, {
    method: 'POST',
    headers: buildApiHeaders(false),
    body: form,
  });
  const bodyText = await resp.text();
  if (!resp.ok) {
    throw new Error(formatApiError(null, resp.status, bodyText));
  }
  return JSON.parse(bodyText);
}

async function callGenerateRubricJson({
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

  const resp = await fetch(`${baseUrl}/generate-rubric`, {
    method: 'POST',
    headers: buildApiHeaders(true),
    body: JSON.stringify(payload),
  });
  const bodyText = await resp.text();
  if (!resp.ok) {
    throw new Error(formatApiError(null, resp.status, bodyText));
  }
  return JSON.parse(bodyText);
}


async function handlePresanitizedPdfSelected(file) {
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

async function extractTextFromDocxClientSide(file) {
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

async function autoDraftRubricFromPage1(opts = {}) {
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
      switchTab('review');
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

async function runGradeAllPages() {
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
    const regradeResp = await fetch(`${baseUrl}/regrade`, {
      method: 'POST',
      headers: buildApiHeaders(true),
      body: JSON.stringify({
        ocr_pages: buildApiOcrPagesPayload(),
        rubric: buildApiRubricPayload(),
      }),
    });
    const regradeText = await regradeResp.text();
    if (!regradeResp.ok) {
      throw new Error(formatApiError(null, regradeResp.status, regradeText));
    }
    const regradeData = JSON.parse(regradeText);
    const updatedFeedback = regradeData.feedback && typeof regradeData.feedback === 'object' ? regradeData.feedback : regradeData;

    rcState.feedbackData = updatedFeedback;
    rcState.feedbackFileName = 'feedback_graded.json';
    els.rcFbName.textContent = rcState.feedbackFileName;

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

      const clusterResp = await fetch(`${baseUrl}/cluster`, {
        method: 'POST',
        headers: buildApiHeaders(true),
        body: JSON.stringify(buildClusterRequestBody()),
      });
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
      showStatusBanner(
        els.rubricStatusBanner,
        els.rubricStatusText,
        `Graded all ${pageCount} page${pageCount === 1 ? '' : 's'}! Download PDFs in Step 3 right away, or click Group Similar Answers → to review faster.`,
        false,
      );
      tallySet('happy', 'Graded all pages! Want me to group similar answers so you can review faster?');
    }
  } catch (err) {
    showInlineError(els.rubricError, formatApiError(err));
    tallySet('oops', 'Grading hit a snag — see details below.');
  } finally {
    liveState.isGradingAll = false;
    updateLiveControls();
  }
}

async function runDraftRubric() {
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

async function runRegrade() {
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
    const resp = await fetch(`${baseUrl}/regrade`, {
      method: 'POST',
      headers: buildApiHeaders(true),
      body: JSON.stringify({
        ocr_pages: buildApiOcrPagesPayload(),
        rubric: buildApiRubricPayload(),
      }),
    });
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
    applyFeedbackDataToStep3(updatedFeedback, rcState.feedbackFileName, { fromStep2: true });

    updateRcButtons();
    updateRcProgressUI();
    renderRcProblemPills();
    renderRcClusters();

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

function buildSingleProblemClusterBody(problemLabel, rubricEntry, ocrPages = liveState.ocrPages) {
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

async function runCluster() {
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
        const resp = await fetch(`${baseUrl}/cluster`, {
          method: 'POST',
          headers: buildApiHeaders(true),
          body: JSON.stringify(buildSingleProblemClusterBody(label, entry, liveState.ocrPages)),
        });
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


function bindEvents() {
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
  els.fbOptPrompt.addEventListener('change', () => {
    fbState.includePrompt = els.fbOptPrompt.checked;
    updateFbSummaryUI();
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
    els.step1BlankQuizInput.addEventListener('change', () => {
      const f = els.step1BlankQuizInput.files?.[0] ?? null;
      liveState.rubricDraftImageFile = f;
      const label = f ? f.name : 'No blank copy attached (Tally will use Student 1 if omitted)';
      if (els.step1BlankQuizName) els.step1BlankQuizName.textContent = label;
      if (els.rubricDraftImageName) els.rubricDraftImageName.textContent = f ? f.name : 'No file attached';
      if (els.step1BlankQuizClearBtn) els.step1BlankQuizClearBtn.classList.toggle('hidden', !f);
      if (f) tallySet('happy', `Got your blank copy (${f.name}) — I'll use it for a cleaner rubric!`);
    });
  }
  if (els.step1BlankQuizClearBtn) {
    els.step1BlankQuizClearBtn.addEventListener('click', () => {
      liveState.rubricDraftImageFile = null;
      if (els.step1BlankQuizInput) els.step1BlankQuizInput.value = '';
      if (els.step1BlankQuizName) els.step1BlankQuizName.textContent = 'No blank copy attached (Tally will use Student 1 if omitted)';
      if (els.rubricDraftImageName) els.rubricDraftImageName.textContent = 'No file attached';
      els.step1BlankQuizClearBtn.classList.add('hidden');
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


/* ========================================================================== */
/* STEP 4: CLASS SUMMARY (STRICTLY ANONYMIZED API + LOCAL NAME RE-HYDRATION)  */
/* ========================================================================== */

const sumState = {
  batches: [], // [{ id, batch_label, feedback, source_name, page_count, student_count, isCurrentSession? }]
  lastSummary: null,
  isRunning: false,
  nextId: 1,
  currentAutoStagedRemoved: false,
};

function suggestBatchLabel(fileName, fallbackIdx = 1) {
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

function getFeedbackBatchCounts(fb) {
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

function getLocalStudentNameMap() {
  const nameMap = new Map();
  // Read strictly from in-memory Match Names assignments & lookup CSV (never sent over network or exported)
  if (typeof nameMatchState !== 'undefined' && nameMatchState.assignedBySubId && nameMatchState.assignedBySubId.size > 0) {
    for (const [sid, name] of nameMatchState.assignedBySubId.entries()) {
      const cleanSid = String(sid ?? '').trim();
      const cleanName = String(name ?? '').trim();
      if (cleanSid && cleanName) nameMap.set(cleanSid, cleanName);
    }
  }
  if (fbState.lookupByPageId && fbState.lookupByPageId.size > 0) {
    for (const row of fbState.lookupByPageId.values()) {
      const sid = String(row?.submission_id ?? '').trim();
      const name = String(row?.student_name ?? row?.name ?? '').trim();
      if (sid && name && !nameMap.has(sid)) nameMap.set(sid, name);
    }
  }
  if (Array.isArray(state.lastCsvRows)) {
    for (const row of state.lastCsvRows) {
      const sid = String(row?.submission_id ?? '').trim();
      const name = String(row?.student_name ?? row?.name ?? '').trim();
      if (sid && name && !nameMap.has(sid)) nameMap.set(sid, name);
    }
  }
  return nameMap;
}

function displayStudentLabel(subId, nameMap) {
  const sid = String(subId ?? '').trim();
  if (els.sumShowNames?.checked && nameMap && nameMap.has(sid)) {
    return { text: nameMap.get(sid), subId: sid, hasLocalName: true };
  }
  return { text: sid || 'Unknown', subId: sid, hasLocalName: false };
}

function updateSummaryControls() {
  if (!els.sumGenerateBtn) return;
  const hasCurrentFeedback = Boolean(rcState.lastMergedFeedback || rcState.feedbackData || fbState.feedbackData);
  if (els.sumAddCurrentBtn) {
    els.sumAddCurrentBtn.disabled = !hasCurrentFeedback || sumState.isRunning;
  }
  if (els.sumCurrentHint) {
    els.sumCurrentHint.textContent = hasCurrentFeedback
      ? 'Adds your latest Step 2/3 graded results in one click.'
      : 'No graded results in memory yet — upload feedback.json files above.';
  }
  const hasNames = getLocalStudentNameMap().size > 0;
  if (els.sumShowNames) {
    els.sumShowNames.disabled = !hasNames;
  }
  els.sumGenerateBtn.disabled = sumState.batches.length === 0 || sumState.isRunning;
  els.sumGenerateBtn.textContent = sumState.isRunning ? 'Generating…' : 'Generate Summary';
  if (els.sumExportBtn) {
    els.sumExportBtn.disabled = !sumState.lastSummary;
  }
}

function renderSummaryBatchList() {
  if (!els.sumBatchList) return;
  els.sumBatchList.innerHTML = '';
  for (const batch of sumState.batches) {
    const row = document.createElement('div');
    row.className = 'sum-batch-row';

    const labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.value = batch.batch_label;
    labelInput.maxLength = 60;
    labelInput.placeholder = 'Batch / Class label';
    labelInput.setAttribute('aria-label', `Batch label for ${batch.source_name}`);
    labelInput.addEventListener('input', () => {
      batch.batch_label = labelInput.value;
    });

    const meta = document.createElement('div');
    meta.className = 'sum-batch-meta';
    meta.textContent = `${batch.source_name} · ${batch.student_count} student${batch.student_count === 1 ? '' : 's'} · ${batch.page_count} page${batch.page_count === 1 ? '' : 's'}`;

    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.className = 'btn btn-ghost btn-xs';
    rmBtn.textContent = 'Remove';
    rmBtn.addEventListener('click', () => {
      if (batch.isCurrentSession) {
        sumState.currentAutoStagedRemoved = true;
      }
      sumState.batches = sumState.batches.filter((b) => b.id !== batch.id);
      renderSummaryBatchList();
      updateSummaryControls();
    });

    row.append(labelInput, meta, rmBtn);
    els.sumBatchList.appendChild(row);
  }
}

function stageSummaryBatch(feedbackObj, sourceName, explicitLabel = '', extra = {}) {
  if (!feedbackObj || typeof feedbackObj !== 'object' || !Array.isArray(feedbackObj.pages)) {
    throw new Error(`${sourceName}: JSON must contain a "pages" array.`);
  }
  const counts = getFeedbackBatchCounts(feedbackObj);
  const idx = sumState.batches.length + 1;
  sumState.batches.push({
    id: sumState.nextId++,
    batch_label: explicitLabel || suggestBatchLabel(sourceName, idx),
    feedback: JSON.parse(JSON.stringify(feedbackObj)),
    source_name: sourceName,
    page_count: counts.pageCount,
    student_count: counts.studentCount,
    isCurrentSession: Boolean(extra.isCurrentSession),
  });
}

async function handleSumFilesSelected(fileList) {
  if (!fileList || fileList.length === 0) return;
  showInlineError(els.sumError, '');
  const errs = [];
  for (const file of Array.from(fileList)) {
    try {
      const parsed = JSON.parse(await file.text());
      stageSummaryBatch(parsed, file.name);
    } catch (err) {
      errs.push(`${file.name}: ${err.message}`);
    }
  }
  if (errs.length > 0) {
    showInlineError(els.sumError, errs.join(' · '));
  }
  renderSummaryBatchList();
  updateSummaryControls();
}

function syncCurrentSessionToSummary(opts = {}) {
  const current = rcState.lastMergedFeedback || rcState.feedbackData || fbState.feedbackData;
  if (!current || typeof current !== 'object' || !Array.isArray(current.pages)) {
    return false;
  }
  const sourceName = rcState.feedbackFileName || fbState.feedbackFileName || 'current_session_feedback.json';
  const existing = sumState.batches.find((b) => b.isCurrentSession);
  if (existing) {
    const counts = getFeedbackBatchCounts(current);
    existing.feedback = JSON.parse(JSON.stringify(current));
    existing.source_name = sourceName;
    existing.page_count = counts.pageCount;
    existing.student_count = counts.studentCount;
    return true;
  }
  if (sumState.currentAutoStagedRemoved && !opts.force) {
    return false;
  }
  const defaultLabel = sumState.batches.length === 0 ? 'Current Class' : `Period ${sumState.batches.length + 1}`;
  stageSummaryBatch(current, sourceName, defaultLabel, { isCurrentSession: true });
  return true;
}

function addCurrentSessionToSummary() {
  showInlineError(els.sumError, '');
  const current = rcState.lastMergedFeedback || rcState.feedbackData || fbState.feedbackData;
  if (!current) {
    showInlineError(els.sumError, 'No graded results are loaded in Step 2 or Step 3 yet.');
    return;
  }
  sumState.currentAutoStagedRemoved = false;
  try {
    syncCurrentSessionToSummary({ force: true });
    renderSummaryBatchList();
    updateSummaryControls();
  } catch (err) {
    showInlineError(els.sumError, err.message);
  }
}

function propToColor(prop) {
  // Colorblind-safe diverging-to-sequential ramp (terracotta -> warm amber -> teal -> deep green)
  const p = Math.max(0, Math.min(1, Number(prop) || 0));
  if (p >= 0.999) return { bg: '#0f766e', fg: '#ffffff' };
  if (p >= 0.75) return { bg: '#2a9d8f', fg: '#ffffff' };
  if (p >= 0.5) return { bg: '#e9c46a', fg: '#1e293b' };
  if (p >= 0.25) return { bg: '#f4a261', fg: '#1e293b' };
  return { bg: '#d66853', fg: '#ffffff' };
}

function fmtPct(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return `${Math.round(n * (n <= 1.001 && n >= 0 ? 100 : 1))}%`;
}

function fmtStat(val, digits = 2) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return Number(n.toFixed(digits)).toString();
}

function formatTracksOverall(rIt) {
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

function renderSummaryKpis(summary) {
  if (!els.sumKpiStrip) return;
  els.sumKpiStrip.innerHTML = '';
  const overall = summary?.overall_summary || summary?.overall || summary?.stats || {};
  const ts = overall.total_score_stats || {};
  const batchArr = Array.isArray(summary?.batch_summaries)
    ? summary.batch_summaries
    : (Array.isArray(summary?.batches) ? summary.batches : sumState.batches);

  const students = overall.n_students ?? overall.student_count ?? overall.n ?? 0;
  const maxPoss = Number(ts.max_possible ?? overall.max_score ?? 0) || null;
  const meanRaw = ts.mean ?? overall.mean_score ?? overall.mean;
  const medRaw = ts.median ?? overall.median_score ?? overall.median;
  const q1Raw = ts.q1 ?? overall.q1;
  const q3Raw = ts.q3 ?? overall.q3;
  const iqrRaw = ts.iqr ?? overall.iqr;
  const sdRaw = ts.sd ?? overall.sd_score ?? overall.sd ?? overall.std_dev;
  const flagged = overall.n_review_flagged ?? overall.flagged_count ?? overall.needs_review_count ?? 0;

  const meanPctSub = maxPoss && Number.isFinite(Number(meanRaw))
    ? `of ${fmtStat(maxPoss, 1)} pts (${Math.round((Number(meanRaw) / maxPoss) * 100)}%)`
    : (maxPoss ? `of ${fmtStat(maxPoss, 1)} pts` : '');

  const meanVal = overall.mean_pct !== undefined
    ? `${fmtStat(overall.mean_pct * (overall.mean_pct <= 1.001 ? 100 : 1), 1)}%`
    : fmtStat(meanRaw, 2);
  const medVal = overall.median_pct !== undefined
    ? `${fmtStat(overall.median_pct * (overall.median_pct <= 1.001 ? 100 : 1), 1)}%`
    : fmtStat(medRaw, 2);
  const iqrVal = overall.iqr_pct !== undefined
    ? `${fmtStat(overall.iqr_pct * (overall.iqr_pct <= 1.001 ? 100 : 1), 1)} pts`
    : fmtStat(iqrRaw, 2);
  const sdVal = overall.sd_pct !== undefined
    ? `${fmtStat(overall.sd_pct * (overall.sd_pct <= 1.001 ? 100 : 1), 1)}%`
    : fmtStat(sdRaw, 2);

  const tiles = [
    { label: 'Students', value: String(students), sub: `${batchArr.length} batch${batchArr.length === 1 ? '' : 'es'}` },
    { label: 'Mean', value: meanVal, sub: meanPctSub },
    { label: 'Median', value: medVal, sub: q1Raw !== undefined && q3Raw !== undefined ? `Q1 ${fmtStat(q1Raw, 2)} · Q3 ${fmtStat(q3Raw, 2)}` : '' },
    { label: 'IQR', value: iqrVal, sub: 'middle 50% spread' },
    { label: 'SD', value: sdVal, sub: 'std. deviation' },
    { label: 'Flagged', value: String(flagged), sub: flagged > 0 ? 'review needed' : 'all clear' },
  ];
  for (const t of tiles) {
    const div = document.createElement('div');
    div.className = 'sum-kpi-tile';
    div.innerHTML = `<div class="sum-kpi-label"></div><div class="sum-kpi-value"></div><div class="sum-kpi-sub"></div>`;
    div.children[0].textContent = t.label;
    div.children[1].textContent = t.value;
    div.children[2].textContent = t.sub;
    els.sumKpiStrip.appendChild(div);
  }
}

function renderSummaryBatchCompare(summary) {
  if (!els.sumBatchCompareCard || !els.sumBatchComparePlot) return;
  const batches = Array.isArray(summary?.batch_summaries)
    ? summary.batch_summaries
    : (Array.isArray(summary?.batches) ? summary.batches : []);
  if (batches.length < 2) {
    els.sumBatchCompareCard.classList.add('hidden');
    return;
  }
  els.sumBatchCompareCard.classList.remove('hidden');

  const fallbackMax = Number(summary?.overall_summary?.total_score_stats?.max_possible ?? summary?.overall?.max_score ?? 0) || null;
  const toPct = (v, maxS) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    if (maxS && maxS > 0) return Math.max(0, Math.min(100, (n / maxS) * 100));
    return Math.max(0, Math.min(100, n <= 1.001 ? n * 100 : n));
  };

  const W = 720;
  const leftPad = 148;
  const rightPad = 76;
  const plotW = W - leftPad - rightPad;
  const rowH = 38;
  const topPad = 24;
  const H = topPad + batches.length * rowH + 30;
  const xOf = (pct) => leftPad + (Math.max(0, Math.min(100, pct)) / 100) * plotW;

  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'sum-batch-svg');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Batch comparison range and IQR dot plot');

  for (const tick of [0, 25, 50, 75, 100]) {
    const tx = xOf(tick);
    const line = document.createElementNS(NS, 'line');
    line.setAttribute('x1', tx); line.setAttribute('x2', tx);
    line.setAttribute('y1', topPad - 8); line.setAttribute('y2', H - 24);
    line.setAttribute('stroke', '#e2e8f0'); line.setAttribute('stroke-width', '1');
    svg.appendChild(line);

    const txt = document.createElementNS(NS, 'text');
    txt.setAttribute('x', tx); txt.setAttribute('y', H - 8);
    txt.setAttribute('text-anchor', 'middle');
    txt.setAttribute('font-size', '11'); txt.setAttribute('fill', '#64748b');
    txt.textContent = `${tick}%`;
    svg.appendChild(txt);
  }

  batches.forEach((b, idx) => {
    const cy = topPad + idx * rowH + rowH * 0.5;
    const ts = b.total_score_stats || {};
    const maxS = Number(ts.max_possible ?? b.max_score ?? fallbackMax ?? 0) || null;
    const minP = b.min_pct !== undefined ? toPct(b.min_pct, null) : toPct(ts.min ?? b.min_score ?? b.min, maxS);
    const q1P = b.q1_pct !== undefined ? toPct(b.q1_pct, null) : toPct(ts.q1 ?? b.q1 ?? minP, maxS);
    const medP = b.median_pct !== undefined ? toPct(b.median_pct, null) : toPct(ts.median ?? b.median_score ?? b.median, maxS);
    const q3P = b.q3_pct !== undefined ? toPct(b.q3_pct, null) : toPct(ts.q3 ?? b.q3 ?? medP, maxS);
    const maxP = b.max_pct !== undefined ? toPct(b.max_pct, null) : toPct(ts.max ?? b.max_score_observed ?? b.max ?? q3P, maxS);
    const meanP = b.mean_pct !== undefined ? toPct(b.mean_pct, null) : toPct(ts.mean ?? b.mean_score ?? b.mean, maxS);
    const nVal = b.n_students ?? b.student_count ?? b.n ?? '?';

    const label = document.createElementNS(NS, 'text');
    label.setAttribute('x', leftPad - 10); label.setAttribute('y', cy + 4);
    label.setAttribute('text-anchor', 'end'); label.setAttribute('font-size', '12');
    label.setAttribute('font-weight', '700'); label.setAttribute('fill', '#0f172a');
    label.textContent = String(b.batch_label ?? `Batch ${idx + 1}`).slice(0, 20);
    svg.appendChild(label);

    const whisker = document.createElementNS(NS, 'line');
    whisker.setAttribute('x1', xOf(minP)); whisker.setAttribute('x2', xOf(maxP));
    whisker.setAttribute('y1', cy); whisker.setAttribute('y2', cy);
    whisker.setAttribute('stroke', '#64748b'); whisker.setAttribute('stroke-width', '2');
    svg.appendChild(whisker);

    const box = document.createElementNS(NS, 'rect');
    const bx = Math.min(xOf(q1P), xOf(q3P));
    const bw = Math.max(4, Math.abs(xOf(q3P) - xOf(q1P)));
    box.setAttribute('x', bx); box.setAttribute('y', cy - 9);
    box.setAttribute('width', bw); box.setAttribute('height', 18);
    box.setAttribute('rx', '4'); box.setAttribute('fill', '#2a9d8f'); box.setAttribute('fill-opacity', '0.35');
    box.setAttribute('stroke', '#0f766e'); box.setAttribute('stroke-width', '1.5');
    svg.appendChild(box);

    const medTick = document.createElementNS(NS, 'line');
    medTick.setAttribute('x1', xOf(medP)); medTick.setAttribute('x2', xOf(medP));
    medTick.setAttribute('y1', cy - 11); medTick.setAttribute('y2', cy + 11);
    medTick.setAttribute('stroke', '#0f172a'); medTick.setAttribute('stroke-width', '2.5');
    svg.appendChild(medTick);

    const meanDot = document.createElementNS(NS, 'circle');
    meanDot.setAttribute('cx', xOf(meanP)); meanDot.setAttribute('cy', cy);
    meanDot.setAttribute('r', '5'); meanDot.setAttribute('fill', '#d66853');
    meanDot.setAttribute('stroke', '#ffffff'); meanDot.setAttribute('stroke-width', '1.5');
    svg.appendChild(meanDot);

    const nTxt = document.createElementNS(NS, 'text');
    nTxt.setAttribute('x', W - rightPad + 10); nTxt.setAttribute('y', cy + 4);
    nTxt.setAttribute('font-size', '11'); nTxt.setAttribute('fill', '#475569');
    nTxt.textContent = `n=${nVal}`;
    svg.appendChild(nTxt);
  });

  els.sumBatchComparePlot.innerHTML = '';
  els.sumBatchComparePlot.appendChild(svg);
}

function renderSummaryDistributions(summary) {
  if (!els.sumDistributionsWrap) return;
  els.sumDistributionsWrap.innerHTML = '';
  if (els.sumDistLegend) {
    els.sumDistLegend.innerHTML = '';
    const stops = [
      ['0%', '#d66853'],
      ['25%', '#f4a261'],
      ['50%', '#e9c46a'],
      ['75%', '#2a9d8f'],
      ['100%', '#0f766e'],
    ];
    for (const [lbl, col] of stops) {
      const span = document.createElement('span');
      span.className = 'sum-legend-item';
      const sw = document.createElement('span');
      sw.className = 'sum-legend-swatch';
      sw.style.background = col;
      span.append(sw, document.createTextNode(lbl));
      els.sumDistLegend.appendChild(span);
    }
  }

  const items = Array.isArray(summary?.problem_summaries)
    ? summary.problem_summaries
    : (Array.isArray(summary?.items) ? summary.items : (Array.isArray(summary?.problems) ? summary.problems : []));
  if (items.length === 0) {
    els.sumDistributionsWrap.textContent = 'No per-problem distribution data returned.';
    return;
  }

  for (const item of items) {
    const label = String(item.problem_label ?? item.label ?? item.problem ?? 'Problem');
    const maxPts = Number(item.max_points ?? item.points_max ?? 1) || 1;
    let dist = [];
    if (Array.isArray(item.score_counts)) {
      dist = item.score_counts.map((d) => ({
        score: Number(d.points ?? d.score ?? 0),
        count: Number(d.count ?? 0),
        proportion: d.proportion !== undefined ? Number(d.proportion) : null,
      }));
    } else if (Array.isArray(item.distribution)) {
      dist = item.distribution.map((d) => ({
        score: Number(d.points ?? d.score ?? 0),
        count: Number(d.count ?? 0),
        proportion: d.proportion !== undefined ? Number(d.proportion) : null,
      }));
    } else if (item.score_counts && typeof item.score_counts === 'object') {
      dist = Object.entries(item.score_counts).map(([score, count]) => ({
        score: Number(score),
        count: Number(count),
        proportion: null,
      }));
    }
    dist.sort((a, b) => a.score - b.score);
    const totalCount = dist.reduce((acc, d) => acc + (d.count || 0), 0) || 1;

    const row = document.createElement('div');
    row.className = 'sum-dist-row';

    const pCell = document.createElement('div');
    pCell.className = 'sum-dist-prob';
    pCell.textContent = `Problem ${label}`;
    const maxSub = document.createElement('small');
    const obsTxt = item.n_observed !== undefined ? ` · n=${item.n_observed}` : '';
    maxSub.textContent = `${fmtStat(maxPts, 2)} pts max${obsTxt}`;
    pCell.appendChild(maxSub);

    const bar = document.createElement('div');
    bar.className = 'sum-stacked-bar';
    for (const d of dist) {
      const cnt = d.count || 0;
      if (cnt <= 0) continue;
      const pct = d.proportion !== null && Number.isFinite(d.proportion) ? d.proportion * 100 : (cnt / totalCount) * 100;
      const prop = maxPts > 0 ? d.score / maxPts : 0;
      const { bg, fg } = propToColor(prop);
      const seg = document.createElement('div');
      seg.className = 'sum-bar-seg';
      seg.style.width = `${pct}%`;
      seg.style.background = bg;
      seg.style.color = fg;
      seg.title = `${fmtStat(d.score, 2)}/${fmtStat(maxPts, 2)}: ${cnt} student${cnt === 1 ? '' : 's'} (${Math.round(pct)}%)`;
      if (pct >= 11) seg.textContent = `${cnt}`;
      bar.appendChild(seg);
    }

    const stats = document.createElement('div');
    stats.className = 'sum-dist-stats';
    const meanVal = item.mean ?? item.mean_score;
    const medVal = item.median ?? item.median_score;
    const pctVal = item.pct_mean ?? item.mean_pct;
    const ritVal = item.corrected_item_total_correlation ?? item.r_it ?? item.corrected_item_total_r;
    const meanPct = pctVal !== undefined && pctVal !== null ? fmtPct(pctVal) : fmtPct((Number(meanVal) || 0) / maxPts);
    const statCells = [
      { label: 'Mean', value: fmtStat(meanVal, 2) },
      { label: 'Med', value: fmtStat(medVal, 2) },
      { label: '%', value: meanPct },
      {
        label: 'Tracks overall',
        value: formatTracksOverall(ritVal),
        tooltip: 'How closely this problem tracks scores on the rest of the quiz. Low or negative values often flag an ambiguous prompt or rubric issue.',
        labelClass: 'sum-tracks-label',
      },
    ];
    for (const cell of statCells) {
      const sp = document.createElement('span');
      const sm = document.createElement('small');
      sm.textContent = cell.label;
      if (cell.labelClass) sm.className = cell.labelClass;
      if (cell.tooltip) {
        sm.title = cell.tooltip;
        sp.title = cell.tooltip;
      }
      sp.append(sm, document.createTextNode(cell.value));
      stats.appendChild(sp);
    }

    row.append(pCell, bar, stats);
    els.sumDistributionsWrap.appendChild(row);
  }
}

function renderSummaryReteach(summary) {
  if (!els.sumReteachWrap) return;
  els.sumReteachWrap.innerHTML = '';
  const aiStatus = String(summary?.ai_status ?? '').toLowerCase();
  const recs = Array.isArray(summary?.instructional_recommendations) ? summary.instructional_recommendations : [];

  if (recs.length === 0) {
    const note = document.createElement('p');
    note.className = 'muted';
    if (aiStatus === 'skipped') note.textContent = 'AI reteach suggestions were skipped for this run.';
    else if (aiStatus === 'unavailable') note.textContent = 'AI reteach suggestions are currently unavailable — quantitative summaries are ready below.';
    else note.textContent = 'No reteach recommendations returned.';
    els.sumReteachWrap.appendChild(note);
    return;
  }

  for (const rec of recs) {
    const card = document.createElement('div');
    card.className = 'sum-reteach-card';

    const head = document.createElement('div');
    head.className = 'sum-reteach-head';
    const title = document.createElement('h4');
    title.className = 'sum-reteach-title';
    title.textContent = String(rec.topic ?? rec.title ?? 'Reteach Focus');
    const prio = String(rec.priority ?? 'medium').toLowerCase();
    const pill = document.createElement('span');
    pill.className = `sum-priority-pill sum-priority-${prio === 'high' ? 'high' : prio === 'low' ? 'low' : 'medium'}`;
    pill.textContent = prio;
    head.append(title, pill);
    card.appendChild(head);

    const probs = Array.isArray(rec.problem_labels ?? rec.problems) ? (rec.problem_labels ?? rec.problems) : [];
    if (probs.length > 0) {
      const chips = document.createElement('div');
      chips.className = 'sum-chip-row';
      for (const p of probs) {
        const ch = document.createElement('span');
        ch.className = 'sum-chip';
        ch.textContent = `P${String(p).replace(/^problem\s+/i, '')}`;
        chips.appendChild(ch);
      }
      card.appendChild(chips);
    }

    if (rec.evidence_summary ?? rec.evidence) {
      const ev = document.createElement('p');
      ev.className = 'sum-reteach-text';
      ev.textContent = String(rec.evidence_summary ?? rec.evidence);
      card.appendChild(ev);
    }

    if (rec.recommended_action ?? rec.action) {
      const act = document.createElement('div');
      act.className = 'sum-reteach-action';
      act.textContent = String(rec.recommended_action ?? rec.action);
      card.appendChild(act);
    }

    els.sumReteachWrap.appendChild(card);
  }
}

function renderSummaryGroups(summary, nameMap) {
  if (!els.sumGroupsWrap) return;
  els.sumGroupsWrap.innerHTML = '';
  const grouping = summary?.grouping || {};
  const groups = Array.isArray(grouping.clusters)
    ? grouping.clusters
    : (Array.isArray(summary?.student_groups) ? summary.student_groups : (Array.isArray(summary?.groups) ? summary.groups : []));
  if (els.sumGroupsMeta) {
    if (groups.length > 0) {
      const minG = grouping.min_group_size ?? els.sumMinGroupSize?.value ?? 3;
      const sil = grouping.mean_silhouette !== undefined && grouping.mean_silhouette !== null
        ? ` · silhouette ${fmtStat(grouping.mean_silhouette, 2)}`
        : '';
      els.sumGroupsMeta.textContent = `${groups.length} group${groups.length === 1 ? '' : 's'} (min size ${minG}${sil})`;
    } else {
      els.sumGroupsMeta.textContent = '';
    }
  }
  if (groups.length === 0) {
    const note = document.createElement('p');
    note.className = 'muted';
    note.textContent = grouping.too_few_students
      ? 'Too few students to form groups at the selected minimum group size.'
      : 'No groups formed at the selected minimum group size.';
    els.sumGroupsWrap.appendChild(note);
    return;
  }

  for (const g of groups) {
    const card = document.createElement('div');
    card.className = 'sum-group-card';

    const head = document.createElement('div');
    head.className = 'sum-group-head';
    const title = document.createElement('h4');
    title.className = 'sum-group-title';
    const prefix = g.cluster_id ? `${g.cluster_id}: ` : '';
    title.textContent = `${prefix}${String(g.label ?? g.profile_label ?? 'Group')}`;
    const members = Array.isArray(g.submission_ids ?? g.members) ? (g.submission_ids ?? g.members) : [];
    const nPill = document.createElement('span');
    nPill.className = 'pill';
    nPill.textContent = `n=${g.size ?? members.length}`;
    head.append(title, nPill);
    card.appendChild(head);

    if (g.summary) {
      const sP = document.createElement('p');
      sP.className = 'sum-reteach-text';
      sP.textContent = String(g.summary);
      card.appendChild(sP);
    }

    const chipRow = document.createElement('div');
    chipRow.className = 'sum-chip-row';
    const addChips = (arr, cls, chipPrefix) => {
      if (!Array.isArray(arr)) return;
      for (const it of arr) {
        const ch = document.createElement('span');
        ch.className = `sum-chip ${cls}`;
        ch.textContent = `${chipPrefix}: P${String(it).replace(/^problem\s+/i, '')}`;
        chipRow.appendChild(ch);
      }
    };
    addChips(g.strong_items, 'sum-chip--strong', 'Strong');
    addChips(g.developing_items, 'sum-chip--dev', 'Developing');
    addChips(g.priority_items, 'sum-chip--priority', 'Priority');
    if (chipRow.children.length > 0) card.appendChild(chipRow);

    const mDiv = document.createElement('div');
    mDiv.className = 'sum-group-members';
    const spans = members.map((sid) => {
      const disp = displayStudentLabel(sid, nameMap);
      const sp = document.createElement('span');
      sp.textContent = disp.text;
      if (disp.hasLocalName) sp.title = disp.subId;
      return sp;
    });
    spans.forEach((sp, i) => {
      mDiv.appendChild(sp);
      if (i < spans.length - 1) mDiv.appendChild(document.createTextNode(', '));
    });
    card.appendChild(mDiv);

    els.sumGroupsWrap.appendChild(card);
  }
}

function renderSummaryHeatmap(summary, nameMap) {
  if (!els.sumHeatmapWrap) return;
  els.sumHeatmapWrap.innerHTML = '';

  const hm = summary?.grouping?.heatmap;
  const probSummaries = Array.isArray(summary?.problem_summaries) ? summary.problem_summaries : [];
  const maxByProb = new Map();
  for (const ps of probSummaries) {
    const k = String(ps.problem_label ?? '').trim();
    if (k) maxByProb.set(k, Number(ps.max_points ?? 1) || 1);
  }

  // Primary schema: grouping.heatmap { student_ids, problem_labels, values, cluster_assignments }
  if (hm && Array.isArray(hm.student_ids) && Array.isArray(hm.problem_labels) && Array.isArray(hm.values)) {
    const studentIds = hm.student_ids;
    const probLabels = hm.problem_labels;
    const values = hm.values;
    const assigns = Array.isArray(hm.cluster_assignments) ? hm.cluster_assignments : [];

    if (studentIds.length === 0 || probLabels.length === 0) {
      els.sumHeatmapWrap.textContent = 'No student-by-item matrix data returned.';
      return;
    }

    const rows = studentIds.map((sid, idx) => {
      const rowVals = Array.isArray(values[idx]) ? values[idx] : [];
      const observed = rowVals.filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v))).map(Number);
      const meanProp = observed.length > 0 ? observed.reduce((a, b) => a + b, 0) / observed.length : null;
      return { sid, group: String(assigns[idx] ?? ''), rowVals, meanProp };
    });

    rows.sort((a, b) => {
      if (a.group !== b.group) return a.group.localeCompare(b.group);
      return (b.meanProp ?? -1) - (a.meanProp ?? -1);
    });

    const table = document.createElement('table');
    table.className = 'sum-heatmap-table';
    const thead = document.createElement('thead');
    const hrow = document.createElement('tr');
    const thName = document.createElement('th');
    thName.className = 'sum-hm-name-col';
    thName.textContent = 'Student';
    hrow.appendChild(thName);
    for (const p of probLabels) {
      const th = document.createElement('th');
      th.textContent = `P${String(p).replace(/^problem\s+/i, '')}`;
      hrow.appendChild(th);
    }
    const thAvg = document.createElement('th');
    thAvg.textContent = 'Mean %';
    hrow.appendChild(thAvg);
    thead.appendChild(hrow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    let prevGroup = null;
    for (const r of rows) {
      const tr = document.createElement('tr');
      if (prevGroup !== null && r.group !== prevGroup) tr.classList.add('sum-hm-group-sep');
      prevGroup = r.group;

      const disp = displayStudentLabel(r.sid, nameMap);
      const tdName = document.createElement('td');
      tdName.className = 'sum-hm-name';
      tdName.textContent = r.group ? `${disp.text} (${r.group})` : disp.text;
      if (disp.hasLocalName) tdName.title = disp.subId;
      tr.appendChild(tdName);

      probLabels.forEach((p, j) => {
        const raw = r.rowVals[j];
        const td = document.createElement('td');
        td.className = 'sum-hm-cell';
        if (raw === null || raw === undefined || !Number.isFinite(Number(raw))) {
          td.style.background = '#f1f5f9';
          td.style.color = '#94a3b8';
          td.textContent = '—';
          td.title = `${disp.text} · P${p}: Missing / not observed`;
        } else {
          const prop = Math.max(0, Math.min(1, Number(raw)));
          const { bg, fg } = propToColor(prop);
          const pct = Math.round(prop * 100);
          td.style.background = bg;
          td.style.color = fg;
          td.textContent = `${pct}%`;
          const maxP = maxByProb.get(String(p).trim());
          const ptsHint = maxP ? ` (${fmtStat(prop * maxP, 2)}/${fmtStat(maxP, 2)} pts)` : '';
          td.title = `${disp.text} · P${p}: ${pct}%${ptsHint}`;
        }
        tr.appendChild(td);
      });

      const tdAvg = document.createElement('td');
      tdAvg.className = 'sum-hm-total';
      tdAvg.textContent = r.meanProp !== null ? `${Math.round(r.meanProp * 100)}%` : '—';
      tr.appendChild(tdAvg);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    els.sumHeatmapWrap.appendChild(table);
    return;
  }

  // Fallback for legacy summary.students schema
  const items = Array.isArray(summary?.items || summary?.problems) ? (summary.items || summary.problems) : [];
  const students = Array.isArray(summary?.students) ? summary.students.slice() : [];
  if (students.length === 0 || items.length === 0) {
    els.sumHeatmapWrap.textContent = 'No student-by-item matrix data returned.';
    return;
  }
  students.sort((a, b) => {
    const ga = String(a.group_id ?? a.cluster_id ?? '');
    const gb = String(b.group_id ?? b.cluster_id ?? '');
    if (ga !== gb) return ga.localeCompare(gb);
    return (Number(b.total_score ?? b.total_pct ?? 0) - Number(a.total_score ?? a.total_pct ?? 0));
  });
  const table = document.createElement('table');
  table.className = 'sum-heatmap-table';
  const thead = document.createElement('thead');
  const hrow = document.createElement('tr');
  const thName = document.createElement('th');
  thName.className = 'sum-hm-name-col';
  thName.textContent = 'Student';
  hrow.appendChild(thName);
  for (const it of items) {
    const th = document.createElement('th');
    th.textContent = `P${String(it.problem_label ?? it.label ?? it.problem ?? '').replace(/^problem\s+/i, '')}`;
    hrow.appendChild(th);
  }
  const thTot = document.createElement('th');
  thTot.textContent = 'Total';
  hrow.appendChild(thTot);
  thead.appendChild(hrow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  let prevGroup = null;
  for (const st of students) {
    const tr = document.createElement('tr');
    const curGroup = String(st.group_id ?? st.cluster_id ?? '');
    if (prevGroup !== null && curGroup !== prevGroup) tr.classList.add('sum-hm-group-sep');
    prevGroup = curGroup;

    const disp = displayStudentLabel(st.submission_id, nameMap);
    const tdName = document.createElement('td');
    tdName.className = 'sum-hm-name';
    tdName.textContent = disp.text;
    if (disp.hasLocalName) tdName.title = disp.subId;
    tr.appendChild(tdName);

    const scoreMap = st.item_scores || st.scores || {};
    for (const it of items) {
      const pKey = String(it.problem_label ?? it.label ?? it.problem ?? '');
      const maxPts = Number(it.max_points ?? it.points_max ?? 1) || 1;
      const rawVal = scoreMap[pKey] ?? scoreMap[pKey.replace(/^problem\s+/i, '')];
      const td = document.createElement('td');
      td.className = 'sum-hm-cell';
      if (rawVal === undefined || rawVal === null || rawVal === '') {
        td.style.background = '#f1f5f9';
        td.style.color = '#94a3b8';
        td.textContent = '—';
      } else {
        const val = typeof rawVal === 'object' ? Number(rawVal.earned ?? rawVal.points_earned ?? rawVal.score) : Number(rawVal);
        const prop = maxPts > 0 ? val / maxPts : 0;
        const { bg, fg } = propToColor(prop);
        td.style.background = bg;
        td.style.color = fg;
        td.textContent = fmtStat(val, 2);
        td.title = `${disp.text} · P${pKey}: ${fmtStat(val, 2)} / ${fmtStat(maxPts, 2)}`;
      }
      tr.appendChild(td);
    }

    const tdTot = document.createElement('td');
    tdTot.className = 'sum-hm-total';
    const ts = st.total_score;
    const ms = st.max_score;
    tdTot.textContent = ts !== undefined && ts !== null ? (ms ? `${fmtStat(ts, 2)}/${fmtStat(ms, 2)}` : fmtStat(ts, 2)) : '—';
    tr.appendChild(tdTot);
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  els.sumHeatmapWrap.appendChild(table);
}

function renderClassSummary(summary) {
  if (!els.sumResults) return;
  const nameMap = getLocalStudentNameMap();
  renderSummaryKpis(summary);
  renderSummaryBatchCompare(summary);
  renderSummaryDistributions(summary);
  renderSummaryReteach(summary);
  renderSummaryGroups(summary, nameMap);
  renderSummaryHeatmap(summary, nameMap);
  els.sumResults.classList.remove('hidden');
  updateSummaryControls();
}

async function generateClassSummary() {
  if (sumState.isRunning || sumState.batches.length === 0) return;
  showInlineError(els.sumError, '');
  const { baseUrl } = getApiConfig();
  if (!baseUrl) {
    showInlineError(els.sumError, 'Enter your API Base URL in Advanced → API Settings first.');
    return;
  }

  sumState.isRunning = true;
  if (els.sumStatus) {
    els.sumStatus.textContent = `Summarizing ${sumState.batches.length} batch${sumState.batches.length === 1 ? '' : 'es'}…`;
    els.sumStatus.classList.remove('hidden');
  }
  updateSummaryControls();

  const payload = {
    batches: sumState.batches.map((b, i) => ({
      batch_label: String(b.batch_label ?? '').trim() || `Batch ${i + 1}`,
      feedback: b.feedback,
    })),
    min_group_size: Math.max(2, Number(els.sumMinGroupSize?.value) || 3),
    include_ai_recommendations: Boolean(els.sumIncludeAi?.checked),
  };

  try {
    const resp = await fetch(`${baseUrl}/summarize`, {
      method: 'POST',
      headers: buildApiHeaders(true),
      body: JSON.stringify(payload),
    });
    if (!resp.ok) {
      const bodyText = await resp.text().catch(() => '');
      throw new Error(formatApiError(new Error(`HTTP ${resp.status}`), resp.status, bodyText));
    }
    const data = await resp.json();
    sumState.lastSummary = data;
    renderClassSummary(data);
    if (els.sumStatus) {
      els.sumStatus.textContent = 'Class summary ready (student names stayed local in your browser).';
    }
  } catch (err) {
    const msg = err?.message || 'Could not reach the summary API. Check Advanced → API Settings and try again.';
    showInlineError(els.sumError, msg);
    if (els.sumStatus) els.sumStatus.classList.add('hidden');
  } finally {
    sumState.isRunning = false;
    updateSummaryControls();
  }
}

function exportSummaryJson() {
  if (!sumState.lastSummary) return;
  const blob = new Blob([JSON.stringify(sumState.lastSummary, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, 'class_summary_anonymized.json');
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function bindSummaryEvents() {
  if (!els.sumFilesInput) return;
  els.sumFilesInput.addEventListener('change', () => {
    handleSumFilesSelected(els.sumFilesInput.files);
    els.sumFilesInput.value = '';
  });
  if (els.sumDropzone) {
    els.sumDropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      els.sumDropzone.classList.add('is-dragover');
    });
    els.sumDropzone.addEventListener('dragleave', () => {
      els.sumDropzone.classList.remove('is-dragover');
    });
    els.sumDropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      els.sumDropzone.classList.remove('is-dragover');
      if (e.dataTransfer?.files?.length) {
        handleSumFilesSelected(e.dataTransfer.files);
      }
    });
  }
  if (els.sumAddCurrentBtn) {
    els.sumAddCurrentBtn.addEventListener('click', addCurrentSessionToSummary);
  }
  if (els.sumGenerateBtn) {
    els.sumGenerateBtn.addEventListener('click', generateClassSummary);
  }
  if (els.sumExportBtn) {
    els.sumExportBtn.addEventListener('click', exportSummaryJson);
  }
  if (els.sumShowNames) {
    els.sumShowNames.addEventListener('change', () => {
      if (sumState.lastSummary) renderClassSummary(sumState.lastSummary);
    });
  }
}


/* ========================================================================== */
/* STEP 3: MATCH NAMES DRAWER (STRICTLY IN-MEMORY / LOCAL-ONLY)               */
/* Never writes names, rosters, or crop strips to storage or any network API. */
/* ========================================================================== */

const nameMatchState = {
  roster: [],                 // unique parsed display names
  assignedBySubId: new Map(), // submission_id -> Student Name
  cropModeBySubId: new Map(), // submission_id -> 'box' | 'header'
  draggedName: null,
  draggedFromSubId: null,
  renderToken: 0,
};

function parseRosterText(rawText) {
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

function getFuzzyRosterMatches(query, rosterList) {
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

function getAssignedNameSet() {
  return new Set(Array.from(nameMatchState.assignedBySubId.values()).map((n) => n.toLowerCase()));
}

function assignNameToStudent(subId, rawName) {
  const sid = String(subId ?? '').trim();
  const name = String(rawName ?? '').trim();
  if (!sid || !name) return;
  const targetLow = name.toLowerCase();
  // Enforce 1-to-1 assignment (supports drag-to-swap/reassign)
  for (const [otherSid, otherName] of Array.from(nameMatchState.assignedBySubId.entries())) {
    if (otherSid !== sid && otherName.toLowerCase() === targetLow) {
      nameMatchState.assignedBySubId.delete(otherSid);
    }
  }
  nameMatchState.assignedBySubId.set(sid, name);
}

function unassignStudentName(subId) {
  nameMatchState.assignedBySubId.delete(String(subId ?? '').trim());
}

function clearAllMatchedNames() {
  nameMatchState.assignedBySubId.clear();
  nameMatchState.cropModeBySubId.clear();
}

function getMatchableStudentList() {
  const byId = new Map();
  if (fbState.matchedPages && fbState.matchedPages.length > 0) {
    for (const p of fbState.matchedPages) {
      const sid = String(p.submissionId ?? '').trim();
      if (!sid) continue;
      if (!byId.has(sid)) {
        byId.set(sid, {
          submissionId: sid,
          originalPageNumber: p.originalPageNumber,
          submissionData: p.submissionData || fbState.submissionsById.get(sid) || null,
        });
      } else if (p.originalPageNumber < byId.get(sid).originalPageNumber) {
        byId.get(sid).originalPageNumber = p.originalPageNumber;
      }
    }
  } else if (Array.isArray(state.lastCsvRows) && state.lastCsvRows.length > 0) {
    for (const r of state.lastCsvRows) {
      const sid = String(r.submission_id ?? '').trim();
      const origNum = Number(r.original_page_number) || 1;
      if (!sid) continue;
      if (!byId.has(sid) || origNum < byId.get(sid).originalPageNumber) {
        byId.set(sid, {
          submissionId: sid,
          originalPageNumber: origNum,
          submissionData: fbState.submissionsById.get(sid) || null,
        });
      }
    }
  } else if (fbState.submissionsById && fbState.submissionsById.size > 0) {
    for (const [sid, sData] of fbState.submissionsById.entries()) {
      byId.set(sid, { submissionId: sid, originalPageNumber: null, submissionData: sData });
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.submissionId.localeCompare(b.submissionId));
}

function updateNameMatchProgress() {
  if (!els.nmProgressPill) return;
  const students = getMatchableStudentList();
  const matched = students.filter((s) => nameMatchState.assignedBySubId.has(s.submissionId)).length;
  els.nmProgressPill.textContent = `${matched} / ${students.length} matched`;
  if (els.nmClearBtn) {
    els.nmClearBtn.disabled = nameMatchState.assignedBySubId.size === 0 && nameMatchState.roster.length === 0;
  }
  if (els.nmExportCsvBtn) {
    els.nmExportCsvBtn.disabled = students.length === 0;
  }
  if (typeof updateSummaryControls === 'function') {
    updateSummaryControls();
  }
}

function renderNameMatchRosterChips() {
  if (!els.nmRosterChips) return;
  els.nmRosterChips.innerHTML = '';
  const assignedSet = getAssignedNameSet();
  const filterQ = String(els.nmRosterSearch?.value ?? '').trim().toLowerCase();
  const unmatched = nameMatchState.roster.filter((n) => !assignedSet.has(n.toLowerCase()));
  if (els.nmRosterCount) {
    els.nmRosterCount.textContent = `${unmatched.length} unmatched`;
  }
  const visible = filterQ ? unmatched.filter((n) => n.toLowerCase().includes(filterQ)) : unmatched;
  for (const name of visible) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'nm-chip';
    chip.draggable = true;
    chip.textContent = name;
    chip.addEventListener('dragstart', (e) => {
      nameMatchState.draggedName = name;
      nameMatchState.draggedFromSubId = null;
      chip.classList.add('is-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.setData('text/plain', name);
        e.dataTransfer.effectAllowed = 'move';
      }
    });
    chip.addEventListener('dragend', () => {
      chip.classList.remove('is-dragging');
      nameMatchState.draggedName = null;
      nameMatchState.draggedFromSubId = null;
    });
    els.nmRosterChips.appendChild(chip);
  }
}

async function renderCropStripIntoButton(btnEl, student, mode, token) {
  const pdfDoc = fbState.pdfDoc || state.pdfDoc;
  if (!pdfDoc || !student.originalPageNumber) {
    btnEl.innerHTML = '<div class="nm-crop-fallback">Name crop unavailable — match by ID</div>';
    return;
  }
  try {
    const page = await pdfDoc.getPage(student.originalPageNumber);
    if (token !== nameMatchState.renderToken) return;
    const baseVp = page.getViewport({ scale: 1 });
    const targetW = 460;
    const scale = Math.min(2, targetW / baseVp.width);
    const vp = page.getViewport({ scale });

    const off = document.createElement('canvas');
    off.width = Math.max(1, Math.round(vp.width));
    off.height = Math.max(1, Math.round(vp.height));
    const octx = off.getContext('2d');
    await page.render({ canvasContext: octx, viewport: vp }).promise;
    if (token !== nameMatchState.renderToken) {
      off.width = 0; off.height = 0;
      return;
    }

    const boxes = state.boxesByOffset instanceof Map ? (state.boxesByOffset.get(0) || []) : [];
    let sx = 0;
    let sy = 0;
    let sw = off.width;
    let sh = Math.round(off.height * 0.2);

    if (mode !== 'header' && boxes.length > 0) {
      const b = boxes[0];
      const bx = Number(b.x ?? b.u1 ?? 0);
      const by = Number(b.y ?? b.v1 ?? 0);
      const bw = Number(b.w ?? (b.u2 !== undefined ? b.u2 - bx : 0.4));
      const bh = Number(b.h ?? (b.v2 !== undefined ? b.v2 - by : 0.08));
      const padX = Math.max(0.03, bw * 0.14);
      const padY = Math.max(0.015, bh * 0.35);
      const u1 = Math.max(0, bx - padX);
      const v1 = Math.max(0, by - padY);
      const u2 = Math.min(1, bx + bw + padX);
      const v2 = Math.min(1, by + bh + padY);
      sx = Math.round(u1 * off.width);
      sy = Math.round(v1 * off.height);
      sw = Math.max(10, Math.round((u2 - u1) * off.width));
      sh = Math.max(10, Math.round((v2 - v1) * off.height));
    }

    const crop = document.createElement('canvas');
    crop.className = 'nm-crop-canvas';
    crop.width = sw;
    crop.height = sh;
    crop.getContext('2d').drawImage(off, sx, sy, sw, sh, 0, 0, sw, sh);
    // Immediately release full offscreen page bitmap
    off.width = 0; off.height = 0;

    btnEl.innerHTML = '';
    btnEl.title = mode === 'header' ? 'Showing top 20% header — click for zoomed box crop' : 'Click to toggle top 20% header view';
    btnEl.appendChild(crop);
  } catch {
    btnEl.innerHTML = '<div class="nm-crop-fallback">Name crop unavailable — match by ID</div>';
  }
}

function focusNextUnmatchedInput(currentSubId) {
  if (!els.nmCardsGrid) return;
  const inputs = Array.from(els.nmCardsGrid.querySelectorAll('.nm-typeahead-input'));
  if (inputs.length === 0) return;
  const idx = inputs.findIndex((inp) => inp.dataset.subId === currentSubId);
  const next = idx >= 0 && idx + 1 < inputs.length ? inputs[idx + 1] : inputs[0];
  if (next) next.focus();
}

function renderNameMatchCards() {
  if (!els.nmCardsGrid) return;
  const token = ++nameMatchState.renderToken;
  els.nmCardsGrid.innerHTML = '';
  const allStudents = getMatchableStudentList();
  const unmatchedOnly = Boolean(els.nmUnmatchedOnly?.checked);
  const students = unmatchedOnly
    ? allStudents.filter((s) => !nameMatchState.assignedBySubId.has(s.submissionId))
    : allStudents;

  if (allStudents.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'Load graded results or finish Step 1 first to match student names.';
    els.nmCardsGrid.appendChild(empty);
    updateNameMatchProgress();
    return;
  }
  if (students.length === 0) {
    const done = document.createElement('div');
    done.className = 'empty-state';
    done.textContent = 'All students matched!';
    els.nmCardsGrid.appendChild(done);
    updateNameMatchProgress();
    return;
  }

  for (const st of students) {
    const sid = st.submissionId;
    const assigned = nameMatchState.assignedBySubId.get(sid) || '';
    const card = document.createElement('div');
    card.className = `nm-student-card${assigned ? ' is-matched' : ''}`;
    card.dataset.subId = sid;

    card.addEventListener('dragover', (e) => {
      e.preventDefault();
      card.classList.add('is-dragover');
    });
    card.addEventListener('dragleave', () => {
      card.classList.remove('is-dragover');
    });
    card.addEventListener('drop', (e) => {
      e.preventDefault();
      card.classList.remove('is-dragover');
      const droppedName = nameMatchState.draggedName || (e.dataTransfer ? e.dataTransfer.getData('text/plain') : '');
      if (droppedName) {
        assignNameToStudent(sid, droppedName);
        renderNameMatchAll();
      }
    });

    const head = document.createElement('div');
    head.className = 'nm-card-head';
    const idSpan = document.createElement('span');
    idSpan.className = 'nm-sub-id';
    idSpan.textContent = sid;
    const scSpan = document.createElement('span');
    scSpan.className = 'nm-card-score';
    if (st.submissionData && st.submissionData.total_score !== undefined && st.submissionData.total_score !== null) {
      const ms = st.submissionData.max_score;
      scSpan.textContent = ms ? `${formatScoreNum(st.submissionData.total_score)}/${formatScoreNum(ms)}` : formatScoreNum(st.submissionData.total_score);
    }
    head.append(idSpan, scSpan);
    card.appendChild(head);

    const cropBtn = document.createElement('button');
    cropBtn.type = 'button';
    cropBtn.className = 'nm-crop-btn';
    cropBtn.innerHTML = '<div class="nm-crop-fallback">Loading strip…</div>';
    cropBtn.addEventListener('click', () => {
      const cur = nameMatchState.cropModeBySubId.get(sid) || 'box';
      const nextMode = cur === 'box' ? 'header' : 'box';
      nameMatchState.cropModeBySubId.set(sid, nextMode);
      renderCropStripIntoButton(cropBtn, st, nextMode, nameMatchState.renderToken);
    });
    card.appendChild(cropBtn);
    renderCropStripIntoButton(cropBtn, st, nameMatchState.cropModeBySubId.get(sid) || 'box', token);

    if (assigned) {
      const chip = document.createElement('div');
      chip.className = 'nm-chip nm-chip--assigned';
      chip.draggable = true;
      chip.addEventListener('dragstart', (e) => {
        nameMatchState.draggedName = assigned;
        nameMatchState.draggedFromSubId = sid;
        chip.classList.add('is-dragging');
        if (e.dataTransfer) e.dataTransfer.setData('text/plain', assigned);
      });
      chip.addEventListener('dragend', () => {
        chip.classList.remove('is-dragging');
        nameMatchState.draggedName = null;
        nameMatchState.draggedFromSubId = null;
      });
      const txt = document.createElement('span');
      txt.textContent = assigned;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'nm-chip-remove';
      rm.setAttribute('aria-label', `Unassign ${assigned}`);
      rm.textContent = '×';
      rm.addEventListener('click', (e) => {
        e.stopPropagation();
        unassignStudentName(sid);
        renderNameMatchAll();
      });
      chip.append(txt, rm);
      card.appendChild(chip);
    } else {
      const wrap = document.createElement('div');
      wrap.className = 'nm-typeahead-wrap';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'nm-typeahead-input';
      inp.dataset.subId = sid;
      inp.placeholder = nameMatchState.roster.length > 0 ? 'Type name, press Enter…' : 'Paste roster or type name…';
      const menu = document.createElement('div');
      menu.className = 'nm-typeahead-menu hidden';

      const refreshMenu = () => {
        menu.innerHTML = '';
        const assignedSet = getAssignedNameSet();
        const pool = nameMatchState.roster.filter((n) => !assignedSet.has(n.toLowerCase()));
        const matches = getFuzzyRosterMatches(inp.value, pool);
        if (matches.length === 0) {
          menu.classList.add('hidden');
          return;
        }
        matches.forEach((mName, i) => {
          const opt = document.createElement('button');
          opt.type = 'button';
          opt.className = `nm-typeahead-option${i === 0 ? ' is-top' : ''}`;
          opt.textContent = mName;
          opt.addEventListener('mousedown', (e) => {
            e.preventDefault();
            assignNameToStudent(sid, mName);
            renderNameMatchAll();
            setTimeout(() => focusNextUnmatchedInput(sid), 0);
          });
          menu.appendChild(opt);
        });
        menu.classList.remove('hidden');
      };

      inp.addEventListener('focus', refreshMenu);
      inp.addEventListener('input', refreshMenu);
      inp.addEventListener('blur', () => setTimeout(() => menu.classList.add('hidden'), 120));
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const assignedSet = getAssignedNameSet();
          const pool = nameMatchState.roster.filter((n) => !assignedSet.has(n.toLowerCase()));
          const top = getFuzzyRosterMatches(inp.value, pool)[0] || inp.value.trim();
          if (top) {
            assignNameToStudent(sid, top);
            renderNameMatchAll();
            setTimeout(() => focusNextUnmatchedInput(sid), 0);
          }
        }
      });

      wrap.append(inp, menu);
      card.appendChild(wrap);
    }

    els.nmCardsGrid.appendChild(card);
  }
  updateNameMatchProgress();
}

function renderNameMatchAll() {
  renderNameMatchRosterChips();
  renderNameMatchCards();
  updateNameMatchProgress();
}

function exportMatchedLookupCsv() {
  const students = getMatchableStudentList();
  if (students.length === 0) return;
  const rows = [];
  if (Array.isArray(state.lastCsvRows) && state.lastCsvRows.length > 0) {
    for (const r of state.lastCsvRows) {
      const sid = String(r.submission_id ?? '').trim();
      rows.push({
        submission_id: sid,
        student_name: nameMatchState.assignedBySubId.get(sid) || r.student_name || '',
        page_id: r.page_id || '',
        original_page_number: r.original_page_number ?? '',
        chunk_index: r.chunk_index ?? '',
        page_offset: r.page_offset ?? '',
        redacted_box_count: r.redacted_box_count ?? '',
      });
    }
  } else {
    for (const st of students) {
      rows.push({
        submission_id: st.submissionId,
        student_name: nameMatchState.assignedBySubId.get(st.submissionId) || '',
        page_id: '',
        original_page_number: st.originalPageNumber ?? '',
        chunk_index: '',
        page_offset: '',
        redacted_box_count: '',
      });
    }
  }
  const cols = ['submission_id', 'student_name', 'page_id', 'original_page_number', 'chunk_index', 'page_offset', 'redacted_box_count'];
  const csvLines = [cols.map(csvEscape).join(',')];
  for (const r of rows) {
    csvLines.push(cols.map((k) => csvEscape(r[k])).join(','));
  }
  const blob = new Blob([`${csvLines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, `lookup_matched_${getFileStem(fbState.pdfFileName || state.pdfFileName || 'class')}.csv`);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function bindNameMatchEvents() {
  if (!els.nmDrawerDetails) return;
  els.nmDrawerDetails.addEventListener('toggle', () => {
    if (els.nmDrawerDetails.open) renderNameMatchAll();
  });
  if (els.nmParseBtn && els.nmRosterInput) {
    els.nmParseBtn.addEventListener('click', () => {
      nameMatchState.roster = parseRosterText(els.nmRosterInput.value);
      renderNameMatchAll();
    });
  }
  if (els.nmRosterSearch) {
    els.nmRosterSearch.addEventListener('input', renderNameMatchRosterChips);
  }
  if (els.nmUnmatchedOnly) {
    els.nmUnmatchedOnly.addEventListener('change', renderNameMatchCards);
  }
  if (els.nmClearBtn) {
    els.nmClearBtn.addEventListener('click', () => {
      nameMatchState.roster = [];
      if (els.nmRosterInput) els.nmRosterInput.value = '';
      clearAllMatchedNames();
      renderNameMatchAll();
    });
  }
  if (els.nmExportCsvBtn) {
    els.nmExportCsvBtn.addEventListener('click', exportMatchedLookupCsv);
  }
  updateNameMatchProgress();
}

bindSummaryEvents();
bindNameMatchEvents();
initApiSettings();
loadReviewStateFromStorage();
if (window.TallyCompanion && els.tallyMount) {
  window.TallyCompanion.mount(els.tallyMount);
  els.tallyVisibleToggle.checked = window.TallyCompanion.isVisible();
  tallyInitialMountDone = true;
}
bindEvents();
updateBadgePreview();
updateRcButtons();
updateLiveControls();
renderRubricEditor();
initLibraries();
loadOcrCheckpoint().then(() => updateOcrCheckpointBanner());