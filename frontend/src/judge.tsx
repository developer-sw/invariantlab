import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import capture from '../../benchmarks/production-booking-20261130.json';
import receipt from '../../benchmarks/production-booking-check-20261130.json';
import original from '../../benchmarks/production-booking-20261130.json?url&no-inline';
import check from '../../benchmarks/production-booking-check-20261130.json?url&no-inline';
import study from '../../benchmarks/intent-firebase-summary-20261130.json?url&no-inline';
import hybrid from '../../benchmarks/firebase-hybrid-document-rule-20261130.json?url&no-inline';
import './judge.css';

const {report, browserAppCheck, candidateOrigin, compactReview} = capture;
const observed = report.observation;
const seconds = (ms:number) => (ms / 1000).toFixed(3) + ' s';
const labels:Record<string,string> = {COMMITTED:'Committed rows',SUCCESSES:'Success responses',REMAINING:'Slots left',
  SLOT_MATCH:'Correct slot',WINNER_MATCH:'Correct winners'};
const assertions = (JSON.parse(report.candidate) as {assertions:{field:string;op:string;value:string}[]}).assertions;

function Review() {
  const [fault,setFault] = useState(false);
  const users = fault ? observed.reportingControl.successfulUsers : observed.successfulUsers;
  const sameWinners = users.length === observed.committedUsers.length && users.every((id,i)=>id === observed.committedUsers[i]);
  const values:Record<string,string> = {COMMITTED:String(observed.committed),SUCCESSES:String(users.length),
    REMAINING:String(observed.remaining),SLOT_MATCH:String(observed.slotMatch),WINNER_MATCH:String(sameWinners)};
  const passed = assertions.every(row => row.op === 'EQ' && values[row.field] === row.value);
  return <>
    <nav className="review-nav"><a href="/">InvariantLab</a><a href="/#workspace">Operator workbench ↗</a></nav>
    <div className="review-body">
      <header><p className="kicker">Production run review</p><h1>Who booked the last slot?</h1>
        <p>Twenty valid requests competed for one booking. Inspect what PostgreSQL committed, what clients heard back, and what changes when the report names the wrong winner.</p>
      </header>
      <section aria-labelledby="compare"><h2 id="compare">Compare the outcomes</h2>
        <p>Switch between the stored observation and the read-only reporting fault from the same run.</p>
        <div className="switch" role="group" aria-label="Observation source">
          <button aria-pressed={!fault} onClick={()=>setFault(false)}>Guarded run</button>
          <button aria-pressed={fault} onClick={()=>setFault(true)}>Seeded reporting fault</button>
        </div>
        <div className={'replay '+(passed?'pass':'fail')} aria-live="polite">
          <div><small>PostgreSQL committed user</small><strong>{observed.committedUsers.join(', ')}</strong></div>
          <div><small>Successful response user</small><strong>{users.join(', ')}</strong></div>
          <div><small>Approved rule</small><strong>{passed?'PASS':'FAIL'}</strong></div>
        </div>
        <p>{fault ? 'The reporting replay subtracts one from the response user ID. Counts still match, but the acknowledged user differs from the booking row.' :
          'Both records identify the same synthetic user. The slot started empty with one place and ended with zero places left.'}</p>
        <table><caption>Checks against the approved candidate</caption><thead><tr><th>Condition</th><th>Expected</th><th>Observed</th><th>Result</th></tr></thead>
          <tbody>{assertions.map(row=><tr key={row.field}><th scope="row">{labels[row.field]}</th><td>{row.value}</td><td>{values[row.field]}</td>
            <td>{row.op === 'EQ' && row.value === values[row.field] ? 'Pass' : 'Fail'}</td></tr>)}</tbody></table>
        <p className="note">This browser comparison reads a fixed export. Database execution and Firebase inference require the operator workbench.</p>
      </section>
      <section aria-labelledby="trace"><h2 id="trace">From requirement to rule</h2>
        <p>The operator verified App Check, requested device-only inference, independently approved the policy and request count, and authorized the PostgreSQL run.</p>
        <dl className="timings">{[['App Check',seconds(browserAppCheck.elapsedMs)],['Model initialization',seconds(candidateOrigin.initMs)],
          ['On-device inference',seconds(candidateOrigin.inferenceMs)],['Total AI processing',seconds(candidateOrigin.totalMs)]].map(([label,value])=>
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <p><b>{candidateOrigin.source}</b> · {compactReview.extraction.scenario} / {compactReview.reference} / {compactReview.approvedRequests} requests</p>
        <details><summary>Inspect the Java DSL and oracle recheck</summary><p>The Render report matched the export. Revalidating its candidate returned {receipt.comparedStates} bounded states, {receipt.falseAccept} false accepts and {receipt.falseReject} false rejects.</p><pre>{receipt.dsl.trim()}</pre></details>
      </section>
      <section aria-labelledby="sources"><h2 id="sources">Inspect the source records</h2>
        <p>Run <code>{report.id}</code>. The JSON contains the synthetic booking, its comparison control, and the SDK measurements recorded in Chrome.</p>
        <div className="downloads"><a download="production-booking.json" href={original}>Production export ↓</a>
          <a download="production-check.json" href={check}>Render recheck ↓</a><a download="firebase-study-summary.json" href={study}>54-attempt study ↓</a>
          <a download="document-fallback.json" href={hybrid}>Recorded cloud fallback ↓</a></div>
        <p>The earlier eight-input SDK study scored 4/27 matches for full generation and 19/27 for extraction plus Java compilation. This production run is a separate observation. The participant comparison has no submitted human records.</p>
        <p>An earlier fixed public document requested <code>PREFER_ON_DEVICE</code>. Firebase reported <code>IN_CLOUD</code> and Java accepted the candidate. Edited and sensitive requirements stay on device in the product.</p>
        <a href="https://github.com/developer-sw/invariantlab#run-the-workbench-locally">Run the full workbench with your own local database ↗</a>
      </section>
    </div>
  </>;
}
createRoot(document.getElementById('root')!).render(<Review/>);
