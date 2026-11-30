import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { InferenceSource } from 'firebase/ai';
import { candidateForServer, cloudEligible, enforceRoute, manualCandidate, observedSource, readExtraction, samples, participantSamples } from '../src/rules.ts';

test('participant cloud inputs match the four frozen synthetic texts verbatim', async () => {
  const corpus = JSON.parse(await readFile(new URL('../../benchmarks/intent-corpus.json', import.meta.url),'utf8'));
  assert.deepEqual(participantSamples, Object.fromEntries(corpus.filter(x => x.split === 'holdout').map(x => [x.id,x.text])));
  for (const text of Object.values(participantSamples)) {
    for (const mode of ['PREFER_ON_DEVICE','ONLY_IN_CLOUD']) {
      enforceRoute(mode,'PUBLIC_SYNTHETIC',true,false,text);
      assert.throws(() => enforceRoute(mode,'PUBLIC_SYNTHETIC',true,true,text + ' '));
      assert.throws(() => enforceRoute(mode,'PUBLIC_SYNTHETIC',false,true,text));
      assert.throws(() => enforceRoute(mode,'UNKNOWN',true,true,text));
    }
  }
});

for (const policy of ['EXACTLY_ONE', 'AT_MOST_ONE']) {
  test(policy + ' templates preserve raw source and both bounds', () => {
    for (const n of [2, 20]) {
      const raw = manualCandidate(n, policy);
      assert.equal(candidateForServer(raw), raw);
      assert.equal(JSON.parse(raw).parallelRequests, n);
      if (policy === 'AT_MOST_ONE') {
        assert.deepEqual(JSON.parse(raw).alternatives.map(a => a.map(r => r.value)), [
          ['1', '1', '0', 'true', 'true'], ['0', '0', '1', 'true', 'true']
        ]);
      }
    }
  });
}
test('cloud requires explicit consent for public synthetic input', () => {
  for (const classification of ['UNKNOWN', 'SENSITIVE', 'PUBLIC_SYNTHETIC']) {
    for (const mode of ['ONLY_ON_DEVICE', 'PREFER_ON_DEVICE', 'ONLY_IN_CLOUD']) {
      for (const consent of [false, true]) {
        const call = () => enforceRoute(mode, classification, consent, true, samples.explicit);
        if (mode === 'ONLY_ON_DEVICE' || (classification === 'PUBLIC_SYNTHETIC' && consent)) call();
        else assert.throws(call);
      }
    }
  }
  assert.throws(() => enforceRoute('ONLY_ON_DEVICE', 'SENSITIVE', false, false, 'private text'));
});
test('cloud policy checks the captured original text against both fixed fixtures', () => {
  for (const text of Object.values(samples)) {
    assert.equal(cloudEligible('PUBLIC_SYNTHETIC',text),true);
    for (const mode of ['ONLY_IN_CLOUD','PREFER_ON_DEVICE']) {
      enforceRoute(mode,'PUBLIC_SYNTHETIC',true,false,text);
      for (const custom of [text + ' ', text.replace('Twenty','Ten'), 'custom public text']) {
        assert.equal(cloudEligible('PUBLIC_SYNTHETIC',custom),false);
        assert.throws(() => enforceRoute(mode,'PUBLIC_SYNTHETIC',true,true,custom));
      }
      for (const classification of ['SENSITIVE','UNKNOWN']) {
        assert.throws(() => enforceRoute(mode,classification,true,true,text));
      }
    }
  }
  enforceRoute('ONLY_ON_DEVICE','UNKNOWN',false,true,'arbitrary local text');
});
test('require a real SDK source matching the requested policy', () => {
  assert.equal(observedSource('PREFER_ON_DEVICE', InferenceSource.IN_CLOUD, InferenceSource), 'IN_CLOUD');
  assert.equal(observedSource('ONLY_ON_DEVICE', InferenceSource.ON_DEVICE, InferenceSource), 'ON_DEVICE');
  assert.throws(() => observedSource('PREFER_ON_DEVICE', undefined, InferenceSource));
  assert.throws(() => observedSource('ONLY_ON_DEVICE', InferenceSource.IN_CLOUD, InferenceSource));
});
test('prevent forwarding arbitrary model text and overwritten keys', () => {
  const raw = manualCandidate(2, 'EXACTLY_ONE');
  assert.throws(() => candidateForServer(raw.replace('"READY"', '"private text","status":"READY"')));
  assert.throws(() => candidateForServer(raw.replace('"COMMITTED"', '"private text","fi\\u0065ld":"COMMITTED"')));
  assert.throws(() => candidateForServer(raw.replace('"COMMITTED"', '"private text"')));
  assert.throws(() => candidateForServer(raw.replace('"EQ"', '"EQ","extra":"private text"')));
});
test('keep blocked model responses available for semantic validation', () => {
  for (const status of ['NEEDS_CLARIFICATION', 'UNSUPPORTED']) {
    const raw = JSON.stringify({status, parallelRequests:0, assertions:[]});
    assert.equal(candidateForServer(raw), raw);
  }
});

test('compact extraction reconstructs only the three protocol fields and preserves uncertainty', () => {
  for (const data of [
    { scenario:'BOOKING',policy:'UNKNOWN',requests:0 },
    { scenario:'OTHER',policy:'UNKNOWN',requests:100 },
    { scenario:'BOOKING',policy:'AT_MOST_ONE',requests:2 }
  ]) assert.deepEqual(readExtraction(JSON.stringify(data)),data);
});

test('compact parser rejects shadowed or freeform fields and non-integral JSON number syntax', () => {
  const basic = '{"scenario":"BOOKING","policy":"EXACTLY_ONE","requests":2}';
  for (const raw of [
    basic.replace('"BOOKING"', '"private","sc\\u0065nario":"BOOKING"'),
    basic.replace('"EXACTLY_ONE"', '"private"'), basic.replace('2}', '2,"memo":"private"}'),
    basic.replace('2}', '2e0}'), basic.replace('2}', '2.0}'), basic.replace('2}', '"2"}'),
    basic.replace('2}', '101}'), basic.replace('2}', '-1}'), 'private text', '[]'
  ]) assert.throws(() => readExtraction(raw), error => !error.message.includes('private'));
});
