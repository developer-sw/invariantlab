import { getGenerativeModel, InferenceMode, InferenceSource, Schema } from 'firebase/ai';
import { fields, verifySource } from './core.mjs';

const displayableCodes = new Set([
  'JAVA_INPUT_REJECTED', 'JAVA_UNAVAILABLE', 'JAVA_RESPONSE_INVALID',
  'ai/error', 'ai/request-error', 'ai/response-error', 'ai/fetch-error', 'ai/api-not-enabled',
  'ai/invalid-schema', 'ai/invalid-content', 'ai/no-api-key', 'ai/no-app-id', 'ai/no-project-id',
  'ai/no-model', 'ai/parse-failed', 'ai/unsupported', 'ai/session-closed',
  'appCheck/fetch-status-error', 'appCheck/fetch-network-error', 'appCheck/fetch-parse-error',
  'appCheck/initial-throttle', 'appCheck/throttled', 'appCheck/recaptcha-error'
]);

const schema = Schema.object({ properties: {
  status: Schema.enumString({ enum: ['READY', 'NEEDS_CLARIFICATION', 'UNSUPPORTED'] }),
  parallelRequests: Schema.integer(),
  assertions: Schema.array({ items: Schema.object({ properties: {
    field: Schema.enumString({ enum: fields }),
    op: Schema.enumString({ enum: ['EQ', 'LE', 'GE'] }),
    value: Schema.string()
  } }) })
} });

export function modelForMode(ai, mode) {
  if (mode === 'ONLY_ON_DEVICE' && !globalThis.LanguageModel) {
    throw new Error('Local model unavailable in this browser. Use the manual template.');
  }
  const params = { mode: InferenceMode[mode] };
  if (mode !== 'ONLY_ON_DEVICE') params.inCloudParams = {
    model: 'gemini-3.5-flash-lite',
    generationConfig: { responseMimeType: 'application/json', responseSchema: schema }
  };
  if (mode !== 'ONLY_IN_CLOUD') params.onDeviceParams = {
    createOptions: { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] },
    promptOptions: { responseConstraint: JSON.parse(JSON.stringify(schema)) }
  };
  return getGenerativeModel(ai, params);
}

export function observedSource(mode, source) {
  const label = Object.keys(InferenceSource).find(key => InferenceSource[key] === source);
  verifySource(mode, label);
  return label;
}

export function safeDiagnosticError(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  if (code === 'fetch-error' || code === 'ai/fetch-error') {
    const status = aiHttpStatus(error);
    const details = error?.customErrorData?.errorDetails;
    if (Array.isArray(details)) {
      if (details.some(item => item?.['@type'] === 'type.googleapis.com/google.rpc.QuotaFailure')) return 'QUOTA_EXCEEDED';
      if (details.some(item => ['MODEL_NOT_FOUND', 'MODEL_NOT_SUPPORTED', 'UNSUPPORTED_MODEL'].includes(item?.reason))) return 'MODEL_UNAVAILABLE';
    }
    if (status === 429) return 'RATE_OR_QUOTA_LIMIT';
    if (status === 404) return 'RESOURCE_NOT_FOUND';
    if (status === 403) return 'ACCESS_DENIED';
    if (status === 400) return 'INVALID_MODEL_REQUEST';
    if (status === 503) return 'SERVICE_UNAVAILABLE';
  }
  if (displayableCodes.has(code)) return code;
  if (displayableCodes.has('ai/' + code)) return 'ai/' + code;
  if (error?.message === 'Fill .env.local and restart Vite.') return 'CONFIG_REQUIRED';
  if (error?.message === 'Cloud not approved; use LOCAL') return 'CLOUD_APPROVAL_REQUIRED';
  if (error?.message === 'Local model unavailable in this browser. Use the manual template.') return 'DEVICE_MODEL_UNAVAILABLE';
  if (['Missing or unknown inference source', 'Unexpected cloud source', 'Unexpected local source'].includes(error?.message)) return 'SOURCE_UNVERIFIED';
  return 'DIAGNOSTIC_FAILED';
}

export function aiHttpStatus(error) {
  const status = error?.customErrorData?.status;
  return Number.isInteger(status) && status >= 400 && status <= 599 ? status : null;
}

export function failureHint(code) {
  switch (code) {
    case 'QUOTA_EXCEEDED':
    case 'RATE_OR_QUOTA_LIMIT':
      return 'The service reported a quota or rate limit. Check the project’s remaining free quota before retrying.';
    case 'MODEL_UNAVAILABLE':
    case 'RESOURCE_NOT_FOUND':
      return 'Check model availability for this Firebase project and Gemini API provider.';
    case 'INVALID_MODEL_REQUEST':
      return 'Check whether the cloud model accepts the requested input format and output schema.';
    case 'ACCESS_DENIED':
      return 'Check App Check verification and Firebase AI Logic access for the project.';
    case 'SERVICE_UNAVAILABLE':
      return 'The model service is temporarily unavailable.';
    default:
      return 'Diagnostic did not produce a scored result.';
  }
}

export function appCheckHttpStatus(error) {
  const status = error?.customData?.httpStatus;
  if (typeof status === 'string' && /^[45][0-9]{2}$/.test(status)) return Number(status);
  return Number.isInteger(status) && status >= 400 && status <= 599 ? status : null;
}
