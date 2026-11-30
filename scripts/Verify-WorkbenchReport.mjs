// node scripts/Verify-WorkbenchReport.mjs "path/to/invariantlab-….json"
import { open } from 'node:fs/promises';
import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import { isDeepStrictEqual } from 'node:util';
import { releaseOrigins } from './render-release.mjs';

const maxBytes = 256 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const permittedSources = new Map([
  ['ONLY_ON_DEVICE', ['ON_DEVICE']], ['PREFER_ON_DEVICE', ['ON_DEVICE','IN_CLOUD']], ['ONLY_IN_CLOUD', ['IN_CLOUD']]
]);
const millis = value => Number.isSafeInteger(value) && value >= 0;
const hasKeys = (object, names) => object && typeof object === 'object' && !Array.isArray(object)
  && Object.keys(object).length === names.length && names.every(name => Object.hasOwn(object,name));

class VerificationError extends Error {}
function requireCondition(ok, reason) {
  if (!ok) throw new VerificationError(reason);
}

function parseExport(raw) {
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch { throw new VerificationError('The selected file is not valid JSON.'); }
  // Count key tokens before parsing could discard duplicate keys. Escaped JSON
  // inside report.candidate is a single string token here.
  const tokens = raw.matchAll(/"(?:\\[\s\S]|[^"\\])*"(\s*:)?/g);
  let keysOnDisk = 0;
  for (const token of tokens) if (token[1]) keysOnDisk++;
  let parsedKeys = 0;
  const pending = [parsed];
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== 'object') continue;
    if (!Array.isArray(value)) parsedKeys += Object.keys(value).length;
    for (const child of Object.values(value)) pending.push(child);
  }
  requireCondition(keysOnDisk === parsedKeys,'The export contains duplicate keys.');
  return parsed;
}

function expectedCandidate(policy, count) {
  const branch = (committed, remaining) => [
    ['COMMITTED',committed], ['SUCCESSES',committed], ['REMAINING',remaining],
    ['SLOT_MATCH','true'], ['WINNER_MATCH','true']
  ].map(([field,value]) => ({field,op:'EQ',value}));
  const booked = branch('1','0');
  const rule = policy === 'EXACTLY_ONE' ? {assertions:booked} : {alternatives:[booked,branch('0','1')]};
  return JSON.stringify({status:'READY',parallelRequests:count,...rule});
}

async function retainedReport(id, render) {
  let endpoint = 'http://127.0.0.1:8080';
  const headers = {Accept:'application/json'};
  if (render) {
    let targets;
    try { targets = releaseOrigins(process.env); }
    catch (error) { throw new VerificationError(error.message); }
    const token = process.env.INVARIANTLAB_OPERATOR_TOKEN;
    requireCondition(/^[A-Za-z0-9._~+/=-]{32,128}$/.test(token ?? ''),'A Render operator credential is required in the process environment.');
    endpoint = targets.api;
    headers.Origin = targets.hosting;
    headers.Authorization = 'Bearer ' + token;
  }
  const response = await new Promise((resolve,reject) => {
    const get = render ? httpsGet : httpGet;
    get(new URL('/api/runs/' + id + '/report',endpoint),{agent:false,
      signal:AbortSignal.timeout(render ? 90000 : 8000),headers},resolve).once('error',reject);
  });
  try {
    requireCondition(response.statusCode !== 404,'The selected database does not retain this run.');
    requireCondition(response.statusCode === 200 && response.headers['content-type']?.includes('application/json'),
      'The configured report endpoint did not return an authorized JSON report.');
    const chunks = [];
    let length = 0;
    for await (const chunk of response) {
      length += chunk.length;
      requireCondition(length <= maxBytes,'The retained report exceeds the supported size.');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally { response.destroy(); }
}

async function verify(path, render) {
  const file = await open(path,'r');
  let envelope;
  try {
    const stat = await file.stat();
    requireCondition(stat.isFile() && stat.size > 0 && stat.size <= maxBytes,'Select one regular workbench JSON export of at most 256 KiB.');
    envelope = parseExport(await file.readFile('utf8'));
  } finally { await file.close(); }
  requireCondition(hasKeys(envelope,['candidateOrigin','browserAppCheck','compactReview','report']),'Expected a compact workbench export with an App Check measurement.');
  const {candidateOrigin:origin,browserAppCheck:check,compactReview:review,report} = envelope;
  requireCondition(hasKeys(origin,['method','mode','source','initMs','inferenceMs','totalMs']) &&
    origin.method === 'COMPACT_EXTRACTION' && permittedSources.get(origin.mode)?.includes(origin.source),
    'The recorded SDK source and requested compact inference mode are inconsistent.');
  requireCondition(millis(origin.inferenceMs) && millis(origin.totalMs) && origin.inferenceMs <= origin.totalMs &&
    (origin.initMs === null || millis(origin.initMs) && origin.initMs <= origin.totalMs) &&
    (origin.mode !== 'ONLY_IN_CLOUD' || origin.initMs === null) && (origin.mode !== 'ONLY_ON_DEVICE' || origin.initMs !== null),
    'The recorded SDK timing fields are inconsistent.');
  requireCondition(hasKeys(check,['verified','elapsedMs']) && check.verified === true && millis(check.elapsedMs),
    'A successful measured browser App Check result is required.');
  requireCondition(hasKeys(review,['extraction','reference','approvedRequests']) &&
    hasKeys(review.extraction,['scenario','policy','requests']) && review.extraction.scenario === 'BOOKING' &&
    ['EXACTLY_ONE','AT_MOST_ONE'].includes(review.reference) && review.extraction.policy === review.reference &&
    Number.isInteger(review.approvedRequests) && review.approvedRequests >= 2 && review.approvedRequests <= 20 &&
    review.approvedRequests === review.extraction.requests,'The compact extraction and independent approval disagree.');
  requireCondition(typeof report?.id === 'string' && uuid.test(report.id) && report.scenario === 'BOOKING' &&
    report.state === 'SUCCEEDED' && ['PASS','FAIL','NOT_APPLICABLE'].includes(report.verdict) &&
    report.error === null && report.observation && typeof report.observation === 'object' && !Array.isArray(report.observation),
    'A completed booking database report is required.');
  requireCondition(report.policy === review.reference && report.approvedRequests === review.approvedRequests &&
    report.candidate === expectedCandidate(review.reference,review.approvedRequests),
    'The approved policy, count or compiled candidate differs from the compact review.');
  const retained = await retainedReport(report.id,render);
  requireCondition(isDeepStrictEqual(report,retained),'The exported database report differs from the retained report.');
  // The backend accepts only approved runs. The SDK route and App Check are
  // browser-recorded evidence and are not cryptographically attested by this GET.
  console.log('Retained booking report matched. Database verdict ' + report.verdict + '.');
  console.log('Approved policy ' + review.reference + ', requests ' + review.approvedRequests + '.');
  console.log('Browser-recorded SDK mode ' + origin.mode + ', source ' + origin.source + ', App Check verified in ' + check.elapsedMs + ' ms.');
}

const render = process.argv[3] === '--render';
if (process.argv.length !== (render ? 4 : 3)) {
  console.error('Usage: node scripts/Verify-WorkbenchReport.mjs "<downloaded report path>" [--render]');
  process.exitCode = 2;
} else {
  try { await verify(process.argv[2],render); }
  catch (error) {
    console.error(error instanceof VerificationError ? error.message : 'Could not read the selected file or retrieve the retained report.');
    process.exitCode = 1;
  }
}
