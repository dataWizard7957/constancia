// Reporter screens (SPEC 5.1): home, tell us, check the form, consent, receipt.
import * as api from './api.js';
import * as db from './db.js';
import { encryptReport, fingerprint, importPublicKey } from './crypto.js';
import { h, rich } from './dom.js';
import { findPersonal, hideDetails } from './redact.js';
import { fmtDateTime, lang, t } from './i18n.js';
import {
  COUNTRIES, DATA_TYPES, FIELD_LABEL, HARMS, KINDS, TECHNOLOGIES,
  emptyReport, filledFields, isoLocal, missingRequired, newReportId, validateReport,
} from './schema.js';

const state = { screen: 'home', draft: null, health: null, error: '', busy: false, key: null, fp: '', sent: null };
let rerender = () => {};
let saveChain = Promise.resolve();

export async function initReporter(render) {
  rerender = render;
  state.draft = (await db.get('draft')) || null;
  refreshHealth();
}

function refreshHealth() {
  api.health().then((hl) => { state.health = hl; }).catch(() => { state.health = null; })
    .finally(() => { if (state.screen === 'tell') rerender(); });
}

function go(screen) {
  if (voice.recorder) { voice.recorder.onstop = null; stopRecording(); }
  voice.asking = false;
  state.screen = screen;
  state.error = '';
  window.scrollTo(0, 0);
  rerender();
}

// Save on every change (no debounce): a closed tab or lost battery must not lose the draft.
// Writes are chained so they land in order.
function saveDraft() {
  const snapshot = structuredClone(state.draft);
  saveChain = saveChain.then(() => db.set('draft', snapshot)).catch(() => {});
}

const R = () => state.draft.report;
const ai = (f) => state.draft.ai[f];
const pending = (f) => ai(f)?.status === 'pending';
const pendingCount = () => Object.values(state.draft.ai).filter((a) => a.status === 'pending').length;

export function renderReporter() {
  if (state.screen !== 'home' && !state.draft) state.screen = 'home';
  return ({ home, tell, check, consent, receipt })[state.screen]();
}

// --- S1 Home -----------------------------------------------------------------

function startDraft(kind) {
  if (state.draft?.report.story.trim() && !state.draft.sent_id && !confirm(t('replace_draft'))) return;
  state.draft = { report: emptyReport(kind, lang), ai: {}, ai_removed: 0, contact_on: false, contact: '' };
  saveDraft();
  refreshHealth();
  go('tell');
}

function home() {
  return h('main', { class: 'screen home' },
    h('h1', {}, t('app_name')),
    h('p', { class: 'slogan' }, t('slogan')),
    h('p', { class: 'lead' }, t('tagline')),
    h('button', { class: 'big primary', id: 'start-incident', onclick: () => startDraft('incident') }, t('start_incident')),
    h('button', { class: 'big primary', id: 'start-product', onclick: () => startDraft('product_issue') }, t('start_product')),
    state.draft && !state.draft.sent_id && h('button', { class: 'big', id: 'continue-draft', onclick: () => go('check') }, t('continue_draft')),
    h('p', { class: 'privacy-note' }, t('home_privacy')));
}

// --- S2 Tell us --------------------------------------------------------------

async function fillWithAI() {
  state.busy = true;
  state.error = '';
  rerender();
  try {
    const res = await api.extract(R().story, R().kind, lang, isoLocal());
    applySuggestions(res.suggestions || {});
    state.draft.ai_removed = res.removed || 0;
    state.busy = false;
    saveDraft();
    go('check');
  } catch {
    state.busy = false;
    state.error = t('ai_failed');
    rerender();
  }
}

function applySuggestions(sug) {
  state.draft.ai = {};
  for (const [field, { value, evidence }] of Object.entries(sug)) {
    if (field === 'happened_on_uncertain' || !(field in R())) continue;
    R()[field] = value;
    state.draft.ai[field] = { value, evidence, status: 'pending' };
  }
  if (sug.happened_on && sug.happened_on_uncertain) {
    R().happened_on_uncertain = sug.happened_on_uncertain.value;
    state.draft.ai.happened_on.uncertain = true;
  }
}

// --- Voice: in-app microphone -> Whisper on the Constancia server ------------------
// Nothing is recorded or sent until the reporter agrees (once per draft). Audio is kept
// in memory only and discarded after it becomes text. The text goes into the story box,
// where the reporter can read and fix it.
const MAX_RECORD_MS = 120000;
const voice = { asking: false, recorder: null, stream: null, chunks: [], started: 0, timer: null, working: false };

