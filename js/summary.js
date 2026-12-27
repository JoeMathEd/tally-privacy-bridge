import { DEFAULT_TRIAGE_TIERS, bucketStudentsByTriage, normalizeTriageCutoffs } from './triage.js';
import { beginMode } from './mode-indicator.js';
// TALLY Privacy Bridge v32 — Step 4 Class Summary (anonymized POST /summarize).

import { els, fbState, rcState, sumState, teacherPrefsState } from './state.js';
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

export function displayStudentLabel(subId, nameMap) {
  const sid = String(subId ?? '').trim();
  if (els.sumShowNames?.checked && nameMap && nameMap.has(sid)) {
    return { text: nameMap.get(sid), subId: sid, hasLocalName: true };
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
  const hasNames = getLocalStudentNameMap().size > 0;
  if (els.sumShowNames) {
    els.sumShowNames.disabled = !hasNames;
  }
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
  if (els.sumShowNames) {
    els.sumShowNames.addEventListener('change', () => {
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
