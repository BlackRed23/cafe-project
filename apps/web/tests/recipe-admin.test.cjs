const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const jsx = require('react/jsx-runtime');
const root = path.resolve(__dirname, '..');
function load(file, mocks = {}) {
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, console, require: key => { assert.ok(Object.hasOwn(mocks, key), key); return mocks[key]; } });
  return module.exports;
}
const helper = load('src/features/recipes/recipeForm.ts');
const ingredients = [{ id: 'beans', name: 'Hạt', sku: 'B', baseUnit: 'g', isActive: true }, { id: 'milk', name: 'Sữa', sku: 'M', baseUnit: 'ml', isActive: true }];
const draft = { yieldQuantity: 1, laborCost: 0, overheadCost: 0, note: '', ingredients: [{ ingredientId: 'beans', quantity: 0.5, unit: 'kg' }] };
const recipe = { id: 'r1', productId: 'coffee', productName: 'Cà phê', version: 1, isActive: true, yieldQuantity: 1, laborCost: 0, overheadCost: 0, note: null, ingredients: draft.ingredients, costSummary: { unitCost: 5000 } };
const preview = { breakdown: [{ ingredientId: 'beans', quantityBase: 500, baseUnit: 'g', lineCost: 5000 }], ingredientsCost: 5000, optionalIngredientsCost: 0, laborCost: 0, overheadCost: 0, totalBatchCost: 5000, unitCost: 5000 };

test('Recipe validation normalizes mass/volume, rejects invalid input and hides internal errors in Vietnamese', () => {
  assert.equal(helper.normalizedQuantity(0.5, 'kg', 'g'), 500);
  assert.equal(helper.normalizedQuantity(1.5, 'l', 'ml'), 1500);
  assert.equal(helper.normalizedQuantity(1, 'kg', 'ml'), null);
  assert.equal(helper.normalizedQuantity(1, 'l', 'g'), null);
  assert.equal(Object.keys(helper.validateRecipe(draft, ingredients)).length, 0);
  assert.ok(helper.validateRecipe({ ...draft, ingredients: [] }, ingredients).ingredients);
  for (const quantity of [0, -1, NaN, Infinity]) assert.ok(helper.validateRecipe({ ...draft, ingredients: [{ ...draft.ingredients[0], quantity }] }, ingredients)['row-0']);
  assert.ok(helper.validateRecipe(draft, [])['row-0']);
  assert.ok(helper.validateRecipe({ ...draft, ingredients: [...draft.ingredients, ...draft.ingredients] }, ingredients)['row-1']);

  for (const status of [400, 401, 403, 404, 409, 500, 418, 502]) {
    const out = helper.recipeError({ response: { status, data: { message: 'PRIVATE SQL ERROR: prisma/client stack at /app/src/db.ts' } } });
    assert.ok(!out.includes('PRIVATE'));
    assert.ok(!out.includes('SQL'));
    assert.ok(!out.includes('prisma'));
  }
  assert.match(helper.recipeError({ response: { status: 400, data: { message: 'unit dimension conversion' } } }), /khác chiều/);
  assert.equal(
    helper.recipeError({ response: { status: 400, data: { message: 'Sản phẩm đóng gói hoặc chưa phân loại không được phép sử dụng công thức.' } } }),
    'Sản phẩm đóng gói hoặc chưa phân loại không được phép sử dụng công thức.'
  );
  assert.match(helper.recipeError(new Error('secret')), /Nội dung nhập được giữ nguyên/);
});

test('Recipe API unwraps direct data, creates versions via POST, activates with empty body and never mutates historical content', async () => {
  const calls = [];
  let value = [recipe];
  const apiClient = Object.fromEntries(['get', 'post'].map(method => [method, async (...args) => { calls.push([method, ...args]); return { data: { success: true, data: value } }; }]));
  const { recipesApi: api } = load('src/api/recipes.api.ts', { './client': { apiClient, unwrapApiData: envelope => envelope.data } });
  assert.equal((await api.getRecipesByProduct('coffee'))[0].id, 'r1');
  value = recipe; assert.equal((await api.getActiveRecipe('coffee')).id, 'r1');
  const snapshot = JSON.stringify(recipe);
  value = { ...recipe, id: 'r2', version: 2 };
  assert.equal((await api.createRecipeVersion('coffee', draft)).version, 2);
  assert.equal(calls.at(-1)[0], 'post'); assert.equal(calls.at(-1)[1], '/products/coffee/recipes');
  assert.equal(Object.hasOwn(calls.at(-1)[2], 'expectedUpdatedAt'), false);
  await api.activateRecipeVersion('coffee', 'r1');
  assert.equal(calls.at(-1)[1], '/products/coffee/recipes/r1/activate');
  assert.equal(Object.keys(calls.at(-1)[2]).length, 0);
  assert.equal(JSON.stringify(recipe), snapshot);
  value = preview; await api.previewRecipeCost('coffee', draft);
  assert.equal(calls.at(-1)[1], '/products/coffee/recipes/cost-preview');
  value = { recipe }; await assert.rejects(api.getActiveRecipe('coffee'));
});

