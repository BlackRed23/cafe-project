'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {hash} = require('../../scripts/ci/regression-manifest.cjs');
const {spawnSync} = require('node:child_process');
const source = process.env.CAFE_PROJECT_ROOT || path.resolve(__dirname,'../..');
function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cafe-selection-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const suites=['api','agent','web'].map((app,i)=>{
    const file=`apps/${app}/tests/${app}.test.cjs`;
    fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});
    fs.writeFileSync(path.join(root,file),'// unchanged assertions');
    return {file,sha256:hash('// unchanged assertions'),tiers:i===0?['smoke','core','module','full']:['module','full'],modules:[i===0?'auth':i===1?'agent':'ui'],
      runtimeCaseCount:1,reason:'fixture',cases:[{id:app,title:app,line:1}],declarations:[{line:1,title:app,dynamic:false}]};
  });
  fs.mkdirSync(path.join(root,'manifests'));
  fs.writeFileSync(path.join(root,'manifests/regression.json'),JSON.stringify({suites,runtimeCaseCount:suites.length}));
  return {root,suites,run:(tier,env={})=>spawnSync(process.execPath,[path.join(source,'scripts/ci/run-regression.cjs'),tier,'--list'],{encoding:'utf8',env:{...process.env,CAFE_TEST_SOURCE_ROOT:root,...env}})};
}
test('smoke selects designated suite; full preserves every suite',t=>{
  const f=fixture(t); const smoke=f.run('smoke'),full=f.run('full');
  assert.equal(smoke.status,0,smoke.stderr);assert.equal(full.status,0,full.stderr);
  assert.equal(JSON.parse(smoke.stdout.split('\n')[1]).length,1);
  assert.equal(JSON.parse(full.stdout.split('\n')[1]).length,3);
});
test('module selection includes exact affected module',t=>{
  const f=fixture(t),r=f.run('module',{REGRESSION_MODULES:'agent'});
  assert.equal(r.status,0,r.stderr);assert.deepEqual(JSON.parse(r.stdout.split('\n')[1]),[f.suites[1].file]);
});
test('unknown tier and module fail closed',t=>{const f=fixture(t);assert.notEqual(f.run('oops').status,0);assert.notEqual(f.run('module',{REGRESSION_MODULES:'typo'}).status,0);});
test('unselected test tampering fails smoke integrity',t=>{const f=fixture(t);fs.appendFileSync(path.join(f.root,f.suites[2].file),'changed');assert.match(f.run('smoke').stderr,/Test bytes changed/);});
test('new unregistered suite fails inventory',t=>{const f=fixture(t);fs.writeFileSync(path.join(f.root,'apps/api/tests/new.test.cjs'),'');assert.match(f.run('full').stderr,/inventory drift/);});
test('PR missing base fails instead of silently using core only',t=>{const f=fixture(t);assert.match(f.run('pr',{REGRESSION_BASE_SHA:''}).stderr,/PR base SHA required/);});
function pr(t,changed,status=0) {
  const f=fixture(t),preload=path.join(f.root,'git-stub.cjs');
  fs.writeFileSync(preload,`const cp=require('node:child_process');const original=cp.spawnSync;cp.spawnSync=(cmd,args,options)=>{if(cmd!=='git')return original(cmd,args,options);require('node:assert/strict').deepEqual(args,['diff','--name-only','${'a'.repeat(40)}...HEAD']);return {status:${status},stdout:${JSON.stringify(changed)}};};`);
  return spawnSync(process.execPath,['--require',preload,path.join(source,'scripts/ci/run-regression.cjs'),'pr','--list'],{encoding:'utf8',env:{...process.env,CAFE_TEST_SOURCE_ROOT:f.root,REGRESSION_BASE_SHA:'a'.repeat(40)}});
}
test('PR inventory changes retain Core and include downstream Agent suite',t=>{
  const r=pr(t,'apps/api/src/modules/inventory/inventory.service.ts\n');assert.equal(r.status,0,r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.split('\n')[1]),['apps/api/tests/api.test.cjs','apps/agent/tests/agent.test.cjs']);
});
test('PR shared or unknown path selects every module',t=>{
  const r=pr(t,'package-lock.json\n');assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout.split('\n')[1]).length,3);
});
test('PR inaccessible merge base fails closed',t=>{assert.match(pr(t,'',128).stderr,/Cannot compute affected modules/);});
function execute(t,{skip=false,wrongCount=false}={}) {
  const f=fixture(t);
  const old=f.suites[0].file;
  f.suites[0].file='apps/api/tests/mock-recovery.test.cjs';
  fs.renameSync(path.join(f.root,old),path.join(f.root,f.suites[0].file));
  for(const [i,s] of f.suites.entries()) {
    const code=`require('node:test')('case ${i}',{skip:${skip&&i===1}},()=>require('node:assert/strict').equal(2+2,4));`;
    fs.writeFileSync(path.join(f.root,s.file),code);
    s.sha256=hash(code);s.runtimeCaseCount=wrongCount?2:1;
  }
  fs.writeFileSync(path.join(f.root,'manifests/regression.json'),JSON.stringify({suites:f.suites,runtimeCaseCount:wrongCount?6:3}));
  fs.mkdirSync(path.join(f.root,'ci'));
  fs.copyFileSync(path.join(__dirname,'case-reporter.cjs'),path.join(f.root,'ci/case-reporter.cjs'));
  const env={...process.env,CAFE_TEST_SOURCE_ROOT:f.root};
  delete env.NODE_TEST_CONTEXT; // Independent CLI integration, not a nested node:test runner.
  return spawnSync(process.execPath,[path.join(source,'scripts/ci/run-regression.cjs'),'full'],{encoding:'utf8',env});
}
test('exclusive restart batch and normal batch both contribute every case',t=>{
  const r=execute(t);assert.equal(r.status,0,r.stderr+r.stdout);
  const summary=JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.equal(summary.summary.counts.tests,3);assert.equal(summary.summary.counts.passed,3);
});
test('skipped assertion fails the aggregate gate despite Node exit zero',t=>{const r=execute(t,{skip:true});assert.notEqual(r.status,0);const summary=JSON.parse(r.stdout.trim().split('\n').at(-1)).summary;assert.equal(summary.counts.skipped,1);assert.equal(summary.success,false);});
test('runtime case count drift fails the aggregate gate',t=>{const r=execute(t,{wrongCount:true});assert.notEqual(r.status,0);assert.equal(JSON.parse(r.stdout.trim().split('\n').at(-1)).summary.counts.tests,3);});

