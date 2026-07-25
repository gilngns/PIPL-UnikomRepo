import fs from "fs";
import path from "path";
import db from "../config/db.js";
import { harvestAll, searchNative } from "./eprintsService.js";
import { clusterByKeyword, evaluateIdea } from "./aiService.js";

export let ALL_TITLES = [];
export let isSyncing = false;
export let syncProgress = 0;

const cache = new Map();
const TTL_MS = 60 * 1000;

export const cached = async (key, fn) => {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL_MS) return hit.v;
  const result = await fn();
  cache.set(key, { t: Date.now(), v: result });
  return result;
};

export const getManualTheses = () => {
  try {
    const rows = db.prepare(`SELECT * FROM theses ORDER BY created_at DESC`).all();
    return rows.map(r => ({
      id: `manual-${r.id}`, eprintid: `manual-${r.id}`, title: r.title, year: r.year ? String(r.year) : null,
      creators: r.author ? [r.author] : [], abstract: r.abstract, author: r.author, source: "manual", uri: r.file_url,
    }));
  } catch { return []; }
};

export const getMergedTitles = () => {
  const eprints = ALL_TITLES.map(t => ({ ...t, source: t.source || "eprints" }));
  return [...eprints, ...getManualTheses()];
};

export const syncLocalData = async () => {
  const DATA_DIR = path.join(process.cwd(), "data");
  const TITLES_FILE = path.join(DATA_DIR, "all_titles.json");
  
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR);
  if (fs.existsSync(TITLES_FILE)) {
    try { return ALL_TITLES = JSON.parse(fs.readFileSync(TITLES_FILE, "utf-8")); } catch (e) {}
  }

  isSyncing = true;
  const temp = [];
  try {
    const fromDate = new Date();
    fromDate.setFullYear(fromDate.getFullYear() - 5);
    await harvestAll({
      from: fromDate.toISOString().split("T")[0], delayMs: 300,
      onPage: (records) => {
        records.forEach(r => r.title && temp.push({ eprintid: r.eprintid, title: r.title, year: r.year, abstract: r.abstract }));
        syncProgress = temp.length;
        if (temp.length >= 20000) return false; 
      }
    });
    ALL_TITLES = temp;
    fs.writeFileSync(TITLES_FILE, JSON.stringify(ALL_TITLES));
  } finally {
    isSyncing = false;
  }
};

export const searchRelevantTitles = (query, topK = 100) => {
  if (!query || ALL_TITLES.length === 0) return ALL_TITLES.slice(0, topK);
  
  const tokens = query.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).filter(t => t.length > 2);
  if (tokens.length === 0) return ALL_TITLES.slice(0, topK);
  
  return ALL_TITLES.map(t => {
    let score = 0;
    const hay = (t.title + " " + (t.abstract || "")).toLowerCase();
    for (const tok of tokens) {
      if (hay.includes(tok)) score += 1;
      if (t.title.toLowerCase().includes(tok)) score += 2;
    }
    return { ...t, score };
  }).filter(t => t.score > 0).sort((a, b) => b.score - a.score || (b.year || 0) - (a.year || 0)).slice(0, topK);
};

export const getTrends = () => {
  if (isSyncing && ALL_TITLES.length === 0) throw new Error("SYNCING");
  return clusterByKeyword(getMergedTitles());
};

export const checkIdea = async (idea, userId) => {
  if (isSyncing && ALL_TITLES.length === 0) throw new Error("SYNCING");
  if (!idea) throw new Error("EMPTY_IDEA");

  let topRelevant = searchRelevantTitles(idea, 100);
  if (topRelevant.length === 0) topRelevant = ALL_TITLES.slice(0, 100);

  const result = await evaluateIdea(idea, topRelevant);
  try {
    db.prepare(`INSERT INTO history (user_id, idea, similarity_score, verdict, similar_titles_json) VALUES (?, ?, ?, ?, ?)`)
      .run(userId, idea, result.similarity_score, result.verdict, JSON.stringify(result.similar_titles || []));
  } catch (e) {}

  return result;
};

export const getHistory = (userId) => {
  return db.prepare(`SELECT * FROM history WHERE user_id = ? ORDER BY created_at DESC`).all(userId).map(h => {
    h.similar_titles = h.similar_titles_json ? JSON.parse(h.similar_titles_json) : [];
    delete h.similar_titles_json;
    return h;
  });
};

export const searchTitles = async (q, limit) => {
  if (!q) throw new Error("EMPTY_QUERY");
  
  const manualResults = getManualTheses().filter(r => 
    [r.title, ...(r.creators || []), r.abstract].filter(Boolean).join(" ").toLowerCase().includes(q.toLowerCase())
  ).slice(0, limit);

  try {
    const results = await cached(`search:${q}:${limit}`, () => searchNative(q, { limit }));
    return { q, count: results.length + manualResults.length, mode: "native", results: [...results.map(r => ({ ...r, source: "eprints" })), ...manualResults].slice(0, limit) };
  } catch (e) {
    const hits = [];
    await harvestAll({
      onPage: (records) => {
        records.forEach(r => {
          if (hits.length >= limit) return false;
          const hay = [r.title, ...(r.creators || []), ...(r.subjects || []), r.description].filter(Boolean).join(" ").toLowerCase();
          if (hay.includes(q.toLowerCase())) hits.push({ ...r, source: "eprints" });
        });
        if (hits.length >= limit) return false;
      },
    });
    return { q, count: hits.length + manualResults.length, mode: "fallback", results: [...hits, ...manualResults].slice(0, limit) };
  }
};
