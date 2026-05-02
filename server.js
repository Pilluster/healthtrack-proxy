const express = require('express');
const cors = require('cors');
const fetch = require('node-fetch');

const app = express();
const PORT = process.env.PORT || 3000;
const GEMINI_KEY = process.env.GEMINI_KEY || 'AIzaSyCchzyOkA4QkAkB9r04g-VZgtTDJIcq9t0';

// Allow requests from your GitHub Pages app
app.use(cors({
  origin: [
    'https://pilluster.github.io',
    'http://localhost:3000',
    'http://127.0.0.1:5500'
  ]
}));

app.use(express.json({ limit: '20mb' })); // large enough for base64 photos

// ── HEALTH CHECK ─────────────────────────────────────────────
app.get('/', (req, res) => {
  res.json({ status: 'HealthTrack Vision Proxy running' });
});

// ── FOOD TEXT ANALYSIS ────────────────────────────────────────
app.post('/analyse-text', async (req, res) => {
  const { text } = req.body;
  if (!text) return res.status(400).json({ error: 'text required' });

  try {
    const prompt = `You are a nutritionist. Analyse this meal and estimate nutritional values.

Indian food reference:
Poha 1 plate 150g: p=4 c=32 f=4 cal=177 fi=2
Dal chawal 1 plate: p=13 c=65 f=3 cal=343 fi=4
Banana shake 300ml: p=8 c=38 f=5 cal=225 fi=2
Chapati 1pc: p=3 c=18 f=1 cal=93 fi=2
Rice 1 bowl: p=4 c=45 f=0.5 cal=200
Dal 1 bowl: p=9 c=20 f=3 cal=143 fi=4
Dal makhani 1 bowl: p=10 c=22 f=12 cal=236 fi=4
Rajma 1 bowl: p=10 c=25 f=2 cal=158 fi=7
Paneer 100g: p=18 c=4 f=20 cal=265
Egg 1pc: p=6 c=0.5 f=5 cal=77
Chicken 100g: p=27 c=0 f=3 cal=136
Dahi 150g: p=5 c=6 f=4 cal=76
Milk 250ml: p=8 c=12 f=8 cal=149
Green chutney 1tbsp: p=0.5 c=2 f=0 cal=10
Paratha 1pc: p=4 c=28 f=8 cal=200
Idli 1pc: p=2 c=12 f=0.4 cal=58
Dosa 1pc: p=3 c=25 f=2 cal=130

Meal: "${text}"

Return ONLY valid JSON:
{"items":[{"name":"item","portion":"portion","p":0,"c":0,"f":0,"cal":0,"fi":0}],"totals":{"p":0,"c":0,"f":0,"cal":0,"fi":0,"conf":"high"}}`;

    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 600, temperature: 0.1 }
        })
      }
    );
    const d = await r.json();
    const text_response = d.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const clean = text_response.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
    try {
      const parsed = JSON.parse(clean);
      res.json({ ok: true, result: parsed });
    } catch(e) {
      const m = clean.match(/\{[\s\S]*\}/);
      if (m) {
        try { res.json({ ok: true, result: JSON.parse(m[0]) }); return; }
        catch(e2) {}
      }
      res.json({ ok: false, error: 'Parse failed', raw: text_response.substring(0, 200) });
    }
  } catch(e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── PHOTO / VISION ANALYSIS ───────────────────────────────────
app.post('/analyse-photo', async (req, res) => {
  const { b64, mime } = req.body;
  if (!b64 || !mime) return res.status(400).json({ error: 'b64 and mime required' });

  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{
            parts: [
              { inline_data: { mime_type: mime, data: b64 } },
              { text: `Carefully identify every food item visible in this image. This is likely Indian food.
Estimate portions based on what you can see (bowl sizes, number of pieces etc).

Return ONLY valid JSON, no markdown, no explanation:
{"items":[{"name":"food name","portion":"e.g. 4 pieces","p":12,"c":72,"f":4,"cal":372,"fi":2}],"totals":{"p":0,"c":0,"f":0,"cal":0,"fi":0,"conf":"high"},"desc":"one line description of the meal"}` }
            ]
          }],
          generationConfig: { maxOutputTokens: 800, temperature: 0.1 }
        })
      }
    );
    const d = await r.json();
    if (!d.candidates?.[0]) {
      return res.json({ ok: false, error: 'No candidates from Gemini', raw: JSON.stringify(d).substring(0,200) });
    }
    const text_response = d.candidates[0].content?.parts?.[0]?.text || '';
    const clean = text_response.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
    try {
      const parsed = JSON.parse(clean);
      res.json({ ok: true, result: parsed });
    } catch(e) {
      const m = clean.match(/\{[\s\S]*\}/);
      if (m) {
        try { res.json({ ok: true, result: JSON.parse(m[0]) }); return; }
        catch(e2) {}
      }
      res.json({ ok: false, error: 'Parse failed', raw: text_response.substring(0, 300) });
    }
  } catch(e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── AI PATIENT SUMMARY ────────────────────────────────────────
app.post('/ai-summary', async (req, res) => {
  const { prompt } = req.body;
  if (!prompt) return res.status(400).json({ error: 'prompt required' });

  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 800, temperature: 0.4 }
        })
      }
    );
    const d = await r.json();
    const text = d.candidates?.[0]?.content?.parts?.[0]?.text || '';
    res.json({ ok: true, result: text });
  } catch(e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.listen(PORT, () => {
  console.log(`HealthTrack proxy running on port ${PORT}`);
});
