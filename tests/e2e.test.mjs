// End-to-end tests in mobile Chrome (Playwright) against the dev server + the real model
// set in server/config.json (env overrides such as AI_MODEL work too).
//   npm run test:e2e      (needs Python 3, `npm install`, Chrome or Edge; the AI test is
//                          skipped if the model server is not running)
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PY = process.platform === 'win32' ? 'python' : 'python3';
const APP_PORT = 8910;
let aiReady = false;
let aiModel = '';
const BASE = `http://127.0.0.1:${APP_PORT}`;
const DATA = mkdtempSync(join(tmpdir(), 'constancia-e2e-'));
const KEY_FILE = join(ROOT, 'demo', 'advocate-demo-key.json');
const STORIES = JSON.parse(readFileSync(join(ROOT, 'demo', 'stories.json'), 'utf8'));

const procs = [];
let browser;
let phone;
const requests = [];

function start(args, env = {}) {
  const p = spawn(PY, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.log = '';
  p.stdout.on('data', (d) => { p.log += d; });
  p.stderr.on('data', (d) => { p.log += d; });
  procs.push(p);
  return p;
}

async function waitFor(url) {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(url)).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('not up: ' + url);
}

async function launch() {
  for (const channel of ['chrome', 'msedge', undefined]) {
    try { return await chromium.launch({ channel, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] }); } catch { /* try next */ }
  }
  throw new Error('no Chrome/Edge found');
}

before(async () => {
  start(['server/devserver.py', '--port', String(APP_PORT), '--data', DATA],
    { AI_TIMEOUT_S: '300', STT_MODE: 'fake' });
  await waitFor(BASE + '/health');
  ({ ai_ready: aiReady, model: aiModel } = await (await fetch(BASE + '/health')).json());
  execFileSync('node', ['demo/load-demo.mjs', '--server', BASE], { cwd: ROOT });
  browser = await launch();
  phone = await browser.newContext({ ...devices['Pixel 7'], locale: 'es-CL', permissions: ['microphone'] });
});

after(async () => {
  await browser?.close();
  for (const p of procs) p.kill();
  rmSync(DATA, { recursive: true, force: true });
});

async function newPhonePage() {
  const page = await phone.newPage();
  page.on('request', (r) => requests.push({ method: r.method(), url: r.url(), body: r.postData() || '' }));
  await page.goto(BASE + '/');
  await page.waitForSelector('#start-incident');
  return page;
}

const reportPosts = () => requests.filter((r) => r.method === 'POST' && r.url.endsWith('/reports'));

async function advocatePage() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  await page.goto(BASE + '/#/advocate');
  await page.setInputFiles('#key-file', KEY_FILE);
  await page.waitForSelector('#key-status');
  await page.click('#fetch-reports');
  await page.waitForSelector('#report-table');
  return page;
}

test('manual Spanish report is sent, and only ciphertext goes over the network', async () => {
  const page = await newPhonePage();
  assert.equal(await page.textContent('#start-incident'), 'Me pasó algo');
  const story = 'Mi app ZenFake grabó mi voz sin permiso. E2E-SECRETO-MANUAL';
  await page.click('#start-incident');
  await page.fill('#story', story);
  await page.click('#fill-manual');
  assert.ok(await page.isDisabled('#to-consent')); // required fields missing
  await page.check('input[name=technology][value=app]');
  await page.check('input[name=harm][value=privacy]');
  await page.fill('#f-company', 'ZenFake');
  assert.ok(await page.isEnabled('#to-consent'));
  await page.click('#to-consent');
  await page.waitForSelector('#consent-summary');
  assert.match(await page.textContent('#consent-summary'), /cifrará en tu teléfono/);
  await page.waitForSelector('#send:not([disabled])');
  await page.click('#send');
  const id = (await page.textContent('#receipt-id')).trim();
  assert.match(id, /^R-[2-9A-HJ-NP-Z]{4}$/);

  const sent = reportPosts().at(-1).body;
  assert.ok(!sent.includes('E2E-SECRETO') && !sent.includes('ZenFake') && !sent.includes('privacy'));
  assert.deepEqual(Object.keys(JSON.parse(sent)).sort(), ['alg', 'ciphertext', 'epk', 'id', 'iv', 'salt']);

  // Server data folder has no readable content
  for (const f of readdirSync(join(DATA, 'reports'))) {
    assert.ok(!readFileSync(join(DATA, 'reports', f), 'utf8').includes('E2E-SECRETO'));
  }

  await page.click('#done');
  await page.waitForSelector('#start-incident');
  assert.equal(await page.$('#continue-draft'), null); // draft deleted

  const adv = await advocatePage();
  assert.ok(await adv.$(`tr[data-id="${id}"]`), 'advocate can read the new report');
  await adv.click(`tr[data-id="${id}"] button`);
  assert.match(await adv.textContent('#detail'), /E2E-SECRETO-MANUAL/);
  await adv.context().close();
  await page.close();
});

