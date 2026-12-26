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
