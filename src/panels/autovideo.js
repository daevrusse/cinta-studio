// Panel "Auto IA" (Idea → Video): escribe el guion con IA, genera voz, imágenes por escena,
// subtítulos karaoke, zooms, efectos y música, y arma el video listo para editar.
// Al final entrega el paquete para YouTube: títulos, descripción, etiquetas y miniatura.
import {
  state, on, emit, checkpoint, changed, select, projectDuration, makeMediaItem, newTrack, insertTrack,
  defaultText, defaultSubtitle, defaultShape, placeItem,
} from '../state.js';
import { h, icon, btn, toast, progressBar, downloadBlob, fmtDur } from '../ui.js';
import { section, select as sel, slider, toggle } from '../controls.js';
import { runAI, downloadTracker } from '../ai.js';
import { encodeWav, synthSfx } from '../audio.js';
import { importFile } from '../media.js';
import { chatJSON } from '../llm.js';
import { STYLES, imageUrl, fetchImage } from './generate.js';
import { setAspect } from './canvas.js';
import { KARAOKE_STYLE } from './subtitles.js';
import { seek } from '../player.js';
import { transcribe } from '../transcribe.js';
import { ONLINE_VOICES, synthOnline, onlineEnabled } from '../tts-online.js';
import { addGeneratedMusic } from './audio.js';
import { MOODS } from '../music.js';

const FORMATS = {
  explainer: ['Explicativo', 'Explica UNA idea concreta y útil, paso a paso, con un ejemplo real.', 'cinematic'],
  didyouknow: ['¿Sabías que…?', 'Abre con un dato sorprendente y verificable, explica por qué pasa y cierra con una consecuencia curiosa. No inventes cifras: si no estás seguro de un número, no lo uses.', 'photo'],
  top3: ['Top 3', 'Lista de 3 puntos numerados (del tercero al primero, el mejor al final). Cada punto en 1 o 2 escenas.', 'cinematic'],
  story: ['Historia', 'Narra una historia breve con personaje, conflicto, giro y lección final.', 'illustration'],
  motivation: ['Motivacional', 'Estructura: gancho que genera tensión → giro que nombra el problema → impulso hacia la acción → frase final citable. Frases muy cortas.', 'cinematic'],
  versus: ['Comparación', 'Compara A vs B en 3 criterios claros y termina con un veredicto según el tipo de persona.', 'render3d'],
  business: ['Negocio / producto', 'Presenta un negocio o producto local: dolor del cliente, solución, prueba concreta, oferta y llamado a la acción (visitar o escribir por WhatsApp).', 'product'],
};

const VOICES = {
  ...ONLINE_VOICES,
  'kokoro:ef_dora': 'Dora · sin internet (beta)',
  'kokoro:em_alex': 'Alex · sin internet (beta)',
  'mms:Xenova/mms-tts-spa': 'Básica (más robótica)',
};

// Estilo de música generada según el formato del video
const FORMAT_MOOD = { explainer: 'corporativo', didyouknow: 'lofi', top3: 'energia', story: 'calma', motivation: 'calma', versus: 'alegre', business: 'corporativo' };

const DURATIONS = { 30: '30 s (Short)', 45: '45 s (Short)', 60: '60 s (Short)', 90: '90 s', 180: '3 min (YouTube)' };

const opts = {
  format: 'explainer', duration: 45, aspect: '9:16', style: 'cinematic', voice: 'azure:es-PE-CamilaNeural', rate: 1.1,
  karaoke: true, punch: true, whoosh: true, ding: true, flash: true, progressBar: false, music: 'auto', musicVol: 12,
};

// Fórmula de estilo de un video de referencia ("Copiar estilo"). Solo estructura, nunca contenido.
let styleRef = null;

async function analyzeStyle({ title, author, description, transcript, duration }) {
  const text = transcript.length > 14000 ? `${transcript.slice(0, 14000)}…` : transcript;
  const sys = 'Eres analista de contenido viral. Desarmas un video exitoso en su fórmula reutilizable: tipo de gancho, estructura, ritmo, tono y cierre. '
    + 'Describes la FÓRMULA de forma abstracta, sin copiar frases ni datos del video. Respondes SOLO con JSON válido en español.';
  const user = `Video de referencia: "${title || 'sin título'}"${author ? ` de ${author}` : ''}${duration ? ` (${Math.round(duration)} s)` : ''}.
${description ? `Descripción: ${description.slice(0, 800)}\n` : ''}Transcripción:
${text || '(no disponible: analiza a partir del título y la descripción)'}

Devuelve:
{"resumen":"de qué trata en una frase","gancho":"qué tipo de gancho usa y por qué atrapa (sin copiarlo)","estructura":["paso 1","paso 2","..."],
"ritmo":"duración aproximada de cada bloque y velocidad","tono":"","recursos":["recursos de retención que usa"],"cierre":"cómo termina y qué pide",
"formula":"la plantilla reutilizable en 1 o 2 frases"}`;
  const d = await chatJSON([{ role: 'system', content: sys }, { role: 'user', content: user }], { temperature: 0.4 });
  return {
    titulo: title || 'Video de referencia', duracion: duration || 0,
    resumen: String(d.resumen || ''), gancho: String(d.gancho || ''), estructura: (d.estructura || []).map(String).slice(0, 10),
    ritmo: String(d.ritmo || ''), tono: String(d.tono || ''), recursos: (d.recursos || []).map(String).slice(0, 8),
    cierre: String(d.cierre || ''), formula: String(d.formula || ''),
  };
}