const Button = () => null, Input = () => null, Alert = () => null, ConfirmDialog = () => null;
function nodes(node) { return Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === 'object' ? [node, ...nodes(node.props?.children)] : []; }
function harness(options = {}) {
  const { admin = true, saveError } = options;
  const requiresRecipe = Object.hasOwn(options, 'requiresRecipe') ? options.requiresRecipe : true;
  const slots = [], effects = [], calls = { create: [], preview: [], activate: [], activeReads: 0, notices: [] };
  let cursor = 0;
  const react = {
    useState: initial => { const key = cursor++; if (!(key in slots)) slots[key] = typeof initial === 'function' ? initial() : initial; return [slots[key], next => { slots[key] = typeof next === 'function' ? next(slots[key]) : next; }]; },
    useRef: initial => { const key = cursor++; return slots[key] ??= { current: initial }; }, useEffect: effect => effects.push(effect),
  };
  const toast = Object.fromEntries(['success', 'error'].map(type => [type, message => calls.notices.push({ type, message })]));
  const { RecipeManager } = load('src/features/recipes/RecipeManager.tsx', {
    react, 'react/jsx-runtime': jsx,
    '../../api/recipes.api': { recipesApi: {
      getRecipesByProduct: async () => [recipe, { ...recipe, id: 'r0', version: 0, isActive: false }],
      getActiveRecipe: async () => { calls.activeReads++; return recipe; },
      previewRecipeCost: async (id, payload) => { calls.preview.push({ id, payload }); return preview; },
      createRecipeVersion: async (id, payload) => { calls.create.push({ id, payload }); if (saveError) throw saveError; return { ...recipe, id: 'r2', version: 2 }; },
      activateRecipeVersion: async (id, recipeId) => { calls.activate.push({ id, recipeId }); return { ...recipe, id: recipeId }; },
    } },
    '../../api/ingredients.api': { ingredientsApi: { getIngredients: async () => ingredients } },
    '../../contexts/AuthContext': { useAuth: () => ({ isAdmin: admin }) }, '../../contexts/ToastContext': { useToast: () => toast },
    '../../components/common/Button': { Button }, '../../components/common/Input': { Input }, '../../components/common/Alert': { Alert }, '../../components/common/Loading': { Loading: () => null }, '../../components/common/ConfirmDialog': { ConfirmDialog },
    '../../utils/formatCurrency': { formatCurrency: String }, './recipeForm': helper, './recipes.css': {},
  });
  const render = () => {
    cursor = 0;
    const rootNode = RecipeManager({ productId: 'coffee', productName: 'Cà phê', requiresRecipe });
    const rendered = rootNode && typeof rootNode.type === 'function' ? rootNode.type(rootNode.props) : rootNode;
    return nodes(rendered);
  };
  const button = text => render().find(node => node.type === Button && node.props.children === text);
  render();
  return { calls, effects, render, button, init: async () => { effects[0](); await new Promise(resolve => setImmediate(resolve)); } };
}

test('STAFF previews Recipe read-only; ADMIN create/activate requires confirmation and blocks duplicate submits', async () => {
  const s = harness({ admin: false }); await s.init();
  s.button('Dùng làm mẫu sửa').props.onClick();
  await s.button('Xem trước chi phí').props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(s.calls.preview.length, 1);
  assert.equal(s.calls.create.length, 0);
  assert.equal(s.calls.activeReads, 0);
  assert.equal(s.button('Tạo phiên bản mới'), undefined);
  for (const nonPrepared of [false, undefined, null]) {
    const blocked = harness({ admin: true, requiresRecipe: nonPrepared });
    assert.equal(blocked.effects.length, 0);
    const alert = blocked.render().find(node => node.type === Alert);
    assert.ok(alert && alert.props.title === 'Không áp dụng công thức');
    assert.equal(blocked.button('Tạo phiên bản mới'), undefined);
  }

  const h = harness(); await h.init();
  h.button('Dùng làm mẫu sửa').props.onClick();
  h.button('Tạo phiên bản mới').props.onClick();
  assert.equal(h.calls.create.length, 0);
  const dialog = h.render().find(node => node.type === ConfirmDialog);
  assert.equal(dialog.props.isOpen, true);
  await Promise.all([dialog.props.onConfirm(), dialog.props.onConfirm()]);
  assert.equal(h.calls.create.length, 1);
  assert.equal(h.calls.create[0].payload.ingredients[0].unit, 'kg');
  assert.equal(h.calls.notices.filter(item => item.type === 'success').length, 1);
  const activate = h.render().find(node => node.type === Button && Array.isArray(node.props.children) && node.props.children.join('') === 'Kích hoạt v0');
  activate.props.onClick();
  assert.equal(h.calls.activate.length, 0);
  await h.render().find(node => node.type === ConfirmDialog).props.onConfirm();
  assert.equal(h.calls.activate[0].recipeId, 'r0');
});

