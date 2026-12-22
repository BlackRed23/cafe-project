'use strict';
/** Offline provider contract tests: fake transports only, never live credentials or database. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
require('ts-node').register({project:'apps/api/tsconfig.json',transpileOnly:true});
const {resolveLlmPlannerConfig,generateConfiguredLlmPlan}=require('../src/integrations/llm/llm-planner.ts');
const tools=[{name:'getIngredientAvailability',purpose:'READ availability'}];
const originalFetch=global.fetch;

test('explicit contract selects OpenAI and Anthropic',()=>{
  for(const [model,provider] of [['gpt-4o-mini','openai'],['o3-mini','openai'],['claude-sonnet-4-5','anthropic']]){
    const cfg=resolveLlmPlannerConfig({LLM_MODEL:model,LLM_API_KEY:'synthetic-key',LLM_PROVIDER:provider});
    assert.equal(cfg.model,model);assert.equal(cfg.provider,provider);
    assert.equal(cfg.key,'synthetic-key');
  }
});
test('OpenAI contract preserves configured endpoint',()=>{
  const cfg=resolveLlmPlannerConfig({LLM_MODEL:'gpt-4o',LLM_API_KEY:'synthetic-key',
    LLM_PROVIDER:'openai',
    LLM_BASE_URL:'https://stale-old-endpoint.invalid/v1'});
  assert.equal(cfg.provider,'openai');assert.equal(cfg.baseUrl,'https://stale-old-endpoint.invalid/v1');
});
test('provider-specific legacy settings are rejected',()=>{
  assert.throws(()=>resolveLlmPlannerConfig({LLM_MODEL:'legacy-model',LLM_API_KEY:'synthetic',LLM_PROVIDER:'legacy-provider'}),
    {message:'LLM_PROVIDER_REQUIRED'});
});
test('explicit OpenAI-compatible endpoint needed for custom models',()=>{
  const cfg=resolveLlmPlannerConfig({LLM_MODEL:'qwen-custom',LLM_API_KEY:'synthetic',
    LLM_PROVIDER:'openai-compatible',LLM_BASE_URL:'https://example.invalid/v1'});
  assert.equal(cfg.provider,'openai-compatible');assert.equal(cfg.baseUrl,'https://example.invalid/v1');
  assert.throws(()=>resolveLlmPlannerConfig({LLM_MODEL:'qwen-custom',LLM_API_KEY:'synthetic'}),
    {message:'LLM_PROVIDER_REQUIRED'});
});
test('missing model, key and unsupported provider fail closed',()=>{
  assert.throws(()=>resolveLlmPlannerConfig({LLM_API_KEY:'synthetic'}),{message:'LLM_MODEL_MISSING'});
  assert.throws(()=>resolveLlmPlannerConfig({LLM_MODEL:'gpt-4o',LLM_PROVIDER:'openai'}),{message:'LLM_API_KEY_MISSING'});
  assert.throws(()=>resolveLlmPlannerConfig({LLM_MODEL:'gpt-4o',LLM_API_KEY:'synthetic',LLM_PROVIDER:'unknown'}),
    {message:'LLM_PROVIDER_REQUIRED'});
});
test('OpenAI-native response becomes typed read-only plan without executing a tool',async()=>{
  let requests=0;
  global.fetch=async(_url,options)=>{
    requests++;assert.equal(_url,'https://api.openai.com/v1/chat/completions');
    const sent=JSON.parse(options.body);
    assert.equal(sent.model,'gpt-4o-mini');assert.equal(sent.tool_choice,'required');
    assert.equal(sent.tools.length,1);assert.equal(sent.tools[0].function.name,'getIngredientAvailability');
    return {ok:true,status:200,json:async()=>({choices:[{finish_reason:'tool_calls',message:{
      tool_calls:[{id:'call-1',type:'function',function:{name:'getIngredientAvailability',
        arguments:JSON.stringify({ingredientId:'test-ingredient'})}}]
    }}]})};
  };
  try{
    const plan=await generateConfiguredLlmPlan('Check test-ingredient',tools,
      {LLM_MODEL:'gpt-4o-mini',LLM_API_KEY:'synthetic',LLM_PROVIDER:'openai'},'REQUIRES_TOOL');
    assert.equal(requests,1);assert.equal(plan.steps[0].tool,'getIngredientAvailability');
    assert.deepEqual(plan.steps[0].input,{ingredientId:'test-ingredient'});
  }finally{global.fetch=originalFetch;}
});
test('Anthropic tool_use response is validated before any Backend call',async()=>{
  let requests=0;
  global.fetch=async(url,options)=>{
    requests++;assert.equal(url,'https://api.anthropic.com/v1/messages');
    const sent=JSON.parse(options.body);assert.equal(sent.model,'claude-sonnet-4-5');
    assert.equal(sent.tools[0].name,'getIngredientAvailability');
    return {ok:true,status:200,json:async()=>({content:[{type:'tool_use',id:'toolu_1',
      name:'getIngredientAvailability',input:{ingredientId:'test-ingredient'}}]})};
  };
  try{
    const plan=await generateConfiguredLlmPlan('Check test-ingredient',tools,
      {LLM_MODEL:'claude-sonnet-4-5',LLM_API_KEY:'synthetic',LLM_PROVIDER:'anthropic'});
    assert.equal(requests,1);assert.equal(plan.steps[0].tool,'getIngredientAvailability');
    assert.deepEqual(plan.steps[0].input,{ingredientId:'test-ingredient'});
  }finally{global.fetch=originalFetch;}
});
test('Anthropic invalid and unauthorized tool calls fail closed',async()=>{
  global.fetch=async()=>({ok:true,status:200,json:async()=>({content:[{type:'tool_use',
    name:'createDraftPurchaseRequest',input:{}}]})});
  try{
    await assert.rejects(generateConfiguredLlmPlan('Do not write',tools,
      {LLM_MODEL:'claude-sonnet-4-5',LLM_API_KEY:'synthetic',LLM_PROVIDER:'anthropic'}),{message:'TOOL_NOT_AVAILABLE'});
  }finally{global.fetch=originalFetch;}
});
