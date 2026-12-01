// Advocate view (#/advocate, SPEC 10). Decrypted reports live in memory only.
import * as api from './api.js';
import * as db from './db.js';
import {
  createAdvocateKeys, decryptEnvelope, exportPrivateKeyFile, exportPublicKey, fingerprint, importPrivateKeyFile,
} from './crypto.js';
import { downloadJSON, h } from './dom.js';
import { fmtDate, fmtDateTime, t } from './i18n.js';
import { FILTER_FIELDS, applyFilters, clusterCounts, exportJSON, filterOptions } from './reports.js';
import { FIELD_LABEL, validateReport } from './schema.js';
import { exportForTrackers } from './tracker.js';

const state = { privateKey: null, publicJson: null, fp: '', serverFp: '', reports: [], failed: 0,
  filters: {}, open: null, msg: '', error: '', loaded: false };
let rerender = () => {};

export async function initAdvocate(render) {
  rerender = render;
  const saved = await db.get('advocate_key');
  if (saved) {
    state.privateKey = saved.privateKey;
    state.publicJson = saved.publicJson;
    state.fp = await fingerprint(saved.publicJson);
    checkServerKey();
  }
}

async function checkServerKey() {
  try { state.serverFp = await fingerprint(await api.getAdvocateKey()); } catch { state.serverFp = ''; }
  rerender();
}

async function keep(privateKey, publicJson) {
  await db.set('advocate_key', { privateKey, publicJson });
  state.privateKey = privateKey;
  state.publicJson = publicJson;
  state.fp = await fingerprint(publicJson);
}

async function createKey() {
  if (state.privateKey && !confirm(t('adv_replace_key'))) return;
  try {
    const pair = await createAdvocateKeys();
    const file = await exportPrivateKeyFile(pair.privateKey);
    downloadJSON('constancia-advocate-key.json', file);
    const { privateKey, publicJson } = await importPrivateKeyFile(file); // keep a non-extractable copy
    await keep(privateKey, publicJson);
    await api.putAdvocateKey(await exportPublicKey(pair.publicKey));
    state.msg = t('adv_key_created');
    state.error = '';
  } catch {
    state.error = t('adv_key_error');
  }
  checkServerKey();
}

async function loadKeyFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const { privateKey, publicJson } = await importPrivateKeyFile(JSON.parse(await file.text()));
    await keep(privateKey, publicJson);
    state.msg = '';
    state.error = '';
  } catch {
    state.error = t('adv_key_bad_file');
  }
  checkServerKey();
}

async function publishKey() {
  try {
    await api.putAdvocateKey(state.publicJson);
  } catch {
    state.error = t('adv_key_error');
  }
  checkServerKey();
}

async function fetchReports() {
  state.error = '';
  try {
    const envelopes = await api.listReports();
    const reports = [];
    let failed = 0;
    for (const env of envelopes) {
      try {
        const r = await decryptEnvelope(env, state.privateKey);
        if (validateReport(r).length) throw new Error('schema');
        reports.push({ ...r, received_at: env.received_at });
      } catch { failed += 1; }
    }
    state.reports = reports;
    state.failed = failed;
    state.loaded = true;
  } catch {
    state.error = t('adv_fetch_error');
  }
  rerender();
}

const strip = ({ received_at, ...r }) => r; // eslint-disable-line no-unused-vars

const harmLabels = (r) => r.harm.map((x) => t('harm_' + x)).join(', ');
const label = (field, v) => (field === 'company' ? v : t(({ kind: 'kind_', technology: 'tech_', harm: 'harm_', country: 'country_' })[field] + v));

function keySection() {
  return h('section', { class: 'card' },
    h('h2', {}, t('adv_key_title')),
    state.privateKey
      ? h('p', { id: 'key-status', class: 'ok' }, t('adv_key_loaded', { fp: state.fp }))
      : h('p', {}, t('adv_key_none')),
    state.privateKey && state.serverFp && state.serverFp !== state.fp && h('p', { class: 'error' }, t('adv_key_mismatch')),
    state.privateKey && !state.serverFp && h('p', { class: 'note' }, t('adv_key_not_on_server'),
      ' ', h('button', { class: 'small', onclick: publishKey }, t('adv_publish_key'))),
    state.msg && h('p', { class: 'note' }, state.msg),
    h('div', { class: 'row' },
      h('button', { onclick: createKey }, t('adv_create_key')),
      h('label', { class: 'button' }, t('adv_load_key'),
        h('input', { type: 'file', id: 'key-file', accept: '.json,application/json', class: 'visually-hidden', onchange: loadKeyFile }))));
}

