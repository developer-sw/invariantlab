import { javaInputReason } from './java-input-reason.mjs';

const decisions = ['EXACTLY_ONE', 'AT_MOST_ONE'];
const blocked = ['NEEDS_CLARIFICATION', 'UNSUPPORTED'];
export const modes = ['ONLY_ON_DEVICE', 'ONLY_IN_CLOUD', 'PREFER_ON_DEVICE'];
export const methods = ['FULL', 'EXTRACTION'];

export function schedule(corpus) {
  const sequence = [...corpus, corpus.find(f => f.split === 'control' && f.expected === 'EXACTLY_ONE')];
  const jobs = [];
  for (const [index, fixture] of sequence.entries()) {
    for (let offset = 0; offset < modes.length; offset++) {
      const mode = modes[(index + offset) % modes.length];
      const order = (index + offset) % 2 === 0 ? methods : [...methods].reverse();
      for (const method of order) jobs.push({ index, fixture, mode, method });
    }
  }
  return jobs;
}

async function post(path, payload) {
  try {
    const response = await fetch('/api/' + path, {
      method: 'POST', credentials:'omit', cache:'no-store', redirect:'error',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload),
      signal:AbortSignal.timeout(12000)
    });
    if (!response.ok && ![400, 413].includes(response.status)) throw new Error();
    const body = await response.json();
    if (!body || typeof (response.ok ? body.status : body.error) !== 'string') throw new Error();
    return { http:response.status, body };
  } catch {
    // Stop the study before spending another inference on an unreachable local evaluator.
    throw new Error('LOCAL_API_UNAVAILABLE');
  }
}

function parse(raw) {
  try { return { ok:true, value:JSON.parse(raw) }; }
  catch { return { ok:false, value:null }; }
}

function validationSummary(validation) {
  if (!validation) return null;
  return {status:validation.status, policyVersion:validation.policyVersion,
    states:validation.comparedStates, falseAccept:validation.falseAccept, falseReject:validation.falseReject};
}

// Preserve actionable output only after the Java validator has accepted its schema.
// Failed generations get a category and a size, never arbitrary model prose.
function safeFull(value, schemaValid) {
  if (!schemaValid || !value || !Array.isArray(value.assertions)) return null;
  return { status:value.status, parallelRequests:value.parallelRequests,
    assertions:value.assertions.map(({field,op,value})=>({field,op,value})) };
}

export async function evaluateFull(raw, fixture) {
  const parsed = parse(raw);
  const v = parsed.value;
  const ownCount = Number.isInteger(v?.parallelRequests) && v.parallelRequests >= 2 && v.parallelRequests <= 100
    ? v.parallelRequests : 20;
  // Classify the proposed rule independently of the fixture label. v1 cannot express the two v2 branches.
  const exact = await post('specs/validate', { candidate:raw, policy:'EXACTLY_ONE', approvedRequests:ownCount });
  const schemaValid = exact.http === 200;
  let second = null, predicted = null;
  if (schemaValid) {
    if (blocked.includes(exact.body.status)) predicted = exact.body.status;
    else if (exact.body.status === 'MATCH_IN_BOUNDED_DOMAIN') predicted = 'EXACTLY_ONE';
    else {
      second = await post('specs/validate', { candidate:raw, policy:'AT_MOST_ONE', approvedRequests:ownCount });
      if (second.body.status === 'MATCH_IN_BOUNDED_DOMAIN') predicted = 'AT_MOST_ONE';
    }
  }
  const confirmable = decisions.includes(predicted) && fixture.expected === predicted && ownCount === fixture.requests;
  const matched = schemaValid && predicted === fixture.expected && (confirmable || blocked.includes(predicted));
  const referenceResult = fixture.expected === 'AT_MOST_ONE' && second ? second : exact;
  return {
    jsonValid:parsed.ok, schemaValid, predicted, policyCorrect:predicted === fixture.expected, matched,
    blockedProposal:!schemaValid || (v?.status === 'READY' && !confirmable),
    guard:!schemaValid ? 'INVALID_INPUT' : matched || blocked.includes(predicted) ? referenceResult.body.status :
      (decisions.includes(predicted) ? 'CONFLICT' : 'REJECTED_ORACLE'),
    cause:!schemaValid ? javaInputReason(exact.body, raw) : null,
    observed:safeFull(v, schemaValid), rawChars:raw.length,
    oracle:validationSummary(schemaValid ? referenceResult.body : null)
  };
}

export async function evaluateExtraction(raw, fixture) {
  const parsed = parse(raw);
  const result = await post('intents/compile', {
    extraction:raw, reference:fixture.expected, approvedRequests:fixture.requests, approved:true
  });
  const schemaValid = result.http === 200;
  const v = schemaValid ? parsed.value : null;
  const predicted = !v ? null : v.scenario === 'OTHER' ? 'UNSUPPORTED' :
    v.policy === 'UNKNOWN' || v.requests < 2 ? 'NEEDS_CLARIFICATION' : v.policy;
  const fieldsCorrect = !!v && v.scenario === fixture.scenario && v.policy === fixture.policy && v.requests === fixture.requests;
  const compiles = result.body.status === 'MATCH_IN_BOUNDED_DOMAIN' && !!result.body.candidate &&
    result.body.validation?.status === 'MATCH_IN_BOUNDED_DOMAIN';
  const correctStatus = decisions.includes(fixture.expected) ? compiles : result.body.status === fixture.expected;
  return {
    jsonValid:parsed.ok, schemaValid, predicted, policyCorrect:predicted === fixture.expected, fieldsCorrect,
    matched:fieldsCorrect && correctStatus, outcomeMatched:predicted === fixture.expected && correctStatus,
    blockedProposal:!schemaValid || result.body.status === 'CONFLICT',
    guard:schemaValid ? result.body.status : 'INVALID_INPUT', cause:schemaValid ? null : parsed.ok ? 'COMPACT_SCHEMA_REJECTED' : 'MALFORMED_JSON',
    observed:v ? {scenario:v.scenario,policy:v.policy,requests:v.requests} : null,
    rawChars:raw.length, oracle:validationSummary(result.body.validation),
    compiled:compiles ? { candidate:JSON.parse(result.body.candidate), dsl:result.body.validation.dsl } : null
  };
}
