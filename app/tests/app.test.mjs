// node --test app/tests
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createAdvocateKeys, decryptEnvelope, encryptReport, exportPrivateKeyFile, exportPublicKey,
  fingerprint, fromB64, importPrivateKeyFile, importPublicKey, toB64,
} from '../src/crypto.js';
import { ID_RE, emptyReport, missingRequired, newReportId, validateReport } from '../src/schema.js';
import { applyFilters, clusterCounts, exportJSON } from '../src/reports.js';
import { exportForTrackers } from '../src/tracker.js';

const APP = fileURLToPath(new URL('..', import.meta.url));
const ROOT = join(APP, '..');
const readJSON = (p) => JSON.parse(readFileSync(p, 'utf8'));
const DEMO = readJSON(join(ROOT, 'demo', 'reports.json'));

function sample(over = {}) {
  return { ...emptyReport('incident', 'es-CL'), id: 'R-7K2M', created_at: '2026-12-02T14:03:00-03:00',
    technology: 'brain_device', company: 'NeuroBand', harm: ['privacy'], story: 'Mi vincha vendió mis datos.',
    fields_source: { kind: 'reporter', technology: 'ai_confirmed', company: 'ai_edited', harm: 'reporter', story: 'reporter' }, ...over };
}

// --- locales ------------------------------------------------------------------

test('every locale key exists in both languages', () => {
  const en = readJSON(join(APP, 'src/locales/en-US.json'));
  const es = readJSON(join(APP, 'src/locales/es-CL.json'));
  assert.equal(es._review, 'needs native review');
  const keys = (o) => Object.keys(o).filter((k) => !k.startsWith('_')).sort();
  assert.deepEqual(keys(en), keys(es));
  for (const k of keys(en)) assert.ok(en[k] && es[k], k);
});

test('every literal t() key used in code exists in the locale', () => {
  const en = readJSON(join(APP, 'src/locales/en-US.json'));
  for (const f of readdirSync(join(APP, 'src')).filter((n) => n.endsWith('.js') && n !== 'i18n.js')) {
    const src = readFileSync(join(APP, 'src', f), 'utf8');
    for (const [, key] of src.matchAll(/\bt\('([a-z_A-Z]+)'\s*[,)]/g)) assert.ok(key in en, `${f}: ${key}`);
  }
});

test('demo codes all have labels', () => {
  const en = readJSON(join(APP, 'src/locales/en-US.json'));
  for (const r of DEMO) {
    for (const h of r.harm) assert.ok(en['harm_' + h]);
    for (const d of r.data_involved) assert.ok(en['data_' + d]);
    assert.ok(en['tech_' + r.technology] && en['country_' + r.country]);
  }
});

// --- encryption ---------------------------------------------------------------

test('encrypt then decrypt round trip, via the saved key file', async () => {
  const pair = await createAdvocateKeys();
  const pubJson = await exportPublicKey(pair.publicKey);
  const file = await exportPrivateKeyFile(pair.privateKey);
  const { privateKey, publicJson } = await importPrivateKeyFile(JSON.parse(JSON.stringify(file)));
  assert.equal(await fingerprint(publicJson), await fingerprint(pubJson));
  const report = sample({ contact: 'x@example.org' });
  const env = await encryptReport(report, await importPublicKey(pubJson));
  assert.deepEqual(Object.keys(env).sort(), ['alg', 'ciphertext', 'epk', 'id', 'iv', 'salt']);
  assert.equal(fromB64(env.iv).length, 12);
  assert.equal(fromB64(env.salt).length, 16);
  assert.equal(fromB64(env.epk).length, 65);
  const wire = JSON.stringify(env);
  for (const secret of ['vincha', 'NeuroBand', 'example.org', 'privacy']) assert.ok(!wire.includes(secret), secret);
  assert.deepEqual(await decryptEnvelope(env, privateKey), report);
});

test('tampered ciphertext, wrong id or wrong key fails', async () => {
  const pair = await createAdvocateKeys();
  const env = await encryptReport(sample(), pair.publicKey);
  const ct = fromB64(env.ciphertext);
  ct[5] ^= 1;
  await assert.rejects(decryptEnvelope({ ...env, ciphertext: toB64(ct) }, pair.privateKey));
  await assert.rejects(decryptEnvelope({ ...env, id: 'R-ZZZZ' }, pair.privateKey));
  const other = await createAdvocateKeys();
  await assert.rejects(decryptEnvelope(env, other.privateKey));
});

test('imported private key is not extractable; public import refuses private keys', async () => {
  const pair = await createAdvocateKeys();
  const { privateKey } = await importPrivateKeyFile(await exportPrivateKeyFile(pair.privateKey));
  assert.equal(privateKey.extractable, false);
  const file = await exportPrivateKeyFile(pair.privateKey);
  await assert.rejects(importPublicKey(file.jwk));
  await assert.rejects(importPrivateKeyFile({ type: 'something else' }));
});

// --- schema -------------------------------------------------------------------

test('schema validation', () => {
  assert.deepEqual(validateReport(sample()), []);
  assert.ok(validateReport(sample({ harm: [] })).includes('harm'));
  assert.ok(validateReport(sample({ harm: ['mind_control'] })).includes('harm'));
  assert.ok(validateReport(sample({ technology: 'robot' })).includes('technology'));
  assert.ok(validateReport(sample({ story: ' ' })).includes('story'));
  assert.ok(validateReport(sample({ country: 'Chile' })).includes('country'));
  assert.ok(validateReport(sample({ extra: 1 })).some((e) => e.startsWith('unknown field')));
  assert.ok(validateReport(sample({ fields_source: { story: 'ai_guess' } })).includes('fields_source'));
  assert.deepEqual(missingRequired(emptyReport('incident', 'en-US')), ['technology', 'harm', 'story']);
  for (let i = 0; i < 50; i++) assert.match(newReportId(), ID_RE);
});

