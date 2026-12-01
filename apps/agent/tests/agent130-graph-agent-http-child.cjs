'use strict';
/**
 * Test-owned REAL Agent OS process. Its ONLY purpose is to expose production
 * handleRequest through loopback HTTP after independently verifying a unique
 * disposable PostgreSQL DB. Parent owns Backend API and lifecycle/cleanup.
 * Do not run standalone or against shared cafedb.
 */
const assert=require('node:assert/strict');
const http=require('node:http');
require('dotenv').config({path:'apps/api/.env',quiet:true});

async function main(){
  assert.equal(process.env.AGENT130_AGENT_OS_CHILD,'YES');
  assert.equal(process.env.AGENT130_FULL_FLOW_ISOLATED,'YES');
  assert.equal(process.env.AGENT130_SEVEN_STRICT,'YES');
  assert.equal(process.env.AGENT130_GRAPH_PR_CONFIRMED,'YES');
  assert.equal(process.env.NODE_ENV,'test');
  assert.equal(process.env.AGENT_GRAPH_PURCHASING,'YES');
  assert.equal(process.env.AGENT_GRAPH_PG_READONLY,'YES');
  assert.equal(process.env.AGENT_GRAPH_READONLY,'YES');
  const name=process.env.AGENT130_GRAPH_PR_DB;
  const oid=process.env.AGENT130_GRAPH_PR_OID;
  assert.match(name??'',/^agent130_graph_pr_[a-f0-9]{12}$/);
  assert.match(oid??'',/^\d+$/);
  assert.equal(decodeURIComponent(new URL(process.env.DATABASE_URL).pathname),'/'+name);
  assert.ok(process.env.AGENT_INTERNAL_TOKEN && process.env.JWT_SECRET);
  assert.ok(process.env.API_INTERNAL_BASE_URL?.startsWith('http://127.0.0.1:'));
  const kill=process.env.AGENT_GRAPH_E2E_KILL_AFTER_COMMIT;
  assert.ok(kill===undefined || kill==='PR',
    'Child only allows PR crash; proposal crash must be separate E2E');
  const port=Number(process.env.AGENT130_AGENT_CHILD_PORT);
  assert.ok(Number.isSafeInteger(port) && port>1024 && port<65536);
  require('ts-node').register({project:'apps/agent/tsconfig.json',transpileOnly:true});
  const {prisma}=require('@cafe-project/database');
  try{
    const [row]=await prisma.$queryRaw`SELECT current_database() AS name,
      (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,
      current_user AS role,current_schema() AS schema,
      (SELECT pg_get_userbyid(datdba) FROM pg_database
       WHERE datname=current_database()) AS owner`;
    assert.deepEqual({name:row.name,oid:row.oid,role:row.role,
      schema:row.schema,owner:row.owner},
      {name,oid,role:'agent130_graph_owner',
       schema:'public',owner:'agent130_graph_owner'});
    require('../fixtures/purchase-crash-harness.ts').installPurchaseCrashHarness();
    const {handleRequest}=require('../src/server.ts');
    const server=http.createServer((req,res)=>{
      handleRequest(req,res).catch(error=>{
        console.error('AGENT130_CHILD_HTTP_HANDLER_HELD:',
          String(error?.message??'UNKNOWN').slice(0,80));
        if(!res.headersSent) res.writeHead(500);
        res.end();
      });
    });
    server.listen(port,'127.0.0.1',()=>{
      console.log('AGENT130_CHILD_READY='+JSON.stringify({
        at:new Date().toISOString(),pid:process.pid,
        port,name,oid,role:row.role,owner:row.owner,
        crashMode:kill??'OFF'}));
    });
    server.on('error',error=>{
      console.error('AGENT130_CHILD_LISTEN_FAILURE:',
        String(error?.message??'UNKNOWN').slice(0,120));
      process.exitCode=1;
    });
    process.on('SIGTERM',()=>{server.close(async()=>{
      await prisma.$disconnect().catch(()=>{});
      process.exit(0);
    });});
  }catch(error){
    await prisma.$disconnect().catch(()=>{});
    throw error;
  }
}
main().catch(error=>{
  console.error('AGENT130_CHILD_PRESTART_FAIL:',
    String(error?.stack??error).replace(/postgres(?:ql)?:\/\/[^\s]+/gi,'[REDACTED_DB_URL]').slice(0,700));
  process.exitCode=1;
});
