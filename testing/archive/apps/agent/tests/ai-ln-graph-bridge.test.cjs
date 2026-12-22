'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
require('ts-node').register({project:'apps/agent/tsconfig.json',transpileOnly:true});
const {runAiLnVerifiedGraphReadCase}=
    require('../src/integrations/backend/graph-bridge.ts');
const valid={
    caseId:'AI-LN-07',actorId:'admin-fixture',ingredientId:'ingredient-fixture',
    scanSessionId:'scan-123',backendBaseUrl:'http://127.0.0.1:5000',
    bearerJwt:'never-usable-test-token'
};
test('AI-LN Graph bridge denies disabled PostgreSQL checkpoint before reading DB',async()=>{
    const previousRead=process.env.AGENT_GRAPH_READONLY;
    const previousPg=process.env.AGENT_GRAPH_PG_READONLY;
    try{
        process.env.AGENT_GRAPH_READONLY='NO';
        process.env.AGENT_GRAPH_PG_READONLY='NO';
        await assert.rejects(runAiLnVerifiedGraphReadCase(valid),/AI_LN_GRAPH_DURABILITY_UNVERIFIED/);
    }finally{
        if(previousRead===undefined)delete process.env.AGENT_GRAPH_READONLY;
        else process.env.AGENT_GRAPH_READONLY=previousRead;
        if(previousPg===undefined)delete process.env.AGENT_GRAPH_PG_READONLY;
        else process.env.AGENT_GRAPH_PG_READONLY=previousPg;
    }
});
test('AI-LN Graph bridge validates actor, stock scope and scan ID before IO',async()=>{
    await assert.rejects(runAiLnVerifiedGraphReadCase({...valid,actorId:'../forged-admin'}),
        /INVALID_AI_LN_SCOPE/);
    await assert.rejects(runAiLnVerifiedGraphReadCase({...valid,scanSessionId:''}),
        /INVALID_AI_LN_SCOPE/);
});
