// Preserve Java's rejection category while discarding candidate and response text.
const reasons = new Map([
  ['Request exceeds 16 KiB', 'INPUT_SIZE_LIMIT'],
  ['Missing or oversized candidate', 'INPUT_SIZE_LIMIT'],
  ['Invalid JSON, duplicate key, unknown field, or incorrect field type', 'INVALID_REQUEST_ENVELOPE'],
  ['Expected a JSON object', 'INVALID_REQUEST_ENVELOPE'],
  ['Unknown booking policy', 'INVALID_APPROVAL_POLICY'],
  ['Approve between 2 and 100 requests for validation', 'INVALID_APPROVED_COUNT'],
  ['Booking validation supports 2–100 requests', 'INVALID_APPROVED_COUNT'],
  ['parallelRequests must be an integer', 'REQUEST_COUNT_TYPE'],
  ['Candidate request count differs from approval', 'REQUEST_COUNT_MISMATCH'],
  ['A blocked candidate must have zero requests and no assertions', 'BLOCKED_STATUS_PAYLOAD'],
  ['Unknown candidate status', 'UNKNOWN_STATUS'],
  ['Expected a string for status', 'STATUS_TYPE'],
  ['v2 requires two alternative branches', 'INVALID_ALTERNATIVES'],
  ['Each branch requires one to five assertions', 'ASSERTION_COUNT_OR_SHAPE'],
  ['Expected a string for field', 'ASSERTION_FIELD_TYPE'],
  ['Expected a string for op', 'ASSERTION_OPERATOR_TYPE'],
  ['Expected a string for value', 'ASSERTION_VALUE_TYPE'],
  ['Unsupported assertion field or operator', 'UNSUPPORTED_FIELD_OR_OPERATOR'],
  ['Boolean fields require EQ and true or false', 'INVALID_BOOLEAN_ASSERTION'],
  ['Expected unsigned decimal integer', 'INVALID_NUMERIC_LITERAL'],
  ['Threshold exceeds 100', 'NUMERIC_THRESHOLD_RANGE'],
  ['Duplicate assertion field in a branch', 'DUPLICATE_ASSERTION_FIELD'],
  ['Duplicate alternative', 'DUPLICATE_ALTERNATIVE']
]);

export const JAVA_INPUT_REASONS = new Set([...reasons.values(),
  'MARKDOWN_FENCE', 'MALFORMED_JSON', 'STRICT_JSON_REJECTED',
  'CANDIDATE_KEYS_OR_SHAPE', 'ASSERTION_KEYS_OR_SHAPE', 'OTHER_INPUT_REJECTION'
]);

function parse(text) {
  try { return { value: JSON.parse(text) }; }
  catch { return {}; }
}

export function javaInputReason(httpResponseBody, rawCandidate) {
  const body = typeof httpResponseBody === 'string' ? parse(httpResponseBody).value : httpResponseBody;
  const message = body?.error;
  if (reasons.has(message)) return reasons.get(message);
  if (message === 'Malformed candidate JSON, duplicate key or trailing content') {
    if (typeof rawCandidate !== 'string') return 'STRICT_JSON_REJECTED';
    if (rawCandidate.trimStart().startsWith('```')) return 'MARKDOWN_FENCE';
    return Object.hasOwn(parse(rawCandidate), 'value') ? 'STRICT_JSON_REJECTED' : 'MALFORMED_JSON';
  }
  if (message === 'Missing or unexpected candidate fields') {
    const root = typeof rawCandidate === 'string' ? parse(rawCandidate).value : null;
    if (root && typeof root === 'object' && !Array.isArray(root) && Object.keys(root).length === 3 &&
        Object.hasOwn(root, 'status') && Object.hasOwn(root, 'parallelRequests') &&
        (Object.hasOwn(root, 'assertions') || Object.hasOwn(root, 'alternatives'))) {
      return 'ASSERTION_KEYS_OR_SHAPE';
    }
    return 'CANDIDATE_KEYS_OR_SHAPE';
  }
  return 'OTHER_INPUT_REJECTION';
}
