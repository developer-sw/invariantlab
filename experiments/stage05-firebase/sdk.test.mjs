import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeApp, deleteApp } from 'firebase/app';
import { getAI, GoogleAIBackend, InferenceSource } from 'firebase/ai';
import { modelForMode, observedSource, appCheckHttpStatus, aiHttpStatus, safeDiagnosticError } from './sdk.mjs';
import { cases, prepareCase } from './cases.mjs';

test('Firebase SDK constructs cloud-approved models and blocks local mode without a browser adapter', async () => {
  const app = initializeApp({ projectId: 'demo-offline', apiKey: 'offline-fixture', appId: 'offline-fixture' });
  try {
    const ai = getAI(app, { backend: new GoogleAIBackend() });
    for (const mode of ['PREFER_ON_DEVICE', 'ONLY_IN_CLOUD']) {
      assert.equal(typeof modelForMode(ai, mode).generateContent, 'function');
    }
    assert.throws(() => modelForMode(ai, 'ONLY_ON_DEVICE'), /Local model unavailable/);
  } finally {
    await deleteApp(app);
  }
});

test('only an approved Hybrid request can attach the fixed booking document', () => {
  for (const requested of ['LOCAL','CLOUD']) assert.throws(() => prepareCase('exact_document', requested, true));
  assert.throws(() => prepareCase('exact_document', 'HYBRID', false));
  assert.throws(() => prepareCase('arbitrary_file', 'HYBRID', true));
  const { mode, content } = prepareCase('exact_document', 'HYBRID', true);
  assert.equal(mode, 'PREFER_ON_DEVICE');
  assert.equal(content.length, 2);
  assert.equal(content[1].inlineData.mimeType, 'text/plain');
  assert.equal(atob(content[1].inlineData.data), cases.exact.text);
  assert.equal(prepareCase('exact', 'LOCAL', false).content, content[0].text + cases.exact.text);
});

test('categorize structured transport failures without retaining remote text', () => {
  const transport = (status, errorDetails=[]) => ({ code:'fetch-error', message:'private', customErrorData:{status, errorDetails} });
  assert.equal(safeDiagnosticError(transport(429)), 'RATE_OR_QUOTA_LIMIT');
  assert.equal(safeDiagnosticError(transport(429,[{'@type':'type.googleapis.com/google.rpc.QuotaFailure',subject:'private'}])), 'QUOTA_EXCEEDED');
  assert.equal(safeDiagnosticError(transport(404)), 'RESOURCE_NOT_FOUND');
  assert.equal(safeDiagnosticError(transport(404,[{reason:'MODEL_NOT_SUPPORTED',message:'private'}])), 'MODEL_UNAVAILABLE');
  assert.equal(safeDiagnosticError(transport(403)), 'ACCESS_DENIED');
  assert.equal(safeDiagnosticError(transport(400)), 'INVALID_MODEL_REQUEST');
  assert.equal(aiHttpStatus(transport(429)), 429);
  assert.equal(aiHttpStatus(transport('429 private')), null);
});

test('normalize only SDK-reported sources and reject policy mismatches', () => {
  assert.equal(observedSource('ONLY_ON_DEVICE', InferenceSource.ON_DEVICE), 'ON_DEVICE');
  assert.equal(observedSource('ONLY_IN_CLOUD', InferenceSource.IN_CLOUD), 'IN_CLOUD');
  assert.equal(observedSource('PREFER_ON_DEVICE', InferenceSource.IN_CLOUD), 'IN_CLOUD');
  assert.throws(() => observedSource('ONLY_ON_DEVICE', InferenceSource.IN_CLOUD));
  assert.throws(() => observedSource('PREFER_ON_DEVICE', undefined));
});

test('retain only known categories and HTTP status numbers from App Check errors', () => {
  for (const status of [403, '429', 599]) assert.equal(appCheckHttpStatus({ customData: { httpStatus: status } }), Number(status));
  for (const status of [null, 200, 600, 400.1, '403 response body', '400\n', {}, ['403']]) {
    assert.equal(appCheckHttpStatus({ customData: { httpStatus:status } }), null);
  }
  assert.equal(appCheckHttpStatus({message:'HTTP 403 with a private message'}), null);
  assert.equal(safeDiagnosticError({code:'appCheck/fetch-status-error',message:'private'}), 'appCheck/fetch-status-error');
  assert.equal(safeDiagnosticError({code:'fetch-error',message:'private'}), 'ai/fetch-error');
  assert.equal(safeDiagnosticError({code:'ai/private-code',message:'private'}), 'DIAGNOSTIC_FAILED');
});
