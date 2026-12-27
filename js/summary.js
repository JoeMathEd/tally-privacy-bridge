import { DEFAULT_TRIAGE_TIERS, bucketStudentsByTriage, normalizeTriageCutoffs } from './triage.js';
import { beginMode, logModeEvent } from './mode-indicator.js';
// TALLY Privacy Bridge v32 — Step 4 Class Summary (anonymized POST /summarize).

import { els, fbState, rcState, state, sumState, teacherPrefsState } from './state.js';
import {
  fmtPct,
  fmtStat,
  formatTracksOverall,
  getFeedbackBatchCounts,
  normalizeSummaryPayload,
  propToColor,
  showInlineError,
  suggestBatchLabel,
  triggerDownload,
} from './utils.js';
import { buildApiHeaders, formatApiError, getApiConfig } from './api.js';
import { getLocalStudentNameMap } from './name-match.js';

let userExplicitlyUncheckedNames = false;
let prevMatchedNameCount = 0;

export function lookupNameCaseInsensitive(nameMap, subId) {
  if (!nameMap || typeof nameMap.get !== 'function') return null;
  const sid = String(subId ?? '').trim();
  if (!sid) return null;
  if (nameMap.has(sid)) return nameMap.get(sid);
  const low = sid.toLowerCase();
  for (const [k, v] of nameMap.entries()) {
    if (String(k ?? '').trim().toLowerCase() === low) return v;
  }
  return null;
}

export function displayStudentLabel(subId, nameMap, forceShowNames = null) {
  const sid = String(subId ?? '').trim();
  const showNames = forceShowNames === null ? Boolean(els.sumShowNames?.checked) : Boolean(forceShowNames);
  if (showNames && nameMap) {
    const matched = lookupNameCaseInsensitive(nameMap, sid);
    if (matched) {
      return { text: matched, subId: sid, hasLocalName: true };
    }
  }
  return { text: sid || 'Unknown', subId: sid, hasLocalName: false };
}

export const formatStudentDisplayId = displayStudentLabel;

export function updateSummaryControls() {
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
  const matchedCount = getLocalStudentNameMap().size;
  const hasNames = matchedCount > 0;
  if (els.sumShowNames) {
    els.sumShowNames.disabled = !hasNames;
    if (hasNames && prevMatchedNameCount === 0 && !userExplicitlyUncheckedNames) {
      els.sumShowNames.checked = true;
    }
    if (!hasNames) {
      userExplicitlyUncheckedNames = false;
    }
  }
  prevMatchedNameCount = matchedCount;
  const batchCount = sumState.batches.length;
  const studentCount = sumState.batches.reduce((acc, b) => {
    const subs = Array.isArray(b?.payload?.submissions) ? b.payload.submissions : [];
    const pages = Array.isArray(b?.payload?.pages) ? b.payload.pages : [];
    if (subs.length > 0) return acc + subs.length;
    const ids = new Set(pages.map((p) => String(p?.submission_id ?? '').trim()).filter(Boolean));
    return acc + ids.size;
  }, 0);
  if (els.sumCtaCount) {
    if (batchCount === 0) {
      els.sumCtaCount.textContent = 'Add a graded batch above to enable summary generation';
    } else {
      const bWord = batchCount === 1 ? 'batch' : 'batches';
      const sWord = studentCount === 1 ? 'student' : 'students';
      els.sumCtaCount.textContent = `${batchCount} ${bWord} ready · ${studentCount} ${sWord}`;
    }
  }
  els.sumGenerateBtn.disabled = batchCount === 0 || sumState.isRunning;
  els.sumGenerateBtn.textContent = sumState.isRunning ? 'Generating…' : 'Generate Summary';
  if (els.sumExportBtn) {
    els.sumExportBtn.disabled = !sumState.lastSummary;
  }
  if (els.sumExportPdfBtn) {
    els.sumExportPdfBtn.disabled = !sumState.lastSummary || Boolean(sumState.isExportingPdf);
    els.sumExportPdfBtn.textContent = sumState.isExportingPdf ? 'Building PDF…' : 'Download Summary PDF';
  }
}

