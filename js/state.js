import { loadTeacherPrefs } from './triage.js';
export const DEFAULT_ID_PREFIX = 'STU';
export const teacherPrefsState = { current: loadTeacherPrefs() };
// TALLY Privacy Bridge v32 — Shared constants, DOM refs (Node-safe), and state.
// All student names & crops remain strictly in RAM; never persisted or uploaded.


export const hooks = {
  syncNextStep: null,
  onNameMatchChanged: null,
  onReviewStateSaved: null,
  switchTab: null,
  updateLiveControls: null,
};

export const LOCAL_PDFJS_PATH = './lib/pdf.min.mjs';

export const LOCAL_PDFJS_WORKER_PATH = './lib/pdf.worker.min.mjs';

export const LOCAL_PDFLIB_PATH = './lib/pdf-lib.min.js';

export const CSV_HEADERS = [
  'submission_id',
  'page_id',
  'original_page_number',
  'chunk_index',
  'page_offset',
  'redacted_box_count',
];

export const PREVIEW_MAX_WIDTH = 900;

export const MIN_BOX_FRACTION = 0.005;

export const MIN_RESIZE_FRACTION = 0.02;

export const EXPORT_DPI = 200;

export const EXPORT_JPEG_QUALITY = 0.92;

export const ASPECT_RATIO_WARN_THRESHOLD = 0.02;

