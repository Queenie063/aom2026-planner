const state = {
  event: null,
  sessions: [],
  lookups: null,
  details: new Map(),
  selections: loadSelections(),
  savedTab: "all",
  renderedLimit: 80,
  loadingDetails: new Set(),
  expanded: new Set(),
  fullSearchQuery: "",
  fullSearchIds: null,
  fullSearchPending: false,
  searchRun: 0,
  staticMode: false,
};

const API_ORIGIN = window.location.protocol === "file:" ? "http://127.0.0.1:4317" : "";

const els = {
  statusLine: document.querySelector("#statusLine"),
  reloadBtn: document.querySelector("#reloadBtn"),
  exportJsonBtn: document.querySelector("#exportJsonBtn"),
  exportCsvBtn: document.querySelector("#exportCsvBtn"),
  exportDocBtn: document.querySelector("#exportDocBtn"),
  exportPdfBtn: document.querySelector("#exportPdfBtn"),
  searchInput: document.querySelector("#searchInput"),
  dateFilter: document.querySelector("#dateFilter"),
  typeFilter: document.querySelector("#typeFilter"),
  divisionFilter: document.querySelector("#divisionFilter"),
  abstractOnly: document.querySelector("#abstractOnly"),
  resultCount: document.querySelector("#resultCount"),
  loadProgress: document.querySelector("#loadProgress"),
  results: document.querySelector("#results"),
  savedCount: document.querySelector("#savedCount"),
  savedList: document.querySelector("#savedList"),
  tabs: document.querySelectorAll(".tab"),
  dialog: document.querySelector("#detailDialog"),
  detailTitle: document.querySelector("#detailTitle"),
  detailBody: document.querySelector("#detailBody"),
  closeDetail: document.querySelector("#closeDetail"),
  printArea: document.querySelector("#printArea"),
};

init();

function init() {
  bindEvents();
  renderSaved();
  loadProgram();
}

function bindEvents() {
  els.reloadBtn.addEventListener("click", () => loadProgram(true));
  els.searchInput.addEventListener("input", debounce(() => {
    state.renderedLimit = 80;
    runFullSearch();
  }, 180));
  [els.dateFilter, els.typeFilter, els.divisionFilter, els.abstractOnly].forEach((el) => {
    el.addEventListener("change", () => {
      state.renderedLimit = 80;
      renderResults();
    });
  });

  els.results.addEventListener("click", handleResultClick);
  els.savedList.addEventListener("click", handleSavedClick);
  els.detailBody.addEventListener("click", handleDialogClick);
  els.closeDetail.addEventListener("click", () => els.dialog.close());
  els.tabs.forEach((tab) => tab.addEventListener("click", () => {
    state.savedTab = tab.dataset.tab;
    els.tabs.forEach((item) => item.classList.toggle("active", item === tab));
    renderSaved();
  }));

  els.results.addEventListener("scroll", () => {
    const el = els.results;
    if (el.scrollTop + el.clientHeight > el.scrollHeight - 450) {
      state.renderedLimit += 60;
      renderResults(false);
    }
  });

  els.exportJsonBtn.addEventListener("click", exportJson);
  els.exportCsvBtn.addEventListener("click", exportCsv);
  els.exportDocBtn.addEventListener("click", exportDoc);
  els.exportPdfBtn.addEventListener("click", exportPdf);
}

async function loadProgram(force = false) {
  try {
    setStatus("Connecting to AOM full program...");
    els.results.innerHTML = `<div class="loading">Loading AOM 2026 full program...</div>`;
    const [event, lookups, sessionsPayload] = await Promise.all([
      api("/api/event"),
      api("/api/lookups"),
      force ? api(`/api/sessions/all?fresh=${Date.now()}`) : api("/api/sessions/all"),
    ]);

    if (!event?.id) throw new Error("AOM event metadata was not returned by the local proxy.");
    if (!Array.isArray(sessionsPayload.data)) throw new Error("AOM sessions were not returned by the local proxy. Open http://127.0.0.1:4317 instead of the raw HTML file.");

    state.event = event;
    state.lookups = lookups;
    state.sessions = (sessionsPayload.data || []).map(normalizeSession);
    state.fullSearchQuery = "";
    state.fullSearchIds = null;
    state.fullSearchPending = false;
    populateFilters();
    setStatus(`${event.name} | ${state.sessions.length} sessions | ${new Date(sessionsPayload.fetchedAt).toLocaleString()}`);
    renderResults();
    renderSaved();
  } catch (error) {
    await loadStaticProgram(error);
  }
}

