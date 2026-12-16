'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const manifestFile = 'testing/manifests/regression.json';
const directories = ['api','agent','web'].map(app => 'apps/'+app+'/tests');
const suitePath = file => directories.some(dir => file.startsWith(dir+'/')) && file.endsWith('.test.cjs');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function workingTree(base, file) {
  const files = [];
  for (const dir of directories) {
    const folder = path.join(base, dir);
    if (!fs.existsSync(folder)) continue;
    for (const entry of fs.readdirSync(folder, {recursive:true, withFileTypes:true})) {
      const name = path.relative(base, path.join(entry.parentPath, entry.name)).split(path.sep).join('/');
      if (!suitePath(name)) continue;
      if (!entry.isFile()) throw Error('Invalid test file: '+name);
      files.push(name);
    }
  }
  return {text:fs.readFileSync(file,'utf8'), files, read:name=>fs.readFileSync(path.join(base,name))};
}

// Read object bytes in one batch. No checkout, filters, text decoding or index writes.
function snapshot(ref) {
  const git = (args,input) => execFileSync('git',args,{cwd:root,input,maxBuffer:64*1024*1024});
  const paths = [manifestFile, ...directories];
  const args = ref === '--index' ? ['ls-files','--stage','-z'] :
    ['ls-tree','-rz',git(['rev-parse','--verify','--end-of-options',ref+'^{commit}']).toString().trim()];
  const entries = [];
  for (const row of git([...args,'--',...paths]).toString().split('\0').filter(Boolean)) {
    const tab = row.indexOf('\t');
    const file = row.slice(tab+1);
    if (file !== manifestFile && !suitePath(file)) continue;
    const [mode,second,third] = row.slice(0,tab).split(' ');
    if (!mode.startsWith('100') || (ref === '--index' && third !== '0')) throw Error('Unmerged or invalid: '+file);
    entries.push([file, ref === '--index' ? second : third]);
  }
  const data = git(['cat-file','--batch'],entries.map(([,id])=>id+'\n').join(''));
  const blobs = new Map();
  let offset = 0;
  for (const [file,id] of entries) {
    const end = data.indexOf(10,offset);
    const [oid,type,size] = data.toString('ascii',offset,end).split(' ');
    if (oid !== id || type !== 'blob') throw Error('Cannot read '+file);
    blobs.set(file,data.subarray(end+1,end+1+Number(size)));
    offset = end+2+Number(size);
  }
  if (!blobs.has(manifestFile)) throw Error('Missing '+manifestFile+' in '+ref);
  return {text:blobs.get(manifestFile).toString(),files:[...blobs.keys()].filter(suitePath),read:f=>blobs.get(f)};
}

function inspect({text,files,read}) {
  const manifest = JSON.parse(text);
  if (!Array.isArray(manifest?.suites) || !manifest.suites.length) throw Error('Missing suites');
  const errors = [], changes = [];
  const available = new Set(files.sort());
  const seen = new Set();
  const list = (items,valid) => Array.isArray(items) && items.length && new Set(items).size === items.length && items.every(valid);
  const positive = n => Number.isSafeInteger(n) && n > 0;
  const label = value => typeof value === 'string' && value.trim().length > 0;
  const records = (items,valid) => Array.isArray(items) && items.length && items.every(x=>x && positive(x.line) && label(x.title) && valid(x));
  let total = 0;
  for (const s of manifest.suites) {
    const file = s?.file;
    if (!label(file)) { errors.push('Invalid suite path'); continue; }
    if (seen.has(file)) errors.push('Duplicate suite: '+file);
    seen.add(file);
    if (!list(s.tiers,t=>['smoke','core','module','full'].includes(t)) ||
        !s.tiers.includes('full') || !s.tiers.includes('module') ||
        !list(s.modules,m=>['agent','purchasing','auth','catalog','inventory','recovery','sales','ui'].includes(m)) ||
        !positive(s.runtimeCaseCount) || !label(s.reason) ||
        !records(s.cases,x=>label(x.id)) || !records(s.declarations,x=>typeof x.dynamic==='boolean') ||
        (s.postgres !== undefined && typeof s.postgres !== 'boolean') ||
        typeof s.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(s.sha256)) errors.push('Invalid metadata: '+file);
    total += s.runtimeCaseCount;
    if (!available.has(file)) { errors.push('Suite inventory drift: missing '+file); continue; }
    const bytes = read(file);
    const actual = hash(bytes);
    if (bytes.includes('\r\n')) errors.push('CRLF in '+file+' — save as LF and review before approval');
    if (actual !== s.sha256) changes.push({suite:s,actual});
  }
  for (const file of available) {
    if (!seen.has(file)) errors.push('Suite inventory drift: unregistered '+file+' actual '+hash(read(file)));
  }
  if (total !== manifest.runtimeCaseCount) errors.push('runtimeCaseCount: expected '+total+', got '+manifest.runtimeCaseCount);
  return {manifest,errors,changes};
}

