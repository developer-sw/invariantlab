import { initializeApp } from 'firebase/app';
import { getToken, initializeAppCheck, ReCaptchaEnterpriseProvider, type AppCheck } from 'firebase/app-check';
import { getAI, GoogleAIBackend, getGenerativeModel, InferenceMode, InferenceSource, Schema, type AI, type GenerativeModel } from 'firebase/ai';
import { enforceRoute, fields, observedSource, type Classification, type Route } from './rules';
import { extractionPrompt, makeExtractionModel } from '../../experiments/stage05-firebase/extraction.mjs';
import { apiSessionSignal, currentAccess } from './api';
import { knownAppCheckCode } from './deployment';

let ai: AI;
let appCheck: AppCheck;
const schema = Schema.object({ properties: {
  status: Schema.enumString({ enum: ['READY', 'NEEDS_CLARIFICATION', 'UNSUPPORTED'] }),
  parallelRequests: Schema.integer(),
  assertions: Schema.array({ items: Schema.object({ properties: {
    field: Schema.enumString({ enum: fields }), op: Schema.enumString({ enum: ['EQ', 'LE', 'GE'] }), value: Schema.string()
  } }) })
} });

function initialize() {
  if (!currentAccess().authenticated) throw Error('An authenticated verification API connection is required for this action.');
  if (ai) return ai;
  const config = { apiKey: import.meta.env.VITE_FIREBASE_API_KEY, appId: import.meta.env.VITE_FIREBASE_APP_ID,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID };
  const siteKey = import.meta.env.VITE_RECAPTCHA_SITE_KEY;
  if (!siteKey || Object.values(config).some(value => !value)) {
    throw new Error('Set the four Firebase web settings in .env.local and restart Vite. The manual template is available.');
  }
  if (import.meta.env.DEV && ['localhost', '127.0.0.1'].includes(location.hostname)) {
    (self as typeof self & { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN = true;
  }
  const app = initializeApp(config);
  appCheck = initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true });
  ai = getAI(app, { backend: new GoogleAIBackend() });
  return ai;
}

export async function verifyAppCheck(): Promise<{verified:true, elapsedMs:number}> {
  const started = performance.now();
  const session = apiSessionSignal();
  initialize();
  try {
    const result = await getToken(appCheck, true);
    session.throwIfAborted();
    if (!result.token) throw new Error();
    return { verified:true, elapsedMs:Math.round(performance.now() - started) };
  } catch (error) {
    throw Object.assign(new Error('App Check could not verify this origin. Check the registered domain or local debug registration.'),{code:knownAppCheckCode(error)});
  }
}

const instruction = 'Extract a candidate JSON rule from the English requirement for one initially empty capacity-one booking slot. '
  + 'Require valid competing requests and no external failures. If the requirement is ambiguous about prerequisites, exactly one versus at most one, or request count, use NEEDS_CLARIFICATION. '
  + 'Use UNSUPPORTED for other scenarios or unsupported logic. Both blocked statuses use parallelRequests 0 and assertions []. '
  + 'For READY, extract only explicitly stated assertions. Fields are COMMITTED, SUCCESSES, REMAINING, SLOT_MATCH, WINNER_MATCH. Numeric EQ/LE/GE, boolean EQ, all values strings. Requirement:\n';

export async function infer(input: string, mode: Route, classification: Classification, consent: boolean,
  signal: AbortSignal, progress: (stage: string) => void, output: 'candidate'|'intent' = 'candidate') {
  signal = AbortSignal.any([signal,apiSessionSignal()]);
  const started = performance.now();
  if (!input.trim() || input.length > 3000) throw new Error('Enter a requirement of 1–3,000 characters.');
  enforceRoute(mode, classification, consent, Boolean((window as Window & { LanguageModel?: unknown }).LanguageModel), input);
  const client = initialize();
  const beganInit = performance.now();
  let initMs: number | null = null;
  try {
    const model: GenerativeModel = output === 'intent' ? makeExtractionModel(client, mode, { signal, bindings:{ getGenerativeModel, InferenceMode } }) : getGenerativeModel(client, {
      mode: InferenceMode[mode],
      inCloudParams: mode === 'ONLY_ON_DEVICE' ? undefined : { model: 'gemini-3.5-flash-lite', generationConfig: {
        responseMimeType: 'application/json', responseSchema: schema
      } },
      onDeviceParams: mode === 'ONLY_IN_CLOUD' ? undefined : {
        createOptions: { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }], signal },
        promptOptions: { responseConstraint: JSON.parse(JSON.stringify(schema)) }
      }
    });
    if (mode !== 'ONLY_IN_CLOUD') {
      progress('Initializing the device model…');
      const initializing = model.initializeDeviceModel(p => {
        if (!signal.aborted) progress('Device model download ' + Math.round(p * 100) + '%');
      }).then(() => { initMs = Math.round(performance.now() - beganInit); });
      if (mode === 'ONLY_ON_DEVICE') await initializing;
      else void initializing.catch(() => { /* Approved hybrid requests may use cloud inference. */ });
    }
    signal.throwIfAborted();
    if (!currentAccess().authenticated) throw Error('Operator access changed during initialization.');
    progress(output === 'intent' ? 'Extracting scenario, policy, and request count…' : 'Generating a candidate…');
    const beganInference = performance.now();
    const prompt = output === 'intent' ? extractionPrompt(input) : instruction + input;
    const result = await model.generateContent(prompt, { signal });
    signal.throwIfAborted();
    const inferenceMs = Math.round(performance.now() - beganInference);
    const source = observedSource(mode, result.response.inferenceSource, InferenceSource);
    const raw = result.response.text();
    return { raw, source, mode, initMs, inferenceMs, totalMs: Math.round(performance.now() - started) };
  } catch (error) {
    if (signal.aborted) throw new Error('Generation stopped.');
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
    const safeCode = ['error','fetch-error','unsupported','api-not-enabled','appCheck/fetch-status-error','appCheck/throttled'].includes(code) ? ' (' + code + ')' : '';
    throw new Error('Firebase could not return a verified candidate' + safeCode + '. Check Chrome model availability and App Check, or use the manual template.');
  }
}
