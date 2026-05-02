const express = require('express');
const cors = require('cors');
const https = require('https');

const app = express();
const PORT = process.env.PORT || 3000;
const GEMINI_KEY = process.env.GEMINI_KEY || 'AIzaSyCchzyOkA4QkAkB9r04g-VZgtTDJIcq9t0';

// Allow ALL origins — fine for this use case
app.use(cors());
app.use(express.json({ limit: '25mb' }));

// ── SIMPLE HTTPS REQUEST HELPER (no external deps) ────────────
function httpsPost(hostname, path, data) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(data);
    const options = {
      hostname, path, method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body)
      }
    };
    const req = https.request(options, (res) => {
      let raw = '';
      res.on('data', chunk => raw += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); }
        catch(e) { resolve({ error: 'parse failed', raw: raw.substring(0, 200) }); }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function parseJSON(text) {
  if (!text) return null;
  const clean = text.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
  try { return JSON.parse(clean); } catch(e) {}
  const m = clean.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch(e2) {} }
  return null;
}

// ── HEALTH CHECK ──────────────────────────────────────────────
app.get('/', (req, res) => {
  res.json({ status: 'HealthTrack Vision Proxy running', version: '2.0' });
});

app.get('/ping', (req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

// ── PHOTO / VISION ANALYSIS ───────────────────────────────────
app.post('/analyse-photo', async (req, res) => {
  const { b64, mime } = req.body;
  if (!b64 || !mime) return res.status(400).json({ ok: false, error: 'b64 and mime required' });

  const prompt = `Carefully identify every food item visible in this image. This is likely Indian food served in bowls or plates.
For each item estimate the portion size you can see and calculate nutritional values.

Indian food reference:
Chapati/roti 1pc: p=3 c=18 f=1 cal=93
Dal makhani 1 large bowl: p=10 c=22 f=12 cal=236
Moong dal/yellow dal 1 bowl: p=8 c=18 f=1 cal=115
Rajma 1 bowl: p=10 c=25 f=2 cal=158
Rice 1 bowl: p=4 c=45 f=0.5 cal=200
Paneer sabzi 1 bowl: p=14 c=10 f=16 cal=242
Green chutney 1 tbsp: p=0.5 c=2 f=0 cal=10
Pickle/achaar 1 tsp: p=0 c=1 f=1 cal=12

Return ONLY valid JSON, no markdown:
{"items":[{"name":"food name","portion":"e.g. 4 pieces","p":12,"c":72,"f":4,"cal":372,"fi":2}],"totals":{"p":0,"c":0,"f":0,"cal":0,"fi":0,"conf":"high"},"desc":"one line description"}`;

  try {
    const path = `/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_KEY}`;
    const payload = {
      contents: [{
        parts: [
          { inline_data: { mime_type: mime, data: b64 } },
          { text: prompt }
        ]
      }],
      generationConfig: { maxOutputTokens: 800, temperature: 0.1 }
    };

    const d = await httpsPost('generativelanguage.googleapis.com', path, payload);

    if (!d.candidates?.[0]) {
      console.error('No candidates:', JSON.stringify(d).substring(0, 300));
      return res.json({ ok: false, error: 'No response from Gemini', detail: JSON.stringify(d).substring(0, 200) });
    }

    const text = d.candidates[0].content?.parts?.[0]?.text || '';
    const parsed = parseJSON(text);

    if (parsed) {
      return res.json({ ok: true, result: parsed });
    } else {
      return res.json({ ok: false, error: 'Could not parse response', raw: text.substring(0, 300) });
    }
  } catch(e) {
    console.error('Vision error:', e);
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── TEXT FOOD ANALYSIS ────────────────────────────────────────
app.post('/analyse-text', async (req, res) => {
  const { text } = req.body;
  if (!text) return res.status(400).json({ ok: false, error: 'text required' });

  const prompt = `You are a nutritionist expert in Indian cuisine. Analyse this meal and estimate nutritional values.

Reference values per standard serving:
Poha 1 plate 150g: p=4 c=32 f=4 cal=177 fi=2
Dal chawal 1 plate: p=13 c=65 f=3 cal=343 fi=4
Banana shake 300ml: p=8 c=38 f=5 cal=225 fi=2
Chapati 1pc: p=3 c=18 f=1 cal=93 fi=2
Rice 1 bowl 150g: p=4 c=45 f=0.5 cal=200
Dal tadka 1 bowl: p=9 c=20 f=3 cal=143 fi=4
Dal makhani 1 bowl: p=10 c=22 f=12 cal=236 fi=4
Paneer 100g: p=18 c=4 f=20 cal=265
Egg boiled 1pc: p=6 c=0.5 f=5 cal=77
Chicken 100g: p=27 c=0 f=3 cal=136
Dahi 150g: p=5 c=6 f=4 cal=76
Milk 250ml: p=8 c=12 f=8 cal=149
Paratha 1pc: p=4 c=28 f=8 cal=200
Idli 1pc: p=2 c=12 f=0.4 cal=58

Meal to analyse: "${text}"

Return ONLY valid JSON, no markdown, no explanation:
{"items":[{"name":"item","portion":"portion","p":0,"c":0,"f":0,"cal":0,"fi":0}],"totals":{"p":0,"c":0,"f":0,"cal":0,"fi":0,"conf":"high"}}`;

  try {
    const path = `/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_KEY}`;
    const d = await httpsPost('generativelanguage.googleapis.com', path, {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: 600, temperature: 0.1 }
    });

    const textResp = d.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = parseJSON(textResp);
    if (parsed) return res.json({ ok: true, result: parsed });
    return res.json({ ok: false, error: 'Parse failed', raw: textResp.substring(0, 200) });
  } catch(e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── AI SUMMARY ────────────────────────────────────────────────
app.post('/ai-summary', async (req, res) => {
  const { prompt } = req.body;
  if (!prompt) return res.status(400).json({ ok: false, error: 'prompt required' });

  try {
    const path = `/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_KEY}`;
    const d = await httpsPost('generativelanguage.googleapis.com', path, {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: 800, temperature: 0.4 }
    });

    const text = d.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (text) return res.json({ ok: true, result: text });
    return res.json({ ok: false, error: 'Empty response', detail: JSON.stringify(d).substring(0, 200) });
  } catch(e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.listen(PORT, () => console.log(`HealthTrack proxy v2 running on port ${PORT}`));
