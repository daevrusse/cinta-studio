// Fonetizador de español latinoamericano (texto → IPA) para la voz Kokoro.
// El español se escribe casi como se pronuncia, así que unas reglas bastan:
// seseo (c/z = s), yeísmo (ll = y), alófonos suaves β ð ɣ entre vocales y acento según las reglas ortográficas.

const UNITS = ['0', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince',
  'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco',
  'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve'];
const TENS = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
const HUNDREDS = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos'];

function below1000(n) {
  if (n === 0) return '';
  if (n === 100) return 'cien';
  const c = Math.floor(n / 100), r = n % 100;
  const parts = [];
  if (c) parts.push(HUNDREDS[c]);
  if (r) {
    if (r < 30) parts.push(UNITS[r]);
    else { const t = Math.floor(r / 10), u = r % 10; parts.push(u ? `${TENS[t]} y ${UNITS[u]}` : TENS[t]); }
  }
  return parts.join(' ');
}

export function numberToWords(n) {
  n = Math.floor(Math.abs(n));
  if (n === 0) return 'cero';
  if (n >= 1e9) return String(n).split('').map((d) => (d === '0' ? 'cero' : UNITS[+d])).join(' ');
  const millions = Math.floor(n / 1e6), thousands = Math.floor((n % 1e6) / 1000), rest = n % 1000;
  const out = [];
  if (millions) out.push(millions === 1 ? 'un millón' : `${below1000(millions).replace(/uno$/, 'un')} millones`);
  if (thousands) out.push(thousands === 1 ? 'mil' : `${below1000(thousands).replace(/uno$/, 'un')} mil`);
  if (rest) out.push(below1000(rest));
  return out.join(' ');
}

function normalize(text) {
  return String(text)
    .replace(/S\/\s?(\d+)/g, '$1 soles')
    .replace(/\$\s?(\d+)/g, '$1 dólares')
    .replace(/(\d+)\s?%/g, '$1 por ciento')
    .replace(/(\d+)[.,](\d+)/g, (_, a, b) => `${a} punto ${b}`)
    .replace(/\d+/g, (d) => ` ${numberToWords(+d)} `)
    .replace(/&/g, ' y ')
    .toLowerCase();
}

const VOWELS = 'aeiouáéíóúü';
const STRONG = 'aeoáéó';
const ACCENTED = 'áéíóú';
const isV = (c) => VOWELS.includes(c);
const INSEP = new Set(['pl', 'bl', 'fl', 'cl', 'kl', 'gl', 'pr', 'br', 'fr', 'cr', 'kr', 'gr', 'tr', 'dr']);
const UNSTRESSED = new Set(['el', 'la', 'los', 'las', 'lo', 'le', 'les', 'de', 'del', 'al', 'en', 'y', 'e', 'o', 'u', 'a', 'que', 'se', 'te', 'me', 'nos',
  'mi', 'mis', 'tu', 'tus', 'su', 'sus', 'un', 'una', 'unos', 'unas', 'con', 'por', 'sin', 'para', 'pero', 'si', 'ni', 'como', 'cuando', 'donde']);

// Divide la palabra en unidades gráficas (dígrafos incluidos).
function units(word) {
  const out = [];
  for (let i = 0; i < word.length; i++) {
    const c = word[i], n = word[i + 1], n2 = word[i + 2];
    if (c === 'c' && n === 'h') { out.push('ch'); i++; continue; }
    if (c === 'l' && n === 'l') { out.push('ll'); i++; continue; }
    if (c === 'r' && n === 'r') { out.push('rr'); i++; continue; }
    if (c === 'q' && n === 'u') { out.push('k'); i++; continue; }
    if (c === 'g' && n === 'u' && n2 && 'eiéí'.includes(n2)) { out.push('G'); i++; continue; }
    if (c === 'g' && n === 'ü') { out.push('G'); continue; }
    if (c === 'y' && (i === word.length - 1 || !isV(n || ''))) { out.push(i === 0 && n ? 'Y' : 'i'); continue; }
    out.push(c);
  }
  return out;
}

const isVU = (u) => u.length === 1 && isV(u);

