# OpenCourse Library

OpenCourse Library is an installable, offline-first app for ZIP downloads of static course websites. It imports each course into the browser on your device. GitHub Pages serves the app, its dependencies, and an original sample course. The app has no account, analytics, or server-side storage.

## Use on iPad

1. Open the GitHub Pages address in Safari. The repository setup below uses an address ending in `/opencourse-library-repository/`.
2. Tap **Share → Add to Home Screen**. If Safari offers **Open as Web App**, keep it enabled.
3. Open **OpenCourse Library** from the Home Screen while connected. Wait for **Offline ready** in the sidebar or **Settings**.
4. Tap **Import course** and pick the MIT Quantum Physics I ZIP in Files. Wait for the course card to appear.
5. Open the course and use the resource categories or search to find lecture notes, readings, or assignments. Open any listed PDF directly, or choose **Original course site** to browse MIT’s original pages. Use **Resources** in the reader to return to the list. The video gallery includes links and transcripts where the ZIP supplies them. Streaming video requires internet access.
6. Bookmark a resource or mark a page complete using the reader toolbar.
7. Turn on Airplane Mode and make sure Wi-Fi is off. Return to the app and open another course page and PDF. Close the app and reopen it from the Home Screen. **Continue Reading** should return you to the last resource.
8. In **Settings → Backup and restore**, choose **Export library** and save the ZIP in Files. Keep a copy outside the browser.
9. Return online periodically for updates. If **Apply update** appears, finish any current import or export and tap it. The app reloads with the same local library.

Where Safari and Home Screen storage are separate, import or restore directly in the Home Screen app to establish the library there. Storage and install behavior vary by iPadOS version. The physical-device checks above should be repeated on the target iPad.

## Original sample

Download [Introduction to Orbital Mechanics](public/sample-course.zip) from the source or from the app’s Settings. This ZIP includes a wrapped folder, nested pages, URL queries and anchors, a root-relative link, an absolute local PDF link, a stylesheet, an illustration, and unavailable links. The sample is original and MIT-licensed. MIT OpenCourseWare files and their licensing belong to the original course and stay outside this repository.

## Windows development

Install Git and Node.js 24 LTS. Open PowerShell in the project directory.

```powershell
npm ci
npm run dev
```

Open the `/opencourse-library-repository/` URL printed by Vite. The development command serves a production build so the service worker can exercise the same routes and caches as GitHub Pages. Rebuild after edits. For UI-only hot reloading, `npx vite` serves the React source without a production offline cache.

```powershell
npm run format
npm run lint
npm run build
npm run preview
npx playwright install chromium
npm test
```

The browser tests exercise the build at `http://127.0.0.1:4173/opencourse-library-repository/`. To include the optional test for the original MIT Quantum Physics I archive, set a local path first. Keep that archive outside this repository.

```powershell
$env:OCW_TEST_ZIP = 'C:\Users\You\Downloads\8.04-spring-2013.zip'
npm test
```