test('all demo reports are valid', () => {
  assert.equal(DEMO.length, 15);
  for (const r of DEMO) assert.deepEqual(validateReport(r), [], r.id);
});

// --- advocate: filters, counts, exports ----------------------------------------

test('demo data meets the SPEC section 12 checklist', () => {
  assert.ok(DEMO.filter((r) => r.lang === 'es-CL').length >= 7);
  assert.ok(DEMO.filter((r) => r.harm.includes('inferred')).length >= 2);
  assert.ok(DEMO.filter((r) => r.happened_on_uncertain).length >= 2);
  assert.ok(DEMO.filter((r) => r.evidence.some((e) => e.url)).length >= 2);
  assert.ok(DEMO.some((r) => r.contact));
  assert.ok(DEMO.some((r) => r.kind === 'product_issue' && r.technology === 'brain_device' && r.harm.includes('pay_to_access_own_data')));
});

test('counts show the 4-report NeuroBand cluster and only groups of 2+', () => {
  const groups = clusterCounts(DEMO);
  const top = groups[0];
  assert.deepEqual([top.count, top.company, top.harm, top.data], [4, 'NeuroBand', 'privacy', ['brain']]);
  assert.ok(groups.every((g) => g.count >= 2));
  assert.ok(groups.some((g) => g.company === 'MindLink' && g.harm === 'pay_to_access_own_data' && g.count === 2));
});

test('filters', () => {
  assert.equal(applyFilters(DEMO, { company: 'NeuroBand' }).length, 4);
  assert.equal(applyFilters(DEMO, { harm: 'inferred' }).length, 3);
  assert.equal(applyFilters(DEMO, { harm: 'privacy', country: 'CL' }).length, 5);
  assert.equal(applyFilters(DEMO, {}).length, 15);
});

test('exports never contain contact', () => {
  for (const out of [exportJSON(DEMO), exportForTrackers(DEMO)]) {
    const s = JSON.stringify(out);
    assert.ok(!s.includes('fake.reporter@example.org'));
    assert.ok(!s.includes('"contact"'));
  }
  const tracker = JSON.stringify(exportForTrackers(DEMO));
  for (const r of DEMO) assert.ok(!tracker.includes(r.story.slice(0, 40)), `story of ${r.id} exported to trackers`);
  const rec = exportForTrackers(DEMO).records[0];
  assert.equal(rec.aiid.description, '');
  assert.equal(rec.oecd_aim.event_type, 'AI incident');
  assert.deepEqual(rec.aiid.alleged_deployer_of_ai_system, ['NeuroBand']);
});

// --- service worker -----------------------------------------------------------

test('service worker precaches every app file', () => {
  const sw = readFileSync(join(APP, 'sw.js'), 'utf8');
  const listed = new Set([...sw.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]).filter(Boolean));
  const walk = (dir) => readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? (n === 'tests' ? [] : walk(p)) : [relative(APP, p).replaceAll('\\', '/')];
  });
  const files = walk(APP).filter((f) => f !== 'sw.js');
  for (const f of files) assert.ok(listed.has(f), `missing from sw.js: ${f}`);
  for (const f of listed) assert.ok(files.includes(f), `listed but missing: ${f}`);
});

// --- Hiding details that could identify the reporter ----------------------------------
import { findPersonal, hideDetails } from '../src/redact.js';

test('finds emails, phones, ID numbers and introduced names', () => {
  const kinds = (s) => findPersonal(s).map((f) => [f.kind, f.text]);
  assert.deepEqual(kinds('Me llamo Ana Pérez Soto, RUT 12.345.678-9, ana.fake@example.org, +56 9 1234 5678.'), [
    ['name', 'Ana Pérez Soto'], ['id', '12.345.678-9'], ['email', 'ana.fake@example.org'], ['phone', '+56 9 1234 5678']]);
  assert.deepEqual(kinds('My name is John Fake. SSN 123-45-6789, call (555) 123-4567.'), [
    ['name', 'John Fake'], ['id', '123-45-6789'], ['phone', '(555) 123-4567']]);
  assert.deepEqual(kinds("I'm Maria de la Cruz."), [['name', 'Maria de la Cruz']]);
});

test('does not flag dates, amounts or ordinary words', () => {
  for (const s of ['It happened on 2026-11-28 at 10:30.', 'El 12/03/2026 pagué 1.200.000 pesos.',
    'Soy enfermera y NeuroBand vendió mis datos.', 'Pagué 15000 por mis datos.']) {
    assert.deepEqual(findPersonal(s), [], s);
  }
});

test('hiding replaces every copy, and only on request', () => {
  const s = 'Escríbeme a ana.fake@example.org. Repito: ana.fake@example.org';
  assert.equal(hideDetails(s, ['ana.fake@example.org'], '[oculto]'), 'Escríbeme a [oculto]. Repito: [oculto]');
  assert.equal(hideDetails(s, [], '[oculto]'), s);
});

test('demo stories: the planted names, ID and contacts are found', () => {
  const stories = JSON.parse(readFileSync(join(APP, '..', 'demo', 'stories.json'), 'utf8'));
  const flagged = stories.filter((s) => findPersonal(s.text).length).map((s) => s.id);
  assert.deepEqual(flagged, ['S03', 'S04', 'S05', 'S10', 'S11']);
});
