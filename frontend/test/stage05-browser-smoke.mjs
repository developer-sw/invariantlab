import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const origins = ['http://127.0.0.1:5174', 'http://localhost:5174'];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const results = { recordedAt: new Date().toISOString(), browser: browser.version(), controls: [] };
try {
  const context = await browser.newContext();
  await context.route('**/*', route => origins.includes(new URL(route.request().url()).origin)
    ? route.continue() : route.abort());
  const page = await context.newPage();
  for (const origin of origins) {
    // A same-origin JS resource establishes the real browser origin without starting the Firebase application.
    await page.goto(origin + '/measurement.mjs');
    const posted = page.waitForRequest(request =>
      request.url() === origin + '/api/specs/validate' && request.method() === 'POST');
    const controls = await page.evaluate(async () => {
      const { manual } = await import('/core.mjs');
      const { validateWithJava } = await import('/measurement.mjs');
      const candidates = {
        exact: manual(20),
        weak: JSON.stringify({ status: 'READY', parallelRequests: 20, assertions: [{ field: 'COMMITTED', op: 'LE', value: '1' }] }),
        ambiguous: JSON.stringify({ status: 'NEEDS_CLARIFICATION', parallelRequests: 0, assertions: [] }),
        unsupported: JSON.stringify({ status: 'UNSUPPORTED', parallelRequests: 0, assertions: [] })
      };
      const controls = {};
      for (const [name, candidate] of Object.entries(candidates)) controls[name] = await validateWithJava(candidate);
      return controls;
    });
    const sentOrigin = (await (await posted).allHeaders()).origin;
    assert.equal(sentOrigin, origin);
    assert.equal(controls.exact.status, 'MATCH_IN_BOUNDED_DOMAIN');
    assert.equal(controls.exact.comparedStates, 256);
    assert.equal(controls.weak.status, 'REJECTED_ORACLE');
    assert.equal(controls.weak.falseAccept, 127);
    assert.equal(controls.ambiguous.status, 'NEEDS_CLARIFICATION');
    assert.equal(controls.unsupported.status, 'UNSUPPORTED');
    results.controls.push({ origin: sentOrigin, java: controls });
  }
  if (process.env.INVARIANTLAB_STAGE5_REPORT) {
    await writeFile(process.env.INVARIANTLAB_STAGE5_REPORT, JSON.stringify(results, null, 2) + '\n');
  }
  console.log('Chrome verified four fixed Java controls through each Stage 5 loopback origin.');
} finally {
  await browser.close();
}
