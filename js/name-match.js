import { logModeEvent } from './mode-indicator.js';
// TALLY Privacy Bridge v32 — Step 4 Match Names drawer (STRICTLY RAM-ONLY).
// Never writes names, rosters, or crop strips to storage or any network API.

import { els, fbState, hooks, nameMatchState, state } from './state.js';
import {
  assignNameInMap,
  clearNameMap,
  csvEscape,
  formatScoreNum,
  getFileStem,
  getFuzzyRosterMatches,
  parseRosterText,
  triggerDownload,
  unassignNameInMap,
} from './utils.js';

export function getLocalStudentNameMap() {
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

export function getAssignedNameSet() {
  return new Set(Array.from(nameMatchState.assignedBySubId.values()).map((n) => n.toLowerCase()));
}

export function assignNameToStudent(subId, rawName) {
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

export function unassignStudentName(subId) {
  unassignNameInMap(nameMatchState.assignedBySubId, subId);
}

export function clearAllMatchedNames() {
  clearNameMap(nameMatchState.assignedBySubId, nameMatchState.cropModeBySubId);
}

export function getMatchableStudentList() {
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

export function updateNameMatchProgress() {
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
  if (typeof hooks.onNameMatchChanged === 'function') {
    hooks.onNameMatchChanged();
  }
}

export function renderNameMatchRosterChips() {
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

export async function renderCropStripIntoButton(btnEl, student, mode, token) {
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

export function focusNextUnmatchedInput(currentSubId) {
  if (!els.nmCardsGrid) return;
  const inputs = Array.from(els.nmCardsGrid.querySelectorAll('.nm-typeahead-input'));
  if (inputs.length === 0) return;
  const idx = inputs.findIndex((inp) => inp.dataset.subId === currentSubId);
  const next = idx >= 0 && idx + 1 < inputs.length ? inputs[idx + 1] : inputs[0];
  if (next) next.focus();
}

export function renderNameMatchCards() {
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

export function renderNameMatchAll() {
  renderNameMatchRosterChips();
  renderNameMatchCards();
  updateNameMatchProgress();
}

export function exportMatchedLookupCsv() {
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
  logModeEvent('local', 'Exported matched lookup CSV locally (names never left browser)');
}

export function bindNameMatchEvents() {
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

export { parseRosterText, getFuzzyRosterMatches, assignNameInMap, unassignNameInMap, clearNameMap } from './utils.js';
