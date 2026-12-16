**English** · [한국어](README.ko.md)

# Paper Rename Extension

Save papers, theses, and Korean cultural heritage reports with filenames you can recognize later. This Chrome extension reads the publication details on the page and uses your chosen citation format when you download a PDF.

| Site filename | Example after download                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| `article.pdf` | `Gil-dong Hong, 2024, 「Sediment transport on the west coast of Korea」, 『Journal of Coastal Studies』.pdf` |
| `report.pdf`  | `National Research Institute of Cultural Heritage, 2021, Excavation report 1.pdf`                            |

**1.0.0 is in development.** Build it from source using the steps below. See the [changelog](CHANGELOG.md) for release notes.

![Vertical Korean lettering inspired by the preface to Hunminjeongeum](docs/assets/banner.png)

## Install from source

Use [Node.js](https://nodejs.org/) 24 or later and [pnpm](https://pnpm.io/). The repository pins pnpm in [package.json](package.json). Run these commands from the project root.

```sh
pnpm install
pnpm build:dev
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `.output/chrome-mv3-unpacked`.
3. Pin the extension to the toolbar. Disable older copies of Paper Rename Extension and archreport so they don’t compete to name the same download.

To update, run `pnpm build:dev` again and click **Reload** on the extension card. If you already installed from `.output/chrome-mv3`, keep using `pnpm build` and that folder to retain the existing installation. Switching to the fixed development ID creates a separate installation. Settings and permissions don’t transfer automatically.

## Download a paper or report

1. Open a publication page and click the toolbar icon. Check the **Paper** or **Report** tab for the proposed filename.
2. Correct any missing or inaccurate details before downloading. You can copy the citation, or copy and save a paper’s bibliographic record as BibTeX or RIS.
3. Download from the site as usual. In a supported PDF viewer, choose **Download PDF with this name** in the popup to use the previewed name.

If a RISS thesis opens in a university dCollection window, leave it open, allow the university site if prompted, and reopen the popup. For multi-part e-minwon reports, the extension can download individual PDFs in sequence. Chrome may ask for permission to download multiple files.

If the extension finds no record, manual entries are for citations and exports only. If a download keeps its original name, check the site and document-type switches, then see the [diagnostics guide](docs/diagnostics.md) (Korean).

## Supported sites and permissions

- **Papers and theses** include RISS, DBpia, KISS, KCI, eArticle, Kyobo Scholar, KoreaScience, ScienceON, KRM, the National Assembly Library of Korea, the National Library of Korea, the Seoul History Archive (`history.seoul.go.kr`), dCollection, Google Scholar, ResearchGate, Academia.edu, and heripo.
- **Heritage reports** include the National Heritage Portal, NRICH, the Korea Heritage Service, e-minwon, the Chungnam Institute of History and Culture, and the National Intangible Heritage Center. See the [site registry](src/core/sites/registry.ts) for exact domains and download-only hosts.

On another site, open **Site → Rename automatically on this site** and approve the requested address. For university library access, choose **Allow as a school proxy** and check which subdomains are included. Without lasting permission, you can still open the popup to inspect and copy details on the current page.

Manage individual sites and saved extraction rules under **Settings → Sites**. If a permitted article page lacks standard metadata, Chrome’s built-in AI can propose a rule. Check the preview before saving it. Site layouts, login requirements, and embedded viewers can limit what the extension can read.

## Citation formats and filenames

Open **Settings → Formats**, select a format, turn on **Active**, and confirm the change. Papers and reports have separate active formats. The sidebar shows which one is in use.

Start with a built-in format such as **Year first**, APA, Chicago, or IEEE. Edit a copy to reorder fields, change punctuation, or give theses a separate layout. Preview before saving. You can also describe a format in a sentence and export or import your custom formats.

## Organize new downloads

1. Choose a folder in **Settings → Folder**, then select **Start filing**. If a folder is already connected, use **Save new downloads**.
2. If your library is directly under Downloads, PDFs land there. Otherwise, select the automatically created **Paper Rename Inbox** and allow editing. The location check removes its test file but may leave an empty folder. For nested libraries, enter the relative path under **Advanced settings**.
3. Filing starts after verification. By default, built-in AI sorts papers and reports into existing folders. Choose **Customize** for other options. The popup shows recent locations even if you decline system notifications.

If access expires, the extension opens a dedicated tab once at startup for the selected folders. Choose **Allow on every visit** if Chrome offers it. One prompt may cover both folders. After a restart, the Folder tab shows whether each folder remained accessible. If Chrome only offers temporary access, you can renew it from the extension popup.

Save citation-style names directly in the library or let AI choose an existing path such as Reports/Italy/Rome. If you enable folder creation, AI can add up to three levels. Uncertain matches stay at the top level. External classification requires consent both here and in AI settings.

For new PDFs from supported and allowed sites, this setting takes precedence over the paper folder in General. The extension verifies each copy before deleting the staged file, so Chrome may list the download as deleted. Choosing a different save location can prevent filing. If folder access expires, grant it again in the popup to resume pending downloads.

## Organize existing PDFs

In **Settings → Folder**, pick a folder and grant access. Analyze the PDFs, check the proposed names and destinations, and apply only the changes you want.

| Mode                                   | What happens                                                                       |
| -------------------------------------- | ---------------------------------------------------------------------------------- |
| Rename in place                        | Keep each PDF in its current folder.                                               |
| Use existing folders                   | Match by year or document type. AI can suggest existing topic folders.             |
| Prefer existing folders and add topics | Suggest new topics for unmatched files and leave previously sorted files in place. |
| Regroup by topic with AI               | Reconsider files in subfolders and propose new folders under the selected root.    |

Name conflicts get a number instead of overwriting a file. You can undo the most recent run. **Fix names after download** is a separate, optional setting for PDFs that kept their original names in the configured download folder.

## AI and privacy

Basic renaming works without an API key. Try **Settings → AI** and Chrome’s built-in model first. Chrome may need to download several gigabytes. Supported devices can also read scans with an image-capable model. Review estimated fields before using them.

- **External AI is optional.** If the built-in model is unavailable or you need a second opinion, connect OpenAI, Anthropic, Google, or an OpenAI-compatible server. For manual requests, the extension can use a connected provider if the built-in model cannot handle the task, you select an external retry, or you set external AI as your first choice. Automatic external enrichment requires a separate opt-in.
- **Check what you share.** Depending on the task, a provider may receive page text and URLs, text from the first two PDF pages, an image of the first scanned page, or folder names and sample filenames. Use a short auto-lock interval. The vault encrypts API keys locally and keeps decrypted keys in session memory while unlocked.
- **Crossref is off by default.** If enabled, a lookup sends the DOI to Crossref. Chrome Sync may sync settings and formats. The extension keeps API keys and extraction rules on the device.

See [data handling](docs/store/data-use.md), [permissions](docs/store/permissions.md), and [bundled code](docs/store/remote-code.md) for details in Korean.

## Development and testing

The extension uses WXT, TypeScript, React, and Manifest V3. Both `pnpm dev` and `pnpm build:dev` use the development ID `dbdandkdmdpjinnhankhhonnnkmpkmlg`. Production builds omit the development key.

| Command                                     | Purpose                                                                                                                       |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                  | Start the development browser with live updates.                                                                              |
| `pnpm check`                                | Check types, lint, and formatting, then run unit and integration tests.                                                       |
| `pnpm test:coverage`                        | Check 100% statements, branches, functions, and lines per source file.                                                        |
| `pnpm check:dev`                            | Build the unpacked extension and verify its ID.                                                                               |
| `pnpm install:chrome`                       | Install Chrome for Testing for [browser tests](e2e/README.md) on macOS or Linux.                                              |
| `pnpm test:e2e`                             | Test downloads and UI against local HTTPS fixtures in isolated profiles.                                                      |
| `pnpm test:llm`                             | Evaluate the built-in model after `pnpm build` with a [separate test profile](tests/eval/run.eval.ts) set via `EVAL_PROFILE`. |
| `pnpm build`                                | Create the production build in `.output/chrome-mv3`.                                                                          |
| `pnpm build:zip`                            | Package the production build for the Chrome Web Store.                                                                        |
| `pnpm check:package`                        | Create the ZIP, inspect the build, and compare the packaged files byte for byte.                                              |
| `pnpm check:warnings && pnpm check:install` | Check permission warnings and a fresh production installation after packaging.                                                |

The upload file is `.output/paper-rename-extension-<version>-chrome.zip`. Packaging does not publish it. To redraw the four icons, edit the [generator](scripts/generate_icons.py) and run `python3 scripts/generate_icons.py` with Pillow installed.

## Credits

Jinseo Hwang created the [original Paper Rename Extension](https://github.com/lzpxilfe/paper-rename-extension). Hongyeon Kim co-authored the combined edition. It incorporates report handling from [archreport](https://github.com/lzpxilfe/archreport). The original project also credits [sickle-cite](https://github.com/danhyun-jeong/sickle-cite).

## Citation

Cite **Jinseo Hwang and Hongyeon Kim** as the authors of _Paper Rename Extension_. See [CITATION.cff](CITATION.cff) for the citation metadata. For a development build, include the commit returned by `git rev-parse HEAD` so readers can identify the code you used.

## License

[MIT](LICENSE) · Copyright © 2026 Jinseo Hwang and Hongyeon Kim.