// The real model's answers vary, so this checks the rules, not exact fields.
test('AI report (real model): unconfirmed fields block Send; story not sent with the report', { timeout: 400000 }, async (t) => {
  if (!aiReady) return t.skip(`model ${aiModel} not available`);
  const story = STORIES[0]; // Spanish NeuroBand story
  const page = await newPhonePage();
  await page.click('#start-incident');
  await page.fill('#story', story.text);
  await page.waitForSelector('#fill-ai:not([disabled])');
  await page.click('#fill-ai');
  await page.waitForSelector('#to-consent', { timeout: 300000 });
  const pending = await page.$$('.ai-box.pending');
  assert.ok(pending.length >= 1, 'the model suggested no fields for the demo story');
  assert.equal(await page.$('[data-field=contact] .ai-box'), null);
  assert.ok(await page.isDisabled('#to-consent'));
  await page.screenshot({ path: join(ROOT, 'docs/screenshots/check-form-ai.png'), fullPage: true });

  const company = await page.$('[data-ai=company] .edit');
  if (company) {
    await company.click();
    await page.fill('#f-company', 'NeuroBand SpA');
  }
  while (await page.$('.ai-box.pending .keep')) {
    assert.ok(await page.isDisabled('#to-consent'));
    await page.click('.ai-box.pending .keep');
  }
  // Fill any required field the model left out, as a reporter would.
  if (!(await page.$('input[name=technology]:checked'))) await page.check('input[name=technology][value=brain_device]');
  if (!(await page.$('input[name=harm]:checked'))) await page.check('input[name=harm][value=privacy]');
  // Keep the demo NeuroBand cluster at exactly 4 for the advocate test, whatever the model said.
  if (!company) await page.fill('#f-company', 'NeuroBand SpA');
  assert.ok(await page.isEnabled('#to-consent'));
  await page.click('#to-consent');
  await page.waitForSelector('#send:not([disabled])');
  const before = reportPosts().length;
  await page.click('#send');
  const id = (await page.textContent('#receipt-id')).trim();
  assert.equal(reportPosts().length, before + 1);
  assert.ok(!reportPosts().at(-1).body.includes('aseguradora'));
  await page.click('#done');

  const adv = await advocatePage();
  await adv.click(`tr[data-id="${id}"] button`);
  const text = await adv.textContent('#detail');
  assert.match(text, /sugerencia de IA|AI suggestion/);
  if (company) {
    assert.match(text, /NeuroBand SpA/);
    assert.match(text, /sugerencia de IA editada|AI suggestion edited/);
  }
  await adv.context().close();
  await page.close();
});

test("Don't send sends nothing and keeps the draft", async () => {
  const page = await newPhonePage();
  await page.click('#start-product');
  await page.fill('#story', 'Los términos de FakeCorp dicen que venden mis datos. E2E-DONT-SEND');
  await page.click('#fill-manual');
  await page.check('input[name=technology][value=app]');
  await page.check('input[name=harm][value=consent]');
  await page.click('#to-consent');
  await page.check('#contact-on');
  await page.fill('#contact', 'nadie@example.org');
  const before = reportPosts().length;
  await page.click('#dont-send');
  await page.waitForSelector('#to-consent');
  assert.equal(reportPosts().length, before);
  assert.ok(!requests.some((r) => r.body.includes('E2E-DONT-SEND') || r.body.includes('nadie@example.org')));
  await page.reload();
  await page.waitForSelector('#continue-draft');
  await page.click('#continue-draft');
  assert.match(await page.inputValue('#f-story'), /E2E-DONT-SEND/);
  await page.close();
});