export function renderSummaryBatchList() {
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

export function stageSummaryBatch(feedbackObj, sourceName, explicitLabel = '', extra = {}) {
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

export async function handleSumFilesSelected(fileList) {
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

export function syncCurrentSessionToSummary(opts = {}) {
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

export function addCurrentSessionToSummary() {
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

export function renderSummaryKpis(summary) {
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

export function renderSummaryBatchCompare(summary) {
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

export function renderSummaryDistributions(summary) {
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

export function renderSummaryReteach(summary) {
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

export function renderSummaryGroups(summary, nameMap) {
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

export function renderSummaryHeatmap(summary, nameMap) {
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

export function renderClassSummary(summary) {
  if (!els.sumResults) return;
  const nameMap = getLocalStudentNameMap();
  renderSummaryTriage(summary, nameMap);
  renderSummaryKpis(summary);
  renderSummaryBatchCompare(summary);
  renderSummaryDistributions(summary);
  renderSummaryReteach(summary);
  renderSummaryGroups(summary, nameMap);
  renderSummaryHeatmap(summary, nameMap);
  els.sumResults.classList.remove('hidden');
  updateSummaryControls();
}

export async function generateClassSummary() {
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

  const endMode = beginMode(
    payload.include_ai_recommendations ? 'ai' : 'math',
    payload.include_ai_recommendations
      ? 'Summary + AI reteach tips (anonymous scores only)'
      : 'Computing summary stats (no AI)'
  );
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
    endMode();
    sumState.isRunning = false;
    updateSummaryControls();
  }
}

export function exportSummaryJson() {
  if (!sumState.lastSummary) return;
  const blob = new Blob([JSON.stringify(sumState.lastSummary, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, 'class_summary_anonymized.json');
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function bindSummaryEvents() {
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
  if (els.sumExportPdfBtn) {
    els.sumExportPdfBtn.addEventListener('click', exportSummaryPdf);
  }
  if (els.sumShowNames) {
    els.sumShowNames.addEventListener('change', () => {
      userExplicitlyUncheckedNames = !els.sumShowNames.checked;
      if (sumState.lastSummary) renderClassSummary(sumState.lastSummary);
    });
  }
}

export { formatTracksOverall, normalizeSummaryPayload } from './utils.js';

function extractStudentsForTriage(summary) {
  const maxPoss = Number(summary?.overall_summary?.total_score_stats?.max_possible ?? 0) || null;
  const hm = summary?.grouping?.heatmap;
  if (hm && Array.isArray(hm.student_ids) && hm.student_ids.length > 0) {
    const totals = Array.isArray(hm.total_scores) ? hm.total_scores : [];
    const probSums = Array.isArray(summary?.problem_summaries) ? summary.problem_summaries : [];
    const maxByProb = new Map();
    for (const ps of probSums) {
      maxByProb.set(String(ps.problem_label ?? ps.label ?? ''), Number(ps.max_points ?? ps.points_max ?? 0) || 0);
    }
    return hm.student_ids.map((sid, idx) => {
      let earned = totals[idx] !== undefined && totals[idx] !== null && Number.isFinite(Number(totals[idx]))
        ? Number(totals[idx])
        : null;
      let maxPts = maxPoss;
      if (earned === null && Array.isArray(hm.values?.[idx]) && Array.isArray(hm.problem_labels)) {
        let sum = 0;
        let denom = 0;
        hm.values[idx].forEach((val, pIdx) => {
          if (val !== null && val !== undefined && Number.isFinite(Number(val))) {
            sum += Number(val);
            denom += maxByProb.get(String(hm.problem_labels[pIdx] ?? '')) || 0;
          }
        });
        if (denom > 0) {
          earned = sum;
          maxPts = denom;
        }
      }
      return { submission_id: sid, total_score: earned, max_score: maxPts };
    });
  }

  // Fallback to staged batch submissions
  const out = [];
  for (const b of sumState.batches || []) {
    const subs = Array.isArray(b.feedback?.submissions) ? b.feedback.submissions : [];
    for (const s of subs) {
      out.push({
        submission_id: s.submission_id ?? s.id,
        total_score: s.total_score,
        max_score: s.max_score ?? maxPoss,
      });
    }
  }
  return out;
}

export function renderSummaryTriage(summary, nameMap) {
  if (!els.sumTriageGrid) return;
  els.sumTriageGrid.innerHTML = '';
  const cutoffs = normalizeTriageCutoffs(teacherPrefsState.current.triageCutoffs);
  if (els.sumTriageCutoffs) {
    els.sumTriageCutoffs.textContent = `Ready ≥${cutoffs.ready}% · Almost ${cutoffs.almost}–${Math.max(cutoffs.almost, cutoffs.ready - 1)}% · Not Yet <${cutoffs.almost}%`;
  }
  const students = extractStudentsForTriage(summary);
  const buckets = bucketStudentsByTriage(students, cutoffs);
  const totalGraded = buckets.ready.length + buckets.almost.length + buckets.notyet.length;

  for (const tierKey of ['ready', 'almost', 'notyet']) {
    const tier = DEFAULT_TRIAGE_TIERS[tierKey];
    const list = buckets[tierKey];
    const pct = totalGraded > 0 ? Math.round((list.length / totalGraded) * 100) : 0;

    const col = document.createElement('div');
    col.className = `sum-triage-col is-${tierKey}`;

    const head = document.createElement('div');
    head.className = 'sum-triage-head';

    const img = document.createElement('img');
    img.src = tier.asset;
    img.alt = tier.label;
    img.className = 'sum-triage-sticker';
    img.width = 56;
    img.height = 56;

    const info = document.createElement('div');
    info.className = 'sum-triage-info';
    const title = document.createElement('strong');
    title.textContent = tier.label;
    const countLine = document.createElement('span');
    countLine.className = 'sum-triage-count';
    countLine.textContent = `${list.length} student${list.length === 1 ? '' : 's'} · ${pct}%`;
    info.append(title, countLine);

    head.append(img, info);
    col.appendChild(head);

    const chips = document.createElement('div');
    chips.className = 'sum-triage-chips';
    if (list.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'muted';
      empty.textContent = 'None in this tier';
      chips.appendChild(empty);
    } else {
      for (const st of list) {
        const disp = formatStudentDisplayId(st.id, nameMap);
        const chip = document.createElement('span');
        chip.className = `sum-triage-chip${disp.hasLocalName ? ' is-named' : ''}`;
        chip.textContent = st.pct !== null ? `${disp.text} (${Math.round(st.pct)}%)` : disp.text;
        if (disp.hasLocalName) chip.title = `Anonymous ID: ${disp.subId}`;
        chips.appendChild(chip);
      }
    }
    col.appendChild(chips);
    els.sumTriageGrid.appendChild(col);
  }
}


// ============================================================
// v37: Local-only Class Summary PDF Exporter (pdf-lib)
// ============================================================

export function sanitizePdfText(text) {
  return String(text ?? '')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2013\u2014\u2015\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '*')
    .replace(/\u00B7/g, '-')
    .replace(/\u2265/g, '>=')
    .replace(/\u2264/g, '<=')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u00D7/g, 'x')
    .replace(/\u00F7/g, '/')
    .replace(/\u2713|\u2714/g, 'OK')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA1-\xFF]/g, '');
}

function wrapPdfLines(font, text, size, maxWidth) {
  const safe = sanitizePdfText(text).replace(/\s+/g, ' ').trim();
  if (!safe) return [];
  const words = safe.split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    const candidate = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth || !line) {
      line = candidate;
    } else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function hexToRgbTuple(hex, fallback = [0.28, 0.33, 0.41]) {
  const m = String(hex ?? '').trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

async function fetchTriageStickerBytes(assetPath) {
  if (!assetPath || typeof fetch !== 'function') return null;
  try {
    const resp = await fetch(assetPath);
    if (!resp.ok) return null;
    return await resp.arrayBuffer();
  } catch {
    return null;
  }
}

export async function exportSummaryPdf() {
  const summary = sumState.lastSummary;
  if (!summary || sumState.isExportingPdf) return;

  const PDFLib = state.pdfLib || (typeof window !== 'undefined' ? window.PDFLib : null);
  if (!PDFLib || !PDFLib.PDFDocument) {
    showInlineError(els.sumError, 'PDF library (pdf-lib) is not loaded yet. Please wait a moment and try again.');
    return;
  }

  sumState.isExportingPdf = true;
  showInlineError(els.sumError, '');
  updateSummaryControls();

  try {
    const { PDFDocument, StandardFonts, rgb } = PDFLib;
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const PAGE_W = 612;
    const PAGE_H = 792;
    const MARGIN = 40;
    const CONTENT_W = PAGE_W - MARGIN * 2;
    const BOTTOM = 42;

    const norm = normalizeSummaryPayload(summary);
    const nameMap = getLocalStudentNameMap();
    const showLocalNames = Boolean(els.sumShowNames?.checked && nameMap.size > 0);
    const fileName = showLocalNames ? 'class_summary_named_local.pdf' : 'class_summary_anonymous.pdf';
    const cutoffs = normalizeTriageCutoffs(teacherPrefsState.current?.triageCutoffs);

    const colInk = rgb(0.07, 0.09, 0.15);
    const colMuted = rgb(0.39, 0.45, 0.55);
    const colBorder = rgb(0.82, 0.86, 0.90);
    const colTeal = rgb(0.06, 0.46, 0.43);
    const colSoftBg = rgb(0.96, 0.98, 0.99);

    let page = pdfDoc.addPage([PAGE_W, PAGE_H]);
    let y = PAGE_H - MARGIN;

    const newPage = () => {
      page = pdfDoc.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - MARGIN;
    };

    const ensureSpace = (needed) => {
      if (y - needed < BOTTOM) newPage();
    };

    const drawSectionTitle = (titleText) => {
      ensureSpace(34);
      y -= 6;
      const safe = sanitizePdfText(titleText);
      page.drawText(safe, { x: MARGIN, y: y - 11, size: 12, font: fontBold, color: colInk });
      y -= 17;
      page.drawLine({
        start: { x: MARGIN, y },
        end: { x: MARGIN + CONTENT_W, y },
        thickness: 0.75,
        color: colBorder,
      });
      y -= 10;
    };

    // 1. Header Band
    const batchText = norm.batch_labels.length > 0 ? norm.batch_labels.join(', ') : 'Current Class';
    const nStudents = norm.overall.n_students || 0;
    const todayStr = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
    const privacyTag = showLocalNames ? 'Local Names Included' : 'Anonymous';

    const headerH = 58;
    page.drawRectangle({
      x: MARGIN,
      y: y - headerH,
      width: CONTENT_W,
      height: headerH,
      color: rgb(0.05, 0.36, 0.34),
    });
    page.drawText(sanitizePdfText('TALLY Class Summary'), {
      x: MARGIN + 14,
      y: y - 24,
      size: 16,
      font: fontBold,
      color: rgb(1, 1, 1),
    });
    const metaLine = sanitizePdfText(`${batchText}  |  ${nStudents} student${nStudents === 1 ? '' : 's'}  |  ${todayStr}`);
    page.drawText(metaLine, {
      x: MARGIN + 14,
      y: y - 43,
      size: 9.2,
      font: fontRegular,
      color: rgb(0.85, 0.96, 0.94),
    });

    const tagSafe = sanitizePdfText(privacyTag);
    const tagW = fontBold.widthOfTextAtSize(tagSafe, 8.2) + 14;
    const tagBg = showLocalNames ? rgb(0.99, 0.90, 0.70) : rgb(0.80, 0.96, 0.93);
    const tagFg = showLocalNames ? rgb(0.57, 0.25, 0.05) : rgb(0.04, 0.35, 0.32);
    page.drawRectangle({
      x: MARGIN + CONTENT_W - tagW - 14,
      y: y - 34,
      width: tagW,
      height: 18,
      color: tagBg,
    });
    page.drawText(tagSafe, {
      x: MARGIN + CONTENT_W - tagW - 7,
      y: y - 28,
      size: 8.2,
      font: fontBold,
      color: tagFg,
    });
    y -= headerH + 14;

    // 2. Student Triage (3 buckets)
    drawSectionTitle(`Student Triage (Ready >=${cutoffs.ready}% | Almost ${cutoffs.almost}-${Math.max(0, cutoffs.ready - 1)}% | Not Yet <${cutoffs.almost}%)`);
    const studentsForTriage = extractStudentsForTriage(summary);
    const buckets = bucketStudentsByTriage(studentsForTriage, cutoffs);
    const totalTriaged = studentsForTriage.length || 1;
    const tierOrder = ['ready', 'almost', 'notyet'];
    const gap = 10;
    const colW = (CONTENT_W - gap * 2) / 3;

    const embeddedStickers = new Map();
    for (const tk of tierOrder) {
      const tier = DEFAULT_TRIAGE_TIERS[tk];
      if (!tier) continue;
      const bytes = await fetchTriageStickerBytes(tier.asset);
      if (bytes) {
        try {
          embeddedStickers.set(tk, await pdfDoc.embedPng(bytes));
        } catch {
          embeddedStickers.set(tk, null);
        }
      } else {
        embeddedStickers.set(tk, null);
      }
    }

    const bucketLines = {};
    let maxLines = 1;
    for (const tk of tierOrder) {
      const list = buckets[tk] || [];
      const labels = list.map((st) => {
        const d = formatStudentDisplayId(st.id, nameMap);
        return st.pct !== null ? `${d.text} (${Math.round(st.pct)}%)` : d.text;
      });
      const joined = labels.length > 0 ? labels.join(', ') : 'None in this tier';
      const wrapped = wrapPdfLines(fontRegular, joined, 8, colW - 14);
      bucketLines[tk] = wrapped;
      if (wrapped.length > maxLines) maxLines = wrapped.length;
    }
    const cardH = Math.max(82, 46 + maxLines * 10.5 + 10);
    ensureSpace(cardH + 10);

    tierOrder.forEach((tk, idx) => {
      const tier = DEFAULT_TRIAGE_TIERS[tk];
      if (!tier) return;
      const x = MARGIN + idx * (colW + gap);
      const list = buckets[tk] || [];
      const pct = Math.round((list.length / totalTriaged) * 100);
      const bg = hexToRgbTuple(tier.bg, [0.97, 0.98, 0.99]);
      const bd = hexToRgbTuple(tier.border, [0.82, 0.86, 0.90]);
      const fg = hexToRgbTuple(tier.color, [0.07, 0.09, 0.15]);

      page.drawRectangle({
        x,
        y: y - cardH,
        width: colW,
        height: cardH,
        color: rgb(bg[0], bg[1], bg[2]),
        borderColor: rgb(bd[0], bd[1], bd[2]),
        borderWidth: 0.9,
      });

      const sticker = embeddedStickers.get(tk);
      let textX = x + 8;
      if (sticker) {
        page.drawImage(sticker, { x: x + 7, y: y - 34, width: 26, height: 26 });
        textX = x + 38;
      } else {
        page.drawRectangle({ x: x + 7, y: y - 28, width: 10, height: 10, color: rgb(fg[0], fg[1], fg[2]) });
        textX = x + 22;
      }
      page.drawText(sanitizePdfText(tier.label), {
        x: textX,
        y: y - 18,
        size: 9.2,
        font: fontBold,
        color: rgb(fg[0], fg[1], fg[2]),
      });
      page.drawText(sanitizePdfText(`${list.length} student${list.length === 1 ? '' : 's'} (${pct}%)`), {
        x: textX,
        y: y - 30,
        size: 7.8,
        font: fontRegular,
        color: colMuted,
      });

      let ly = y - 47;
      for (const line of bucketLines[tk]) {
        page.drawText(line, { x: x + 8, y: ly, size: 7.8, font: fontRegular, color: colInk });
        ly -= 10.5;
      }
    });
    y -= cardH + 14;

    // 3. Overall Summary KPIs
    drawSectionTitle('Overall Summary');
    const ov = norm.overall;
    const meanPct = (ov.mean !== null && ov.max_possible) ? ` (${Math.round((ov.mean / ov.max_possible) * 100)}%)` : '';
    const meanSub = ov.max_possible ? `of ${fmtStat(ov.max_possible, 2)} pts${meanPct}` : '';
    const qSub = (ov.q1 !== null && ov.q3 !== null) ? `Q1-Q3: ${fmtStat(ov.q1, 2)}-${fmtStat(ov.q3, 2)}` : '';
    const kpis = [
      { label: 'STUDENTS', val: String(ov.n_students), sub: '' },
      { label: 'MEAN', val: fmtStat(ov.mean, 2), sub: meanSub },
      { label: 'MEDIAN', val: fmtStat(ov.median, 2), sub: qSub },
      { label: 'IQR', val: fmtStat(ov.iqr, 2), sub: '' },
      { label: 'SD', val: fmtStat(ov.sd, 2), sub: '' },
      { label: 'FLAGGED', val: String(ov.n_review_flagged), sub: '' },
    ];
    const kGap = 6;
    const kW = (CONTENT_W - kGap * (kpis.length - 1)) / kpis.length;
    const kH = 44;
    ensureSpace(kH + 10);
    kpis.forEach((k, idx) => {
      const kx = MARGIN + idx * (kW + kGap);
      page.drawRectangle({
        x: kx,
        y: y - kH,
        width: kW,
        height: kH,
        color: colSoftBg,
        borderColor: colBorder,
        borderWidth: 0.7,
      });
      page.drawText(sanitizePdfText(k.label), { x: kx + 6, y: y - 12, size: 6.8, font: fontBold, color: colMuted });
      page.drawText(sanitizePdfText(k.val), { x: kx + 6, y: y - 27, size: 12.5, font: fontBold, color: colInk });
      if (k.sub) {
        page.drawText(sanitizePdfText(k.sub), { x: kx + 6, y: y - 38, size: 6.4, font: fontRegular, color: colMuted });
      }
    });
    y -= kH + 14;

    // 4. Per-Problem Score Distributions
    drawSectionTitle('Per-Problem Score Distributions');
    if (norm.problemSummaries.length === 0) {
      page.drawText('No per-problem distribution data returned.', { x: MARGIN, y: y - 10, size: 8.8, font: fontRegular, color: colMuted });
      y -= 18;
    } else {
      for (const item of norm.problemSummaries) {
        ensureSpace(34);
        const label = sanitizePdfText(`P${item.problem_label}`);
        const maxPts = Number(item.max_points ?? 1) || 1;
        const obs = item.n_observed !== undefined ? `n=${item.n_observed}` : 'n=-';
        const meanVal = item.mean_score ?? item.mean ?? null;
        const medVal = item.median_score ?? item.median ?? null;
        const pctVal = (meanVal !== null && Number.isFinite(Number(meanVal))) ? `${Math.round((Number(meanVal) / maxPts) * 100)}%` : '-';
        const tracks = formatTracksOverall(item.tracks_overall_raw);
        const tracksTxt = tracks && tracks.text ? tracks.text : '-';

        page.drawText(label, { x: MARGIN, y: y - 10, size: 9, font: fontBold, color: colInk });
        page.drawText(sanitizePdfText(`${fmtStat(maxPts, 2)} pts | ${obs}`), {
          x: MARGIN,
          y: y - 21,
          size: 7.2,
          font: fontRegular,
          color: colMuted,
        });

        // Stacked vector bar
        let dist = [];
        if (Array.isArray(item.score_counts)) {
          dist = item.score_counts.map((d) => ({ score: Number(d.points ?? d.score ?? 0), count: Number(d.count ?? 0) }));
        } else if (Array.isArray(item.distribution)) {
          dist = item.distribution.map((d) => ({ score: Number(d.points ?? d.score ?? 0), count: Number(d.count ?? 0) }));
        } else if (item.score_counts && typeof item.score_counts === 'object') {
          dist = Object.entries(item.score_counts).map(([score, count]) => ({ score: Number(score), count: Number(count) }));
        }
        dist.sort((a, b) => a.score - b.score);
        const totalCnt = dist.reduce((a, d) => a + (d.count || 0), 0) || 0;

        const barX = MARGIN + 78;
        const barW = 205;
        const barH = 14;
        page.drawRectangle({ x: barX, y: y - 18, width: barW, height: barH, color: rgb(0.93, 0.95, 0.97), borderColor: colBorder, borderWidth: 0.5 });
        if (totalCnt > 0) {
          let bx = barX;
          for (const d of dist) {
            if (!d.count) continue;
            const segW = (d.count / totalCnt) * barW;
            const prop = Math.max(0, Math.min(1, d.score / maxPts));
            const c = hexToRgbTuple(propToColor(prop), [0.16, 0.62, 0.56]);
            page.drawRectangle({ x: bx, y: y - 18, width: segW, height: barH, color: rgb(c[0], c[1], c[2]) });
            bx += segW;
          }
        }

        const statsStr = sanitizePdfText(`Mean ${fmtStat(meanVal, 2)} | Med ${fmtStat(medVal, 2)} | ${pctVal} | Tracks: ${tracksTxt}`);
        page.drawText(statsStr, { x: barX + barW + 10, y: y - 14, size: 7.5, font: fontRegular, color: colInk });
        y -= 29;
      }
      y -= 4;
    }

    // 5. Suggested Reteach Topics
    drawSectionTitle('Suggested Reteach Topics');
    if (norm.recommendations.length === 0) {
      const msg = norm.ai_status === 'skipped'
        ? 'AI reteach suggestions were skipped for this run.'
        : 'No reteach recommendations returned.';
      page.drawText(sanitizePdfText(msg), { x: MARGIN, y: y - 10, size: 8.6, font: fontRegular, color: colMuted });
      y -= 18;
    } else {
      for (const rec of norm.recommendations) {
        const titleTxt = sanitizePdfText(rec.topic ?? rec.title ?? 'Reteach Focus');
        const prio = sanitizePdfText(String(rec.priority ?? 'medium').toUpperCase());
        const probs = Array.isArray(rec.problem_labels ?? rec.problems) ? (rec.problem_labels ?? rec.problems) : [];
        const probsStr = probs.length > 0 ? `Problems: ${probs.map((p) => `P${String(p).replace(/^problem\s+/i, '')}`).join(', ')}` : '';
        const evLines = rec.evidence_summary ?? rec.evidence ? wrapPdfLines(fontRegular, rec.evidence_summary ?? rec.evidence, 8, CONTENT_W - 20) : [];
        const actLines = rec.recommended_action ?? rec.action ? wrapPdfLines(fontRegular, `Action: ${rec.recommended_action ?? rec.action}`, 8, CONTENT_W - 20) : [];
        const boxH = 22 + (probsStr ? 12 : 0) + evLines.length * 10.2 + actLines.length * 10.2 + 8;
        ensureSpace(boxH + 6);

        page.drawRectangle({ x: MARGIN, y: y - boxH, width: CONTENT_W, height: boxH, color: colSoftBg, borderColor: colBorder, borderWidth: 0.7 });
        page.drawText(titleTxt, { x: MARGIN + 9, y: y - 14, size: 9.2, font: fontBold, color: colInk });
        const prioW = fontBold.widthOfTextAtSize(prio, 7) + 10;
        const prioBg = prio === 'HIGH' ? rgb(0.99, 0.89, 0.89) : prio === 'LOW' ? rgb(0.88, 0.96, 0.92) : rgb(0.99, 0.95, 0.80);
        const prioFg = prio === 'HIGH' ? rgb(0.60, 0.11, 0.11) : prio === 'LOW' ? rgb(0.06, 0.40, 0.25) : rgb(0.57, 0.35, 0.05);
        page.drawRectangle({ x: MARGIN + CONTENT_W - prioW - 9, y: y - 17, width: prioW, height: 12, color: prioBg });
        page.drawText(prio, { x: MARGIN + CONTENT_W - prioW - 4, y: y - 13.5, size: 7, font: fontBold, color: prioFg });

        let cy = y - 26;
        if (probsStr) {
          page.drawText(sanitizePdfText(probsStr), { x: MARGIN + 9, y: cy, size: 7.6, font: fontBold, color: colTeal });
          cy -= 11;
        }
        for (const ln of evLines) {
          page.drawText(ln, { x: MARGIN + 9, y: cy, size: 8, font: fontRegular, color: colInk });
          cy -= 10.2;
        }
        for (const ln of actLines) {
          page.drawText(ln, { x: MARGIN + 9, y: cy, size: 8, font: fontRegular, color: colTeal });
          cy -= 10.2;
        }
        y -= boxH + 8;
      }
    }

    // 6. Student Groups
    drawSectionTitle('Student Groups');
    if (norm.clusters.length === 0) {
      page.drawText('No groups formed at the selected minimum group size.', { x: MARGIN, y: y - 10, size: 8.6, font: fontRegular, color: colMuted });
      y -= 18;
    } else {
      for (const g of norm.clusters) {
        const prefix = g.cluster_id ? `${g.cluster_id}: ` : '';
        const gTitle = sanitizePdfText(`${prefix}${String(g.label ?? g.profile_label ?? 'Group')}`);
        const members = Array.isArray(g.submission_ids ?? g.members) ? (g.submission_ids ?? g.members) : [];
        const nTxt = `n=${g.size ?? members.length}`;
        const sumLines = g.summary ? wrapPdfLines(fontRegular, g.summary, 8, CONTENT_W - 20) : [];
        const tags = [];
        if (Array.isArray(g.strong_items) && g.strong_items.length) tags.push(`Strong: ${g.strong_items.map((x) => `P${String(x).replace(/^problem\s+/i, '')}`).join(', ')}`);
        if (Array.isArray(g.developing_items) && g.developing_items.length) tags.push(`Developing: ${g.developing_items.map((x) => `P${String(x).replace(/^problem\s+/i, '')}`).join(', ')}`);
        if (Array.isArray(g.priority_items) && g.priority_items.length) tags.push(`Priority: ${g.priority_items.map((x) => `P${String(x).replace(/^problem\s+/i, '')}`).join(', ')}`);
        const tagLines = tags.length ? wrapPdfLines(fontBold, tags.join('  |  '), 7.4, CONTENT_W - 20) : [];
        const memberNames = members.map((sid) => displayStudentLabel(sid, nameMap).text).join(', ');
        const memLines = wrapPdfLines(fontRegular, `Students: ${memberNames || '-'}`, 7.8, CONTENT_W - 20);
        const boxH = 22 + sumLines.length * 10 + tagLines.length * 10 + memLines.length * 10 + 8;
        ensureSpace(boxH + 6);

        page.drawRectangle({ x: MARGIN, y: y - boxH, width: CONTENT_W, height: boxH, color: rgb(1, 1, 1), borderColor: colBorder, borderWidth: 0.7 });
        page.drawText(gTitle, { x: MARGIN + 9, y: y - 14, size: 9.2, font: fontBold, color: colInk });
        page.drawText(sanitizePdfText(nTxt), { x: MARGIN + CONTENT_W - 38, y: y - 14, size: 8, font: fontBold, color: colMuted });
        let cy = y - 26;
        for (const ln of sumLines) {
          page.drawText(ln, { x: MARGIN + 9, y: cy, size: 8, font: fontRegular, color: colInk });
          cy -= 10;
        }
        for (const ln of tagLines) {
          page.drawText(ln, { x: MARGIN + 9, y: cy, size: 7.4, font: fontBold, color: colTeal });
          cy -= 10;
        }
        for (const ln of memLines) {
          page.drawText(ln, { x: MARGIN + 9, y: cy, size: 7.8, font: fontRegular, color: colMuted });
          cy -= 10;
        }
        y -= boxH + 8;
      }
    }

    // 7. Item-by-Student Heatmap Table
    if (norm.heatmap && norm.heatmap.student_ids.length > 0 && norm.heatmap.problem_labels.length > 0) {
      drawSectionTitle('Item-by-Student Heatmap');
      const hm = norm.heatmap;
      const pLabels = hm.problem_labels.map((p) => sanitizePdfText(`P${String(p).replace(/^problem\s+/i, '')}`));
      const maxByProb = hm.problem_labels.map((p) => {
        const hit = norm.problemSummaries.find((ps) => String(ps.problem_label) === String(p).replace(/^problem\s+/i, ''));
        return hit ? hit.max_points : 1;
      });
      const rows = hm.student_ids.map((sid, idx) => ({
        sid,
        disp: displayStudentLabel(sid, nameMap).text,
        cluster: hm.cluster_ids[idx] !== undefined && hm.cluster_ids[idx] !== null ? String(hm.cluster_ids[idx]) : '-',
        total: hm.total_scores[idx] !== undefined && hm.total_scores[idx] !== null ? Number(hm.total_scores[idx]) : null,
        vals: Array.isArray(hm.values[idx]) ? hm.values[idx] : [],
      }));
      rows.sort((a, b) => {
        if (a.cluster !== b.cluster) return a.cluster.localeCompare(b.cluster);
        return (b.total ?? -1) - (a.total ?? -1);
      });

      const idColW = showLocalNames ? 116 : 74;
      const grpColW = 34;
      const totColW = 38;
      const probAreaW = Math.max(80, CONTENT_W - idColW - grpColW - totColW);
      const cellW = probAreaW / pLabels.length;
      const rowH = 14;

      const drawHeatmapHeader = () => {
        page.drawRectangle({ x: MARGIN, y: y - rowH, width: CONTENT_W, height: rowH, color: rgb(0.92, 0.94, 0.97) });
        page.drawText('Student', { x: MARGIN + 4, y: y - 10, size: 7, font: fontBold, color: colInk });
        page.drawText('Grp', { x: MARGIN + idColW + 3, y: y - 10, size: 7, font: fontBold, color: colInk });
        page.drawText('Tot', { x: MARGIN + idColW + grpColW + 3, y: y - 10, size: 7, font: fontBold, color: colInk });
        pLabels.forEach((pl, pi) => {
          page.drawText(pl, { x: MARGIN + idColW + grpColW + totColW + pi * cellW + 3, y: y - 10, size: 6.6, font: fontBold, color: colInk });
        });
        y -= rowH;
      };

      ensureSpace(rowH * 3);
      drawHeatmapHeader();
      for (const r of rows) {
        if (y - rowH < BOTTOM) {
          newPage();
          drawHeatmapHeader();
        }
        const safeName = sanitizePdfText(r.disp);
        const clipped = safeName.length > (showLocalNames ? 21 : 13) ? `${safeName.slice(0, showLocalNames ? 20 : 12)}...` : safeName;
        page.drawRectangle({ x: MARGIN, y: y - rowH, width: CONTENT_W, height: rowH, color: rgb(1, 1, 1), borderColor: colBorder, borderWidth: 0.3 });
        page.drawText(clipped, { x: MARGIN + 4, y: y - 10, size: 6.9, font: fontRegular, color: colInk });
        page.drawText(sanitizePdfText(r.cluster), { x: MARGIN + idColW + 3, y: y - 10, size: 6.9, font: fontRegular, color: colMuted });
        page.drawText(r.total !== null ? fmtStat(r.total, 1) : '-', { x: MARGIN + idColW + grpColW + 3, y: y - 10, size: 6.9, font: fontBold, color: colInk });
        pLabels.forEach((_, pi) => {
          const rawV = r.vals[pi];
          const cx = MARGIN + idColW + grpColW + totColW + pi * cellW;
          if (rawV === null || rawV === undefined || !Number.isFinite(Number(rawV))) {
            page.drawText('-', { x: cx + cellW / 2 - 2, y: y - 10, size: 6.8, font: fontRegular, color: colMuted });
          } else {
            const vNum = Number(rawV);
            const prop = Math.max(0, Math.min(1, vNum / (maxByProb[pi] || 1)));
            const base = hexToRgbTuple(propToColor(prop), [0.16, 0.62, 0.56]);
            // Subtle tint blended toward white for readable dark text
            const tint = base.map((c) => c * 0.32 + 0.68);
            page.drawRectangle({ x: cx, y: y - rowH, width: cellW, height: rowH, color: rgb(tint[0], tint[1], tint[2]), borderColor: colBorder, borderWidth: 0.25 });
            const valTxt = fmtStat(vNum, 1);
            page.drawText(valTxt, { x: cx + 3, y: y - 10, size: 6.6, font: fontRegular, color: colInk });
          }
        });
        y -= rowH;
      }
    }

    // Footer page numbers
    const allPages = pdfDoc.getPages();
    allPages.forEach((pg, idx) => {
      const fTxt = sanitizePdfText(`TALLY Privacy Bridge  |  Generated locally in browser RAM  |  Page ${idx + 1} of ${allPages.length}`);
      pg.drawText(fTxt, { x: MARGIN, y: 20, size: 7.2, font: fontRegular, color: colMuted });
    });

    const pdfBytes = await pdfDoc.save();
    const blob = new Blob([pdfBytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    triggerDownload(url, fileName);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    logModeEvent('local', `Exported ${fileName} (${allPages.length} page${allPages.length === 1 ? '' : 's'}) locally`);
  } catch (err) {
    showInlineError(els.sumError, `Could not generate Summary PDF: ${err?.message || 'Unexpected error.'}`);
  } finally {
    sumState.isExportingPdf = false;
    updateSummaryControls();
  }
}


/**
 * Stages the current session's graded feedback into Step 4 automatically
 * so teachers can review or generate a summary without an extra manual click.
 */

/**
 * Auto-populates Step 4 summary batches from the current graded session.
 */
export function shouldAutoGenerateSummary({ batchCount, isRunning, hasBaseUrl } = {}) {
  return Number(batchCount) > 0 && !isRunning && Boolean(String(hasBaseUrl ?? '').trim());
}

export function autoPopulateSummaryFromCurrentSession() {
  if (typeof syncCurrentSessionToSummary === 'function') {
    syncCurrentSessionToSummary({ force: true });
    updateSummaryControls();
    const { baseUrl } = getApiConfig();
    if (shouldAutoGenerateSummary({
      batchCount: sumState.batches.length,
      isRunning: sumState.isRunning,
      hasBaseUrl: baseUrl,
    })) {
      Promise.resolve(generateClassSummary()).catch(() => { /* non-fatal */ });
    }
    return true;
  }
  updateSummaryControls();
  return false;
}
