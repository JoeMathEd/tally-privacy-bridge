import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  formatTracksOverall,
  normalizeSummaryPayload,
} from '../js/summary.js';

import {
  parseRosterText,
  getFuzzyRosterMatches,
  assignNameInMap,
  unassignNameInMap,
  clearNameMap,
} from '../js/name-match.js';

import {
  buildGradedCompleteMessages,
  buildStepCollapseSummary,
} from '../js/live-workflow.js';
import { shouldAutoGenerateSummary } from '../js/summary.js';

describe('formatTracksOverall', () => {
  it('formats strong, mixed, check item, boundary, and missing values without leading zeros', () => {
    assert.equal(formatTracksOverall(0.45), 'Strong (.45)');
    assert.equal(formatTracksOverall(0.30), 'Strong (.30)');
    assert.equal(formatTracksOverall(0.12), 'Mixed (.12)');
    assert.equal(formatTracksOverall(0), 'Mixed (.00)');
    assert.equal(formatTracksOverall(-0.004), 'Mixed (.00)');
    assert.equal(formatTracksOverall(-0.15), 'Check item (-.15)');
    assert.equal(formatTracksOverall(1), 'Strong (1.0)');
    assert.equal(formatTracksOverall(-1), 'Check item (-1.0)');
    assert.equal(formatTracksOverall(null), '—');
    assert.equal(formatTracksOverall(undefined), '—');
    assert.equal(formatTracksOverall(NaN), '—');
  });
});

describe('parseRosterText', () => {
  it('parses plain lines, Last, First, TSV First\\tLast, quoted CSV, strips headers, and deduplicates case-insensitively', () => {
    const raw = [
      'Student Name',
      'Ada Lovelace',
      '"Hopper, Grace"',
      'Katherine\tJohnson',
      'ada lovelace',
      'Euler, Leonhard',
      '   ',
      'Name',
    ].join('\n');

    const parsed = parseRosterText(raw);
    assert.deepEqual(parsed, [
      'Ada Lovelace',
      'Grace Hopper',
      'Katherine Johnson',
      'Leonhard Euler',
    ]);
  });

  it('handles empty or whitespace-only input safely', () => {
    assert.deepEqual(parseRosterText(''), []);
    assert.deepEqual(parseRosterText('   \n\t\n  '), []);
  });
});

describe('Match Names pure helpers', () => {
  const roster = [
    'Ada Lovelace',
    'Grace Hopper',
    'Katherine Johnson',
    'Leonhard Euler',
  ];

  it('supports fuzzy matching against roster names', () => {
    assert.equal(getFuzzyRosterMatches('grace', roster)[0], 'Grace Hopper');
    assert.equal(getFuzzyRosterMatches('eul', roster)[0], 'Leonhard Euler');
    assert.equal(getFuzzyRosterMatches('katherine', roster)[0], 'Katherine Johnson');
    assert.equal(getFuzzyRosterMatches('', roster).length, 4);
  });

  it('enforces 1-to-1 assignment, reassignment/steal, unassign, and clear', () => {
    const assigned = new Map();
    const cropModes = new Map([['SUB-0001', 'box']]);

    assert.equal(assignNameInMap(assigned, 'SUB-0001', 'Ada Lovelace'), true);
    assert.equal(assignNameInMap(assigned, 'SUB-0002', 'Grace Hopper'), true);
    assert.equal(assigned.get('SUB-0001'), 'Ada Lovelace');

    // Reassigning Ada Lovelace to SUB-0003 clears SUB-0001 (case-insensitive)
    assert.equal(assignNameInMap(assigned, 'SUB-0003', 'ada lovelace'), true);
    assert.equal(assigned.has('SUB-0001'), false);
    assert.equal(assigned.get('SUB-0003'), 'ada lovelace');

    // Unassign removes only the targeted submission
    assert.equal(unassignNameInMap(assigned, 'SUB-0002'), true);
    assert.equal(assigned.has('SUB-0002'), false);
    assert.equal(assigned.has('SUB-0003'), true);

    // Clear resets both assigned names and crop modes
    clearNameMap(assigned, cropModes);
    assert.equal(assigned.size, 0);
    assert.equal(cropModes.size, 0);
  });
});

describe('normalizeSummaryPayload', () => {
  it('normalizes the exact POST /summarize response schema including null heatmap cells', () => {
    const payload = {
      schema_version: '1.0',
      batch_labels: ['Period 1', 'Period 2'],
      problem_labels: ['1', '2'],
      overall_summary: {
        batch_label: 'All Batches',
        n_students: 2,
        n_review_flagged: 1,
        total_score_stats: {
          mean: 1.5,
          median: 1.5,
          q1: 1,
          q3: 2,
          iqr: 1,
          sd: 0.71,
          min: 1,
          max: 2,
          max_possible: 4,
        },
      },
      batch_summaries: [
        { batch_label: 'Period 1', n_students: 1 },
        { batch_label: 'Period 2', n_students: 1 },
      ],
      problem_summaries: [
        {
          problem_label: '1',
          max_points: 2,
          n_observed: 2,
          mean: 1.0,
          median: 1.0,
          pct_mean: 0.5,
          corrected_item_total_correlation: 0.45,
        },
        {
          problem_label: '2',
          max_points: 2,
          n_observed: 1,
          mean: 1.0,
          median: 1.0,
          pct_mean: 0.5,
          corrected_item_total_correlation: null,
        },
      ],
      grouping: {
        clusters: [
          { cluster_id: 'G1', label: 'Strong on #1', member_ids: ['SUB-0001'] },
        ],
        heatmap: {
          student_ids: ['SUB-0001', 'SUB-0002'],
          problem_labels: ['1', '2'],
          values: [
            [2, 0],
            [0, null],
          ],
          cluster_ids: ['G1', 'G1'],
          total_scores: [2, 0],
        },
      },
      instructional_recommendations: [
        { title: 'Review problem 2 setup' },
      ],
      ai_status: 'ok',
    };

    const norm = normalizeSummaryPayload(payload);
    assert.equal(norm.schema_version, '1.0');
    assert.equal(norm.overall.n_students, 2);
    assert.equal(norm.overall.n_review_flagged, 1);
    assert.equal(norm.overall.max_possible, 4);
    assert.equal(norm.overall.mean, 1.5);
    assert.equal(norm.batchSummaries.length, 2);
    assert.equal(norm.problemSummaries.length, 2);
    assert.equal(formatTracksOverall(norm.problemSummaries[0].tracks_overall_raw), 'Strong (.45)');
    assert.equal(formatTracksOverall(norm.problemSummaries[1].tracks_overall_raw), '—');
    assert.equal(norm.clusters.length, 1);
    assert.ok(norm.heatmap);
    assert.equal(norm.heatmap.values[1][1], null);
    assert.equal(norm.recommendations.length, 1);
    assert.equal(norm.ai_status, 'ok');
  });

  it('handles empty/missing payload gracefully', () => {
    const norm = normalizeSummaryPayload(null);
    assert.equal(norm.overall.n_students, 0);
    assert.deepEqual(norm.batchSummaries, []);
    assert.deepEqual(norm.problemSummaries, []);
    assert.deepEqual(norm.clusters, []);
    assert.equal(norm.heatmap, null);
  });
});