Use `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to select a compatible system Chromium instead of the managed download. Use `PLAYWRIGHT_ENGINE=webkit` and `npx playwright install webkit` to run WebKit tests. A desktop WebKit run does not exercise iPad Home Screen behavior.

## GitHub Pages

1. Use an empty repository named `opencourse-library-repository` and a main branch named `main`.
2. In **Settings → Pages → Build and deployment**, set **Source** to **GitHub Actions**.
3. Push the source. The workflow installs dependencies, checks formatting and types, runs Playwright, and publishes `dist/` after the tests pass. If you set the Pages source after the first push, run **Build, test and deploy** again from **Actions**.
4. Open the URL reported by the **github-pages** environment and confirm that **Offline ready** appears.

The Vite base, service-worker scope, and manifest all use the project subdirectory. If the repository name changes, adjust the Vite base and browser test URL together. A downloadable production build can be served from a host configured to serve the folder at `/opencourse-library-repository/` over HTTPS or localhost. Opening `index.html` directly from disk cannot install a service worker.

## Back up and restore

- **Export library** includes all files, metadata, settings, bookmarks, and reading progress.
- **Export metadata** includes study data and settings. Import the matching course ZIPs before restoring it.
- **Export bookmarks** in **Bookmarks** exports course identities and bookmarks for matching courses.
- **Export course** in a course’s **Details** panel includes one course and its study data.
- **Restore backup** accepts any of these ZIPs from Files or File Explorer. It matches existing courses by identity, adds absent courses from a full backup, and merges bookmarks and progress. For progress, the more recent record determines the last resource and overlapping scroll positions. Completed pages are merged. Verify the restored library before removing the original backup.

### ZIP backup format, version 1

`opencourse-library.json` has a `format` value of `opencourse-library`, integer `version`, `kind` (`full`, `metadata`, or `bookmarks`), and arrays named `courses`, `progress`, and `bookmarks`, plus optional `settings`. A full export includes original resource bytes at `courses/<course-id>/<original-path>`. Restore rebuilds search from those resources and remaps course IDs where necessary. Course ZIPs imported from universities use the separate **Import course** action.

## Architecture

- `src/importer.ts` reads the ZIP file by Blob, validates its central directory and paths, and extracts one resource at a time. Course rows publish only after extraction and indexing succeed. IndexedDB transactions handle replacement and removal. Failed imports clean up partial resources. Staging records older than one day are cleaned up when the app opens.
- `src/storage.ts` owns the versioned IndexedDB schema and the transactions for reading progress and course removal. Files use compound course-and-path keys. When a browser rejects Blob records, the app stores binary data in chunks and serves media ranges from those chunks. The storage boundary can be replaced by a Capacitor adapter without changing course metadata, search data, or reader navigation contracts. A Capacitor package would also need native filesystem, download, and offline shell adapters.
- `src/paths.ts` resolves relative references, nested directory indexes, and same-origin absolute or root-relative references when archive paths match. `public/sw.js` serves binary resources at scoped virtual routes with MIME types and single byte ranges. Stored HTML opens through the reader, which builds a sandboxed document and passes only its resolved course assets as Blob handles. The iframe creates its own object URLs and rewrites stylesheet dependencies locally.
- `src/content.ts` removes executable and network-dependent markup and applies a restrictive CSP. The iframe has an opaque origin. Its only executable code is a nonce-authorized bridge for assets, navigation and reading position. Imported scripts are retained in the archive for export without being executed. MathML and common TeX delimiters work through native rendering and bundled KaTeX.
- `src/search.worker.ts` builds a MiniSearch index off the UI thread and caches it in IndexedDB when space allows from persisted metadata, HTML text, resources, and bookmarks. PDF.js extracts searchable text in the background after import. Visited resources and completed resources are tracked independently. The progress denominator uses top-level course sections and recognizable lecture pages when available.
- `scripts/precache.mjs` generates an application cache version from the build and includes all local dependencies. The worker serves the cached shell offline, supports an explicit update action, and retains the preceding app cache to support existing tabs.

## Troubleshooting and limits

- **Offline ready never appears.** Open the project URL over HTTPS or localhost. Reload while connected. Local file URLs and typical HTTP LAN addresses cannot register a service worker.
- **Files disappear after an OS cleanup.** Browser-managed storage can be evicted even after requesting persistence. Restore a full backup and leave enough device storage for extraction.
- **A link or video is unavailable.** The archive may have omitted it. A notice appears for unavailable links and known embedded streams. Interactive widgets, logins, online forms, remote fonts, streaming players, and script-dependent simulations can require the original website.
- **Search cannot find text in a PDF.** Give background indexing time. Scanned, encrypted, invalid, and very large PDFs can be searched by filename. OCR is outside the app. The PDF reader loads one file into memory and displays one page at a time.
- **A ZIP fails.** Encrypted files, duplicate normalized paths, invalid archives, files exceeding 1 GiB, or libraries over 8 GiB expanded per import are rejected. The 60,000-entry limit and device quota can impose lower practical limits. Large full-library ZIP downloads also depend on available memory and browser download limits. Keep the original archives and export metadata if a full backup is too large.
- **A static site looks different.** The reader retains HTML and local styling where supported. Modern UTF-8 archives work best. Script-driven styling, uncommon CSS references, cross-origin embeds, and unsupported media codecs may differ from the original site. Sepia overrides the page background where practical.
- **A local development update appears stale.** Reload online and use **Apply update** when offered. Use another browser profile to test a clean installation without deleting your library.

The application code and original sample use the [MIT License](LICENSE). Imported course material retains its own attribution and license. Bundled dependencies use their own licenses.
