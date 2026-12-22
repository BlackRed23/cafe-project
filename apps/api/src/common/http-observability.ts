import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { Request, RequestHandler } from 'express';

const DEFAULT_SLOW_HTTP_THRESHOLD_MS = 2000;

const resolveSlowThresholdMs = (): number => {
    const raw = Number(process.env.HTTP_SLOW_THRESHOLD_MS);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_SLOW_HTTP_THRESHOLD_MS;
};

const SLOW_HTTP_THRESHOLD_MS = resolveSlowThresholdMs();

const joinRouteSegments = (...segments: Array<string | undefined>): string => {
    const joined = segments
        .filter((segment): segment is string => typeof segment === 'string' && segment.length > 0)
        .join('')
        .replace(/\/{2,}/g, '/');
    if (!joined) return '/';
    return joined !== '/' && joined.endsWith('/') ? joined.slice(0, -1) : joined;
};

const stripQueryAndSanitizePath = (rawUrl: string | undefined): string => {
    if (typeof rawUrl !== 'string' || rawUrl.length === 0) return '/';
    const queryIndex = rawUrl.indexOf('?');
    const hashIndex = rawUrl.indexOf('#');
    let end = rawUrl.length;
    if (queryIndex >= 0 && queryIndex < end) end = queryIndex;
    if (hashIndex >= 0 && hashIndex < end) end = hashIndex;
    const rawPath = rawUrl.slice(0, end).trim() || '/';
    const normalized = (rawPath.startsWith('/') ? rawPath : `/${rawPath}`).replace(/\/{2,}/g, '/');
    return normalized !== '/' && normalized.endsWith('/') ? normalized.slice(0, -1) : normalized;
};

const resolveFullRoute = (req: Request): string => {
    const routePath: unknown = req.route?.path;
    if (typeof routePath === 'string') {
        return joinRouteSegments(req.baseUrl, routePath);
    }
    return stripQueryAndSanitizePath(req.originalUrl || req.url);
};

export const observeHttp: RequestHandler = (req, res, next) => {
    const requestId = randomUUID();
    const started = performance.now();
    let finalized = false;

    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    const logIfExceptional = (aborted: boolean): void => {
        if (finalized) return;
        finalized = true;

        const durationMs = Math.round(performance.now() - started);
        const status = res.statusCode;
        const isServerError = status >= 500;
        const isClientError = status >= 400 && status < 500;
        const isSlow = durationMs >= SLOW_HTTP_THRESHOLD_MS;

        if (!aborted && !isServerError && !isClientError && !isSlow) {
            return;
        }

        const level = isServerError ? 'error' : 'warn';
        const event = aborted
            ? 'http.request.aborted'
            : isServerError || isClientError
              ? 'http.request.failed'
              : 'http.request.slow';

        const payload = JSON.stringify({
            level,
            event,
            timestamp: new Date().toISOString(),
            requestId,
            method: req.method,
            route: resolveFullRoute(req),
            workflowId: res.locals.workflowId,
            status,
            durationMs,
            ...(isSlow ? { slow: true, slowThresholdMs: SLOW_HTTP_THRESHOLD_MS } : {}),
            ...(aborted ? { aborted: true } : {})
        });

        if (level === 'error') {
            console.error(payload);
        } else {
            console.warn(payload);
        }
    };

    res.once('finish', () => {
        logIfExceptional(false);
    });

    res.once('close', () => {
        if (!res.writableEnded) {
            logIfExceptional(true);
        }
    });

    next();
};
