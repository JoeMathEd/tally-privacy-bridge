import { logModeEvent } from './mode-indicator.js';
// TALLY Privacy Bridge v32 — Step 1 Hide Names & PDF redaction box editor.

import {
  CSV_HEADERS,
  EXPORT_DPI,
  EXPORT_JPEG_QUALITY,
  LOCAL_PDFJS_WORKER_PATH,
  MIN_BOX_FRACTION,
  MIN_RESIZE_FRACTION,
  PREVIEW_MAX_WIDTH,
  SAN_THUMBS_PER_PAGE,
  els,
  fbState,
  hooks,
  liveState,
  sanThumbState,
  state,
} from './state.js';
import {
  canvasToJpegBytes,
  clamp01,
  cryptoRandomInt,
  csvEscape,
  getFileStem,
  getNormalizedPrefix,
  normalizeRotation,
  parseLookupCsv,
  setProgress,
  showInlineError,
  tallySet,
  triggerDownload,
} from './utils.js';
import { rebuildFeedbackMatches } from './pdf-export.js';

export function createBoxId() {
  const id = `box_${state.nextBoxId}`;
  state.nextBoxId += 1;
  return id;
}

export function getChunkCount() {
  if (!state.numPages) return 0;
  return Math.ceil(state.numPages / state.pagesPerSubmission);
}

export function getBoxesForOffset(offset) {
  if (!state.boxesByOffset.has(offset)) {
    state.boxesByOffset.set(offset, []);
  }
  return state.boxesByOffset.get(offset);
}

export function getSuppressedCloneIds(offset) {
  if (!state.suppressedCloneIdsByOffset.has(offset)) {
    state.suppressedCloneIdsByOffset.set(offset, new Set());
  }
  return state.suppressedCloneIdsByOffset.get(offset);
}

export function getTotalBoxCount() {
  let total = 0;
  for (let offset = 0; offset < state.pagesPerSubmission; offset += 1) {
    total += getBoxesForOffset(offset).length;
  }
  return total;
}

export function formatBoxCoords(box) {
  const pct = (v) => `${Math.round(v * 100)}%`;
  return `${pct(box.x)},${pct(box.y)} ${pct(box.w)}×${pct(box.h)}`;
}

// --- Tab Switching ---

export function syncClonesFromPage1() {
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

export function addBoxToOffset(offset, rect) {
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

export function detachCloneIfNeeded(offset, box) {
  if (offset >= 1 && box.clonedFromId) {
    getSuppressedCloneIds(offset).add(box.clonedFromId);
    box.clonedFromId = null;
  }
}

export function syncUpdatedPage1Box(page1Box) {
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

export function removeLinkedClonesForPage1Box(page1BoxId) {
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

export function deleteBoxById(offset, boxId) {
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

export function clearOffsetBoxes(offset) {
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

export function clearAllBoxes() {
  state.boxesByOffset.clear();
  state.suppressedCloneIdsByOffset.clear();
  state.selectedBox = null;
}

export function buildCsv(rows) {
  const lines = [CSV_HEADERS.map(csvEscape).join(',')];
  for (const row of rows) {
    lines.push(CSV_HEADERS.map((key) => csvEscape(row[key])).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function generateSubmissionIds(chunkCount, prefix) {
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

export function updateBadgePreview() {
  const prefix = getNormalizedPrefix(state.idPrefix);
  els.badgePreview.textContent = prefix ? `${prefix}-0482-P1` : '0482-P1';
}

export function clearPreparedOutputs() {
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

export function updateDownloadStepUI() {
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

export function handleDownloadPdf() {
  if (!state.lastPdfUrl || !state.lastPdfName) return;
  triggerDownload(state.lastPdfUrl, state.lastPdfName);
  state.pdfDownloaded = true;
  updateDownloadStepUI();
  if (!state.csvDownloaded) {
    els.downloadCsvBtn.focus();
  }
}

export function handleDownloadCsv() {
  if (!state.lastCsvUrl || !state.lastCsvName) return;
  triggerDownload(state.lastCsvUrl, state.lastCsvName);
  state.csvDownloaded = true;
  updateDownloadStepUI();
}

export function configurePdfWorker(pdfjsLib) {
  if (!pdfjsLib?.GlobalWorkerOptions) return;

  if (typeof window.__PDF_WORKER_SOURCE__ === 'string' && window.__PDF_WORKER_SOURCE__.length > 0) {
    const workerBlob = new Blob([window.__PDF_WORKER_SOURCE__], { type: 'text/javascript' });
    pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(workerBlob);
    return;
  }

  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(LOCAL_PDFJS_WORKER_PATH, window.location.href).href;
}

export async function checkLocalFileExists(url) {
  try {
    const resp = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    return resp.ok;
  } catch {
    return false;
  }
}

export function updateChunkInfo() {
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

export function updateTotalBoxesLabel() {
  const total = getTotalBoxCount();
  els.totalBoxesLabel.textContent = `${total} redaction box${total === 1 ? '' : 'es'} across all page offsets`;
  els.clearAllBtn.disabled = total === 0 || state.isProcessing;
}

export function updateControls() {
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

export function applyBoxGeometry(el, box) {
  el.style.left = `${box.x * 100}%`;
  el.style.top = `${box.y * 100}%`;
  el.style.width = `${box.w * 100}%`;
  el.style.height = `${box.h * 100}%`;
}

export function renderOverlayBoxes(overlayLayer, offset, draftBox = null) {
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

export function updateOffsetCardMeta(offset, cardEl) {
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

export function refreshAllVisibleOffsets() {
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

export function attachOverlayInteractions(overlayLayer, offset) {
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

export async function renderPreviewChunk() {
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

export function stampIdBadge(ctx, canvasWidth, canvasHeight, pageId) {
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

export async function handlePdfSelected(file) {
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

export async function runSanitization() {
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
    hooks.updateLiveControls();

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
    if (els.s1RedactDetails) els.s1RedactDetails.open = false;
    if (els.s1RedactSummaryLine) {
      els.s1RedactSummaryLine.textContent = `Names redacted · ${totalPages} page${totalPages === 1 ? '' : 's'} prepared (click to adjust)`;
    }
    if (els.s1OptionalDetails) els.s1OptionalDetails.open = false;
    if (els.s1SanitizeCard && typeof els.s1SanitizeCard.scrollIntoView === 'function') {
      els.s1SanitizeCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    logModeEvent('local', `Sanitized ${liveState.sanitizedPages.length} page${liveState.sanitizedPages.length === 1 ? '' : 's'} locally (names removed)`);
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

export function revokeSanThumbUrls() {
  for (const u of sanThumbState.urls) {
    try { URL.revokeObjectURL(u); } catch {}
  }
  sanThumbState.urls = [];
}

export function renderSanitizedThumbsPage() {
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
    sanThumbState.urls.push(url);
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

export function renderSanitizedStep1Previews(sanitizedPages, csvRows) {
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

export function updateStep3InputsVisibility() {
  if (!els.fbCarryoverBanner || !els.fbInputsGrid) return;
  const shouldHideManual = Boolean(state.hasAutoCarryover && !state.isPresanitizedImport && !state.fbReplaceExpanded);
  els.fbCarryoverBanner.classList.toggle('hidden', !Boolean(state.hasAutoCarryover && !state.isPresanitizedImport));
  els.fbInputsGrid.classList.toggle('hidden', shouldHideManual);
}

export async function carryOverStep1ToStep3(csvRows) {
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
