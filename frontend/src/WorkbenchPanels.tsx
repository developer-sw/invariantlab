import type { Run, Validation } from './api';
import history from '../../experiments/stage06-transaction/offline/results.json';
import archivedFixtures from '../../experiments/stage06-transaction/offline/results.json?url&no-inline';
import archivedComparison from '../../experiments/stage07-comparison/results.txt?url&no-inline';
import firebaseRule from '../../benchmarks/firebase-cloud-text-rule-20261130.json?url&no-inline';
import postgresRuns from '../../benchmarks/p0-browser.json?url&no-inline';
import sdkTrials from '../../benchmarks/intent-firebase-study-20261130.json?url&no-inline';
import sdkSummary from '../../benchmarks/intent-firebase-summary-20261130.json?url&no-inline';
import sdkReplay from '../../benchmarks/intent-booking-replay-20261130.json?url&no-inline';

export function ProtocolPreview({booking, requests}: {booking:boolean, requests:number}) {
  const count = Number.isInteger(requests) && requests >= 2 && requests <= 20 ? requests : null;
  return <figure className="protocol-preview">
    <figcaption><span>Protocol preview</span><strong>{booking ? 'Capacity-one booking' : 'Idempotent debit'}</strong></figcaption>
    <div className="diagram" aria-hidden="true"><div className="signals"><i/><i/><i/></div><span className="junction"/>
      <span className="flow-arrow"/><div className="target">{booking ? '1 slot' : '10 pts'}</div><span className="flow-arrow"/>
      <div className="observed"><i/><i/><i/></div></div>
    <div className="diagram-labels"><span>{count === null ? 'Concurrent requests' : count + ' requests'}</span><span>{booking ? 'Shared slot' : 'Shared key'}</span><span>Observation</span></div>
  </figure>;
}

export function HowTo({booking}: {booking:boolean}) {
  return <details className="guide" id="guide"><summary>How to use the workbench</summary>
    <ol>{booking ? <>
      <li>Read the requirement and choose the reference policy independently. Decide whether a run with zero successful bookings is acceptable.</li>
      <li>Choose a manual template, extract the scenario, policy and count with Firebase, or generate a complete candidate. Confirm any extracted intent.</li>
      <li>Validate the candidate. Inspect the compiled DSL and the first counterexample if the bounded oracle finds a disagreement.</li>
      <li>Approve the rule to start concurrent requests on a private PostgreSQL fixture. Inspect the observations and export the JSON report.</li>
    </> : <>
      <li>Choose 2–20 concurrent requests for the fixed points-debit protocol.</li>
      <li>Review the debit amount, expected balance and receipt checks. Approve the run to create its private PostgreSQL fixture.</li>
      <li>Inspect the stored debit, the receipts returned to clients and the rollback balance. Export the report for the run.</li>
    </>}</ol>
  </details>;
}

export function WorkflowNav({booking, hasCandidate, matched, hasRun}: {booking:boolean, hasCandidate:boolean, matched:boolean, hasRun:boolean}) {
  const steps = booking ? [
    ['requirement-panel','Prepare a rule'], ['candidate-panel','Check semantics'], ['execution','Run the fixture'], ['observations','Inspect results']
  ] : [['points-protocol','Review protocol'], ['execution','Run the fixture'], ['observations','Inspect results']];
  const current = hasRun ? steps.length - 1 : booking ? matched ? 2 : hasCandidate ? 1 : 0 : 0;
  return <nav className="workflow" aria-label="Verification workflow"><ol>{steps.map(([id,label],index) =>
    <li key={id}><a href={'#' + id} aria-current={current === index ? 'step' : undefined}>
      <span className="step-dot" aria-hidden="true">{index + 1}</span>{label}</a></li>)}</ol></nav>;
}

export function PointsProtocol() {
  return <section className="panel" id="points-protocol"><div className="panel-title"><h2>Points debit protocol</h2></div>
    <p>The fixture starts with 1,000 synthetic points. Each worker retries the same 10-point debit using the same request key.</p>
    <dl className="protocol-checks"><div><dt>Stored debit</dt><dd>One matching debit leaves a balance of 990.</dd></div>
      <div><dt>Client receipts</dt><dd>All successful retries return the stored receipt. Reusing the key with a different amount must fail.</dd></div>
      <div><dt>Rollback</dt><dd>An interrupted transaction must leave 1,000 points and zero stored debits.</dd></div></dl>
  </section>;
}