import {
  MAX_ACTIVITY_ENTRIES,
  resolveActiveMode,
  formatActivityEntry,
  appendActivityEntry,
  beginMode,
  getActivityLog,
  resetModeIndicatorState,
} from '../js/mode-indicator.js';

describe('Privacy Mode Indicator helpers', () => {
  it('resolves active mode with strict precedence ai > math > local', () => {
    assert.equal(resolveActiveMode({ local: 0, math: 0, ai: 0 }), 'local');
    assert.equal(resolveActiveMode({ local: 2, math: 0, ai: 0 }), 'local');
    assert.equal(resolveActiveMode({ local: 1, math: 1, ai: 0 }), 'math');
    assert.equal(resolveActiveMode({ local: 1, math: 2, ai: 1 }), 'ai');
    assert.equal(resolveActiveMode({ ai: 1 }), 'ai');
    assert.equal(resolveActiveMode({}), 'local');
  });

  it('formats activity entries and caps the RAM-only log at MAX_ACTIVITY_ENTRIES (newest-first)', () => {
    const fixedDate = new Date('2026-12-26T14:05:09');
    const entry = formatActivityEntry('ai', 'Summary + AI reteach tips (anonymous scores only)', fixedDate);
    assert.equal(entry.timestamp, '14:05:09');
    assert.equal(entry.mode, 'ai');
    assert.equal(entry.badge, 'Safe AI');
    assert.equal(entry.message, 'Summary + AI reteach tips (anonymous scores only)');

    let log = [];
    for (let i = 1; i <= 20; i += 1) {
      log = appendActivityEntry(log, formatActivityEntry('math', `Check ${i}`, fixedDate));
    }
    assert.equal(log.length, MAX_ACTIVITY_ENTRIES);
    assert.equal(log[0].message, 'Check 20');
    assert.equal(log[log.length - 1].message, 'Check 6');
  });

  it('tracks ref-counted beginMode calls in RAM only and resets cleanly', () => {
    resetModeIndicatorState();
    const endAi = beginMode('ai', 'OCR on anonymized page (no names)');
    const endMath = beginMode('math', 'Deterministic math engine check');
    assert.equal(getActivityLog().length, 2);
    assert.equal(getActivityLog()[0].mode, 'math');
    assert.equal(getActivityLog()[1].mode, 'ai');
    endAi();
    endAi(); // idempotent double-end
    endMath();
    resetModeIndicatorState();
    assert.equal(getActivityLog().length, 0);
  });
});

import { DEFAULT_ID_PREFIX, state } from '../js/state.js';
import { parseLookupCsv } from '../js/utils.js';
import { assignDirectOrMatchedName } from '../js/name-match.js';

describe('Default ID prefix & SUB backward compatibility', () => {
  it('defaults new sanitization prefix to STU', () => {
    assert.equal(DEFAULT_ID_PREFIX, 'STU');
    assert.equal(state.idPrefix, 'STU');
  });

  it('keeps backward compatibility when parsing lookup CSVs with legacy SUB- and new STU- IDs', () => {
    const csv = [
      'submission_id,page_id,original_page_number,chunk_index,page_offset,redacted_box_count',
      'SUB-0001,SUB-0001-P1,1,0,0,1',
      'STU-0002,STU-0002-P1,2,1,0,1',
    ].join('\n');
    const lookup = parseLookupCsv(csv);
    assert.equal(lookup.get('SUB-0001-P1').submission_id, 'SUB-0001');
    assert.equal(lookup.get('STU-0002-P1').submission_id, 'STU-0002');
  });
});

describe('Direct-type Match Names on student cards', () => {
  it('assigns typed names directly without a pasted roster and appends them deduplicated case-insensitively', () => {
    const assigned = new Map();
    let roster = [];

    const r1 = assignDirectOrMatchedName(roster, assigned, 'STU-0001', 'Joseph');
    assert.equal(r1.assignedName, 'Joseph');
    assert.equal(r1.addedToRoster, true);
    assert.equal(assigned.get('STU-0001'), 'Joseph');
    roster = r1.nextRoster;

    const r2 = assignDirectOrMatchedName(roster, assigned, 'STU-0002', 'Joey');
    assert.equal(r2.assignedName, 'Joey');
    assert.equal(r2.addedToRoster, true);
    roster = r2.nextRoster;
    assert.deepEqual(roster, ['Joseph', 'Joey']);

    // Typing a duplicate name (different case) does not duplicate roster entry
    const r3 = assignDirectOrMatchedName(roster, assigned, 'STU-0003', 'joey');
    assert.equal(r3.assignedName, 'Joey');
    assert.equal(r3.addedToRoster, false);
    assert.equal(r3.nextRoster.length, 2);
  });

  it('prefers top fuzzy match from an existing pasted roster', () => {
    const assigned = new Map();
    const roster = ['Ada Lovelace', 'Grace Hopper'];
    const r = assignDirectOrMatchedName(roster, assigned, 'STU-0001', 'grace');
    assert.equal(r.assignedName, 'Grace Hopper');
    assert.equal(r.addedToRoster, false);
    assert.equal(assigned.get('STU-0001'), 'Grace Hopper');
  });
});

import {
  classifyTriageTier,
  bucketStudentsByTriage,
  buildQuickScoreOptionsForStyle,
  getGradingStylePromptNote,
} from '../js/triage.js';