function syllabify(us) {
  // núcleos: grupos de vocales, separando hiatos
  const groups = []; // {start, end} índices de vocales
  for (let i = 0; i < us.length; i++) {
    if (!isVU(us[i])) continue;
    const last = groups[groups.length - 1];
    if (last && last.end === i - 1) {
      const a = us[i - 1], b = us[i];
      const hiatus = (STRONG.includes(a) && STRONG.includes(b)) || 'íú'.includes(a) || 'íú'.includes(b);
      if (!hiatus) { last.end = i; continue; }
    }
    groups.push({ start: i, end: i });
  }
  if (!groups.length) return [us];
  const cuts = [];
  for (let g = 0; g < groups.length - 1; g++) {
    const a = groups[g].end + 1, b = groups[g + 1].start; // consonantes en [a, b)
    const cons = us.slice(a, b);
    let k; // cuántas consonantes van a la siguiente sílaba
    if (cons.length <= 1) k = cons.length;
    else if (cons.length === 2) k = INSEP.has(cons.join('')) ? 2 : 1;
    else if (cons.length === 3) k = INSEP.has(cons.slice(1).join('')) ? 2 : 1;
    else k = 2;
    cuts.push(b - k);
  }
  const syl = [];
  let s = 0;
  for (const c of cuts) { syl.push(us.slice(s, c)); s = c; }
  syl.push(us.slice(s));
  return syl;
}

function stressIndex(word, syl) {
  if (syl.length === 1) return UNSTRESSED.has(word) ? -1 : 0;
  for (let i = 0; i < syl.length; i++) if (syl[i].some((u) => ACCENTED.includes(u))) return i;
  return /[aeiouns]$/.test(word) ? syl.length - 2 : syl.length - 1;
}

function wordToIpa(word, prevEnd) {
  const us = units(word);
  const syl = syllabify(us);
  const st = stressIndex(word, syl);
  const flat = syl.flat();
  let out = '';
  let idx = 0;
  syl.forEach((s, si) => {
    if (si === st && (syl.length > 1 || st === 0)) out += 'ˈ';
    const vs = s.map((u, k) => (isVU(u) ? k : -1)).filter((k) => k >= 0);
    let nucleus = vs.find((k) => ACCENTED.includes(s[k]));
    if (nucleus == null) nucleus = vs.find((k) => STRONG.includes(s[k]));
    if (nucleus == null) nucleus = vs[vs.length - 1];
    for (let j = 0; j < s.length; j++, idx++) {
      const u = s[j];
      const prev = idx > 0 ? flat[idx - 1] : prevEnd;
      const next = flat[idx + 1] || '';
      const afterPause = idx === 0 && !prevEnd;
      const plain = u.normalize('NFD').replace(/[́̈]/g, '');
      if (isVU(u)) {
        // diptongo: la vocal que no es núcleo de la sílaba se vuelve semivocal (j / w)
        if (j !== nucleus && 'iuü'.includes(u)) { out += u === 'i' ? 'j' : 'w'; continue; }
        out += plain;
        continue;
      }
      switch (u) {
        case 'b': case 'v': out += afterPause || 'mn'.includes(prev || '') ? 'b' : 'β'; break;
        case 'd': out += afterPause || 'nl'.includes(prev || '') ? 'd' : 'ð'; break;
        case 'g': out += 'eiéí'.includes(next) ? 'x' : (afterPause || prev === 'n' ? 'g' : 'ɣ'); break;
        case 'G': out += afterPause || prev === 'n' ? 'g' : 'ɣ'; break;
        case 'c': out += 'eiéí'.includes(next) ? 's' : 'k'; break;
        case 'z': case 's': out += 's'; break;
        case 'ch': out += 'tʃ'; break;
        case 'll': case 'Y': case 'y': out += 'ʝ'; break;
        case 'h': break;
        case 'j': out += 'x'; break;
        case 'ñ': out += 'ɲ'; break;
        case 'rr': out += 'r'; break;
        case 'r': out += afterPause || idx === 0 || 'nls'.includes(prev || '') ? 'r' : 'ɾ'; break;
        case 'x': out += 'ks'; break;
        case 'w': out += 'w'; break;
        case 'k': out += 'k'; break;
        case 'n': out += next && 'bvpm'.includes(next) ? 'm' : 'n'; break;
        default: if (/[a-z]/.test(plain)) out += plain;
      }
    }
  });
  return out;
}

// Convierte una frase en fonemas IPA conservando la puntuación (ayuda a la entonación).
export function spanishToIpa(text) {
  const tokens = normalize(text).match(/[a-záéíóúüñ]+|[.,!?;:¿¡…—-]/g) || [];
  const out = [];
  let prevEnd = ''; // última letra de la palabra anterior ('' tras pausa)
  for (const t of tokens) {
    if (/^[a-záéíóúüñ]+$/.test(t)) {
      out.push(wordToIpa(t, prevEnd));
      prevEnd = t[t.length - 1];
    } else {
      const p = t === '¿' || t === '¡' ? '' : t === '…' ? '…' : t === '—' || t === '-' ? ',' : t;
      if (p && out.length) out[out.length - 1] += p;
      prevEnd = '';
    }
  }
  return out.join(' ');
}
