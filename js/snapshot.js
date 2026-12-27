// TALLY Privacy Bridge v41 — Safe Anonymized Snapshot (.zip) Export & Import
// Pure-JS STORE (method 0) ZIP encoder/decoder with real IEEE 802.3 CRC-32.
// Zero external dependencies, zero CDN requests, strictly RAM-only.
// Never uses localStorage, sessionStorage, IndexedDB, or any network API.

export const SNAPSHOT_SCHEMA_VERSION = '1.0';
export const SNAPSHOT_APP_VERSION = 'v41';
export const SNAPSHOT_PRIVACY_GUARANTEE = 'anonymized_only_no_names_no_pdf_no_keys';

export const ALLOWED_SNAPSHOT_FILES = Object.freeze([
  'manifest.json',
  'ocr_pages.json',
  'rubric.json',
  'review_state.json',
  'feedback.json',
  'class_summary_anonymized.json',
  'teacher_prefs.json',
  'activity_log.json',
]);

const ALLOWED_SNAPSHOT_FILE_SET = new Set(ALLOWED_SNAPSHOT_FILES);

const FORBIDDEN_SNAPSHOT_KEY_SET = new Set([
  'apikey',
  'api_key',
  'accesskey',
  'access_key',
  'pilotcode',
  'pilot_code',
  'xtallykey',
  'x_tally_key',
  'x-tally-key',
  'authorization',
  'authheader',
  'auth_header',
  'authheaders',
  'auth_headers',
  'namemap',
  'name_map',
  'namematchstate',
  'name_match_state',
  'studentnames',
  'student_names',
  'studentname',
  'student_name',
  'roster',
  'rostertext',
  'roster_text',
  'lookupcsv',
  'lookup_csv',
  'pdfdata',
  'pdf_data',
  'pdfbytes',
  'pdf_bytes',
  'pageimages',
  'page_images',
  'redactionboxes',
  'redaction_boxes',
  'namecrops',
  'name_crops',
]);

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: false });

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date = new Date()) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const year = Math.min(2107, Math.max(1980, d.getFullYear()));
  const dosDate = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  return { dosDate, dosTime };
}

function normalizeZipEntryName(rawName) {
  const name = String(rawName ?? '').replace(/\\/g, '/').trim();
  if (!name) {
    throw new Error('Snapshot entry filename cannot be empty.');
  }
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.split('/').includes('..')) {
    throw new Error(`Unsafe snapshot entry path rejected: "${name}".`);
  }
  if (name === '__proto__' || name === 'constructor' || name === 'prototype') {
    throw new Error(`Unsafe snapshot entry name rejected: "${name}".`);
  }
  return name;
}

function normalizeFileEntries(files) {
  if (Array.isArray(files)) {
    return files.map((entry) => ({
      name: normalizeZipEntryName(entry?.name),
      bytes: entry?.data instanceof Uint8Array
        ? entry.data
        : textEncoder.encode(typeof entry?.data === 'string' ? entry.data : JSON.stringify(entry?.data ?? {}, null, 2)),
    }));
  }
  if (!files || typeof files !== 'object') {
    throw new Error('Expected an object or array of files for snapshot.');
  }
  return Object.entries(files).map(([name, data]) => ({
    name: normalizeZipEntryName(name),
    bytes: data instanceof Uint8Array
      ? data
      : textEncoder.encode(typeof data === 'string' ? data : JSON.stringify(data ?? {}, null, 2)),
  }));
}

/**
 * Strict allowlist guard: ONLY anonymized TALLY snapshot JSON filenames are permitted.
 * Throws if any forbidden or unrecognized filename is present.
 */
export function assertSafeSnapshotFiles(files) {
  const entries = normalizeFileEntries(files);
  if (entries.length === 0) {
    throw new Error('Snapshot cannot be empty.');
  }
  for (const { name } of entries) {
    if (!ALLOWED_SNAPSHOT_FILE_SET.has(name)) {
      throw new Error(
        `Refused to include disallowed file "${name}" in safe snapshot. Allowed files: ${ALLOWED_SNAPSHOT_FILES.join(', ')}.`,
      );
    }
  }
  return entries.map((e) => e.name);
}

/**
 * Recursively strips forbidden secret/PII keys (API keys, pilot codes, auth headers,
 * name maps, rosters, PDF/crop blobs) from plain JS objects and arrays.
 */
export function sanitizeSnapshotObject(value) {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeSnapshotObject(item));
  }
  const clean = {};
  for (const [key, val] of Object.entries(value)) {
    if (FORBIDDEN_SNAPSHOT_KEY_SET.has(key.toLowerCase())) {
      continue;
    }
    clean[key] = sanitizeSnapshotObject(val);
  }
  return clean;
}