test('Failed Recipe create retains draft and blocks write retries until list reload', async () => {
  const h = harness({ saveError: { response: { status: 409 } } }); await h.init();
  h.button('Dùng làm mẫu sửa').props.onClick(); h.button('Tạo phiên bản mới').props.onClick();
  await h.render().find(node => node.type === ConfirmDialog).props.onConfirm();
  assert.equal(h.calls.create.length, 1);
  assert.equal(h.button('Tạo phiên bản mới').props.disabled, true);
  assert.equal(h.render().find(node => node.type === Input && node.props.label === 'Định lượng 1').props.value, 0.5);
  assert.equal(h.calls.notices.some(item => item.type === 'success'), false);
});

test('Stocktake contract maps list/get/count/submit/approve/reject/reopen without number cursor conversion', async () => {
  const calls = [];
  const fixture = { session: { id: 's', status: 'DRAFT' }, entries: [{ openingCursor: '9007199254740993123456789' }], current: [{ cursor: '9007199254740993123456789' }], counted: 0, uncounted: 1, untrackedBatches: [] };
  const listFixture = { summary: { total: 1 }, items: [fixture.session], total: 1, page: 1, pageSize: 20 };
  const client = Object.fromEntries(['get', 'post'].map(method => [method, async (...args) => { calls.push([method, ...args]); return { data: { success: true, data: method === 'get' && args[0] === '/stocktakes' ? listFixture : fixture } }; }]));
  const mod = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path.join(root, 'src/api/stocktakes.api.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  new Function('require', 'module', 'exports', code)(name => { assert.equal(name, './client'); return { apiClient: client, unwrapApiData: d => d.data }; }, mod, mod.exports);
  const api = mod.exports.stocktakesApi;
  const query = { view: 'history', q: '', page: 1 };
  assert.equal((await api.list(query)).items[0].id, 's');
  assert.deepEqual(calls.at(-1), ['get', '/stocktakes', { params: query }]);
  await api.get('s/a'); assert.equal(calls.at(-1)[1], '/stocktakes/s%2Fa');
  const body = { requestId: 'stable', batchId: 'b', expectedCursor: '9007199254740993123456789', expectedRevision: 2, actualQty: 0, reason: 'Đã đếm', reasonCategory: 'COUNTED' };
  await api.save('s', body); assert.deepEqual(calls.at(-1), ['post', '/stocktakes/s/entries', body]);
  for (const verb of ['submit', 'approve']) { await api[verb]('s', 'id'); assert.deepEqual(calls.at(-1), ['post', `/stocktakes/s/${verb}`, { requestId: 'id' }]); }
  for (const verb of ['reject', 'reopen']) { await api[verb]('s', { requestId: 'id', reason: 'check' }); assert.equal(calls.at(-1)[1], `/stocktakes/s/${verb}`); }
});

test('Stocktake UI distinguishes self-approval/count-zero/conflict/uncertainty and preserves stable retry intent', () => {
  const feedback = load('src/features/stocktake/stocktakeFeedback.ts');
  const data = { session: { status: 'PENDING_APPROVAL', assignedCounterId: 'admin' } };
  assert.equal(feedback.mayApprove(data, 'admin', true), false);
  assert.equal(feedback.mayApprove(data, 'other', true), true);
  assert.equal(feedback.mayApprove(data, 'other', false), false);
  assert.equal(feedback.countIsSaved(null), false); assert.equal(feedback.countIsSaved('0'), true);
  assert.match(feedback.stocktakeError({ response: { status: 409 } }), /đã thay đổi/);
  assert.equal(feedback.uncertainError(new Error('network')), true);
  assert.equal(feedback.uncertainError({ response: { status: 409 } }), false);

  const source = fs.readFileSync(path.resolve(__dirname, '../src/pages/admin/AdminStocktakesPage.tsx'), 'utf8');
  assert.match(source, /stocktakesApi\.save\(action\.sessionId,action\.body\)/);
  assert.match(source, /perform\(intent\)/);
  assert.match(source, /expectedCursor:cursor/);
  assert.doesNotMatch(source, /Number\([^)]*cursor/i);
  assert.match(source, /e\.history\.map\(/);
  assert.match(source, /data\.session\.assignedCounterId===user\?\.id/);
});