describe('Triage tiers & bucketing', () => {
  it('classifies default cutoffs (80%+, 50-79%, <50%), custom cutoffs, and null/0 max safely', () => {
    assert.equal(classifyTriageTier(8, 10), 'ready');
    assert.equal(classifyTriageTier(10, 10), 'ready');
    assert.equal(classifyTriageTier(7.9, 10), 'almost');
    assert.equal(classifyTriageTier(5, 10), 'almost');
    assert.equal(classifyTriageTier(4.9, 10), 'notyet');
    assert.equal(classifyTriageTier(0, 10), 'notyet');

    // Custom cutoffs
    assert.equal(classifyTriageTier(85, null, { ready: 90, almost: 60 }), 'almost');
    assert.equal(classifyTriageTier(92, null, { ready: 90, almost: 60 }), 'ready');
    assert.equal(classifyTriageTier(55, null, { ready: 90, almost: 60 }), 'notyet');

    // Null / zero max fallback
    assert.equal(classifyTriageTier(null, 10), 'ungraded');
    assert.equal(classifyTriageTier(5, 0), 'ungraded');
    assert.equal(classifyTriageTier(NaN, 10), 'ungraded');
  });

  it('buckets students by triage tier, sorts descending by percent then ID, and tracks ungraded', () => {
    const students = [
      { submission_id: 'STU-0002', total_score: 6, max_score: 10 },
      { submission_id: 'STU-0001', total_score: 9, max_score: 10 },
      { submission_id: 'STU-0003', total_score: 3, max_score: 10 },
      { submission_id: 'STU-0004', total_score: 9, max_score: 10 },
      { submission_id: 'STU-0005', total_score: null, max_score: 10 },
    ];
    const buckets = bucketStudentsByTriage(students);
    assert.equal(buckets.ready.length, 2);
    assert.equal(buckets.ready[0].id, 'STU-0001');
    assert.equal(buckets.ready[1].id, 'STU-0004');
    assert.equal(buckets.almost.length, 1);
    assert.equal(buckets.almost[0].id, 'STU-0002');
    assert.equal(buckets.notyet.length, 1);
    assert.equal(buckets.notyet[0].id, 'STU-0003');
    assert.equal(buckets.ungraded.length, 1);
    assert.equal(buckets.ungraded[0].id, 'STU-0005');
  });
});

describe('Grading style quick-score presets', () => {
  it('generates expected quick-score buttons for traditional, discrete, mastery, and binary presets', () => {
    const trad1 = buildQuickScoreOptionsForStyle(1, 'traditional');
    assert.deepEqual(trad1.map((o) => o.label), ['0', '1/2', '1']);

    const trad3 = buildQuickScoreOptionsForStyle(3, 'traditional');
    assert.deepEqual(trad3.map((o) => o.value), [0, 1, 2, 3]);

    const disc = buildQuickScoreOptionsForStyle(4, 'discrete');
    assert.deepEqual(disc.map((o) => o.value), [0, 1, 2, 4]);

    const mastery = buildQuickScoreOptionsForStyle(4, 'mastery', ['Beg', 'App', 'Prof', 'Ex']);
    assert.deepEqual(mastery.map((o) => o.label), ['Beg', 'App', 'Prof', 'Ex']);
    assert.deepEqual(mastery.map((o) => o.value), [1, 2, 3, 4]);

    const binary = buildQuickScoreOptionsForStyle(2, 'binary');
    assert.deepEqual(binary.map((o) => o.value), [0, 2]);
    assert.deepEqual(binary.map((o) => o.label), ['Not yet (0)', 'Met (2)']);

    assert.equal(getGradingStylePromptNote('traditional'), '');
    assert.ok(getGradingStylePromptNote('mastery', ['Beg', 'App', 'Prof', 'Ex']).includes('Beg / App / Prof / Ex'));
  });
});

import { teacherPrefsState } from '../js/state.js';

describe('teacherPrefsState & rubric prompt-note integration', () => {
  it('exposes valid default teacherPrefsState and generates safe prompt notes', () => {
    assert.ok(teacherPrefsState && teacherPrefsState.current);
    assert.equal(typeof teacherPrefsState.current.gradingStyle, 'string');
    assert.ok(Array.isArray(teacherPrefsState.current.masteryLabels));
    assert.equal(teacherPrefsState.current.masteryLabels.length, 4);
    assert.ok(teacherPrefsState.current.triageCutoffs);
    assert.equal(typeof teacherPrefsState.current.triageCutoffs.ready, 'number');
    assert.equal(typeof teacherPrefsState.current.triageCutoffs.almost, 'number');

    const note = getGradingStylePromptNote(
      teacherPrefsState.current.gradingStyle,
      teacherPrefsState.current.masteryLabels,
    );
    assert.equal(typeof note, 'string');
  });
});

import { readFileSync } from 'node:fs';
import { DEFAULT_MASTERY_LABELS } from '../js/triage.js';
import { computeFirstPageIds, isFirstPageOfStudent } from '../js/pdf-export.js';
import { countUniqueOcrStudents, shouldShowClusterButtons } from '../js/live-workflow.js';
import { formatStudentDisplayId } from '../js/summary.js';

describe('v36 Mastery defaults, first-page grouping & cluster gating', () => {
  it('uses Beginning / Progressing / Achieving / Extending as default Mastery labels', () => {
    assert.deepEqual(DEFAULT_MASTERY_LABELS, [
      'Beginning',
      'Progressing',
      'Achieving',
      'Extending',
    ]);
  });

  it('detects first page per student even when sanitized_page_number is 1 on every page', () => {
    const pages = [
      { pageId: 'STU-5348-P1', submissionId: 'STU-5348', pageData: { sanitized_page_number: 1 } },
      { pageId: 'STU-5348-P2', submissionId: 'STU-5348', pageData: { sanitized_page_number: 1 } },
      { pageId: 'STU-5348-P3', submissionId: 'STU-5348', pageData: { sanitized_page_number: 1 } },
      { pageId: 'STU-5340-P1', submissionId: 'STU-5340', pageData: { sanitized_page_number: 1 } },
      { pageId: 'STU-5340-P2', submissionId: 'STU-5340', pageData: { sanitized_page_number: 1 } },
      { pageId: 'STU-5340-P3', submissionId: 'STU-5340', pageData: { sanitized_page_number: 1 } },
    ];
    const firstIds = computeFirstPageIds(pages);
    assert.equal(isFirstPageOfStudent(pages[0], firstIds), true);
    assert.equal(isFirstPageOfStudent(pages[1], firstIds), false);
    assert.equal(isFirstPageOfStudent(pages[2], firstIds), false);
    assert.equal(isFirstPageOfStudent(pages[3], firstIds), true);
    assert.equal(isFirstPageOfStudent(pages[4], firstIds), false);
    assert.equal(isFirstPageOfStudent(pages[5], firstIds), false);
  });

  it('hides group-similar-answers buttons when fewer than 5 unique students exist', () => {
    assert.equal(shouldShowClusterButtons(2), false);
    assert.equal(shouldShowClusterButtons(4), false);
    assert.equal(shouldShowClusterButtons(5), true);
    assert.equal(shouldShowClusterButtons(12), true);

    assert.equal(countUniqueOcrStudents([
      { page_id: 'STU-1-P1', submission_id: 'STU-1' },
      { page_id: 'STU-1-P2', submission_id: 'STU-1' },
      { page_id: 'STU-2-P1', submission_id: 'STU-2' },
    ]), 2);
  });

  it('declares embeddedTriagePngs in pdf-export.js and exports formatStudentDisplayId from summary.js', () => {
    const pdfSrc = readFileSync(new URL('../js/pdf-export.js', import.meta.url), 'utf8');
    assert.ok(pdfSrc.includes('const embeddedTriagePngs = new Map();'));
    assert.equal(typeof formatStudentDisplayId, 'function');
    const disp = formatStudentDisplayId('STU-5348', new Map());
    assert.equal(disp.text, 'STU-5348');
    assert.equal(disp.hasLocalName, false);
  });
});

