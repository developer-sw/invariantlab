const numericFields = ['COMMITTED', 'SUCCESSES', 'REMAINING'];
const flagFields = ['SLOT_MATCH', 'WINNER_MATCH'];
const facts = 'EMPTY_SLOT,ALL_REQUESTS_VALID,NO_EXTERNAL_FAILURE';
const cases = ['exact', 'ambiguous', 'unsupported', 'exact_document'];

function exactKeys(object, keys) {
  return object && typeof object === 'object' && !Array.isArray(object)
    && Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));
}

function validClause({ field, op, value }) {
  if (flagFields.includes(field)) return op === 'EQ' && (value === 'true' || value === 'false');
  if (!numericFields.includes(field) || !['EQ', 'LE', 'GE'].includes(op) || typeof value !== 'string') return false;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 100 && String(n) === value;
}

function observedRoute({ mode, source }) {
  if (source !== 'IN_CLOUD' && source !== 'ON_DEVICE') return false;
  return mode === 'PREFER_ON_DEVICE' || (mode === 'ONLY_ON_DEVICE' && source === 'ON_DEVICE')
    || (mode === 'ONLY_IN_CLOUD' && source === 'IN_CLOUD');
}

export function verifiedRuleEvidence(raw, java, trial) {
  if (typeof raw !== 'string' || raw.length > 4096 || !java || !trial || !cases.includes(trial.case)
      || (trial.case === 'exact_document' && trial.mode !== 'PREFER_ON_DEVICE') || !observedRoute(trial)) return null;
  if (!['MATCH_IN_BOUNDED_DOMAIN', 'REJECTED_ORACLE'].includes(java.status)
      || java.policyVersion !== 'EXACTLY_ONE/v1' || java.comparedStates !== 256
      || !Number.isInteger(java.falseAccept) || java.falseAccept < 0 || java.falseAccept > 255
      || !Number.isInteger(java.falseReject) || java.falseReject < 0 || java.falseReject > 1
      || (java.status === 'REJECTED_ORACLE') !== (java.falseAccept + java.falseReject > 0)
      || typeof java.dsl !== 'string' || java.dsl.length > 4096) return null;

  let parsed;
  try { parsed = JSON.parse(raw); }
  catch { return null; }
  if (!exactKeys(parsed, ['status', 'parallelRequests', 'assertions'])
      || parsed.status !== 'READY' || parsed.parallelRequests !== 20 || !Array.isArray(parsed.assertions)
      || parsed.assertions.length < 1 || parsed.assertions.length > 5) return null;
  const assertions = [];
  const seen = new Set();
  for (const item of parsed.assertions) {
    if (!exactKeys(item, ['field', 'op', 'value']) || !validClause(item) || seen.has(item.field)) return null;
    const { field, op, value } = item;
    seen.add(field);
    assertions.push({ field, op, value });
  }
  // JSON.parse drops shadowed keys. Walk the JSON string tokens of this already-valid input.
  let keyCount = 0;
  for (const token of raw.matchAll(/"(?:\\.|[^"\\])*"/g)) {
    if (/^\s*:/.test(raw.slice(token.index + token[0].length))) keyCount++;
  }
  if (keyCount !== 3 + 3 * assertions.length) return null;
  const header = 'version=1\nscenario=BOOKING\nparallelRequests=20\nrequires=' + facts + '\n';
  const expectedDsl = header + assertions.map(a => 'assert=' + a.field + ' ' + a.op + ' ' + a.value + '\n').join('');
  if (java.dsl !== expectedDsl) return null;
  return {
    format: 'stage5-verified-rule-v1', case: trial.case, mode: trial.mode, source: trial.source,
    policy: 'EXACTLY_ONE', policyVersion: java.policyVersion, approvedRequests: 20,
    assertionCount: assertions.length, comparedStates: java.comparedStates,
    falseAccept: java.falseAccept, falseReject: java.falseReject, status: java.status,
    candidate: { status: 'READY', parallelRequests: 20, assertions }, dsl: java.dsl
  };
}
