import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isNativeEntry,authSurface} from '../src/appEntry.js';
const guest=null,user={id:'test-user'};
test('regular web visitors see only the public landing page',()=>{assert.equal(isNativeEntry('/','Mozilla Android Chrome'),false);assert.equal(authSurface({user:guest,publicAuthMode:null,nativeEntry:false}),'landing');});
test('the Android entry opens sign-in immediately',()=>{for(const path of ['/app','/app/']){assert.ok(isNativeEntry(path,''));assert.equal(authSurface({user:guest,publicAuthMode:null,nativeEntry:true}),'auth');}});
test('only app-specific user agent is recognized at web root',()=>{assert.ok(isNativeEntry('/','Mozilla Android wv EL_YARIMA_ANDROID/1.0.2'));assert.equal(isNativeEntry('/','Mozilla Android wv'),false);assert.equal(isNativeEntry('/app-other',''),false);});
test('authenticated users continue to the dashboard, never bypass auth',()=>{for(const nativeEntry of [true,false])assert.equal(authSurface({user,publicAuthMode:null,nativeEntry}),'dashboard');});
test('recovery and registration remain reachable',()=>{for(const nativeEntry of [true,false])for(const mode of ['reset','forgot'])assert.equal(authSurface({user,publicAuthMode:mode,nativeEntry}),'auth');assert.equal(authSurface({user:guest,publicAuthMode:'register',nativeEntry:true}),'auth');});
