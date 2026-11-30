import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const config = JSON.parse(await readFile(resolve(root,'firebase.json'), 'utf8'));
assert.equal(config.hosting.public, 'frontend/dist');
const dist = resolve(root,config.hosting.public);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const evidencePaths = [
  'experiments/stage06-transaction/offline/results.json','experiments/stage07-comparison/results.txt',
  'benchmarks/firebase-cloud-text-rule-20261130.json','benchmarks/p0-browser.json',
  'benchmarks/intent-firebase-study-20261130.json','benchmarks/intent-firebase-summary-20261130.json',
  'benchmarks/intent-booking-replay-20261130.json','benchmarks/production-booking-20261130.json',
  'benchmarks/production-booking-check-20261130.json','benchmarks/firebase-hybrid-document-rule-20261130.json'
];
const evidenceHashes = new Set(await Promise.all(evidencePaths.map(async path => digest(await readFile(resolve(root,path))))));
const files = (await readdir(dist,{recursive:true,withFileTypes:true}))
  .filter(entry => entry.isFile())
  .map(entry => relative(dist,resolve(entry.parentPath,entry.name)).replaceAll('\\','/'));
const entryPages = ['index.html','participant.html','judge.html'];
for (const html of entryPages) {
  assert.ok(files.includes(html), 'Missing product entry ' + html);
  const content = await readFile(resolve(dist,html),'utf8');
  const modules = [...content.matchAll(/<script[^>]+src="([^"]+)"/g)].map(match => match[1]);
  assert.ok(modules.length, 'Missing product script');
  for (const url of modules) assert.ok(files.includes(url.replace(/^\//,'')), 'Unresolved local script');
}
for (const name of files) {
  assert.ok(entryPages.includes(name) ||
    /^assets\/[\w.-]+-[A-Za-z0-9_-]{8}\.(css|js|json|txt)$/.test(name), 'Unexpected file in the Hosting upload directory');
  assert.ok(!/(^|\/)(\.|node_modules\/)|\.(?:map|log|pem|key|ts|tsx)$/i.test(name), 'Unexpected private build file');
  assert.ok(!/(?:intent-study|diagnostic|stage05-firebase)/i.test(name),'Diagnostic page in production release');
  if (/\.(json|txt)$/.test(name)) {
    assert.ok(evidenceHashes.delete(digest(await readFile(resolve(dist,name)))),'Unrecognized evidence in Hosting build');
  }
  if (name.endsWith('.js')) {
    const code = await readFile(resolve(dist,name),'utf8');
    // The Firebase SDK contains a reader for this global. A production application must not set it.
    assert.ok(!/FIREBASE_APPCHECK_DEBUG_TOKEN(?:["']\s*\])?\s*=(?!=)/.test(code),'Production code sets an App Check debug token');
    assert.ok(!/\/\@vite\/client|import\.meta\.hot/.test(code),'Development client in production assets');
  }
}
assert.equal(evidenceHashes.size,0,'An approved evidence file is missing from the Hosting build');
console.log('Production assets verified: workbench, study, local module references and App Check debug assignment check (' + files.length + ' files).');

const mode = process.argv[2];
assert.ok(process.argv.length <= 3 && (!mode || ['--emulator','--live'].includes(mode)), 'Use --emulator or --live.');
if (mode) {
  const {host,port} = config.emulators.hosting;
  assert.equal(host,'127.0.0.1');
  const origin = mode === '--emulator' ? 'http://' + host + ':' + port : process.env.INVARIANTLAB_HOSTING_ORIGIN;
  assert.ok(mode === '--emulator' || /^https:\/\/[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.web\.app$/.test(origin ?? ''),
    'Set INVARIANTLAB_HOSTING_ORIGIN to the exact default Firebase Hosting HTTPS origin.');
  for (const name of files) {
    const path = name === 'index.html' ? '/' : '/' + name;
    const r = await fetch(origin + path, { redirect:'error', signal:AbortSignal.timeout(15000) });
    assert.equal(r.status,200,path);
    assert.equal(r.headers.get('x-content-type-options'),'nosniff',path);
    if (name.startsWith('assets/')) assert.match(r.headers.get('cache-control') ?? '',/immutable/,path);
    assert.equal(digest(Buffer.from(await r.arrayBuffer())),digest(await readFile(resolve(dist,name))),path);
  }
  for (const path of ['/api/scenarios','/.env.local','/intent-study.html']) {
    const response = await fetch(origin + path,{redirect:'error',signal:AbortSignal.timeout(5000)});
    assert.equal(response.status,404,path);
  }
  console.log('Firebase Hosting ' + (mode === '--live' ? 'public HTTPS' : 'emulator') + ' served the exact release bytes and headers. Static-only API, diagnostic and environment paths returned 404.');
}