function validate(view, options) {
  const {manifest,errors,changes} = inspect(view);
  for (const {suite,actual} of changes) {
    const message = 'Test bytes changed: '+suite.file+' expected '+suite.sha256+' actual '+actual;
    if (options) console.log(message);
    else errors.push(message);
  }
  if (errors.length) throw Error(errors.join('\n')+'\nReview inventory and run npm run test:manifest:sync -- <file> --dry-run for approved edits.');
  if (!options) return manifest;
  const {targets,apply} = options;
  const selected = changes.filter(({suite})=>targets.has(suite.file));
  if (targets.size !== selected.length) throw Error('Each target must be a changed registered suite');
  if (!apply) {
    console.log('Dry run. No changes written. Use --approve with reviewed paths to update.');
    return;
  }
  if (!targets.size || process.env.CI) throw Error('Approval requires explicit paths outside CI');
  const serialize = () => JSON.stringify(manifest,null,2)+'\n';
  if (serialize() !== view.text) throw Error('Unexpected formatting. Review manifest manually.');
  for (const {suite,actual} of selected) suite.sha256 = actual;
  const file = path.join(root,manifestFile);
  if (fs.readFileSync(file,'utf8') !== view.text) throw Error('Manifest changed during review');
  fs.writeFileSync(file,serialize());
  console.log('Updated '+selected.length+' suite(s). Run test:manifest:check before staging.');
}

module.exports = {hash, load:(base,file)=>validate(workingTree(base,file))};

function main([command,...args]) {
  const work = () => workingTree(root,path.join(root,manifestFile));
  if (command === 'sync') {
    const flags = args.filter(a=>a.startsWith('-'));
    if (flags.length>1 || flags.some(a=>!['--approve','--dry-run'].includes(a))) throw Error('Use --dry-run or --approve');
    const targets = new Set(args.filter(a=>!a.startsWith('-')).map(a=>a.replaceAll('\\','/')));
    return validate(work(),{targets,apply:flags.includes('--approve')});
  }
  if (command === 'pre-push') {
    const tips = new Set();
    for (const line of fs.readFileSync(0,'utf8').split(/\r?\n/).filter(Boolean)) {
      const id = line.split(' ')[1];
      if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id)) throw Error('Invalid push ref');
      if (!/^0+$/.test(id)) tips.add(id);
    }
    for (const id of tips) main(['check','--ref',id]);
    return;
  }
  if (command !== 'check' || !(args.length===0 || (args.length===1 && args[0]==='--index') ||
      (args.length===2 && args[0]==='--ref' && args[1] && !args[1].startsWith('-')))) throw Error('Use check [--index | --ref HEAD]');
  const ref = args.at(-1);
  const m = validate(ref ? snapshot(ref) : work());
  console.log((ref || 'Working tree')+': '+m.suites.length+' suites, '+m.runtimeCaseCount+' expected tests');
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
