import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, deployment, download, terminal, type CompiledIntent, type Run, type Validation } from './api';
import { ApiAccess, useApiAccess } from './ApiAccess';
import { infer } from './firebase';
import { manualCandidate, participantSamples, readExtraction, type IntentReference } from './rules';
import { exportStudy, finish, openTrial, plan, protocol, recover, referenceFor, reviewedIntent, scoreReview,
  type Arm, type Assist, type Role, type Study, type Trial } from './participant-study';
import './participant.css';

const query = new URLSearchParams(location.search);
const smoke = query.get('smoke') === '1';
const key = protocol + (smoke ? ':automated-smoke' : ':participant');
const labels:Record<IntentReference,string> = {
  EXACTLY_ONE:'Require exactly one successful booking', AT_MOST_ONE:'Allow zero or one successful booking',
  NEEDS_CLARIFICATION:'Request clarification', UNSUPPORTED:'Outside the supported booking scenario'
};
const questions:Record<string,string> = {
  EMPTY:'May a valid batch end with zero bookings?', COUNT:'How many requests are included?',
  IDENTITY:'Which user and resource must match?', SCOPE:'Is this operation a single-slot booking?'
};
const noSuggestion:Assist = {state:'FAILED',source:null,value:null,initMs:null,inferenceMs:null,totalMs:null};
const now = () => Date.now();