async function loadStaticProgram(originalError) {
  try {
    setStatus("Loading bundled AOM data...");
    const payload = await fetchJson("./data/program.json");
    if (!Array.isArray(payload.sessions) || !Array.isArray(payload.details)) {
      throw new Error("Bundled program data is incomplete.");
    }

    state.staticMode = true;
    state.event = payload.event || { name: "AOM 2026" };
    state.lookups = payload.lookups || {};
    state.sessions = payload.sessions.map(normalizeSession);
    state.details = new Map(payload.details.map((detail) => [detail.id, detail]));
    state.fullSearchQuery = "";
    state.fullSearchIds = null;
    state.fullSearchPending = false;
    populateFilters();
    setStatus(`${state.event.name} | ${state.sessions.length} sessions | static data ${payload.generatedAt || ""}`);
    renderResults();
    renderSaved();
  } catch (staticError) {
    setStatus("Failed to load AOM data");
    els.resultCount.textContent = "0 sessions";
    els.loadProgress.textContent = "";
    els.results.innerHTML = `<div class="error">${escapeHtml(originalError.message)}<br>${escapeHtml(staticError.message)}${window.location.protocol === "file:" ? "<br>Use http://127.0.0.1:4317 after starting the local server." : ""}</div>`;
  }
}

async function runFullSearch() {
  const query = clean(els.searchInput.value);
  const run = state.searchRun + 1;
  state.searchRun = run;

  if (query.length < 2) {
    state.fullSearchQuery = "";
    state.fullSearchIds = null;
    state.fullSearchPending = false;
    renderResults();
    return;
  }

  state.fullSearchQuery = query;
  state.fullSearchIds = null;
  state.fullSearchPending = true;
  setStatus(`${state.event?.name || "AOM 2026"} | Searching full paper/author/abstract index...`);
  renderResults();

  try {
    const payload = state.staticMode
      ? fullSearchStatic(query)
      : await api(`/api/search/full?q=${encodeURIComponent(query)}`);
    if (state.searchRun !== run || clean(els.searchInput.value) !== query) return;
    payload.data.forEach((detail) => {
      state.details.set(detail.id, detail);
      state.expanded.add(detail.id);
    });
    state.fullSearchIds = new Set(payload.data.map((detail) => detail.id));
    state.fullSearchPending = false;
    setStatus(`${state.event?.name || "AOM 2026"} | Full search ready | ${payload.count} matches`);
    renderResults();
  } catch (error) {
    if (state.searchRun !== run) return;
    state.fullSearchPending = false;
    state.fullSearchIds = new Set();
    els.results.innerHTML = `<div class="error">${escapeHtml(error.message)}</div>`;
  }
}

function fullSearchStatic(query) {
  const normalized = clean(query).toLowerCase();
  const data = [...state.details.values()].filter((detail) => detailSearchText(detail).includes(normalized));
  return {
    query,
    count: data.length,
    indexed: state.details.size,
    total: state.details.size,
    data,
  };
}

