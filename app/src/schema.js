// Report schema v1 (SPEC section 6.1). Pure functions; run in the browser and in node --test.

export const KINDS = ['incident', 'product_issue'];
export const TECHNOLOGIES = ['brain_device', 'ai_system', 'wearable', 'app', 'other'];
export const DATA_TYPES = ['brain', 'health', 'face', 'voice', 'location', 'behaviour', 'other'];
export const HARMS = ['privacy', 'consent', 'discrimination', 'denied_service',
  'pay_to_access_own_data', 'inferred', 'safety', 'other'];
export const LANGS = ['en-US', 'es-CL'];
export const COUNTRIES = ['CL', 'AR', 'BO', 'BR', 'CO', 'EC', 'MX', 'PE', 'UY', 'VE', 'ES', 'US'];
export const SOURCES = ['reporter', 'ai_confirmed', 'ai_edited'];

// Fields the reporter fills, in form order (used for the consent summary and fields_source).
export const FORM_FIELDS = ['kind', 'technology', 'technology_other', 'company', 'product',
  'data_involved', 'harm', 'harm_other', 'happened_on', 'happened_on_uncertain', 'country',
  'story', 'evidence'];
// Locale key for each field's label.
export const FIELD_LABEL = {
  kind: 'f_kind', technology: 'f_technology', technology_other: 'f_technology_other', company: 'f_company',
  product: 'f_product', data_involved: 'f_data', harm: 'f_harm', harm_other: 'f_harm_other', happened_on: 'f_date',
  happened_on_uncertain: 'date_uncertain', country: 'f_country', story: 'f_story', evidence: 'f_evidence',
};
export const REQUIRED = ['kind', 'technology', 'harm', 'story'];

const KEYS = ['id', 'schema_version', 'created_at', 'lang', ...FORM_FIELDS, 'contact', 'fields_source'];
export const ID_RE = /^R-[2-9A-HJ-NP-Z]{4,8}$/;
const ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function newReportId(len = 4) {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(len));
  return 'R-' + [...bytes].map((b) => ID_ALPHABET[b % ID_ALPHABET.length]).join('');
}

export function emptyReport(kind, lang) {
  return {
    id: '', schema_version: 1, created_at: '', lang, kind,
    technology: '', technology_other: '', company: '', product: '',
    data_involved: [], harm: [], harm_other: '',
    happened_on: '', happened_on_uncertain: false, country: '',
    story: '', evidence: [], contact: null, fields_source: {},
  };
}

export function isFilled(report, field) {
  const v = report[field];
  if (Array.isArray(v)) return field === 'evidence' ? v.some((e) => e.url || e.note) : v.length > 0;
  if (typeof v === 'boolean') return v;
  return typeof v === 'string' ? v.trim() !== '' : v != null;
}

export function filledFields(report) {
  return FORM_FIELDS.filter((f) => isFilled(report, f));
}

export function missingRequired(report) {
  return REQUIRED.filter((f) => !isFilled(report, f));
}

// Local time with offset, e.g. 2026-12-02T14:03:00-03:00
export function isoLocal(d = new Date()) {
  const pad = (n) => String(Math.abs(Math.trunc(n))).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:` +
    `${pad(d.getMinutes())}:${pad(d.getSeconds())}${off >= 0 ? '+' : '-'}${pad(off / 60)}:${pad(off % 60)}`;
}

const isStr = (v, max = 10000) => typeof v === 'string' && v.length <= max;
const subset = (arr, allowed) => Array.isArray(arr) && arr.every((x) => allowed.includes(x)) &&
  new Set(arr).size === arr.length;

// Validate a complete report (after decrypting, before sending). Returns a list of errors.
export function validateReport(r) {
  const errors = [];
  const bad = (m) => errors.push(m);
  if (!r || typeof r !== 'object' || Array.isArray(r)) return ['not an object'];
  for (const k of Object.keys(r)) if (!KEYS.includes(k)) bad(`unknown field: ${k}`);
  for (const k of KEYS) if (!(k in r)) bad(`missing field: ${k}`);
  if (errors.length) return errors;
  if (!ID_RE.test(r.id)) bad('id');
  if (r.schema_version !== 1) bad('schema_version');
  if (!isStr(r.created_at, 40) || Number.isNaN(Date.parse(r.created_at))) bad('created_at');
  if (!LANGS.includes(r.lang)) bad('lang');
  if (!KINDS.includes(r.kind)) bad('kind');
  if (!TECHNOLOGIES.includes(r.technology)) bad('technology');
  for (const k of ['technology_other', 'company', 'product', 'harm_other']) if (!isStr(r[k], 200)) bad(k);
  if (!subset(r.data_involved, DATA_TYPES)) bad('data_involved');
  if (!subset(r.harm, HARMS) || r.harm.length === 0) bad('harm');
  if (!(r.happened_on === '' || /^\d{4}-\d{2}-\d{2}$/.test(r.happened_on))) bad('happened_on');
  if (typeof r.happened_on_uncertain !== 'boolean') bad('happened_on_uncertain');
  if (!(r.country === '' || /^[A-Z]{2}$/.test(r.country))) bad('country');
  if (!isStr(r.story, 8000) || !r.story.trim()) bad('story');
  if (!Array.isArray(r.evidence) || r.evidence.length > 20 ||
    !r.evidence.every((e) => e && isStr(e.url, 2000) && isStr(e.note, 500) && Object.keys(e).length === 2)) bad('evidence');
  if (!(r.contact === null || isStr(r.contact, 200))) bad('contact');
  if (!r.fields_source || typeof r.fields_source !== 'object' ||
    !Object.entries(r.fields_source).every(([k, v]) => FORM_FIELDS.includes(k) && SOURCES.includes(v))) bad('fields_source');
  return errors;
}
