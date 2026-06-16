# AOM 2026 Planner

A lightweight personal planner for the Academy of Management 2026 Annual Meeting, a major annual conference for management and organization scholars. The original full program is published by AOM at: <https://events.aom.org/events/aom-2026>.

Live site: <https://queenie063.github.io/aom2026-planner/>

## Features

- Search the full AOM 2026 program by session title, paper title, author, affiliation, abstract, and keywords.
- Select sessions or individual papers with a single heart toggle.
- Preserve selected paper details, including authors and abstracts, in browser local storage.
- View papers and abstracts inside each session.
- Export selected items as JSON, CSV, Word-compatible `.doc`, or browser print-to-PDF.
- Display conference times in the same clock format used by the official AOM program.

## Files

- `index.html` - main application shell.
- `styles.css` - page layout and visual styling.
- `app.js` - search, selection, local storage, detail view, and export logic.
- `data/program.json` - bundled static AOM 2026 program data for GitHub Pages.
- `server.js` - optional local proxy for refreshing live data from the AOM API.
- `scripts/build-static-data.js` - rebuilds `data/program.json` from the local proxy.
- `.github/workflows/deploy-pages.yml` - GitHub Pages deployment workflow.

## Notes

- The GitHub Pages version uses the bundled `data/program.json`, so it does not require a running backend.
- The bundled data file is large because it includes session details, paper authors, and abstracts for full offline-style search.
- To refresh the static data locally, run `node .\server.js`, then run `node .\scripts\build-static-data.js`, and push the updated `data/program.json`.
- Selection data is stored only in the current browser through `localStorage`; it is not synced across devices.
