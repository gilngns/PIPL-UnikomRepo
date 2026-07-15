import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import cors from "cors";

import {
  identify,
  listSets,
  getRecord,
  listRecordsPage,
  harvestAll,
  extractFileUrls,
  fetchFileStream,
  searchNative,
  getItemFiles,
  harvestByType,
  harvestLatest,
} from "./services/eprintsService.js";
import { clusterTitles, clusterByKeyword, evaluateIdea } from "./services/aiService.js";
import authRoutes from "./routes/authRoutes.js";
import { authenticateToken } from "./middlewares/authMiddleware.js";
import db from "./config/db.js";

const app = express();
app.use(cors());
app.use(express.json());
app.use("/api/auth", authRoutes);

app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return res.status(400).json({ error: "Format JSON pada request body tidak valid" });
  }
  next();
});

const PORT = process.env.PORT || 3000;

let ALL_TITLES = [];
let isSyncing = false;
let syncProgress = 0;

async function syncLocalData() {
  const DATA_DIR = path.join(process.cwd(), "data");
  const TITLES_FILE = path.join(DATA_DIR, "all_titles.json");
  
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR);
  
  if (fs.existsSync(TITLES_FILE)) {
    try {
      ALL_TITLES = JSON.parse(fs.readFileSync(TITLES_FILE, "utf-8"));
      return;
    } catch (e) {
      console.error(e.message);
    }
  }

  isSyncing = true;
  const temp = [];
  
  try {
    const fiveYearsAgo = new Date();
    fiveYearsAgo.setFullYear(fiveYearsAgo.getFullYear() - 5);
    const fromDate = fiveYearsAgo.toISOString().split("T")[0];

    await harvestAll({
      from: fromDate,
      delayMs: 300,
      onPage: (records) => {
        for (const r of records) {
          if (r.title) {
            temp.push({ 
              eprintid: r.eprintid, 
              title: r.title, 
              year: r.year, 
              abstract: r.abstract 
            });
          }
        }
        syncProgress = temp.length;
        if (temp.length >= 20000) return false; 
      }
    });
    ALL_TITLES = temp;
    fs.writeFileSync(TITLES_FILE, JSON.stringify(ALL_TITLES));
  } catch (e) {
    console.error(e.message);
  } finally {
    isSyncing = false;
  }
}

syncLocalData();

function searchRelevantTitles(query, topK = 100) {
  if (!query || ALL_TITLES.length === 0) return ALL_TITLES.slice(0, topK);
  
  const tokens = query.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).filter(t => t.length > 2);
  if (tokens.length === 0) return ALL_TITLES.slice(0, topK);
  
  const scored = ALL_TITLES.map(t => {
    let score = 0;
    const hay = (t.title + " " + (t.abstract || "")).toLowerCase();
    for (const tok of tokens) {
      if (hay.includes(tok)) score += 1;
      if (t.title.toLowerCase().includes(tok)) score += 2;
    }
    return { ...t, score };
  });
  
  return scored
    .filter(t => t.score > 0)
    .sort((a, b) => b.score - a.score || parseInt(b.year || 0) - parseInt(a.year || 0))
    .slice(0, topK);
}

const cache = new Map();
const TTL_MS = 60 * 1000;

function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL_MS) return Promise.resolve(hit.v);
  return fn().then((v) => {
    cache.set(key, { t: Date.now(), v });
    return v;
  });
}

const wrap = (fn) => (req, res) =>
  fn(req, res).catch((e) => {
    console.error(e);
    res.status(502).json({ error: "Gagal ambil data", detail: String(e.message || e) });
  });

app.get("/api/identify", wrap(async (req, res) => {
  const data = await cached("identify", identify);
  res.json(data);
}));

app.get("/api/sets", wrap(async (req, res) => {
  const data = await cached("sets", listSets);
  res.json(data);
}));

app.get("/api/record/:id", wrap(async (req, res) => {
  let id = req.params.id;
  if (/^\d+$/.test(id)) id = `oai:repository.unikom.ac.id:${id}`;
  const rec = await cached(`rec:${id}`, () => getRecord(id));
  if (!rec) return res.status(404).json({ error: "Record tidak ditemukan" });
  res.json(rec);
}));

app.get("/api/debug/:id", wrap(async (req, res) => {
  const num = String(req.params.id).match(/(\d+)/)?.[1];
  const out = await getItemFiles(num, { debug: true });
  res.json(out);
}));

app.get("/api/record/:id/files", wrap(async (req, res) => {
  const num = String(req.params.id).match(/(\d+)/)?.[1];
  if (!num) return res.status(400).json({ error: "ID tidak valid" });
  const { files, pages } = await cached(`files:${num}`, () => getItemFiles(num));
  res.json({ eprintid: num, files, pages });
}));

async function streamPdf(url, res) {
  if (!/^https?:\/\/repository\.unikom\.ac\.id\//i.test(url)) {
    res.status(400).json({ error: "URL harus dari repository.unikom.ac.id" });
    return;
  }
  const upstream = await fetchFileStream(url);
  if (!upstream.ok) {
    res.status(upstream.status).json({
      error: "Tidak bisa mengambil file",
      status: upstream.status,
    });
    return;
  }
  const ct = upstream.headers.get("content-type") || "application/pdf";
  res.setHeader("Content-Type", ct);
  const len = upstream.headers.get("content-length");
  if (len) res.setHeader("Content-Length", len);
  res.setHeader("Content-Disposition", "inline");
  upstream.body.pipe(res);
}

app.get("/api/pdf", wrap(async (req, res) => {
  const url = String(req.query.url || "");
  if (!url) return res.status(400).json({ error: "Parameter url wajib diisi" });
  await streamPdf(url, res);
}));