function micClick() {
  if (voice.recorder) return stopRecording();
  if (!state.draft.voice_ok) { voice.asking = true; return rerender(); }
  startRecording();
}

async function startRecording() {
  state.error = '';
  try {
    voice.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    state.error = t('voice_no_mic');
    return rerender();
  }
  voice.chunks = [];
  voice.recorder = new MediaRecorder(voice.stream);
  voice.recorder.ondataavailable = (e) => { if (e.data.size) voice.chunks.push(e.data); };
  voice.recorder.onstop = sendRecording;
  voice.recorder.start();
  voice.started = Date.now();
  voice.timer = setInterval(() => {
    const ms = Date.now() - voice.started;
    if (ms >= MAX_RECORD_MS) stopRecording();
    const b = document.getElementById('mic');
    if (b) b.textContent = t('mic_stop', { s: Math.floor(ms / 1000) });
  }, 500);
  rerender();
}

function stopRecording() {
  clearInterval(voice.timer);
  const rec = voice.recorder;
  voice.recorder = null;
  if (rec && rec.state !== 'inactive') rec.stop();
  voice.stream?.getTracks().forEach((tr) => tr.stop());
  voice.stream = null;
}

async function sendRecording() {
  const blob = new Blob(voice.chunks, { type: voice.chunks[0]?.type || 'audio/webm' });
  voice.chunks = [];
  voice.working = true;
  rerender();
  try {
    const { text } = await api.transcribe(blob, lang);
    if (text) {
      const r = R();
      r.story = r.story.trim() ? `${r.story.trim()} ${text}` : text;
      saveDraft();
    }
  } catch {
    state.error = t('voice_failed');
  }
  voice.working = false;
  rerender();
}

function voiceControls() {
  if (!state.health?.stt_ready || !navigator.mediaDevices || !window.MediaRecorder) return null;
  if (voice.asking) {
    return h('div', { class: 'summary', id: 'voice-consent', role: 'dialog', 'aria-label': t('voice_consent_title') },
      h('p', {}, h('strong', {}, t('voice_consent_title'))),
      h('p', {}, rich(t('voice_consent', { server: api.SERVER }))),
      h('button', { class: 'big primary', id: 'voice-allow', onclick: () => {
        voice.asking = false; state.draft.voice_ok = true; saveDraft(); startRecording();
      } }, t('voice_allow')),
      h('button', { class: 'big', id: 'voice-cancel', onclick: () => { voice.asking = false; rerender(); } }, t('cancel')));
  }
  const recording = !!voice.recorder;
  return h('button', {
    class: 'big' + (recording ? ' recording' : ''), id: 'mic', disabled: voice.working || state.busy,
    'aria-pressed': String(recording), onclick: micClick,
  }, voice.working ? t('voice_working') : recording ? t('mic_stop', { s: 0 }) : t('mic_start'));
}

function tell() {
  const r = R();
  const aiOk = state.health?.ai_ready;
  return h('main', { class: 'screen' },
    backLink('home'),
    h('h1', {}, t(r.kind === 'incident' ? 'start_incident' : 'start_product')),
    h('label', { for: 'story', class: 'label' }, t('tell_label')),
    h('textarea', {
      id: 'story', rows: 9, placeholder: t(r.kind === 'incident' ? 'hint_incident' : 'hint_product'),
      oninput: (e) => { r.story = e.target.value; saveDraft(); updateTellButtons(); fillPrivacy('privacy-tell'); },
    }, r.story),
    privacyBox('privacy-tell', (s) => { r.story = s; saveDraft(); rerender(); }),
    voiceControls(),
    state.error && h('p', { class: 'error', role: 'alert' }, state.error),
    aiOk && h('button', { class: 'big primary', id: 'fill-ai', disabled: state.busy || voice.working || !!voice.recorder || !r.story.trim(), onclick: fillWithAI },
      state.busy ? t('ai_working') : t('fill_ai')),
    aiOk && h('p', { class: 'note' }, t('ai_note')),
    h('button', { class: 'big', id: 'fill-manual', disabled: state.busy, onclick: () => go('check') }, t('fill_manual')));
}

// --- Hide details that could identify the reporter (on the phone, only on a tap) ---

const privacyBoxes = {};

function privacyBox(id, setStory) {
  const el = h('div', { id, class: 'privacy', 'aria-live': 'polite' });
  privacyBoxes[id] = { el, setStory };
  fillPrivacy(id);
  return el;
}

