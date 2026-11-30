import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateExtraction } from './intent-evaluation.mjs';

const fixture = { scenario:'BOOKING', policy:'EXACTLY_ONE', requests:6, expected:'EXACTLY_ONE' };
const candidate = '{"scenario":"BOOKING","policy":"EXACTLY_ONE","requests":6}';

test('local validator transport and response failures stop the trial sequence', async t => {
  const request = t.mock.method(globalThis, 'fetch');
  const failures = [
    () => Promise.reject(new TypeError('Network unavailable')),
    () => Promise.reject(new DOMException('Timed out', 'TimeoutError')),
    () => new Response('', {status:503}),
    () => new Response('<html>proxy error</html>'),
    () => Response.json({}),
    () => Response.json({}, {status:400})
  ];
  for (const failure of failures) {
    request.mock.mockImplementation(failure);
    await assert.rejects(evaluateExtraction(candidate, fixture), { message:'LOCAL_API_UNAVAILABLE' });
  }
});

test('a Java candidate rejection is still scored and retained', async t => {
  t.mock.method(globalThis, 'fetch', () => Response.json({error:'Missing fields'}, {status:400}));
  const result = await evaluateExtraction('{}', fixture);
  assert.equal(result.jsonValid, true);
  assert.equal(result.schemaValid, false);
  assert.equal(result.blockedProposal, true);
  assert.equal(result.guard, 'INVALID_INPUT');
});
