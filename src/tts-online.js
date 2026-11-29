// Voces neuronales de Azure AI Speech a través de /api/tts (requiere la clave en Vercel).
export const ONLINE_VOICES = {
  'azure:es-PE-CamilaNeural': 'Camila · Perú (mujer)',
  'azure:es-PE-AlexNeural': 'Alex · Perú (hombre)',
  'azure:es-MX-DaliaNeural': 'Dalia · México (mujer)',
  'azure:es-MX-JorgeNeural': 'Jorge · México (hombre)',
  'azure:es-CO-SalomeNeural': 'Salomé · Colombia (mujer)',
  'azure:es-CO-GonzaloNeural': 'Gonzalo · Colombia (hombre)',
  'azure:es-AR-ElenaNeural': 'Elena · Argentina (mujer)',
  'azure:es-AR-TomasNeural': 'Tomás · Argentina (hombre)',
  'azure:es-US-PalomaNeural': 'Paloma · EE. UU. (mujer)',
  'azure:es-ES-AlvaroNeural': 'Álvaro · España (hombre)',
};

let enabled = null;
export async function onlineEnabled() {
  if (enabled == null) {
    try { enabled = !!(await (await fetch('/api/tts')).json()).enabled; } catch { enabled = false; }
  }
  return enabled;
}

// Devuelve un Blob MP3.
export async function synthOnline(text, voice, rate = 1) {
  const r = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice: voice.replace(/^azure:/, ''), rate }),
  });
  if (!r.ok) {
    const d = await r.json().catch(() => ({}));
    throw new Error(d.error || `Voz online no disponible (${r.status})`);
  }
  return r.blob();
}
