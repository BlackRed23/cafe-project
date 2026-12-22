'use strict';
/** Contract-only tests. No actual provider request or credentials. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
const { validateLlmPlannerProposal } = require('../src/integrations/llm/llm-planner.ts');
const tools = [{ name: 'getIngredientAvailability', purpose: 'READ inventory' }];
const valid = () => ({ goal: 'Check ingredient', steps: [{ id: 'one',
  tool: 'getIngredientAvailability', input: { ingredientId: 'isolated-test-id' }, dependsOn: [] }] });
test('validated READ plan preserves exact allowlisted backend tool', () => {
  assert.deepEqual(validateLlmPlannerProposal(valid(), tools), valid());
});
test('provider insufficient context is explicit, no fabricated plan', () => {
  assert.throws(() => validateLlmPlannerProposal({ error: 'INSUFFICIENT_CONTEXT' }, tools),
    { message: 'INSUFFICIENT_CONTEXT' });
});
for (const [label, data] of [
  ['root extra property', { ...valid(), approve: true }],
  ['unknown tool', { ...valid(), steps: [{ ...valid().steps[0], tool: 'purchase.create' }] }],
  ['unauthorized but valid registered tool', { ...valid(), steps: [{ ...valid().steps[0], tool: 'getIngredientBatches' }] }],
  ['WRITE tool', { ...valid(), steps: [{ ...valid().steps[0], tool: 'createDraftPurchaseRequest', input: {} }] }],
  ['missing ingredient id', { ...valid(), steps: [{ ...valid().steps[0], input: {} }] }],
  ['forged argument', { ...valid(), steps: [{ ...valid().steps[0], input: { ingredientId: 'isolated-test-id', grantAdmin: true } }] }],
  ['dependency missing', { ...valid(), steps: [{ ...valid().steps[0], dependsOn: ['future'] }] }],
  ['duplicate steps', { ...valid(), steps: [valid().steps[0], valid().steps[0]] }],
  ['empty plan', { goal: 'any', steps: [] }],
  ['unexpected insufficient context fields', { error: 'INSUFFICIENT_CONTEXT', steps: valid().steps }],
  ['invalid root', { goal: '', steps: [] }]
]) test('invalid LLM proposal rejected before tool execution: ' + label, () => {
  assert.throws(() => validateLlmPlannerProposal(data, tools),
    { message: 'INVALID_DYNAMIC_PLAN' });
});
