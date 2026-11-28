// Datos públicos de un video de YouTube para "Copiar estilo": título, canal, descripción,
// duración y, si el video tiene subtítulos públicos, su transcripción con tiempos.
// No descarga el video.
export const config = { runtime: 'edge' };

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

function videoId(input) {
  const s = String(input || '').trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.hostname === 'youtu.be') return u.pathname.slice(1, 12);
    if (!/(^|\.)youtube\.com$/.test(u.hostname)) return null;
    if (u.searchParams.get('v')) return u.searchParams.get('v').slice(0, 11);
    const m = u.pathname.match(/\/(shorts|embed|live|v)\/([\w-]{11})/);
    return m ? m[2] : null;
  } catch { return null; }
}

function extractJSON(html, marker) {
  const i = html.indexOf(marker);
  if (i < 0) return null;
  const start = html.indexOf('{', i);
  let depth = 0, inStr = false, esc = false;
  for (let j = start; j < html.length; j++) {
    const c = html[j];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) { try { return JSON.parse(html.slice(start, j + 1)); } catch { return null; } } }
  }
  return null;
}

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=3600, s-maxage=3600' },
});

export default async function handler(req) {
  const id = videoId(new URL(req.url).searchParams.get('url'));
  if (!id) return json({ error: 'Pega un enlace de YouTube válido.' }, 400);
  const out = { id, title: '', author: '', description: '', duration: 0, transcript: [], captions: false };
  try {
    const r = await fetch(`https://www.youtube.com/watch?v=${id}&hl=es`, { headers: { 'user-agent': UA, 'accept-language': 'es-419,es;q=0.9,en;q=0.8' } });
    const html = await r.text();
    const pr = extractJSON(html, 'ytInitialPlayerResponse');
    const vd = pr?.videoDetails || {};
    out.title = vd.title || '';
    out.author = vd.author || '';
    out.description = (vd.shortDescription || '').slice(0, 3000);
    out.duration = +vd.lengthSeconds || 0;
    // Las URLs de subtítulos de la página web suelen exigir un token; las del cliente Android no.
    let tracks = [];
    try {
      const ir = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': 'com.google.android.youtube/20.10.38 (Linux; U; Android 11) gzip' },
        body: JSON.stringify({ context: { client: { clientName: 'ANDROID', clientVersion: '20.10.38', androidSdkVersion: 30, hl: 'es' } }, videoId: id }),
      });
      const ij = ir.ok ? await ir.json() : null;
      tracks = ij?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
      if (!out.title && ij?.videoDetails) {
        out.title = ij.videoDetails.title || ''; out.author = ij.videoDetails.author || '';
        out.description = (ij.videoDetails.shortDescription || '').slice(0, 3000); out.duration = +ij.videoDetails.lengthSeconds || 0;
      }
    } catch { /* se intenta con la página */ }
    if (!tracks.length) tracks = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    const pick = tracks.find((t) => t.languageCode?.startsWith('es') && t.kind !== 'asr')
      || tracks.find((t) => t.languageCode?.startsWith('es'))
      || tracks.find((t) => t.languageCode?.startsWith('en'))
      || tracks[0];
    if (pick?.baseUrl) {
      out.captions = true;
      const base = pick.baseUrl.replace(/&fmt=[^&]*/, '');
      const cr = await fetch(`${base}&fmt=json3`, { headers: { 'user-agent': UA } });
      const txt = cr.ok ? await cr.text() : '';
      if (txt) {
        try {
          const data = JSON.parse(txt);
          for (const ev of data.events || []) {
            const text = (ev.segs || []).map((s) => s.utf8).join('').replace(/\s+/g, ' ').trim();
            if (text) out.transcript.push({ s: (ev.tStartMs || 0) / 1000, e: ((ev.tStartMs || 0) + (ev.dDurationMs || 0)) / 1000, text });
          }
        } catch { /* sin transcripción */ }
      }
      if (!out.transcript.length) {
        // formato XML clásico: <text start="1.2" dur="3.4">…</text>
        const xr = await fetch(base, { headers: { 'user-agent': UA } });
        const xml = xr.ok ? await xr.text() : '';
        const dec = (t) => t.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
        for (const m of xml.matchAll(/<(?:text|p) [^>]*?(?:start|t)="([\d.]+)"[^>]*?(?:dur|d)="([\d.]+)"[^>]*>([\s\S]*?)<\/(?:text|p)>/g)) {
          const ms = m[0].startsWith('<p') ? 1000 : 1;
          const text = dec(m[3]);
          if (text) out.transcript.push({ s: +m[1] / ms, e: (+m[1] + +m[2]) / ms, text });
        }
      }
    }
  } catch { /* se devuelve lo que se tenga */ }
  if (!out.title) {
    try {
      const o = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`);
      if (o.ok) { const d = await o.json(); out.title = d.title || ''; out.author = d.author_name || ''; }
    } catch { /* nada */ }
  }
  if (!out.title && !out.transcript.length) return json({ error: 'No se pudo leer ese video (¿privado o bloqueado?).' }, 502);
  return json(out);
}
