import { randomUUID } from 'node:crypto';
import { HttpError } from '../../common/http-error';
import { scanCommittedBusinessEvent } from '../agent/agent.client';
import { simulateSaleRepository, type SimulationDay } from './simulate-sale.repository';
import type { SimulateSaleInput, RandomPreviewInput } from './simulate-sale.validator';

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
        const result = await simulateSaleRepository.restoreSale(transactionId.trim(), userId);
        void scanCommittedBusinessEvent('SIMULATION_CHANGED', transactionId.trim(), userId).catch(error => console.error('[AI_AGENT] Simulation restore event failed', error));
        return result;
    },
    async pendingRestore(userId: string) {
        return { pendingRestores: await simulateSaleRepository.findPendingRestore(userId) };
    }
};