export const state = {
  activeTab: 'redact',
  pdfjsLib: null,
  pdfLib: null,
  libsReady: false,

  fileName: '',
  fileStem: 'document',
  pdfDoc: null,
  numPages: 0,

  pagesPerSubmission: 1,
  idPrefix: 'STU',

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

export const fbState = {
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
  stampTriage: true,
  isExporting: false,
};

export const els = {
  // Advanced Drawer, Tally Toggle & 3-Step Wizard
  advancedToggle: (typeof document !== 'undefined' ? document.getElementById('advanced-toggle') : null),
  advancedDrawer: (typeof document !== 'undefined' ? document.getElementById('advanced-drawer') : null),
  tallyMount: (typeof document !== 'undefined' ? document.getElementById('tally-companion-mount') : null),
  tallyVisibleToggle: (typeof document !== 'undefined' ? document.getElementById('tally-visible-toggle') : null),

  apiBaseUrl: (typeof document !== 'undefined' ? document.getElementById('api-base-url') : null),
  apiAccessKey: (typeof document !== 'undefined' ? document.getElementById('api-access-key') : null),
  apiKeyClearBtn: (typeof document !== 'undefined' ? document.getElementById('api-key-clear-btn') : null),
  apiTestBtn: (typeof document !== 'undefined' ? document.getElementById('api-test-btn') : null),
  apiStatusPill: (typeof document !== 'undefined' ? document.getElementById('api-status-pill') : null),

  stepBtn1: (typeof document !== 'undefined' ? document.getElementById('step-btn-1') : null),
  stepBtn2: (typeof document !== 'undefined' ? document.getElementById('step-btn-2') : null),
  stepBtn3: (typeof document !== 'undefined' ? document.getElementById('step-btn-3') : null),
  stepBtn4: (typeof document !== 'undefined' ? document.getElementById('step-btn-4') : null),
  panelHide: (typeof document !== 'undefined' ? document.getElementById('panel-hide') : null),
  panelReview: (typeof document !== 'undefined' ? document.getElementById('panel-review') : null),
  panelDownload: (typeof document !== 'undefined' ? document.getElementById('panel-download') : null),
  panelSummary: (typeof document !== 'undefined' ? document.getElementById('panel-summary') : null),
  sumDropzone: (typeof document !== 'undefined' ? document.getElementById('sum-dropzone') : null),
  sumFilesInput: (typeof document !== 'undefined' ? document.getElementById('sum-files-input') : null),
  sumAddCurrentBtn: (typeof document !== 'undefined' ? document.getElementById('sum-add-current-btn') : null),
  sumCurrentHint: (typeof document !== 'undefined' ? document.getElementById('sum-current-hint') : null),
  sumBatchList: (typeof document !== 'undefined' ? document.getElementById('sum-batch-list') : null),
  sumMinGroupSize: (typeof document !== 'undefined' ? document.getElementById('sum-min-group-size') : null),
  sumIncludeAi: (typeof document !== 'undefined' ? document.getElementById('sum-include-ai') : null),
  sumShowNames: (typeof document !== 'undefined' ? document.getElementById('sum-show-names') : null),
  sumGenerateBtn: (typeof document !== 'undefined' ? document.getElementById('sum-generate-btn') : null),
  sumCtaCount: (typeof document !== 'undefined' ? document.getElementById('sum-cta-count') : null),
  sumExportBtn: (typeof document !== 'undefined' ? document.getElementById('sum-export-btn') : null),
  sumExportPdfBtn: (typeof document !== 'undefined' ? document.getElementById('sum-export-pdf-btn') : null),
  resumeOcrDetails: (typeof document !== 'undefined' ? document.getElementById('resume-ocr-details') : null),
  resumeOcrInput: (typeof document !== 'undefined' ? document.getElementById('resume-ocr-input') : null),
  resumeOcrStatus: (typeof document !== 'undefined' ? document.getElementById('resume-ocr-status') : null),
  resumeOcrError: (typeof document !== 'undefined' ? document.getElementById('resume-ocr-error') : null),
  resumeOcrApplyBtn: (typeof document !== 'undefined' ? document.getElementById('resume-ocr-apply-btn') : null),
  resumeRubricInput: (typeof document !== 'undefined' ? document.getElementById('resume-rubric-input') : null),
  resumeReviewInput: (typeof document !== 'undefined' ? document.getElementById('resume-review-input') : null),
  resumeExtrasStatus: (typeof document !== 'undefined' ? document.getElementById('resume-extras-status') : null),
  snapshotExportBtn: (typeof document !== 'undefined' ? document.getElementById('snapshot-export-btn') : null),
  resumeSnapshotExportBtn: (typeof document !== 'undefined' ? document.getElementById('resume-snapshot-export-btn') : null),
  s1OptionalDetails: (typeof document !== 'undefined' ? document.getElementById('s1-optional-details') : null),
  s1OptionalSummaryLine: (typeof document !== 'undefined' ? document.getElementById('s1-optional-summary-line') : null),
  s1RedactDetails: (typeof document !== 'undefined' ? document.getElementById('s1-redact-details') : null),
  s1RedactSummaryLine: (typeof document !== 'undefined' ? document.getElementById('s1-redact-summary-line') : null),
  s1SanitizeCard: (typeof document !== 'undefined' ? document.getElementById('s1-sanitize-card') : null),
  s2PrefsDetails: (typeof document !== 'undefined' ? document.getElementById('s2-prefs-details') : null),
  s2PrefsSummaryLine: (typeof document !== 'undefined' ? document.getElementById('s2-prefs-summary-line') : null),
  s2RubricDetails: (typeof document !== 'undefined' ? document.getElementById('s2-rubric-details') : null),
  s2RubricSummaryLine: (typeof document !== 'undefined' ? document.getElementById('s2-rubric-summary-line') : null),
  s2GradeCard: (typeof document !== 'undefined' ? document.getElementById('s2-grade-card') : null),
  footerOcrExportBtn: (typeof document !== 'undefined' ? document.getElementById('footer-ocr-export-btn') : null),
  footerRubricExportBtn: (typeof document !== 'undefined' ? document.getElementById('footer-rubric-export-btn') : null),
  footerReviewExportBtn: (typeof document !== 'undefined' ? document.getElementById('footer-review-export-btn') : null),
  footerSnapshotExportBtn: (typeof document !== 'undefined' ? document.getElementById('footer-snapshot-export-btn') : null),
  footerSummaryExportBtn: (typeof document !== 'undefined' ? document.getElementById('footer-summary-export-btn') : null),
  fbScrollBar: (typeof document !== 'undefined' ? document.getElementById('fb-preview-scroll-bar') : null),
  fbScrollStatus: (typeof document !== 'undefined' ? document.getElementById('fb-scroll-status') : null),
  fbShowAllBtn: (typeof document !== 'undefined' ? document.getElementById('fb-show-all-btn') : null),
  fbScrollSentinel: (typeof document !== 'undefined' ? document.getElementById('fb-scroll-sentinel') : null),
  sumStatus: (typeof document !== 'undefined' ? document.getElementById('sum-status') : null),
  sumError: (typeof document !== 'undefined' ? document.getElementById('sum-error') : null),
  sumResults: (typeof document !== 'undefined' ? document.getElementById('sum-results') : null),
  sumKpiStrip: (typeof document !== 'undefined' ? document.getElementById('sum-kpi-strip') : null),
  sumBatchCompareCard: (typeof document !== 'undefined' ? document.getElementById('sum-batch-compare-card') : null),
  sumBatchComparePlot: (typeof document !== 'undefined' ? document.getElementById('sum-batch-compare-plot') : null),
  sumDistLegend: (typeof document !== 'undefined' ? document.getElementById('sum-dist-legend') : null),
  sumDistributionsWrap: (typeof document !== 'undefined' ? document.getElementById('sum-distributions-wrap') : null),
  sumReteachWrap: (typeof document !== 'undefined' ? document.getElementById('sum-reteach-wrap') : null),
  sumGroupsMeta: (typeof document !== 'undefined' ? document.getElementById('sum-groups-meta') : null),
  sumGroupsWrap: (typeof document !== 'undefined' ? document.getElementById('sum-groups-wrap') : null),
  sumHeatmapWrap: (typeof document !== 'undefined' ? document.getElementById('sum-heatmap-wrap') : null),
  nmDrawerDetails: (typeof document !== 'undefined' ? document.getElementById('nm-drawer-details') : null),
  nmProgressPill: (typeof document !== 'undefined' ? document.getElementById('nm-progress-pill') : null),
  nmExportCsvBtn: (typeof document !== 'undefined' ? document.getElementById('nm-export-csv-btn') : null),
  nmClearBtn: (typeof document !== 'undefined' ? document.getElementById('nm-clear-btn') : null),
  nmRosterInput: (typeof document !== 'undefined' ? document.getElementById('nm-roster-input') : null),
  nmParseBtn: (typeof document !== 'undefined' ? document.getElementById('nm-parse-btn') : null),
  nmRosterCount: (typeof document !== 'undefined' ? document.getElementById('nm-roster-count') : null),
  nmRosterSearch: (typeof document !== 'undefined' ? document.getElementById('nm-roster-search') : null),
  nmRosterChips: (typeof document !== 'undefined' ? document.getElementById('nm-roster-chips') : null),
  nmUnmatchedOnly: (typeof document !== 'undefined' ? document.getElementById('nm-unmatched-only') : null),
  nmCardsGrid: (typeof document !== 'undefined' ? document.getElementById('nm-cards-grid') : null),

  missingBanner: (typeof document !== 'undefined' ? document.getElementById('missing-libs-banner') : null),
  missingList: (typeof document !== 'undefined' ? document.getElementById('missing-libs-list') : null),

  // Tab 1: Redact
  pdfInput: (typeof document !== 'undefined' ? document.getElementById('pdf-input') : null),
  presanitizedPdfInput: (typeof document !== 'undefined' ? document.getElementById('presanitized-pdf-input') : null),
  presanitizedStatus: (typeof document !== 'undefined' ? document.getElementById('presanitized-status') : null),
  fileName: (typeof document !== 'undefined' ? document.getElementById('file-name') : null),
  pdfSummary: (typeof document !== 'undefined' ? document.getElementById('pdf-summary') : null),
  pdfError: (typeof document !== 'undefined' ? document.getElementById('pdf-error') : null),

  pagesPerSubmission: (typeof document !== 'undefined' ? document.getElementById('pages-per-submission') : null),
  idPrefix: (typeof document !== 'undefined' ? document.getElementById('id-prefix') : null),
  badgePreview: (typeof document !== 'undefined' ? document.getElementById('badge-preview') : null),
  chunkWarning: (typeof document !== 'undefined' ? document.getElementById('chunk-warning') : null),
  chunkSummary: (typeof document !== 'undefined' ? document.getElementById('chunk-summary') : null),

  prevChunkBtn: (typeof document !== 'undefined' ? document.getElementById('prev-chunk-btn') : null),
  nextChunkBtn: (typeof document !== 'undefined' ? document.getElementById('next-chunk-btn') : null),
  chunkIndicator: (typeof document !== 'undefined' ? document.getElementById('chunk-indicator') : null),
  clonePage1Toggle: (typeof document !== 'undefined' ? document.getElementById('clone-page1-toggle') : null),
  clearAllBtn: (typeof document !== 'undefined' ? document.getElementById('clear-all-btn') : null),
  totalBoxesLabel: (typeof document !== 'undefined' ? document.getElementById('total-boxes-label') : null),
  previewEmpty: (typeof document !== 'undefined' ? document.getElementById('preview-empty') : null),
  previewGrid: (typeof document !== 'undefined' ? document.getElementById('preview-grid') : null),

  sanitizeBtn: (typeof document !== 'undefined' ? document.getElementById('sanitize-btn') : null),
  progressWrap: (typeof document !== 'undefined' ? document.getElementById('progress-wrap') : null),
  progressLabel: (typeof document !== 'undefined' ? document.getElementById('progress-label') : null),
  progressPercent: (typeof document !== 'undefined' ? document.getElementById('progress-percent') : null),
  progressBarTrack: (typeof document !== 'undefined' ? document.getElementById('progress-bar-track') : null),
  progressBarFill: (typeof document !== 'undefined' ? document.getElementById('progress-bar-fill') : null),
  doneBanner: (typeof document !== 'undefined' ? document.getElementById('done-banner') : null),
  doneSummary: (typeof document !== 'undefined' ? document.getElementById('done-summary') : null),

  stepPdfCard: (typeof document !== 'undefined' ? document.getElementById('step-pdf-card') : null),
  stepCsvCard: (typeof document !== 'undefined' ? document.getElementById('step-csv-card') : null),
  pdfStepBadge: (typeof document !== 'undefined' ? document.getElementById('pdf-step-badge') : null),
  csvStepBadge: (typeof document !== 'undefined' ? document.getElementById('csv-step-badge') : null),
  pdfOutName: (typeof document !== 'undefined' ? document.getElementById('pdf-out-name') : null),
  csvOutName: (typeof document !== 'undefined' ? document.getElementById('csv-out-name') : null),
  pdfStepStatus: (typeof document !== 'undefined' ? document.getElementById('pdf-step-status') : null),
  csvStepStatus: (typeof document !== 'undefined' ? document.getElementById('csv-step-status') : null),
  downloadPdfBtn: (typeof document !== 'undefined' ? document.getElementById('download-pdf-btn') : null),
  downloadCsvBtn: (typeof document !== 'undefined' ? document.getElementById('download-csv-btn') : null),
  bothDownloadedNote: (typeof document !== 'undefined' ? document.getElementById('both-downloaded-note') : null),
  sanitizeError: (typeof document !== 'undefined' ? document.getElementById('sanitize-error') : null),

  // Tab 2: Apply Feedback
  fbPdfDrop: (typeof document !== 'undefined' ? document.getElementById('fb-pdf-drop') : null),
  fbCsvDrop: (typeof document !== 'undefined' ? document.getElementById('fb-csv-drop') : null),
  fbJsonDrop: (typeof document !== 'undefined' ? document.getElementById('fb-json-drop') : null),
  fbPdfInput: (typeof document !== 'undefined' ? document.getElementById('fb-pdf-input') : null),
  fbCsvInput: (typeof document !== 'undefined' ? document.getElementById('fb-csv-input') : null),
  fbJsonInput: (typeof document !== 'undefined' ? document.getElementById('fb-json-input') : null),
  fbPdfName: (typeof document !== 'undefined' ? document.getElementById('fb-pdf-name') : null),
  fbCsvName: (typeof document !== 'undefined' ? document.getElementById('fb-csv-name') : null),
  fbJsonName: (typeof document !== 'undefined' ? document.getElementById('fb-json-name') : null),
  fbError: (typeof document !== 'undefined' ? document.getElementById('fb-error') : null),

  fbStatPages: (typeof document !== 'undefined' ? document.getElementById('fb-stat-pages') : null),
  fbStatStudents: (typeof document !== 'undefined' ? document.getElementById('fb-stat-students') : null),
  fbStatAnnotations: (typeof document !== 'undefined' ? document.getElementById('fb-stat-annotations') : null),
  fbStatWarnings: (typeof document !== 'undefined' ? document.getElementById('fb-stat-warnings') : null),
  fbWarningsBox: (typeof document !== 'undefined' ? document.getElementById('fb-warnings-box') : null),
  fbWarningsList: (typeof document !== 'undefined' ? document.getElementById('fb-warnings-list') : null),

  fbOptBadges: (typeof document !== 'undefined' ? document.getElementById('fb-opt-badges') : null),
  fbOptNotes: (typeof document !== 'undefined' ? document.getElementById('fb-opt-notes') : null),
  fbOptScore: (typeof document !== 'undefined' ? document.getElementById('fb-opt-score') : null),
  fbOptTriage: (typeof document !== 'undefined' ? document.getElementById('fb-opt-triage') : null),
  sumTriageCard: (typeof document !== 'undefined' ? document.getElementById('sum-triage-card') : null),
  sumTriageGrid: (typeof document !== 'undefined' ? document.getElementById('sum-triage-grid') : null),
  sumTriageCutoffs: (typeof document !== 'undefined' ? document.getElementById('sum-triage-cutoffs') : null),
  prefGradingStyle: (typeof document !== 'undefined' ? document.getElementById('pref-grading-style') : null),
  prefMasteryRow: (typeof document !== 'undefined' ? document.getElementById('pref-mastery-row') : null),
  prefMastery0: (typeof document !== 'undefined' ? document.getElementById('pref-mastery-0') : null),
  prefMastery1: (typeof document !== 'undefined' ? document.getElementById('pref-mastery-1') : null),
  prefMastery2: (typeof document !== 'undefined' ? document.getElementById('pref-mastery-2') : null),
  prefMastery3: (typeof document !== 'undefined' ? document.getElementById('pref-mastery-3') : null),
  prefCutoffReady: (typeof document !== 'undefined' ? document.getElementById('pref-cutoff-ready') : null),
  prefCutoffAlmost: (typeof document !== 'undefined' ? document.getElementById('pref-cutoff-almost') : null),
  prefResetBtn: (typeof document !== 'undefined' ? document.getElementById('pref-reset-btn') : null),

  fbPrevPageBtn: (typeof document !== 'undefined' ? document.getElementById('fb-prev-page-btn') : null),
  fbNextPageBtn: (typeof document !== 'undefined' ? document.getElementById('fb-next-page-btn') : null),
  fbPageIndicator: (typeof document !== 'undefined' ? document.getElementById('fb-page-indicator') : null),
  fbPreviewEmpty: (typeof document !== 'undefined' ? document.getElementById('fb-preview-empty') : null),
  fbPreviewWrap: (typeof document !== 'undefined' ? document.getElementById('fb-preview-wrap') : null),
  fbPreviewMeta: (typeof document !== 'undefined' ? document.getElementById('fb-preview-meta') : null),
  fbCanvasStage: (typeof document !== 'undefined' ? document.getElementById('fb-canvas-stage') : null),

  fbDownloadBtn: (typeof document !== 'undefined' ? document.getElementById('fb-download-btn') : null),
  fbOutNameHint: (typeof document !== 'undefined' ? document.getElementById('fb-out-name-hint') : null),
  fbProgressWrap: (typeof document !== 'undefined' ? document.getElementById('fb-progress-wrap') : null),
  fbProgressLabel: (typeof document !== 'undefined' ? document.getElementById('fb-progress-label') : null),
  fbProgressPercent: (typeof document !== 'undefined' ? document.getElementById('fb-progress-percent') : null),
  fbProgressTrack: (typeof document !== 'undefined' ? document.getElementById('fb-progress-track') : null),
  fbProgressFill: (typeof document !== 'undefined' ? document.getElementById('fb-progress-fill') : null),
  fbDoneBanner: (typeof document !== 'undefined' ? document.getElementById('fb-done-banner') : null),
  fbDoneText: (typeof document !== 'undefined' ? document.getElementById('fb-done-text') : null),

  // Tab 3: Review & Clusters
  rcFbDrop: (typeof document !== 'undefined' ? document.getElementById('rc-fb-drop') : null),
  rcClustersDrop: (typeof document !== 'undefined' ? document.getElementById('rc-clusters-drop') : null),
  rcFbInput: (typeof document !== 'undefined' ? document.getElementById('rc-fb-input') : null),
  rcClustersInput: (typeof document !== 'undefined' ? document.getElementById('rc-clusters-input') : null),
  rcFbName: (typeof document !== 'undefined' ? document.getElementById('rc-fb-name') : null),
  rcClustersName: (typeof document !== 'undefined' ? document.getElementById('rc-clusters-name') : null),
  rcExportStateBtn: (typeof document !== 'undefined' ? document.getElementById('rc-export-state-btn') : null),
  rcImportStateInput: (typeof document !== 'undefined' ? document.getElementById('rc-import-state-input') : null),
  rcAutosaveStatus: (typeof document !== 'undefined' ? document.getElementById('rc-autosave-status') : null),
  rcError: (typeof document !== 'undefined' ? document.getElementById('rc-error') : null),
  rcProgressSummary: (typeof document !== 'undefined' ? document.getElementById('rc-progress-summary') : null),
  rcProgressBarWrap: (typeof document !== 'undefined' ? document.getElementById('rc-progress-bar-wrap') : null),
  rcProgressFill: (typeof document !== 'undefined' ? document.getElementById('rc-progress-fill') : null),
  rcProblemEmpty: (typeof document !== 'undefined' ? document.getElementById('rc-problem-empty') : null),
  rcProblemPills: (typeof document !== 'undefined' ? document.getElementById('rc-problem-pills') : null),
  rcClustersEmpty: (typeof document !== 'undefined' ? document.getElementById('rc-clusters-empty') : null),
  rcClustersContainer: (typeof document !== 'undefined' ? document.getElementById('rc-clusters-container') : null),
  rcDownloadFbBtn: (typeof document !== 'undefined' ? document.getElementById('rc-download-fb-btn') : null),
  rcSendToFbBtn: (typeof document !== 'undefined' ? document.getElementById('rc-send-to-fb-btn') : null),
  rcApplyStatus: (typeof document !== 'undefined' ? document.getElementById('rc-apply-status') : null),
  rcApplyStatusText: (typeof document !== 'undefined' ? document.getElementById('rc-apply-status-text') : null),

  // Advanced: OCR JSON download/import
  ocrDownloadBtn: (typeof document !== 'undefined' ? document.getElementById('ocr-download-btn') : null),
  ocrImportInput: (typeof document !== 'undefined' ? document.getElementById('ocr-import-input') : null),

  // Step 1: Live per-page OCR
  ocrRunBtn: (typeof document !== 'undefined' ? document.getElementById('ocr-run-btn') : null),
  ocrCancelBtn: (typeof document !== 'undefined' ? document.getElementById('ocr-cancel-btn') : null),
  ocrGoStep2Btn: (typeof document !== 'undefined' ? document.getElementById('ocr-go-step2-btn') : null),
  ocrProgressWrap: (typeof document !== 'undefined' ? document.getElementById('ocr-progress-wrap') : null),
  ocrProgressLabel: (typeof document !== 'undefined' ? document.getElementById('ocr-progress-label') : null),
  ocrProgressPercent: (typeof document !== 'undefined' ? document.getElementById('ocr-progress-percent') : null),
  ocrProgressTrack: (typeof document !== 'undefined' ? document.getElementById('ocr-progress-track') : null),
  ocrProgressFill: (typeof document !== 'undefined' ? document.getElementById('ocr-progress-fill') : null),
  ocrStatusBanner: (typeof document !== 'undefined' ? document.getElementById('ocr-status-banner') : null),
  ocrStatusText: (typeof document !== 'undefined' ? document.getElementById('ocr-status-text') : null),
  ocrError: (typeof document !== 'undefined' ? document.getElementById('ocr-error') : null),

  // Step 2: Rubric Editor + Live Regrade / Cluster
  rcOcrChip: (typeof document !== 'undefined' ? document.getElementById('rc-ocr-chip') : null),
  rubricStatusPill: (typeof document !== 'undefined' ? document.getElementById('rubric-status-pill') : null),
  rubricToggleBtn: (typeof document !== 'undefined' ? document.getElementById('rubric-toggle-btn') : null),
  rubricBody: (typeof document !== 'undefined' ? document.getElementById('rubric-body') : null),
  rubricDraftPrompt: (typeof document !== 'undefined' ? document.getElementById('rubric-draft-prompt') : null),
  rubricDraftImageInput: (typeof document !== 'undefined' ? document.getElementById('rubric-draft-image-input') : null),
  rubricDraftImageName: (typeof document !== 'undefined' ? document.getElementById('rubric-draft-image-name') : null),
  rubricAutodraftBtn: (typeof document !== 'undefined' ? document.getElementById('rubric-autodraft-btn') : null),
  rubricDraftBtn: (typeof document !== 'undefined' ? document.getElementById('rubric-draft-btn') : null),
  rubricFileInput: (typeof document !== 'undefined' ? document.getElementById('rubric-file-input') : null),
  rubricAddProblemBtn: (typeof document !== 'undefined' ? document.getElementById('rubric-add-problem-btn') : null),
  rubricDownloadBtn: (typeof document !== 'undefined' ? document.getElementById('rubric-download-btn') : null),
  rubricFileName: (typeof document !== 'undefined' ? document.getElementById('rubric-file-name') : null),
  rubricRawToggleBtn: (typeof document !== 'undefined' ? document.getElementById('rubric-raw-toggle-btn') : null),
  rubricEmpty: (typeof document !== 'undefined' ? document.getElementById('rubric-empty') : null),
  rubricProblemsContainer: (typeof document !== 'undefined' ? document.getElementById('rubric-problems-container') : null),
  rubricRawWrap: (typeof document !== 'undefined' ? document.getElementById('rubric-raw-wrap') : null),
  rubricRawTextarea: (typeof document !== 'undefined' ? document.getElementById('rubric-raw-textarea') : null),
  rubricRawApplyBtn: (typeof document !== 'undefined' ? document.getElementById('rubric-raw-apply-btn') : null),
  rubricRegradeBtn: (typeof document !== 'undefined' ? document.getElementById('rubric-regrade-btn') : null),
  rubricClusterBtn: (typeof document !== 'undefined' ? document.getElementById('rubric-cluster-btn') : null),
  rcRunClusterBtn: (typeof document !== 'undefined' ? document.getElementById('rc-run-cluster-btn') : null),
  rcEmptyClusterBtn: (typeof document !== 'undefined' ? document.getElementById('rc-empty-cluster-btn') : null),
  // v16 UX/UI upgrades
  tallyStickyBar: (typeof document !== 'undefined' ? document.getElementById('tally-sticky-bar') : null),
  siteHeader: (typeof document !== 'undefined' ? document.querySelector('.site-header') : null),
  step1BlankQuizInput: (typeof document !== 'undefined' ? document.getElementById('step1-blank-quiz-input') : null),
  step1BlankQuizName: (typeof document !== 'undefined' ? document.getElementById('step1-blank-quiz-name') : null),
  step1BlankQuizClearBtn: (typeof document !== 'undefined' ? document.getElementById('step1-blank-quiz-clear-btn') : null),
  sanitizedSummaryLine: (typeof document !== 'undefined' ? document.getElementById('sanitized-summary-line') : null),
  sanitizedPreviewsPanel: (typeof document !== 'undefined' ? document.getElementById('sanitized-previews-panel') : null),
  firstStudentPreviewDetails: (typeof document !== 'undefined' ? document.getElementById('first-student-preview-details') : null),
  firstStudentPreviewCaption: (typeof document !== 'undefined' ? document.getElementById('first-student-preview-caption') : null),
  sanitizedThumbsGrid: (typeof document !== 'undefined' ? document.getElementById('sanitized-thumbs-grid') : null),
  optionalBackupsDetails: (typeof document !== 'undefined' ? document.getElementById('optional-backups-details') : null),
  rubricDraftProgressWrap: (typeof document !== 'undefined' ? document.getElementById('rubric-draft-progress-wrap') : null),
  rubricDraftProgressLabel: (typeof document !== 'undefined' ? document.getElementById('rubric-draft-progress-label') : null),
  rubricDraftProgressPercent: (typeof document !== 'undefined' ? document.getElementById('rubric-draft-progress-percent') : null),
  rubricDraftProgressTrack: (typeof document !== 'undefined' ? document.getElementById('rubric-draft-progress-track') : null),
  rubricDraftProgressFill: (typeof document !== 'undefined' ? document.getElementById('rubric-draft-progress-fill') : null),
  gradeAllProgressWrap: (typeof document !== 'undefined' ? document.getElementById('grade-all-progress-wrap') : null),
  gradeAllProgressLabel: (typeof document !== 'undefined' ? document.getElementById('grade-all-progress-label') : null),
  gradeAllProgressPercent: (typeof document !== 'undefined' ? document.getElementById('grade-all-progress-percent') : null),
  gradeAllProgressTrack: (typeof document !== 'undefined' ? document.getElementById('grade-all-progress-track') : null),
  gradeAllProgressFill: (typeof document !== 'undefined' ? document.getElementById('grade-all-progress-fill') : null),
  gradeAllBarTitle: (typeof document !== 'undefined' ? document.getElementById('grade-all-bar-title') : null),
  gradeAllBarHint: (typeof document !== 'undefined' ? document.getElementById('grade-all-bar-hint') : null),
  rubricGoStep3Btn: (typeof document !== 'undefined' ? document.getElementById('rubric-go-step3-btn') : null),
  rcProblemExpectedBar: (typeof document !== 'undefined' ? document.getElementById('rc-problem-expected-bar') : null),
  rcProblemExpectedMath: (typeof document !== 'undefined' ? document.getElementById('rc-problem-expected-math') : null),
  fbCarryoverBanner: (typeof document !== 'undefined' ? document.getElementById('fb-carryover-banner') : null),
  fbCarryoverSummary: (typeof document !== 'undefined' ? document.getElementById('fb-carryover-summary') : null),
  fbReplaceFilesBtn: (typeof document !== 'undefined' ? document.getElementById('fb-replace-files-btn') : null),
  fbInputsGrid: (typeof document !== 'undefined' ? document.getElementById('fb-inputs-grid') : null),
  // v17 scalability / checkpoint / pagination refs
  ocrCheckpointBanner: (typeof document !== 'undefined' ? document.getElementById('ocr-checkpoint-banner') : null),
  ocrCheckpointTitle: (typeof document !== 'undefined' ? document.getElementById('ocr-checkpoint-title') : null),
  ocrCheckpointText: (typeof document !== 'undefined' ? document.getElementById('ocr-checkpoint-text') : null),
  ocrResumeBtn: (typeof document !== 'undefined' ? document.getElementById('ocr-resume-btn') : null),
  ocrPartialBtn: (typeof document !== 'undefined' ? document.getElementById('ocr-partial-btn') : null),
  ocrClearCheckpointBtn: (typeof document !== 'undefined' ? document.getElementById('ocr-clear-checkpoint-btn') : null),
  sanThumbsPager: (typeof document !== 'undefined' ? document.getElementById('san-thumbs-pager') : null),
  sanThumbsPrev: (typeof document !== 'undefined' ? document.getElementById('san-thumbs-prev') : null),
  sanThumbsInfo: (typeof document !== 'undefined' ? document.getElementById('san-thumbs-info') : null),
  sanThumbsNext: (typeof document !== 'undefined' ? document.getElementById('san-thumbs-next') : null),
  fbChunkPager: (typeof document !== 'undefined' ? document.getElementById('fb-chunk-pager') : null),
  fbChunkPrev: (typeof document !== 'undefined' ? document.getElementById('fb-chunk-prev') : null),
  fbChunkInfo: (typeof document !== 'undefined' ? document.getElementById('fb-chunk-info') : null),
  fbChunkNext: (typeof document !== 'undefined' ? document.getElementById('fb-chunk-next') : null),
  rubricGradeAllBtn: (typeof document !== 'undefined' ? document.getElementById('rubric-grade-all-btn') : null),
  rubricStatusBanner: (typeof document !== 'undefined' ? document.getElementById('rubric-status-banner') : null),
  rubricStatusText: (typeof document !== 'undefined' ? document.getElementById('rubric-status-text') : null),
  rubricError: (typeof document !== 'undefined' ? document.getElementById('rubric-error') : null),
};

export const tallyBarState = { promoted: false };

export const tallyMountState = { initialMountDone: false };

export const katexRetryState = { bound: false };

export const SAN_THUMBS_PER_PAGE = 12;

export const sanThumbState = { urls: [] };

export const GENERIC_CORRECT_NOTE_PATTERNS = [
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

export const NOISY_INTERMEDIATE_NOTE_PATTERNS = [
  /first\s+recorded\s+student\s+work\s+line\s*\(no\s+step\s+0\s+prompt\s+present\)/i,
  /explanation\s+skipped\s+from\s+sequential\s+grading/i,
  /scratchwork\s+skipped\s+from\s+sequential\s+grading/i,
  /new\s+sub-part\s+equation\s*\(prior\s+step\s+is\s+not\s+an\s+equation\)/i,
];

export const API_URL_STORAGE_KEY = 'tally_api_base_url';

export const API_KEY_SESSION_KEY = 'tally_api_key';

export const RC_STATE_STORAGE_KEY = 'tally_review_state_v1';

export const rcState = {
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

export const OCR_CONCURRENCY = 3;

export const OCR_BATCH_SIZE = 40;

export const OCR_MAX_RETRIES = 3;

export const OCR_CHECKPOINT_DB = 'tally_ocr_checkpoints_v1';

export const OCR_CHECKPOINT_STORE = 'checkpoints';

export const OCR_CHECKPOINT_KEY = 'latest_sanitized_ocr';

export const OCR_CHECKPOINT_LS_KEY = 'tally_ocr_checkpoint_v1';

// Strictly sanitized-only checkpointing: stores ONLY anonymous SUB-xxxx OCR JSON.
// Never persists student names, original PDF bytes, or lookup_<stem>.csv data.

export const liveState = {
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

export const MAX_BLANK_PDF_PAGES = 3;

export const BLANK_PDF_MAX_HEIGHT = 3600;

export const rawRubricMetaMap = new WeakMap();

export const sumState = {
  batches: [], // [{ id, batch_label, feedback, source_name, page_count, student_count, isCurrentSession? }]
  lastSummary: null,
  isRunning: false,
  nextId: 1,
  currentAutoStagedRemoved: false,
};

export const nameMatchState = {
  roster: [],                 // unique parsed display names
  assignedBySubId: new Map(), // submission_id -> Student Name
  cropModeBySubId: new Map(), // submission_id -> 'box' | 'header'
  draggedName: null,
  draggedFromSubId: null,
  renderToken: 0,
};