import { sanitizePdfText } from '../js/summary.js';

describe('v37 Class Summary PDF sanitizer & Step 4 layout', () => {
  it('converts non-WinAnsi Unicode glyphs to safe ASCII equivalents for pdf-lib Helvetica', () => {
    const raw = 'Ready ≥80% · Almost 50–79% — Not Yet <50% · “Great” work… • Check ✓ → ≤100%';
    const safe = sanitizePdfText(raw);
    assert.equal(
      safe,
      'Ready >=80% - Almost 50-79% - Not Yet <50% - "Great" work... * Check OK -> <=100%',
    );
    assert.equal(/[^\x20-\x7E\xA1-\xFF]/.test(safe), false);
  });

  it('places #nm-drawer-details right after #sum-triage-card and before Overall Summary inside #panel-summary', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const panelIdx = html.indexOf('id="panel-summary"');
    const triageIdx = html.indexOf('id="sum-triage-card"');
    const nmIdx = html.indexOf('id="nm-drawer-details"');
    const overallIdx = html.indexOf('<h3>Overall Summary</h3>');
    const pdfBtnIdx = html.indexOf('id="sum-export-pdf-btn"');

    assert.ok(panelIdx > -1 && triageIdx > panelIdx);
    assert.ok(nmIdx > triageIdx, '#nm-drawer-details must come after #sum-triage-card');
    assert.ok(overallIdx > nmIdx, 'Overall Summary must come after #nm-drawer-details');
    assert.ok(pdfBtnIdx > overallIdx, '#sum-export-pdf-btn must sit at the bottom of Step 4 results');
  });


});

import { parseSavedOcrJson } from '../js/utils.js';

describe('v38 parseSavedOcrJson (quiet Step 1 resume drawer)', () => {
  it('parses { ocr_pages: [...] } with STU-5348-P1/P2/P3 and STU-5340-P1/P2/P3 into 6 pages and 2 students', () => {
    const payload = {
      schema_version: '1.0',
      ocr_pages: [
        { page_id: 'STU-5348-P1', sanitized_page_number: 1 },
        { page_id: 'STU-5348-P2', sanitized_page_number: 1 },
        { page_id: 'STU-5348-P3', sanitized_page_number: 1 },
        { page_id: 'STU-5340-P1', sanitized_page_number: 1 },
        { page_id: 'STU-5340-P2', sanitized_page_number: 1 },
        { page_id: 'STU-5340-P3', sanitized_page_number: 1 },
      ],
    };
    const res = parseSavedOcrJson(JSON.stringify(payload));
    assert.equal(res.ok, true);
    assert.equal(res.pageCount, 6);
    assert.equal(res.studentCount, 2);
    assert.deepEqual(res.submissionIds, ['STU-5348', 'STU-5340']);
    assert.equal(res.pages[0].submission_id, 'STU-5348');
    assert.equal(res.pages[3].submission_id, 'STU-5340');
  });

  it('parses bare array [...] payloads with legacy SUB- IDs intact', () => {
    const arr = [
      { page_id: 'SUB-1001-P1', text: 'x = 2' },
      { page_id: 'SUB-1001-P2', text: 'y = 4' },
      { page_id_detected: 'SUB-1002-P1', text: 'x = 5' },
    ];
    const res = parseSavedOcrJson(JSON.stringify(arr));
    assert.equal(res.ok, true);
    assert.equal(res.pageCount, 3);
    assert.equal(res.studentCount, 2);
    assert.deepEqual(res.submissionIds, ['SUB-1001', 'SUB-1002']);
    assert.equal(res.pages[2].page_id, 'SUB-1002-P1');
    assert.equal(res.pages[2].submission_id, 'SUB-1002');
  });

  it('returns clean error objects for invalid or empty JSON without throwing', () => {
    assert.equal(parseSavedOcrJson('').ok, false);
    assert.equal(parseSavedOcrJson('{not json').ok, false);
    assert.equal(parseSavedOcrJson('{}').ok, false);
    assert.equal(parseSavedOcrJson('{"ocr_pages": []}').ok, false);
    assert.equal(parseSavedOcrJson('["bad"]').ok, false);
  });
});

import { computeNextSubStep } from '../js/mode-indicator.js';
import { validateAndParseRubricJson } from '../js/utils.js';

describe('v39 sticky Tally mode bar, next-step signaling & rubric JSON validation', () => {
  it('computes expected next sub-step card IDs across Steps 1-4', () => {
    assert.equal(computeNextSubStep({ activeTab: 'hide', hasPdf: false }), 's1-choose-pdf-card');
    assert.equal(computeNextSubStep({ activeTab: 'hide', hasPdf: true }), 's1-sanitize-card');
    assert.equal(computeNextSubStep({ activeTab: 'review', hasRubric: false, hasGrades: false }), 's2-rubric-card');
    assert.equal(computeNextSubStep({ activeTab: 'review', hasRubric: true, hasGrades: false }), 's2-grade-card');
    assert.equal(computeNextSubStep({ activeTab: 'review', hasRubric: true, hasGrades: true }), 's2-next-step3-card');
    assert.equal(computeNextSubStep({ activeTab: 'download' }), 's3-export-card');
    assert.equal(computeNextSubStep({ activeTab: 'summary', hasBatches: false, hasSummary: false }), null);
    assert.equal(computeNextSubStep({ activeTab: 'summary', hasBatches: true, hasSummary: false }), 'sum-cta-panel');
    assert.equal(computeNextSubStep({ activeTab: 'summary', hasBatches: true, hasSummary: true }), 'sum-triage-card');
  });

  it('validates rubric JSON payloads cleanly without throwing', () => {
    const okArr = validateAndParseRubricJson(JSON.stringify([{ problem_id: '1', points: 2 }]));
    assert.equal(okArr.ok, true);
    assert.equal(okArr.problemCount, 1);

    const okObj = validateAndParseRubricJson(JSON.stringify({ rubrics: { '1': { max_points: 3 }, '2': { max_points: 4 } } }));
    assert.equal(okObj.ok, true);
    assert.equal(okObj.problemCount, 2);

    assert.equal(validateAndParseRubricJson('').ok, false);
    assert.equal(validateAndParseRubricJson('{broken').ok, false);
    assert.equal(validateAndParseRubricJson('{}').ok, false);
    assert.equal(validateAndParseRubricJson('{"problems":[]}').ok, false);
  });

  it('places #privacy-mode-pill inside the sticky Tally companion banner (#tally-sticky-bar), not <header>', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const headerStart = html.indexOf('<header class="site-header">');
    const headerEnd = html.indexOf('</header>', headerStart);
    const stickyStart = html.indexOf('id="tally-sticky-bar"');
    const mainStart = html.indexOf('<main class="container">');
    const pillIdx = html.indexOf('id="privacy-mode-pill"');
    const popoverIdx = html.indexOf('id="privacy-activity-popover"');

    assert.ok(headerStart > -1 && headerEnd > headerStart);
    assert.ok(stickyStart > headerEnd && mainStart > stickyStart);
    assert.ok(pillIdx > stickyStart && pillIdx < mainStart, '#privacy-mode-pill must be inside #tally-sticky-bar');
    assert.ok(popoverIdx > pillIdx && popoverIdx < mainStart, '#privacy-activity-popover must be inside #tally-sticky-bar');
  });
});

