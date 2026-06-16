const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.PORT || 4317);
const API_BASE = "https://api.events.aom.org";
const EVENT_ID = "default-aom-2026";
const EVENT_SLUG = "aom-2026";
const ROOT = __dirname;

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

const apiHeaders = {
  "x-client-type": "attendee",
  "x-event-id": EVENT_ID,
  "accept": "application/json",
  "user-agent": "aom-planner-local/1.0",
};

const cache = {
  allSessions: null,
  sessionDetails: new Map(),
  detailIndexPromise: null,
  indexedCount: 0,
  indexTotal: 0,
};

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
  });
  res.end(JSON.stringify(payload));
}

function sendText(res, status, text) {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(text);
}

async function fetchAom(route, search = "") {
  const url = `${API_BASE}${route}${search}`;
  const response = await fetch(url, { headers: apiHeaders });
  const body = await response.text();
  if (!response.ok) {
    const error = new Error(`AOM API ${response.status}: ${body.slice(0, 300)}`);
    error.status = response.status;
    throw error;
  }
  return body ? JSON.parse(body) : null;
}

async function fetchAllSessions() {
  if (cache.allSessions) return cache.allSessions;

  const countPayload = await fetchAom("/sessions/count");
  const count = Number(countPayload.count || 0);
  const limit = 100;
  const pages = Math.max(1, Math.ceil(count / limit));
  const data = [];

  for (let page = 1; page <= pages; page += 1) {
    const payload = await fetchAom("/sessions", `?page=${page}&limit=${limit}`);
    data.push(...(payload.data || []));
  }

  cache.allSessions = { count, data, fetchedAt: new Date().toISOString() };
  return cache.allSessions;
}

async function fetchSessionDetail(id) {
  if (cache.sessionDetails.has(id)) return cache.sessionDetails.get(id);
  const detail = await fetchAom(`/sessions/${encodeURIComponent(id)}`);
  cache.sessionDetails.set(id, detail);
  return detail;
}

async function ensureDetailIndex() {
  if (cache.detailIndexPromise) return cache.detailIndexPromise;

  cache.detailIndexPromise = (async () => {
    const sessionsPayload = await fetchAllSessions();
    const sessions = sessionsPayload.data.filter((session) => session.type !== "MEETING");
    const queue = sessions.slice();
    const concurrency = 16;
    cache.indexTotal = sessions.length;
    cache.indexedCount = 0;

    async function worker() {
      while (queue.length) {
        const session = queue.shift();
        if (cache.sessionDetails.has(session.id)) {
          cache.indexedCount += 1;
          continue;
        }
        try {
          await fetchSessionDetail(session.id);
        } finally {
          cache.indexedCount += 1;
        }
      }
    }

    await Promise.all(Array.from({ length: concurrency }, worker));
    return cache.sessionDetails;
  })();

  return cache.detailIndexPromise;
}

function searchableText(detail) {
  const pieces = [
    detail.title,
    detail.description,
    detail.additionalInfo,
    detail.topicKeywords,
    detail.type,
    detail.locationName,
    detail.locationRoom,
    ...(detail.otherAbbreviations || []),
    ...(detail.divisions || []).map((item) => item.divisionInterestGroup?.name || item.divisionInterestGroup?.abbreviation || ""),
  ];

  for (const presentation of detail.presentations || []) {
    pieces.push(presentation.title, presentation.description, presentation.aomSubmissionId);
    for (const participant of presentation.participants || []) {
      const user = participant.user || participant;
      pieces.push(user.firstName, user.lastName, user.name, user.organization, user.functionalTitle, participant.role?.name);
    }
  }

  for (const participant of detail.participants || []) {
    const user = participant.user || participant;
    pieces.push(user.firstName, user.lastName, user.name, user.organization, user.functionalTitle, participant.role?.name);
  }

  return pieces.filter(Boolean).join(" ").toLowerCase();
}

async function fullSearch(query) {
  const normalized = String(query || "").trim().toLowerCase();
  if (!normalized) return [];
  await ensureDetailIndex();
  return [...cache.sessionDetails.values()].filter((detail) => searchableText(detail).includes(normalized));
}

async function handleApi(req, res, url) {
  try {
    if (url.pathname === "/api/event") {
      const event = await fetchAom(`/events/slug/${EVENT_SLUG}`);
      sendJson(res, 200, event);
      return;
    }

    if (url.pathname === "/api/lookups") {
      sendJson(res, 200, await fetchAom("/lookups"));
      return;
    }

    if (url.pathname === "/api/sessions/count") {
      sendJson(res, 200, await fetchAom("/sessions/count"));
      return;
    }

    if (url.pathname === "/api/index/status") {
      sendJson(res, 200, {
        indexed: cache.indexedCount,
        total: cache.indexTotal,
        ready: Boolean(cache.detailIndexPromise) && cache.indexedCount >= cache.indexTotal && cache.indexTotal > 0,
      });
      return;
    }

    if (url.pathname === "/api/search/full") {
      const query = url.searchParams.get("q") || "";
      const matches = await fullSearch(query);
      sendJson(res, 200, {
        query,
        count: matches.length,
        indexed: cache.indexedCount,
        total: cache.indexTotal,
        data: matches,
      });
      return;
    }

    if (url.pathname === "/api/sessions/all") {
      if (url.searchParams.has("fresh")) cache.allSessions = null;
      sendJson(res, 200, await fetchAllSessions());
      return;
    }

    if (url.pathname === "/api/sessions") {
      sendJson(res, 200, await fetchAom("/sessions", url.search));
      return;
    }

    const detailMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)$/);
    if (detailMatch) {
      sendJson(res, 200, await fetchSessionDetail(detailMatch[1]));
      return;
    }

    sendJson(res, 404, { error: "Unknown API route" });
  } catch (error) {
    sendJson(res, error.status || 502, { error: error.message });
  }
}

function serveStatic(req, res, url) {
  const requested = url.pathname === "/" ? "/index.html" : url.pathname;
  const filePath = path.normalize(path.join(ROOT, decodeURIComponent(requested)));

  if (!filePath.startsWith(ROOT)) {
    sendText(res, 403, "Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      sendText(res, 404, "Not found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "content-type": mimeTypes[ext] || "application/octet-stream",
      "cache-control": "no-store",
    });
    res.end(content);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith("/api/")) {
    handleApi(req, res, url);
  } else {
    serveStatic(req, res, url);
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`AOM planner running at http://127.0.0.1:${PORT}`);
});
