// server.js — REST API wrapper untuk Repository UNIKOM
// Semua endpoint LIVE: narik langsung dari repository tiap request (bukan data statis).
// Ada cache TTL pendek biar server kampus nggak kebanjiran request identik.

import "dotenv/config";
import express from "express";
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
} from "./eprints.js";
import { clusterTitles, clusterByKeyword, evaluateIdea } from "./ai.js";

const app = express();
app.use(express.json()); // untuk parsing body JSON POST request

// Tangkap error jika input JSON yang dikirimkan tidak valid (malformed)
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return res.status(400).json({ error: "Format JSON pada request body tidak valid (SyntaxError)" });
  }
  next();
});

const PORT = process.env.PORT || 3000;

// viewer HTML di /viewer
app.use("/viewer", express.static("public"));
// dashboard tren topik
app.get("/dashboard", (req, res) => res.sendFile(process.cwd() + "/public/dashboard.html"));

// izinkan viewer dibuka dari origin lain (mis. Live Server :5500)
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

// --- cache TTL sederhana (in-memory) ---
// Live tapi sopan: hasil identik dalam window kecil dilayani dari cache.
const cache = new Map();
const TTL_MS = 60 * 1000; // 60 detik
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
    res.status(502).json({ error: "Gagal ambil data dari repository", detail: String(e.message || e) });
  });

// Info repository
app.get("/api/identify", wrap(async (req, res) => {
  const data = await cached("identify", identify);
  res.json(data);
}));

// Daftar koleksi/set
app.get("/api/sets", wrap(async (req, res) => {
  const data = await cached("sets", listSets);
  res.json(data);
}));

// Ambil 1 item.  contoh: /api/record/oai:repository.unikom.ac.id:70962
// atau cukup angka: /api/record/70962
app.get("/api/record/:id", wrap(async (req, res) => {
  let id = req.params.id;
  if (/^\d+$/.test(id)) id = `oai:repository.unikom.ac.id:${id}`;
  const rec = await cached(`rec:${id}`, () => getRecord(id));
  if (!rec) return res.status(404).json({ error: "Record tidak ditemukan" });
  res.json(rec);
}));

// DEBUG: lihat apa yang server terima saat baca halaman item.
// contoh: /api/debug/70923
app.get("/api/debug/:id", wrap(async (req, res) => {
  const num = String(req.params.id).match(/(\d+)/)?.[1];
  const out = await getItemFiles(num, { debug: true });
  res.json(out);
}));

// Daftar file (PDF dll) milik sebuah item.
// contoh: /api/record/71041/files
app.get("/api/record/:id/files", wrap(async (req, res) => {
  const num = String(req.params.id).match(/(\d+)/)?.[1];
  if (!num) return res.status(400).json({ error: "ID tidak valid" });
  const { files, pages } = await cached(`files:${num}`, () => getItemFiles(num));
  res.json({ eprintid: num, files, pages });
}));

// Buka / stream PDF langsung lewat browser.
// Cara pakai:
//   /api/pdf?url=<URL_PDF_dari_endpoint_/files>
//   /api/record/70962/pdf   (otomatis ambil PDF pertama milik item)
async function streamPdf(url, res) {
  if (!/^https?:\/\/repository\.unikom\.ac\.id\//i.test(url)) {
    // batasi hanya domain repository UNIKOM (http/https) biar tidak jadi open proxy
    res.status(400).json({ error: "URL harus dari repository.unikom.ac.id" });
    return;
  }
  const upstream = await fetchFileStream(url);
  if (!upstream.ok) {
    res.status(upstream.status).json({
      error: "Tidak bisa mengambil file",
      status: upstream.status,
      hint:
        upstream.status === 401 || upstream.status === 403
          ? "File ini kemungkinan dibatasi (restricted) oleh repository — bukan publik."
          : undefined,
    });
    return;
  }
  const ct = upstream.headers.get("content-type") || "application/pdf";
  res.setHeader("Content-Type", ct);
  const len = upstream.headers.get("content-length");
  if (len) res.setHeader("Content-Length", len);
  res.setHeader("Content-Disposition", "inline"); // tampil di browser, bukan download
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
    return res.status(404).json({
      error: "Item ini tidak punya file publik yang bisa dibuka",
      hint: "Cek /api/record/:id/files — mungkin hanya abstrak yang publik.",
    });
  await streamPdf(pdf, res);
}));

// DEBUG harvest: cek berapa judul ketarik per tipe.
// contoh: /api/debug-harvest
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

