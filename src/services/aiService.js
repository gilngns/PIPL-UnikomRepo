import fetch from "node-fetch";

const KEY = process.env.AI_API_KEY || "";
const BASE_URL = process.env.AI_BASE_URL || "https://ai.sumopod.com/v1";
const MODEL = process.env.AI_MODEL || "gpt-4o-mini";

async function fetchAI(messages) {
  if (!KEY) throw new Error("AI_API_KEY belum di-set.");
  for (let i = 0; i < 3; i++) {
    const res = await fetch(`${BASE_URL}/chat/completions`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
      body: JSON.stringify({ model: MODEL, messages, temperature: 0.2, response_format: { type: "json_object" } }),
    });
    if (res.status !== 429 || i === 2) {
      if (!res.ok) throw new Error(`AI HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const data = await res.json();
      try { return JSON.parse(data.choices[0].message.content.replace(/```json|```/g, "").trim()); }
      catch { throw new Error("AI tidak mengembalikan JSON valid"); }
    }
    await new Promise(r => setTimeout(r, 6000 * (i + 1)));
  }
}

export async function clusterTitles(items) {
  const compact = items.filter(it => it.title).map(it => ({ id: it.eprintid, t: it.title, y: it.year }));
  const system = "Kamu analis riset akademik. Kamu mengelompokkan judul ke topik. Balas HANYA JSON valid.";
  const user = `Kelompokkan judul ini ke 8-20 topik jelas.\n\nFormat: {"clusters":[{"topic":"...","field":"...","ids":["123"]}]}\n\nData: ${JSON.stringify(compact)}`;
  
  const parsed = await fetchAI([{ role: "system", content: system }, { role: "user", content: user }]);
  const byId = new Map(items.map(it => [String(it.eprintid), it]));
  
  const clusters = (parsed.clusters || []).map(c => {
    const titles = (c.ids || []).map(id => byId.get(String(id))).filter(Boolean).map(it => ({ eprintid: it.eprintid, title: it.title, year: it.year }));
    return { topic: c.topic || "Tanpa Topik", field: c.field || "Lainnya", count: titles.length, titles };
  }).sort((a, b) => b.count - a.count);
  
  return { clusters, total: items.length, mode: "ai" };
}

export function clusterByKeyword(items) {
  const RULES = [
    ["Sistem Informasi", /sistem informasi|aplikasi|web|website|ecommerce|penjualan|inventori/i],
    ["Data Science / AI", /machine learning|deep learning|prediksi|klasifikasi|data mining|neural/i],
    ["Jaringan & Keamanan", /jaringan|keamanan|kriptografi|enkripsi|network|firewall/i],
    ["IoT & Embedded", /iot|arduino|mikrokontroler|esp32|sensor|embedded/i],
    ["Multimedia & Game", /game|multimedia|augmented|virtual reality|animasi|3d/i],
    ["Mobile", /android|mobile|flutter|ios/i],
    ["Manajemen", /manajemen|strategi|pemasaran|keuangan|bisnis/i],
    ["UI/UX", /desain|ui\/ux|antarmuka/i],
  ];
  
  const buckets = new Map();
  items.filter(it => it.title).forEach(it => {
    const hit = RULES.find(([, re]) => re.test(it.title));
    const topic = hit ? hit[0] : "Lainnya";
    if (!buckets.has(topic)) buckets.set(topic, { topic, field: topic, titles: [] });
    buckets.get(topic).titles.push({ eprintid: it.eprintid, title: it.title, year: it.year });
  });
  
  const clusters = Array.from(buckets.values()).map(c => ({ ...c, count: c.titles.length })).sort((a, b) => b.count - a.count);
  return { clusters, total: items.length, mode: "keyword" };
}

export async function evaluateIdea(idea, items) {
  const compact = items.filter(it => it.title).slice(0, 100).map(it => ({ id: it.eprintid, t: it.title, y: it.year }));
  const system = "Kamu asisten akademik yang membandingkan ide skripsi. Balas HANYA JSON valid.";
  const user = `Ide: "${idea}"\nHitung "similarity_score", temukan "similar_titles", beri "verdict" santai dengan insight celah penelitian.\nFormat: {"similarity_score":80,"similar_titles":[{"eprintid":"123","title":"..","year":".."}],"verdict":".."}\nData: ${JSON.stringify(compact)}`;
  return await fetchAI([{ role: "system", content: system }, { role: "user", content: user }]);
}
