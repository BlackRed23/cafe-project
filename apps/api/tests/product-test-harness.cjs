// Load current TypeScript source. DB supplied explicitly; never load environment files.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { request } = require('./in-process-http.cjs');

let tsModule;
let databaseModule;
let expressModule;
let jwtModule;
const transpileCache = new Map();

function transpileFile(file) {
    let output = transpileCache.get(file);
    if (output === undefined) {
        if (!tsModule) tsModule = require('typescript');
        output = tsModule.transpileModule(fs.readFileSync(file, 'utf8'), {
            compilerOptions: { module: tsModule.ModuleKind.CommonJS, target: tsModule.ScriptTarget.ES2022, esModuleInterop: true }
        }).outputText;
        transpileCache.set(file, output);
    }
    return output;
}

function harness(db, { network = false } = {}) {
    const cache = new Map();
    const secret = 'product-acceptance-test-secret-only';
    function load(file) {
        file = path.resolve(__dirname, '../src', file);
        if (!file.endsWith('.ts')) file += '.ts';
        if (cache.has(file)) return cache.get(file).exports;
        const mod = { exports: {} };
        cache.set(file, mod);
        const source = transpileFile(file);
        new Function('require', 'module', 'exports', source)(name => {
            if (name === '@cafe-project/database') {
                if (!databaseModule) databaseModule = require('@cafe-project/database');
                return { ...databaseModule, prisma: db };
            }
            if (name.endsWith('/env') || name === './env') return { env: { nodeEnv: 'test', jwtSecret: secret } };
            if (name.endsWith('/cloudinary')) return { extractCloudinaryPublicId: () => null, deleteCloudinaryImage: async () => { throw new Error('Cloudinary forbidden'); } };
            if (name.endsWith('/agent.client')) return { scanInventoryViaAgentService: async () => ({}), createAgentLogViaAgentService: async () => ({}) };
            if (name === './auth.service' && file.endsWith('auth.middleware.ts')) return {
                verifyAuthToken: token => {
                    if (!jwtModule) jwtModule = require('jsonwebtoken');
                    return jwtModule.verify(token, secret);
                },
                getCurrentUser: async id => {
                    const user = await db.user.findUnique({ where: { id } });
                    if (!user?.isActive) throw new (load('common/http-error.ts').HttpError)(401, 'Invalid account.');
                    return user;
                }
            };
            return name.startsWith('.') ? load(path.resolve(path.dirname(file), name)) : require(name);
        }, mod, mod.exports);
        return mod.exports;
    }
    let appInstance;
    function getApp() {
        if (!appInstance) {
            if (!expressModule) expressModule = require('express');
            appInstance = expressModule();
            appInstance.use(expressModule.json());
            appInstance.use('/products', load('modules/product/product.route.ts').default);
            appInstance.use('/products', load('modules/recipe/recipe.route.ts').productRecipeRoutes);
            appInstance.use('/orders', load('modules/order/order.route.ts').default);
            appInstance.use(load('common/error-handler.ts').errorHandler);
        }
        return appInstance;
    }
    return {
        load,
        get app() { return getApp(); },
        get service() { return load('modules/product/product.service.ts'); },
        get orders() { return load('modules/order/order.service.ts'); },
        async api(method, route, body, actor) {
            if (actor && !jwtModule) jwtModule = require('jsonwebtoken');
            const options = {
                method, body: body === undefined ? undefined : JSON.stringify(body),
                headers: { 'content-type': 'application/json', ...(actor ? { authorization: `Bearer ${jwtModule.sign({ id: actor }, secret)}` } : {}) }
            };
            const app = getApp();
            const server = network ? http.createServer(app) : undefined;
            try {
                if (server) await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
                const response = server
                    ? await fetch(`http://127.0.0.1:${server.address().port}${route}`, options)
                    : await request(app, route, options);
                return { status: response.status, body: await response.json() };
            } finally {
                if (server?.listening) {
                    server.closeAllConnections();
                    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
                }
            }
        }
    };
}
module.exports = { harness };
