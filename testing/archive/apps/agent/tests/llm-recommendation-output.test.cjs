'use strict';
/** Offline LLM recommendation adapter tests: fake transports only. */
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
const { llmRecommendationService } = require('../src/integrations/llm/llm-recommendation.ts');

const valid = () => ({ recommendedQuantity: 12, recommendedSupplierId: 'supplier-1',
  confidence: 0.8, reasoning: 'Stock is low.', emailDraft: 'Please quote.' });
const config = { LLM_PROVIDER: 'openai-compatible', LLM_API_KEY: 'synthetic-test-key',
  LLM_BASE_URL: 'https://provider.invalid/v1', LLM_MODEL: 'test-model', LLM_STRUCTURED_OUTPUT: 'json_object' };

function response(text) {
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: text } }] }) };
}

test('valid structured response and fenced JSON retain typed values', async t => {
  let calls = 0;
  t.mock.method(global, 'fetch', async (url, options) => {
    calls++;
    assert.equal(url, 'https://provider.invalid/v1/chat/completions');
    assert.equal(JSON.parse(options.body).response_format.type, 'json_object');
    return response(calls === 1 ? JSON.stringify(valid()) : '```json\n' + JSON.stringify(valid()) + '\n```');
  });
  assert.deepEqual(await llmRecommendationService.getRecommendation('prompt', config), valid());
  assert.deepEqual(await llmRecommendationService.getRecommendation('prompt', config), valid());
  assert.equal(calls, 2);
});

for (const [field, badValues] of Object.entries({
  recommendedQuantity: [null, true, '12', 0, -1, Infinity],
  confidence: [null, '0.8', -0.1, 1.1],
  recommendedSupplierId: [null, 7, '', '   '],
  reasoning: [null, {}, '', '   '],
  emailDraft: [null, {}]
})) test(`invalid ${field} types/ranges fail without exposing provider content`, async t => {
  let valueIndex = 0;
  t.mock.method(global, 'fetch', async () => response(JSON.stringify({
    ...valid(), [field]: badValues[valueIndex++], providerPrivateField: 'PRIVATE_RESPONSE_MARKER'
  })));
  for (const _value of badValues) {
    await assert.rejects(llmRecommendationService.getRecommendation('prompt', config), error => {
      assert.equal(error.message.includes('PRIVATE_RESPONSE_MARKER'), false);
      return /invalid|valid/i.test(error.message);
    });
  }
});

test('malformed JSON, nonobjects and missing fields reject with sanitized errors', async t => {
  const values = ['PRIVATE_RESPONSE_MARKER invalid JSON', 'null', '[]', '{}', 'true', '"PRIVATE_RESPONSE_MARKER"'];
  let index = 0;
  t.mock.method(global, 'fetch', async () => response(values[index++]));
  for (const _value of values) {
    await assert.rejects(llmRecommendationService.getRecommendation('prompt', config), error => {
      assert.equal(error.message.includes('PRIVATE_RESPONSE_MARKER'), false);
      return /invalid|valid/i.test(error.message);
    });
  }
});

test('transport failure details are not propagated to callers', async t => {
  t.mock.method(global, 'fetch', async () => { throw new Error('PRIVATE_PROVIDER_ERROR_MARKER'); });
  await assert.rejects(llmRecommendationService.getRecommendation('prompt', config), error => {
    assert.equal(error.message.includes('PRIVATE_PROVIDER_ERROR_MARKER'), false);
    return /failed/i.test(error.message);
  });
});

test('non-success provider response is sanitized', async t => {
  t.mock.method(global, 'fetch', async () => ({ ok: false, status: 429,
    json: async () => ({ private: 'PRIVATE_PROVIDER_ERROR_MARKER' }) }));
  await assert.rejects(llmRecommendationService.getRecommendation('prompt', config), error => {
    assert.equal(error.message.includes('PRIVATE_PROVIDER_ERROR_MARKER'), false);
    return /failed/i.test(error.message);
  });
});

test('Anthropic text content uses same strict recommendation validation', async t => {
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    assert.equal(JSON.parse(options.body).model, 'test-model');
    return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: JSON.stringify(valid()) }] }) };
  });
  assert.deepEqual(await llmRecommendationService.getRecommendation('prompt', {
    LLM_PROVIDER: 'anthropic', LLM_API_KEY: 'synthetic-test-key', LLM_MODEL: 'test-model'
  }), valid());
});
