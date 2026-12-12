import type {
    AnomalyItem,
    FinanceAnalyticsResponse,
    InventoryAnalyticsResponse,
    ProductAnalyticsResponse,
    TrendAnalyticsResponse
} from '../dashboard.types';

const fmtVnd = (n: number) => `${Math.round(n).toLocaleString('vi-VN')} đ`;

export function detectDashboardAnomalies(
    finance: FinanceAnalyticsResponse,
    products: ProductAnalyticsResponse,
    inventory: InventoryAnalyticsResponse,
    trends: TrendAnalyticsResponse
): AnomalyItem[] {
    const anomalies: AnomalyItem[] = [];
    const { summary, comparison } = finance;

    // 1. Financial accounting identity mismatch check
    if (Math.abs(summary.reconciledIdentityGap) > 1) {
        anomalies.push({
            id: 'anomaly-finance-identity-gap',
            category: 'DATA_QUALITY',
            code: 'FINANCIAL_IDENTITY_MISMATCH',
            severity: 'CRITICAL',
            title: 'Chênh lệch đối soát Doanh thu − Giá vốn ≠ Lợi nhuận gộp',
            description: `Phát hiện sai lệch ${fmtVnd(summary.reconciledIdentityGap)} giữa Doanh thu ghi nhận trừ Giá vốn và Lợi nhuận gộp.`,
            subject: 'Tổng hợp tài chính kỳ hiện tại',
            currentValue: fmtVnd(summary.reconciledIdentityGap),
            expectedOrThreshold: '0 đ (sai số làm tròn <= 1 đ)',
            detectionRule: '|RecognizedRevenue - COGS - GrossProfit| > 1 VND',
            modulePath: '/admin/orders'
        });
    }

    // 2. Completed orders missing cost snapshot
    if (summary.missingCostSnapshotItems > 0) {
        anomalies.push({
            id: 'anomaly-missing-cost-snapshot',
            category: 'DATA_QUALITY',
            code: 'MISSING_COST_SNAPSHOT',
            severity: 'CRITICAL',
            title: 'Đơn hoàn tất thiếu snapshot giá vốn lịch sử',
            description: `Có ${summary.missingCostSnapshotItems} dòng sản phẩm trong đơn COMPLETED chưa được ghi nhận trạng thái COMMITTED/committedAt (tổng doanh thu ${fmtVnd(summary.missingCostSnapshotRevenue)}).`,
            subject: `${summary.missingCostSnapshotItems} dòng OrderItem`,
            currentValue: `${summary.missingCostSnapshotItems} dòng (${fmtVnd(summary.missingCostSnapshotRevenue)})`,
            expectedOrThreshold: '0 dòng thiếu snapshot',
            detectionRule: 'Order.status = COMPLETED AND (OrderItem.consumptionStatus != COMMITTED OR committedAt IS NULL)',
            modulePath: '/admin/orders'
        });
    }

    // 3. Sold products with unconfirmed zero historical cost
    if (summary.unconfirmedZeroCostItems > 0) {
        const names = products.missingCostProducts
            .filter((p) => p.hasUnconfirmedZeroCost)
            .map((p) => p.productName)
            .slice(0, 3)
            .join(', ');
        anomalies.push({
            id: 'anomaly-unconfirmed-zero-cost',
            category: 'DATA_QUALITY',
            code: 'UNCONFIRMED_ZERO_COGS',
            severity: 'WARNING',
            title: 'Sản phẩm phát sinh bán nhưng giá vốn lịch sử bằng 0 đ',
            description: `Có ${summary.unconfirmedZeroCostItems} dòng bán hàng có doanh thu ${fmtVnd(summary.unconfirmedZeroCostRevenue)} nhưng snapshot totalCost = 0 đ (${names || 'xem chi tiết sản phẩm'}). Biên lợi nhuận có thể đang bị phóng đại.`,
            subject: names || 'Sản phẩm có giá vốn 0 đ',
            currentValue: `${summary.unconfirmedZeroCostItems} dòng · ${fmtVnd(summary.unconfirmedZeroCostRevenue)}`,
            expectedOrThreshold: 'totalCost > 0 cho sản phẩm có doanh thu > 0',
            detectionRule: 'OrderItem.consumptionStatus = COMMITTED AND totalCost = 0 AND lineRevenue > 0',
            modulePath: '/admin/products'
        });
    }

    // 4. Unpaid completed orders
    if (summary.unpaidCompletedOrders > 0) {
        anomalies.push({
            id: 'anomaly-unpaid-completed',
            category: 'DATA_QUALITY',
            code: 'UNPAID_COMPLETED_ORDERS',
            severity: 'WARNING',
            title: 'Đơn đã hoàn tất nhưng chưa xác nhận thanh toán PAID',
            description: `Có ${summary.unpaidCompletedOrders}/${summary.completedOrders} đơn COMPLETED đang ở trạng thái thanh toán khác PAID (doanh thu sản phẩm ${fmtVnd(summary.unpaidCompletedRevenue)}).`,
            subject: `${summary.unpaidCompletedOrders} đơn hàng COMPLETED`,
            currentValue: `${summary.unpaidCompletedOrders} đơn (${fmtVnd(summary.unpaidCompletedRevenue)})`,
            expectedOrThreshold: '100% đơn COMPLETED có paymentStatus = PAID',
            detectionRule: 'Order.status = COMPLETED AND Order.paymentStatus != PAID',
            modulePath: '/admin/orders'
        });
    }

    // 5. Inventory integrity warnings
    const integrityWarnings =
        inventory.summary.packaged.integrityWarnings + inventory.summary.ingredients.integrityWarnings;
    if (integrityWarnings > 0) {
        anomalies.push({
            id: 'anomaly-inventory-integrity',
            category: 'DATA_QUALITY',
            code: 'INVENTORY_LOT_MISMATCH',
            severity: 'CRITICAL',
            title: 'Lệch đối soát giữa tồn kho tổng và tổng các lô hàng',
            description: `Có ${integrityWarnings} mặt hàng không khớp giữa số tồn tổng và tổng lô khả dụng/giữ chỗ.`,
            subject: `${integrityWarnings} mặt hàng kho`,
            currentValue: `${integrityWarnings} mặt hàng`,
            expectedOrThreshold: '0 mặt hàng lệch đối soát lô',
            detectionRule: '|physicalQty - sum(batchQty)| > 0.001 OR reserved > usable',
            modulePath: '/admin/inventory'
        });
    }

    // 6. Abnormal gross margin (business rule: < 30% or > 95% when revenue > 0)
    if (summary.grossMarginPercent !== null && summary.recognizedRevenue > 0) {
        if (summary.grossMarginPercent < 30) {
            anomalies.push({
                id: 'anomaly-low-margin',
                category: 'BUSINESS',
                code: 'LOW_GROSS_MARGIN',
                severity: 'WARNING',
                title: 'Biên lợi nhuận gộp toàn kỳ thấp hơn ngưỡng mục tiêu 30%',
                description: `Biên lợi nhuận gộp kỳ hiện tại đạt ${summary.grossMarginPercent.toFixed(1)}%, thấp hơn mức mục tiêu vận hành >= 30%.`,
                subject: 'Biên lợi nhuận gộp kỳ hiện tại',
                currentValue: `${summary.grossMarginPercent.toFixed(1)}%`,
                expectedOrThreshold: '>= 30%',
                detectionRule: 'RecognizedRevenue > 0 AND GrossMarginPercent < 30% (ngưỡng nghiệp vụ)',
                modulePath: '/admin/products'
            });
        } else if (summary.grossMarginPercent > 95) {
            anomalies.push({
                id: 'anomaly-suspicious-high-margin',
                category: 'DATA_QUALITY',
                code: 'ABNORMALLY_HIGH_MARGIN',
                severity: 'WARNING',
                title: 'Biên lợi nhuận gộp cao bất thường (> 95%)',
                description: `Biên lợi nhuận đạt ${summary.grossMarginPercent.toFixed(1)}%, có khả năng thiếu dữ liệu giá vốn đầu vào.`,
                subject: 'Biên lợi nhuận gộp kỳ hiện tại',
                currentValue: `${summary.grossMarginPercent.toFixed(1)}%`,
                expectedOrThreshold: '30% – 95%',
                detectionRule: 'RecognizedRevenue > 0 AND GrossMarginPercent > 95% (ngưỡng kiểm tra chất lượng giá vốn)',
                modulePath: '/admin/ingredients'
            });
        }
    }

    // 7. Sharp revenue drop vs previous period (> 25% decline when previous > 0)
    if (
        comparison.recognizedRevenue.growthPercent !== null &&
        comparison.recognizedRevenue.growthPercent <= -25
    ) {
        anomalies.push({
            id: 'anomaly-revenue-drop',
            category: 'BUSINESS',
            code: 'SHARP_REVENUE_DROP',
            severity: 'WARNING',
            title: 'Doanh thu ghi nhận giảm mạnh so với kỳ trước',
            description: `Doanh thu kỳ hiện tại (${fmtVnd(summary.recognizedRevenue)}) giảm ${Math.abs(comparison.recognizedRevenue.growthPercent).toFixed(1)}% so với kỳ trước (${fmtVnd(comparison.recognizedRevenue.previous ?? 0)}).`,
            subject: 'Doanh thu sản phẩm ghi nhận',
            currentValue: `${comparison.recognizedRevenue.growthPercent.toFixed(1)}%`,
            expectedOrThreshold: 'Giảm không quá 25% so với kỳ trước cùng độ dài',
            detectionRule: 'PreviousRevenue > 0 AND GrowthRate <= -25% (ngưỡng nghiệp vụ)',
            modulePath: '/admin/orders'
        });
    }

    // 8. Waste cost spike (> 10% of ingredient consumption cost)
    const consumeCost = inventory.summary.ingredients.totalConsumeCostInPeriod;
    const wasteCost = inventory.summary.ingredients.totalWasteCostInPeriod;
    if (wasteCost > 0 && (consumeCost === 0 || wasteCost / consumeCost > 0.1)) {
        const ratio = consumeCost > 0 ? `${((wasteCost / consumeCost) * 100).toFixed(1)}%` : 'N/A (chưa có tiêu hao)';
        anomalies.push({
            id: 'anomaly-waste-spike',
            category: 'BUSINESS',
            code: 'HIGH_WASTE_RATIO',
            severity: 'WARNING',
            title: 'Chi phí hao hụt nguyên liệu cao so với tiêu hao',
            description: `Chi phí hao hụt trong kỳ là ${fmtVnd(wasteCost)} (tỷ lệ so với tiêu hao: ${ratio}).`,
            subject: 'Hao hụt nguyên liệu (WASTE)',
            currentValue: `${fmtVnd(wasteCost)} (${ratio})`,
            expectedOrThreshold: '<= 10% chi phí tiêu hao nguyên liệu',
            detectionRule: 'WasteCost > 0 AND (ConsumeCost = 0 OR WasteCost / ConsumeCost > 10%)',
            modulePath: '/admin/ingredients'
        });
    }

    // 9. High stock but low/no consumption (slow moving)
    const slowIngredients = inventory.ingredientItems.filter(
        (i) => i.isActive && i.slowMoving && i.stockValue >= 100000
    );
    if (slowIngredients.length > 0) {
        const totalSlowVal = slowIngredients.reduce((s, i) => s + i.stockValue, 0);
        anomalies.push({
            id: 'anomaly-slow-stock',
            category: 'BUSINESS',
            code: 'HIGH_STOCK_LOW_CONSUMPTION',
            severity: 'INFO',
            title: 'Nguyên liệu tồn kho giá trị cao nhưng chưa phát sinh tiêu hao',
            description: `Có ${slowIngredients.length} nguyên liệu đang hoạt động không phát sinh tiêu hao trong kỳ (tổng giá trị tồn ${fmtVnd(totalSlowVal)}).`,
            subject: slowIngredients.slice(0, 3).map((i) => i.ingredientName).join(', '),
            currentValue: `${slowIngredients.length} nguyên liệu (${fmtVnd(totalSlowVal)})`,
            expectedOrThreshold: 'Có tiêu hao trong kỳ >= 7 ngày đối với hàng tồn >= 100.000 đ',
            detectionRule: 'availableQty > 0 AND consumeQtyInPeriod = 0 AND stockValue >= 100,000 VND AND periodDays >= 7',
            modulePath: '/admin/ingredients'
        });
    }

    // 10. Low stock while demand is rising
    const risingIngredientIds = new Set(
        trends.ingredientConsumptionTrends
            .filter((t) => t.growthPercent !== null && t.growthPercent >= 20)
            .map((t) => t.ingredientId)
    );
    const lowStockRising = inventory.ingredientItems.filter(
        (i) =>
            i.isActive &&
            (i.status === 'LOW_STOCK' || i.status === 'OUT_OF_STOCK') &&
            risingIngredientIds.has(i.ingredientId)
    );
    if (lowStockRising.length > 0) {
        anomalies.push({
            id: 'anomaly-low-stock-rising-demand',
            category: 'BUSINESS',
            code: 'LOW_STOCK_RISING_DEMAND',
            severity: 'CRITICAL',
            title: 'Nguyên liệu tồn kho thấp trong khi nhu cầu tiêu hao đang tăng',
            description: `Có ${lowStockRising.length} nguyên liệu đang dưới ngưỡng tối thiểu đồng thời tiêu hao tăng >= 20% so với kỳ trước.`,
            subject: lowStockRising.map((i) => i.ingredientName).join(', '),
            currentValue: `${lowStockRising.length} nguyên liệu`,
            expectedOrThreshold: 'availableQty > minThreshold khi tiêu hao tăng >= 20%',
            detectionRule: '(status IN [LOW_STOCK, OUT_OF_STOCK]) AND ingredientConsumptionGrowth >= 20%',
            modulePath: '/admin/ingredients'
        });
    }

    return anomalies;
}