/**
 * Pure-JS uncompressed (STORE, method 0) ZIP encoder.
 * Compatible with Windows Explorer, macOS Finder, Python zipfile, and PowerShell Expand-Archive.
 */
export function buildStoreZip(files, now = new Date()) {
  const entries = normalizeFileEntries(files);
  const { dosDate, dosTime } = toDosDateTime(now);

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, bytes } of entries) {
    const nameBytes = textEncoder.encode(name);
    const dataBytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const checksum = crc32(dataBytes);
    const size = dataBytes.length;

    // Local File Header (30 bytes + filename)
    const lfh = new Uint8Array(30 + nameBytes.length);
    const lfhView = new DataView(lfh.buffer);
    lfhView.setUint32(0, 0x04034b50, true); // local file header signature
    lfhView.setUint16(4, 20, true);         // version needed to extract (2.0)
    lfhView.setUint16(6, 0x0800, true);     // general purpose bit flag (UTF-8)
    lfhView.setUint16(8, 0, true);          // compression method: 0 (STORE)
    lfhView.setUint16(10, dosTime, true);   // last mod file time
    lfhView.setUint16(12, dosDate, true);   // last mod file date
    lfhView.setUint32(14, checksum, true);  // CRC-32
    lfhView.setUint32(18, size, true);      // compressed size
    lfhView.setUint32(22, size, true);      // uncompressed size
    lfhView.setUint16(26, nameBytes.length, true); // file name length
    lfhView.setUint16(28, 0, true);         // extra field length
    lfh.set(nameBytes, 30);

    localParts.push(lfh, dataBytes);

    // Central Directory File Header (46 bytes + filename)
    const cdh = new Uint8Array(46 + nameBytes.length);
    const cdhView = new DataView(cdh.buffer);
    cdhView.setUint32(0, 0x02014b50, true); // central file header signature
    cdhView.setUint16(4, 20, true);         // version made by (2.0)
    cdhView.setUint16(6, 20, true);         // version needed to extract (2.0)
    cdhView.setUint16(8, 0x0800, true);     // general purpose bit flag (UTF-8)
    cdhView.setUint16(10, 0, true);         // compression method: 0 (STORE)
    cdhView.setUint16(12, dosTime, true);   // last mod file time
    cdhView.setUint16(14, dosDate, true);   // last mod file date
    cdhView.setUint32(16, checksum, true);  // CRC-32
    cdhView.setUint32(20, size, true);      // compressed size
    cdhView.setUint32(24, size, true);      // uncompressed size
    cdhView.setUint16(28, nameBytes.length, true); // file name length
    cdhView.setUint16(30, 0, true);         // extra field length
    cdhView.setUint16(32, 0, true);         // file comment length
    cdhView.setUint16(34, 0, true);         // disk number start
    cdhView.setUint16(36, 0, true);         // internal file attributes
    cdhView.setUint32(38, 0, true);         // external file attributes
    cdhView.setUint32(42, offset, true);    // relative offset of local header
    cdh.set(nameBytes, 46);

    centralParts.push(cdh);
    offset += lfh.length + size;
  }

  const centralDirOffset = offset;
  let centralDirSize = 0;
  for (const part of centralParts) {
    centralDirSize += part.length;
  }

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);        // EOCD signature
  eocdView.setUint16(4, 0, true);                 // number of this disk
  eocdView.setUint16(6, 0, true);                 // disk where central directory starts
  eocdView.setUint16(8, entries.length, true);    // total entries on this disk
  eocdView.setUint16(10, entries.length, true);   // total entries in central directory
  eocdView.setUint32(12, centralDirSize, true);   // size of central directory
  eocdView.setUint32(16, centralDirOffset, true); // offset of central directory
  eocdView.setUint16(20, 0, true);                // comment length

  const totalLength = centralDirOffset + centralDirSize + eocd.length;
  const out = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of localParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  out.set(eocd, cursor);
  return out;
}

/**
 * Pure-JS uncompressed (STORE, method 0) ZIP decoder with CRC-32 verification.
 */