async function api(url) {
  const response = await fetch(`${API_ORIGIN}${url}`);
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    throw new Error(`Expected JSON from ${url}, but received ${contentType || "unknown content type"}. Open http://127.0.0.1:4317.`);
  }
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || `HTTP ${response.status}`);
  }
  return payload;
}

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} while loading ${url}`);
  return response.json();
}

function populateFilters() {
  const dates = uniquePreserve(state.sessions.map((session) => formatDateKey(session.startAt)).filter(Boolean));
  const types = unique(state.sessions.map((session) => session.type).filter(Boolean));
  const divisions = unique(state.sessions.flatMap((session) => session.divisions.map((division) => division.abbreviation || division.name)).filter(Boolean));

  fillSelect(els.dateFilter, "All dates", dates);
  fillSelect(els.typeFilter, "All types", types);
  fillSelect(els.divisionFilter, "All divisions", divisions);
}

function fillSelect(select, label, values) {
  const current = select.value;
  select.innerHTML = `<option value="">${label}</option>` + values.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("");
  select.value = values.includes(current) ? current : "";
}

function renderResults(resetHtml = true) {
  if (state.fullSearchPending) {
    els.resultCount.textContent = "Searching full program";
    els.loadProgress.textContent = "Building complete paper/author/abstract index. First search can take a while.";
    els.results.innerHTML = `<div class="loading">Searching all sessions, papers, authors, and abstracts...</div>`;
    return;
  }

  const filtered = getFilteredSessions();
  els.resultCount.textContent = `${filtered.length} sessions`;
  const visible = filtered.slice(0, state.renderedLimit);

  if (!visible.length) {
    els.loadProgress.textContent = progressText(filtered.length);
    els.results.innerHTML = `<div class="empty">No matching results</div>`;
    return;
  }

  els.loadProgress.textContent = progressText(filtered.length);
  const html = visible.map(renderSessionRow).join("");
  if (resetHtml) {
    els.results.innerHTML = html;
  } else {
    els.results.innerHTML = html;
  }
}

function getFilteredSessions() {
  const q = clean(els.searchInput.value).toLowerCase();
  const date = els.dateFilter.value;
  const type = els.typeFilter.value;
  const division = els.divisionFilter.value;
  const abstractOnly = els.abstractOnly.checked;

  return state.sessions.filter((session) => {
    if (q && state.fullSearchIds && !state.fullSearchIds.has(session.id)) return false;
    if (date && formatDateKey(session.startAt) !== date) return false;
    if (type && session.type !== type) return false;
    if (division && !session.divisions.some((item) => [item.name, item.abbreviation].includes(division))) return false;
    if (abstractOnly && !hasKnownAbstract(session)) return false;
    if (q && state.fullSearchIds) return true;
    if (!q) return true;
    const detail = state.details.get(session.id);
    const detailText = detail ? flattenDetailText(detail) : "";
    return `${session.title} ${session.type} ${session.location} ${session.divisionText} ${session.keywords} ${detailText}`.toLowerCase().includes(q);
  });
}

function renderSessionRow(session) {
  const detail = state.details.get(session.id);
  const papers = detail ? normalizePapers(detail) : [];
  const showPapers = detail && (clean(els.searchInput.value) || els.abstractOnly.checked || state.expanded.has(session.id));
  const selected = hasSelection(`session:${session.id}`);
  const paperHint = papers.length ? `${papers.length} papers` : session.paperCount ? `${session.paperCount} papers` : "";
  const badges = [
    session.type,
    session.divisionText,
    paperHint,
    session.hasAbstract ? "abstract" : "",
  ].filter(Boolean);

  return `
    <article class="session-row" data-session-id="${escapeAttr(session.id)}">
      <div class="session-main">
        <div>
          <div class="title">${escapeHtml(session.title)}</div>
          <div class="meta">
            <span>${escapeHtml(formatTimeRange(session.startAt, session.endAt))}</span>
            <span>${escapeHtml(session.location || "No location")}</span>
            ${session.aomSessionId ? `<span>Session ${escapeHtml(String(session.aomSessionId))}</span>` : ""}
          </div>
          <div class="badges">${badges.map((badge) => `<span class="badge">${escapeHtml(badge)}</span>`).join("")}</div>
        </div>
        <div class="row-actions">
          <button class="small-button detail" data-action="detail" type="button">Details</button>
          <button class="heart-button ${selected ? "active" : ""}" data-action="save-session" type="button" aria-label="${selected ? "Unselect session" : "Select session"}">&hearts;</button>
        </div>
      </div>
      ${showPapers ? renderPaperList(session, papers) : ""}
    </article>
  `;
}

function renderPaperList(session, papers) {
  if (!papers.length) return "";
  return `
    <div class="papers">
      ${papers.map((paper) => {
        const selected = hasSelection(`paper:${paper.id}`);
        return `
          <div class="paper-row" data-session-id="${escapeAttr(session.id)}" data-paper-id="${escapeAttr(paper.id)}">
            <div>
              <div class="paper-title">${escapeHtml(paper.title)}</div>
              <div class="meta">${escapeHtml(paper.authors || "No authors listed")}</div>
              <p class="abstract-snippet">${escapeHtml(truncate(paper.abstract || "No abstract", 260))}</p>
            </div>
            <div class="row-actions">
              <button class="heart-button ${selected ? "active" : ""}" data-action="save-paper" type="button" aria-label="${selected ? "Unselect paper" : "Select paper"}">&hearts;</button>
            </div>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

async function handleResultClick(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;

  const row = event.target.closest("[data-session-id]");
  const sessionId = row?.dataset.sessionId;
  if (!sessionId) return;

  const action = button.dataset.action;
  if (action === "detail") {
    state.expanded.add(sessionId);
    await showDetail(sessionId);
    return;
  }

  if (action === "save-session") {
    await saveSession(sessionId);
    return;
  }

  if (action === "save-paper") {
    const paperId = event.target.closest("[data-paper-id]")?.dataset.paperId;
    await savePaper(sessionId, paperId);
  }
}

async function handleDialogClick(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const sessionId = button.dataset.sessionId;
  if (!sessionId) return;

  if (button.dataset.action === "save-session") {
    await saveSession(sessionId);
    await showDetail(sessionId);
  }

  if (button.dataset.action === "save-paper") {
    await savePaper(sessionId, button.dataset.paperId);
    await showDetail(sessionId, button.dataset.paperId);
  }
}

async function handleSavedClick(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const item = event.target.closest("[data-key]");
  const key = item?.dataset.key;
  if (!key) return;

  if (button.dataset.action === "remove") {
    delete state.selections[key];
    persistSelections();
    renderSaved();
    renderResults();
  }

  if (button.dataset.action === "view") {
    const selection = state.selections[key];
    await showDetail(selection.sessionId, selection.paperId);
  }
}

async function getDetail(sessionId) {
  return fetchDetail(sessionId, { announce: true });
}

async function fetchDetail(sessionId, options = {}) {
  if (state.details.has(sessionId)) return state.details.get(sessionId);
  if (state.staticMode) return null;
  if (state.loadingDetails.has(sessionId)) return null;
  state.loadingDetails.add(sessionId);
  if (options.announce) setStatus(`Loading details ${sessionId}...`);
  try {
    const detail = await api(`/api/sessions/${encodeURIComponent(sessionId)}`);
    state.details.set(sessionId, detail);
    return detail;
  } finally {
    state.loadingDetails.delete(sessionId);
    if (options.announce && state.event) setStatus(`${state.event.name} | ${state.sessions.length} sessions`);
  }
}

function progressText(filteredCount) {
  const pieces = [];
  if (filteredCount > state.renderedLimit) pieces.push(`showing first ${state.renderedLimit}`);
  if (state.fullSearchIds) pieces.push(`full search matches ${state.fullSearchIds.size}`);
  return pieces.join(" | ");
}

async function showDetail(sessionId, paperId = null) {
  const detail = await getDetail(sessionId);
  if (!detail) return;
  const session = normalizeSession(detail);
  const papers = normalizePapers(detail);
  els.detailTitle.textContent = session.title;
  els.detailBody.innerHTML = `
    <div class="meta">
      <span>${escapeHtml(formatTimeRange(session.startAt, session.endAt))}</span>
      <span>${escapeHtml(session.location || "No location")}</span>
      <span>${escapeHtml(session.type || "")}</span>
      ${session.aomSessionId ? `<span>Session ${escapeHtml(String(session.aomSessionId))}</span>` : ""}
    </div>
    <div class="row-actions" style="justify-content:flex-start;margin:12px 0 4px;">
      <button class="heart-button labeled ${hasSelection(`session:${session.id}`) ? "active" : ""}" data-action="save-session" data-session-id="${escapeAttr(session.id)}" type="button">&hearts; <span>${hasSelection(`session:${session.id}`) ? "Selected session" : "Select session"}</span></button>
    </div>
    ${session.description ? `<p class="abstract">${escapeHtml(session.description)}</p>` : ""}
    ${papers.length ? papers.map((paper) => renderDetailPaper(session.id, paper, paper.id === paperId)).join("") : `<p class="empty">No paper or abstract entries for this session.</p>`}
  `;
  if (!els.dialog.open) els.dialog.showModal();
  renderResults();
}

function renderDetailPaper(sessionId, paper, focus) {
  return `
    <section class="detail-paper" ${focus ? "autofocus" : ""}>
      <h3>${escapeHtml(paper.title)}</h3>
      <div class="meta">${escapeHtml(paper.authors || "No authors listed")}${paper.aomSubmissionId ? ` | Submission ${escapeHtml(String(paper.aomSubmissionId))}` : ""}</div>
      <div class="row-actions" style="justify-content:flex-start;margin:9px 0;">
        <button class="heart-button labeled ${hasSelection(`paper:${paper.id}`) ? "active" : ""}" data-action="save-paper" data-session-id="${escapeAttr(sessionId)}" data-paper-id="${escapeAttr(paper.id)}" type="button">&hearts; <span>${hasSelection(`paper:${paper.id}`) ? "Selected paper" : "Select paper"}</span></button>
      </div>
      <p class="abstract">${escapeHtml(paper.abstract || "No abstract")}</p>
    </section>
  `;
}

async function saveSession(sessionId) {
  const detail = await getDetail(sessionId);
  const session = normalizeSession(detail || state.sessions.find((item) => item.id === sessionId));
  const key = `session:${sessionId}`;

  if (state.selections[key]) {
    delete state.selections[key];
  } else {
    state.selections[key] = {
      key,
      kind: "session",
      sessionId,
      title: session.title,
      session,
      papers: detail ? normalizePapers(detail) : [],
      savedAt: new Date().toISOString(),
    };
  }

  persistSelections();
  renderSaved();
  renderResults();
}

async function savePaper(sessionId, paperId) {
  const detail = await getDetail(sessionId);
  const session = normalizeSession(detail);
  const paper = normalizePapers(detail).find((item) => item.id === paperId);
  if (!paper) return;

  const key = `paper:${paper.id}`;
  if (state.selections[key]) {
    delete state.selections[key];
  } else {
    state.selections[key] = {
      key,
      kind: "paper",
      sessionId,
      paperId: paper.id,
      title: paper.title,
      authors: paper.authors,
      abstract: paper.abstract,
      aomSubmissionId: paper.aomSubmissionId,
      session,
      savedAt: new Date().toISOString(),
    };
  }

  persistSelections();
  renderSaved();
  renderResults();
}

function renderSaved() {
  const selections = getSavedItems();
  els.savedCount.textContent = String(Object.keys(state.selections).length);
  if (!selections.length) {
    els.savedList.innerHTML = `<div class="empty">No selected items</div>`;
    return;
  }

  els.savedList.innerHTML = selections.map((item) => `
    <article class="saved-item" data-key="${escapeAttr(item.key)}">
      <h3>${escapeHtml(item.title)}</h3>
      <div class="meta">
        <span>${item.kind === "paper" ? "Paper" : "Session"}</span>
        <span>${escapeHtml(formatTimeRange(item.session?.startAt, item.session?.endAt))}</span>
      </div>
      ${item.kind === "paper" ? `<p class="abstract-snippet">${escapeHtml(truncate(item.abstract || "No abstract", 160))}</p>` : ""}
      <div class="saved-actions">
        <button class="small-button" data-action="view" type="button">查看</button>
        <button class="small-button remove" data-action="remove" type="button">移除</button>
      </div>
    </article>
  `).join("");
}

function getSavedItems() {
  const items = Object.values(state.selections).sort((a, b) => {
    const at = a.session?.startAt || "";
    const bt = b.session?.startAt || "";
    return at.localeCompare(bt) || a.title.localeCompare(b.title);
  });
  if (state.savedTab === "all") return items;
  if (state.savedTab === "paper") return items.filter((item) => item.kind === "paper");
  return items.filter((item) => item.kind === state.savedTab);
}

function exportJson() {
  downloadBlob("aom-2026-planner-selection.json", JSON.stringify(getSavedItems(), null, 2), "application/json;charset=utf-8");
}

function exportCsv() {
  const rows = [["kind", "date_time_edt", "session_title", "paper_title", "authors", "abstract", "location", "aom_submission_id"]];
  getSavedItems().forEach((item) => {
    rows.push([
      item.kind,
      formatTimeRange(item.session?.startAt, item.session?.endAt),
      item.session?.title || item.title,
      item.kind === "paper" ? item.title : "",
      item.authors || "",
      item.abstract || "",
      item.session?.location || "",
      item.aomSubmissionId || item.session?.aomSubmissionId || "",
    ]);
  });
  const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  downloadBlob("aom-2026-planner-selection.csv", csv, "text/csv;charset=utf-8");
}

function exportDoc() {
  const html = buildReportHtml();
  downloadBlob("aom-2026-selected-abstracts.doc", html, "application/msword;charset=utf-8");
}

function exportPdf() {
  els.printArea.innerHTML = buildReportBody();
  window.print();
}

function buildReportHtml() {
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>AOM 2026 Selected Abstracts</title>
  <style>
    body{font-family:Georgia,'Times New Roman',serif;color:#111;line-height:1.45;}
    h1{font-size:24px;margin:0 0 16px;}
    h2{font-size:18px;margin:24px 0 8px;}
    h3{font-size:15px;margin:14px 0 5px;}
    p{font-size:12px;margin:5px 0;}
    .meta{color:#555;}
    .item{margin-bottom:18px;page-break-inside:avoid;}
  </style>
</head>
<body>${buildReportBody()}</body>
</html>`;
}

function buildReportBody() {
  const items = getSavedItems();
  const grouped = groupByDate(items);
  const sections = Object.entries(grouped).map(([date, dateItems]) => `
    <h2>${escapeHtml(date)}</h2>
    ${dateItems.map((item) => renderReportItem(item)).join("")}
  `).join("");

  return `
    <h1>AOM 2026 Selected Sessions and Abstracts</h1>
    <p class="meta">Generated ${escapeHtml(new Date().toLocaleString())} | ${items.length} saved items</p>
    ${sections || "<p>No saved items.</p>"}
  `;
}

function renderReportItem(item) {
  if (item.kind === "paper") {
    return `
      <section class="item report-item">
        <h3>${escapeHtml(item.title)}</h3>
        <p class="meta">${escapeHtml(item.authors || "No authors listed")}</p>
        <p class="meta">${escapeHtml(formatTimeRange(item.session?.startAt, item.session?.endAt))} | ${escapeHtml(item.session?.location || "")}</p>
        <p><strong>Session:</strong> ${escapeHtml(item.session?.title || "")}</p>
        <p>${escapeHtml(item.abstract || "No abstract")}</p>
      </section>
    `;
  }

  const papers = item.papers || [];
  return `
    <section class="item report-item">
      <h3>${escapeHtml(item.title)}</h3>
      <p class="meta">${escapeHtml(formatTimeRange(item.session?.startAt, item.session?.endAt))} | ${escapeHtml(item.session?.location || "")}</p>
      ${papers.map((paper) => `
        <p><strong>${escapeHtml(paper.title)}</strong></p>
        <p class="meta">${escapeHtml(paper.authors || "No authors listed")}</p>
        <p>${escapeHtml(paper.abstract || "No abstract")}</p>
      `).join("")}
    </section>
  `;
}

function normalizeSession(raw = {}) {
  const divisions = (raw.divisions || []).map((item) => item.divisionInterestGroup || item.division || item).filter(Boolean);
  const location = [raw.locationName || raw.location?.name, raw.locationRoom || raw.location?.room].filter(Boolean).join(" | ");
  const presentations = raw.presentations || raw.papers || [];
  const hasAbstract = presentations.some((paper) => clean(paper.description || paper.abstract));

  return {
    id: raw.id,
    title: clean(raw.title || raw.name || "Untitled session"),
    description: clean(raw.description || raw.abstract || ""),
    startAt: raw.startAt || raw.startsAt || raw.start || "",
    endAt: raw.endAt || raw.endsAt || raw.end || "",
    type: raw.type || raw.sessionType || "",
    aomSessionId: raw.aomSessionId,
    aomSubmissionId: raw.aomSubmissionId,
    location,
    divisions,
    divisionText: divisions.map((item) => item.abbreviation || item.name).filter(Boolean).join(", "),
    keywords: clean(raw.topicKeywords || raw.keywords || ""),
    paperCount: presentations.length,
    hasAbstract,
  };
}

function normalizePapers(detail = {}) {
  return (detail.presentations || detail.papers || []).map((paper, index) => {
    const participants = (paper.participants || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
    const authors = participants
      .filter((item) => !item.role?.name || /author/i.test(item.role.name))
      .map((item) => {
        const user = item.user || item;
        const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || user.name || "";
        return user.organization ? `${name} (${user.organization})` : name;
      })
      .filter(Boolean)
      .join("; ");

    return {
      id: String(paper.id || paper.aomPresentationId || `${detail.id}-paper-${index}`),
      title: clean(paper.title || "Untitled paper"),
      abstract: clean(paper.description || paper.abstract || ""),
      authors,
      aomPresentationId: paper.aomPresentationId,
      aomSubmissionId: paper.aomSubmissionId,
    };
  });
}

function hasKnownAbstract(session) {
  if (session.hasAbstract) return true;
  const detail = state.details.get(session.id);
  return detail ? normalizePapers(detail).some((paper) => paper.abstract) : false;
}

function flattenDetailText(detail) {
  return normalizePapers(detail).map((paper) => `${paper.title} ${paper.authors} ${paper.abstract}`).join(" ");
}

function detailSearchText(detail) {
  const session = normalizeSession(detail);
  const papers = normalizePapers(detail);
  const participants = (detail.participants || []).map((item) => {
    const user = item.user || item;
    return [user.firstName, user.lastName, user.name, user.organization, user.functionalTitle, item.role?.name].filter(Boolean).join(" ");
  });
  return [
    session.title,
    session.description,
    session.type,
    session.location,
    session.divisionText,
    session.keywords,
    ...participants,
    ...papers.map((paper) => `${paper.title} ${paper.authors} ${paper.abstract} ${paper.aomSubmissionId || ""}`),
  ].join(" ").toLowerCase();
}

function groupByDate(items) {
  return items.reduce((acc, item) => {
    const key = item.session?.startAt ? formatDateKey(item.session.startAt) : "No date";
    acc[key] ||= [];
    acc[key].push(item);
    return acc;
  }, {});
}

function hasSelection(key) {
  return Boolean(state.selections[key]);
}

function loadSelections() {
  try {
    const parsed = JSON.parse(localStorage.getItem("aom-2026-planner-selections") || "{}");
    Object.values(parsed).forEach((item) => {
      delete item.status;
    });
    return parsed;
  } catch {
    return {};
  }
}

function persistSelections() {
  localStorage.setItem("aom-2026-planner-selections", JSON.stringify(state.selections));
}

function setStatus(text) {
  els.statusLine.textContent = text;
}

function formatDateKey(value) {
  if (!value) return "";
  const parts = apiClockParts(value);
  if (!parts) return "";
  return `${parts.weekday}, ${parts.day} ${parts.month} ${parts.year}`;
}

function formatTimeRange(start, end) {
  if (!start) return "No time";
  const startParts = apiClockParts(start);
  const endParts = end ? apiClockParts(end) : null;
  if (!startParts) return "No time";
  return `${startParts.weekday.toUpperCase()}, ${startParts.day} ${startParts.month} ${startParts.year} ${startParts.time}${endParts ? ` - ${endParts.time}` : ""} EDT`;
}

function apiClockParts(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return {
    weekday: weekdays[date.getUTCDay()],
    day: String(date.getUTCDate()),
    month: months[date.getUTCMonth()],
    year: String(date.getUTCFullYear()),
    time: `${hours}:${minutes}`,
  };
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function unique(values) {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

function uniquePreserve(values) {
  return [...new Set(values)];
}

function truncate(value, length) {
  const text = clean(value);
  return text.length > length ? `${text.slice(0, length - 1)}...` : text;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  }[char]));
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, "&#96;");
}

function csvCell(value) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function downloadBlob(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function debounce(fn, delay) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}
