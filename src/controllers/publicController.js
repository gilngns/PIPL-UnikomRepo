import * as publicService from "../services/publicService.js";
import * as eprintsService from "../services/eprintsService.js";

function ambilAngkaSaja(text) {
  if (!text) return "";
  return String(text).replace(/[^0-9]/g, "");
}

export const identify = async (req, res) => {
  try {
    const data = await publicService.cached("identify", eprintsService.identify);
    res.json(data);
  } catch (e) {
    res.status(502).json({ error: "Gagal ambil data", detail: e.message });
  }
};

export const getSets = async (req, res) => {
  try {
    const data = await publicService.cached("sets", eprintsService.listSets);
    res.json(data);
  } catch (e) {
    res.status(502).json({ error: "Gagal ambil data", detail: e.message });
  }
};

export const getRecord = async (req, res) => {
  try {
    let id = req.params.id;
    
    const apakahCumaAngka = /^[0-9]+$/.test(id);
    if (apakahCumaAngka) {
      id = `oai:repository.unikom.ac.id:${id}`;
    }

    const rec = await publicService.cached(`rec:${id}`, () => eprintsService.getRecord(id));
    if (!rec) {
      return res.status(404).json({ error: "Record tidak ditemukan" });
    }
    res.json(rec);
  } catch (e) {
    res.status(502).json({ error: "Gagal ambil data", detail: e.message });
  }
};

export const getRecords = async (req, res) => {
  try {
    const { set, from, until, token } = req.query;
    const stringFilter = set + "|" + from + "|" + until;
    const key = "page:" + (token ? token : stringFilter);
    
    const page = await publicService.cached(key, () => eprintsService.listRecordsPage({ set, from, until, token }));

    const records = page.records.map((r) => {
      return {
        ...r,
        source: "eprints"
      };
    });
    
    res.json({ count: records.length, total: page.total, cursor: page.cursor, nextToken: page.resumptionToken, records });
  } catch (e) {
    res.status(502).json({ error: "Gagal ambil data", detail: e.message });
  }
};

export const harvest = async (req, res) => {
  try {
    const { set, from, until } = req.query;
    const format = String(req.query.format || "json");
    const limit = req.query.limit ? parseInt(req.query.limit) : Infinity;

    if (format === "ndjson") {
      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      let n = 0;
      await eprintsService.harvestAll({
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
    await eprintsService.harvestAll({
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
  } catch (e) {
    res.status(502).json({ error: "Gagal ambil data", detail: e.message });
  }
};

export const getRecordFiles = async (req, res) => {
  try {
    const num = ambilAngkaSaja(req.params.id);
    if (!num) {
      return res.status(400).json({ error: "ID tidak valid" });
    }
    const { files, pages } = await publicService.cached(`files:${num}`, () => eprintsService.getItemFiles(num));
    res.json({ eprintid: num, files, pages });
  } catch (e) {
    res.status(502).json({ error: "Gagal ambil data", detail: e.message });
  }
};

export const streamPdf = async (req, res) => {
  try {
    const url = String(req.query.url || "");
    if (!url) {
      return res.status(400).json({ error: "Parameter url wajib diisi" });
    }
    if (!/^https?:\/\/repository\.unikom\.ac\.id\//i.test(url)) {
      return res.status(400).json({ error: "URL harus dari repository.unikom.ac.id" });
    }
    
    const upstream = await eprintsService.fetchFileStream(url);
    if (!upstream.ok) {
      return res.status(upstream.status).json({ error: "Tidak bisa mengambil file", status: upstream.status });
    }
    
    res.setHeader("Content-Type", upstream.headers.get("content-type") || "application/pdf");
    
    const contentLength = upstream.headers.get("content-length");
    if (contentLength) {
      res.setHeader("Content-Length", contentLength);
    }
    res.setHeader("Content-Disposition", "inline");
    upstream.body.pipe(res);
  } catch (e) {
    res.status(502).json({ error: "Gagal ambil data PDF", detail: e.message });
  }
};

export const getRecordPdf = async (req, res) => {
  try {
    const num = ambilAngkaSaja(req.params.id);
    if (!num) {
      return res.status(400).json({ error: "ID tidak valid" });
    }
    const { files } = await publicService.cached(`files:${num}`, () => eprintsService.getItemFiles(num));
    
    let pdf = null;
    for (const fileUrl of files) {
      if (fileUrl.toLowerCase().includes(".pdf")) {
        pdf = fileUrl;
        break;
      }
    }
    
    if (!pdf && files.length > 0) {
      pdf = files[0];
    }

    if (!pdf) {
      return res.status(404).json({ error: "Item ini tidak punya file publik yang bisa dibuka" });
    }
    
    req.query.url = pdf;
    return exports.streamPdf(req, res);
  } catch (e) {
    res.status(502).json({ error: "Gagal ambil data", detail: e.message });
  }
};

let trendsCache = null;
export const getTrends = async (req, res) => {
  try {
    const isRefreshRequested = req.query.refresh === "1";
    
    if (trendsCache && !isRefreshRequested) {
      const umurCache = Date.now() - trendsCache.t;
      if (umurCache < 60 * 60 * 1000) {
        return res.json({ ...trendsCache.v, cached: true });
      }
    }

    const result = publicService.getTrends();
    
    trendsCache = { t: Date.now(), v: result };
    
    res.json({ ...result, cached: false });
  } catch (e) {
    if (e.message === "SYNCING") {
      return res.status(503).json({ error: "Sistem sedang sinkronisasi awal" });
    }
    throw e;
  }
};

export const checkIdea = async (req, res) => {
  try {
    const result = await publicService.checkIdea(String(req.body.idea || "").trim(), req.user.id);
    res.json(result);
  } catch (e) {
    if (e.message === "SYNCING") {
      return res.status(503).json({ error: "Sistem sedang sinkronisasi awal" });
    }
    if (e.message === "EMPTY_IDEA") {
      return res.status(400).json({ error: "Parameter 'idea' wajib diisi" });
    }
    throw e;
  }
};

export const getHistory = (req, res) => {
  try {
    const history = publicService.getHistory(req.user.id);
    res.json(history);
  } catch (err) {
    res.status(500).json({ error: "Gagal mengambil histori", detail: err.message });
  }
};

export const search = async (req, res) => {
  try {
    const q = String(req.query.q || "").trim();
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const result = await publicService.searchTitles(q, limit);
    res.json(result);
  } catch (e) {
    if (e.message === "EMPTY_QUERY") {
      return res.status(400).json({ error: "Parameter q wajib diisi" });
    }
    throw e;
  }
};

export const debugHarvest = async (req, res) => {
  const out = {};
  for (const type of ["thesis", "monograph", "article", "teaching_resource", null]) {
    try {
      const batch = await eprintsService.harvestByType(type, { max: 5 });
      out[type || "(semua)"] = { count: batch.length, sample: batch.slice(0, 3).map((b) => ({ id: b.eprintid, title: b.title, type: b.type })) };
    } catch (e) {
      out[type || "(semua)"] = { error: e.message };
    }
  }
  res.json(out);
};

export const debugRecord = async (req, res) => {
  try {
    const num = ambilAngkaSaja(req.params.id);
    const out = await eprintsService.getItemFiles(num, { debug: true });
    res.json(out);
  } catch (e) {
    res.status(502).json({ error: "Gagal ambil data", detail: e.message });
  }
};