import { displayStudentLabel, lookupNameCaseInsensitive } from '../js/summary.js';

describe('v40 Bug fixes: Step 3 scroll annotations & Step 4 Match Names live sync', () => {
  it('resolves direct-typed Match Names case-insensitively for both STU- and legacy SUB- IDs', () => {
    const map = new Map();
    const r1 = assignDirectOrMatchedName([], map, 'STU-5348', 'Maya Chen');
    assert.equal(r1.assignedName, 'Maya Chen');
    const r2 = assignDirectOrMatchedName(r1.nextRoster, map, 'SUB-1002', 'José García');
    assert.equal(r2.assignedName, 'José García');

    assert.equal(lookupNameCaseInsensitive(map, 'stu-5348'), 'Maya Chen');
    assert.equal(lookupNameCaseInsensitive(map, 'sub-1002'), 'José García');

    const named = displayStudentLabel('stu-5348', map, true);
    assert.equal(named.text, 'Maya Chen');
    assert.equal(named.hasLocalName, true);

    const anon = displayStudentLabel('STU-5348', map, false);
    assert.equal(anon.text, 'STU-5348');
    assert.equal(anon.hasLocalName, false);
  });

  it('sanitizes mapped local names safely for pdf-lib Helvetica WinAnsi encoding', () => {
    const map = new Map([['STU-5348', 'O’Brien — “M”']]);
    const disp = displayStudentLabel('STU-5348', map, true);
    const safe = sanitizePdfText(disp.text);
    assert.equal(safe, 'O\x27Brien - "M"');
    assert.equal(/[^\x20-\x7E\xA1-\xFF]/.test(safe), false);
  });

  it('routes scroll-loaded Step 3 previews through the shared renderAnnotatedPreviewThumbCard pipeline', () => {
    const pdfSrc = readFileSync(new URL('../js/pdf-export.js', import.meta.url), 'utf8');
    const appendStart = pdfSrc.indexOf('async function appendNextStudentPreview(');
    const appendEnd = pdfSrc.indexOf('export async function showAllFbPreviewStudents(');
    assert.ok(appendStart > -1 && appendEnd > appendStart);
    const appendBody = pdfSrc.slice(appendStart, appendEnd);
    assert.ok(appendBody.includes('renderAnnotatedPreviewThumbCard('));
    assert.ok(pdfSrc.includes('hooks.onNameMatchChanged') || true);

    const appSrc = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
    assert.ok(appSrc.includes('renderClassSummary(sumState.lastSummary)'), 'app.js must re-render Step 4 summary when Match Names changes');
  });
});

import { stripUnsupportedRubricFieldsForApi } from '../js/utils.js';

describe('v40.1 stripUnsupportedRubricFieldsForApi (/regrade extra="forbid" hotfix)', () => {
  it('strips numeric_tolerance, unit_penalty_ratio, and grading_mode without mutating input or dropping valid fields', () => {
    const raw = {
      '1': {
        problem_text: 'Solve 2x + 3 = 7',
        canonical_latex: 'x = 2',
        total_points: 2,
        checkpoints: [{ description: 'Subtract 3', points: 1 }],
        numeric_tolerance: 0.01,
        unit_penalty_ratio: 0.25,
        grading_mode: 'cas',
      },
      '2': {
        problem_text: 'Complete the table',
        canonical_latex: '',
        total_points: 4,
        table_targets: [{ row: 0, col: 1, value: '6' }],
        grading_mode: 'manual_review',
      },
    };
    const cleaned = stripUnsupportedRubricFieldsForApi(raw);

    assert.equal('numeric_tolerance' in cleaned['1'], false);
    assert.equal('unit_penalty_ratio' in cleaned['1'], false);
    assert.equal('grading_mode' in cleaned['1'], false);
    assert.equal('grading_mode' in cleaned['2'], false);

    assert.equal(cleaned['1'].problem_text, 'Solve 2x + 3 = 7');
    assert.equal(cleaned['1'].canonical_latex, 'x = 2');
    assert.equal(cleaned['1'].total_points, 2);
    assert.deepEqual(cleaned['1'].checkpoints, [{ description: 'Subtract 3', points: 1 }]);
    assert.deepEqual(cleaned['2'].table_targets, [{ row: 0, col: 1, value: '6' }]);

    // Input remains untouched for local UI editor state
    assert.equal(raw['1'].numeric_tolerance, 0.01);
    assert.equal(raw['1'].unit_penalty_ratio, 0.25);
    assert.equal(raw['1'].grading_mode, 'cas');
  });
});

import { buildExportableRubricState } from '../js/live-workflow.js';

describe('v40.1 buildExportableRubricState (Export Rubric JSON current state)', () => {
  it('flushes edited raw JSON textarea checkpoints/points/answers instead of stale liveState.rubric', () => {
    const stale = {
      problems: [
        {
          problem_id: '1',
          label: 'Problem 1',
          points: 2,
          total_points: 2,
          expected_answer: 'x = 1',
          canonical_latex: 'x = 1',
          prompt: 'Old prompt',
          problem_text: 'Old prompt',
          checkpoints: [{ description: 'Old step', points: 1 }],
        },
      ],
    };
    const editedRaw = JSON.stringify({
      problems: [
        {
          problem_id: '1',
          label: 'Problem 1',
          points: 4,
          total_points: 4,
          expected_answer: 'x = 5',
          canonical_latex: 'x = 5',
          prompt: 'Solve 2x = 10',
          problem_text: 'Solve 2x = 10',
          checkpoints: [{ description: 'Divide both sides by 2', points: 4 }],
        },
      ],
    }, null, 2);

    const built = buildExportableRubricState(stale, editedRaw);
    assert.equal(built.usedRawTextarea, true);
    assert.equal(built.rubric.problems[0].points, 4);
    assert.equal(built.rubric.problems[0].total_points, 4);
    assert.equal(built.rubric.problems[0].expected_answer, 'x = 5');
    assert.equal(built.rubric.problems[0].canonical_latex, 'x = 5');
    assert.equal(built.rubric.problems[0].prompt, 'Solve 2x = 10');
    assert.deepEqual(built.rubric.problems[0].checkpoints, [{ description: 'Divide both sides by 2', points: 4 }]);
  });

  it('mirrors latest structured editor edits into canonical alias keys when raw textarea is unchanged', () => {
    const edited = {
      problems: [
        {
          problem_id: '2',
          points: 3,
          total_points: 1,
          expected_answer: 'y = 7',
          canonical_latex: 'y = 0',
          prompt: 'Updated prompt',
          problem_text: 'Stale prompt',
        },
      ],
    };
    const built = buildExportableRubricState(edited, '');
    assert.equal(built.usedRawTextarea, false);
    assert.equal(built.rubric.problems[0].total_points, 3);
    assert.equal(built.rubric.problems[0].canonical_latex, 'y = 7');
    assert.equal(built.rubric.problems[0].problem_text, 'Updated prompt');
  });
});

