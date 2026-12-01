// Loads the 15 fake reports into a Constancia server, encrypted with the DEMO advocate key.
//   node demo/load-demo.mjs [--server http://127.0.0.1:8800]
// The demo key (demo/advocate-demo-key.json) is fake and public. Never use it for real reports.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  createAdvocateKeys, encryptReport, exportPrivateKeyFile, importPrivateKeyFile, importPublicKey,
} from '../app/src/crypto.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const KEY_FILE = join(HERE, 'advocate-demo-key.json');
const i = process.argv.indexOf('--server');
const SERVER = (i > 0 ? process.argv[i + 1] : 'http://127.0.0.1:8800').replace(/\/$/, '');

if (!existsSync(KEY_FILE)) {
  const pair = await createAdvocateKeys();
  const file = { ...(await exportPrivateKeyFile(pair.privateKey)), note: 'FAKE DEMO KEY. Public in the repo. Never use for real reports.' };
  writeFileSync(KEY_FILE, JSON.stringify(file, null, 2));
  console.log('created', KEY_FILE);
}
const { publicJson } = await importPrivateKeyFile(JSON.parse(readFileSync(KEY_FILE, 'utf8')));

async function call(method, path, body) {
  const res = await fetch(SERVER + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return res.status;
}

if ((await call('PUT', '/advocate-key', publicJson)) !== 200) throw new Error('could not set the advocate key');
const pub = await importPublicKey(publicJson);
const reports = JSON.parse(readFileSync(join(HERE, 'reports.json'), 'utf8'));
let added = 0;
for (const r of reports) {
  const status = await call('POST', '/reports', await encryptReport(r, pub));
  if (status === 201) added += 1;
  else if (status !== 409) throw new Error(`${r.id}: HTTP ${status}`);
}
console.log(`demo key set; ${added} new reports loaded (${reports.length - added} already there)`);
