import assert from 'node:assert/strict';
import test from 'node:test';
import { isApiRoute, knownAppCheckCode, parseApiOrigin, validBearer } from '../src/deployment.ts';

test('a deployment pins exactly one canonical HTTPS Render origin',()=>{
  const valid='https://demo-verifier.onrender.com';
  assert.deepEqual(parseApiOrigin(valid,'demo.web.app'),{kind:'render',origin:valid});
  for (const value of ['https://example.com','https://a.onrender.com.evil.test','https://user@a.onrender.com','http://a.onrender.com',
    'https://a.onrender.com:443','https://a.onrender.com/','https://a.onrender.com?x','https://a.onrender.com#x','https://a.b.onrender.com',
    'https://-a.onrender.com','https://a-.onrender.com',' '+valid,valid+'\n']) assert.deepEqual(parseApiOrigin(value,'localhost'),{kind:'invalid'});
});

test('Firebase Hosting without a Render configuration is an evidence-only preview',()=>{
  for (const host of ['a.web.app','a.firebaseapp.com']) assert.deepEqual(parseApiOrigin('',host),{kind:'hosting-preview'});
  for (const host of ['localhost','127.0.0.1','private.example']) assert.deepEqual(parseApiOrigin(undefined,host),{kind:'same-origin'});
});

test('credentials and authorized API methods use closed formats',()=>{
  const id='bdb6f6e4-5f66-4609-be78-c219be8707ac';
  for (const [p,post] of [['scenarios',false],['runs',true],['runs/'+id,false],['runs/'+id+'/report',false],['runs/'+id+'/cancel',true],
    ['intents/compile',true],['specs/validate',true]]) {assert.equal(isApiRoute(p,post),true);assert.equal(isApiRoute(p,!post),false);}
  for(const p of ['//other.example','../runs','runs/123','runs/'+id+'?token=example']) assert.equal(isApiRoute(p,false),false);
  assert.ok(validBearer('a'.repeat(32))); assert.ok(validBearer('A-~_/+='.repeat(8)));
  for(const s of ['a'.repeat(31),'a'.repeat(129),'a'.repeat(32)+'\r\nX','b'.repeat(31)+' ']) assert.equal(validBearer(s),false);
  assert.equal(knownAppCheckCode({code:'appCheck/fetch-status-error'}),'appCheck/fetch-status-error');
  assert.equal(knownAppCheckCode({code:'private test detail'}),null);
});