function fillPrivacy(id) {
  const box = privacyBoxes[id];
  if (!box) return;
  const found = findPersonal(R().story);
  const mark = `[${t('privacy_mark')}]`;
  const hide = (texts) => box.setStory(hideDetails(R().story, texts, mark));
  box.el.hidden = found.length === 0;
  box.el.replaceChildren(...(found.length === 0 ? [] : [
    h('p', {}, h('strong', {}, t('privacy_title'))),
    h('p', { class: 'note' }, t('privacy_note', { mark })),
    h('ul', { class: 'privacy-list' }, found.map((f) => h('li', { class: 'privacy-row' },
      h('span', {}, t('privacy_kind_' + f.kind), ': ', h('span', { class: 'privacy-text' }, f.text)),
      h('button', { class: 'small hide-detail', 'aria-label': `${t('privacy_hide')}: ${f.text}`, onclick: () => hide([f.text]) }, t('privacy_hide'))))),
    found.length > 1 && h('button', { class: 'small', id: `${id}-all`, onclick: () => hide(found.map((f) => f.text)) }, t('privacy_hide_all')),
  ].filter(Boolean)));
}

function updateTellButtons() {
  const b = document.getElementById('fill-ai');
  if (b) b.disabled = state.busy || !R().story.trim();
}

// --- S3 Check the form -------------------------------------------------------

function aiAction(field, action) {
  const a = ai(field);
  if (action === 'keep') a.status = 'kept';
  if (action === 'edit') a.status = 'edited';
  if (action === 'clear') {
    const empty = emptyReport(R().kind, lang);
    R()[field] = empty[field];
    if (field === 'happened_on') R().happened_on_uncertain = false;
    delete state.draft.ai[field];
  }
  saveDraft();
  rerender();
  if (action === 'edit') document.querySelector(`[data-field="${field}"] input, [data-field="${field}"] select`)?.focus();
}

// Reporter changed a value: an AI value that was kept but now differs counts as edited.
function changed(field, value, { render = false } = {}) {
  R()[field] = value;
  const a = ai(field);
  if (a && a.status === 'kept' && JSON.stringify(a.value) !== JSON.stringify(value)) a.status = 'edited';
  saveDraft();
  if (render) rerender(); else updateContinue();
}

function aiBox(field) {
  const a = ai(field);
  if (!a) return null;
  const quote = h('p', { class: 'ai-quote' }, t('ai_from_words', { quote: a.evidence }));
  if (a.status !== 'pending') {
    return h('div', { class: 'ai-box done' }, h('span', { class: 'tag' }, t(a.status === 'kept' ? 'ai_kept' : 'ai_edited')), quote);
  }
  return h('div', { class: 'ai-box pending', 'data-ai': field },
    h('span', { class: 'tag' }, t('ai_suggested')), quote,
    h('div', { class: 'row' },
      h('button', { class: 'keep', onclick: () => aiAction(field, 'keep') }, t('keep')),
      h('button', { class: 'edit', onclick: () => aiAction(field, 'edit') }, t('edit')),
      h('button', { class: 'clear', onclick: () => aiAction(field, 'clear') }, t('clear'))));
}

function fieldBlock(field, labelKey, control, { required = false, help = '' } = {}) {
  return h('fieldset', { class: 'field' + (pending(field) ? ' is-pending' : ''), 'data-field': field },
    h('legend', {}, t(labelKey), required ? h('span', { class: 'req' }, ' ', t('required')) : h('span', { class: 'opt' }, ' ', t('optional'))),
    help && h('p', { class: 'help' }, help),
    aiBox(field),
    control);
}

function choiceList(field, options, labelPrefix, multi, helpPrefix) {
  const r = R();
  return h('div', { class: 'choices' }, options.map((code) => {
    const checked = multi ? r[field].includes(code) : r[field] === code;
    return h('label', { class: 'choice' },
      h('input', {
        type: multi ? 'checkbox' : 'radio', name: field, value: code, checked, disabled: pending(field),
        onchange: (e) => {
          const v = multi
            ? (e.target.checked ? [...r[field], code] : r[field].filter((x) => x !== code))
            : code;
          changed(field, v, { render: true });
        },
      }),
      h('span', {}, h('span', { class: 'choice-label' }, t(labelPrefix + code)),
        helpPrefix && h('small', {}, t(helpPrefix + code))));
  }));
}

function textInput(field, attrs = {}) {
  return h('input', {
    type: 'text', id: 'f-' + field, value: R()[field], disabled: pending(field), autocomplete: 'off', ...attrs,
    oninput: (e) => changed(field, e.target.value),
  });
}

