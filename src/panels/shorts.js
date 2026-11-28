// Panel "Shorts IA": convierte un video largo propio en varios Shorts verticales.
// Transcribe con Whisper, la IA elige los mejores momentos y cada uno se arma en 9:16
// con subtítulos karaoke, texto de gancho y zoom.
import {
  state, on, emit, checkpoint, changed, select, makeMediaItem, newTrack, insertTrack, defaultText, defaultSubtitle, placeItem,
} from '../state.js';
import { h, icon, btn, toast, progressBar, confirmDialog } from '../ui.js';
import { section, select as sel, toggle } from '../controls.js';
import { importFile } from '../media.js';
import { chatJSON } from '../llm.js';
import { transcribe, WHISPER_MODELS, fmtClock } from '../transcribe.js';
import { setAspect } from './canvas.js';
import { KARAOKE_STYLE } from './subtitles.js';
import { seek } from '../player.js';

const LANGS = { spanish: 'Español', english: 'Inglés', portuguese: 'Portugués', '': 'Detectar automáticamente' };
const LENGTHS = { short: ['20 a 40 s', 20, 40], mid: ['30 a 60 s', 30, 60], long: ['45 a 90 s', 45, 90] };

const opts = { media: '', model: 'onnx-community/whisper-base', language: 'spanish', count: 4, length: 'mid', frame: 'crop', karaoke: true, punch: true };

function chunkWords(text, max) {
  const w = text.split(/\s+/).filter(Boolean);
  const out = [];
  for (let i = 0; i < w.length; i += max) out.push(w.slice(i, i + max).join(' '));
  return out;
}

async function pickMoments(segs, title) {
  const [, min, max] = LENGTHS[opts.length];
  // la transcripción se manda compacta, con el segundo de inicio de cada fragmento
  let lines = segs.map((s) => `[${s.s.toFixed(1)}-${s.e.toFixed(1)}] ${s.text}`);
  let txt = lines.join('\n');
  if (txt.length > 60000) { const step = Math.ceil(txt.length / 60000); lines = lines.filter((_, i) => i % step === 0); txt = lines.join('\n'); }
  const sys = 'Eres editor experto en clips virales para YouTube Shorts, TikTok y Reels. Eliges fragmentos que funcionan solos, '
    + 'sin contexto previo, con un gancho fuerte en la primera frase y un cierre con remate o conclusión. Respondes SOLO con JSON válido.';
  const user = `Video: ${title || 'sin título'}
Transcripción con tiempos en segundos:
${txt}

Elige los ${opts.count} mejores momentos para Shorts. Reglas:
- Cada clip dura entre ${min} y ${max} segundos y NO se superpone con otro.
- "inicio" debe ser el inicio de una línea y "fin" el final de una línea (usa esos números).
- Empieza donde arranca una idea con gancho (pregunta, dato fuerte, afirmación audaz), nunca a mitad de frase.
- Termina cuando la idea se completa.
Devuelve: {"clips":[{"inicio":0,"fin":0,"titulo":"título de menos de 60 caracteres","gancho":"3 a 6 palabras para el texto en pantalla","razon":"por qué funciona, en una frase","puntaje":1}]}
"puntaje" va de 1 a 10. Ordénalos del mejor al peor.`;
  const data = await chatJSON([{ role: 'system', content: sys }, { role: 'user', content: user }], { temperature: 0.5 });
  const starts = segs.map((s) => s.s), ends = segs.map((s) => s.e);
  const near = (arr, v) => arr.reduce((b, x) => (Math.abs(x - v) < Math.abs(b - v) ? x : b), arr[0]);
  const clips = (data?.clips || []).map((c) => {
    let s = near(starts, +c.inicio || 0);
    let e = near(ends, +c.fin || s + min);
    if (e - s < min * 0.7) e = near(ends, s + min);
    if (e - s > max * 1.2) e = near(ends.filter((x) => x <= s + max) .concat([s + max]), s + max);
    return { s, e, titulo: String(c.titulo || 'Short'), gancho: String(c.gancho || ''), razon: String(c.razon || ''), puntaje: +c.puntaje || 0 };
  }).filter((c) => c.e - c.s >= 5);
  if (!clips.length) throw new Error('La IA no encontró momentos claros. Prueba con otra duración.');
  return clips;
}

