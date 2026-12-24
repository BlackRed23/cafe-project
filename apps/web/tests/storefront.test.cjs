const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const jsx = require('react/jsx-runtime');

const root = path.resolve(__dirname, '..');
function load(file, mocks, globals = {}) {
  const module = { exports: {} };
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports,
    require: id => { assert.ok(Object.hasOwn(mocks, id), `Unexpected dependency ${id}`); return mocks[id]; },
    ...globals,
  });
  return module.exports;
}
function nodes(node) {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== 'object') return [];
  return [node, ...nodes(node.props?.children)];
}

function layout({ authenticated = false, role = 'CUSTOMER', open = false } = {}) {
  const calls = { routes: [], logout: 0, effects: [], states: [], listeners: new Map() };
  const Link = () => null, Navigate = () => null;
  const user = authenticated ? { name: 'Customer', email: 'customer@example.test', role } : null;
  const icons = Object.fromEntries(['ShoppingCart', 'LogOut', 'ShieldAlert', 'Menu', 'X', 'ArrowRight', 'Key', 'ChevronDown', 'User', 'Package'].map(name => [name, () => null]));
  const { CustomerLayout } = load('src/layouts/CustomerLayout.tsx', {
    react: { useState: () => [open, value => calls.states.push(value)], useRef: () => ({ current: null }), useEffect: effect => calls.effects.push(effect) },
    'react/jsx-runtime': jsx,
    'react-router-dom': { Link, Outlet: () => null, Navigate, useLocation: () => ({ pathname: '/' }), useNavigate: () => route => calls.routes.push(route) },
    '../contexts/AuthContext': { useAuth: () => ({ user, isAuthenticated: authenticated, logout: () => calls.logout++ }) },
    '../contexts/CartContext': { useCart: () => ({ totalItems: 3 }) },
    'lucide-react': icons,
    '../assets/logo-inventory1.png': 'logo.png',
    '../features/storefront/StorefrontTheme': { ThemeControl: () => null },
    '../features/storefront/useStorefrontTheme': { useStorefrontTheme: () => ({ preference: 'system', choose() {} }) },
    '../features/storefront/useStorefrontMotion': { useStorefrontMotion: () => ({ current: null }) },
    '../features/storefront/storefront.css': {},
  }, { document: {
    addEventListener: (name, callback) => calls.listeners.set(name, callback),
    removeEventListener: name => calls.listeners.delete(name),
  } });
  return { tree: CustomerLayout(), calls, Link, Navigate };
}

test('Customer shell retains real routes, cart count, auth navigation and admin redirect', () => {
  const guest = layout(); const all = nodes(guest.tree);
  const carts = all.filter(n => n.type === guest.Link && n.props.to === '/cart');
  assert.equal(carts.length, 2);
  assert.ok(carts.every(n => n.props['aria-label'].includes('3')));
  for (const route of ['/', '/products', '/#gallery', '/#contact']) assert.ok(all.some(n => n.props?.to === route));
  const login = all.find(n => n.type === 'button' && n.props.children === 'Đăng nhập');
  login.props.onClick(); assert.deepEqual(guest.calls.routes, ['/login']);
  const account = layout({ authenticated: true, open: true }); const accountNodes = nodes(account.tree);
  for (const route of ['/profile', '/my-orders', '/change-password']) assert.ok(accountNodes.some(n => n.props?.to === route));
  const logout = accountNodes.find(n => n.type === 'button' && nodes(n).some(child => child.props?.children?.includes?.(' Đăng xuất')));
  assert.ok(logout); logout.props.onClick();
  assert.equal(account.calls.logout, 1); assert.deepEqual(account.calls.routes, ['/login']);
  const admin = layout({ authenticated: true, role: 'ADMIN' });
  assert.equal(admin.tree.type, admin.Navigate); assert.equal(admin.tree.props.to, '/admin/dashboard'); assert.equal(admin.tree.props.replace, true);
});

test('Mobile/account disclosure labels and Escape cleanup retain keyboard access', () => {
  const page = layout({ authenticated: true, open: true });
  const all = nodes(page.tree);
  for (const id of ['storefront-mobile-nav', 'storefront-account']) {
    assert.ok(all.some(n => n.props?.id === id));
    assert.ok(all.some(n => n.type === 'button' && n.props['aria-controls'] === id && n.props['aria-expanded'] === true));
  }
  const cleanup = page.calls.effects[1]();
  page.calls.listeners.get('keydown')({ key: 'Escape' });
  assert.deepEqual(page.calls.states, [false, false]);
  cleanup(); assert.equal(page.calls.listeners.has('keydown'), false);
  assert.ok(all.some(n => n.props?.href === '#storefront-main'));
  assert.ok(all.some(n => n.type === 'main' && n.props.id === 'storefront-main' && n.props.tabIndex === -1));
});

