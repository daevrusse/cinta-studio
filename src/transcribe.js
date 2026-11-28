// Transcripción con Whisper (en el navegador) de un medio o archivo, con tiempos por fragmento.
import { decodeMedia, toMono } from './audio.js';
import { runAI, downloadTracker } from './ai.js';

const cache = new Map(); // `${id}|${model}|${lang}` -> segmentos

export const WHISPER_MODELS = {
  'onnx-community/whisper-tiny': 'Rápido (≈40 MB)',
  'onnx-community/whisper-base': 'Equilibrado (≈80 MB)',
  'onnx-community/whisper-small': 'Preciso (≈250 MB)',
};

// source: un medio de la biblioteca ({ id, blob }) o un File suelto.
export async function transcribe(source, { model = 'onnx-community/whisper-base', language = 'spanish', onStatus = () => {} } = {}) {
  const rec = source instanceof Blob ? { id: `tmp_${source.name}_${source.size}`, blob: source } : source;
  const key = `${rec.id}|${model}|${language}`;
  if (cache.has(key)) return cache.get(key);
  onStatus('Extrayendo el audio…', 0.02);
  const buf = await decodeMedia(rec, 16000);
  if (!buf) throw new Error('No se pudo leer el audio del archivo.');
  const audio = toMono(buf);
  const total = buf.duration;
  onStatus('Descargando el modelo de transcripción (solo la primera vez)…', 0.05);
  const res = await runAI('asr', { audio, model, language: language || null }, {
    onProgress: downloadTracker((p) => onStatus(null, 0.05 + p * 0.25)),
    onStage: () => onStatus(`Transcribiendo ${Math.round(total / 60)} min de audio… puede tardar varios minutos`, 0.35),
  }, [audio.buffer]);
  const segs = (res.chunks || []).map((c, i, arr) => {
    const s = c.timestamp?.[0] ?? 0;
    const e = c.timestamp?.[1] ?? arr[i + 1]?.timestamp?.[0] ?? Math.min(total, s + 4);
    return { s, e: Math.max(e, s + 0.2), text: String(c.text || '').trim() };
  }).filter((x) => x.text);
  cache.set(key, segs);
  return segs;
}

export const fmtClock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