app.get("/api/record/:id/pdf", wrap(async (req, res) => {
  const num = String(req.params.id).match(/(\d+)/)?.[1];
  if (!num) return res.status(400).json({ error: "ID tidak valid" });
  const { files } = await cached(`files:${num}`, () => getItemFiles(num));
  const pdf = files.find((u) => /\.pdf(\?|$)/i.test(u)) || files[0];
  if (!pdf)
    return res.status(404).json({ error: "Item ini tidak punya file publik yang bisa dibuka" });
  await streamPdf(pdf, res);
}));

app.get("/api/debug-harvest", wrap(async (req, res) => {
  const out = {};
  for (const type of ["thesis", "monograph", "article", "teaching_resource", null]) {
    try {
      const batch = await harvestByType(type, { max: 5 });
      out[type || "(semua)"] = {
        count: batch.length,
        sample: batch.slice(0, 3).map((b) => ({ id: b.eprintid, title: b.title, type: b.type })),
      };
    } catch (e) {
      out[type || "(semua)"] = { error: e.message };
    }
  }
  res.json(out);
}));

let trendsCache = null;
app.get("/api/trends", wrap(async (req, res) => {
  if (isSyncing && ALL_TITLES.length === 0) {
    return res.status(503).json({ error: "Sistem sedang sinkronisasi awal" });
  }

  const refresh = req.query.refresh === "1";
  if (trendsCache && !refresh && Date.now() - trendsCache.t < 60 * 60 * 1000) {
    return res.json({ ...trendsCache.v, cached: true });
  }

  const result = clusterByKeyword(ALL_TITLES);
  
  trendsCache = { t: Date.now(), v: result };
  res.json({ ...result, cached: false });
}));

app.post("/api/check-idea", authenticateToken, wrap(async (req, res) => {
  if (isSyncing && ALL_TITLES.length === 0) {
    return res.status(503).json({ error: "Sistem sedang sinkronisasi awal" });
  }

  const idea = String(req.body.idea || "").trim();
  if (!idea) return res.status(400).json({ error: "Parameter 'idea' wajib diisi" });

  let topRelevant = searchRelevantTitles(idea, 100);
  
  if (topRelevant.length === 0) topRelevant = ALL_TITLES.slice(0, 100);

  const result = await evaluateIdea(idea, topRelevant);
  
  try {
    const stmt = db.prepare(`INSERT INTO history (user_id, idea, similarity_score, verdict, similar_titles_json) VALUES (?, ?, ?, ?, ?)`);
    stmt.run(req.user.id, idea, result.similarity_score, result.verdict, JSON.stringify(result.similar_titles || []));
  } catch (err) {
    console.error(err);
  }

  res.json(result);
}));

app.get("/api/history", authenticateToken, (req, res) => {
  try {
    const history = db.prepare(`SELECT * FROM history WHERE user_id = ? ORDER BY created_at DESC`).all(req.user.id);
    const parsedHistory = history.map(h => {
      const { similar_titles_json, ...rest } = h;
      return {
        ...rest,
        similar_titles: similar_titles_json ? JSON.parse(similar_titles_json) : []
      };
    });
    res.json(parsedHistory);
  } catch (err) {
    res.status(500).json({ error: "Gagal mengambil histori", detail: err.message });
  }
});

app.get("/api/records", wrap(async (req, res) => {
  const { set, from, until, token } = req.query;
  const key = `page:${token || `${set}|${from}|${until}`}`;
  const page = await cached(key, () => listRecordsPage({ set, from, until, token }));
  res.json({
    count: page.records.length,
    total: page.total,
    cursor: page.cursor,
    nextToken: page.resumptionToken,
    records: page.records,
  });
}));

app.get("/api/harvest", wrap(async (req, res) => {
  const { set, from, until } = req.query;
  const format = String(req.query.format || "json");
  const limit = req.query.limit ? parseInt(req.query.limit) : Infinity;

  if (format === "ndjson") {
    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    let n = 0;
    await harvestAll({
      set, from, until,
      onPage: (records) => {
        for (const r of records) {
          if (n >= limit) return false;
          res.write(JSON.stringify(r) + "\n");
          n++;
        }
        if (n >= limit) return false;
      },
    });
    return res.end();
  }

  const all = [];
  await harvestAll({
    set, from, until,
    onPage: (records) => {
      for (const r of records) {
        if (all.length >= limit) return false;
        all.push(r);
      }
      if (all.length >= limit) return false;
    },
  });
  res.json({ count: all.length, records: all });
}));

app.get("/api/search", wrap(async (req, res) => {
  const q = String(req.query.q || "").trim();
  const limit = Math.min(parseInt(req.query.limit) || 50, 200);
  if (!q) return res.status(400).json({ error: "Parameter q wajib diisi" });

  const key = `search:${q}:${limit}`;
  try {
    const results = await cached(key, () => searchNative(q, { limit }));
    return res.json({ q, count: results.length, mode: "native", results });
  } catch (e) {
    const hits = [];
    await harvestAll({
      onPage: (records) => {
        for (const r of records) {
          if (hits.length >= limit) return false;
          const hay = [r.title, ...(r.creators || []), ...(r.subjects || []), r.description]
            .filter(Boolean).join(" ").toLowerCase();
          if (hay.includes(q.toLowerCase())) hits.push(r);
        }
        if (hits.length >= limit) return false;
      },
    });
    res.json({ q, count: hits.length, mode: "fallback", results: hits });
  }
}));

app.get("/", (req, res) => {
  res.json({
    name: "UNIKOM Repository API",
    status: "ok",
  });
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