export function readStoreZip(input) {
  let bytes;
  if (input instanceof Uint8Array) {
    bytes = input;
  } else if (input instanceof ArrayBuffer) {
    bytes = new Uint8Array(input);
  } else if (ArrayBuffer.isView(input)) {
    bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  } else {
    throw new Error('ZIP input must be a Uint8Array or ArrayBuffer.');
  }

  if (bytes.length < 22) {
    throw new Error('Invalid or corrupted ZIP file (file is too short).');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory record scanning backward from end (max comment = 65535)
  const minEocdOffset = Math.max(0, bytes.length - 22 - 65535);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minEocdOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid or corrupted ZIP file (missing central directory marker).');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirSize = view.getUint32(eocdOffset + 12, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);

  if (centralDirOffset + centralDirSize > eocdOffset) {
    throw new Error('Invalid or corrupted ZIP file (central directory bounds exceed file).');
  }

  const entries = [];
  const files = {};
  const textFiles = {};
  let cursor = centralDirOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error('Invalid or corrupted ZIP file (bad central directory header).');
    }
    const method = view.getUint16(cursor + 10, true);
    const expectedCrc = view.getUint32(cursor + 16, true);
    const compSize = view.getUint32(cursor + 20, true);
    const uncompSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    if (cursor + 46 + nameLen > bytes.length) {
      throw new Error('Invalid or corrupted ZIP file (truncated entry filename).');
    }
    const rawName = textDecoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    // Skip directory entries
    if (rawName.endsWith('/')) continue;

    const name = normalizeZipEntryName(rawName);
    if (method !== 0) {
      throw new Error(
        `Unsupported ZIP compression method (${method}) for "${name}". Please use an uncompressed (STORE) snapshot ZIP created by TALLY Privacy Bridge.`,
      );
    }
    if (compSize !== uncompSize) {
      throw new Error(`Corrupted ZIP entry "${name}" (size mismatch).`);
    }
    if (localHeaderOffset + 30 > bytes.length || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error(`Corrupted ZIP entry "${name}" (missing local header).`);
    }
    const lfhNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lfhExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > bytes.length) {
      throw new Error(`Corrupted ZIP entry "${name}" (truncated file data).`);
    }

    const data = bytes.slice(dataStart, dataEnd);
    const actualCrc = crc32(data);
    if (actualCrc !== expectedCrc) {
      throw new Error(`Corrupted ZIP entry "${name}" (CRC-32 checksum mismatch).`);
    }

    entries.push({ name, bytes: data, crc32: actualCrc, size: data.length });
    files[name] = data;
    textFiles[name] = textDecoder.decode(data);
  }

  return { entries, files, textFiles };
}

function countStudentsInOcrPages(ocrPages) {
  if (!Array.isArray(ocrPages)) return 0;
  const ids = new Set();
  for (const p of ocrPages) {
    const id = String(p?.submission_id ?? p?.student_id ?? '').trim();
    if (id) ids.add(id);
  }
  return ids.size;
}

function countRubricProblems(rubric) {
  if (!rubric || typeof rubric !== 'object') return 0;
  if (Array.isArray(rubric.problems)) return rubric.problems.length;
  if (rubric.problems && typeof rubric.problems === 'object') return Object.keys(rubric.problems).length;
  return 0;
}

export function buildSnapshotFilename(now = new Date()) {
  const d = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
  return `tally_snapshot_${stamp}.zip`;
}

/**
 * Assemble and validate a strictly anonymized snapshot package (.zip).
 * Only allowlisted JSON filenames are included; secrets & PII keys are stripped recursively.
 */
export function buildSafeSnapshotPackage({
  ocrPages = null,
  rubric = null,
  reviewState = null,
  feedback = null,
  summary = null,
  teacherPrefs = null,
  activityLog = null,
  now = new Date(),
} = {}) {
  const files = {};
  const safeOcrPages = Array.isArray(ocrPages) && ocrPages.length > 0
    ? sanitizeSnapshotObject(ocrPages)
    : null;
  const safeRubric = rubric && typeof rubric === 'object'
    ? sanitizeSnapshotObject(rubric)
    : null;
  const safeReviewState = reviewState && typeof reviewState === 'object'
    ? sanitizeSnapshotObject(reviewState)
    : null;
  const safeFeedback = feedback && typeof feedback === 'object'
    ? sanitizeSnapshotObject(feedback)
    : null;
  const safeSummary = summary && typeof summary === 'object'
    ? sanitizeSnapshotObject(summary)
    : null;
  const safeTeacherPrefs = teacherPrefs && typeof teacherPrefs === 'object'
    ? sanitizeSnapshotObject(teacherPrefs)
    : null;
  const safeActivityLog = Array.isArray(activityLog) && activityLog.length > 0
    ? sanitizeSnapshotObject(activityLog)
    : null;

  if (safeOcrPages) {
    files['ocr_pages.json'] = JSON.stringify({
      schema_version: SNAPSHOT_SCHEMA_VERSION,
      ocr_pages: safeOcrPages,
    }, null, 2);
  }
  if (safeRubric) {
    files['rubric.json'] = JSON.stringify(safeRubric, null, 2);
  }
  if (safeReviewState) {
    files['review_state.json'] = JSON.stringify(safeReviewState, null, 2);
  }
  if (safeFeedback) {
    files['feedback.json'] = JSON.stringify(safeFeedback, null, 2);
  }
  if (safeSummary) {
    files['class_summary_anonymized.json'] = JSON.stringify(safeSummary, null, 2);
  }
  if (safeTeacherPrefs) {
    files['teacher_prefs.json'] = JSON.stringify(safeTeacherPrefs, null, 2);
  }
  if (safeActivityLog) {
    files['activity_log.json'] = JSON.stringify(safeActivityLog, null, 2);
  }

  const includedFiles = ['manifest.json', ...Object.keys(files)];
  const manifest = {
    schema_version: SNAPSHOT_SCHEMA_VERSION,
    app_version: SNAPSHOT_APP_VERSION,
    exported_at: (now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()).toISOString(),
    privacy_guarantee: SNAPSHOT_PRIVACY_GUARANTEE,
    included_files: includedFiles,
    ocr_page_count: safeOcrPages ? safeOcrPages.length : 0,
    student_count: safeOcrPages ? countStudentsInOcrPages(safeOcrPages) : 0,
    rubric_problem_count: safeRubric ? countRubricProblems(safeRubric) : 0,
    has_review_state: Boolean(safeReviewState),
    has_feedback: Boolean(safeFeedback),
    has_summary: Boolean(safeSummary),
  };

  const orderedFiles = { 'manifest.json': JSON.stringify(manifest, null, 2), ...files };
  assertSafeSnapshotFiles(orderedFiles);

  const bytes = buildStoreZip(orderedFiles, now);
  return {
    bytes,
    manifest,
    includedFiles,
    filename: buildSnapshotFilename(now),
  };
}

