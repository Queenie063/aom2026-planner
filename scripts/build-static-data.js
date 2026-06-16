const fs = require("fs");
const path = require("path");

const LOCAL_API = process.env.AOM_PLANNER_API || "http://127.0.0.1:4317";
const OUT_DIR = path.join(__dirname, "..", "data");
const OUT_FILE = path.join(OUT_DIR, "program.json");

async function getJson(route) {
  const response = await fetch(`${LOCAL_API}${route}`);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${route} failed: ${response.status} ${text.slice(0, 300)}`);
  }
  return JSON.parse(text);
}

async function main() {
  const [event, lookups, sessionsPayload] = await Promise.all([
    getJson("/api/event"),
    getJson("/api/lookups"),
    getJson("/api/sessions/all"),
  ]);

  const sessions = sessionsPayload.data || [];
  const targets = sessions.filter((session) => session.type !== "MEETING");
  const details = [];
  const queue = targets.slice();
  const concurrency = 12;
  let done = 0;

  async function worker() {
    while (queue.length) {
      const session = queue.shift();
      const detail = await getJson(`/api/sessions/${encodeURIComponent(session.id)}`);
      details.push(detail);
      done += 1;
      if (done % 100 === 0 || done === targets.length) {
        console.log(`details ${done}/${targets.length}`);
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker));
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify({
    generatedAt: new Date().toISOString(),
    event,
    lookups,
    sessions,
    details,
  }));
  console.log(`Wrote ${OUT_FILE}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