function isolatedRegistry(t) {
  const {root,suites} = fixture(t);
  const file = path.join(root,'testing/manifests/regression.json');
  const script = path.join(root,'scripts/ci/regression-manifest.cjs');
  fs.mkdirSync(path.dirname(script),{recursive:true});
  fs.copyFileSync(path.join(source,'scripts/ci/regression-manifest.cjs'),script);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const save = () => fs.writeFileSync(file,JSON.stringify({suites,runtimeCaseCount:suites.length},null,2)+'\n');
  save();
  const env = {...process.env};
  for (const key of Object.keys(env)) if (key.startsWith('GIT_') || key==='CI') delete env[key];
  const run = (...args) => spawnSync(process.execPath,[script,...args],{cwd:root,encoding:'utf8',env});
  const git = (...args) => {
    const r = spawnSync('git',args,{cwd:root,encoding:'utf8',env});
    assert.equal(r.status,0,r.stderr);
  };
  return {root,suites,file,save,run,git,env};
}

test('registry reports all drift without repair and limits approval to named suites',t=>{
  const {root,suites,file,run,env} = isolatedRegistry(t);
  const original = fs.readFileSync(file);
  const [a,b] = suites;
  fs.appendFileSync(path.join(root,a.file),'\r\n');
  assert.match(run('sync','--approve',a.file).stderr,/CRLF/);
  for (const s of [a,b]) fs.writeFileSync(path.join(root,s.file),'// reviewed\n');
  const check = run('check');
  assert.notEqual(check.status,0);
  for (const s of [a,b]) assert.ok(check.stderr.includes(s.file+' expected '+s.sha256+' actual '));
  assert.equal(run('sync','--dry-run',a.file).status,0);
  assert.notEqual(run('sync','--approve').status,0);
  env.CI='true';
  assert.notEqual(run('sync','--approve',a.file).status,0);
  assert.deepEqual(fs.readFileSync(file),original);
  delete env.CI;
  assert.equal(run('sync','--approve',a.file).status,0);
  a.sha256=hash(fs.readFileSync(path.join(root,a.file)));
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).suites,suites);
  assert.notEqual(run('check').status,0);
  assert.equal(run('sync','--approve',b.file).status,0);
  assert.equal(run('check').status,0);
});

test('inventory and metadata defects block even targeted approval',t=>{
  const {root,suites,save,run} = isolatedRegistry(t);
  fs.unlinkSync(path.join(root,suites[0].file));
  fs.appendFileSync(path.join(root,suites[1].file),'changed');
  suites[2].tiers=[];
  suites.push(suites[2]);
  save();
  const r=run('sync','--approve',suites[1].file);
  assert.notEqual(r.status,0);
  for (const message of ['missing','Invalid metadata','Duplicate suite']) assert.ok(r.stderr.includes(message));
});

test('index check reads staged blobs even when working tree is consistent',t=>{
  const {git,root,suites,run} = isolatedRegistry(t);
  git('init','--quiet');
  git('config','core.autocrlf','false');
  git('add','apps','testing');
  assert.equal(run('check','--index').status,0);
  const a=suites[0].file;
  fs.appendFileSync(path.join(root,a),'changed');
  git('add',a);
  assert.equal(run('sync','--approve',a).status,0);
  assert.match(run('check','--index').stderr,/Test bytes changed/);
  git('add','testing');
  assert.equal(run('check','--index').status,0);
  fs.appendFileSync(path.join(root,a),'again');
  assert.equal(run('sync','--approve',a).status,0);
  git('add','testing');
  assert.match(run('check','--index').stderr,/Test bytes changed/);
});
