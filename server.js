const express = require("express");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

// Use a mounted Railway Volume path if configured (e.g., DATA_DIR=/data), otherwise local ./data folder
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "runners.json");
const ADMIN_SECRET = process.env.ADMIN_SECRET || "";

const VALID_DUNGEON_IDS = new Set([34, 543, 632, 657, 994, 1176, 1492, 1841, 2285, 2521, 2648]);

// Ensure persistent data directory and JSON store exist
function ensureDataStore() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(DATA_FILE)) {
      fs.writeFileSync(DATA_FILE, JSON.stringify([], null, 2), "utf8");
    }
  } catch (err) {
    console.error("Error initializing data store:", err);
  }
}

function readRunners() {
  ensureDataStore();
  try {
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error("Error reading runners.json:", err);
    return [];
  }
}

function writeRunners(runners) {
  ensureDataStore();
  try {
    const tmpFile = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(runners, null, 2), "utf8");
    fs.renameSync(tmpFile, DATA_FILE);
  } catch (err) {
    console.error("Error writing runners.json:", err);
    // Fallback direct write if atomic rename fails across mount boundaries
    fs.writeFileSync(DATA_FILE, JSON.stringify(runners, null, 2), "utf8");
  }
}

function sanitizeTimes(rawTimes) {
  const clean = {};
  if (!rawTimes || typeof rawTimes !== "object") return clean;
  for (const [key, val] of Object.entries(rawTimes)) {
    const id = Number(key);
    const sec = Number(val);
    if (VALID_DUNGEON_IDS.has(id) && !isNaN(sec) && sec > 0) {
      clean[id] = Number(sec.toFixed(2));
    }
  }
  return clean;
}

app.use(express.json({ limit: "256kb" }));

// Serve index.html, 2cw.png, and static assets from root
app.use(express.static(__dirname));

// Health check endpoint for Railway
app.get("/health", (req, res) => {
  res.status(200).json({ status: "ok" });
});

// GET all shared guild runners
app.get("/api/runners", (req, res) => {
  const runners = readRunners();
  res.json({ runners });
});

// POST submit or merge a runner's PBs
app.post("/api/runners", (req, res) => {
  const { name, wowClass, times } = req.body || {};
  const cleanName = typeof name === "string" ? name.trim().slice(0, 48) : "";

  if (!cleanName) {
    return res.status(400).json({ error: "Character name is required." });
  }

  const cleanTimes = sanitizeTimes(times);
  if (Object.keys(cleanTimes).length === 0) {
    return res.status(400).json({ error: "At least one valid dungeon time is required." });
  }

  const cleanClass = typeof wowClass === "string" && wowClass.trim() ? wowClass.trim() : "Unknown";
  const runners = readRunners();
  const existingIndex = runners.findIndex(
    (r) => r.name.toLowerCase() === cleanName.toLowerCase()
  );

  let targetRunner;
  let improvedCount = 0;
  let isNew = false;

  if (existingIndex !== -1) {
    const existing = runners[existingIndex];
    const mergedTimes = { ...(existing.times || {}) };

    for (const [idStr, sec] of Object.entries(cleanTimes)) {
      const id = Number(idStr);
      if (!mergedTimes[id] || sec < mergedTimes[id]) {
        mergedTimes[id] = sec;
        improvedCount++;
      }
    }

    targetRunner = {
      ...existing,
      name: cleanName,
      wowClass: cleanClass !== "Unknown" ? cleanClass : existing.wowClass,
      times: mergedTimes,
      updatedAt: new Date().toISOString()
    };
    runners[existingIndex] = targetRunner;
  } else {
    isNew = true;
    improvedCount = Object.keys(cleanTimes).length;
    targetRunner = {
      id: "runner-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      name: cleanName,
      wowClass: cleanClass,
      times: cleanTimes,
      updatedAt: new Date().toISOString()
    };
    runners.push(targetRunner);
  }

  writeRunners(runners);
  res.json({
    runners,
    runnerId: targetRunner.id,
    isNew,
    improvedCount
  });
});

// DELETE a single runner entry
app.delete("/api/runners/:id", (req, res) => {
  const { id } = req.params;
  const runners = readRunners();
  const filtered = runners.filter((r) => r.id !== id);
  writeRunners(filtered);
  res.json({ runners: filtered });
});

// POST admin-only full wipe (?admin=clear or hthnClearAll('secret'))
app.post("/api/admin/clear", (req, res) => {
  const providedSecret = req.headers["x-admin-secret"] || (req.body && req.body.secret) || "";
  if (ADMIN_SECRET && providedSecret !== ADMIN_SECRET) {
    return res.status(403).json({ error: "Invalid admin secret." });
  }
  writeRunners([]);
  res.json({ runners: [] });
});

// Explicit fallback to index.html for root
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  ensureDataStore();
  console.log(`HTHN Speedrun Leaderboard running on port ${PORT} (data: ${DATA_FILE})`);
});