/**
 * Parse a TALLY snapshot (.zip) purely in RAM and return recognized safe JSON sections.
 * Ignores folder wrappers/junk files like __MACOSX/. Rejects unsupported compression or empty zips.
 */
export function parseSnapshotZip(input) {
  let archive;
  try {
    archive = readStoreZip(input);
  } catch (err) {
    return {
      ok: false,
      error: err?.message || 'Could not read snapshot ZIP file.',
    };
  }

  const recognized = {};
  for (const [entryName, text] of Object.entries(archive.textFiles)) {
    if (entryName.startsWith('__MACOSX/') || entryName.endsWith('.DS_Store')) continue;
    const baseName = entryName.includes('/') ? entryName.split('/').pop() : entryName;
    if (!ALLOWED_SNAPSHOT_FILE_SET.has(baseName)) continue;
    try {
      recognized[baseName] = sanitizeSnapshotObject(JSON.parse(text));
    } catch (err) {
      return {
        ok: false,
        error: `Could not parse "${baseName}" inside snapshot ZIP: ${err?.message || 'invalid JSON'}.`,
      };
    }
  }

  const contentKeys = Object.keys(recognized).filter((k) => k !== 'manifest.json' && k !== 'activity_log.json');
  if (contentKeys.length === 0) {
    return {
      ok: false,
      error: 'No recognized TALLY snapshot JSON files found in that ZIP (expected ocr_pages.json, rubric.json, review_state.json, feedback.json, class_summary_anonymized.json, or teacher_prefs.json).',
    };
  }

  const rawOcr = recognized['ocr_pages.json'];
  const ocrPages = Array.isArray(rawOcr)
    ? rawOcr
    : (Array.isArray(rawOcr?.ocr_pages) ? rawOcr.ocr_pages : null);
  const rubric = recognized['rubric.json'] || null;
  const reviewState = recognized['review_state.json'] || null;
  const feedback = recognized['feedback.json'] || null;
  const summary = recognized['class_summary_anonymized.json'] || null;
  const teacherPrefs = recognized['teacher_prefs.json'] || null;
  const activityLog = Array.isArray(recognized['activity_log.json']) ? recognized['activity_log.json'] : null;
  const manifest = recognized['manifest.json'] || null;

  const parts = [];
  if (ocrPages && ocrPages.length > 0) {
    parts.push(`${ocrPages.length} OCR page${ocrPages.length === 1 ? '' : 's'}`);
  }
  if (rubric) {
    const n = countRubricProblems(rubric);
    parts.push(n > 0 ? `rubric (${n} problem${n === 1 ? '' : 's'})` : 'rubric');
  }
  if (reviewState) parts.push('review state');
  if (feedback) parts.push('feedback');
  if (summary) parts.push('class summary');
  if (teacherPrefs) parts.push('preferences');

  return {
    ok: true,
    manifest,
    ocrPages,
    rubric,
    reviewState,
    feedback,
    summary,
    teacherPrefs,
    activityLog,
    loadedNames: Object.keys(recognized),
    summaryText: parts.length > 0 ? `Loaded snapshot: ${parts.join(' · ')}` : 'Loaded snapshot',
  };
}
