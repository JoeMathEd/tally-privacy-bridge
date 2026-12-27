import {
  buildQuickScoreOptionsForStyle } from './triage.js';
// TALLY Privacy Bridge v32 — Step 2 Review & Clusters (manual scoring & overrides).

import {
  els,
  fbState,
  hooks,
  liveState,
  rcState,
  state,
  teacherPrefsState,
} from './state.js';
import {
  formatQuickScoreLabel,
  formatScoreNum,
  getClusterEditKey,
  inferMaxPointsForProblem,
  normalizeProblemLabelKey,
  renderMathIn,
  renderRubricMathPreview,
  showInlineError,
  tallySet,
  triggerDownload,
} from './utils.js';
import { saveReviewStateToStorage } from './api.js';
import { applyFeedbackDataToStep3, rebuildFeedbackMatches } from './pdf-export.js';

export function parseReviewClustersJson(data) {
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

export function getStudentOverrideKey(problemKey, submissionId) {
  return `${problemKey}::${submissionId}`;
}

export function updateRcButtons() {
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
      ? 'Update student grades & go to Save Results →'
      : 'Go to Save Results →';
  }
  if (hasAnyEdits && els.rcApplyStatus && els.rcApplyStatusText) {
    els.rcApplyStatusText.textContent = canSave
      ? `Saved locally: ${editCount} group grade${editCount === 1 ? '' : 's'}, ${ovCount} student override${ovCount === 1 ? '' : 's'}. Click "Update student grades & go to Save Results →" to apply.`
      : `Saved locally: ${editCount} group grade${editCount === 1 ? '' : 's'}, ${ovCount} student override${ovCount === 1 ? '' : 's'}.`;
    els.rcApplyStatus.classList.remove('hidden');
  }
}

export function getClusterProgressStats() {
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

export function updateRcProgressUI() {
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
    els.rcProgressSummary.textContent = `All ${totalGroups} answer groups scored! Save and move to Save Results.`;
  } else {
    els.rcProgressSummary.textContent = `${scoredGroups} of ${totalGroups} groups scored (${left} left to go)`;
  }
}

export function renderRcProblemPills() {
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

export function buildQuickScoreValues(inferredMax) {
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

export function triggerTallyForClusterScore(cluster, pointsNum, inferredMax) {
  const { left } = getClusterProgressStats();
  if (left === 0) {
    tallySet('celebrate', 'Every answer group is scored! Ready for Save Results.');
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

export function updateRcExpectedAnswerBar(prob) {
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

export function renderRcClusters() {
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
    const quickOpts = buildQuickScoreOptionsForStyle(inferredMax, teacherPrefsState.current.gradingStyle, teacherPrefsState.current.masteryLabels);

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

    for (const opt of quickOpts) {
      const val = opt.value;
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'score-pill-btn';
      pill.dataset.val = String(val);
      pill.textContent = opt.label;
      if (opt.title) pill.title = opt.title;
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

      for (const opt of quickOpts) {
        const val = opt.value;
        const ovPill = document.createElement('button');
        ovPill.type = 'button';
        ovPill.className = 'score-pill-btn score-pill-btn--compact';
        ovPill.dataset.val = String(val);
        ovPill.textContent = opt.label;
        if (opt.title) ovPill.title = opt.title;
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

export function buildMergedFeedbackJson() {
  const sourceFeedback = rcState.feedbackData || fbState.feedbackData;
  if (!sourceFeedback) {
    throw new Error('Load feedback.json first (or click Grade All Pages → in Step 2).');
  }
  const copy = JSON.parse(JSON.stringify(sourceFeedback));
  const pages = Array.isArray(copy.pages) ? copy.pages : [];
  let updatedAnnotations = 0;
  const updatedSubIds = new Set();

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
        updatedSubIds.add(subId);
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

    const seenCheckpoints = new Map(); // probKey::checkpointId -> { earned, max }
    let total = 0;
    let maxTotal = 0;
    let hasMax = false;
    let counted = 0;
    let hasReviewLeft = false;
    let anonSeq = 0;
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
        const cpId = String(ann?.checkpoint_id ?? '').trim();
        if (hasEarned || pm !== null) {
          if (probKey && cpId) {
            const dedupeKey = `${probKey}::${cpId}`;
            const existing = seenCheckpoints.get(dedupeKey) || { earned: null, max: null };
            if (hasEarned && (existing.earned === null || pe > existing.earned)) existing.earned = pe;
            if (pm !== null && (existing.max === null || pm > existing.max)) existing.max = pm;
            seenCheckpoints.set(dedupeKey, existing);
          } else {
            const seqKey = `${probKey || 'unlabeled'}::__seq_${anonSeq++}`;
            seenCheckpoints.set(seqKey, { earned: hasEarned ? pe : null, max: pm });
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

    // Sum across distinct checkpoints and problems (never Math.max() across a whole problem).
    for (const entry of seenCheckpoints.values()) {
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

    // Only overwrite backend submission totals/summary when teacher edits were actually applied.
    if (updatedSubIds.has(subId) && counted > 0) {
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

export async function handleRcFbSelected(file) {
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

export function applyReviewClustersData(data, displayName = 'review_clusters.json', opts = {}) {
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

export async function handleRcClustersSelected(file) {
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

export function exportReviewStateFile() {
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

export async function importReviewStateFile(file) {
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

export function downloadMergedFeedback() {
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

export function sendMergedFeedbackToTab2() {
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

    hooks.switchTab('feedback');
    rebuildFeedbackMatches();
  } catch (err) {
    showInlineError(els.rcError, err.message);
  }
}


/**
 * Extract unique submission IDs referenced in rcState.studentOverrides keys ("<prob>::<subId>").
 */
export function extractSubmissionIdsFromOverrides(studentOverrides = {}) {
  const ids = new Set();
  if (!studentOverrides || typeof studentOverrides !== 'object') return ids;
  for (const key of Object.keys(studentOverrides)) {
    const idx = key.indexOf('::');
    const id = (idx >= 0 ? key.slice(idx + 2) : key).trim();
    if (id) ids.add(id);
  }
  return ids;
}

/**
 * Pure check: returns true when saved studentOverrides exist from a different quiz
 * (zero overlap with the incoming submission_id list).
 */
export function shouldClearStaleReviewState(reviewState, incomingSubmissionIds = []) {
  const savedIds = extractSubmissionIdsFromOverrides(reviewState?.studentOverrides);
  if (savedIds.size === 0) return false;
  const incoming = new Set(
    Array.from(incomingSubmissionIds || [])
      .map((s) => String(s ?? '').trim())
      .filter(Boolean),
  );
  if (incoming.size === 0) return false;
  for (const id of incoming) {
    if (savedIds.has(id)) return false;
  }
  return true;
}

/**
 * Clears stale clusterEdits & studentOverrides from RAM and localStorage when a fresh
 * quiz run has zero submission_id overlap with saved review state.
 */
export function clearStaleReviewStateIfMismatch(incomingSubmissionIds = []) {
  if (!shouldClearStaleReviewState(rcState, incomingSubmissionIds)) return false;
  rcState.clusterEdits = {};
  rcState.studentOverrides = {};
  rcState.activeProblemKey = null;
  saveReviewStateToStorage();
  if (els.rcAutosaveStatus) {
    els.rcAutosaveStatus.textContent = 'Cleared prior quiz review state (new quiz detected)';
  }
  return true;
}