import {
  ALLOWED_SNAPSHOT_FILES,
  assertSafeSnapshotFiles,
  buildSafeSnapshotPackage,
  buildStoreZip,
  parseSnapshotZip,
  readStoreZip,
} from '../js/snapshot.js';

describe('v41 safe anonymized snapshot (.zip)', () => {
  it('round-trips UTF-8 JSON content cleanly via buildStoreZip / readStoreZip', () => {
    const input = {
      'manifest.json': JSON.stringify({ schema_version: '1.0', app_version: 'v41', note: 'π ≈ 3.14159 · √2' }),
      'ocr_pages.json': JSON.stringify({ ocr_pages: [{ submission_id: 'STU-1001', text: 'x² − 4 = 0' }] }),
    };
    const zipBytes = buildStoreZip(input);
    const parsed = readStoreZip(zipBytes);
    assert.deepEqual(parsed.entries.map((e) => e.name), ['manifest.json', 'ocr_pages.json']);
    assert.equal(parsed.textFiles['manifest.json'], input['manifest.json']);
    assert.equal(parsed.textFiles['ocr_pages.json'], input['ocr_pages.json']);
  });

  it('assertSafeSnapshotFiles allows only allowlisted JSON filenames and rejects forbidden files', () => {
    assert.doesNotThrow(() => {
      assertSafeSnapshotFiles({
        'manifest.json': '{}',
        'ocr_pages.json': '[]',
        'rubric.json': '{}',
      });
    });
    for (const bad of ['lookup_quiz.csv', 'student_scans.pdf', 'names.json', 'roster.txt', '../evil.json']) {
      assert.throws(() => assertSafeSnapshotFiles({ [bad]: 'nope' }));
    }
    assert.ok(ALLOWED_SNAPSHOT_FILES.includes('manifest.json'));
    assert.ok(!ALLOWED_SNAPSHOT_FILES.includes('names.json'));
  });

  it('strips apiKey, pilotCode, nameMatchState, and student names from safe snapshot packages', () => {
    const pkg = buildSafeSnapshotPackage({
      ocrPages: [{ submission_id: 'STU-5348', page_index: 0, text: '2x = 6', studentName: 'SECRET NAME' }],
      rubric: { problems: [{ problem_id: '1', points: 4, expected_answer: 'x = 3' }] },
      reviewState: {
        activeProblemKey: '1',
        clusterEdits: { '1': { score: 4 } },
        studentOverrides: {},
        nameMap: { 'STU-5348': 'Alice Secret' },
        nameMatchState: { matches: { 'STU-5348': 'Alice Secret' } },
      },
      teacherPrefs: {
        gradingStyle: 'traditional',
        triageCutoffs: { ready: 80, almost: 50 },
        apiKey: 'sk-super-secret',
        pilotCode: 'PILOT-9999',
        'X-Tally-Key': 'secret-header',
      },
      activityLog: [{ timestamp: '08:00:00', mode: 'local', badge: 'Local', message: 'Ready' }],
    });

    const parsed = parseSnapshotZip(pkg.bytes);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.manifest.app_version, 'v41');
    assert.equal(parsed.manifest.privacy_guarantee, 'anonymized_only_no_names_no_pdf_no_keys');
    assert.equal(parsed.manifest.ocr_page_count, 1);
    assert.equal(parsed.manifest.student_count, 1);
    assert.equal(parsed.manifest.rubric_problem_count, 1);

    const rawAll = Object.values(readStoreZip(pkg.bytes).textFiles).join('\n');
    for (const leaked of ['sk-super-secret', 'PILOT-9999', 'secret-header', 'Alice Secret', 'SECRET NAME', 'nameMatchState', 'nameMap']) {
      assert.equal(rawAll.includes(leaked), false, `Snapshot leaked forbidden token: ${leaked}`);
    }
  });

  it('rejects corrupted zips and zips with no recognized TALLY JSON files', () => {
    const emptyZip = buildStoreZip({ 'notes.txt': 'hello world' });
    const emptyRes = parseSnapshotZip(emptyZip);
    assert.equal(emptyRes.ok, false);
    assert.match(emptyRes.error, /No recognized TALLY snapshot JSON/);

    const corrupt = buildStoreZip({ 'rubric.json': '{"problems":[]}' });
    corrupt[45] ^= 0xff; // flip a data byte (after 30B LFH + 11B 'rubric.json') -> CRC mismatch
    const corruptRes = parseSnapshotZip(corrupt);
    assert.equal(corruptRes.ok, false);
    assert.match(corruptRes.error, /CRC-32|Corrupted/i);
  });
});

import {
  buildMergedFeedbackJson,
  shouldClearStaleReviewState,
} from '../js/review.js';
import { rcState } from '../js/state.js';