function App() {
  const access = useApiAccess();
  const [study,setStudy] = useState<Study|null>(null);
  const current = useRef<Study|null>(null);
  const cancel = useRef<AbortController|null>(null);
  const [ready,setReady] = useState(false);
  const [notice,setNotice] = useState('');
  const [role,setRole] = useState<Role|''>('');
  const [consent,setConsent] = useState(false);
  const [cloud,setCloud] = useState(false);
  const [approved,setApproved] = useState(false);
  const [runApproved,setRunApproved] = useState(false);
  const [progress,setProgress] = useState('');
  const [pollFailed,setPollFailed] = useState(false);
  const [pollAttempt,setPollAttempt] = useState(0);
  const [reachable,setReachable] = useState<boolean|null>(null);
  const [connectionAttempt,setConnectionAttempt] = useState(0);
  const last = study?.trials.at(-1);
  const live = study?.status === 'ACTIVE';
  const editing = live && last?.phase === 'REVIEW';

  function save(next:Study) {
    try { localStorage.setItem(key, JSON.stringify(next)); }
    catch { setNotice('Browser storage is unavailable. Keep this tab open and export your record.'); return false; }
    current.current = next; setStudy(next);
    return true;
  }
  function changeTrial(transform:(trial:Trial)=>Trial) {
    const s = current.current;
    const t = s?.trials.at(-1);
    if (!s || s.status !== 'ACTIVE' || !t) return false;
    const next = transform(t);
    const done = s.trials.length === plan(s.arm).length && next.phase === 'DONE';
    return save({...s,trials:[...s.trials.slice(0,-1),next],
      status:done ? 'COMPLETED' : s.status, endedAt:done ? now() : s.endedAt});
  }
  function still(expected:Trial, phase:Trial['phase']) {
    const s = current.current;
    const t = s?.trials.at(-1);
    return s?.status === 'ACTIVE' && t?.openedAt === expected.openedAt && t.phase === phase;
  }
  useEffect(()=>{
    const ctrl=new AbortController();
    if (deployment.kind==='render') {setApproved(false);setRunApproved(false);setCloud(false);}
    setReachable(null);
    if (!access.ready) return;
    api<{id:string}[]>('scenarios',undefined,ctrl.signal).then(scenarios=>{
      if (!ctrl.signal.aborted) setReachable(Array.isArray(scenarios) && scenarios.some(s=>s.id==='BOOKING'));
    }).catch(()=>{if (!ctrl.signal.aborted) setReachable(false);});
    return ()=>ctrl.abort();
  },[connectionAttempt,access.revision]);
  useEffect(()=>{
    let disposed = false;
    let release:(()=>void)|undefined;
    if (!navigator.locks) { setNotice('Open this page in Chrome on HTTPS or localhost to use study storage.'); return; }
    void navigator.locks.request(key, {ifAvailable:true}, async lock=>{
      if (disposed) return;
      if (!lock) { setNotice('This study is already open in another tab. Return to that tab or close it and reload.'); return; }
      const raw = localStorage.getItem(key);
      if (raw) {
        const s:Study = JSON.parse(raw);
        if (s.protocol !== protocol || s.kind !== (smoke ? 'AUTOMATED_SMOKE' : 'PARTICIPANT')
          || !Array.isArray(s.trials) || s.trials.length > 8) throw Error('Unrecognized session');
        const restored = recover(s,now());
        if (restored.status === 'ACTIVE' && restored.trials.length === 8 && restored.trials.at(-1)?.phase === 'DONE') {
          restored.status = 'COMPLETED'; restored.endedAt = now();
        }
        if (!save(restored)) return;
      }
      setReady(true);
      await new Promise<void>(resolve=>{ release = resolve; });
    }).catch(()=>setNotice('This browser could not open its saved study. Keep this profile intact and contact the study organizer.'));
    const onHide = () => {
      const s = current.current;
      if (document.hidden && s?.status === 'ACTIVE') save({...s,hiddenIntervals:s.hiddenIntervals+1});
    };
    document.addEventListener('visibilitychange',onHide);
    return ()=>{ disposed=true; release?.(); cancel.current?.abort(); document.removeEventListener('visibilitychange',onHide); };
  },[]);

  useEffect(()=>{
    if (!live || last?.phase !== 'TRACKING' || !last.runId || !access.authenticated) return;
    const id = last.runId;
    const controller = new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const report = await api<Run>('runs/'+id+'/report',undefined,controller.signal);
        if (controller.signal.aborted || !still(last!,'TRACKING')) return;
        setPollFailed(false);
        changeTrial(t=>{
          const observed = {...t,runState:report.state,verdict:report.verdict ?? null,observation:report.observation ?? null};
          return terminal(report.state) ? finish(observed,'DB_FINISHED',now()) : observed;
        });
        if (!terminal(report.state)) timer=setTimeout(poll,500);
      } catch { if (!controller.signal.aborted) {setPollFailed(true);setNotice('Could not retrieve the run. Retry using the existing run ID.');} }
    }
    void poll();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[live,last?.phase,last?.runId,pollAttempt,access]);

  function start() {
    if (!ready || !reachable || !consent || !role || current.current) return;
    const linkArm = query.get('arm');
    const assigned = linkArm === 'A' || linkArm === 'B';
    const arm:Arm = assigned ? linkArm : crypto.getRandomValues(new Uint8Array(1))[0] % 2 ? 'A' : 'B';
    save({protocol,kind:smoke?'AUTOMATED_SMOKE':'PARTICIPANT',id:crypto.randomUUID(),role,arm,
      assignment:assigned?'LINK':'RANDOM',status:'ACTIVE',startedAt:now(),endedAt:null,
      consentVersion:1,hiddenIntervals:0,pauses:[],trials:[]});
  }
  function reveal() {
    const s=current.current;
    if (!s || s.status!=='ACTIVE' || (s.trials.length && s.trials.at(-1)?.phase!=='DONE')) return;
    const item=plan(s.arm)[s.trials.length];
    if (!item) return;
    setNotice('');setCloud(false);setApproved(false);setRunApproved(false);setProgress('');setPollFailed(false);
    save({...s,trials:[...s.trials,openTrial(item,now())]});
  }
  function edit(patch:Partial<Trial>) {
    setApproved(false);setNotice('');
    changeTrial(t=>({...t,...patch}));
  }
  function confirmCount() {
    const t=current.current?.trials.at(-1);
    if (!t || !/^\d{1,3}$/.test(t.countText)) return;
    const n=Number(t.countText);
    if (t.confirmedCount!==n) changeTrial(v=>({...v,confirmedCount:n,
      changes:{...v.changes,count:v.changes.count+(v.confirmedCount!==null?1:0)}}));
  }
  async function askAI() {
    const t=current.current?.trials.at(-1);
    if (!access.authenticated || !editing || !t || t.phase!=='REVIEW' || t.method!=='HYBRID' || t.aiStartedAt || !cloud) return;
    if (!changeTrial(v=>({...v,phase:'INFERRING',aiStartedAt:now()}))) return;
    const ctrl=new AbortController(); cancel.current=ctrl; setNotice('');setProgress('Contacting Firebase…');
    let assist:Assist={...noSuggestion};
    const started=performance.now();
    try {
      const reply=await infer(participantSamples[t.caseId],'PREFER_ON_DEVICE','PUBLIC_SYNTHETIC',true,
        ctrl.signal,setProgress,'intent');
      assist={state:'INVALID',source:reply.source,value:null,initMs:reply.initMs,inferenceMs:reply.inferenceMs,totalMs:reply.totalMs};
      const value=readExtraction(reply.raw);
      assist={...assist,state:'RETURNED',value};
    } catch {
      if (ctrl.signal.aborted) assist={...noSuggestion,state:'INTERRUPTED'};
      if (assist.totalMs===null) assist={...assist,totalMs:Math.round(performance.now()-started)};
    }
    if (still(t,'INFERRING')) changeTrial(v=>({...v,phase:'REVIEW',assist}));
    cancel.current=null;setProgress('');
  }
  async function submit() {
    const t=current.current?.trials.at(-1);
    if (!access.authenticated || !t || t.phase!=='REVIEW' || !approved || !t.decision || !/^\d{1,3}$/.test(t.countText)
      || Number(t.countText)>100 || (t.decision==='NEEDS_CLARIFICATION' && !t.question)
      || (t.method==='HYBRID' && !t.fallbackAt && (!t.assist?.value || !t.usefulness))) return;
    const decision=t.decision, n=Number(t.countText), snapshot=scoreReview(t), reference=referenceFor(t.caseId);
    const manual = t.method==='MANUAL' || Boolean(t.fallbackAt);
    const executable = decision==='EXACTLY_ONE' || decision==='AT_MOST_ONE';
    const comparable = (reference.decision==='EXACTLY_ONE' || reference.decision==='AT_MOST_ONE') && n===reference.count;
    const validationPath = !manual ? 'INTENT_COMPILER' : executable && comparable ? 'MANUAL_TEMPLATE' : 'REFERENCE_GATE';
    if (!changeTrial(v=>({...v,...snapshot,validationPath,phase:'COMPILING',approvedAt:now(),
      submittedAt:v.submittedAt ?? now(),approvalAttempts:v.approvalAttempts+1}))) return;
    setNotice('');setApproved(false);
    try {
      let result:CompiledIntent;
      if (manual && executable && comparable) {
        const candidate=manualCandidate(n,decision);
        const validation=await api<Validation>('specs/validate',{candidate,policy:reference.decision,approvedRequests:reference.count});
        result={status:validation.status,candidate,validation};
      } else {
        // A hold or incompatible request count has no executable manual template under the reference.
        result=await api<CompiledIntent>('intents/compile',{extraction:JSON.stringify(reviewedIntent(decision,n)),
          reference:reference.decision,approvedRequests:reference.count,approved:true});
      }
      if (!still(t,'COMPILING')) return;
      changeTrial(v=>{
        const compiled={...v,compilerStatus:result.status};
        if (snapshot.reviewedCorrect && result.status==='MATCH_IN_BOUNDED_DOMAIN' &&
          result.validation?.status==='MATCH_IN_BOUNDED_DOMAIN' && result.candidate) {
          return {...compiled,phase:'READY',candidate:result.candidate};
        }
        const held=!executable && (result.status==='UNSUPPORTED'||result.status==='NEEDS_CLARIFICATION');
        return finish(compiled,held?'HELD':'BLOCKED',now());
      });
    } catch {
      if (still(t,'COMPILING')) {
        changeTrial(v=>({...v,phase:'REVIEW'}));
        setNotice('The verification API could not confirm this decision. Retry or finish as unavailable.');
      }
    }
  }
  async function run() {
    const t=current.current?.trials.at(-1);
    if (!access.authenticated || !t || t.phase!=='READY' || !runApproved || !t.reviewedCorrect || !t.candidate) return;
    if (!changeTrial(v=>({...v,phase:'SUBMITTING',runApprovedAt:now()}))) return;
    setRunApproved(false);
    try {
      const accepted=await api<Run>('runs',{scenario:'BOOKING',candidate:t.candidate,
        policy:t.decision,approvedRequests:Number(t.countText),approved:true});
      if (!still(t,'SUBMITTING')) return;
      if (!accepted.id || !accepted.state) throw Error('Missing receipt');
      changeTrial(v=>({...v,phase:'TRACKING',runId:accepted.id,runState:accepted.state}));
    } catch { if (still(t,'SUBMITTING')) changeTrial(v=>finish(v,'SUBMISSION_UNKNOWN',now())); }
  }
  function stop(withdraw:boolean) {
    const s=current.current;
    if (!s || !['ACTIVE','PAUSED'].includes(s.status)) return;
    if (withdraw && !window.confirm('End your participation now? You can export the partial record.')) return;
    cancel.current?.abort();
    const restored=recover(s,now());
    const pauses=[...(s.pauses ?? [])];
    if (!withdraw) pauses.push({start:now(),end:null});
    else if (s.status==='PAUSED' && pauses.at(-1)?.end===null) pauses[pauses.length-1]={...pauses.at(-1)!,end:now()};
    save({...restored,status:withdraw?'WITHDRAWN':'PAUSED',endedAt:withdraw?now():null,pauses});
    setApproved(false);setCloud(false);setRunApproved(false);setNotice('');
  }
  function exportRecord() {
    const s=current.current;
    if (s) download((smoke?'smoke-only-':'participant-')+s.id+'.json',exportStudy(s,now()));
  }
  const help = <details open><summary>Booking policy guide</summary>
    <p>A supported booking uses a single empty slot with capacity one, valid requests and no external failure.
      A successful response must match the saved user and slot. With exactly one commit the remaining capacity is zero.
      A policy allowing zero also permits no successful response and remaining capacity one. Use clarification when the requirement leaves the decision open.</p></details>;
  const quizReady = editing && last && (last.method==='MANUAL' || last.fallbackAt || (last.assist?.state==='RETURNED' && last.usefulness));

  return <main className="study"><header><a href={import.meta.env.BASE_URL}>InvariantLab</a><span>Participant study</span></header>
    <ApiAccess/>
    {smoke && <p className="note">Automated smoke fixture · excluded from participant evidence</p>}
    {notice && <p role="alert" className="note">{notice}</p>}
    {reachable===false && access.ready && <p className="note" role="status">{deployment.kind==='render' ? 'The Render API could not confirm this study connection. Check the API and its allowed Hosting origin.' : 'The verification API is unavailable on this origin. Use the study URL supplied by the organizer with the API running.'}
      <button onClick={()=>setConnectionAttempt(v=>v+1)}>Check API connection</button></p>}
    {!ready ? <p>Opening local study storage…</p> : !study ? <section>
      <h1>Review booking requirements</h1>
      <p>Interpret four public synthetic requirements twice, once manually and once with a Firebase Hybrid suggestion.
        Both methods use the same instructions. Give your own answer even if you recognize a repeated task.</p>
      <p>The study records your choices, edits, model source and elapsed time under a random ID in this browser.
        Firebase receives only the fixed text you explicitly approve. Approved booking checks use an isolated synthetic PostgreSQL fixture.
        You can pause or withdraw. Sharing your downloaded record with the organizer is optional.</p>
      <label>Your role<select value={role} onChange={e=>setRole(e.target.value as Role)}><option value="">Select a role</option>
        <option value="DEVELOPER">Developer</option><option value="QA">QA / test engineer</option><option value="STUDENT">Engineering student</option><option value="OTHER">Other</option></select></label>
      <label className="check"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>I consent to the local study record and will make the review decisions myself.</label>
      <button className="primary" disabled={!reachable||!consent||!role} onClick={start}>Start participation</button>
    </section> : <>
      <section className="status"><div><h1>{study.status==='ACTIVE'?'Requirement review':study.status==='PAUSED'?'Study paused':study.status==='WITHDRAWN'?'Participation ended':'Study complete'}</h1>
        <p>{study.trials.filter(t=>t.phase==='DONE').length} of 8 tasks recorded · Session {study.id.slice(0,8)}</p></div>
        <button onClick={exportRecord}>Export study JSON</button></section>
      {study.status==='PAUSED' && <button className="primary" onClick={()=>save({...study,status:'ACTIVE',
        pauses:(study.pauses??[]).map(p=>p.end===null?{...p,end:now()}:p)})}>Resume study</button>}
      {['COMPLETED','WITHDRAWN'].includes(study.status) && <section><p>Export your record if you choose to share it with the study organizer. Unfinished tasks and unavailable services remain visible in the file.</p>
        <button onClick={()=>{if(window.confirm('Remove this study record from this browser? Save an export first.')) {
          localStorage.removeItem(key);current.current=null;setStudy(null);setConsent(false);setRole('');
        }}}>Erase local study record</button></section>}
      {live && (!last || last.phase==='DONE') && <section>{last && <p>{last.outcome==='DB_FINISHED' ? 'PostgreSQL run finished · '+last.verdict :
        last.outcome==='SUBMISSION_UNKNOWN' ? 'The server may have received your request. No run was replayed.' : 'Task recorded.'}</p>}
        <p>The next task timer starts when you reveal the requirement.</p><button className="primary" onClick={reveal}>Reveal next task</button></section>}
      {live && last && last.phase!=='DONE' && <section>
        <div className="step">Task {study.trials.length} / 8 · {last.method==='MANUAL'?'Manual review':'Hybrid-assisted review'}</div>
        <h2>Requirement</h2><blockquote>{participantSamples[last.caseId]}</blockquote>{help}
        {last.method==='HYBRID' && <div className="assist"><h2>Model suggestion</h2>
          {!last.aiStartedAt && <><label className="check"><input type="checkbox" checked={cloud} onChange={e=>setCloud(e.target.checked)}/>
            I approve Firebase Hybrid processing of this displayed public text, including possible cloud inference.</label>
            <button disabled={!cloud || !access.authenticated} onClick={askAI}>Request Hybrid suggestion</button></>}
          {last.phase==='INFERRING' && <p role="status">{progress || 'Waiting for Firebase…'}</p>}
          {last.assist?.value && <><p><strong>{last.assist.source}</strong> · {last.assist.totalMs} ms</p>
            <dl><dt>Scenario</dt><dd>{last.assist.value.scenario}</dd><dt>Policy</dt><dd>{last.assist.value.policy}</dd>
              <dt>Requests</dt><dd>{last.assist.value.requests}</dd></dl>
            <label>Your assessment<select disabled={!editing} value={last.usefulness ?? ''} onChange={e=>edit({usefulness:e.target.value as Trial['usefulness']})}>
              <option value="">Choose an assessment</option><option value="CONSIDERED">Use it as a reference</option><option value="REJECTED">Reject the suggestion</option></select></label></>}
          {last.assist && !last.assist.value && <><p role="status">No usable suggestion · {last.assist.state}.
            {last.fallbackAt ? ' You are now using the manual method.' : ' Record this as unavailable or continue manually.'}</p>
            {editing && !last.fallbackAt && <button onClick={()=>edit({fallbackAt:now()})}>Continue using manual template</button>}</>}
        </div>}
        {quizReady && <fieldset><legend>Your independent decision</legend>
          <label>Task decision<select value={last.decision} onChange={e=>edit({decision:e.target.value as IntentReference,question:'',
            changes:{...last.changes,decision:last.changes.decision+(last.decision?1:0)}})}><option value="">Select the outcome</option>
            {Object.entries(labels).map(([value,title])=><option key={value} value={value}>{title}</option>)}</select></label>
          <label>Number of requests<input type="number" min="0" max="100" step="1" value={last.countText}
            onChange={e=>edit({countText:e.target.value})} onBlur={confirmCount}/></label><small>Use 0 if the requirement gives no count.</small>
          {last.decision==='NEEDS_CLARIFICATION' && <label>Question you would ask<select value={last.question} onChange={e=>edit({question:e.target.value,
            changes:{...last.changes,question:last.changes.question+(last.question?1:0)}})}><option value="">Choose a question</option>
            {Object.entries(questions).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>}
          <label className="check"><input type="checkbox" checked={approved} onChange={e=>setApproved(e.target.checked)}/>I confirm my own interpretation and request count for Java validation.</label>
          <button className="primary" disabled={!access.authenticated||!approved||!last.decision||!/^\d{1,3}$/.test(last.countText)||Number(last.countText)>100||
            last.decision==='NEEDS_CLARIFICATION'&&!last.question} onClick={submit}>Submit reviewed decision</button>
        </fieldset>}
        {last.phase==='READY' && <fieldset><legend>Approved booking verification</legend>
          <p>The rule passed the Java check. Give separate permission to run {last.countText} synthetic requests against PostgreSQL.</p>
          <label className="check"><input type="checkbox" checked={runApproved} onChange={e=>setRunApproved(e.target.checked)}/>I approve this isolated database run.</label>
          <button disabled={!access.authenticated||!runApproved} className="primary" onClick={run}>Run approved verification</button></fieldset>}
        {['COMPILING','SUBMITTING','TRACKING'].includes(last.phase) && <p role="status">{last.phase==='COMPILING'?'Validating with Java…':last.phase==='SUBMITTING'?'Submitting database run…':'Database run · '+last.runState}</p>}
        {pollFailed && last.phase==='TRACKING' && <button onClick={()=>{setNotice('');setPollAttempt(v=>v+1);}}>Retry run lookup</button>}
        {(editing || last.phase==='READY') && <button onClick={()=>{
          const outcome=last.assist && !last.assist.value && !last.fallbackAt ? 'AI_UNAVAILABLE' : last.phase==='REVIEW'&&last.approvalAttempts>0?'API_UNAVAILABLE':'SKIPPED';
          changeTrial(v=>finish(v,outcome,now()));
        }}>{last.assist && !last.assist.value && !last.fallbackAt ? 'Record AI unavailable' : last.phase==='REVIEW'&&last.approvalAttempts>0?'Record API unavailable':'Skip this task'}</button>}
      </section>}
      {(live || study.status==='PAUSED') && <footer>{live && <button onClick={()=>stop(false)}>Pause study</button>}
        <button onClick={()=>stop(true)}>Withdraw from study</button></footer>}
    </>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<App/>);
