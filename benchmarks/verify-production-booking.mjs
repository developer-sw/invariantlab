import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const read = name => readFile(new URL(name,import.meta.url));
const bytes = await read('production-booking-20261130.json');
const receiptBytes = await read('production-booking-check-20261130.json');
assert.equal(createHash('sha256').update(receiptBytes).digest('hex'),'9060bc3bd65fe8495b36a378ed199a2a088603c60c5e326c09403d0f0fc93049');
const receipt = JSON.parse(receiptBytes);
const {report,browserAppCheck,candidateOrigin,compactReview} = JSON.parse(bytes);
const originalHash = 'b8a583e55d5625c183dbdd4b9334b3b5e4712b09458036e0e621f2eb86dc0892';
assert.equal(createHash('sha256').update(bytes).digest('hex'),originalHash);
assert.equal(receipt.exportSha256,originalHash);
assert.equal(receipt.runId,report.id);
assert.equal(receipt.retainedReportDeepEqual,true);
assert.deepEqual([receipt.oracleStatus,receipt.comparedStates,receipt.falseAccept,receipt.falseReject],
  ['MATCH_IN_BOUNDED_DOMAIN',256,0,0]);
assert.deepEqual(browserAppCheck,{verified:true,elapsedMs:1317});
assert.deepEqual([candidateOrigin.mode,candidateOrigin.source,candidateOrigin.initMs,candidateOrigin.inferenceMs,candidateOrigin.totalMs],
  ['ONLY_ON_DEVICE','ON_DEVICE',5,41636,41641]);
assert.deepEqual(compactReview.extraction,{scenario:'BOOKING',policy:'EXACTLY_ONE',requests:20});
assert.equal(compactReview.reference,report.policy);
assert.equal(compactReview.approvedRequests,report.approvedRequests);
const o=report.observation, control=o.reportingControl;
assert.deepEqual([report.state,report.verdict,o.committed,o.successes,o.remaining,o.slotMatch,o.winnerMatch],['SUCCEEDED','PASS',1,1,0,true,true]);
assert.deepEqual(o.committedUsers,[1]);
assert.deepEqual(o.successfulUsers,o.committedUsers);
assert.deepEqual(control.successfulUsers,o.successfulUsers.map(user=>user-1));
assert.deepEqual([control.winnerMatch,control.verdict],[false,'FAIL']);
for (const {field,op,value} of JSON.parse(report.candidate).assertions) {
  assert.ok(receipt.dsl.split('\n').includes('assert='+field+' '+op+' '+value));
}
console.log('Frozen production export, retained-report check, Java DSL and PostgreSQL observations verified offline.');
