import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, deployment, download, terminal, type CompiledIntent, type Run, type Scenario, type Validation } from './api';
import { ApiAccess, useApiAccess } from './ApiAccess';
import { knownAppCheckCode } from './deployment';
import { infer, verifyAppCheck } from './firebase';
import { candidateForServer, cloudEligible, manualCandidate, readExtraction, samples, type Classification, type Extraction, type IntentReference, type Route, type ScenarioId } from './rules';
import { EvidenceLibrary, HowTo, ObservationSummary, PointsProtocol, ProtocolPreview, ValidationResult, WorkflowNav } from './WorkbenchPanels';
import './style.css';

type Evidence = { mode: Route | 'MANUAL_TEMPLATE', source?: string, initMs?: number | null,
  method?: 'FULL_GENERATION'|'COMPACT_EXTRACTION', inferenceMs?: number, totalMs: number };
const message = (e: unknown) => e instanceof Error ? e.message : 'Operation failed.';
const pretty = (data: unknown) => JSON.stringify(data, null, 2);

function App() {
  const access = useApiAccess();
  const [catalog, setCatalog] = useState<Scenario[]>([]);
  const [catalogError, setCatalogError] = useState('');
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [scenario, setScenario] = useState<ScenarioId>('BOOKING');
  const [requirement, setRequirement] = useState<string>(samples.explicit);
  const [classification, setClassification] = useState<Classification>('PUBLIC_SYNTHETIC');
  const [mode, setMode] = useState<Route>('ONLY_ON_DEVICE');
  const [consent, setConsent] = useState(false);
  const [requests, setRequests] = useState(20);
  const [reference, setReference] = useState<IntentReference|'UNREVIEWED'>('UNREVIEWED');
  const [candidate, setCandidate] = useState('');
  const [extraction, setExtraction] = useState<Extraction|null>(null);
  const [intentApproved, setIntentApproved] = useState(false);
  const [compileStatus, setCompileStatus] = useState('');
  const [manualHold, setManualHold] = useState(false);
  const [zeroDecisionPending, setZeroDecisionPending] = useState(false);
  const [lastConflict, setLastConflict] = useState<{ extraction:Extraction, reference:IntentReference, approvedRequests:number }|null>(null);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [validation, setValidation] = useState<Validation | null>(null);
  const [approved, setApproved] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [pollAttempt, setPollAttempt] = useState(0);
  const [pollError, setPollError] = useState('');
  const [error, setError] = useState('');
  const [activity, setActivity] = useState('');
  const inference = useRef<AbortController | null>(null);
  const [checkingModel, setCheckingModel] = useState(false);
  const [generationError, setGenerationError] = useState('');
  const [checkingApp, setCheckingApp] = useState(false);
  const [appCheckError,setAppCheckError] = useState<string|null>(null);
  const [appCheck, setAppCheck] = useState<{verified:boolean, elapsedMs:number}|null>(null);
  const booking = scenario === 'BOOKING';
  const active = Boolean(run && !terminal(run.state));
  const locked = Boolean(activity) || active;
  const validCount = Number.isInteger(requests) && requests >= 2 && requests <= 20;
  const validIntentCount = Number.isInteger(requests) && requests >= 0 && requests <= 100;
  const decisive = reference === 'EXACTLY_ONE' || reference === 'AT_MOST_ONE';
  const eligibleForCloud = cloudEligible(classification,requirement);
  const canInfer = access.authenticated && Boolean(requirement.trim()) && (mode === 'ONLY_ON_DEVICE' || eligibleForCloud && consent);
  const askZero = reference === 'NEEDS_CLARIFICATION' || zeroDecisionPending || manualHold && reference === 'UNREVIEWED';
  const canCompile = Boolean(access.authenticated && extraction && intentApproved && validIntentCount && reference !== 'UNREVIEWED'
    && !(zeroDecisionPending && decisive && extraction.policy !== 'UNKNOWN'));
  const canSubmit = access.authenticated && validCount && approved && (!booking || (decisive && !zeroDecisionPending && validation?.status === 'MATCH_IN_BOUNDED_DOMAIN'));

  useEffect(() => {
    const abort = new AbortController();
    if (deployment.kind === 'render') {
      setApproved(false); setIntentApproved(false); setConsent(false); setAppCheck(null); setAppCheckError(null);
    }
    setCatalogError(''); setCatalog([]);
    if (!access.ready) return;
    api<Scenario[]>('scenarios', undefined, abort.signal)
      .then(list => {
        if (!Array.isArray(list) || !['BOOKING','POINTS'].every(id=>list.some(row=>row?.id === id && typeof row.label === 'string'))) throw Error('The verification API returned an invalid scenario catalog.');
        if (!abort.signal.aborted) setCatalog(deployment.kind === 'render'
          ? [{id:'BOOKING',label:'Single-slot booking'},{id:'POINTS',label:'Idempotent points debit'}] : list);
      })
      .catch(e => { if (!abort.signal.aborted) setCatalogError(message(e)); });
    return () => abort.abort();
  }, [catalogAttempt,access.revision]);

  useEffect(() => {
    if (!run || terminal(run.state) || !access.authenticated) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const snapshot = await api<Run>('runs/' + run.id, undefined, abort.signal);
        if (abort.signal.aborted) return;
        setRun(snapshot);
        if (!terminal(snapshot.state)) timer = setTimeout(poll, 450);
      } catch (e) { if (!abort.signal.aborted) setPollError(message(e)); }
    };
    void poll();
    return () => { abort.abort(); clearTimeout(timer); };
  }, [run?.id, active, pollAttempt,access]);

  function invalidate() {
    setValidation(null); setApproved(false); setRun(null); setError(''); setGenerationError(''); setPollError('');
    setCompileStatus(''); setIntentApproved(false); setManualHold(false);
    if (extraction) setCandidate('');
  }
  function changeRequirement(text: string, kind: Classification) {
    setRequirement(text); setClassification(kind); setConsent(false); setMode('ONLY_ON_DEVICE');
    setReference('UNREVIEWED'); setZeroDecisionPending(false); setCandidate(''); setExtraction(null); setEvidence(null); setLastConflict(null); invalidate();
  }
  function chooseReference(next: IntentReference|'UNREVIEWED') {
    setReference(next); invalidate();
    if (next === 'EXACTLY_ONE' || next === 'AT_MOST_ONE') setZeroDecisionPending(false);
    else if (evidence?.mode === 'MANUAL_TEMPLATE') { setCandidate(''); setEvidence(null); setManualHold(true); }
  }
  function useTemplate() {
    invalidate();
    setExtraction(null); setCandidate(''); setEvidence(null);
    if (!decisive || zeroDecisionPending) { setManualHold(true); return; }
    const start = performance.now();
    setCandidate(manualCandidate(requests, reference));
    setEvidence({ mode: 'MANUAL_TEMPLATE', totalMs: performance.now() - start });
  }
  async function generate(output: 'candidate'|'intent') {
    invalidate(); setEvidence(null); setCandidate(''); setExtraction(null);
    const abort = new AbortController();
    inference.current = abort;
    setCheckingModel(true); setActivity('Preparing Firebase…');
    try {
      const { raw, ...timing } = await infer(requirement, mode, classification, consent, abort.signal,
        stage => { if (inference.current === abort && !abort.signal.aborted) setActivity(stage); }, output);
      if (!abort.signal.aborted) {
        setEvidence({ ...timing, method:output === 'intent' ? 'COMPACT_EXTRACTION' : 'FULL_GENERATION' });
        if (output === 'intent') {
          const intent = readExtraction(raw);
          setExtraction(intent);
          if (intent.policy === 'UNKNOWN') setZeroDecisionPending(true);
        }
        else setCandidate(raw);
      }
    } catch (e) { if (!abort.signal.aborted) setGenerationError(message(e)); }
    finally {
      if (inference.current === abort) { setCheckingModel(false); setActivity(''); inference.current = null; }
    }
  }
  async function compile() {
    if (!canCompile || !extraction || reference === 'UNREVIEWED') return;
    setActivity('Compiling approved intent…'); setError(''); setCompileStatus(''); setApproved(false); setRun(null);
    setCandidate(''); setValidation(null);
    try {
      const compiled = await api<CompiledIntent>('intents/compile', {
        extraction:JSON.stringify(extraction), reference, approvedRequests:requests, approved:true
      });
      setCompileStatus(compiled.status);
      if (compiled.status === 'CONFLICT') setLastConflict({ extraction, reference, approvedRequests:requests });
      if (decisive && !zeroDecisionPending && compiled.status === 'MATCH_IN_BOUNDED_DOMAIN' && compiled.candidate && compiled.validation?.status === compiled.status) {
        setCandidate(candidateForServer(compiled.candidate)); setValidation(compiled.validation);
      }
    } catch (e) { setError(message(e)); } finally { setActivity(''); }
  }
  function stopWaiting() {
    inference.current?.abort(); inference.current = null;
    setCheckingModel(false); setActivity(''); setError('Stopped waiting. Any late model response will be discarded.');
  }
  async function checkApp() {
    const start = performance.now();
    setAppCheck(null); setAppCheckError(null); setCheckingApp(true);
    try {
      const result = await verifyAppCheck();
      setAppCheck({verified:result.verified, elapsedMs:Math.round(result.elapsedMs)});
    } catch (error) {
      setAppCheckError(knownAppCheckCode(error));
      setAppCheck({verified:false, elapsedMs:Math.round(performance.now() - start)});
    } finally { setCheckingApp(false); }
  }
  async function validate() {
    if (!access.authenticated || !decisive || zeroDecisionPending) return;
    invalidate(); setActivity('Checking candidate…');
    try { setValidation(await api<Validation>('specs/validate', { candidate: candidateForServer(candidate), approvedRequests: requests, policy:reference })); }
    catch (e) { setError(message(e)); } finally { setActivity(''); }
  }
  async function submit() {
    if (!canSubmit) return;
    setActivity('Submitting run…'); setError(''); setPollError('');
    try {
      const input = { scenario, approvedRequests: requests, approved: true };
      setRun(await api<Run>('runs', booking ? { ...input, candidate: candidateForServer(candidate), policy:reference } : input));
      setApproved(false);
    } catch (e) { setError(message(e)); } finally { setActivity(''); }
  }
  async function cancel() {
    if (!run) return;
    setActivity('Requesting cancellation…'); setError('');
    try {
      const snapshot = await api<Run>('runs/' + run.id + '/cancel', {});
      setRun(snapshot); setPollError(''); setPollAttempt(n => n + 1);
    } catch (e) { setError(message(e)); } finally { setActivity(''); }
  }
  async function exportReport() {
    if (!run) return;
    setActivity('Retrieving report…'); setError('');
    try {
      const report = await api<Run>('runs/' + run.id + '/report');
      download('invariantlab-' + run.id + '.json', { report, candidateOrigin: evidence,
        ...(appCheck ? { browserAppCheck:appCheck } : {}),
        ...(extraction ? { compactReview:{ extraction, reference, approvedRequests:requests } } : {}) });
    } catch (e) { setError(message(e)); } finally { setActivity(''); }
  }
  const comparison = run?.observation?.reportingControl as { verdict?: string } | undefined;

  return <div className="shell">
    <a className="skip-link" href="#workspace">Skip to workbench</a>
    <header><div className="topbar"><a className="brand" href="#workspace"><span className="mark" aria-hidden="true"><i/><i/><i/></span>InvariantLab</a>
      <nav className="top-links" aria-label="Main navigation"><a href="#workspace" aria-current="page">Workbench</a>
        <a href="/judge.html">Review a production run</a><a href="#library">Evidence library</a><a href="/participant.html">Participant study</a></nav>
      <div className="connection"><i className={catalog.length && access.ready ? 'online' : ''}/>{deployment.kind === 'invalid' ? 'Configuration error' :
        deployment.kind === 'hosting-preview' ? 'Public preview' : !access.ready ? 'Operator access required' : catalog.length ? (deployment.kind === 'render' ? 'Render API connected' : 'Local API connected') :
        catalogError ? (deployment.kind === 'render' ? 'Render API offline' : 'Local API offline') : 'Connecting to API'}</div></div></header>
    <main id="workspace">
      <div className="intro"><div className="intro-copy"><h1>Invariant workbench</h1>
        <p>Turn a requirement into a checkable rule, then compare what the database stored with what clients saw.</p>
        <HowTo booking={booking}/></div><ProtocolPreview booking={booking} requests={requests}/></div>
      <ApiAccess/>
      {catalogError && access.ready && <div role="status" className="notice">{catalogError} <button onClick={() => setCatalogAttempt(n => n + 1)}>Retry connection</button></div>}
      <div className="layout">
        <aside className="sidebar"><section className="panel inputs"><div className="panel-title"><h2>Test configuration</h2></div>
          <fieldset disabled={locked}>
            <label>Scenario<select value={scenario} onChange={e => {
              setScenario(e.target.value as ScenarioId); setCandidate(''); setExtraction(null); setEvidence(null); invalidate();
            }}>{(catalog.length ? catalog : [{ id:'BOOKING', label:'Capacity-one booking' }, { id:'POINTS', label:'Synthetic points debit' }])
              .map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
            <label>Parallel requests<input type="number" min={extraction ? 0 : 2} max={extraction ? 100 : 20} step="1" value={Number.isNaN(requests) ? '' : requests}
              onChange={e => { setRequests(e.target.valueAsNumber); invalidate(); }}/></label>
            {!validCount && <p className="issue">{extraction ? 'Compact review supports 0–100 requests. Database runs require 2–20.' : 'Choose a whole number from 2 to 20.'}</p>}
            {booking ? <><label>Reference policy<select value={reference} onChange={e => chooseReference(e.target.value as typeof reference)}>
              <option value="UNREVIEWED">Select an independent interpretation…</option>
              <option value="EXACTLY_ONE">Exactly one commit</option><option value="AT_MOST_ONE">At most one commit</option>
              <option value="NEEDS_CLARIFICATION">Requirement needs clarification</option><option value="UNSUPPORTED">Unsupported scenario</option></select></label>
              <p className="hint">{decisive ? reference === 'EXACTLY_ONE' ? 'Require one commit, one successful user, and zero remaining capacity.' :
                'Allow zero commits with full capacity, or one commit with matching success and zero remaining capacity.' :
                'Booking execution is on hold. Select a supported interpretation after reviewing the requirement.'}</p></> :
              <p className="hint">Each worker submits the same synthetic debit. The fixed protocol checks the stored debit, account balance and receipt identity.</p>}
          </fieldset>
        </section><WorkflowNav booking={booking} hasCandidate={Boolean(candidate || extraction)} matched={validation?.status === 'MATCH_IN_BOUNDED_DOMAIN'} hasRun={Boolean(run)}/></aside>
        <div className="work">
          {booking && <><section className="panel" id="requirement-panel"><div className="panel-title"><h2>Requirement</h2>
            <select aria-label="Load a synthetic requirement" disabled={locked} value="" onChange={e => changeRequirement(samples[e.target.value as keyof typeof samples], 'PUBLIC_SYNTHETIC')}>
              <option value="" disabled>Load sample…</option><option value="explicit">Explicit booking rule</option><option value="ambiguous">Ambiguous booking rule</option></select></div>
            <fieldset disabled={locked}>
              <label htmlFor="requirement">English requirement</label><textarea id="requirement" rows={4} maxLength={3000} value={requirement}
                onChange={e => changeRequirement(e.target.value, 'UNKNOWN')}/>
              <div className="pair"><label>Input classification<select value={classification} onChange={e => {
                setClassification(e.target.value as Classification); setConsent(false); setMode('ONLY_ON_DEVICE'); invalidate();
              }}><option value="UNKNOWN">Unclassified</option><option value="SENSITIVE">Sensitive</option><option value="PUBLIC_SYNTHETIC">Public synthetic</option></select></label>
              <label>Firebase inference policy<select value={mode} onChange={e => { setMode(e.target.value as Route); setConsent(false); }}>
                <option value="ONLY_ON_DEVICE">On-device only</option>
                <option value="PREFER_ON_DEVICE" disabled={!eligibleForCloud}>Prefer on-device</option>
                <option value="ONLY_IN_CLOUD" disabled={!eligibleForCloud}>Cloud only</option></select></label></div>
              {classification === 'PUBLIC_SYNTHETIC' && !eligibleForCloud && <p className="hint">Cloud processing is available for the exact built-in public samples.</p>}
              {mode !== 'ONLY_ON_DEVICE' && <label className="check"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)}/>I approve sending this public synthetic requirement to Firebase cloud inference.</label>}
              <p className="hint">The manual template uses your reference policy. Firebase can extract the scenario, policy and count for review, or generate a complete candidate.</p>
              <div className="actions"><button className="primary" disabled={!validCount} onClick={useTemplate}>Use manual template</button>
                <button disabled={!canInfer} onClick={() => generate('intent')}>Extract intent</button>
                <button disabled={!canInfer} onClick={() => generate('candidate')}>Generate candidate</button></div>
            </fieldset>
            {checkingModel && <button onClick={stopWaiting}>Stop waiting for inference</button>}
            {generationError && <div className="notice issue" role="alert"><p>{generationError}</p>
              <p>Continue using your independent reference policy without a model call.</p>
              <button disabled={locked || !validCount} onClick={useTemplate}>Continue with manual review</button></div>}
            <details className="app-check"><summary>Firebase App Check</summary>
              <p className="hint">Verify this browser’s attestation with Firebase. This optional check sends no requirement text.</p>
              <button disabled={locked || checkingApp || !access.authenticated} onClick={checkApp}>Verify App Check</button>
              {checkingApp && <p role="status">Verifying this browser…</p>}
              {appCheck && <p role="status">{appCheck.verified ? 'App Check verified' : 'App Check verification failed'} · {appCheck.elapsedMs} ms</p>}
              {appCheckError && <small>Firebase error category {appCheckError}</small>}
            </details>
          </section>
          {(askZero || manualHold) && <div className="notice" role="status">
            {askZero ? 'May zero reservations commit, or must exactly one valid request receive the booking?' :
              'Does this requirement describe concurrent requests for one capacity-one booking slot?'}
            {' '}Review the requirement, then select the independent reference policy.
            {askZero && <div className="actions"><button disabled={locked} onClick={() => chooseReference('AT_MOST_ONE')}>Zero commits are allowed</button>
              <button disabled={locked} onClick={() => chooseReference('EXACTLY_ONE')}>Exactly one commit is required</button></div>}
          </div>}
          {lastConflict && compileStatus !== 'CONFLICT' && <details className="panel"><summary>Previous Java verdict for this requirement · CONFLICT</summary>
            <p>At that review, the model returned {lastConflict.extraction.scenario}, {lastConflict.extraction.policy} and {lastConflict.extraction.requests} requests.
              The selected reference was {lastConflict.reference} with {lastConflict.approvedRequests} requests.</p></details>}
          {extraction && <section className="panel"><div className="panel-title"><h2>Review extracted intent</h2></div>
            <div className="metrics"><span>Model scenario<strong>{extraction.scenario}</strong></span><span>Model policy<strong>{extraction.policy}</strong></span>
              <span>Model request count<strong>{extraction.requests || 'Unknown'}</strong></span></div>
            <h3>Fixed booking protocol</h3>
            <p className="hint">Assume one initially empty slot with capacity one, all requests valid, and no external failures.</p>
            <table><caption>Checks included in the compiled candidate</caption><thead><tr><th>Field</th><th>Meaning</th></tr></thead><tbody>
              <tr><td>COMMITTED</td><td>Number of stored reservations</td></tr>
              <tr><td>SUCCESSES</td><td>Number of requests reporting success</td></tr>
              <tr><td>REMAINING</td><td>Capacity left in the requested slot</td></tr>
              <tr><td>SLOT_MATCH</td><td>All stored reservations belong to the requested slot</td></tr>
              <tr><td>WINNER_MATCH</td><td>Committed users match the users receiving success</td></tr>
            </tbody></table>
            <p className="hint">Exactly one allows one commit, one success and zero remaining. At most one also allows zero commits, zero successes and one remaining. Both identity checks must hold in every accepted state.</p>
            <p className="hint">Java compares the template with the selected policy over a bounded set of states. Review any additional requirements separately.</p>
            <fieldset disabled={locked}>
              <label className="check"><input type="checkbox" disabled={reference === 'UNREVIEWED'} checked={intentApproved} onChange={e => {
                invalidate(); setIntentApproved(e.target.checked);
              }}/>{decisive ? 'I approve these fixed assumptions, the ' + reference + ' booking policy and ' + requests + ' requests.' :
                'I confirm the selected interpretation for this requirement.'}</label>
              <div><button disabled={!canCompile || !catalog.length} onClick={compile}>Compile approved intent</button></div>
            </fieldset>
            {compileStatus && compileStatus !== 'MATCH_IN_BOUNDED_DOMAIN' && <div className="result"><h3>{compileStatus.replaceAll('_',' ')}</h3>
              <p>Review the requirement and reference settings. You can revise the wording or use the manual template.</p></div>}
          </section>}
          <section className="panel" id="candidate-panel"><div className="panel-title"><h2>Candidate specification</h2></div>
            {evidence && <div className="metrics"><span>Method<strong>{evidence.method === 'COMPACT_EXTRACTION' ? 'Compact intent + Java compiler' : evidence.source ? 'Full generation' : 'Manual template'}</strong></span>
              {evidence.source && <span>Inference source<strong>{evidence.source}</strong></span>}
              {evidence.source && <><span>Mode<strong>{evidence.mode}</strong></span><span>Init<strong>{evidence.initMs == null ? 'Unmeasured' : evidence.initMs + ' ms'}</strong></span>
                <span>Inference<strong>{evidence.inferenceMs} ms</strong></span></>}<span>Total<strong>{Math.round(evidence.totalMs)} ms</strong></span></div>}
            <label>Candidate JSON<textarea className="code" rows={7} spellCheck={false} maxLength={4096} disabled={locked} readOnly={!!extraction} value={candidate}
              placeholder={extraction ? 'Compile the independently approved interpretation to produce a candidate.' : 'Generate a candidate, load a manual template, or enter a booking specification.'}
              onChange={e => { setCandidate(e.target.value); setEvidence(null); invalidate(); }}/></label>
            {!extraction && <button disabled={locked || !access.authenticated || !candidate || !validCount || !catalog.length || !decisive || zeroDecisionPending} onClick={validate}>Validate against reference policy</button>}
            {validation && <ValidationResult validation={validation}/>}
          </section></>}
          {!booking && <PointsProtocol/>}
          <section className="panel" id="execution"><div className="panel-title"><h2>PostgreSQL run</h2></div>
            <p className="hint">The {deployment.kind === 'render' ? 'Render' : 'local'} API creates an isolated fixture and collects the stored state and client responses for this run.</p>
            <label className="check"><input type="checkbox" checked={approved} disabled={locked || !validCount || (booking && (!decisive || zeroDecisionPending || validation?.status !== 'MATCH_IN_BOUNDED_DOMAIN'))}
              onChange={e => setApproved(e.target.checked)}/>I approve the {booking ? 'validated candidate and reference policy' : 'fixed synthetic points protocol'} for {Number.isNaN(requests) ? '—' : requests} requests.</label>
            <div className="actions"><button className="primary" disabled={locked || !catalog.length || !canSubmit} onClick={submit}>Run verification</button>
              {run?.state === 'QUEUED' && <button disabled={Boolean(activity)} onClick={cancel}>Cancel run</button>}</div>
          </section>
          {activity && <p className="notice" role="status">{activity}</p>}
          {error && <p className="notice issue" role="alert">{error}</p>}
          <section className="panel" id="observations"><div className="panel-title"><h2>Run evidence</h2>
            {run && terminal(run.state) && <button disabled={Boolean(activity)} onClick={exportReport}>Export JSON ↓</button>}</div>
            {!run ? <div className="empty"><strong>No run submitted</strong><p>After you approve and run the fixture, its verdict, observations and JSON report will appear here.</p></div> : <>
              <div className="metrics"><span>Execution<strong>{run.state}</strong></span><span>Verdict<strong>{run.verdict ?? (run.state === 'CANCELLED' ? 'No verdict' : 'Pending')}</strong></span></div>
              <p className="runid">Run {run.id}</p>
              {pollError && <div role="alert">{pollError} <button onClick={() => { setPollError(''); setPollAttempt(n => n + 1); }}>Resume polling</button></div>}
              {run.error && <p className="issue">{run.error}</p>}
              {run.observation && <><h3>Database and client observations</h3><ObservationSummary booking={booking} observation={run.observation}/></>}
              {comparison && <><div className="metrics verdicts"><span>Guarded PostgreSQL run<strong>{run.verdict}</strong></span>
                <span>Seeded reporting fault · read-only replay<strong>{comparison.verdict}</strong></span></div>
                <p className="hint">The replay uses this run’s stored records with a shifted client-reported user ID. It performs no database writes.</p></>}
              {run.observation && <details className="record"><summary>Observation record</summary><pre>{pretty(run.observation)}</pre></details>}
            </>}
          </section>
        </div>
      </div>
      <EvidenceLibrary booking={booking}/>
    </main>
    <footer><div><span>InvariantLab</span><a href="/participant.html">Open participant study</a><a href="#workspace">Back to workbench ↑</a></div></footer>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App/>);