function filtersBar(opts) {
  return h('div', { class: 'filters' }, FILTER_FIELDS.map((f) => h('label', {},
    h('span', {}, t('adv_filter_' + f)),
    h('select', { id: 'filter-' + f, onchange: (e) => { state.filters[f] = e.target.value; rerender(); } },
      h('option', { value: '' }, t('adv_all')),
      opts[f].map((v) => h('option', { value: v, selected: state.filters[f] === v }, label(f, v)))))));
}

function countsBox(rows) {
  const groups = clusterCounts(rows);
  return h('section', { class: 'counts', id: 'counts' },
    h('h3', {}, t('adv_counts_title')),
    groups.length === 0 ? h('p', { class: 'note' }, t('adv_counts_none'))
      : h('ul', {}, groups.map((g) => h('li', {},
        t('adv_count_line', {
          n: g.count, company: g.company, harm: t('harm_' + g.harm),
          data: g.data.length ? ', ' + g.data.map((d) => t('data_' + d)).join(', ') : '',
        })))));
}

function detail(r) {
  const row = (k, v) => v && (Array.isArray(v) ? v.length : true) && h('div', {}, h('dt', {}, t(k)), h('dd', {}, v));
  return h('section', { class: 'card detail', id: 'detail' },
    h('button', { class: 'back', onclick: () => { state.open = null; rerender(); } }, '← ', t('back')),
    h('h2', {}, r.id),
    h('dl', {},
      row('adv_col_date', fmtDateTime(r.created_at)),
      row('f_kind', t('kind_' + r.kind)),
      row('f_technology', t('tech_' + r.technology) + (r.technology_other ? `: ${r.technology_other}` : '')),
      row('f_company', r.company), row('f_product', r.product),
      row('f_data', r.data_involved.map((d) => t('data_' + d)).join(', ')),
      row('f_harm', harmLabels(r) + (r.harm_other ? `: ${r.harm_other}` : '')),
      row('f_date', r.happened_on && fmtDate(r.happened_on) + (r.happened_on_uncertain ? ` (${t('adv_approx')})` : '')),
      row('f_country', r.country && t('country_' + r.country)),
      row('f_story', h('blockquote', {}, r.story)),
      row('f_evidence', r.evidence.length && h('ul', {}, r.evidence.map((e) => h('li', {},
        e.url && h('a', { href: e.url, rel: 'noopener noreferrer', target: '_blank' }, e.url), e.note && ` ${e.note}`)))),
      row('contact_field', r.contact),
      row('adv_sources', Object.entries(r.fields_source).filter(([, s]) => s !== 'reporter')
        .map(([f, s]) => `${t(FIELD_LABEL[f])}: ${t('src_' + s)}`).join('; '))));
}

function reportsSection() {
  const rows = applyFilters(state.reports, state.filters);
  return h('section', { class: 'card' },
    h('h2', {}, t('adv_reports_title')),
    h('div', { class: 'row' },
      h('button', { id: 'fetch-reports', class: 'primary', disabled: !state.privateKey, onclick: fetchReports }, t('adv_fetch')),
      h('button', { id: 'export-json', disabled: !rows.length, onclick: () => downloadJSON('constancia-reports.json', exportJSON(rows.map(strip))) }, t('adv_export_json')),
      h('button', { id: 'export-trackers', disabled: !rows.length, onclick: () => downloadJSON('constancia-tracker-export.json', exportForTrackers(rows.map(strip))) }, t('adv_export_trackers'))),
    state.loaded && h('p', { class: 'note', id: 'report-total' }, t('adv_total', { n: state.reports.length, shown: rows.length })),
    state.failed > 0 && h('p', { class: 'error' }, t('adv_failed', { n: state.failed })),
    state.loaded && filtersBar(filterOptions(state.reports)),
    state.loaded && countsBox(rows),
    state.loaded && h('table', { id: 'report-table' },
      h('thead', {}, h('tr', {}, ['adv_col_id', 'adv_col_date', 'f_kind', 'f_technology', 'f_company', 'f_harm', 'f_country']
        .map((k) => h('th', {}, t(k))))),
      h('tbody', {}, rows.map((r) => h('tr', { 'data-id': r.id },
        h('td', {}, h('button', { class: 'link', onclick: () => { state.open = r.id; rerender(); window.scrollTo(0, 0); } }, r.id)),
        h('td', {}, fmtDate(r.created_at.slice(0, 10))),
        h('td', {}, t('kind_' + r.kind)),
        h('td', {}, t('tech_' + r.technology)),
        h('td', {}, r.company),
        h('td', {}, harmLabels(r)),
        h('td', {}, r.country))))));
}

export function renderAdvocate() {
  const open = state.open && state.reports.find((r) => r.id === state.open);
  return h('main', { class: 'screen advocate' },
    h('h1', {}, t('adv_title')),
    h('p', { class: 'note' }, t('adv_memory_note')),
    state.error && h('p', { class: 'error', role: 'alert' }, state.error),
    open ? detail(open) : [keySection(), reportsSection()]);
}