// DASHBOARD DATA: harvest judul tugas akhir/thesis lalu klaster pakai AI.
// contoh: /api/trends?max=200
// Hasilnya di-cache lebih lama (analisis mahal). Pakai ?refresh=1 untuk paksa ulang.
let trendsCache = null;
app.get("/api/trends", wrap(async (req, res) => {
  const max = Math.min(parseInt(req.query.max) || 120, 300);
  const refresh = req.query.refresh === "1";
  const useAI = req.query.ai !== "0"; // ?ai=0 buat paksa keyword (tanpa AI)

  if (trendsCache && !refresh && Date.now() - trendsCache.t < 30 * 60 * 1000) {
    return res.json({ ...trendsCache.v, cached: true });
  }

  // Harvest judul tugas akhir/skripsi. Pakai harvestLatest (tanpa filter type)
  // karena paling andal dapat data. Filter type sering kosong (nama type beda).
  const capped = await harvestLatest({ max });

  let result;
  if (useAI) {
    try {
      result = await clusterTitles(capped);
      result.mode = "ai";
    } catch (e) {
      // AI limit/gagal -> jangan error total, pakai keyword clustering.
      console.warn("AI gagal, fallback keyword:", e.message);
      result = clusterByKeyword(capped);
      result.note = "AI kena limit/gagal — memakai pengelompokan kata kunci. Coba lagi nanti untuk hasil AI.";
    }
  } else {
    result = clusterByKeyword(capped);
  }

  trendsCache = { t: Date.now(), v: result };
  res.json({ ...result, cached: false });
}));

// SEMANTIC SEARCH IDE SKRIPSI
// contoh request: POST /api/check-idea { "idea": "bikin sistem penyiraman tomat otomatis" }
app.post("/api/check-idea", wrap(async (req, res) => {
  const idea = String(req.body.idea || "").trim();
  if (!idea) return res.status(400).json({ error: "Parameter 'idea' wajib diisi di body JSON" });

  // Ambil sampel data terbaru (150 judul sudah cukup merepresentasikan tren saat ini)
  const capped = await harvestLatest({ max: 150 });
  
  const result = await evaluateIdea(idea, capped);
  res.json(result);
}));

// List records PER HALAMAN (pagination via resumptionToken) — cocok buat frontend.
// Query: ?set=...&from=YYYY-MM-DD&until=YYYY-MM-DD  atau  ?token=...
app.get("/api/records", wrap(async (req, res) => {
  const { set, from, until, token } = req.query;
  const key = `page:${token || `${set}|${from}|${until}`}`;
  const page = await cached(key, () => listRecordsPage({ set, from, until, token }));
  res.json({
    count: page.records.length,
    total: page.total,
    cursor: page.cursor,
    nextToken: page.resumptionToken, // kirim balik ke /api/records?token=... buat halaman berikut
    records: page.records,
  });
}));

// Harvest SEMUA record.
// Default: JSON array biasa -> tampil langsung di browser/tab.
// ?format=ndjson -> streaming NDJSON (buat data besar / diproses baris-per-baris).
// ?limit=N -> batasi jumlah item (biar preview cepat, mis. ?limit=50).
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
          if (n >= limit) return false; // stop fetch
          res.write(JSON.stringify(r) + "\n");
          n++;
        }
        if (n >= limit) return false;
      },
    });
    return res.end();
  }

  // default JSON array
  const all = [];
  await harvestAll({
    set, from, until,
    onPage: (records) => {
      for (const r of records) {
        if (all.length >= limit) return false; // stop fetch
        all.push(r);
      }
      if (all.length >= limit) return false;
    },
  });
  res.json({ count: all.length, records: all });
}));

// Pencarian CEPAT: pakai mesin search EPrints (server kampus yang nyari).
// Fallback ke harvest+filter kalau native search tidak balikin JSON.
// contoh: /api/search?q=sistem+informasi&limit=50
app.get("/api/search", wrap(async (req, res) => {
  const q = String(req.query.q || "").trim();
  const limit = Math.min(parseInt(req.query.limit) || 50, 200);
  if (!q) return res.status(400).json({ error: "Parameter q wajib diisi" });

  const key = `search:${q}:${limit}`;
  try {
    const results = await cached(key, () => searchNative(q, { limit }));
    return res.json({ q, count: results.length, mode: "native", results });
  } catch (e) {
    // Fallback lambat (harvest lalu filter) — hanya kalau native gagal.
    console.warn("native search gagal, fallback harvest:", e.message);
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
    name: "UNIKOM Repository API (live wrapper)",
    endpoints: {
      "GET /api/identify": "info repository",
      "GET /api/sets": "daftar koleksi",
      "GET /api/record/:id": "1 item (id angka atau oai:...)",
      "GET /api/record/:id/files": "daftar file/PDF milik item",
      "GET /api/record/:id/pdf": "buka PDF item langsung di browser",
      "GET /api/pdf?url=": "proxy/stream PDF dari URL repository",
      "GET /api/records?set=&from=&until=&token=": "list per halaman (pagination)",
      "GET /api/harvest?set=&limit=&format=": "ambil semua (JSON; format=ndjson buat streaming)",
      "GET /api/search?q=&limit=&set=": "cari by judul/penulis/subjek",
    },
  });
});

app.listen(PORT, () => {
  console.log(`UNIKOM Repo API jalan di http://localhost:${PORT}`);
});