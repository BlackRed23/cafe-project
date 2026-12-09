import { prisma, type AgentLog, type Prisma } from '@cafe-project/database';

type AgentFailureInput = {
    triggerType?: string;
    productIds?: string[];
    ingredientIds?: string[];
    scope?: 'ALL' | 'PRODUCT' | 'INGREDIENT';
    productId?: string;
    sourceType?: string;
    sourceId?: string;
    note?: string;
};

const safeJsonParse = (value?: string | null): unknown => {
    if (!value) return null;
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
};

const serializeAgentLogField = (value: unknown): string | null => {
    if (value === undefined || value === null) return null;
    if (typeof value === "string") return value;

    try {
        return JSON.stringify(value);
    } catch {
        return String(value);
    }
};

const asString = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined;

const field = (value: unknown, key: string): unknown =>
    value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;

const toAgentLogDto = (log: AgentLog) => {
    const input = safeJsonParse(log.input);
    const output = safeJsonParse(log.output);
    const result = log.result || '';
    const reason = asString(field(output, 'reason')) || result || asString(log.action);

    return {
        id: log.id,
        action: log.action,
        status: log.error_message || result === 'FAILED' ? 'FAILED' : 'SUCCESS',
        result,
        reason,
        message: asString(field(output, 'message')) || 'Agent xử lý thất bại.',
        triggerType: asString(field(input, 'triggerType')),
        productId: asString(field(output, 'productId')) || asString(field(input, 'productId')),
        productName: asString(field(output, 'productName')) || asString(field(input, 'productName')),
        inventoryId: asString(field(output, 'inventoryId')) || asString(field(input, 'inventoryId')),
        purchaseRequestId: asString(field(output, 'purchaseRequestId')),
        referenceType: log.reference_type,
        referenceId: log.reference_id,
        input,
        output,
        reasoning: log.reasoning,
        errorMessage: log.error_message,
        fallbackUsed: log.fallback_used,
        createdAt: log.triggered_at,
        error_message: log.error_message,
        reference_type: log.reference_type,
        reference_id: log.reference_id
    };
};

const safeErrorMessage = (error: unknown): string => {
    if (error instanceof Error && error.message) return error.message;
    if (typeof error === 'string' && error.trim()) return error.trim();
    return 'Unknown Agent service error.';
};

const failureReason = (error: unknown): 'AGENT_SERVICE_TIMEOUT' | 'AGENT_SERVICE_UNAVAILABLE' => {
    const message = safeErrorMessage(error).toLowerCase();
    return message.includes('timeout') || message.includes('aborted') ? 'AGENT_SERVICE_TIMEOUT' : 'AGENT_SERVICE_UNAVAILABLE';
};

export const agentFailureLogService = {
    async createServiceUnavailableLog(input: AgentFailureInput = {}, error: unknown, userId?: string) {
        const errorMessage = safeErrorMessage(error);
        const reason = failureReason(error);
        const timedOut = reason === 'AGENT_SERVICE_TIMEOUT';
        const message = timedOut
            ? 'AI Agent chưa phản hồi trong thời gian cho phép. Chưa xác nhận được kết quả kiểm tra.'
            : 'Hiện chưa kết nối được với AI Agent. Chưa xác nhận được kết quả xử lý.';
        const output = {
            failed: true,
            reason,
            message,
            errorMessage,
            productId: input.productId,
            productIds: input.productIds,
            ingredientIds: input.ingredientIds,
            notification: {
                type: 'error',
                title: timedOut ? 'Chưa nhận được kết quả kiểm tra' : 'Chưa kết nối được AI Agent',
                description: timedOut
                    ? 'Yêu cầu đã quá thời gian chờ. Hãy kiểm tra nhật ký phiên trước khi quét lại để tránh xử lý trùng.'
                    : 'Không nhận được phản hồi từ dịch vụ AI Agent. Hãy kiểm tra kết nối và nhật ký trước khi thử lại.',
                actionLabel: 'Xem nhật ký Agent',
                actionUrl: '/admin/agent-logs'
            }
        };

        const log = await prisma.agentLog.create({
            data: {
                action: 'AGENT_SERVICE_UNAVAILABLE',
                input: serializeAgentLogField({
                    triggerType: input.triggerType,
                    productId: input.productId,
                    productIds: input.productIds,
                    ingredientIds: input.ingredientIds,
                    scope: input.scope,
                    sourceType: input.sourceType,
                    sourceId: input.sourceId,
                    note: input.note
                }),
                output: serializeAgentLogField(output),
                reasoning: message,
                result: 'FAILED',
                fallback_used: false,
                error_message: errorMessage,
                reference_type: input.sourceType || 'AgentService',
                reference_id: input.sourceId,
                creator: userId ? { connect: { id: userId } } : undefined
            }
        });

        return toAgentLogDto(log);
    },

    async listLogs(query: Record<string, unknown> = {}) {
        const page = Number.parseInt(String(query.page ?? '1'), 10) || 1;
        const limit = Math.min(Number.parseInt(String(query.limit ?? '20'), 10) || 20, 100);
        const status = asString(query.status)?.toUpperCase();
        const action = asString(query.action);
        const productId = asString(query.productId);
        const and: Prisma.AgentLogWhereInput[] = [];
        const logId = asString(query.logId);
        if (logId) and.push({ id: logId });
        if (action) and.push({ action });
        if (status === 'FAILED') and.push({ OR: [{ result: 'FAILED' }, { error_message: { not: null } }] });
        if (productId) {
            and.push({
                OR: [
                    { input: { contains: productId } },
                    { output: { contains: productId } },
                    { reference_id: productId }
                ]
            });
        }
        const where: Prisma.AgentLogWhereInput = and.length ? { AND: and } : {};
        const [total, logs] = await Promise.all([
            prisma.agentLog.count({ where }),
            prisma.agentLog.findMany({
                where,
                orderBy: { triggered_at: 'desc' },
                skip: (page - 1) * limit,
                take: limit
            })
        ]);

        return {
            logs: logs.map(toAgentLogDto),
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.max(1, Math.ceil(total / limit))
            }
        };
    }
};
