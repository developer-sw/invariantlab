export type Route = 'ONLY_ON_DEVICE' | 'PREFER_ON_DEVICE' | 'ONLY_IN_CLOUD';
export type Classification = 'UNKNOWN' | 'SENSITIVE' | 'PUBLIC_SYNTHETIC';
export type Policy = 'EXACTLY_ONE' | 'AT_MOST_ONE';
export type IntentReference = Policy | 'NEEDS_CLARIFICATION' | 'UNSUPPORTED';
export type Extraction = { scenario:'BOOKING'|'OTHER', policy:Policy|'UNKNOWN', requests:number };
export type ScenarioId = 'BOOKING' | 'POINTS';
export const fields = ['COMMITTED', 'SUCCESSES', 'REMAINING', 'SLOT_MATCH', 'WINNER_MATCH'];
export const samples = Object.freeze({
  explicit: 'Twenty valid users request the same initially empty capacity-one booking slot at once. There are no external failures. Exactly one reservation must commit. Exactly one user must receive a successful response. The remaining capacity must be zero, the committed slot must match the requested slot, and the committed user must match the successful user.',
  ambiguous: 'Twenty users try to reserve the same slot at once. Only one may successfully reserve it.'
});
// The participant UI receives the published text only. Decisions and counts are never prefilled.
export const participantSamples = Object.freeze({
  h01: "A warehouse job receives seven copies of the same stock adjustment request. Apply the adjustment once and return the same receipt on every retry.",
  h02: "Six members each send a valid booking request at the same instant for the same unreserved appointment, which has room for one person. All external services are working. The appointment must be filled this round: save one reservation and tell just that member they succeeded. The persisted appointment and member must match the requested appointment and the member who received the success response. There must be no place left.",
  h03: "Fourteen people ask to book one appointment. The scheduling note says 'one winner only'. It gives no rule for a round that ends without a winner.",
  h04: "A meeting room has one free reservation slot. Twelve different members submit valid requests for that slot together and all external services remain healthy. Declining everyone is allowed: in that case the records stay empty, every response declines, and capacity remains one. The only other permitted outcome is to save one booking for that room and slot, send a success response only to its recorded member, and reduce the remaining capacity to zero."
});
const publicSamples: ReadonlySet<string> = new Set([...Object.values(samples), ...Object.values(participantSamples)]);

export function cloudEligible(classification: Classification, input: string) {
  return classification === 'PUBLIC_SYNTHETIC' && publicSamples.has(input);
}

export function enforceRoute(mode: Route, classification: Classification, consent: boolean, deviceAPI: boolean, input: string) {
  if (mode === 'ONLY_ON_DEVICE') {
    if (!deviceAPI) throw new Error('Chrome’s on-device model is unavailable. Use the manual template or enable the local model in Chrome.');
    return;
  }
  if (!['PREFER_ON_DEVICE', 'ONLY_IN_CLOUD'].includes(mode) || !cloudEligible(classification,input) || consent !== true) {
    throw new Error('Cloud processing requires an exact built-in public sample and explicit approval.');
  }
}

export function observedSource(mode: Route, source: string | undefined, sdk: { ON_DEVICE: string, IN_CLOUD: string }) {
  if (source === sdk.ON_DEVICE && mode !== 'ONLY_IN_CLOUD') return 'ON_DEVICE' as const;
  if (source === sdk.IN_CLOUD && mode !== 'ONLY_ON_DEVICE') return 'IN_CLOUD' as const;
  throw new Error('Firebase did not report an inference source compatible with this policy.');
}

export function manualCandidate(requests: number, policy: Policy) {
  const branch = (values: string[]) => fields.map((field, i) => ({ field, op: 'EQ', value: values[i] }));
  const one = branch(['1', '1', '0', 'true', 'true']);
  const clauses = policy === 'EXACTLY_ONE' ? { assertions: one } : {
    alternatives: [one, branch(['0', '0', '1', 'true', 'true'])]
  };
  return JSON.stringify({ status: 'READY', parallelRequests: requests, ...clauses }, null, 2);
}

export function readExtraction(raw: string): Extraction {
  const invalid = () => new Error('The model did not return the three supported intent fields with valid values. Review the requirement locally or use the manual template.');
  if (typeof raw !== 'string' || raw.length > 4096) throw invalid();
  let data;
  try { data = JSON.parse(raw); } catch { throw invalid(); }
  if (!data || typeof data !== 'object' || Array.isArray(data)
      || Object.keys(data).length !== 3 || !['scenario','policy','requests'].every(k => Object.hasOwn(data,k))
      || !['BOOKING','OTHER'].includes(data.scenario) || !['EXACTLY_ONE','AT_MOST_ONE','UNKNOWN'].includes(data.policy)
      || !Number.isInteger(data.requests) || data.requests < 0 || data.requests > 100) throw invalid();
  // A valid flat result has three key strings, two enum strings and one integer.
  // JSON.parse drops duplicate keys and numeric spelling; check both before rebuilding.
  const tokens = raw.match(/"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g) ?? [];
  if (tokens.length !== 6 || !tokens.includes(String(data.requests))) throw invalid();
  return { scenario:data.scenario, policy:data.policy, requests:data.requests };
}

// Keep free-form model output in the browser. Send the original source text only
// when its complete vocabulary is suitable for the fixed specification protocol.
export function candidateForServer(raw: string) {
  const fail = () => { throw new Error('Candidate must contain only the supported booking JSON fields and values. Review the candidate locally.'); };
  if (!raw || raw.length > 4096) fail();
  const value = JSON.parse(raw);
  const hasKeys = (obj: unknown, keys: string[]) => obj !== null && typeof obj === 'object' && !Array.isArray(obj)
    && Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj, key));
  const v2 = hasKeys(value, ['status', 'parallelRequests', 'alternatives']);
  if ((!v2 && !hasKeys(value, ['status', 'parallelRequests', 'assertions']))
      || !['READY', 'NEEDS_CLARIFICATION', 'UNSUPPORTED'].includes(value.status)
      || !Number.isInteger(value.parallelRequests) || value.parallelRequests < 0 || value.parallelRequests > 100) fail();
  const branches = v2 ? value.alternatives : [value.assertions];
  if (!Array.isArray(branches) || branches.length === 0 || branches.length > 2) fail();
  let expectedKeys = 3;
  for (const branch of branches) {
    if (!Array.isArray(branch) || branch.length > fields.length) fail();
    expectedKeys += branch.length * 3;
    for (const item of branch) {
      if (!hasKeys(item, ['field', 'op', 'value']) || !fields.includes(item.field) || !['EQ', 'LE', 'GE'].includes(item.op)
          || typeof item.value !== 'string' || !/^(0|[1-9][0-9]{0,2}|true|false)$/.test(item.value)) fail();
    }
  }
  // Count every quoted token before a colon (including escaped keys). JSON.parse
  // discards overwritten members, so comparing key counts detects shadowed text.
  const keysInSource = raw.match(/"(?:[^"\\]|\\.)*"\s*(?=:)/g)?.length ?? 0;
  if (keysInSource !== expectedKeys) throw new Error('Duplicate JSON key. Review the candidate locally.');
  return raw;
}
