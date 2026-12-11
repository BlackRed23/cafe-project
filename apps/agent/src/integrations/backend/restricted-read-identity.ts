import { AsyncLocalStorage } from 'node:async_hooks';
import { createHmac } from 'node:crypto';
import { requireInternalSecret } from '../../internal-auth';

export type RestrictedReadIdentity = {
    principal: 'SYSTEM_READ_ONLY';
    trigger: string;
    sourceId: string;
    businessActorId?: string;
    ingredientIds?: string[];
    productIds?: string[];
    scanSessionId: string;
    alertAttempt?: string;
    expiresAt: number;
};

const current = new AsyncLocalStorage<{ identity: RestrictedReadIdentity; token: string }>();

export const withRestrictedReadIdentity = <T>(identity: RestrictedReadIdentity,
    work: () => Promise<T>): Promise<T> => {
    const payload = Buffer.from(JSON.stringify(identity)).toString('base64url');
    const signature = createHmac('sha256', requireInternalSecret()).update(payload).digest('base64url');
    return current.run({ identity, token: payload + '.' + signature }, work);
};

export const restrictedReadToken = () => current.getStore()?.token;
export const restrictedReadIdentity = () => current.getStore()?.identity;

export const requireRestrictedReadScope = (actorId: string, ingredientId: string) => {
    const identity = current.getStore()?.identity;
    if (actorId !== 'SYSTEM_READ_ONLY' || identity?.principal !== actorId ||
        identity.expiresAt <= Date.now() || !identity.ingredientIds?.includes(ingredientId)) {
        throw new Error('FORBIDDEN');
    }
};

export const requireRestrictedProductReadScope = (actorId: string, productId: string) => {
    const identity = current.getStore()?.identity;
    if (actorId !== 'SYSTEM_READ_ONLY' || identity?.principal !== actorId ||
        identity.expiresAt <= Date.now() || !identity.productIds?.includes(productId) ||
        identity.ingredientIds?.length) throw new Error('FORBIDDEN');
};
