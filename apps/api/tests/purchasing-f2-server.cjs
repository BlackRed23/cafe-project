'use strict';
// F2 REAL Backend source routes, JWT/current-account RBAC, Prisma and a separate PG.
// Bind loopback only and block actual supplier email/payment side effects.
const assert = require('node:assert/strict');
const { URL } = require('node:url');
const target = new URL(process.env.DATABASE_URL || 'http://invalid');
assert.equal(target.hostname, '127.0.0.1');
assert.equal(target.port, '55452');
assert.equal(target.pathname, '/pur_f2_20261120');
assert.equal(process.env.PUR_F2_DB_CONFIRMED, 'YES');
assert.match(process.env.JWT_SECRET || '', /^[A-Za-z0-9_-]{32,}$/);
process.env.NODE_ENV = 'test';
process.env.ENABLE_PAYMENT_EXPIRE_CRON = 'false';
process.env.ENABLE_UNPAID_ORDER_AUTO_CANCEL = 'false';
require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
const express = require('express');
const { errorHandler } = require('../src/common/error-handler');
const app = express();
app.set('json replacer', (_key, v) => typeof v === 'bigint' ? v.toString() : v);
app.use(express.json({ limit: '200kb' }));
// Hard network safety boundary for testing: no PR supplier email or any payment.
app.use((req, res, next) => {
    if (/\/send-email$|\/retry-email$|\/mark-paid$|^\/api\/payments(?:\/|$)/.test(req.path)) {
        return res.status(403).json({ success: false, error: 'F2_EXTERNAL_EFFECT_FORBIDDEN' });
    }
    next();
});
const purchasing = require('../src/modules/purchase/purchase.route');
const supplier = require('../src/modules/supplier/supplier.route');
const recipes = require('../src/modules/recipe/recipe.route');
app.use('/api/categories', require('../src/modules/category/category.route').default);
app.use('/api/system-settings', require('../src/modules/system-setting/system-setting.route').default);
app.use('/api/ingredients', require('../src/modules/ingredient/ingredient.route').ingredientRoutes);
app.use('/api/stocktakes', require('../src/modules/inventory/stocktake.route').stocktakeRoutes);
app.use('/api/suppliers', supplier.supplierRoutes);
app.use('/api/supplier-products', supplier.supplierProductRoutes);
app.use('/api/products', require('../src/modules/product/product.route').default);
app.use('/api/products', recipes.productRecipeRoutes);
app.use('/api/purchase-requests', purchasing.default);
app.use('/api/purchase-orders', purchasing.purchaseOrderRoutes);
app.use('/api/agent', require('../src/modules/agent/agent.route').default);
app.use('/api/auth', require('../src/modules/auth/auth.routes').default);
app.get('/health', (_req, res) => res.json({ success: true, data: {
    status: 'OK', mode: 'F2_ISOLATED_PG_REAL_BACKEND' } }));
app.use(errorHandler);
const port = Number(process.env.PUR_F2_HTTP_PORT || 5014);
assert.ok([5014, 5015].includes(port), 'F2 must bind one of its owned test ports');
const server = app.listen(port, '127.0.0.1', () =>
    console.log('F2_REAL_BACKEND_READY=127.0.0.1:' + port));
process.on('SIGTERM', () => server.close(() => process.exit()));
