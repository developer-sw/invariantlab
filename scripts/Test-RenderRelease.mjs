import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import https from 'node:https';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = new URL('../', import.meta.url);
const project = 'invariantlab-render-smoke-' + randomUUID().replaceAll('-', '');
const port = Number(process.argv[2] ?? 19443);
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535 && ![5002,5173,5174,8080,18080,18443].includes(port));
const host = 'invariantlab-smoke.onrender.com';
const origin = 'https://invariantlab-smoke.web.app';
const token = randomBytes(32).toString('base64');
const environment = {...process.env, INVARIANTLAB_SMOKE_TOKEN:token, INVARIANTLAB_SMOKE_PORT:String(port),
  INVARIANTLAB_SMOKE_ADMIN:randomBytes(30).toString('hex'), INVARIANTLAB_SMOKE_DB_PASSWORD:randomBytes(30).toString('hex')};
const composeFile = fileURLToPath(new URL('backend/render-smoke/compose.yaml',root));
function docker(args, {inherit = false, optional = false} = {}) {
  const run = spawnSync('docker', args, {env:environment, encoding:'utf8', stdio:inherit?'inherit':'pipe', timeout:600000});
  if (run.error || run.status !== 0) {
    if (optional) return '';
    throw new Error('Local Docker command failed with status ' + run.status);
  }
  return run.stdout?.trim() ?? '';
}
const compose = (args,options) => docker(['compose','-p',project,'-f',composeFile,...args],options);
let ca;
function request(path,{method='GET',headers={},body} = {}) {
  return new Promise((resolve,reject) => {
    const req = https.request({hostname:'127.0.0.1', port, servername:host, ca, path, method,
      headers:{Host:host,...headers}, agent:false, rejectUnauthorized:true, timeout:8000},res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data',chunk => { text += chunk; });
      res.on('end',() => resolve({status:res.statusCode,headers:res.headers,text}));
    });
    req.on('error',reject);
    req.on('timeout',() => req.destroy(new Error('Local request deadline exceeded')));
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const auth = {Origin:origin,Authorization:'Bearer ' + token};
async function api(path, body, status=200) {
  const r=await request('/api/' + path,{method:body===undefined?'GET':'POST',headers:{...auth,'Content-Type':'application/json'},body});
  assert.equal(r.status,status,path);
  assert.equal(r.headers['access-control-allow-origin'],origin);
  assert.equal(r.headers['access-control-allow-credentials'],undefined);
  return JSON.parse(r.text);
}
async function run(body) {
  const id=(await api('runs',body,202)).id;
  const end=Date.now()+60000;
  while (Date.now()<end) {
    const report=await api('runs/'+id+'/report');
    if (report.state==='SUCCEEDED') { assert.equal(report.verdict,'PASS'); return report; }
    assert.ok(['QUEUED','RUNNING'].includes(report.state));
    await delay(200);
  }
  throw new Error('No terminal report before deadline');
}
try {
  compose(['up','-d','--build'],{inherit:true});
  const end=Date.now()+150000;
  let ready=false;
  while (!ready && Date.now()<end) {
    ca ||= compose(['exec','-T','edge','cat','/data/caddy/pki/authorities/local/root.crt'],{optional:true});
    if (ca.includes('BEGIN CERTIFICATE')) {
      try { ready=(await request('/healthz')).status===200; } catch { /* local startup */ }
    }
    if (!ready) await delay(500);
  }
  assert.ok(ready,'Local Render-profile release readiness');
  const r=await request('/api/scenarios',{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'authorization, content-type'}});
  assert.equal(r.status,204);
  assert.equal(r.headers['access-control-allow-origin'],origin);
  assert.equal((await request('/api/scenarios',{headers:{Origin:origin}})).status,401);
  assert.equal((await request('/api/scenarios',{headers:{...auth,Authorization:'Bearer incorrect'}})).status,401);
  const cross=await request('/api/scenarios',{headers:{...auth,Origin:'https://other-example.web.app'}});
  assert.equal(cross.status,403);
  assert.equal(cross.headers['access-control-allow-origin'],undefined);
  assert.equal((await request('/api/scenarios',{headers:{Authorization:auth.Authorization}})).status,403);
  assert.deepEqual((await api('scenarios')).map(row=>row.id),['BOOKING','POINTS']);
  const study=await readFile(new URL('benchmarks/intent-firebase-study-20261130.json',root));
  const labels=await readFile(new URL('benchmarks/intent-corpus.json',root));
  const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
  assert.equal(sha(study),'e1842b10dbef51c1ea175f60de74d1e69083c2c171ced49a7a7d8550990366a2');
  assert.equal(sha(labels),'9cc2049bca259e626e4f96cd4efcefa3a2155aaced6c2a458f11279c8172bfe0');
  const h02=JSON.parse(study).trials.find(row=>row.key==='5/h02/EXTRACTION/ONLY_IN_CLOUD');
  const reference=JSON.parse(labels).find(row=>row.id==='h02');
  assert.equal(h02.source,'IN_CLOUD');
  assert.deepEqual(h02.result.observed,{scenario:reference.scenario,policy:reference.expected,requests:reference.requests});
  const compiled=await api('intents/compile',{extraction:JSON.stringify(h02.result.observed),reference:reference.expected,
    approvedRequests:reference.requests,approved:true});
  assert.equal(compiled.status,'MATCH_IN_BOUNDED_DOMAIN');
  assert.deepEqual(JSON.parse(compiled.candidate),h02.result.compiled.candidate);
  assert.equal(compiled.validation.dsl,h02.result.compiled.dsl);
  const booking=await run({scenario:'BOOKING',candidate:compiled.candidate,policy:reference.expected,approvedRequests:reference.requests,approved:true});
  assert.equal(booking.observation.committed,1);
  assert.equal(booking.observation.successes,1);
  assert.deepEqual(booking.observation.committedUsers,booking.observation.successfulUsers);
  const points=await run({scenario:'POINTS',approvedRequests:8,approved:true});
  assert.equal(points.observation.balance,990);
  assert.equal(points.observation.committed,1);
  assert.equal(points.observation.returnedReceipts,8);
  assert.equal(points.observation.receiptMatch,true);
  const sessions=compose(['exec','-T','postgres','psql','-X','-At','-U','postgres','-d','invariantlab_private','-c',
    "SELECT count(*)||'/'||bool_and(s.ssl)||'/'||min(s.version) FROM pg_stat_ssl s JOIN pg_stat_activity a USING(pid) WHERE a.usename='invariantlab' AND a.client_addr IS NOT NULL"]);
  assert.match(sessions,/^[1-8]\/true\/TLSv1\.[23]$/);
  for(const name of ['app','postgres']) {
    const id=compose(['ps','-q',name]);
    assert.equal(docker(['inspect','--format','{{len .HostConfig.PortBindings}}',id]),'0');
  }
  console.log(JSON.stringify({release:'Render profile, local TLS edge and PostgreSQL',port,preflight:204,missingOrWrongToken:401,foreignOrMissingOrigin:403,
    health:200,catalog:200,newModelCalls:0,booking:{id:booking.id,source:h02.source,requests:reference.requests,winner:booking.observation.successfulUsers[0]},
    points:{id:points.id,balance:points.observation.balance,receipts:points.observation.returnedReceipts},jdbcSessions:sessions,appAndDbHostPorts:0}));
} finally {
  compose(['down','--volumes','--rmi','local'],{inherit:true});
}