function evidenceList() {
  const list = R().evidence;
  return h('div', { class: 'evidence' },
    list.map((ev, i) => h('div', { class: 'evidence-row' },
      h('input', { type: 'url', placeholder: t('evidence_url'), value: ev.url, 'aria-label': t('evidence_url'),
        oninput: (e) => { ev.url = e.target.value; saveDraft(); } }),
      h('input', { type: 'text', placeholder: t('evidence_note'), value: ev.note, 'aria-label': t('evidence_note'),
        oninput: (e) => { ev.note = e.target.value; saveDraft(); } }),
      h('button', { class: 'small', onclick: () => { list.splice(i, 1); saveDraft(); rerender(); } }, t('remove')))),
    h('button', { class: 'small', id: 'add-evidence', onclick: () => { list.push({ url: '', note: '' }); saveDraft(); rerender(); } }, t('add_evidence')));
}

function check() {
  const r = R();
  return h('main', { class: 'screen' },
    backLink('tell'),
    h('h1', {}, t('check_title')),
    Object.keys(state.draft.ai).length > 0 && h('p', { class: 'note' }, t('check_ai_intro')),
    state.draft.ai_removed > 0 && h('p', { class: 'note' }, t('ai_removed', { n: state.draft.ai_removed })),
    fieldBlock('kind', 'f_kind', choiceList('kind', KINDS, 'kind_', false), { required: true }),
    fieldBlock('technology', 'f_technology', choiceList('technology', TECHNOLOGIES, 'tech_', false), { required: true }),
    r.technology === 'other' && fieldBlock('technology_other', 'f_technology_other', textInput('technology_other')),
    fieldBlock('company', 'f_company', textInput('company')),
    fieldBlock('product', 'f_product', textInput('product')),
    fieldBlock('data_involved', 'f_data', choiceList('data_involved', DATA_TYPES, 'data_', true)),
    fieldBlock('harm', 'f_harm', choiceList('harm', HARMS, 'harm_', true, 'harmhelp_'), { required: true, help: t('harm_help') }),
    r.harm.includes('other') && fieldBlock('harm_other', 'f_harm_other', textInput('harm_other')),
    fieldBlock('happened_on', 'f_date', h('div', {},
      h('input', { type: 'date', id: 'f-happened_on', value: r.happened_on, max: isoLocal().slice(0, 10), disabled: pending('happened_on'),
        oninput: (e) => changed('happened_on', e.target.value) }),
      h('label', { class: 'choice' },
        h('input', { type: 'checkbox', checked: r.happened_on_uncertain, disabled: pending('happened_on'),
          onchange: (e) => { r.happened_on_uncertain = e.target.checked; changed('happened_on', r.happened_on); } }),
        h('span', {}, t('date_uncertain'))))),
    fieldBlock('country', 'f_country', h('select', {
      id: 'f-country', disabled: pending('country'), onchange: (e) => changed('country', e.target.value, { render: true }) },
    h('option', { value: '' }, t('country_none')),
    COUNTRIES.map((c) => h('option', { value: c, selected: r.country === c }, t('country_' + c))),
    r.country && !COUNTRIES.includes(r.country) && h('option', { value: r.country, selected: true }, r.country))),
    fieldBlock('story', 'f_story', h('div', {},
      h('textarea', { id: 'f-story', rows: 6, oninput: (e) => { changed('story', e.target.value); fillPrivacy('privacy-check'); } }, r.story),
      privacyBox('privacy-check', (s) => changed('story', s, { render: true }))), { required: true }),
    fieldBlock('evidence', 'f_evidence', evidenceList()),
    h('p', { id: 'continue-reason', class: 'note', 'aria-live': 'polite' }),
    h('button', { class: 'big primary', id: 'to-consent', onclick: () => { loadKey(); go('consent'); } }, t('continue')),
    h('p', { class: 'note' }, t('draft_saved_note')));
}

function updateContinue() {
  const btn = document.getElementById('to-consent');
  if (!btn) return;
  const n = pendingCount();
  const missing = missingRequired(R());
  btn.disabled = n > 0 || missing.length > 0;
  document.getElementById('continue-reason').textContent = n > 0
    ? t('confirm_ai_first', { n })
    : missing.length ? t('missing_required', { fields: missing.map((f) => t(FIELD_LABEL[f])).join(', ') }) : '';
}


// --- S4 Consent --------------------------------------------------------------

async function loadKey() {
  state.key = null;
  state.fp = '';
  try {
    const json = await api.getAdvocateKey();
    state.key = await importPublicKey(json);
    state.fp = await fingerprint(json);
  } catch {
    state.error = t('no_key');
  }
  if (state.screen === 'consent') rerender();
}

