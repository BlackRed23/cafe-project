import { prisma } from '@cafe-project/database';
import { verifiedIsolatedActFault } from './act-isolated-fault';

export function installActReadHarness() {
    const registry = require('../src/tools/registry/tool-registry.ts');
    const create = registry.createToolRegistry;
    registry.createToolRegistry = (services, mode) => {
        if (mode !== 'BACKEND' || !services.availability || !services.batches) return create(services, mode);
        const counts = { availability: 0, batches: 0 };
        const fault = async (type: 'availability' | 'batches', id: string) => {
            const requested = process.env.ACT_E2E_FAULT_CASE;
            if (!requested || !process.env.ACT_E2E_FAULT_INGREDIENT_ID ||
                process.env.ACT_E2E_FAULT_INGREDIENT_ID !== id) return false;
            if (!await verifiedIsolatedActFault(id)) return false;
            const attempt = ++counts[type];
            if (requested === 'TIMEOUT' && type === 'availability') {
                // Registry's REAL 5000ms Promise.race timer, not a synthetic TIMEOUT response.
                await new Promise(resolve => setTimeout(resolve, 5300));
            }
            if (requested === 'TRANSIENT' && type === 'availability' && attempt === 1) {
                throw Object.assign(new Error('TEST_OWNED_TRANSIENT_SERVICE_FAILURE'), { statusCode: 503 });
            }
            if (requested === 'SECOND_STEP_NOT_FOUND' && type === 'batches') {
                throw Object.assign(new Error('TEST_OWNED_SECOND_STEP_NOT_FOUND'), { statusCode: 404 });
            }
            return requested === 'INVALID_OUTPUT' && type === 'availability';
        };

        return create({ ...services,
            availability: async id => {
                if (await fault('availability', id)) return { ...(await services.availability(id)), quantity: 'INVALID' };
                return services.availability(id);
            },
            batches: async id => {
                await fault('batches', id);
                return services.batches(id);
            }
        }, mode);
    };
    const read = prisma.ingredient.findFirst.bind(prisma.ingredient);
    prisma.ingredient.findFirst = async function (query) {
        const ingredientId = query?.where?.id;
        if (query?.select?.rowVersion && query.select.movementCursor && Object.keys(query.select).length === 2) {
            if (process.env.ACT_E2E_FAULT_CASE === 'STALE_VERSION' &&
                await verifiedIsolatedActFault(ingredientId)) {
                let hook: URL;
                try { hook = new URL(process.env.ACT_E2E_STALE_HOOK_URL ?? ''); }
                catch { throw new Error('ACT_TEST_STALE_HOOK_INVALID'); }
                if (hook.protocol !== 'http:' || hook.hostname !== '127.0.0.1' ||
                    hook.pathname !== '/act-stale' || !hook.port) {
                    throw new Error('ACT_TEST_STALE_HOOK_INVALID');
                }
                const reply = await fetch(hook, {
                    method: 'POST', headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ ingredientId }),
                    signal: AbortSignal.timeout(15000)
                });
                if (!reply.ok) throw new Error('ACT_TEST_STALE_HOOK_FAILED');
            }

        }
        return read(query);
    };
}
