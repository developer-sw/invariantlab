// Real Chrome CORS preflights over loopback HTTPS. The API is a test double.
// All test DNS names resolve to the local server and the ephemeral TLS key is pinned.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, X509Certificate } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { chromium } from 'playwright-core';

const names = {app:'inv-qa-ui.web.app',other:'inv-qa-other.web.app',preview:'inv-qa-preview.firebaseapp.com',api:'inv-qa-api.onrender.com'};
const appOrigin = 'https://'+names.app;
const apiOrigin = 'https://'+names.api;
const token = randomBytes(32).toString('hex');
const wrong = randomBytes(32).toString('hex');
const marker = 'PRIVATE_REQUIREMENT_ONLY_FOR_LOOPBACK_QA';
const diagnostic = 'PRIVATE_SERVER_ERROR_ONLY_FOR_QA';
const root = fileURLToPath(new URL('../',import.meta.url));
async function bundle(origin) {
  const result=await build({root,configFile:false,envFile:false,logLevel:'error',resolve:{dedupe:['firebase']},
    define:{'import.meta.env.VITE_INVARIANTLAB_RENDER_API_ORIGIN':JSON.stringify(origin)},
    build:{write:false,rollupOptions:{input:[join(root,'index.html'),join(root,'participant.html')]}}});
  return new Map(result.output.map(a=>['/'+a.fileName,a.type==='chunk'?a.code:a.source]));
}
const [live,preview] = await Promise.all([bundle(apiOrigin),bundle('')]);
const dir = await mkdtemp(join(tmpdir(),'invariantlab-cors-'));
const keyFile = join(dir,'key.pem'), certFile = join(dir,'cert.pem');
let browser, server;
let releaseCatalog, validRequestArrived;
const waitingForValidRequest = new Promise(r=>{validRequestArrived=r;});
const firstResponse = new Promise(r=>{releaseCatalog=r;});
const calls=[];
let mode='ready',redirectTargets=0;
try {
  const gitOpenSSL = join(process.env.ProgramFiles ?? '', 'Git','usr','bin','openssl.exe');
  const openssl = process.platform==='win32' && existsSync(gitOpenSSL) ? gitOpenSSL : 'openssl';
  const certResult = spawnSync(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN='+names.app,
    '-addext','subjectAltName='+Object.values(names).map(n=>'DNS:'+n).join(','),'-keyout',keyFile,'-out',certFile],{stdio:'ignore',windowsHide:true});
  assert.equal(certResult.status,0,'OpenSSL is required to create a temporary loopback test certificate');
  const cert = await readFile(certFile);
  const spki = new X509Certificate(cert).publicKey.export({type:'spki',format:'der'});
  const pin = createHash('sha256').update(spki).digest('base64');
  server=createServer({key:await readFile(keyFile),cert},async(req,res)=>{
    const hostname = req.headers.host;
    if(hostname!==names.api) {
      if(req.url==='/unexpected-redirect') redirectTargets++;
      if(req.url.startsWith('/api/')) { calls.push({sameOriginApi:true});res.writeHead(404).end();return; }
      const pathname = new URL(req.url,appOrigin).pathname;
      const key=pathname==='/'?'/index.html':pathname, assets=hostname===names.preview?preview:live;
      if(!assets.has(key)){res.writeHead(404).end();return;}
      const type=key.endsWith('.js')?'text/javascript':key.endsWith('.css')?'text/css':key.endsWith('.html')?'text/html':'application/octet-stream';
      res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'}).end(assets.get(key));return;
    }
    const parts=[];for await(const chunk of req) parts.push(chunk);
    const body=Buffer.concat(parts).toString('utf8'), origin=req.headers.origin;
    const authorized=req.headers.authorization==='Bearer '+token;
    calls.push({method:req.method,path:req.url,origin,authorized,hasAuthorization:Boolean(req.headers.authorization),
      hasCookie:Boolean(req.headers.cookie),hasReferrer:Boolean(req.headers.referer),containsPrivate:body.includes(marker),
      requested:req.headers['access-control-request-headers']});
    if(origin!==appOrigin) {res.writeHead(403).end(diagnostic);return;}
    res.setHeader('Access-Control-Allow-Origin',appOrigin);
    if(req.method==='OPTIONS') {
      res.writeHead(204,{'Access-Control-Allow-Methods':'GET, POST','Access-Control-Allow-Headers':'Authorization, Content-Type'}).end();return;
    }
    res.setHeader('Content-Type','application/json');
    if(!authorized){res.writeHead(401).end(JSON.stringify({error:diagnostic}));return;}
    if(mode==='redirect'){res.writeHead(307,{Location:'https://'+names.other+'/unexpected-redirect'}).end();return;}
    if(mode==='error'){res.writeHead(400).end(JSON.stringify({error:diagnostic}));return;}
    if(req.url==='/api/scenarios'){
      validRequestArrived();await firstResponse;
      res.end(JSON.stringify([{id:'BOOKING',label:'Single-slot booking'},{id:'POINTS',label:'Idempotent points debit'}]));return;
    }
    if(req.url==='/api/specs/validate' && req.method==='POST') {
      assert.equal(JSON.parse(body).policy,'EXACTLY_ONE');
      res.end(JSON.stringify({status:'MATCH_IN_BOUNDED_DOMAIN',policyVersion:'EXACTLY_ONE/v1',comparedStates:256,falseAccept:0,falseReject:0,dsl:null,witness:null}));return;
    }
    res.writeHead(404).end('{}');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=server.address().port;
  const maps=Object.values(names).map(n=>'MAP '+n+':443 127.0.0.1:'+port);
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server','--disable-background-networking',
    '--ignore-certificate-errors-spki-list='+pin,'--host-resolver-rules='+[...maps,'MAP * ~NOTFOUND'].join(', ')]});
  const context=await browser.newContext({serviceWorkers:'block'});
  await context.addCookies([{name:'qa_cookie',value:'unused',domain:names.api,path:'/',secure:true,sameSite:'None'}]);
  const page=await context.newPage();
  const logged=[];
  page.on('console',msg=>logged.push(msg.text()));
  const enter=async value=>{
    await page.getByLabel('Operator credential').fill(value);
    await page.getByRole('button',{name:/^(Connect to Render API|Replace credential)$/}).click();
  };
  await page.goto('https://'+names.preview);
  await page.getByRole('heading',{name:'Public preview'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Extract intent',exact:true}).isDisabled(),true);
  await page.getByText('Firebase App Check',{exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Verify App Check'}).isDisabled(),true);
  assert.equal(calls.length,0);
  await page.goto(appOrigin+'/?apiOrigin=https://other.invalid&token=ignored');
  assert.equal(await page.getByRole('button',{name:'Extract intent',exact:true}).isDisabled(),true);
  assert.equal(calls.length,0);
  await enter(wrong);
  await page.getByText('Credential rejected. Enter it again to reconnect.').waitFor();
  assert.equal(await page.getByLabel('Operator credential').inputValue(),'');
  await enter(token);await waitingForValidRequest;
  assert.equal(await page.getByRole('button',{name:'Extract intent',exact:true}).isDisabled(),true);
  releaseCatalog();
  await page.getByText('Render API connected',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Extract intent',exact:true}).isEnabled(),true);
  await page.getByLabel('English requirement').fill(marker);
  await page.getByRole('combobox',{name:/^Reference policy/}).selectOption('EXACTLY_ONE');
  await page.getByRole('button',{name:'Use manual template'}).click();
  mode='error';
  await page.getByRole('button',{name:'Validate against reference policy'}).click();
  await page.getByRole('alert').filter({hasText:/HTTP 400/}).waitFor();
  assert.equal((await page.locator('body').innerText()).includes(diagnostic),false);
  mode='ready';
  await page.getByRole('button',{name:'Validate against reference policy'}).click();
  await page.getByRole('heading',{name:'MATCH IN BOUNDED DOMAIN'}).waitFor();
  await page.getByRole('checkbox',{name:/I approve the validated candidate/}).check();
  mode='redirect';
  await enter(token);
  await page.getByText(/The Render API could not be reached/).waitFor();
  assert.equal(redirectTargets,0);
  assert.equal(await page.getByRole('button',{name:'Extract intent',exact:true}).isDisabled(),true);
  assert.equal(await page.getByRole('checkbox',{name:/I approve the validated candidate/}).isChecked(),false);
  mode='ready';
  await page.goto(appOrigin+'/participant.html?smoke=1');
  await page.getByRole('heading',{name:'Operator API access'}).waitFor();
  await page.getByLabel('Your role').selectOption('QA');
  await page.getByRole('checkbox',{name:/I consent/}).check();
  assert.equal(await page.getByRole('button',{name:'Start participation'}).isDisabled(),true);
  await enter(token);await page.getByRole('button',{name:'Start participation'}).click();
  await page.getByRole('button',{name:'Reveal next task'}).waitFor();
  assert.equal(await page.evaluate(secret=>JSON.stringify([localStorage,sessionStorage]).includes(secret),token),false);
  await page.reload();
  await page.getByRole('button',{name:'Connect to Render API'}).waitFor();
  const before=calls.length;
  await page.goto('https://'+names.other+'/');await enter(token);
  await page.getByText(/The Render API could not be reached/).waitFor();
  assert.ok(calls.slice(before).some(c=>c.origin==='https://'+names.other && c.method==='OPTIONS'));
  assert.ok(!calls.slice(before).some(c=>c.origin==='https://'+names.other && c.hasAuthorization));
  assert.ok(calls.some(c=>c.method==='OPTIONS' && c.requested.includes('authorization')));
  assert.ok(calls.some(c=>c.method==='POST' && c.path==='/api/specs/validate' && c.authorized));
  assert.ok(calls.every(c=>!c.sameOriginApi && !c.hasCookie && !c.hasReferrer && !c.containsPrivate && (c.method!=='OPTIONS'||!c.hasAuthorization)));
  assert.ok(logged.every(line=>![token,wrong,marker,diagnostic].some(s=>line.includes(s))));
  console.log('Loopback Chrome HTTPS: both pages authenticated, preview stayed offline, CORS preflights and redirect refusal verified. No model calls.');
} finally {
  releaseCatalog();
  await browser?.close();
  if(server?.listening) await new Promise(resolve=>server.close(resolve));
  for(const file of [keyFile,certFile]) if(existsSync(file)) await unlink(file);
  await rmdir(dir);
}
