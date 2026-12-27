import { DEFAULT_TRIAGE_TIERS, classifyTriageTier } from './triage.js';
import { logModeEvent } from './mode-indicator.js';
// TALLY Privacy Bridge v32 — Step 3 Apply Feedback & annotated PDF export.

import {
  teacherPrefsState,
  ASPECT_RATIO_WARN_THRESHOLD,
  GENERIC_CORRECT_NOTE_PATTERNS,
  NOISY_INTERMEDIATE_NOTE_PATTERNS,
  els,
  fbState,
  liveState,
  state,
} from './state.js';
import {
  clamp01,
  formatScoreNum,
  getFileStem,
  inferMaxPointsForProblem,
  normalizeRotation,
  parseLookupCsv,
  setFbProgress,
  showInlineError,
  tallySet,
  triggerDownload,
  visualPointToPdfPoint,
} from './utils.js';
import { updateNameMatchProgress } from './name-match.js';

export function normalizeAnnotation(raw) {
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

export function getAnnotationStyle(ann) {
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

export function toWinAnsiSafe(text) {
  return String(text ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/\u00D7/g, 'x')
    .replace(/\u2713|\u2714/g, 'OK')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

export function shouldDisplayAnnotationNote(ann, style) {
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

export function getVisibleAnnotations(pageData) {
  const rawList = Array.isArray(pageData?.annotations) ? pageData.annotations : [];
  const normalized = [];
  const dedupeIndex = new Map();
  for (const raw of rawList) {
    if (!raw || raw._suppressed_duplicate) continue;
    const ann = normalizeAnnotation(raw);
    if (!ann) continue;
    const style = getAnnotationStyle(ann);
    if (style.isPrompt) continue;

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

export function visualRectToPdfRect(u1, v1, u2, v2, W, H, rot) {
  const p1 = visualPointToPdfPoint(u1, v1, W, H, rot);
  const p2 = visualPointToPdfPoint(u2, v2, W, H, rot);
  return {
    x: Math.min(p1.x, p2.x),
    y: Math.min(p1.y, p2.y),
    width: Math.abs(p2.x - p1.x),
    height: Math.abs(p2.y - p1.y),
  };
}

export function rebuildFeedbackMatches() {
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

export function updateFbSummaryUI() {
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

export function updateFbControls() {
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

export function getFbStudentChunks() {
  const chunkSize = Math.max(1, Number(state.pagesPerSubmission) || 1);
  const bySub = new Map();
  fbState.matchedPages.forEach((mp, idx) => {
    const key = mp.submissionId || `chunk-${Math.floor(idx / chunkSize)}`;
    if (!bySub.has(key)) bySub.set(key, []);
    bySub.get(key).push(mp);
  });
  return Array.from(bySub.entries()).map(([id, pages]) => ({ id, pages }));
}

export async function renderFbPreviewPage() {
  const token = ++fbState.renderToken;
  cleanupFbPreviewResources();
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

      const firstPageIds = computeFirstPageIds(fbState.matchedPages);
      const isFirstForStudent = isFirstPageOfStudent(item, firstPageIds);

      let scoreBannerDrawn = false;
      let scoreBannerBottomY = 0.015 * H;

      // Score header banner (Page 1 of each student only, mirrors exportAnnotatedPdf)
      if (fbState.showScore && isFirstForStudent && (item.submissionData || item.pageData.needs_human_review)) {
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
          scoreBannerDrawn = true;
          scoreBannerBottomY = by + bh;
        }
      }

      // Optional triage sticker on Page 1 of each student only (upper-left below score banner, vector pill fallback)
      if (fbState.stampTriage && isFirstForStudent) {
        const tier = getTriageTierForItem(item);
        if (tier) {
          const stickerImg = await loadTriageImage(tier);
          const marginX = 0.02 * W;
          const stickerY = scoreBannerDrawn ? scoreBannerBottomY + 8 : 0.015 * H;
          if (stickerImg) {
            const size = Math.max(54, Math.min(108, W * 0.13));
            ctx.drawImage(stickerImg, marginX, stickerY, size, size);
          } else {
            ctx.save();
            const fSize = Math.max(10, Math.min(13, W * 0.018));
            ctx.font = `700 ${fSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
            const lbl = tier.shortLabel;
            const pw = ctx.measureText(lbl).width + 16;
            const ph = fSize + 10;
            const px = marginX;
            const py = stickerY;
            ctx.fillStyle = tier.bg;
            ctx.strokeStyle = tier.color;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.roundRect ? ctx.roundRect(px, py, pw, ph, ph / 2) : ctx.rect(px, py, pw, ph);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = tier.color;
            ctx.textBaseline = 'middle';
            ctx.fillText(lbl, px + 8, py + ph / 2 + 0.5);
            ctx.restore();
          }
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

      // v39 memory safety: convert canvas to compact JPEG blob URL and release backing store immediately.
      const blobUrl = await new Promise((resolve) => {
        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob((blob) => resolve(blob ? URL.createObjectURL(blob) : null), 'image/jpeg', 0.85);
        } else {
          resolve(null);
        }
      });
      if (blobUrl) {
        fbPreviewBlobUrls.push(blobUrl);
        const img = document.createElement('img');
        img.src = blobUrl;
        img.alt = `${item.pageId} preview`;
        img.className = 'fb-thumb-img';
        img.style.width = '100%';
        img.style.height = 'auto';
        img.style.display = 'block';
        canvas.width = 0;
        canvas.height = 0;
        stage.appendChild(img);
      } else {
        stage.appendChild(canvas);
      }
      card.appendChild(stage);
      els.fbCanvasStage.appendChild(card);
    }
    setupFbInfiniteScroll(chunks);
  } catch (err) {
    showInlineError(els.fbError, `Preview failed: ${err.message}`);
  }
}

const fbPreviewBlobUrls = [];
let fbScrollObserver = null;
let fbLoadedStudentCount = 1;

function cleanupFbPreviewResources() {
  if (fbScrollObserver) {
    fbScrollObserver.disconnect();
    fbScrollObserver = null;
  }
  while (fbPreviewBlobUrls.length > 0) {
    const u = fbPreviewBlobUrls.pop();
    try {
      URL.revokeObjectURL(u);
    } catch {
      // ignore
    }
  }
}

function updateFbScrollBar(loaded, total) {
  if (!els.fbScrollBar || !els.fbScrollStatus) return;
  if (total <= 1) {
    els.fbScrollBar.classList.add('hidden');
    return;
  }
  els.fbScrollBar.classList.remove('hidden');
  if (loaded >= total) {
    els.fbScrollStatus.textContent = `Showing ${loaded} / ${total} students`;
    if (els.fbShowAllBtn) els.fbShowAllBtn.classList.add('hidden');
  } else {
    els.fbScrollStatus.textContent = `Showing ${loaded} / ${total} students · Scroll for more`;
    if (els.fbShowAllBtn) els.fbShowAllBtn.classList.remove('hidden');
  }
}

function setupFbInfiniteScroll(chunks) {
  fbLoadedStudentCount = Math.max(fbLoadedStudentCount, 1);
  const total = Array.isArray(chunks) ? chunks.length : 0;
  updateFbScrollBar(Math.min(total, fbState.previewIndex + 1), total);
  if (fbScrollObserver) {
    fbScrollObserver.disconnect();
    fbScrollObserver = null;
  }
  if (!els.fbScrollSentinel || typeof IntersectionObserver !== 'function') return;
  if (fbState.previewIndex >= total - 1) return;

  fbScrollObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      if (fbState.previewIndex < total - 1) {
        fbState.previewIndex += 1;
        fbLoadedStudentCount = fbState.previewIndex + 1;
        appendNextStudentPreview(chunks[fbState.previewIndex], total);
      }
      break;
    }
  }, { rootMargin: '160px' });
  fbScrollObserver.observe(els.fbScrollSentinel);
}

async function appendNextStudentPreview(chunk, totalStudents) {
  if (!chunk || !els.fbCanvasStage || !fbState.pdfDoc) return;
  const header = document.createElement('div');
  header.className = 'fb-student-divider';
  const chunkSub = fbState.submissionsById.get(chunk.id) || chunk.pages.find((p) => p.submissionData)?.submissionData || null;
  const scoreTxt = chunkSub && chunkSub.total_score !== undefined && chunkSub.total_score !== null
    ? ` · Total: ${formatScoreNum(chunkSub.total_score)}${chunkSub.max_score !== undefined && chunkSub.max_score !== null ? `/${formatScoreNum(chunkSub.max_score)}` : ''}`
    : '';
  header.textContent = `${chunk.id}${scoreTxt} · ${chunk.pages.length} page${chunk.pages.length === 1 ? '' : 's'}`;
  els.fbCanvasStage.appendChild(header);

  const firstPageIds = computeFirstPageIds(fbState.matchedPages);
  for (const item of chunk.pages) {
    const pdfPage = await fbState.pdfDoc.getPage(item.originalPageNumber);
    const baseVp = pdfPage.getViewport({ scale: 1 });
    const scale = Math.min(1.15, Math.max(0.45, 360 / Math.max(1, baseVp.width)));
    const vp = pdfPage.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d');
    await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;

    const blobUrl = await new Promise((resolve) => {
      if (typeof canvas.toBlob === 'function') {
        canvas.toBlob((blob) => resolve(blob ? URL.createObjectURL(blob) : null), 'image/jpeg', 0.85);
      } else {
        resolve(null);
      }
    });
    const card = document.createElement('div');
    card.className = 'fb-thumb-card';
    const meta = document.createElement('div');
    meta.className = 'fb-thumb-meta';
    meta.textContent = `${item.pageId}${isFirstPageOfStudent(item, firstPageIds) ? ' · Page 1' : ''}`;
    card.appendChild(meta);
    if (blobUrl) {
      fbPreviewBlobUrls.push(blobUrl);
      const img = document.createElement('img');
      img.src = blobUrl;
      img.alt = `${item.pageId} preview`;
      img.style.width = '100%';
      img.style.height = 'auto';
      img.style.display = 'block';
      canvas.width = 0;
      canvas.height = 0;
      card.appendChild(img);
    } else {
      card.appendChild(canvas);
    }
    els.fbCanvasStage.appendChild(card);
  }
  updateFbScrollBar(Math.min(totalStudents, fbState.previewIndex + 1), totalStudents);
  if (els.fbPageIndicator) {
    els.fbPageIndicator.textContent = `Student ${fbState.previewIndex + 1} of ${totalStudents}`;
  }
}

export async function showAllFbPreviewStudents() {
  const chunks = getFbStudentChunks();
  while (fbState.previewIndex < chunks.length - 1) {
    fbState.previewIndex += 1;
    await appendNextStudentPreview(chunks[fbState.previewIndex], chunks.length);
  }
  updateFbScrollBar(chunks.length, chunks.length);
}

export async function handleFbPdfSelected(file) {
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

export async function handleFbCsvSelected(file) {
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

export function applyFeedbackDataToStep3(data, displayName, opts = {}) {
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

export async function handleFbJsonSelected(file) {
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

export async function exportAnnotatedPdf() {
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
    const embeddedTriagePngs = new Map();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const pages = pdfDoc.getPages();
    const firstPageIds = computeFirstPageIds(fbState.matchedPages);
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

      const isFirstForStudent = isFirstPageOfStudent(item, firstPageIds);

      let scoreBannerDrawn = false;
      let scoreBannerBottomV = 0.015;

      // Score header banner (Page 1 of each student only)
      if (fbState.showScore && isFirstForStudent && (item.submissionData || item.pageData.needs_human_review)) {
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
          scoreBannerDrawn = true;
          scoreBannerBottomV = bv + bh / dispH;
        }
      }

      // Optional triage sticker on Page 1 of each student only (upper-left below score banner, pdf-lib embedPng + vector pill fallback)
      if (fbState.stampTriage && isFirstForStudent) {
        const tier = getTriageTierForItem(item);
        if (tier) {
          let pngImg = embeddedTriagePngs.get(tier.key);
          if (pngImg === undefined) {
            const bytes = await loadTriageBytes(tier);
            if (bytes) {
              try {
                pngImg = await pdfDoc.embedPng(bytes);
              } catch {
                pngImg = null;
              }
            } else {
              pngImg = null;
            }
            embeddedTriagePngs.set(tier.key, pngImg);
          }
          const stickerPt = Math.max(46, Math.min(72, dispW * 0.11));
          const su = 0.02;
          const sv = scoreBannerDrawn ? scoreBannerBottomV + 6 / dispH : 0.015;
          if (pngImg) {
            const sRect = visualRectToPdfRect(su, sv, su + stickerPt / dispW, sv + stickerPt / dispH, W, H, rot);
            page.drawImage(pngImg, {
              x: sRect.x,
              y: sRect.y,
              width: sRect.width,
              height: sRect.height,
              rotate: textRotate,
            });
          } else {
            const safeLbl = toWinAnsiSafe(tier.shortLabel);
            const fSize = Math.max(7.5, Math.min(9.5, dispW * 0.015));
            const pw = fontBold.widthOfTextAtSize(safeLbl, fSize) + 12;
            const ph = fSize + 8;
            const pu = 0.02;
            const pRect = visualRectToPdfRect(pu, sv, pu + pw / dispW, sv + ph / dispH, W, H, rot);
            const hexToRgb = (hex) => {
              const h = hex.replace('#', '');
              return rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
            };
            page.drawRectangle({
              x: pRect.x,
              y: pRect.y,
              width: pRect.width,
              height: pRect.height,
              color: hexToRgb(tier.bg),
              borderColor: hexToRgb(tier.color),
              borderWidth: 1,
            });
            const tp = visualPointToPdfPoint(pu + 6 / dispW, sv + (ph - 4) / dispH, W, H, rot);
            page.drawText(safeLbl, {
              x: tp.x,
              y: tp.y,
              size: fSize,
              font: fontBold,
              color: hexToRgb(tier.color),
              rotate: textRotate,
            });
          }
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
    logModeEvent('local', `Stamped & exported annotated PDF locally (${fbState.matchedPages.length} pages)`);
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

const triageImageCache = new Map(); // tierKey -> HTMLImageElement | null
const triageBytesCache = new Map(); // tierKey -> ArrayBuffer | null

export function deriveStudentGroupKey(item) {
  if (!item) return '';
  const direct = String(item.submissionId ?? item.pageData?.submission_id ?? '').trim();
  if (direct) return direct;
  const pid = String(item.pageId ?? item.pageData?.page_id ?? '').trim();
  if (!pid) return '';
  return pid.replace(/-P\d+$/i, '') || pid;
}

function getPageOrderRank(item, fallbackIdx) {
  const pid = String(item?.pageId ?? item?.pageData?.page_id ?? '').trim();
  const suffix = pid.match(/-P(\d+)$/i);
  if (suffix) {
    return { kind: 0, num: Number(suffix[1]), idx: fallbackIdx };
  }
  const off = Number(item?.pageOffset ?? item?.pageData?.page_offset);
  if (Number.isFinite(off) && off >= 0) {
    return { kind: 1, num: off, idx: fallbackIdx };
  }
  const orig = Number(item?.originalPageNumber ?? item?.pageData?.original_page_number);
  if (Number.isFinite(orig) && orig >= 0) {
    return { kind: 2, num: orig, idx: fallbackIdx };
  }
  return { kind: 3, num: fallbackIdx, idx: fallbackIdx };
}

export function computeFirstPageIds(items) {
  const list = Array.isArray(items) ? items : [];
  const bestByStudent = new Map();
  list.forEach((item, idx) => {
    if (!item) return;
    const key = deriveStudentGroupKey(item) || `__idx_${idx}`;
    const rank = getPageOrderRank(item, idx);
    const prev = bestByStudent.get(key);
    if (
      !prev ||
      rank.kind < prev.rank.kind ||
      (rank.kind === prev.rank.kind && rank.num < prev.rank.num) ||
      (rank.kind === prev.rank.kind && rank.num === prev.rank.num && rank.idx < prev.rank.idx)
    ) {
      bestByStudent.set(key, { item, rank });
    }
  });
  const firstIds = new Set();
  for (const { item } of bestByStudent.values()) {
    const pid = String(item.pageId ?? item.pageData?.page_id ?? '').trim();
    if (pid) firstIds.add(pid);
    firstIds.add(item);
  }
  return firstIds;
}

export function isFirstPageOfStudent(item, firstPageIds) {
  if (!item || !firstPageIds) return false;
  if (firstPageIds.has(item)) return true;
  const pid = String(item.pageId ?? item.pageData?.page_id ?? '').trim();
  return Boolean(pid && firstPageIds.has(pid));
}

function isStudentFirstPage(item, allItems = null) {
  if (!item) return false;
  if (Array.isArray(allItems) && allItems.length > 0) {
    return isFirstPageOfStudent(item, computeFirstPageIds(allItems));
  }
  const pid = String(item.pageId ?? item.pageData?.page_id ?? '').trim();
  if (/-P\d+$/i.test(pid)) return /-P1$/i.test(pid);
  const off = Number(item.pageOffset ?? item.pageData?.page_offset);
  if (Number.isFinite(off)) return off === 1 || off === 0;
  return true;
}

function getTriageTierForItem(item) {
  const sub = item?.submissionData;
  if (!sub || sub.total_score === undefined || sub.total_score === null) return null;
  if (sub.max_score === undefined || sub.max_score === null || Number(sub.max_score) <= 0) return null;
  const tierKey = classifyTriageTier(sub.total_score, sub.max_score, teacherPrefsState.current.triageCutoffs);
  return DEFAULT_TRIAGE_TIERS[tierKey] || null;
}

async function loadTriageImage(tier) {
  if (!tier || typeof Image === 'undefined') return null;
  if (triageImageCache.has(tier.key)) return triageImageCache.get(tier.key);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('sticker load failed'));
      el.src = tier.asset;
    });
    triageImageCache.set(tier.key, img);
    return img;
  } catch {
    triageImageCache.set(tier.key, null);
    return null;
  }
}

async function loadTriageBytes(tier) {
  if (!tier || typeof fetch !== 'function') return null;
  if (triageBytesCache.has(tier.key)) return triageBytesCache.get(tier.key);
  try {
    const resp = await fetch(tier.asset);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const bytes = await resp.arrayBuffer();
    triageBytesCache.set(tier.key, bytes);
    return bytes;
  } catch {
    triageBytesCache.set(tier.key, null);
    return null;
  }
}
