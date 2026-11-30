import assert from 'node:assert/strict';
import test from 'node:test';
import { verifiedRuleEvidence } from './verified-rule.mjs';

const header = 'version=1\nscenario=BOOKING\nparallelRequests=20\nrequires=EMPTY_SLOT,ALL_REQUESTS_VALID,NO_EXTERNAL_FAILURE\n';
const assertions = ['COMMITTED', 'SUCCESSES', 'REMAINING', 'SLOT_MATCH', 'WINNER_MATCH']
  .map((field, i) => ({ field, op:'EQ', value:['1', '1', '0', 'true', 'true'][i] }));
const raw = JSON.stringify({status:'READY', parallelRequests:20, assertions});
const java = { status:'MATCH_IN_BOUNDED_DOMAIN', comparedStates:256, falseAccept:0, falseReject:0, policyVersion:'EXACTLY_ONE/v1',
  dsl:header + assertions.map(c => 'assert=' + c.field + ' ' + c.op + ' ' + c.value + '\n').join('') };
const trial = {case:'exact', mode:'ONLY_IN_CLOUD', source:'IN_CLOUD'};

test('exports only approved vocabulary from a matching pair of SDK candidate and Java DSL', () => {
  const result = verifiedRuleEvidence(raw, {...java,witness:'private-marker'}, {...trial,secret:'private-marker'});
  assert.deepEqual(result.candidate, JSON.parse(raw));
  assert.equal(result.dsl, java.dsl);
  assert.equal(result.assertionCount, 5);
  assert.equal(result.source, 'IN_CLOUD');
  assert.ok(!JSON.stringify(result).includes('private-marker'));
});

test('includes a Java-rejected incomplete oracle under its actual status', () => {
  const partial = JSON.stringify({status:'READY',parallelRequests:20,assertions:assertions.slice(0,1)});
  const result = verifiedRuleEvidence(partial, {...java, dsl:header+'assert=COMMITTED EQ 1\n',
    status:'REJECTED_ORACLE',falseAccept:63}, {...trial,case:'exact_document',mode:'PREFER_ON_DEVICE'});
  assert.equal(result.status, 'REJECTED_ORACLE');
  assert.equal(result.falseAccept, 63);
  assert.equal(result.assertionCount, 1);
});

test('fails closed on raw text, shadowed fields, altered DSL, wrong provenance or inconsistent counters', () => {
  for (const candidate of ['```json\n'+raw+'\n```', raw.replace('"READY"', '"private-marker","status":"READY"'),
    raw.replace('"COMMITTED"', '"REMAINING","f\\u0069eld":"COMMITTED"'), raw.replace('"EQ"', '"private-marker"'),
    raw.replace('"true"', '"false"'), raw.replace('"1"', '"2"'), raw.replace('"1"', '"101"'),
    raw.replace('"COMMITTED"', '"REMAINING"'), raw.replace('"READY"', '"READY","other":"private-marker"')]) {
    assert.equal(verifiedRuleEvidence(candidate, java, trial), null);
  }
  for (const response of [{...java, dsl:java.dsl+'private-marker'}, {...java,dsl:header},
    {...java,falseAccept:2}, {...java,policyVersion:'other'}, {...java,comparedStates:0}, {...java,status:'UNSUPPORTED'}]) {
    assert.equal(verifiedRuleEvidence(raw,response,trial),null);
  }
  for (const route of [{...trial,source:null},{...trial,mode:'ONLY_ON_DEVICE'},{...trial,case:'private-marker'},
    {...trial,case:'exact_document'}]) assert.equal(verifiedRuleEvidence(raw,java,route),null);
});
