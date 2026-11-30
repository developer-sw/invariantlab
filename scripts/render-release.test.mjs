import assert from 'node:assert/strict';
import test from 'node:test';
import { checkRenderAccess, releaseOrigins } from './render-release.mjs';

const api = 'https://release-check.onrender.com';
const hosting = 'https://release-check.web.app';
const settings = {INVARIANTLAB_RENDER_API_ORIGIN:api,INVARIANTLAB_HOSTING_ORIGIN:hosting};
test('a report lookup requires both independently configured provider origins', () => {
  assert.deepEqual(releaseOrigins(settings), {api,hosting});
  for (const value of [undefined,api + '/',api + '/reports',api + '.invalid',api.replace('https','http')])
    assert.throws(()=>releaseOrigins({...settings,INVARIANTLAB_RENDER_API_ORIGIN:value}));
  assert.throws(()=>releaseOrigins({...settings,INVARIANTLAB_HOSTING_ORIGIN:api}));
});

test('release checks require a ready service, an operator challenge and the correct preflight', async t => {
  let catalogStatus = 401;
  let allowedOrigin = hosting;
  const calls = [];
  t.mock.method(globalThis,'fetch',async(url, init)=>{
    calls.push([url,init.method ?? 'GET']);
    assert.equal(init.redirect,'error');
    assert.equal(init.headers?.Authorization,undefined);
    if (url === api + '/healthz') return new Response(null,{status:200});
    assert.equal(url,api + '/api/scenarios');
    assert.equal(init.headers.Origin,hosting);
    if (init.method === 'OPTIONS') return new Response(null,{status:204,headers:{
      'Access-Control-Allow-Origin':allowedOrigin,'Access-Control-Allow-Headers':'authorization, content-type'
    }});
    return new Response(null,{status:catalogStatus,headers:{'Access-Control-Allow-Origin':hosting}});
  });
  await checkRenderAccess({api,hosting});
  assert.deepEqual(calls.map(row=>row[1]),['GET','GET','OPTIONS']);
  allowedOrigin = '*';
  await assert.rejects(checkRenderAccess({api,hosting}),/preflight/);
  catalogStatus = 200;
  await assert.rejects(checkRenderAccess({api,hosting}),/operator authentication/);
});
