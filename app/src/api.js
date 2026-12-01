// Calls to the Constancia server. Default server = the page's own origin; override with ?server=URL.
export const SERVER = (new URLSearchParams(location.search).get('server') || location.origin).replace(/\/$/, '');

async function call(path, { method = 'GET', body, timeoutMs = 15000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(SERVER + path, {
      method, signal: ctrl.signal, cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || res.statusText), { status: res.status });
    return data;
  } finally {
    clearTimeout(timer);
  }
}

export const health = () => call('/health', { timeoutMs: 4000 });
export const getAdvocateKey = () => call('/advocate-key');
export const putAdvocateKey = (key) => call('/advocate-key', { method: 'PUT', body: key });
export const postReport = (envelope) => call('/reports', { method: 'POST', body: envelope });
export const listReports = () => call('/reports');
export const extract = (text, kind, lang, now) =>
  call('/extract', { method: 'POST', body: { text, kind, lang, now }, timeoutMs: 300000 });

// Audio is sent as-is (webm/ogg/mp4 from MediaRecorder); the server turns it into text and forgets it.
export async function transcribe(blob, lang) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 180000);
  try {
    const res = await fetch(`${SERVER}/transcribe?lang=${encodeURIComponent(lang)}`, {
      method: 'POST', body: blob, signal: ctrl.signal, cache: 'no-store',
      headers: { 'Content-Type': blob.type || 'application/octet-stream' },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data;
  } finally {
    clearTimeout(timer);
  }
}
