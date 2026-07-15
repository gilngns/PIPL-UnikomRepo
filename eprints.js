// eprints.js — client live untuk Repository UNIKOM (EPrints 3 / OAI-PMH)
// Semua fungsi fetch LANGSUNG ke server tiap dipanggil -> data selalu fresh, bukan statis.

import fetch from "node-fetch";
import { XMLParser } from "fast-xml-parser";

const BASE = "https://repository.unikom.ac.id";
const OAI = `${BASE}/cgi/oai2`;

// User-Agent jelas + sopan. Ganti email kalau perlu.
const HEADERS = {
  "User-Agent": "UNIKOM-Repo-API/1.0 (belajar; nsgilang10@gmail.com)",
};

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true, // buang prefix namespace (oai_dc:, dc:, dll)
});

// --- util: fetch + retry ringan ---
async function getXML(url, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: HEADERS, timeout: 30000 });
      if (!res.ok) throw new Error(`HTTP ${res.status} untuk ${url}`);
      const text = await res.text();
      return parser.parse(text);
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 800 * (i + 1))); // backoff
    }
  }
  throw lastErr;
}

// normalisasi: field dc bisa string tunggal atau array -> selalu jadikan array
function toArray(v) {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

// ubah 1 record OAI Dublin Core jadi objek rapi
function normalizeRecord(rec) {
  const header = rec?.header || {};
  const dc = rec?.metadata?.dc || {};
  return {
    id: header.identifier ?? null,
    datestamp: header.datestamp ?? null,
    sets: toArray(header.setSpec),
    deleted: header?.["@_status"] === "deleted",
    title: toArray(dc.title)[0] ?? null,
    creators: toArray(dc.creator),
    subjects: toArray(dc.subject),
    description: toArray(dc.description)[0] ?? null,
    publisher: toArray(dc.publisher)[0] ?? null,
    date: toArray(dc.date)[0] ?? null,
    types: toArray(dc.type),
    identifiers: toArray(dc.identifier), // biasanya berisi URL item + PDF
    relations: toArray(dc.relation),
    language: toArray(dc.language)[0] ?? null,
  };
}

// Ambil daftar URL file (PDF dll) dari sebuah record ternormalisasi.
// EPrints menaruh URL file di dc:identifier / dc:relation.
export function extractFileUrls(rec) {
  const candidates = [
    ...(rec.identifiers || []),
    ...(rec.relations || []),
  ].filter((s) => typeof s === "string");

  const files = candidates.filter((u) =>
    /^https?:\/\//i.test(u) && /\.(pdf|docx?|zip|pptx?|xlsx?)(\?|$)/i.test(u)
  );
  const pageUrls = candidates.filter(
    (u) => /^https?:\/\//i.test(u) && !files.includes(u)
  );

  return {
    files: [...new Set(files)],       // link file langsung (PDF dsb)
    pages: [...new Set(pageUrls)],    // link halaman abstrak item
  };
}

// Stream sebuah file dari repository (dipakai buat proxy PDF).
// Return objek Response node-fetch mentah supaya bisa di-pipe ke client.
export async function fetchFileStream(url) {
  const res = await fetch(url, { headers: HEADERS, redirect: "follow" });
  return res; // caller cek res.ok / res.status / res.headers
}

// Pencarian NATIVE lewat mesin EPrints.
// output=XML diabaikan UNIKOM (balik HTML). Yang jalan: EXPORT hasil search ke Atom/RSS.
// URL export: /cgi/search?q=...&_action_export=1&output=Atom
export async function searchNative(q, { limit = 50 } = {}) {
  const p = new URLSearchParams({
    q,
    _action_export: "1",
    output: "Atom",
    n: String(limit),
  });
  const url = `${BASE}/cgi/search?${p.toString()}`;

  const res = await fetch(url, { headers: HEADERS, redirect: "follow" });
  if (!res.ok) throw new Error(`Search HTTP ${res.status}`);
  const text = await res.text();

  const looksFeed = /<feed|<rss|<entry|<item[\s>]/i.test(text);
  if (!looksFeed) {
    throw new Error("EPrints export tidak mengembalikan feed (balik HTML?)");
  }

  const doc = parser.parse(text);

  // Atom: <feed><entry>...  |  RSS: <rss><channel><item>...
  let entries =
    doc?.feed?.entry ??
    doc?.rss?.channel?.item ??
    [];
  entries = toArray(entries);

  return entries.slice(0, limit).map((e) => {
    // id item: <id>http://.../id/eprint/71041</id>  atau dari link alternate
    const idText = typeof e?.id === "object" ? e.id["#text"] : e?.id;
    let alternate = null;
    for (const l of toArray(e?.link)) {
      if (l?.["@_rel"] === "alternate") alternate = l["@_href"];
    }
    const src = String(idText || alternate || "");
    const m = src.match(/\/eprint\/(\d+)/) || src.match(/\/(\d+)\/?$/);
    const eprintid = m ? m[1] : null;

    const title =
      typeof e?.title === "object" ? e.title["#text"] : e?.title;
    const summary =
      typeof e?.summary === "object" ? e.summary["#text"] : e?.summary;

    // penulis: <author><name>...  (bisa 1 atau banyak)
    const creators = toArray(e?.author)
      .map((a) => (typeof a?.name === "object" ? a.name["#text"] : a?.name))
      .filter(Boolean);

    // tipe dokumen dari <category term=... scheme=.../eprint/type>
    let type = null;
    for (const c of toArray(e?.category)) {
      if (String(c?.["@_scheme"] || "").includes("/eprint/type")) {
        type = c["@_label"] || c["@_term"] || null;
      }
    }

    return {
      id: eprintid ? `oai:repository.unikom.ac.id:${eprintid}` : src,
      eprintid,
      title: title ?? null,
      creators,
      date: e?.published || e?.updated || null,
      type,
      abstract: summary ?? null,
      documents: [], // diambil saat item dibuka via /api/record/:id/files
      uri: alternate || (eprintid ? `${BASE}/id/eprint/${eprintid}` : null),
    };
  });
}

// Ambil daftar file (PDF dll) satu item.
// Baca halaman HTML item, tangkap link file dokumen (mis. /70923/1/B.A.10.pdf).
export async function getItemFiles(eprintid, { debug = false } = {}) {
  const pageUrls = [
    `${BASE}/${eprintid}/`,
    `${BASE}/id/eprint/${eprintid}`,
  ];

  let html = "";
  let usedUrl = null;
  let status = null;
  for (const u of pageUrls) {
    try {
      const res = await fetch(u, { headers: HEADERS, redirect: "follow" });
      status = res.status;
      if (res.ok) {
        html = await res.text();
        usedUrl = u;
        if (html) break;
      }
    } catch (e) {
      status = "ERR:" + e.message;
    }
  }

  // Tangkap URL file dokumen dengan berbagai pola:
  //  - absolut: https://repository.unikom.ac.id/70923/1/B.A.10.pdf
  //  - relatif href/src: /70923/1/B.A.10.pdf
  const abs = [...html.matchAll(/https?:\/\/repository\.unikom\.ac\.id\/\d+\/\d+\/[^\s"'<>]+/gi)].map((m) => m[0]);
  const rel = [...html.matchAll(/["'](\/\d+\/\d+\/[^"']+?\.(?:pdf|docx?|pptx?|xlsx?|zip))["']/gi)].map((m) => `${BASE}${m[1]}`);

  const files = [
    ...new Set([...abs, ...rel].filter((u) => /\.(pdf|docx?|pptx?|xlsx?|zip)(\?|$)/i.test(u))),
  ];

  const result = { files, pages: [`${BASE}/${eprintid}/`] };
  if (debug) {
    result._debug = {
      usedUrl,
      status,
      htmlLength: html.length,
      // cuplikan yang mengandung ".pdf" biar keliatan pola aslinya
      pdfSnippets: [...html.matchAll(/.{40}\.pdf.{10}/gi)].slice(0, 5).map((m) => m[0]),
    };
  }
  return result;
}

// Harvest banyak item by TIPE dokumen (thesis, dll) via export Atom hasil search.
// EPrints search bisa difilter: /cgi/search?type=thesis&_action_export=1&output=Atom
// Kita paginasi pakai search_offset sampai target tercapai.
export async function harvestByType(type, { max = 300, pageSize = 100, onBatch, q = "a" } = {}) {
  const out = [];
  let offset = 0;
  while (out.length < max) {
    const p = new URLSearchParams({
      q, // EPrints /cgi/search butuh query; "a" cocok ke hampir semua judul Indonesia
      _action_export: "1",
      output: "Atom",
      n: String(pageSize),
      search_offset: String(offset),
    });
    if (type) p.set("type", type);
    // pakai path /simple yang sudah terbukti jalan
    const url = `${BASE}/cgi/search/simple?${p.toString()}`;

    let text = "";
    try {
      const res = await fetch(url, { headers: HEADERS, redirect: "follow" });
      if (!res.ok) break;
      text = await res.text();
    } catch {
      break;
    }
    if (!/<entry/i.test(text)) break;

    const doc = parser.parse(text);
    let entries = toArray(doc?.feed?.entry ?? []);
    if (!entries.length) break;

    let batch = entries.map(parseAtomEntry);
    // Kalau minta type tertentu, saring hasil sesuai type (karena /simple tak selalu filter server-side)
    if (type) {
      const want = type.toLowerCase();
      batch = batch.filter(
        (b) => (b.type || "").toLowerCase().replace(/\s+/g, "_").includes(want)
      );
    }
    out.push(...batch);
    if (onBatch) onBatch(batch);

    if (entries.length < pageSize) break; // habis
    offset += pageSize;
    await new Promise((r) => setTimeout(r, 600)); // sopan
  }
  return out.slice(0, max);
}

// Harvest judul umum (tanpa filter type) — paling andal untuk dashboard.
export async function harvestLatest({ max = 150, pageSize = 100, q = "a" } = {}) {
  return harvestByType(null, { max, pageSize, q });
}

// Helper: parse satu <entry> Atom -> objek ringkas (dipakai search & harvest).
function parseAtomEntry(e) {
  const idText = typeof e?.id === "object" ? e.id["#text"] : e?.id;
  let alternate = null;
  for (const l of toArray(e?.link)) {
    if (l?.["@_rel"] === "alternate") alternate = l["@_href"];
  }
  const src = String(idText || alternate || "");
  const m = src.match(/\/eprint\/(\d+)/) || src.match(/\/(\d+)\/?$/);
  const eprintid = m ? m[1] : null;
  const title = typeof e?.title === "object" ? e.title["#text"] : e?.title;
  const summary = typeof e?.summary === "object" ? e.summary["#text"] : e?.summary;
  const creators = toArray(e?.author)
    .map((a) => (typeof a?.name === "object" ? a.name["#text"] : a?.name))
    .filter(Boolean);
  let type = null;
  for (const c of toArray(e?.category)) {
    if (String(c?.["@_scheme"] || "").includes("/eprint/type")) {
      type = c["@_label"] || c["@_term"] || null;
    }
  }
  return {
    eprintid,
    title: title ?? null,
    creators,
    date: e?.published || e?.updated || null,
    year: (String(e?.published || e?.updated || "").match(/\d{4}/) || [])[0] || null,
    type,
    abstract: summary ?? null,
    uri: alternate || (eprintid ? `${BASE}/${eprintid}/` : null),
  };
}

// --- API publik modul ---

// Info repository
export async function identify() {
  const data = await getXML(`${OAI}?verb=Identify`);
  return data?.["OAI-PMH"]?.Identify ?? {};
}

// Daftar set/koleksi
export async function listSets() {
  const data = await getXML(`${OAI}?verb=ListSets`);
  const sets = toArray(data?.["OAI-PMH"]?.ListSets?.set);
  return sets.map((s) => ({ spec: s.setSpec, name: s.setName }));
}

// Ambil 1 record by identifier (mis. oai:repository.unikom.ac.id:70962)
export async function getRecord(identifier) {
  const url = `${OAI}?verb=GetRecord&metadataPrefix=oai_dc&identifier=${encodeURIComponent(
    identifier
  )}`;
  const data = await getXML(url);
  const rec = data?.["OAI-PMH"]?.GetRecord?.record;
  if (!rec) return null;
  return normalizeRecord(rec);
}

// Ambil SATU halaman records. Return { records, resumptionToken }
// Panggilan pertama: kirim opsi { set, from, until }. Lanjutan: kirim { token }.
export async function listRecordsPage({ set, from, until, token } = {}) {
  let url;
  if (token) {
    // resumptionToken bersifat eksklusif — verb tetap ListRecords, tanpa param lain
    url = `${OAI}?verb=ListRecords&resumptionToken=${encodeURIComponent(token)}`;
  } else {
    const p = new URLSearchParams({ verb: "ListRecords", metadataPrefix: "oai_dc" });
    if (set) p.set("set", set);
    if (from) p.set("from", from); // format YYYY-MM-DD
    if (until) p.set("until", until);
    url = `${OAI}?${p.toString()}`;
  }

  const data = await getXML(url);
  const lr = data?.["OAI-PMH"]?.ListRecords;
  if (!lr) return { records: [], resumptionToken: null };

  const records = toArray(lr.record).map(normalizeRecord);

  // resumptionToken bisa string, atau objek {#text, @_cursor, @_completeListSize}
  let rt = lr.resumptionToken ?? null;
  let nextToken = null,
    cursor = null,
    total = null;
  if (rt && typeof rt === "object") {
    nextToken = rt["#text"] || null;
    cursor = rt["@_cursor"] ?? null;
    total = rt["@_completeListSize"] ?? null;
  } else if (typeof rt === "string" && rt.length) {
    nextToken = rt;
  }

  return { records, resumptionToken: nextToken, cursor, total };
}

// Harvest SEMUA record (auto-follow resumptionToken sampai habis).
// onPage(records, meta) dipanggil tiap halaman kalau mau streaming.
export async function harvestAll({ set, from, until, onPage, delayMs = 700 } = {}) {
  const all = [];
  let token = null;
  let first = true;
  do {
    const page = first
      ? await listRecordsPage({ set, from, until })
      : await listRecordsPage({ token });
    first = false;
    all.push(...page.records);
    // Kalau onPage return false -> berhenti (jangan ambil halaman berikutnya).
    if (onPage) {
      const cont = onPage(page.records, { cursor: page.cursor, total: page.total });
      if (cont === false) break;
    }
    token = page.resumptionToken;
    if (token) await new Promise((r) => setTimeout(r, delayMs)); // sopan ke server
  } while (token);
  return all;
}