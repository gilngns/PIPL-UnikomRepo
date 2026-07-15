import fetch from "node-fetch";
import { XMLParser } from "fast-xml-parser";

const BASE = "https://repository.unikom.ac.id";
const OAI = `${BASE}/cgi/oai2`;

const HEADERS = {
  "User-Agent": "UNIKOM-Repo-API/1.0 (belajar; nsgilang10@gmail.com)",
};

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
});

async function getXML(url, retries = 3) {
  for (let i = 0; i < retries; i++) {
    try {
      const controller = new AbortController();
      const id = setTimeout(() => controller.abort(), 15000);

      const res = await fetch(url, { headers: HEADERS, signal: controller.signal });
      clearTimeout(id);
      
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      return parser.parse(text);
    } catch (e) {
      if (i === retries - 1) throw new Error(`Gagal fetch OAI (${url}): ${e.message}`);
      await new Promise(r => setTimeout(r, 2000));
    }
  }
}

function toArray(v) {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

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
    identifiers: toArray(dc.identifier),
    relations: toArray(dc.relation),
    language: toArray(dc.language)[0] ?? null,
  };
}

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
    files: [...new Set(files)],
    pages: [...new Set(pageUrls)],
  };
}

export async function fetchFileStream(url) {
  const res = await fetch(url, { headers: HEADERS, redirect: "follow" });
  return res;
}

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

  let entries =
    doc?.feed?.entry ??
    doc?.rss?.channel?.item ??
    [];
  entries = toArray(entries);

  return entries.slice(0, limit).map((e) => {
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
      id: eprintid ? `oai:repository.unikom.ac.id:${eprintid}` : src,
      eprintid,
      title: title ?? null,
      creators,
      date: e?.published || e?.updated || null,
      type,
      abstract: summary ?? null,
      documents: [],
      uri: alternate || (eprintid ? `${BASE}/id/eprint/${eprintid}` : null),
    };
  });
}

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
      pdfSnippets: [...html.matchAll(/.{40}\.pdf.{10}/gi)].slice(0, 5).map((m) => m[0]),
    };
  }
  return result;
}

export async function harvestByType(type, { max = 300, pageSize = 100, onBatch, q = "a" } = {}) {
  const out = [];
  let offset = 0;
  while (out.length < max) {
    const p = new URLSearchParams({
      q,
      _action_export: "1",
      output: "Atom",
      n: String(pageSize),
      search_offset: String(offset),
    });
    if (type) p.set("type", type);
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
    if (type) {
      const want = type.toLowerCase();
      batch = batch.filter(
        (b) => (b.type || "").toLowerCase().replace(/\s+/g, "_").includes(want)
      );
    }
    out.push(...batch);
    if (onBatch) onBatch(batch);

    if (entries.length < pageSize) break;
    offset += pageSize;
    await new Promise((r) => setTimeout(r, 600));
  }
  return out.slice(0, max);
}

export async function harvestLatest({ max = 150, pageSize = 100, q = "a" } = {}) {
  return harvestByType(null, { max, pageSize, q });
}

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

export async function identify() {
  const data = await getXML(`${OAI}?verb=Identify`);
  return data?.["OAI-PMH"]?.Identify ?? {};
}

export async function listSets() {
  const data = await getXML(`${OAI}?verb=ListSets`);
  const sets = toArray(data?.["OAI-PMH"]?.ListSets?.set);
  return sets.map((s) => ({ spec: s.setSpec, name: s.setName }));
}

export async function getRecord(identifier) {
  const url = `${OAI}?verb=GetRecord&metadataPrefix=oai_dc&identifier=${encodeURIComponent(
    identifier
  )}`;
  const data = await getXML(url);
  const rec = data?.["OAI-PMH"]?.GetRecord?.record;
  if (!rec) return null;
  return normalizeRecord(rec);
}

export async function listRecordsPage({ set, from, until, token } = {}) {
  let url;
  if (token) {
    url = `${OAI}?verb=ListRecords&resumptionToken=${encodeURIComponent(token)}`;
  } else {
    const p = new URLSearchParams({ verb: "ListRecords", metadataPrefix: "oai_dc" });
    if (set) p.set("set", set);
    if (from) p.set("from", from);
    if (until) p.set("until", until);
    url = `${OAI}?${p.toString()}`;
  }

  const data = await getXML(url);
  const lr = data?.["OAI-PMH"]?.ListRecords;
  if (!lr) return { records: [], resumptionToken: null };

  const records = toArray(lr.record).map(normalizeRecord);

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
    if (onPage) {
      const cont = onPage(page.records, { cursor: page.cursor, total: page.total });
      if (cont === false) break;
    }
    token = page.resumptionToken;
    if (token) await new Promise((r) => setTimeout(r, delayMs));
  } while (token);
  return all;
}
