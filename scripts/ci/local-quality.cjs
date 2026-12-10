'use strict';
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
function run(command, args, options = {}) {
  const result = spawnSync(command, args, {cwd:root, stdio:'inherit', ...options});
  if (result.error || result.status !== 0) throw Error(`${command} ${args.join(' ')} failed (${result.status ?? result.error?.message})`);
  return result.stdout;
}
function git(...args) { return run('git',args,{encoding:'utf8',stdio:['ignore','pipe','inherit']}).trim(); }
function npm(...args) { run(process.platform==='win32'?'npm.cmd':'npm',args,{shell:process.platform==='win32'}); }
try {
  const mode=process.argv[2];
  if (mode==='push') {
    const updates=fs.readFileSync(0,'utf8').trim().split(/\r?\n/).filter(Boolean).map(line=>line.split(/\s+/)).filter(([,sha])=>!/^0+$/.test(sha));
    if (!updates.length) process.exit(0);
    const head=git('rev-parse','HEAD');
    if (updates.some(([,sha])=>sha!==head)) throw Error('Check out the revision being pushed first.');
    if (git('status','--porcelain')) throw Error('Commit or stash remaining changes before push.');
  } else if (mode!=='verify') throw Error('Expected verify or push');
  npm('run','lint','--','--continue=always');
  npm('run','check-types');
  npm('run','build');
  run(process.execPath,['scripts/ci/run-regression.cjs','full'],{env:{...process.env,CAFE_TEST_REPORT_DIR:path.join(root,'.task-artifacts','local-quality')}});
  console.log('[quality] PASS');
} catch(error) { console.error('[quality] BLOCKED:',error.message); process.exitCode=1; }
