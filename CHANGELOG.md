**English** · [한국어](CHANGELOG.ko.md) · [English README](README.md)

# Paper Rename Extension changelog

## 1.0.0 (unreleased)

### Downloads and citations

- Integrated heritage report support from [archreport](https://github.com/lzpxilfe/archreport). One download listener handles both papers and reports, removing the need for cross-extension messages or a specific installation order.
- Split the popup into Paper, Report, and Site tabs. You can edit publication details, preview filenames, and export paper records as BibTeX or RIS.
- Separated authors from institutions in RISS search results. If the detail lookup fails, the extension can still link a university dCollection PDF by checking the originating tab and record identifier.
- Added separate active formats for papers and reports. Custom formats can be imported and exported.

### Sites and AI

- Added individual switches for built-in sites. Additional sites and university proxies run within the scope you approve. Removed the `tabs` and `webNavigation` permissions.
- Chrome’s built-in AI can suggest extraction rules when standard metadata is missing on an approved site. You review the preview and choose which rules to save.
- Supported built-in models take priority for missing publication details and scanned pages. Pending tasks that are still valid resume after the model downloads, even if the popup has closed.
- Added optional external AI providers, an API key vault, automatic locking, usage limits, and usage reports.

### Folder organization

- Preview proposed names and destinations for existing PDFs before applying changes. You can undo the most recent run.
- Reuse existing folders or ask AI to suggest topic folders. Corrections after download have a separate switch.

### Development and distribution

- Migrated to WXT, TypeScript, React, pnpm, and Vitest. CI checks per-file coverage, the distribution ZIP, installation warnings, and end-to-end behavior in Chrome.
- The development server and unpacked development build share a fixed extension ID. Production builds and distribution ZIPs omit the development key.

---

The following notes cover the [original extension](https://github.com/lzpxilfe/paper-rename-extension). They describe historical paths, installation steps, and permissions. For current commands, see the [README](README.md).

## 0.2.1 — Metadata accuracy, multiple authors, and repeated downloads

- **Service worker recovery.** Fixed a race that could overwrite saved page data and tab relationships with empty state before asynchronous restoration finished.
- **Viewer downloads.** Retried downloads and consecutive downloads of a paper and its appendices (PDF or HWP) could reuse the same record until the tab closed, navigated away, or the record expired. Reuse still required a reliable match.
- **Author lists.**
  - Fixed long author lists causing rejection of the entire filename. For six or more authors, filenames and citations used the first author and a count of the others. BibTeX and RIS retained the full list.
  - Removed duplicate Korean and romanized forms of the same name (`이차원 / Lee ChaWon`). Preserved distinct co-authors (`김철수·John Smith`), names with Korean affiliations (`John Smith (서울대학교)`), and spaced names such as `홍 길동` and `장 폴 사르트르`.
- **JSON-LD and thesis BibTeX.**
  - Fixed errors and incorrect titles when a `WebSite` or `Organization` node came first in a JSON-LD `@graph`.
  - Restored full Korean degree labels (`석사학위논문` and `박사학위논문`) on pages with embedded `@mastersthesis` or `@phdthesis` records.
  - Preserved equations such as `P = NP` and `α = 0.05` when removing parallel titles. Excluded `<meta name="copyright">` from author detection.
- **Popup and performance.** Applied manual institution and journal edits immediately. Matched preview byte limits to macOS and Linux, removed unnecessary polling on nonacademic pages, and fixed ZIP timestamps in the Windows PowerShell build script (`build-zip.ps1`).

## 0.2.0 — Consistent filenames across download paths

The Chromium suite in `tools/e2e` tested both extension installation orders. It covered 34 download paths, including same-tab and new-tab downloads, viewer popups, hidden iframes, blobs, POST requests, direct URLs, sleeping service workers, three proxy types, and Google Scholar. It also checked 13 sites through direct connections, proxy hosts, and path-based proxies.

- **Extension conflicts.** A coordination protocol let both extensions suggest the same filename regardless of installation order.
- **Tab relationships.** Followed new tabs and popups back to the originating publication page, including RISS links to DBpia and KISS. Removed the five-second cutoff that discarded metadata while users read the page.
- **Navigation timing.** Fixed intermittent naming failures when clicking a download link put the tab into a loading state and cleared its metadata.
- **KCI preview.** Used metadata from the same-origin parent window and excluded site names and download button labels from title detection.
- **KCI and ScienceON details.** Recognized detail pages even when their URLs contained `Search` or `Srch`.
- **RISS details.** Stopped treating detail URLs containing `/search/` as result lists and using text next to buttons as titles.
- **File extensions.** Used Content-Disposition and MIME information to determine the file type for URLs ending in `.kci` or `.do`.
- **Record identity.** Recognized nested parameters such as `sereArticleSearchBean.artiId` and matched RISS records by `control_no`. The `p_mat_type` field identifies the material type. Downloads with a different record ID could no longer inherit the wrong metadata.
- **University proxies.** Identified databases behind proxies that hid the original URL using page content and paths such as `/kciportal/` and `/search/detail/DetailView.do`.
- **Google Scholar.** Read title, authors, journal, and year from the result row containing the PDF link.
- **Single-page applications.** Refreshed metadata when navigating to another paper without a full page reload.
- **Service worker restarts.** Stored page data and tab relationships in `storage.session` until the browser closed.
- **Navigation permission.** Added `webNavigation` to identify which tab opened a popup or new tab. It shared the existing `tabs` permission warning. The extension did not retain or transmit browsing history.
- **Development IDs.** Set a fixed `key` in `manifest.json` so both unpacked extensions could find each other. The store packaging scripts (`tools/build-zip.*`) removed it.

## 0.1.7 — Thesis formatting

Excluded journal names, volumes, and issues from thesis filenames and citations, including stale values and search instructions mistaken for journal names. Preserved title brackets, university names, and degrees. For example, `홍길동, 2025, 『학위논문 제목』, 한국대학교 석사학위논문.pdf`. Applied the same distinction to BibTeX and RIS exports while retaining journal information for articles.