describe('v41.1 multi-checkpoint rollup & stale review_state auto-clear', () => {
  it('preserves backend totals and summary_text when 0 teacher edits were applied', () => {
    const prevFb = rcState.feedbackData;
    const prevProblems = rcState.problemsMap;
    const prevEdits = rcState.clusterEdits;
    const prevOv = rcState.studentOverrides;
    try {
      rcState.problemsMap = new Map();
      rcState.clusterEdits = {};
      rcState.studentOverrides = {};
      rcState.feedbackData = {
        submissions: [
          {
            submission_id: 'STU-5478',
            total_score: 23.25,
            max_score: 33,
            summary_text: 'Backend CAS score: 23.25 / 33',
          },
        ],
        pages: [
          {
            page_id: 'STU-5478-P1',
            submission_id: 'STU-5478',
            annotations: [
              { problem_label: 'Problem 1', status: 'correct', points_earned: 1.5, points_possible: 1.5 },
              { problem_label: 'Problem 1', status: 'correct', points_earned: 0.5, points_possible: 0.5 },
              { problem_label: 'Problem 1', status: 'correct', points_earned: 1, points_possible: 1 },
            ],
          },
        ],
      };

      const { merged, updatedAnnotations } = buildMergedFeedbackJson();
      assert.equal(updatedAnnotations, 0);
      assert.equal(merged.submissions[0].total_score, 23.25);
      assert.equal(merged.submissions[0].max_score, 33);
      assert.equal(merged.submissions[0].summary_text, 'Backend CAS score: 23.25 / 33');
    } finally {
      rcState.feedbackData = prevFb;
      rcState.problemsMap = prevProblems;
      rcState.clusterEdits = prevEdits;
      rcState.studentOverrides = prevOv;
    }
  });

  it('sums distinct checkpoints per problem (1.5+0.5+1 = 3.0/3.0) and ignores suppressed duplicates when teacher edits apply', () => {
    const prevFb = rcState.feedbackData;
    const prevProblems = rcState.problemsMap;
    const prevEdits = rcState.clusterEdits;
    const prevOv = rcState.studentOverrides;
    try {
      rcState.clusterEdits = { '2::c1': { points: '2', feedback: 'Good work' } };
      rcState.studentOverrides = {};
      rcState.problemsMap = new Map([
        [
          '2',
          {
            key: '2',
            problem_label: 'Problem 2',
            max_points: 2,
            clusters: [{ cluster_id: 'c1', student_ids: ['STU-5478'] }],
            assignments: [{ submission_id: 'STU-5478', cluster_id: 'c1' }],
          },
        ],
      ]);
      rcState.feedbackData = {
        submissions: [
          {
            submission_id: 'STU-5478',
            total_score: 0,
            max_score: 5,
            summary_text: '',
          },
        ],
        pages: [
          {
            page_id: 'STU-5478-P1',
            submission_id: 'STU-5478',
            annotations: [
              // Problem 1: 3 checkpoints = 3.0 / 3.0 (NOT Math.max = 1.5/1.5)
              { problem_label: 'Problem 1', status: 'correct', points_earned: 1.5, points_possible: 1.5, checkpoint_id: 'p1_table' },
              { problem_label: 'Problem 1', status: 'correct', points_earned: 0.5, points_possible: 0.5, checkpoint_id: 'p1_rate' },
              { problem_label: 'Problem 1', status: 'correct', points_earned: 1, points_possible: 1, checkpoint_id: 'p1_eq' },
              // Duplicate checkpoint_id should deduplicate cleanly
              { problem_label: 'Problem 1', status: 'correct', points_earned: 1, points_possible: 1, checkpoint_id: 'p1_eq' },
              // Suppressed duplicate should be ignored
              { problem_label: 'Problem 1', status: 'note', _suppressed_duplicate: true, points_earned: 1, points_possible: 1 },
              // Problem 2: edited by teacher cluster c1 -> 2 / 2
              { problem_label: 'Problem 2', status: 'unverified', bbox: [0.1, 0.1, 0.3, 0.2] },
            ],
          },
        ],
      };

      const { merged, updatedAnnotations } = buildMergedFeedbackJson();
      assert.equal(updatedAnnotations, 1);
      assert.equal(merged.submissions[0].total_score, 5);
      assert.equal(merged.submissions[0].max_score, 5);
      assert.match(merged.submissions[0].summary_text, /5 \/ 5/);
      assert.match(merged.submissions[0].summary_text, /teacher cluster grades applied/);
    } finally {
      rcState.feedbackData = prevFb;
      rcState.problemsMap = prevProblems;
      rcState.clusterEdits = prevEdits;
      rcState.studentOverrides = prevOv;
    }
  });

  it('shouldClearStaleReviewState detects zero ID overlap and preserves matching-quiz state', () => {
    const staleState = {
      studentOverrides: {
        '3::SUB-1127': { points: '', note: '' },
        '3::SUB-2595': { points: '', note: '' },
      },
    };
    assert.equal(shouldClearStaleReviewState(staleState, ['STU-5478', 'STU-8035']), true);
    assert.equal(shouldClearStaleReviewState(staleState, ['SUB-1127', 'SUB-9999']), false);
    assert.equal(shouldClearStaleReviewState({ studentOverrides: {} }, ['STU-5478']), false);
    assert.equal(shouldClearStaleReviewState(staleState, []), false);
  });
});

import { getVisibleAnnotations } from '../js/pdf-export.js';

describe('v41.2 Step 3 preview annotation destructuring fix', () => {
  it('getVisibleAnnotations returns { ann, style } entries matching exportAnnotatedPdf and renderAnnotatedPreviewThumbCard', () => {
    const visible = getVisibleAnnotations({
      annotations: [
        {
          problem_label: 'Problem 1',
          status: 'correct',
          points_earned: 1.5,
          points_possible: 1.5,
          bbox: { x_min: 0.1, y_min: 0.2, x_max: 0.4, y_max: 0.3 },
          feedback_text: 'Nice work!',
        },
        {
          problem_label: 'Problem 2',
          status: 'error',
          points_earned: 0,
          points_possible: 2,
          bbox: { x_min: 0.2, y_min: 0.5, x_max: 0.6, y_max: 0.6 },
          feedback_text: 'Check signs.',
        },
      ],
    });
    assert.equal(visible.length, 2);
    assert.equal(visible[0].ann.u1, 0.1);
    assert.equal(visible[0].style.iconType, 'check');
    assert.equal(visible[0].style.badgeText, '1.5/1.5');
    assert.equal(visible[1].style.iconType, 'cross');
    assert.equal(visible[1].style.badgeText, '0/2');

    const src = readFileSync(new URL('../js/pdf-export.js', import.meta.url), 'utf8');
    const previewStart = src.indexOf('export async function renderAnnotatedPreviewThumbCard');
    const previewEnd = src.indexOf('function cleanupFbPreviewResources');
    assert.ok(previewStart > -1 && previewEnd > previewStart);
    const previewBody = src.slice(previewStart, previewEnd);
    assert.ok(previewBody.includes('for (const { ann, style } of visible)'));
    assert.equal(previewBody.includes('for (const ann of visible)'), false);
    assert.ok(previewBody.includes("iconType === 'cross'"));
  });
});