function styleBrief() {
  if (!styleRef) return '';
  const r = styleRef;
  return `\nImita la FÓRMULA de un video exitoso (solo la estructura y el ritmo; NO copies frases, datos ni el tema del original):
- Gancho: ${r.gancho}
- Estructura: ${r.estructura.join(' → ')}
- Ritmo: ${r.ritmo}
- Tono: ${r.tono}
- Recursos: ${r.recursos.join('; ')}
- Cierre: ${r.cierre}
- Fórmula: ${r.formula}\n`;
}

// ---------- utilidades ----------
const wordsOf = (s) => String(s || '').trim().split(/\s+/).filter(Boolean);

function chunkWords(text, max) {
  const w = wordsOf(text);
  const out = [];
  let cur = [];
  for (const word of w) {
    cur.push(word);
    // corta antes del máximo si la palabra cierra una frase
    if (cur.length >= max || (/[.!?,;:]$/.test(word) && cur.length >= Math.ceil(max / 2))) { out.push(cur.join(' ')); cur = []; }
  }
  if (cur.length) out.push(cur.join(' '));
  return out;
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copiado', 'success', 1500); } catch { toast('No se pudo copiar', 'error'); }
}

function sanitizeScript(data) {
  const scenes = (Array.isArray(data?.escenas) ? data.escenas : []).map((s) => ({
    narracion: String(s?.narracion || '').trim(),
    visual: String(s?.visual || '').trim(),
    enfasis: String(s?.enfasis || '').trim(),
  })).filter((s) => s.narracion);
  if (!scenes.length) throw new Error('La IA no devolvió escenas. Intenta de nuevo.');
  const seo = data?.seo || {};
  return {
    titulo: String(data?.titulo || '').trim() || 'Video',
    gancho: String(data?.gancho_pantalla || '').trim(),
    estilo: String(data?.estilo_visual || '').trim(),
    escenas: scenes,
    seo: {
      titulos: (seo.titulos || []).map(String).filter(Boolean).slice(0, 10),
      descripcion: String(seo.descripcion || ''),
      etiquetas: (seo.etiquetas || []).map(String).filter(Boolean).slice(0, 20),
      hashtags: (seo.hashtags || []).map((x) => String(x).replace(/^#?/, '#')).filter((x) => x.length > 1).slice(0, 5),
    },
    miniatura: { texto: String(data?.miniatura?.texto || '').trim(), visual: String(data?.miniatura?.visual || '').trim() },
  };
}

async function writeScript({ topic, extra }) {
  const [, guide] = FORMATS[opts.format];
  const words = Math.round(opts.duration * 2.4);
  const nScenes = Math.max(5, Math.min(30, Math.round(opts.duration / 4)));
  const sys = 'Eres un guionista experto en videos cortos virales para YouTube, TikTok y Reels, en español latino (Perú). '
    + 'Escribes para voz en off: frases cortas y conversacionales, sin emojis ni hashtags en la narración, sin acotaciones. '
    + 'Nunca inventes datos, cifras ni citas; si algo no es seguro, no lo afirmes. Respondes SOLO con JSON válido.';
  const user = `Tema o idea: ${topic}
Formato: ${FORMATS[opts.format][0]}. ${guide}
Duración objetivo: ${opts.duration} segundos (unas ${words} palabras de narración en total), repartidas en unas ${nScenes} escenas.
${styleBrief()}${extra ? `Aporte propio del creador que DEBE aparecer con sus palabras (opinión, experiencia o dato local): ${extra}\n` : ''}
Reglas de retención:
- La escena 1 es el gancho: en menos de 2 segundos plantea una pregunta, una afirmación audaz o un dato. Nada de saludos ni "en este video".
- Cada escena dura unos 3 a 4 segundos (8 a 14 palabras). Una sola idea por escena.
- La última escena es un llamado a la acción específico (por ejemplo: "comenta la palabra X", "síguenos para la parte 2").
- El campo "visual" va en INGLÉS y describe una imagen concreta: sujeto, lugar, emoción, ángulo de cámara e iluminación. Sin texto ni letras en la imagen.
- "estilo_visual" (en inglés) define una paleta y un look comunes para que todas las escenas se vean coherentes.

Devuelve exactamente este JSON:
{"titulo":"","gancho_pantalla":"3 a 6 palabras para mostrar en pantalla al inicio","estilo_visual":"",
"escenas":[{"narracion":"","visual":"","enfasis":"palabra clave de la narración"}],
"seo":{"titulos":["10 títulos de menos de 60 caracteres"],"descripcion":"descripción de 120 a 200 palabras con palabras clave, sin enlaces inventados","etiquetas":["15 etiquetas"],"hashtags":["3 a 5"]},
"miniatura":{"texto":"2 a 4 palabras de impacto","visual":"prompt en inglés para miniatura 16:9: primer plano expresivo, alto contraste, sin texto"}}`;
  const data = await chatJSON([{ role: 'system', content: sys }, { role: 'user', content: user }]);
  return sanitizeScript(data);
}

// ---------- voz ----------
const voiceCache = new Map(); // `${voice}|${rate}|${texto}` -> media

async function synth(text, voiceKey, rate, onProgress) {
  const key = `${voiceKey}|${rate}|${text}`;
  const hit = voiceCache.get(key);
  if (hit && state.media.has(hit.id)) return hit;
  const [engine, id] = voiceKey.split(':');
  if (engine === 'azure') {
    const blob = await synthOnline(text, voiceKey, rate);
    const m = await importFile(new File([blob], 'voz.mp3', { type: 'audio/mpeg' }), { name: `Voz · ${text.slice(0, 26)}…`, source: 'tts' });
    voiceCache.set(key, m);
    return m;
  }
  const out = engine === 'kokoro'
    ? await runAI('kokoro', { text, voice: id, rate, lang: 'es' }, { onProgress })
    : await runAI('tts', { text, model: id, rate }, { onProgress });
  const blob = encodeWav([out.audio], out.sampling_rate);
  const m = await importFile(new File([blob], 'voz.wav', { type: 'audio/wav' }), { name: `Voz · ${text.slice(0, 26)}…`, source: 'tts' });
  voiceCache.set(key, m);
  return m;
}

// ---------- miniatura ----------
async function makeThumbnail(script) {
  const W = 1280, H = 720;
  const prompt = [script.miniatura.visual || script.escenas[0]?.visual, script.estilo, 'youtube thumbnail, high contrast, vivid, sharp focus'].filter(Boolean).join(', ');
  const blob = await fetchImage(imageUrl(prompt, Math.floor(Math.random() * 1e6), { w: W, h: H }));
  const img = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const s = Math.max(W / img.width, H / img.height);
  ctx.drawImage(img, (W - img.width * s) / 2, (H - img.height * s) / 2, img.width * s, img.height * s);
  const g = ctx.createLinearGradient(0, H, 0, H * 0.3);
  g.addColorStop(0, 'rgba(0,0,0,0.85)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const text = (script.miniatura.texto || script.gancho || script.titulo).toUpperCase();
  await document.fonts?.load('400 120px "Anton"').catch(() => {});
  let size = 150;
  ctx.textBaseline = 'alphabetic';
  const lines = () => {
    ctx.font = `400 ${size}px "Anton", Impact, sans-serif`;
    const out = []; let line = '';
    for (const w of text.split(/\s+/)) {
      const t = line ? `${line} ${w}` : w;
      if (ctx.measureText(t).width > W * 0.88 && line) { out.push(line); line = w; } else line = t;
    }
    if (line) out.push(line);
    return out;
  };
  let L = lines();
  while ((L.length > 2 || L.some((l) => ctx.measureText(l).width > W * 0.9)) && size > 70) { size -= 8; L = lines(); }
  L.forEach((l, i) => {
    const y = H - 48 - (L.length - 1 - i) * size * 1.02;
    ctx.lineJoin = 'round'; ctx.lineWidth = size * 0.12; ctx.strokeStyle = '#000';
    ctx.strokeText(l, 48, y);
    ctx.fillStyle = i === L.length - 1 ? '#FFE14D' : '#FFFFFF';
    ctx.fillText(l, 48, y);
  });
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.92));
}

// ---------- panel ----------
export function render(root) {
  let script = null;
  let busy = false;

  const topic = h('textarea', { rows: 3, placeholder: 'Tu idea en una frase. Ej.: "3 errores que cometen los que abren una cafetería en Huancayo"' });
  const extra = h('textarea', { rows: 2, placeholder: 'Opcional, pero recomendado: tu opinión, experiencia o dato local. Hace el video único (YouTube no monetiza contenido genérico).' });

  const styleChips = h('div', { class: 'chips small' });
  const drawStyles = () => styleChips.replaceChildren(...Object.entries(STYLES).map(([k, [l]]) => h('button', {
    type: 'button', class: `chip${k === opts.style ? ' on' : ''}`, onclick: () => { opts.style = k; drawStyles(); },
  }, l)));
  drawStyles();

  const formatSel = sel('Formato', Object.fromEntries(Object.entries(FORMATS).map(([k, [l]]) => [k, l])), opts.format, (v) => {
    opts.format = v; opts.style = FORMATS[v][2]; drawStyles();
  });

  // música: pistas de audio de la biblioteca
  const musicBox = h('div');
  const drawMusic = () => {
    const list = { auto: 'Generada automáticamente (según el formato)', '': 'Sin música' };
    for (const m of state.media.values()) if (m.type === 'audio' && m.source !== 'tts' && m.source !== 'sfx') list[m.id] = m.name;
    if (opts.music && !list[opts.music]) opts.music = 'auto';
    musicBox.replaceChildren(sel('Música de fondo', list, opts.music, (v) => { opts.music = v; }),
      h('p', { class: 'hint' }, 'La música generada se crea sin licencias con la duración del video. También puedes elegir una pista tuya de la biblioteca.'));
  };
  drawMusic();
  on((what) => { if (what === 'media') drawMusic(); });

  const pb = progressBar();
  const statusText = h('span');
  const status = h('div', { class: 'ai-status hidden' }, statusText, pb.el);
  const setStatus = (txt, p) => { status.classList.remove('hidden'); if (txt) statusText.textContent = txt; if (p != null) pb.set(p); };

  const scriptBox = h('div');
  const seoBox = h('div');

  // ---- voz: las voces online solo aparecen si la clave de Azure está configurada ----
  const voiceBox = h('div');
  const drawVoices = (online) => {
    const list = online ? VOICES : Object.fromEntries(Object.entries(VOICES).filter(([k]) => !k.startsWith('azure:')));
    if (!list[opts.voice]) opts.voice = Object.keys(list)[0];
    voiceBox.replaceChildren(sel('Voz', list, opts.voice, (v) => { opts.voice = v; }),
      online ? null : h('p', { class: 'hint' }, 'Para voces más naturales (Camila y Alex de Perú, y más) configura una clave gratuita de Azure Speech. Ver la documentación.'));
  };
  drawVoices(false);
  onlineEnabled().then(drawVoices);

  // ---- copiar estilo ----
  const refUrl = h('input', { type: 'text', class: 'text-in', placeholder: 'https://www.youtube.com/shorts/…' });
  const refText = h('textarea', { rows: 3, placeholder: 'O pega aquí la transcripción del video (en YouTube: ⋯ › Mostrar transcripción)' });
  const refFile = h('input', { type: 'file', accept: 'video/*,audio/*', class: 'hidden', onchange: (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) analyze({ file: f }); } });
  const refBox = h('div');
  const refStatus = h('p', { class: 'hint hidden' });
  const drawRef = () => {
    if (!styleRef) { refBox.replaceChildren(); return; }
    const r = styleRef;
    refBox.replaceChildren(h('div', { class: 'av-scene' },
      h('div', { class: 'av-scene-head' }, h('b', null, `Estilo: ${r.titulo.slice(0, 60)}`),
        h('button', { type: 'button', class: 'icon-btn sm', title: 'Quitar estilo', onclick: () => { styleRef = null; drawRef(); } }, icon('x', 14))),
      h('small', null, h('b', null, 'Fórmula: '), r.formula),
      h('small', { class: 'muted' }, h('b', null, 'Gancho: '), r.gancho),
      h('small', { class: 'muted' }, h('b', null, 'Estructura: '), r.estructura.join(' → ')),
      h('small', { class: 'muted' }, h('b', null, 'Cierre: '), r.cierre),
      h('small', { class: 'muted' }, 'Tu próximo guion seguirá esta fórmula con tu propio tema.')));
  };
  const refBtn = btn('Analizar estilo', { icon: 'search', cls: 'ghost full', onClick: () => analyze({}) });

  async function analyze({ file }) {
    if (busy) return;
    const url = refUrl.value.trim(), pasted = refText.value.trim();
    if (!file && !url && !pasted) { toast('Pega un enlace, una transcripción o sube el video de referencia', 'info'); return; }
    lock(true); refBtn.disabled = true;
    const say = (t) => { refStatus.textContent = t; refStatus.classList.remove('hidden'); };
    try {
      let info = { title: '', author: '', description: '', transcript: pasted, duration: 0 };
      if (file) {
        const segs = await transcribe(file, { onStatus: (t) => t && say(t) });
        info = { ...info, title: file.name, transcript: segs.map((x) => x.text).join(' '), duration: segs.at(-1)?.e || 0 };
      } else if (url && !pasted) {
        say('Leyendo el video de YouTube…');
        const r = await fetch(`/api/yt?url=${encodeURIComponent(url)}`);
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'No se pudo leer el video');
        info = { title: d.title, author: d.author, description: d.description, duration: d.duration, transcript: (d.transcript || []).map((x) => x.text).join(' ') };
        if (!info.transcript) toast('Ese video no tiene transcripción pública: analizo título y descripción. Para un análisis completo, pega la transcripción o sube el video.', 'info', 8000);
      }
      say('Analizando la fórmula del video…');
      styleRef = await analyzeStyle(info);
      drawRef();
      refStatus.classList.add('hidden');
      toast('Estilo listo. Ahora escribe tu idea y crea el video.', 'success');
    } catch (e) {
      console.error(e);
      toast(`No se pudo analizar: ${e.message}`, 'error', 7000);
      refStatus.classList.add('hidden');
    } finally { lock(false); refBtn.disabled = false; }
  }

  const fullBtn = btn('Crear video completo', { icon: 'wand', cls: 'primary full', onClick: () => run(true) });
  const scriptBtn = btn('Solo escribir el guion', { icon: 'type', cls: 'ghost full', onClick: () => run(false) });

  function lock(v) { busy = v; fullBtn.disabled = v; scriptBtn.disabled = v; scriptBox.querySelectorAll('button').forEach((b) => { b.disabled = v; }); }

  async function run(produceToo) {
    if (busy) return;
    const t = topic.value.trim();
    if (!t) { toast('Escribe la idea del video', 'info'); topic.focus(); return; }
    lock(true);
    try {
      setStatus('Escribiendo el guion con IA…', 0.05);
      script = await writeScript({ topic: t, extra: extra.value.trim() });
      drawScript();
      drawSeo();
      if (produceToo) await produce();
      else { toast('Guion listo. Revísalo y pulsa "Producir video".', 'success'); status.classList.add('hidden'); }
    } catch (e) {
      console.error(e);
      toast(`No se pudo crear: ${e.message}`, 'error', 7000);
      status.classList.add('hidden');
    } finally { lock(false); }
  }

  function drawScript() {
    if (!script) { scriptBox.replaceChildren(); return; }
    const total = script.escenas.reduce((a, s) => a + wordsOf(s.narracion).length, 0);
    const rows = script.escenas.map((s, i) => {
      const ta = h('textarea', { rows: 2, value: s.narracion, oninput: (e) => { s.narracion = e.target.value; } });
      const vi = h('input', { type: 'text', class: 'text-in', value: s.visual, placeholder: 'Imagen (en inglés)', oninput: (e) => { s.visual = e.target.value; } });
      return h('div', { class: 'av-scene' },
        h('div', { class: 'av-scene-head' }, h('b', null, i === 0 ? 'Gancho' : i === script.escenas.length - 1 ? 'Cierre' : `Escena ${i + 1}`),
          h('button', { type: 'button', class: 'icon-btn sm', title: 'Quitar escena', onclick: () => { script.escenas.splice(i, 1); drawScript(); } }, icon('x', 14))),
        ta, vi);
    });
    const hook = h('input', { type: 'text', class: 'text-in', value: script.gancho, placeholder: 'Texto grande del inicio', oninput: (e) => { script.gancho = e.target.value; } });
    scriptBox.replaceChildren(section(`Guion · ${script.escenas.length} escenas · ~${fmtDur(total / 2.4)}`,
      h('label', { class: 'mini-label' }, 'Texto en pantalla al inicio'), hook,
      ...rows,
      btn('Añadir escena', { icon: 'plus', cls: 'ghost sm', onClick: () => { script.escenas.splice(script.escenas.length - 1, 0, { narracion: '', visual: '', enfasis: '' }); drawScript(); } }),
      btn('Producir video con este guion', { icon: 'film', cls: 'primary full', onClick: async () => {
        if (busy) return; lock(true);
        try { script.escenas = script.escenas.filter((s) => s.narracion.trim()); await produce(); } catch (e) { console.error(e); toast(`Error: ${e.message}`, 'error', 7000); status.classList.add('hidden'); } finally { lock(false); }
      } })));
  }

  async function produce() {
    const sc = script.escenas;
    const n = sc.length;
    // 1) voces (en el worker) e imágenes (en red) en paralelo
    const voices = new Array(n);
    const images = new Array(n);
    let vDone = 0, iDone = 0;
    const report = () => setStatus(`Voz ${vDone}/${n} · Imágenes ${iDone}/${n}…`, 0.08 + 0.85 * ((vDone + iDone) / (2 * n)));
    setStatus('Generando la voz…', 0.08);

    // el formato se aplica antes de generar imágenes para que salgan con la proporción correcta
    if (state.project.aspect !== opts.aspect) { checkpoint(); setAspect(opts.aspect); emit('aspect'); changed(); }

    let voiceKey = opts.voice;
    const dl = downloadTracker((p) => { if (!vDone) setStatus(`Descargando voz natural… ${Math.round(p * 100)}%`, 0.08 * p); });
    const voiceTask = (async () => {
      for (let i = 0; i < n; i++) {
        try {
          voices[i] = await synth(sc[i].narracion, voiceKey, opts.rate, dl);
        } catch (e) {
          if (voiceKey.startsWith('azure')) {
            console.warn('La voz online falló, se usa la voz sin internet', e);
            toast(`Voz online no disponible (${e.message}); sigo con la voz sin internet.`, 'info', 7000);
            voiceKey = /Neural$/.test(voiceKey) && /(Alex|Jorge|Gonzalo|Tomas|Alvaro)/.test(voiceKey) ? 'kokoro:em_alex' : 'kokoro:ef_dora';
            i--; continue;
          }
          if (voiceKey.startsWith('kokoro')) {
            console.warn('Kokoro falló, se usa la voz básica', e);
            toast('La voz natural no cargó en este navegador; uso la voz básica.', 'info', 6000);
            voiceKey = 'mms:Xenova/mms-tts-spa';
            i--; continue;
          }
          throw e;
        }
        vDone++; report();
      }
    })();

    const seed = Math.floor(Math.random() * 1e6);
    const styleSuffix = [STYLES[opts.style]?.[1], script.estilo].filter(Boolean).join(', ');
    const queue = sc.map((s, i) => async () => {
      const prompt = [s.visual || s.narracion, styleSuffix, 'no text, no watermark'].filter(Boolean).join(', ');
      try {
        const blob = await fetchImage(imageUrl(prompt, seed + i));
        images[i] = await importFile(new File([blob], `escena-${i + 1}.jpg`, { type: blob.type || 'image/jpeg' }), { name: `Escena ${i + 1}`, source: 'ai' });
      } catch { images[i] = null; }
      iDone++; report();
    });
    const imageTask = Promise.all([0, 1, 2].map(async () => { while (queue.length) await queue.shift()(); }));
    await Promise.all([voiceTask, imageTask]);

    if (!images.some(Boolean)) throw new Error('El generador de imágenes está saturado. Intenta de nuevo en un minuto.');
    // escenas sin imagen: reutiliza la más cercana
    for (let i = 0; i < n; i++) if (!images[i]) images[i] = images.slice(0, i).reverse().find(Boolean) || images.find(Boolean);

    // 2) efectos de sonido
    setStatus('Armando la edición…', 0.95);
    const sfx = {};
    for (const k of [opts.whoosh && 'whoosh', opts.ding && 'ding'].filter(Boolean)) {
      sfx[k] = await importFile(new File([await synthSfx(k)], `${k}.wav`, { type: 'audio/wav' }), { name: `Efecto · ${k}`, source: 'sfx' });
    }

    // 3) armado en la línea de tiempo
    checkpoint();
    const p = state.project;
    const W = p.width, H = p.height;
    const wasEmpty = projectDuration() <= 0;
    const t0 = wasEmpty ? 0 : projectDuration();
    if (wasEmpty) p.name = script.titulo.slice(0, 80);
    if (opts.karaoke) Object.assign(p.subtitleStyle, KARAOKE_STYLE, { size: Math.round(Math.min(W, H) * (W < H ? 0.085 : 0.07)) });

    const vt = insertTrack(newTrack('visual'));
    const tt = newTrack('visual');
    insertTrack(tt, p.tracks.indexOf(vt));
    const voTrack = insertTrack(newTrack('audio'));
    const fxTrack = Object.keys(sfx).length ? insertTrack(newTrack('audio')) : null;

    const fx = [];
    const motions = opts.punch ? ['punch-in', 'zoom-in', 'punch-in', 'pan-right', 'punch-in', 'zoom-out', 'punch-in', 'pan-left'] : ['zoom-in', 'pan-right', 'zoom-out', 'pan-left'];
    let t = t0, first = null;
    sc.forEach((s, i) => {
      const vm = voices[i];
      const vd = vm?.duration || 3;
      const dur = Math.max(1.6, vd + 0.12);
      const im = images[i];
      const it = makeMediaItem(im, { start: t, duration: dur });
      const k = Math.max(W / im.width, H / im.height);
      Object.assign(it, { x: W / 2, y: H / 2, w: im.width * k, h: im.height * k });
      it.anim = { in: i === 0 ? 'fade' : 'none', out: 'none', inDur: 0.3, outDur: 0.3, motion: motions[i % motions.length] };
      vt.items.push(it);
      first ||= it;
      if (vm) {
        const va = makeMediaItem(vm, { start: t + 0.05 });
        voTrack.items.push(va);
      }
      // subtítulos cortos repartidos según la longitud de cada fragmento
      const chunks = chunkWords(s.narracion, opts.karaoke ? 3 : 6);
      const totalChars = chunks.reduce((a, c) => a + c.length + 1, 0) || 1;
      // mientras el texto grande del gancho está en pantalla no se muestran subtítulos (evita texto doble)
      const hookEnd = i === 0 && script.gancho ? t0 + Math.min(3, dur) : -1;
      let st = t + 0.05;
      for (const c of chunks) {
        const d = Math.max(0.35, (vd * (c.length + 1)) / totalChars);
        if (st + d * 0.5 > hookEnd) placeItem(defaultSubtitle(c, Math.max(st, hookEnd), Math.min(d, t + dur - st)), {});
        st += d;
      }
      // destello blanco en cada corte
      if (opts.flash && i > 0) fx.push(defaultShape('rect', { start: t, duration: 0.22, x: W / 2, y: H / 2, w: W, h: H, fill: '#FFFFFF', opacity: 0.85, anim: { in: 'none', out: 'fade', inDur: 0, outDur: 0.2, motion: 'none' } }));
      if (sfx.whoosh && i > 0) fxTrack.items.push(makeMediaItem(sfx.whoosh, { start: Math.max(0, t - 0.3), volume: 0.28 }));
      if (sfx.ding && i === n - 1) fxTrack.items.push(makeMediaItem(sfx.ding, { start: t + 0.1, volume: 0.32 }));
      t += dur;
    });
    const total = t - t0;

    // texto grande del gancho
    if (script.gancho) {
      tt.items.push(defaultText({
        text: script.gancho, start: t0, duration: Math.min(3, vt.items[0]?.duration || 3), x: W / 2, y: H * (W < H ? 0.2 : 0.16), w: Math.round(W * 0.86),
        font: 'Anton', bold: false, uppercase: true, size: Math.round(Math.min(W, H) * 0.1), color: '#FFFFFF',
        stroke: { color: '#000000', width: Math.round(Math.min(W, H) * 0.008) + 4 },
        anim: { in: 'bounce', out: 'fade', inDur: 0.55, outDur: 0.3, motion: 'zoom-in' },
      }));
    }
    for (const f of fx) tt.items.push(f);
    if (opts.progressBar) tt.items.push(defaultShape('progress', { start: t0, duration: total, fill: '#FFE14D' }));
    if (!tt.items.length) p.tracks.splice(p.tracks.indexOf(tt), 1);
    if (fxTrack && !fxTrack.items.length) p.tracks.splice(p.tracks.indexOf(fxTrack), 1);

    // música: generada automáticamente o una pista de la biblioteca, en bucle y baja debajo de la voz
    let mm = opts.music && opts.music !== 'auto' && state.media.get(opts.music);
    if (opts.music === 'auto') {
      setStatus('Componiendo la música de fondo…', 0.97);
      try { mm = (await addGeneratedMusic(FORMAT_MOOD[opts.format] || 'lofi', { duration: total + 1 })).media; } catch (e) { console.warn('Música no generada', e); }
    }
    if (mm?.duration) {
      const mt = insertTrack(newTrack('audio'));
      let mStart = t0;
      while (mStart < t - 0.05) {
        const d = Math.min(mm.duration, t - mStart);
        mt.items.push(makeMediaItem(mm, { start: mStart, duration: d, volume: opts.musicVol / 100, fadeIn: mStart === t0 ? 0.8 : 0, fadeOut: 0 }));
        mStart += d;
      }
      const last = mt.items[mt.items.length - 1];
      last.fadeOut = Math.min(1.5, last.duration / 2);
    }

    changed();
    if (first) select(first.id);
    seek?.(t0);
    setStatus('¡Listo!', 1);
    setTimeout(() => status.classList.add('hidden'), 1200);
    toast(`Video creado: ${n} escenas · ${fmtDur(total)}. Revisa y exporta.`, 'success', 5000);
  }

  function drawSeo() {
    if (!script) { seoBox.replaceChildren(); return; }
    const s = script.seo;
    const thumbBox = h('div', { class: 'av-thumb' });
    const thumbBtn = btn('Generar miniatura (1280×720)', { icon: 'image', cls: 'ghost full', onClick: async () => {
      thumbBtn.disabled = true;
      thumbBox.replaceChildren(h('p', { class: 'hint' }, 'Generando miniatura…'));
      try {
        const blob = await makeThumbnail(script);
        const url = URL.createObjectURL(blob);
        thumbBox.replaceChildren(h('img', { src: url, alt: 'Miniatura' }),
          btn('Descargar miniatura', { icon: 'download', cls: 'primary sm', onClick: () => downloadBlob(blob, 'miniatura.jpg') }));
      } catch (e) {
        thumbBox.replaceChildren(h('p', { class: 'hint' }, 'El generador está saturado, intenta otra vez.'));
      } finally { thumbBtn.disabled = false; }
    } });
    const desc = [s.descripcion, s.hashtags.join(' ')].filter(Boolean).join('\n\n');
    seoBox.replaceChildren(section('Paquete para YouTube',
      h('label', { class: 'mini-label' }, 'Títulos (elige uno)'),
      h('div', { class: 'av-list' }, s.titulos.map((x) => h('button', { type: 'button', class: 'av-copy', title: 'Copiar', onclick: () => copy(x) }, h('span', null, x), icon('copy', 14)))),
      h('label', { class: 'mini-label' }, 'Descripción'),
      h('textarea', { rows: 6, value: desc }),
      btn('Copiar descripción', { icon: 'copy', cls: 'ghost sm', onClick: () => copy(desc) }),
      h('label', { class: 'mini-label' }, 'Etiquetas'),
      h('textarea', { rows: 2, value: s.etiquetas.join(', ') }),
      btn('Copiar etiquetas', { icon: 'copy', cls: 'ghost sm', onClick: () => copy(s.etiquetas.join(', ')) }),
      thumbBtn, thumbBox,
      h('p', { class: 'hint' }, 'Al subir, si el video muestra personas o lugares realistas creados con IA, marca "Contenido alterado o sintético" en YouTube Studio.')));
  }

  root.append(
    section('Copiar estilo de un video (opcional)',
      h('p', { class: 'hint' }, 'Pega un video que te guste. La IA saca su fórmula (gancho, estructura, ritmo, cierre) y tu video la usa con tu propio tema. No copia el contenido.'),
      refUrl, refText,
      h('div', { class: 'btn-row' }, refBtn, btn('Subir video', { icon: 'upload', cls: 'ghost', onClick: () => refFile.click() })),
      refFile, refStatus, refBox),
    section('Idea → Video',
      h('p', { class: 'hint' }, 'Escribe una idea y la IA arma el guion, la voz, las imágenes, los subtítulos y la edición. Luego lo ajustas como cualquier proyecto.'),
      topic,
      h('label', { class: 'mini-label' }, 'Tu aporte'), extra,
      formatSel,
      sel('Duración', DURATIONS, String(opts.duration), (v) => { opts.duration = +v; }),
      sel('Pantalla', { '9:16': 'Vertical 9:16 (Shorts, Reels, TikTok)', '16:9': 'Horizontal 16:9 (YouTube)' }, opts.aspect, (v) => { opts.aspect = v; }),
      h('label', { class: 'mini-label' }, 'Estilo de imagen'), styleChips),
    section('Voz y edición',
      voiceBox,
      slider('Velocidad de la voz', { min: 0.8, max: 1.3, step: 0.02, value: opts.rate, fmt: (v) => `${v}×`, onInput: (v) => { opts.rate = v; } }),
      toggle('Subtítulos karaoke (palabra resaltada)', opts.karaoke, (v) => { opts.karaoke = v; }),
      toggle('Zoom con golpe en las escenas', opts.punch, (v) => { opts.punch = v; }),
      toggle('Whoosh en cada corte', opts.whoosh, (v) => { opts.whoosh = v; }),
      toggle('Ding en el cierre', opts.ding, (v) => { opts.ding = v; }),
      toggle('Destello en cada corte', opts.flash, (v) => { opts.flash = v; }),
      toggle('Barra de progreso', opts.progressBar, (v) => { opts.progressBar = v; }),
      musicBox,
      slider('Volumen de la música', { min: 0, max: 60, value: opts.musicVol, unit: '%', onInput: (v) => { opts.musicVol = v; } })),
    section(null, fullBtn, scriptBtn, status),
    scriptBox,
    seoBox,
    h('p', { class: 'credit' }, 'Guion: IA gratuita de Pollinations · Imágenes: Pollinations · Voz: Kokoro / MMS en tu navegador.'));
}