{
  const stockModule = load('src/utils/productStock.ts', {});
  const product = (id, quantity = 2, extra = {}) => ({
    id, name: `Test coffee ${id}`, price: 65000, unit: 'hộp', inventory: { quantity }, ...extra,
  });
  const ProductCard = () => null;
  const Loading = () => null;
  const Link = () => null;

  function homeHarness({ products = [product('one')], loading = false, authenticated = true, items = [], didAdd = true, apiProducts = [], apiError } = {}) {
    const calls = { warnings: [], navigation: [], adds: [], states: [], effects: [], errors: [], scroll: [], requests: 0 };
    let stateIndex = 0;
    const { HomePage } = load('src/pages/HomePage.tsx', {
      react: {
        useState: () => {
          const index = stateIndex++;
          return [index === 0 ? products : loading, value => calls.states.push({ index, value })];
        },
        useEffect: effect => calls.effects.push(effect),
      },
      'react/jsx-runtime': jsx,
      'react-router-dom': { Link, useNavigate: () => (...args) => calls.navigation.push(args), useLocation: () => ({ pathname: '/' }) },
      'lucide-react': {},
      '../api/products.api': { productsApi: { getProducts: async () => { calls.requests++; if (apiError) throw apiError; return apiProducts; } } },
      '../contexts/CartContext': { useCart: () => ({ items, addToCart: (...args) => { calls.adds.push(args); return didAdd; } }) },
      '../contexts/ToastContext': { useToast: () => ({ warning: message => calls.warnings.push(message) }) },
      '../contexts/AuthContext': { useAuth: () => ({ isAuthenticated: authenticated }) },
      '../utils/productStock': stockModule,
      '../features/storefront/ProductCard': { ProductCard },
      '../components/common/Loading': { Loading },
      '../features/home/HomeEditorial': { HomeHero: () => null, BrandStory: () => null, HomeGallery: () => null },
    }, {
      window: { scrollTo: (...args) => calls.scroll.push(args) },
      console: { error: (...args) => calls.errors.push(args) },
    });
    const allNodes = nodes(HomePage());
    const cards = allNodes.filter(node => node.type === ProductCard);
    return { calls, nodes: allNodes, cards, add: value => cards[0].props.onAddToCart(value) };
  }

  test('Home requests API products, retains stock-first selection and three-product limit', async () => {
    const data = [product('sold-out', 0), product('one'), product('inactive', 5, { is_active: false }), product('two'), product('three'), product('four')];
    const { calls } = homeHarness({ apiProducts: data });
    calls.effects[0]();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.requests, 1);
    assert.deepEqual(calls.scroll, [[0, 0]]);
    assert.deepEqual(Array.from(calls.states.find(state => state.index === 0).value, item => item.id), ['one', 'two', 'three']);
    assert.equal(calls.states.find(state => state.index === 1).value, false);
    assert.equal(data[0].id, 'sold-out');
  });

  test('Home keeps loading, empty and failed-read behavior', async () => {
    const pending = homeHarness({ loading: true });
    assert.equal(pending.nodes.filter(node => node.type === Loading).length, 1);
    assert.equal(pending.cards.length, 0);
    const empty = homeHarness({ products: [] });
    assert.equal(empty.cards.length, 0);
    assert.ok(empty.nodes.some(node => typeof node.props?.children === 'string' && node.props.children.includes('Chưa có sản phẩm')));
    const error = new Error('Home read test failure');
    const failed = homeHarness({ products: [], apiError: error });
    failed.calls.effects[0]();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(failed.calls.errors[0][1], error);
    assert.equal(failed.calls.states.find(state => state.index === 1).value, false);
    assert.equal(failed.calls.adds.length, 0);
  });

  test('Home passes original API-backed products to existing ProductCard and keeps product route', () => {
    const products = [product('one'), product('two')];
    const { cards, nodes: allNodes } = homeHarness({ products });
    assert.equal(cards.length, 2);
    assert.equal(cards[0].props.product, products[0]);
    assert.equal(cards[1].props.product, products[1]);
    assert.ok(allNodes.some(node => node.type === Link && node.props.to === '/products'));
  });

  test('Home navigates to product detail from cart action even when unauthenticated', () => {
    const { add, calls } = homeHarness({ authenticated: false });
    add(product('one'));
    assert.equal(calls.adds.length, 0);
    assert.equal(calls.warnings.length, 0);
    assert.equal(calls.navigation[0][0], '/products/one');
  });

  test('Home blocks absent/zero stock before navigating to product detail', () => {
    for (const value of [product('one', 0), product('one', 1, { inventory: undefined })]) {
      const { add, calls } = homeHarness(); add(value);
      assert.equal(calls.adds.length, 0);
      assert.equal(calls.navigation.length, 0);
      assert.match(calls.warnings[0], /hết hàng/);
    }
  });

  test('Home navigates to product detail instead of directly adding to cart', () => {
    const value = product('one', 3);
    const { add, calls } = homeHarness({ items: [{ product: value, quantity: 1 }] });
    add(value);
    assert.equal(calls.adds.length, 0);
    assert.equal(calls.warnings.length, 0);
    assert.equal(calls.navigation[0][0], '/products/one');
  });
}