export function ValidationResult({validation}: {validation:Validation}) {
  const compared = ['REJECTED_ORACLE','MATCH_IN_BOUNDED_DOMAIN'].includes(validation.status);
  return <div className={'result ' + (validation.status === 'MATCH_IN_BOUNDED_DOMAIN' ? 'match' : 'flagged')} aria-live="polite">
    <span className="source-label">Java bounded oracle</span><h3>{validation.status.replaceAll('_', ' ')}</h3>
    {compared && <><p>{validation.comparedStates} synthetic states · {validation.falseAccept} false accepts · {validation.falseReject} false rejects</p>
      <p>Reference policy {validation.policyVersion}</p>
      {validation.dsl && <details open><summary>Validated DSL</summary><pre>{validation.dsl}</pre></details>}
      {validation.witness != null && <details open><summary>Counterexample</summary>
        <p>The reference and the candidate disagree on this synthetic outcome.</p><pre>{JSON.stringify(validation.witness,null,2)}</pre></details>}</>}
    {validation.status === 'NEEDS_CLARIFICATION' && <p>Should the empty slot always be booked, or may nobody win? Confirm the request count, matching user and slot, and capacity requirements before revising the candidate.</p>}
    {validation.status === 'UNSUPPORTED' && <p>The booking DSL supports one initially empty slot with capacity one. Revise the requirement or select the fixed points scenario.</p>}
  </div>;
}

export function ObservationSummary({booking, observation}: {booking:boolean, observation:NonNullable<Run['observation']>}) {
  const fields = booking ? [
    ['committed','Committed'],['successes','Reported successes'],['remaining','Capacity remaining'],['slotMatch','Correct slot'],['winnerMatch','Correct winners']
  ] : [
    ['committed','Stored debits'],['balance','Final balance'],['distinctReceipts','Distinct receipts'],['receiptMatch','Receipts match'],['rollbackBalance','Balance after rollback']
  ];
  return <dl className="observation-values">{fields.map(([key,label]) => {
    const value = observation[key];
    return <div key={key}><dt>{label}</dt><dd>{typeof value === 'boolean' ? value ? 'Yes' : 'No' : typeof value === 'number' ? value : 'Unavailable'}</dd></div>;
  })}</dl>;
}

export function EvidenceLibrary({booking}: {booking:boolean}) {
  const rows = history.results.filter(row => row.kind === (booking ? 'booking' : 'payment'));
  return <section id="library" className="library"><div className="library-heading"><h2>Evidence library</h2>
    <p>Recorded experiments are available alongside the report for your current run.</p></div>
    <section className="study-evidence"><h3>Firebase SDK comparison · 30 November 2026</h3>
      <p>Eight fixed synthetic English requirements were tested with three inference policies. A control was repeated for each method and policy. Of 54 attempts, 53 produced scored responses. One ended before the diagnostic could verify its inference source.</p>
      <table><caption>Matches to the expected booking policy or hold decision, across all attempts</caption>
        <thead><tr><th>Method</th><th>Matches / attempts</th></tr></thead><tbody>
          <tr><td>Compact extraction and Java compilation</td><td>19 / 27</td></tr>
          <tr><td>Full candidate generation</td><td>4 / 27</td></tr>
        </tbody></table>
      <p>The failed attempt counts in the compact method’s denominator. The compact method changed the prompt, reduced the output to three fields and used Java to generate rules for both booking policies. The comparison covers one browser setup and eight distinct inputs. Participant work is measured separately.</p>
      <div className="source-links">
        <a download="firebase-sdk-54-trials.json" href={sdkTrials}><span>All 54 SDK attempts</span><small>53 responses and 1 error · JSON ↓</small></a>
        <a download="firebase-sdk-comparison-summary.json" href={sdkSummary}><span>Method, mode and source breakdown</span><small>Scoring and denominators · JSON ↓</small></a>
      </div>
      <h3>Two archived SDK responses replayed against PostgreSQL</h3>
      <p>Java recompiled one response for each booking policy. The candidate and DSL matched the archived versions, and both PostgreSQL runs passed with one committed booking. The zero-commit branch was checked by the oracle. The replay made zero new model calls.</p>
      <div className="source-links"><a download="firebase-sdk-postgres-replay.json" href={sdkReplay}><span>SDK response to PostgreSQL replay</span><small>Two database reports and two compile-only conflicts · JSON ↓</small></a></div>
    </section><h3 className="archive-heading">Earlier experiments and browser reports</h3>
    <div className="library-grid"><div className="archive"><details className="history"><summary>Historical SQLite comparison</summary>
      <p>{rows.length} archived {booking ? 'booking' : 'points'} runs · {history.workers} workers per run</p>
      <table><caption>Stage 6 · archived observations</caption><thead><tr><th>Implementation</th><th>Passed</th></tr></thead><tbody>
        {[false, true].map(fixed => { const group = rows.filter(r => r.fixed === fixed); return <tr key={String(fixed)}><td>{fixed ? 'Guarded' : 'Defective'}</td><td>{group.filter(r => r.passed).length} / {group.length}</td></tr>; })}
      </tbody></table></details><a download="stage-06-sqlite-observations.json" href={archivedFixtures}>Download SQLite observations</a></div>
      <div className="source-links">
        <a download="stage-07-oracle-comparison.txt" href={archivedComparison}><span>Bounded oracle comparison</span><small>Stage 7 · TXT ↓</small></a>
        <a download="firebase-cloud-text-rule.json" href={firebaseRule}><span>Verified Firebase rule</span><small>Recorded cloud response · JSON ↓</small></a>
        <a download="archived-postgres-runs.json" href={postgresRuns}><span>PostgreSQL browser reports</span><small>Recorded local runs · JSON ↓</small></a>
      </div></div></section>;
}
