import { randomUUID } from 'node:crypto';
import { HttpError } from '../../common/http-error';
import { evaluateSimulationRestoreBatchEvent, evaluateSimulationRestoreEvent, scanCommittedBusinessEvent } from '../agent/agent.client';
import { simulateSaleRepository, type SimulationDay } from './simulate-sale.repository';
import type { SimulateSaleInput, RandomPreviewInput, RestoreBatchInput } from './simulate-sale.validator';

const dateLabel = (value: Date) => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(value);

const normalizeDays = (input: SimulateSaleInput): SimulationDay[] => {
    if (input.days) return input.days;
    const today = dateLabel(new Date());
    if (input.items) return [{ date: today, items: input.items }];
    if (!input.productId) throw new HttpError(400, 'Vui lòng chọn sản phẩm.');
    if (!input.dailySimulatedQuantity) {
        return [{ date: today, items: [{ productId: input.productId, quantity: input.quantity! }] }];
    }
    let count = input.simulationMode === 'WEEK' ? 7 : input.simulationMode === 'MONTH' ? 30 : 1;
    const first = input.startDate ?? today;
    if (input.simulationMode === 'CUSTOM_RANGE') {
        if (!input.startDate || !input.endDate) throw new HttpError(400, 'Vui lòng chọn khoảng thời gian.');
        count = (Date.parse(input.endDate) - Date.parse(input.startDate)) / 86400000 + 1;
    }
    if (!Number.isInteger(count) || count < 1 || count > 90) throw new HttpError(400, 'Khoảng thời gian mô phỏng phải từ 1 đến 90 ngày.');
    const productId = input.productId;
    const quantity = input.dailySimulatedQuantity;
    return Array.from({ length: count }, (_, i) => ({
        date: new Date(Date.parse(first) + i * 86400000).toISOString().slice(0, 10),
        items: [{ productId, quantity }]
    }));
};

export const simulateSaleService = {
    async sellableProducts() {
        return { products: await simulateSaleRepository.findSellableProducts() };
    },
    async preview(input: RandomPreviewInput) {
        const { days, allocations } = await simulateSaleRepository.previewAllocation(input.dates,
            'items' in input ? { items: input.items } :
                { productCount: input.productCount, minQuantity: input.minQuantity, maxQuantity: input.maxQuantity });
        return { days, allocations, totalQuantity: days.reduce((sum, day) => sum + day.items.reduce((s, i) => s + i.quantity, 0), 0) };
    },
    async run(input: SimulateSaleInput, userId: string) {
        if (input.isPreview) throw new HttpError(400, 'Sử dụng API preview riêng; không cập nhật tồn kho ở chế độ xem trước.');
        const days = normalizeDays(input);
        const scenarioId = randomUUID();
        const dailyResults = await simulateSaleRepository.applyScenario(days, scenarioId, input.note ?? null, userId);
        void scanCommittedBusinessEvent('SIMULATION_CHANGED', scenarioId, userId).catch(error => console.error('[AI_AGENT] Simulation inventory event failed', error));
        const affectedProducts = dailyResults.flatMap(day => day.affectedProducts);
        const affectedProduct = affectedProducts[0];
        return {
            scenarioId, dailyResults, affectedProducts, affectedProduct,
            transactionId: affectedProduct?.transactionId,
            inventoryId: affectedProduct?.inventoryId,
            productId: affectedProduct?.productId,
            productName: affectedProduct?.productName,
            stockBefore: affectedProduct?.stockBefore,
            stockAfter: affectedProduct?.stockAfter,
            newQuantity: affectedProduct?.stockAfter ?? 0,
            decreasedQuantity: affectedProduct?.decreasedQuantity,
            totalQuantity: affectedProducts.reduce((sum, row) => sum + row.decreasedQuantity, 0)
        };
    },
    async restore(transactionId: string, userId: string) {
        if (!transactionId?.trim()) throw new HttpError(400, 'Thiếu mã giao dịch mô phỏng.');
        const normalizedId = transactionId.trim();
        const result = await simulateSaleRepository.restoreSale(normalizedId, userId);
        // Never rollback committed restore if Agent evaluation fails.
        const agentEvaluation = await evaluateSimulationRestoreEvent(normalizedId, userId, {
            productId: result.productId,
            productName: result.productName,
            productSku: result.productSku,
            productIsActive: result.productIsActive,
            stockKind: result.stockKind
        }).catch(error => {
            console.error('[AI_AGENT] Simulation restore evaluation failed', error);
            return {
                status: 'VERIFICATION_FAILED' as const,
                sourceId: normalizedId,
                message: 'Khôi phục tồn kho thành công nhưng AI Agent chưa thực hiện được phân tích.'
            };
        });
        return { ...result, agentEvaluation };
    },
    async restoreBatch(input: RestoreBatchInput, userId: string) {
        const startedAtMs = Date.now();
        const batchId = `simrb_${randomUUID().replace(/-/g, '')}`;
        console.info('[SIMULATION_RESTORE_BATCH_START]', JSON.stringify({
            batchId,
            actorId: userId,
            mode: input.scenarioId ? 'SCENARIO' : 'TRANSACTION_IDS',
            requestedInputCount: input.transactionIds?.length ?? null,
            scenarioId: input.scenarioId ?? null
        }));
        const batchResult = await simulateSaleRepository.restoreSalesBatch(input, userId, batchId);
        console.info('[SIMULATION_RESTORE_BATCH_COMMITTED]', JSON.stringify({
            batchId,
            requestedCount: batchResult.requestedCount,
            succeededCount: batchResult.succeededCount,
            failedCount: batchResult.failedCount,
            totalRestoredQuantity: batchResult.totalRestoredQuantity,
            ledgerCount: batchResult.ledgerCount,
            affectedProductIds: batchResult.affectedProductIds,
            affectedIngredientIds: batchResult.affectedIngredientIds,
            durationMs: Date.now() - startedAtMs
        }));
        // Never rollback committed restores if Agent evaluation fails.
        const agentEvaluation = await evaluateSimulationRestoreBatchEvent(batchId, userId, batchResult, startedAtMs).catch(error => {
            console.error('[AI_AGENT] Simulation batch restore evaluation failed', error);
            return {
                status: 'VERIFICATION_FAILED' as const,
                sourceId: batchId,
                batchId,
                message: 'Khôi phục tồn kho thành công nhưng AI Agent chưa thực hiện được phân tích.'
            };
        });
        return {
            ...batchResult,
            agentEvaluation,
            durationMs: Date.now() - startedAtMs
        };
    },
    async pendingRestore(userId: string) {
        return { pendingRestores: await simulateSaleRepository.findPendingRestore(userId) };
    }
};
