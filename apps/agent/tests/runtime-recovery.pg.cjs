'use strict';
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
assert.equal(process.env.NODE_ENV, 'test');
assert.match(process.env.AGENT03_TEMP_CLUSTER || '', /agent03-[a-f0-9-]{36}$/);
assert.equal(new URL(process.env.DATABASE_URL).host, '127.0.0.1:56983');
process.env.AGENT_SCAN_RECONCILE_MAX_RETRIES = '2';
process.env.AGENT_INTERNAL_TOKEN = require('node:crypto').randomBytes(48).toString('hex');
process.env.LLM_API_KEY = '';
process.env.LLM_MODEL = '';
const { prisma } = require('@cafe-project/database');
const { reconcileSessionWithBackend: reconcile } = require('../dist/services/scan-recovery');
const { metaKey, itemKey } = require('../dist/services/purchase-scan-session');
const sha = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
async function fixture(phase, size, persisted, leaseUntil = 0) {
    const id = 'scan_' + Date.now() + '_' + randomUUID().replaceAll('-', '').slice(0, 16);
    const log = await prisma.agentLog.create({ data: { action: 'AI_PURCHASE_PROPOSAL' } });
    const targets = Array.from({length: size}, () => ({kind:'INGREDIENT', id:randomUUID(), name:'fixture'}));
    const meta = { version:1, id, phase, targets, leaseUntil, request:{scope:'ALL'}, logId:log.id,
        createdAt:Date.now(), skippedSafe:0 };
    const data = [{key:metaKey(id), value:JSON.stringify(meta)}];
    for (const [index, item] of targets.entries()) {
        const graphId = randomUUID();
        const plan = { itemType:item.kind, itemId:item.id };
        data.push({key:itemKey(id,item.kind,item.id),value:JSON.stringify({version:1,
            item:{...item, verified:true}, read:{graphId,plan}, savedAt:Date.now()})});
        if (index < persisted) await prisma.purchaseRequest.create({data:{
            requestNumber:'TEST-' + randomUUID(), aiGenerated:true,
            demandSourceKey:'agent-draft:' + sha([graphId,item.kind,item.id]),
            items:{create:{quantity:1}}
        }});
    }
    await prisma.systemSetting.createMany({data});
    return id;
}
async function main() {
    const [row] = await prisma.$queryRawUnsafe('SHOW data_directory');
    assert.equal(require('node:path').resolve(row.data_directory), process.env.AGENT03_TEMP_CLUSTER);
    const read = async id => JSON.parse((await prisma.systemSetting.findUniqueOrThrow({where:{key:metaKey(id)}})).value);
    const { recoverPendingInventoryAlerts: recover } = require('../dist/services/restricted-analysis');
    const config = {graphReadOnlyEnabled:true};
    await recover('STARTUP',config);
    await recover('PERIODIC',config);
    assert.equal(await prisma.agentLog.count(),0);
    const {initInventoryScanJob} = require('../dist/jobs/inventory-scan.job');
    const [task, duplicate] = await Promise.all([initInventoryScanJob(), initInventoryScanJob()]);
    await task.stop();
    assert.equal(task, duplicate);
    const records = [];
    const info = console.info;
    try {
        console.info = (label, line) => {
            if (label.includes('AGENT_MAIN_RESULT')) records.push(JSON.parse(line));
            info(label, line);
        };
        process.env.AGENT_LOG_IDLE_CHECKS = 'YES';
        process.env.LLM_NATIVE_TOOL_DIAGNOSTICS = 'YES';
        const {demoTrace} = require('../dist/integrations/llm/demo-trace');
        const sensitive = randomUUID();
        let captured;
        const capture = console.info;
        try {
            console.info = (_, line) => { captured = line; };
            demoTrace('[TOOL_START]', {password:sensitive,customer:sensitive, email:sensitive,
                input:'postgresql://'+sensitive, nested:{authorization:sensitive}, value:process.env.AGENT_INTERNAL_TOKEN});
            assert.ok(captured && !captured.includes(sensitive) && !captured.includes(process.env.AGENT_INTERNAL_TOKEN));
        } finally { console.info = capture; }
        await prisma.systemSetting.createMany({data:Array.from({length:4},(_,i)=>({
            key:'agent.inventory-alert.v1.INGREDIENT.missing-' + i, value:JSON.stringify({status:'PENDING'})
        }))});
        await recover('PERIODIC', config);
        assert.equal(records.length,1);
        assert.equal(records[0].scopeCount,4);
        assert.equal(records[0].claimedSessions,0);
        assert.equal(records[0].prSummary.analyzedItems,0);
        assert.equal(records[0].llmCalls,0);
        assert.equal(records[0].recovery,'PERIODIC');
        assert.equal(await prisma.agentLog.count(),0);
    } finally { console.info = info; }
    const ts = require('typescript');
    const path = require('node:path');
    const file = path.resolve(__dirname,'../../web/src/components/admin/agentNotification.ts');
    const js = ts.transpileModule(require('node:fs').readFileSync(file,'utf8'),
        {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    const ui = {};
    new Function('exports',js)(ui);
    const {sanitizePublicAgentLog} = require('../dist/services/security/agent-log-redaction');
    const active = await fixture('AGGREGATING',1,0,Date.now()+60000);
    assert.equal(await reconcile(active),false);
    assert.equal((await read(active)).phase,'AGGREGATING');
    const before = await fixture('AGGREGATING',1,0);
    assert.equal(await reconcile(before),true);
    assert.equal((await read(before)).phase,'QUEUED');
    const interrupted = await fixture('AGGREGATING',2,1);
    assert.equal(await reconcile(interrupted),true);
    assert.equal((await read(interrupted)).phase,'QUEUED');
    const {loadItems} = require('../dist/services/purchase-scan-session');
    const preserved = Object.values(await loadItems(prisma,interrupted));
    assert.equal(preserved.filter(s=>s.item.purchase?.state==='CREATED').length,1);
    assert.equal(preserved.filter(s=>!s.item.purchase).length,1);
    for (const [size,count,expected] of [[1,1,'COMPLETED'],[2,1,'PARTIAL'],[1,0,'FAILED']]) {
        const id = await fixture('UNCONFIRMED',size,count);
        const initial = await prisma.purchaseRequest.count();
        await Promise.all([reconcile(id),reconcile(id)]);
        await reconcile(id);
        const logs = await prisma.agentLog.findMany({where:{action:'AGENT_SCAN_RECOVERY',reference_id:id}});
        assert.deepEqual(logs.map(l=>l.result),[expected]);
        assert.equal(JSON.parse(logs[0].output).existingPrIds.length,count);
        const dto = sanitizePublicAgentLog({...logs[0],output:JSON.parse(logs[0].output)});
        const notice = ui.buildAgentNotification(dto);
        assert.ok(dto.id && notice.actionUrl.endsWith(dto.id));
        assert.equal(notice.type, {COMPLETED:'success',PARTIAL:'warning',FAILED:'error'}[expected]);
        assert.match(notice.description, expected === 'COMPLETED' ? /Không tạo lại/ : /ADMIN/);
        assert.equal(await prisma.purchaseRequest.count(),initial);
        assert.equal((await read(id)).phase,expected === 'COMPLETED' ? 'COMPLETED' : 'UNCONFIRMED');
        console.log('PostgreSQL assertions passed',expected,{size,count,notifications:logs.length});
    }
    const {handleRequest} = require('../dist/server');
    const server = require('node:http').createServer(handleRequest);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    try {
        for (const role of ['ADMIN','STAFF','CUSTOMER']) {
            const user = await prisma.user.create({data:{name:role,email:role+'@example.invalid',role}});
            const res = await fetch(`http://127.0.0.1:${server.address().port}/internal/agent/logs`, {
                headers:{'x-agent-internal-token':process.env.AGENT_INTERNAL_TOKEN,'x-agent-user-id':user.id}
            });
            const body = await res.text();
            assert.equal(res.status, role === 'ADMIN' ? 200 : 403);
            assert.equal(body.includes('AGENT_SCAN_RECOVERY'), role === 'ADMIN');
            if (role === 'ADMIN') assert.match(body,/ADMIN cần kiểm tra/);
            console.log(role, res.status);
        }
    } finally { await new Promise(resolve=>server.close(resolve)); }
}
main().catch(error=>{console.error(error.code || error.name, error.stack?.split('\n').filter(s=>s.includes('runtime-recovery.pg.cjs')).slice(-2));process.exitCode=1;})
    .finally(()=>prisma.$disconnect());