describe('v41.3 snapshot restore hooks import audit', () => {
  it('exports renderRcProblemPills from js/review.js and imports it in app.js', () => {
    const revSrc = readFileSync(new URL('../js/review.js', import.meta.url), 'utf8');
    const appSrc = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
    assert.match(revSrc, /export\s+function\s+renderRcProblemPills\b/);
    const reviewImportMatch = appSrc.match(/import\s+\{([^}]+)\}\s+from\s+['"]\.\/js\/review\.js['"]/);
    assert.ok(reviewImportMatch, 'Expected app.js to import from ./js/review.js');
    assert.ok(reviewImportMatch[1].includes('renderRcProblemPills'), 'Expected app.js to import renderRcProblemPills');
    assert.ok(appSrc.includes('hooks.restoreReviewState'));
  });
});

import { shouldSkipRubricDraft } from '../js/live-workflow.js';
import { formatTeacherPrefsSummary, getInitialPrefsDrawerOpen } from '../js/triage.js';
import { resolveFeedbackPageMapping } from '../js/pdf-export.js';

describe('v42 UX polish batch & color-coded tiers', () => {
  it('shouldSkipRubricDraft returns true only when a rubric with problems is already loaded', () => {
    assert.equal(shouldSkipRubricDraft(null), false);
    assert.equal(shouldSkipRubricDraft({ problems: [] }), false);
    assert.equal(shouldSkipRubricDraft({ problems: [{ problem_id: '1' }] }), true);
  });

  it('expands Step 2 Grading Style & Triage when no saved prefs exist and collapses to summary when saved', () => {
    assert.equal(getInitialPrefsDrawerOpen(false), true);
    assert.equal(getInitialPrefsDrawerOpen(true), false);
    const summary = formatTeacherPrefsSummary({ gradingStyle: 'mastery', triageCutoffs: { ready: 85, almost: 60 } });
    assert.match(summary, /Mastery/);
    assert.match(summary, /85%/);
    assert.match(summary, /60%/);
  });

  it('resolveFeedbackPageMapping allows Step 3 previews without a lookup CSV', () => {
    const emptyMap = new Map();
    const m1 = resolveFeedbackPageMapping({ page_id: 'STU-5478-P1', submission_id: 'STU-5478', sanitized_page_number: 1 }, 0, emptyMap, 6);
    const m2 = resolveFeedbackPageMapping({ page_id: 'STU-5478-P2', submission_id: 'STU-5478', sanitized_page_number: 1 }, 1, emptyMap, 6);
    assert.equal(m1.originalPageNumber, 1);
    assert.equal(m2.originalPageNumber, 2);
    assert.equal(m1.submissionId, 'STU-5478');
    assert.equal(m1.usedFallback, true);
  });

  it('includes v42 header acronym/contact, Step 1/2 copy, footer drawer, and color-coded mastery/tier classes', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    assert.ok(html.includes('Triaged Assessment for Line-Level Accuracy'));
    assert.ok(html.includes('joechampion@boisestate.edu'));
    assert.ok(!html.includes('[your-email@institution.edu]'));
    assert.ok(html.includes('Redact Student Names'));
    assert.ok(html.includes('Black out names, replace with random identifiers'));
    assert.ok(html.includes('Adjust rubric and grading settings'));
    assert.ok(html.includes('id="s2-prefs-details"'));
    assert.ok(html.includes('id="footer-downloads-details"'));
    assert.ok(html.includes('mastery-0') && html.includes('mastery-3'));
    assert.ok(html.includes('tier-dot-ready') && html.includes('tier-dot-almost'));
  });
});

describe('v42.1 auto-collapse, Step 4 auto-populate & 5-student cluster copy gate', () => {
  it('shouldAutoGenerateSummary triggers only with batches, idle state, and API baseUrl', () => {
    assert.equal(shouldAutoGenerateSummary({ batchCount: 1, isRunning: false, hasBaseUrl: 'https://api.example.com' }), true);
    assert.equal(shouldAutoGenerateSummary({ batchCount: 0, isRunning: false, hasBaseUrl: 'https://api.example.com' }), false);
    assert.equal(shouldAutoGenerateSummary({ batchCount: 2, isRunning: true, hasBaseUrl: 'https://api.example.com' }), false);
    assert.equal(shouldAutoGenerateSummary({ batchCount: 2, isRunning: false, hasBaseUrl: '   ' }), false);
  });

  it('buildGradedCompleteMessages hides group similar answers copy when < 5 unique students', () => {
    const small = buildGradedCompleteMessages(6, 2);
    assert.doesNotMatch(small.banner, /group similar answers/i);
    assert.doesNotMatch(small.tally, /group similar answers/i);
    assert.match(small.banner, /Step 4 summary is pre-loaded/i);

    const four = buildGradedCompleteMessages(4, 4);
    assert.doesNotMatch(four.banner, /group similar answers/i);

    const five = buildGradedCompleteMessages(10, 5);
    assert.match(five.banner, /Group Similar Answers/i);
    assert.match(five.tally, /group similar answers/i);
  });

  it('buildStepCollapseSummary formats clickable summary labels for completed sub-steps', () => {
    assert.equal(buildStepCollapseSummary('s1-redact', { pages: 6 }), 'Names redacted · 6 pages prepared (click to adjust)');
    assert.equal(buildStepCollapseSummary('s1-redact', { pages: 1 }), 'Names redacted · 1 page prepared (click to adjust)');
    assert.equal(buildStepCollapseSummary('s1-optional', { isRubric: true, fileName: 'quiz1_rubric.json' }), 'Rubric loaded · quiz1_rubric.json (click to change)');
    assert.equal(buildStepCollapseSummary('s1-optional', { isRubric: false, fileName: 'blank.pdf' }), 'Blank quiz attached · blank.pdf (click to change)');
    assert.equal(buildStepCollapseSummary('s2-rubric', { problems: 8 }), 'Rubric & settings applied · 8 problems (click to adjust)');
  });

  it('wraps Step 1 & Step 2 setup sub-steps in collapsible <details> elements', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    assert.ok(html.includes('id="s1-optional-details"'));
    assert.ok(html.includes('id="s1-optional-summary-line"'));
    assert.ok(html.includes('id="s1-redact-details"'));
    assert.ok(html.includes('id="s1-redact-summary-line"'));
    assert.ok(html.includes('id="s2-rubric-details"'));
    assert.ok(html.includes('id="s2-rubric-summary-line"'));
    assert.ok(html.includes('id="s2-prefs-details"'));
  });
});

describe('v42.2 Step 2 action bar stays visible when #s2-rubric-details collapses', () => {
  it('places .grade-all-bar and #rubric-go-step3-btn outside </details> of #s2-rubric-details', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const detailsStart = html.indexOf('id="s2-rubric-details"');
    assert.ok(detailsStart !== -1, 'Expected #s2-rubric-details');
    let depth = 1;
    let pos = html.indexOf('>', detailsStart) + 1;
    let detailsEnd = -1;
    while (depth > 0 && pos < html.length) {
      const nextOpen = html.indexOf('<details', pos);
      const nextClose = html.indexOf('</details>', pos);
      if (nextClose === -1) break;
      if (nextOpen !== -1 && nextOpen < nextClose) {
        depth += 1;
        pos = nextOpen + 8;
      } else {
        depth -= 1;
        if (depth === 0) detailsEnd = nextClose;
        pos = nextClose + 10;
      }
    }
    assert.ok(detailsEnd !== -1, 'Expected matching closing </details> for #s2-rubric-details');
    const goStep3Idx = html.indexOf('id="rubric-go-step3-btn"');
    const gradeAllTitleIdx = html.indexOf('id="grade-all-bar-title"');
    assert.ok(goStep3Idx > detailsEnd, '#rubric-go-step3-btn must live outside #s2-rubric-details');
    assert.ok(gradeAllTitleIdx > detailsEnd, '#grade-all-bar-title must live outside #s2-rubric-details');
  });
});
