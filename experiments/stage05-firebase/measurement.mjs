import { javaInputReason, JAVA_INPUT_REASONS } from './java-input-reason.mjs';

// Case identity determines modality for new and previously stored trials.
const expected = Object.freeze({
  exact: 'MATCH_IN_BOUNDED_DOMAIN', ambiguous: 'NEEDS_CLARIFICATION', unsupported: 'UNSUPPORTED',
  exact_document: 'MATCH_IN_BOUNDED_DOMAIN'
});
const modes = ['ONLY_ON_DEVICE', 'PREFER_ON_DEVICE', 'ONLY_IN_CLOUD'];
const sources = ['ON_DEVICE', 'IN_CLOUD'];
const statuses = [...Object.values(expected), 'REJECTED_ORACLE'];
const storagePrefix = 'invariantlab:stage5:trial:v1:';
const errorCodes = new Set([
  'CONFIG_REQUIRED', 'DEVICE_MODEL_UNAVAILABLE', 'DIAGNOSTIC_FAILED', 'JAVA_UNAVAILABLE',
  'JAVA_INPUT_REJECTED', 'JAVA_RESPONSE_INVALID', 'SOURCE_UNVERIFIED',
  'QUOTA_EXCEEDED', 'RATE_OR_QUOTA_LIMIT', 'MODEL_UNAVAILABLE', 'RESOURCE_NOT_FOUND',
  'ACCESS_DENIED', 'INVALID_MODEL_REQUEST', 'SERVICE_UNAVAILABLE',
  ...['error', 'request-error', 'response-error', 'fetch-error', 'api-not-enabled', 'invalid-schema',
    'invalid-content', 'no-api-key', 'no-app-id', 'no-project-id', 'no-model', 'parse-failed',
    'unsupported', 'session-closed'].map(code => 'ai/' + code),
  ...['fetch-status-error', 'fetch-network-error', 'fetch-parse-error', 'initial-throttle',
    'throttled', 'recaptcha-error'].map(code => 'appCheck/' + code)
]);

function failure(code) {
  return Object.assign(new Error(code), { code });
}

function javaEvidence(data) {
  if (!data || !statuses.includes(data.status) || data.policyVersion !== 'EXACTLY_ONE/v1') return null;
  const { status, comparedStates, falseAccept, falseReject, policyVersion } = data;
  if (![comparedStates, falseAccept, falseReject].every(n => Number.isSafeInteger(n) && n >= 0)
      || falseAccept + falseReject > comparedStates) return null;
  if ((status === 'MATCH_IN_BOUNDED_DOMAIN' || status === 'REJECTED_ORACLE') !== (comparedStates > 0)) return null;
  if ((status === 'REJECTED_ORACLE') !== (falseAccept + falseReject > 0)) return null;
  return { status, comparedStates, falseAccept, falseReject, policyVersion };
}

export async function validateWithJava(raw, fetcher = globalThis.fetch, onValidated) {
  if (typeof raw !== 'string' || raw.length > 4096) {
    throw Object.assign(failure('JAVA_INPUT_REJECTED'), { javaInputReason:'INPUT_SIZE_LIMIT' });
  }
  let response;
  try {
    response = await fetcher('/api/specs/validate', {
      method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ candidate: raw, policy: 'EXACTLY_ONE', approvedRequests: 20 }),
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    throw failure('JAVA_UNAVAILABLE');
  }
  if (response.status === 400 || response.status === 413) {
    let body;
    try { body = await response.json(); } catch { /* A non-JSON error can still be classified from the fixed candidate shape. */ }
    throw Object.assign(failure('JAVA_INPUT_REJECTED'), { javaInputReason:javaInputReason(body, raw) });
  }
  if (!response.ok) throw failure('JAVA_UNAVAILABLE');
  let result, body;
  try {
    body = await response.json();
    result = javaEvidence(body);
  } catch {
    throw failure('JAVA_RESPONSE_INVALID');
  }
  if (!result) throw failure('JAVA_RESPONSE_INVALID');
  onValidated?.(body);
  return result;
}

function duration(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
}

