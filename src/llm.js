// Modelo de lenguaje gratuito (Pollinations, compatible con OpenAI, sin key) para guiones y SEO.
const ENDPOINT = 'https://text.pollinations.ai/openai';

function extractJson(text) {
  const s = String(text || '').replace(/```(?:json)?/gi, '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('La IA no devolvió un JSON válido');
  return JSON.parse(s.slice(a, b + 1));
}

export async function chatJSON(messages, { retries = 2, temperature = 0.9 } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const r = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'openai', messages, jsonMode: true, temperature, seed: Math.floor(Math.random() * 1e6) }),
      });
      if (!r.ok) throw new Error(`Servicio de IA ocupado (${r.status})`);
      const data = await r.json();
      const content = data?.choices?.[0]?.message?.content ?? (typeof data === 'string' ? data : '');
      return extractJson(content);
    } catch (e) {
      lastErr = e;
      await new Promise((res) => setTimeout(res, 1200 * (i + 1)));
    }
  }
  throw lastErr;
}