test('advocate: filters and counts correct on demo data; exports never contain contact', async () => {
  const adv = await advocatePage();
  const counts = await adv.textContent('#counts');
  await adv.screenshot({ path: join(ROOT, 'docs/screenshots/advocate.png'), fullPage: true });
  assert.match(counts, /4 reports: NeuroBand, Privacy, Brain/);
  assert.match(counts, /2 reports: MindLink, Pay to access my own data, Brain/);

  await adv.selectOption('#filter-company', 'NeuroBand');
  assert.equal((await adv.$$('#report-table tbody tr')).length, 4);
  await adv.selectOption('#filter-company', '');
  await adv.selectOption('#filter-harm', 'inferred');
  assert.equal((await adv.$$('#report-table tbody tr')).length, 3);
  await adv.selectOption('#filter-harm', '');

  for (const button of ['#export-json', '#export-trackers']) {
    const [dl] = await Promise.all([adv.waitForEvent('download'), adv.click(button)]);
    const content = readFileSync(await dl.path(), 'utf8');
    assert.ok(content.includes('R-DA2A'), 'report with contact is exported');
    assert.ok(!content.includes('fake.reporter@example.org'), `${button} leaked contact`);
  }
  await adv.context().close();
});

test('microphone: nothing is sent before consent; speech becomes editable story text', async () => {
  const page = await newPhonePage();
  page.once('dialog', (d) => d.accept()); // an earlier test left a draft: "replace it?" -> yes
  await page.click('#start-incident');
  await page.fill('#story', 'Empecé escribiendo.');
  const transcribes = () => requests.filter((r) => r.url.includes('/transcribe'));
  const before = transcribes().length;

  await page.click('#mic');
  await page.waitForSelector('#voice-consent');
  assert.match(await page.textContent('#voice-consent'), /No se guarda/);
  await page.click('#voice-cancel');                      // say no: nothing recorded or sent
  assert.equal(transcribes().length, before);

  await page.click('#mic');
  await page.click('#voice-allow');
  await page.waitForSelector('#mic.recording');
  await page.waitForTimeout(1500);
  await page.click('#mic');                                // stop
  await page.waitForFunction(() => document.querySelector('#story')?.value.includes('dictado por voz'));
  assert.equal(transcribes().length, before + 1);
  assert.equal(await page.inputValue('#story'), 'Empecé escribiendo. Texto de prueba dictado por voz.');

  await page.click('#mic');                                // consent is remembered for this draft
  await page.waitForSelector('#mic.recording');
  await page.click('#mic');
  await page.waitForFunction(() => (document.querySelector('#story')?.value.match(/dictado/g) || []).length === 2);
  await page.close();
});

test('details that could identify the reporter are flagged and hidden only on a tap', async () => {
  const page = await newPhonePage();
  page.on('dialog', (d) => d.accept()); // an earlier test may have left a draft
  await page.click('#start-incident');
  const story = 'Me llamo Ana Pérez. La vincha NeuroBand vendió mis datos. Escríbeme a ana.fake@example.org';
  await page.fill('#story', story);
  await page.waitForSelector('#privacy-tell:not([hidden]) .hide-detail');
  assert.equal(await page.$$eval('#privacy-tell .privacy-row', (r) => r.length), 2);
  assert.equal(await page.inputValue('#story'), story); // nothing hidden without a tap
  await page.screenshot({ path: join(ROOT, 'docs/screenshots/hide-details.png'), fullPage: true });
  await page.click('#privacy-tell-all');
  const hidden = await page.inputValue('#story');
  assert.ok(!hidden.includes('ana.fake@example.org') && !hidden.includes('Ana Pérez'));
  assert.match(hidden, /\[oculto\].*NeuroBand.*\[oculto\]/);
  assert.ok(await page.$eval('#privacy-tell', (el) => el.hidden));
  await page.close();
});
