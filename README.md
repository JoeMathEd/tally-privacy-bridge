# TALLY Privacy Bridge

A zero-network, browser-only companion tool for **TALLY Math** with two offline workflows in one app:

1. **Prepare & Redact:** Strip student names from multi-page scanned PDFs using true pixel-level blackout, stamp unique random non-sequential IDs (e.g., `SUB-0482-P1`), and export `sanitized_<stem>.pdf` (flattened at 200 DPI, blank metadata) plus a private `lookup_<stem>.csv`.
2. **Apply Feedback:** Load the original unsanitized PDF, `lookup_<stem>.csv`, and `feedback.json` (v1.0) locally, verify mappings and `/Rotate`-aware aspect ratios, preview badges and score headers, and download `annotated_<stem>.pdf`.

## Renaming an Existing `sanitizer/` Folder

If you already checked out the earlier prototype folder, rename it cleanly with:

```bash
git mv sanitizer privacy-bridge
```

## Folder Structure

```text
privacy-bridge/
├── index.html
├── styles.css
├── app.js
├── build_singlefile.py
├── README.md
├── lib/                    # Add these 3 local files before running
│   ├── pdf.min.mjs
│   ├── pdf.worker.min.mjs
│   └── pdf-lib.min.js
└── dist/
    └── tally-privacy-bridge.html   # Built standalone offline file
```

## 1. Populate `privacy-bridge/lib/` for Offline Use

There is **no CDN fallback**. Download `pdfjs-dist` and `pdf-lib` once on a machine with internet access and copy the three browser builds into `privacy-bridge/lib/`:

```bash
cd privacy-bridge
mkdir -p lib

npm pack pdfjs-dist@4.10.38 pdf-lib@1.17.1

tar -xzf pdfjs-dist-4.10.38.tgz --strip-components=2 -C lib \
  package/build/pdf.min.mjs \
  package/build/pdf.worker.min.mjs

tar -xzf pdf-lib-1.17.1.tgz --strip-components=2 -C lib \
  package/dist/pdf-lib.min.js

rm -f pdfjs-dist-4.10.38.tgz pdf-lib-1.17.1.tgz
```

## 2. Run Locally

ES modules and the PDF.js worker require serving over `http://localhost` during development:

```bash
cd privacy-bridge
python3 -m http.server 8000
```

Then open **http://localhost:8000** in Chrome, Edge, Firefox, or Safari.

## 3. Build Single-File Offline Bundle

Pack the entire app (HTML, CSS, JS, `pdf-lib`, and base64-inlined PDF.js + worker Blob URLs) into a single file teachers can double-click directly from `file://`:

```bash
python3 privacy-bridge/build_singlefile.py
# or, from inside privacy-bridge/:
python3 build_singlefile.py
```

Output: `privacy-bridge/dist/tally-privacy-bridge.html` (override with `--out <path>`).

## 4. Quick Test Checklist

* **Zero-network check:** In DevTools → **Network**, verify zero external requests leave `localhost` (or `file://`).
* **Prepare & Redact:** Confirm `sanitized_<stem>.pdf` has zero selectable/searchable text, blank PDF metadata, readable ID badges, and matching `lookup_<stem>.csv` (`submission_id,page_id,original_page_number,chunk_index,page_offset,redacted_box_count`).
* **Apply Feedback:** Load the original PDF + `lookup_<stem>.csv` + `feedback.json`, confirm page/student counts and any warnings, preview stamped badges/notes/score header, and download `annotated_<stem>.pdf`.