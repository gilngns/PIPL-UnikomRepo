// ai.js — ekstraksi topik & klaster judul pakai SumoPod (OpenAI-compatible).
// Set di .env:
//   AI_API_KEY=sk-xxxx
//   AI_BASE_URL=https://ai.sumopod.com/v1
//   AI_MODEL=gpt-4o-mini
import fetch from "node-fetch";

const KEY = process.env.AI_API_KEY || "";
const BASE_URL = process.env.AI_BASE_URL || "https://ai.sumopod.com/v1";
const MODEL = process.env.AI_MODEL || "gpt-4o-mini";

function requireKey() {
  if (!KEY) {
    throw new Error(
      "AI_API_KEY belum di-set. Buat file .env berisi AI_API_KEY=sk-xxxx (SumoPod)"
    );
  }
}

async function fetchWithRetry(url, opts, tries = 3) {
  for (let i = 0; i < tries; i++) {
    const res = await fetch(url, opts);
    if (res.status !== 429) return res;
    if (i === tries - 1) return res;
    await new Promise((r) => setTimeout(r, 6000 * (i + 1)));
  }
}

// Klaster kumpulan judul jadi topik penelitian.
// Return: { clusters:[{topic,field,count,titles:[{eprintid,title,year}]}], total, mode }
export async function clusterTitles(items) {
  requireKey();

  const compact = items
    .filter((it) => it.title)
    .map((it) => ({ id: it.eprintid, t: it.title, y: it.year }));

  const system =
    "Kamu analis riset akademik. Kamu mengelompokkan judul tugas akhir mahasiswa ke topik penelitian yang bermakna. Balas HANYA JSON valid, tanpa markdown.";
  const user = `Kelompokkan judul-judul berikut (bahasa Indonesia) ke dalam 8-20 TOPIK PENELITIAN yang jelas dan tidak tumpang tindih.
Setiap judul masuk ke TEPAT SATU topik. Beri tiap klaster: "topic" (nama singkat), "field" (bidang besar: "Rekayasa Perangkat Lunak","Data Science/AI","Jaringan & Keamanan","Sistem Informasi","Multimedia","Mobile","Manajemen & Bisnis","Lainnya"), dan "ids" (array id judul).

Format balasan:
{"clusters":[{"topic":"...","field":"...","ids":["123","456"]}]}

Daftar judul (JSON):
${JSON.stringify(compact)}`;

  const res = await fetchWithRetry(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${KEY}`,
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: 0.2,
      response_format: { type: "json_object" },
    }),
  });

  if (!res.ok) {
    const t = await res.text();
    throw new Error(`AI HTTP ${res.status}: ${t.slice(0, 300)}`);
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content || "";

  let parsed;
  try {
    parsed = JSON.parse(text.replace(/```json|```/g, "").trim());
  } catch {
    throw new Error("AI tidak mengembalikan JSON valid");
  }

  const byId = new Map(items.map((it) => [String(it.eprintid), it]));
  const clusters = (parsed.clusters || []).map((c) => {
    const titles = (c.ids || [])
      .map((id) => byId.get(String(id)))
      .filter(Boolean)
      .map((it) => ({ eprintid: it.eprintid, title: it.title, year: it.year }));
    return {
      topic: c.topic || "Tanpa Topik",
      field: c.field || "Lainnya",
      count: titles.length,
      titles,
    };
  });

  clusters.sort((a, b) => b.count - a.count);
  return { clusters, total: items.length, mode: "ai" };
}

// Fallback tanpa AI: klaster kasar pakai kata kunci.
export function clusterByKeyword(items) {
  const RULES = [
    ["Sistem Informasi", /sistem informasi|aplikasi|web|website|e-?commerce|penjualan|inventor|pengelolaan|monitoring/i],
    ["Data Science / AI", /machine learning|deep learning|prediksi|klasifikasi|data mining|neural|jaringan saraf|sentimen|forecast|peramalan/i],
    ["Jaringan & Keamanan", /jaringan|keamanan|kriptografi|enkripsi|network|firewall|vpn|server/i],
    ["IoT & Embedded", /iot|internet of things|arduino|mikrokontroler|esp32|sensor|embedded|otomasi/i],
    ["Multimedia & Game", /game|multimedia|augmented|virtual reality|animasi|3d|grafis/i],
    ["Mobile", /android|mobile|flutter|ios|aplikasi mobile/i],
    ["Manajemen & Bisnis", /manajemen|strategi|pemasaran|keuangan|akuntansi|bisnis|ekonomi/i],
    ["Desain & UI/UX", /desain|design|ui\/ux|antarmuka|perancangan/i],
  ];
  const buckets = new Map();
  const put = (topic, field, it) => {
    if (!buckets.has(topic)) buckets.set(topic, { topic, field, titles: [] });
    buckets.get(topic).titles.push({ eprintid: it.eprintid, title: it.title, year: it.year });
  };
  for (const it of items) {
    if (!it.title) continue;
    const hit = RULES.find(([, re]) => re.test(it.title));
    if (hit) put(hit[0], hit[0], it);
    else put("Lainnya", "Lainnya", it);
  }
  const clusters = [...buckets.values()].map((c) => ({ ...c, count: c.titles.length }));
  clusters.sort((a, b) => b.count - a.count);
  return { clusters, total: items.length, mode: "keyword" };
}

// Evaluasi ide kasar mahasiswa terhadap sekumpulan judul (semantic search).
// Return: { similarity_score, similar_titles: [{title, year, eprintid}], verdict }
export async function evaluateIdea(idea, items) {
  requireKey();

  // Ambil maksimal 100 judul untuk hemat token & hindari rate limit.
  const compact = items
    .filter((it) => it.title)
    .slice(0, 100)
    .map((it) => ({ id: it.eprintid, t: it.title, y: it.year }));

  const system =
    "Kamu asisten akademik yang asik dan gaul. Kamu bertugas membandingkan ide skripsi mahasiswa dengan judul-judul sebelumnya. Balas HANYA JSON valid, tanpa markdown.";
  
  const user = `Ini ide skripsi gue: "${idea}"

Cari kemiripannya dengan judul-judul skripsi angkatan sebelumnya di bawah ini (secara semantik/makna, bukan sekadar kata kunci persis).
Tugas lu:
1. Hitung "similarity_score" (0-100) seberapa mirip ide gue dengan judul yang ada.
2. Temukan 1-3 "similar_titles" yang paling mirip (kembalikan array of object: [{"eprintid":"...","title":"...","year":"..."}] persis sesuai id dari data input).
3. Berikan "verdict" (saran/penilaian) pakai bahasa santai kek ngobrol ama temen (contoh: "Ide lu mirip 80% ama proyek tahun lalu, tapi belum ada yang bahas dari sudut X. Lu ambil celah itu aja!"). Di verdict, tunjukin celah spesifik apa yang belum dibahas.

Format balasan:
{"similarity_score": 80, "similar_titles": [{"eprintid":"123","title":"...","year":"2023"}], "verdict": "..."}

Daftar judul (JSON):
${JSON.stringify(compact)}`;

  const res = await fetchWithRetry(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${KEY}`,
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: 0.4,
      response_format: { type: "json_object" },
    }),
  });

  if (!res.ok) {
    const t = await res.text();
    throw new Error(`AI HTTP ${res.status}: ${t.slice(0, 300)}`);
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content || "";

  try {
    return JSON.parse(text.replace(/```json|```/g, "").trim());
  } catch {
    throw new Error("AI tidak mengembalikan JSON valid");
  }
}