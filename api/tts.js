// Voz neuronal con Azure AI Speech (servicio oficial de Microsoft; el plan gratuito F0
// incluye 500 000 caracteres al mes). Necesita en Vercel: AZURE_SPEECH_KEY y AZURE_SPEECH_REGION.
// Recibe { text, voice, rate } y devuelve el audio MP3.
export const config = { runtime: 'edge' };

const VOICE_RE = /^[a-z]{2}-[A-Z]{2}-[A-Za-z]+Neural$/;
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const pct = (v) => { const n = Math.round((Number(v) || 1) * 100 - 100); return `${n >= 0 ? '+' : ''}${n}%`; };
const json = (data, status) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export default async function handler(req) {
  const key = process.env.AZURE_SPEECH_KEY;
  const region = process.env.AZURE_SPEECH_REGION || 'eastus';
  if (req.method === 'GET') return json({ enabled: !!key }, 200);
  if (!key) return json({ error: 'Falta configurar AZURE_SPEECH_KEY en Vercel' }, 501);
  const body = await req.json().catch(() => ({}));
  const text = String(body.text || '').trim().slice(0, 3000);
  if (!text) return json({ error: 'Falta el texto' }, 400);
  const voice = VOICE_RE.test(body.voice || '') ? body.voice : 'es-PE-CamilaNeural';
  const lang = voice.slice(0, 5);
  const ssml = `<speak version='1.0' xml:lang='${lang}'><voice name='${voice}'><prosody rate='${pct(body.rate)}'>${esc(text)}</prosody></voice></speak>`;
  const r = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': key,
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'audio-24khz-96kbitrate-mono-mp3',
      'User-Agent': 'CintaStudio',
    },
    body: ssml,
  });
  if (!r.ok) return json({ error: `Azure respondió ${r.status}` }, 502);
  return new Response(r.body, { status: 200, headers: { 'content-type': 'audio/mpeg' } });
}