function cleanTrial(row, recordedAt) {
  if (!row || !Object.hasOwn(expected, row.case) || !modes.includes(row.mode)) return null;
  if (row.case === 'exact_document' && row.mode !== 'PREFER_ON_DEVICE') return null;
  if (typeof recordedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(recordedAt)) return null;
  const source = sources.includes(row.source) ? row.source : null;
  let errorCode = row.errorCode == null ? null : errorCodes.has(row.errorCode) ? row.errorCode : 'DIAGNOSTIC_FAILED';
  const routeOk = source && (row.mode === 'PREFER_ON_DEVICE'
    || source === (row.mode === 'ONLY_ON_DEVICE' ? 'ON_DEVICE' : 'IN_CLOUD'));
  if (!routeOk && !errorCode) errorCode = 'SOURCE_UNVERIFIED';
  const java = routeOk ? javaEvidence(row.java) : null;
  if (!java && !errorCode) errorCode = 'JAVA_RESPONSE_INVALID';
  const scored = Boolean(routeOk && (java && !errorCode || errorCode === 'JAVA_INPUT_REJECTED'));
  const matched = Boolean(scored && !errorCode && java?.status === expected[row.case]);
  return {
    recordedAt, case: row.case, modality:row.case === 'exact_document' ? 'TEXT_DOCUMENT' : 'TEXT',
    mode: row.mode, source, expectedStatus: expected[row.case],
    initMs: duration(row.initMs), inferenceMs: duration(row.inferenceMs), totalMs: duration(row.totalMs),
    httpStatus:errorCode && Number.isInteger(row.httpStatus) && row.httpStatus >= 400 && row.httpStatus <= 599 ? row.httpStatus : null,
    javaInputReason:errorCode === 'JAVA_INPUT_REJECTED' && JAVA_INPUT_REASONS.has(row.javaInputReason) ? row.javaInputReason : null,
    java, errorCode, matched, scored
  };
}

export function saveTrial(storage, row) {
  const trial = cleanTrial(row, new Date().toISOString());
  if (!trial) throw new Error('A benchmark trial requires a known fixture and approved inference mode.');
  // One key per click lets separate tabs finish without overwriting each other's trials.
  storage.setItem(storagePrefix + globalThis.crypto.randomUUID(), JSON.stringify(trial));
  return trial;
}

export function loadTrials(storage) {
  const rows = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(storagePrefix)) continue;
    try {
      const saved = JSON.parse(storage.getItem(key));
      const trial = cleanTrial(saved, saved?.recordedAt);
      if (trial) rows.push(trial);
    } catch { /* Skip unreadable local trial entries. */ }
  }
  return rows.sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
}

function distribution(rows, key) {
  const timings = rows.map(row => row[key]).filter(n => n !== null).sort((a, b) => a - b);
  const percentile = fraction => timings[Math.ceil(timings.length * fraction) - 1] ?? null;
  return { n: timings.length, p50: percentile(0.5), p95: percentile(0.95) };
}

function summarize(rows) {
  const matches = rows.filter(row => row.matched).length;
  const scored = rows.filter(row => row.scored).length;
  return {
    attempts: rows.length, sdkSourcesObserved: rows.filter(row => row.source).length,
    javaValidated: rows.filter(row => row.java).length, scored, matches, mismatches: scored - matches,
    unscoredFailures: rows.length - scored,
    accuracyAllAttempts: rows.length ? matches / rows.length : null,
    accuracyScored: scored ? matches / scored : null,
    latencyMs: Object.fromEntries(['initMs', 'inferenceMs', 'totalMs'].map(key => [key, distribution(rows, key)]))
  };
}

export function exportBenchmark(trials) {
  const rows = trials.map(row => cleanTrial(row, row?.recordedAt)).filter(Boolean);
  const group = (samples, labels, key) => Object.fromEntries(labels.map(label =>
    [label, summarize(samples.filter(row => (row[key] ?? 'UNOBSERVED') === label))]));
  const summarizeRoutes = samples => ({
    summary:summarize(samples), bySource:group(samples, [...sources, 'UNOBSERVED'], 'source'),
    byMode:group(samples, modes, 'mode')
  });
  return {
    version: 2, protocol:'stage5-fixed-booking-v2', percentileMethod:'nearest-rank',
    totalRecordedAttempts:rows.length, summaryModality:'TEXT',
    ...summarizeRoutes(rows.filter(row => row.modality === 'TEXT')),
    documentCapability:summarizeRoutes(rows.filter(row => row.modality === 'TEXT_DOCUMENT')),
    byCase:group(rows, Object.keys(expected), 'case'), trials:rows
  };
}