export function render(root) {
  let segs = null;
  let clips = [];
  let busy = false;

  const fileIn = h('input', { type: 'file', accept: 'video/*', class: 'hidden', onchange: async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      toast('Importando el video…', 'info');
      const m = await importFile(f, { name: f.name });
      opts.media = m.id;
      drawPicker();
    } catch (err) { toast(err.message, 'error'); }
  } });

  const pickerBox = h('div');
  const drawPicker = () => {
    const list = { '': 'Elige un video…' };
    for (const m of state.media.values()) if (m.type === 'video') list[m.id] = `${m.name} · ${fmtClock(m.duration || 0)}`;
    if (opts.media && !list[opts.media]) opts.media = '';
    pickerBox.replaceChildren(sel('Video largo', list, opts.media, (v) => { opts.media = v; segs = null; }),
      btn('Subir video', { icon: 'upload', cls: 'ghost sm', onClick: () => fileIn.click() }));
  };
  drawPicker();
  on((what) => { if (what === 'media') drawPicker(); });

  const pb = progressBar();
  const statusText = h('span');
  const status = h('div', { class: 'ai-status hidden' }, statusText, pb.el);
  const setStatus = (txt, p) => { status.classList.remove('hidden'); if (txt) statusText.textContent = txt; if (p != null) pb.set(p); };
  const results = h('div');

  const findBtn = btn('Buscar los mejores momentos', { icon: 'sparkles', cls: 'primary full', onClick: find });

  async function find() {
    if (busy) return;
    const m = state.media.get(opts.media);
    if (!m) { toast('Elige o sube un video', 'info'); return; }
    busy = true; findBtn.disabled = true;
    try {
      segs = await transcribe(m, { model: opts.model, language: opts.language, onStatus: setStatus });
      if (!segs.length) throw new Error('No se detectó voz en el video.');
      setStatus('La IA está eligiendo los mejores momentos…', 0.9);
      clips = await pickMoments(segs, m.name);
      setStatus('¡Listo!', 1);
      setTimeout(() => status.classList.add('hidden'), 1000);
      drawResults(m);
    } catch (e) {
      console.error(e);
      toast(`No se pudo: ${e.message}`, 'error', 7000);
      status.classList.add('hidden');
    } finally { busy = false; findBtn.disabled = false; }
  }

  function drawResults(m) {
    results.replaceChildren(section(`${clips.length} momentos encontrados`, ...clips.map((c, i) => {
      const preview = h('video', { src: `${m.url}#t=${c.s.toFixed(1)},${c.e.toFixed(1)}`, controls: true, preload: 'metadata', class: 'sh-video' });
      return h('div', { class: 'av-scene' },
        h('div', { class: 'av-scene-head' }, h('b', null, `${i + 1}. ${c.titulo}`), h('span', { class: 'sh-score' }, `${c.puntaje}/10`)),
        h('small', { class: 'muted' }, `${fmtClock(c.s)} – ${fmtClock(c.e)} · ${Math.round(c.e - c.s)} s · ${c.razon}`),
        preview,
        btn('Crear este Short', { icon: 'scissors', cls: 'primary sm', onClick: () => build(m, c) }));
    })));
  }

  async function build(m, c) {
    const p = state.project;
    if (p.tracks.some((t) => t.items.length)) {
      const ok = await confirmDialog('Crear Short', 'Se reemplazará lo que hay en la línea de tiempo por este Short. Tus archivos se conservan y puedes deshacer con Ctrl+Z.', 'Crear Short');
      if (!ok) return;
    }
    checkpoint();
    p.tracks = [];
    setAspect('9:16');
    emit('aspect');
    const W = p.width, H = p.height;
    p.name = c.titulo.slice(0, 80);
    p.background = opts.frame === 'blur' ? { type: 'blur', color: '#000000', color2: '#1E1B4B' } : { ...p.background, type: 'color', color: '#000000' };
    if (opts.karaoke) Object.assign(p.subtitleStyle, KARAOKE_STYLE, { size: Math.round(W * 0.085), position: opts.frame === 'blur' ? 0.78 : 0.7 });

    const dur = c.e - c.s;
    const vt = insertTrack(newTrack('visual'));
    const it = makeMediaItem(m, { start: 0, duration: dur, trimStart: c.s });
    const mw = m.width || 1920, mh = m.height || 1080;
    const k = opts.frame === 'blur' ? W / mw : Math.max(W / mw, H / mh);
    Object.assign(it, { x: W / 2, y: H / 2, w: mw * k, h: mh * k });
    it.anim = { in: 'none', out: 'fade', inDur: 0.3, outDur: 0.4, motion: opts.punch ? 'punch-in' : 'none' };
    vt.items.push(it);

    // subtítulos a partir de la transcripción, desplazados al inicio del clip
    for (const sg of segs.filter((x) => x.e > c.s && x.s < c.e)) {
      const s0 = Math.max(sg.s, c.s), e0 = Math.min(sg.e, c.e);
      const parts = chunkWords(sg.text, opts.karaoke ? 3 : 7);
      const totalChars = parts.reduce((a, x) => a + x.length + 1, 0) || 1;
      let t = s0 - c.s;
      for (const part of parts) {
        const d = ((e0 - s0) * (part.length + 1)) / totalChars;
        if (d > 0.1) placeItem(defaultSubtitle(part, t, d), {});
        t += d;
      }
    }

    if (c.gancho) {
      const tt = newTrack('visual');
      insertTrack(tt, p.tracks.indexOf(vt));
      tt.items.push(defaultText({
        text: c.gancho, start: 0, duration: Math.min(3, dur), x: W / 2, y: H * (opts.frame === 'blur' ? 0.2 : 0.16), w: Math.round(W * 0.86),
        font: 'Anton', bold: false, uppercase: true, size: Math.round(W * 0.1), color: '#FFFFFF',
        stroke: { color: '#000000', width: 12 }, anim: { in: 'pop', out: 'fade', inDur: 0.35, outDur: 0.3, motion: 'none' },
      }));
    }
    changed();
    select(it.id);
    seek(0);
    toast(`Short listo (${Math.round(dur)} s). Revísalo y exporta.`, 'success', 5000);
  }

  root.append(
    section('Video largo → Shorts',
      h('p', { class: 'hint' }, 'Sube un video tuyo (por ejemplo, descargado de YouTube Studio). La IA lo transcribe en tu navegador, elige los mejores momentos y arma cada Short en vertical.'),
      fileIn, pickerBox,
      sel('Idioma del video', LANGS, opts.language, (v) => { opts.language = v; segs = null; }),
      sel('Transcripción', WHISPER_MODELS, opts.model, (v) => { opts.model = v; segs = null; }),
      sel('Cantidad de Shorts', { 3: '3', 4: '4', 5: '5', 6: '6' }, String(opts.count), (v) => { opts.count = +v; }),
      sel('Duración de cada Short', Object.fromEntries(Object.entries(LENGTHS).map(([k, [l]]) => [k, l])), opts.length, (v) => { opts.length = v; }),
      sel('Encuadre vertical', { crop: 'Recortar al centro (llena la pantalla)', blur: 'Video completo con fondo desenfocado' }, opts.frame, (v) => { opts.frame = v; }),
      toggle('Subtítulos karaoke', opts.karaoke, (v) => { opts.karaoke = v; }),
      toggle('Zoom con golpe', opts.punch, (v) => { opts.punch = v; }),
      findBtn, status,
      h('p', { class: 'hint' }, 'Úsalo con videos propios o con permiso: recortar videos ajenos puede generar reclamos de copyright y no se monetiza.')),
    results);
}