function buildReport() {
  const d = state.draft;
  const r = structuredClone(d.report);
  if (r.technology !== 'other') r.technology_other = '';
  if (!r.harm.includes('other')) r.harm_other = '';
  r.evidence = r.evidence.filter((e) => e.url.trim() || e.note.trim()).map((e) => ({ url: e.url.trim(), note: e.note.trim() }));
  r.contact = d.contact_on && d.contact.trim() ? d.contact.trim() : null;
  r.lang = lang;
  r.created_at = isoLocal();
  r.id = newReportId();
  r.fields_source = {};
  for (const f of filledFields(r)) {
    const a = d.ai[f === 'happened_on_uncertain' ? 'happened_on' : f];
    r.fields_source[f] = a?.status === 'kept' ? 'ai_confirmed' : a?.status === 'edited' ? 'ai_edited' : 'reporter';
  }
  return r;
}

async function send() {
  state.busy = true;
  state.error = '';
  rerender();
  try {
    let report = buildReport();
    const errors = validateReport(report);
    if (errors.length) throw new Error(errors.join(', '));
    let res;
    try {
      res = await api.postReport(await encryptReport(report, state.key));
    } catch (e) {
      if (e.status !== 409) throw e;
      report = { ...report, id: newReportId() }; // id already used: one retry with a new id
      res = await api.postReport(await encryptReport(report, state.key));
    }
    state.sent = { id: res.id, received_at: res.received_at };
    state.draft.sent_id = res.id;
    saveDraft();
    await saveChain;
    state.busy = false;
    go('receipt');
  } catch {
    state.busy = false;
    state.error = t('send_failed');
    rerender();
  }
}

function consent() {
  const d = state.draft;
  const fields = filledFields(R()).map((f) => t(FIELD_LABEL[f]));
  if (d.contact_on && d.contact.trim()) fields.push(t('contact_field'));
  return h('main', { class: 'screen' },
    backLink('check'),
    h('h1', {}, t('consent_title')),
    privacyBox('privacy-consent', (s) => { R().story = s; saveDraft(); rerender(); }),
    h('label', { class: 'choice big-choice' },
      h('input', { type: 'checkbox', id: 'contact-on', checked: d.contact_on,
        onchange: (e) => { d.contact_on = e.target.checked; saveDraft(); rerender(); } }),
      h('span', {}, t('contact_toggle'))),
    d.contact_on && h('input', { type: 'text', id: 'contact', value: d.contact, placeholder: t('contact_placeholder'), 'aria-label': t('contact_placeholder'),
      oninput: (e) => { d.contact = e.target.value; saveDraft(); } }),
    h('div', { class: 'summary', id: 'consent-summary' },
      h('p', {}, rich(t('consent_summary', { server: api.SERVER }))),
      h('p', {}, t('consent_contains')),
      h('ul', {}, fields.map((f) => h('li', {}, f))),
      h('p', {}, rich(t(d.contact_on ? 'consent_contact_yes' : 'consent_contact_no'))),
      state.fp && h('p', { class: 'note' }, t('key_fingerprint', { fp: state.fp }))),
    state.error && h('p', { class: 'error', role: 'alert' }, state.error),
    h('button', { class: 'big primary', id: 'send', disabled: state.busy || !state.key, onclick: send }, state.busy ? t('sending') : t('send')),
    h('button', { class: 'big', id: 'dont-send', disabled: state.busy, onclick: () => go('check') }, t('dont_send')));
}

// --- S5 Receipt --------------------------------------------------------------

function receipt() {
  let deleteDraft = true;
  return h('main', { class: 'screen' },
    h('h1', {}, t('sent')),
    h('p', { class: 'receipt-id', id: 'receipt-id' }, state.sent.id),
    h('p', {}, fmtDateTime(state.sent.received_at)),
    h('p', {}, t('keep_id')),
    h('label', { class: 'choice big-choice' },
      h('input', { type: 'checkbox', id: 'delete-draft', checked: true, onchange: (e) => { deleteDraft = e.target.checked; } }),
      h('span', {}, t('delete_draft'))),
    h('button', { class: 'big primary', id: 'done', onclick: async () => {
      if (deleteDraft) { state.draft = null; saveChain = saveChain.then(() => db.del('draft')); await saveChain; }
      go('home');
    } }, t('done')));
}

function backLink(screen) {
  return h('button', { class: 'back', onclick: () => go(screen) }, '← ', t('back'));
}

export function afterRender() {
  if (state.screen === 'check') updateContinue();
}
