# AOM 2026 Planner

本地运行：

```powershell
node .\server.js
```

然后打开：

```text
http://127.0.0.1:4317
```

Features:

- Loads the AOM 2026 full program from the official API.
- Searches session title, paper title, authors, abstract, and keywords.
- Selects sessions or papers with a single heart toggle.
- Saves paper abstracts and authors into browser local storage.
- Exports JSON, CSV, Word-compatible `.doc`, or browser print-to-PDF.
- Displays conference time in the official AOM timezone, Eastern Time.

Static deployment:

```powershell
node .\scripts\build-static-data.js
```

The generated `data/program.json` lets the app run on GitHub Pages without the local Node proxy.
