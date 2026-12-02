'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = process.env.CAFE_PROJECT_ROOT || 'D:/KLTN/source/cafe-project';
const routes = fs.readFileSync(path.join(root, 'apps/web/src/routes/AppRoutes.tsx'), 'utf8');
const guard = fs.readFileSync(path.join(root, 'apps/web/src/routes/AdminOnlyRoute.tsx'), 'utf8');
const production = routes;
const mock = fs.readFileSync(path.join(__dirname, '../fixtures/src/main.tsx'), 'utf8');
for (const [mode, text] of [['production', production], ['mock', mock]]) {
  test(`${mode}: product create and edit require AdminOnlyRoute`, () => {
    for (const segment of ['products/create', 'products/:id/edit']) {
      const line = text.split(/\r?\n/).find(s => s.includes(`path="${segment}"`));
      assert.ok(line, `missing ${mode} ${segment}`);
      assert.match(line, /element=\{<AdminOnlyRoute><AdminProductFormPage \/><\/AdminOnlyRoute>\}/,
        `${mode} ${segment} missing AdminOnlyRoute`);
    }
  });
  test(`${mode}: product listing remains STAFF-accessible in admin workspace`, () => {
    assert.match(text, /<Route path="products" element=\{<AdminProductsPage \/>\} \/>/);
  });
}
test('AdminOnlyRoute redirects authenticated non-admin (STAFF) to dashboard', () => {
  assert.match(guard, /if \(!isAdmin\)\s*\{\s*return <Navigate to="\/admin\/dashboard" replace \/>;/);
  assert.match(guard, /if \(!isAuthenticated\)\s*\{\s*return <Navigate to="\/login" replace \/>;/);
});
test('production recipe view remains available to STAFF (untouched)', () => {
  const recipe = fs.readFileSync(path.join(root, 'apps/api/src/modules/recipe/recipe.route.ts'), 'utf8');
  assert.match(recipe, /roleMiddleware\(UserRole.ADMIN, UserRole.STAFF\)/);
});
