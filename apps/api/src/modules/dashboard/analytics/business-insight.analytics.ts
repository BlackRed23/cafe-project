import type {
    AnomalyItem,
    BusinessInsightItem,
    FinanceAnalyticsResponse,
    InsightsAnalyticsResponse,
    InventoryAnalyticsResponse,
    ProductAnalyticsResponse,
    TrendAnalyticsResponse
} from '../dashboard.types';

const fmtVnd = (n: number) => `${Math.round(n).toLocaleString('vi-VN')} đ`;

export function buildBusinessInsights(
    finance: FinanceAnalyticsResponse,
    products: ProductAnalyticsResponse,
    inventory: InventoryAnalyticsResponse,
    trends: TrendAnalyticsResponse,
    anomalies: AnomalyItem[]
): InsightsAnalyticsResponse {
    const insights: BusinessInsightItem[] = [];
    const periodLabel = `${finance.metadata.period.from} → ${finance.metadata.period.to} (${finance.metadata.period.days} ngày)`;
    const { summary, comparison } = finance;

    // Insight 1: Unconfirmed zero cost on sold products (explicitly highlighted in Section 14 example)
    if (products.missingCostProducts.length > 0) {
        const sample = products.missingCostProducts[0]!;
        const totalAffectedRev = products.missingCostProducts.reduce((s, p) => s + p.recognizedRevenue, 0);
        insights.push({
            id: 'insight-unconfirmed-product-cost',
            type: 'DATA_QUALITY',
            title: 'Phát hiện sản phẩm phát sinh bán nhưng chưa xác nhận giá vốn lịch sử',
            description: `${products.missingCostProducts.length} sản phẩm (ví dụ: ${sample.productName}, bán ${sample.soldQty} đơn vị, giá vốn hiện tại ${fmtVnd(sample.currentCostPrice)}) có doanh thu ${fmtVnd(totalAffectedRev)} nhưng snapshot giá vốn lịch sử bằng 0 đ hoặc chưa ghi nhận.`,
            severity: summary.missingCostSnapshotItems > 0 ? 'CRITICAL' : 'WARNING',
            period: periodLabel,
            subject: products.missingCostProducts.map((p) => p.productName).join(', '),
            currentValue: `${products.missingCostProducts.length} sản phẩm · Doanh thu ${fmtVnd(totalAffectedRev)} · Giá vốn lịch sử 0 đ`,
            benchmarkValue: '100% dòng bán có snapshot giá vốn > 0 đ đã xác nhận',
            dataSource: 'OrderItem (totalCost, consumptionStatus, committedAt), Product (costPrice)',
            formulaOrCondition: 'soldQty > 0 AND (missingCostSnapshot OR (committed AND totalCost = 0))',
            threshold: '0 sản phẩm thiếu xác nhận giá vốn',
            dataQuality: 'WARNING',
            limitation: 'Dashboard chỉ đọc dữ liệu hiện có, không tự động cập nhật giá vốn lịch sử hoặc backfill snapshot.',
            recommendedCheck: 'Kiểm tra giá nhập kho của sản phẩm đóng gói hoặc định mức công thức và snapshot giá vốn trên chi tiết đơn hàng.',
            modulePath: '/admin/products'
        });
    }

    // Insight 2: Shipping revenue separation transparency
    if (summary.shippingRevenue > 0) {
        insights.push({
            id: 'insight-shipping-separation',
            type: 'FINANCE',
            title: 'Phí vận chuyển được tách riêng khỏi doanh thu sản phẩm để chuẩn hóa biên lợi nhuận',
            description: `Tổng giá trị đơn hàng hoàn tất là ${fmtVnd(summary.grossOrderValue)}, gồm ${fmtVnd(summary.recognizedRevenue)} doanh thu sản phẩm & topping và ${fmtVnd(summary.shippingRevenue)} phí vận chuyển.`,
            severity: 'INFO',
            period: periodLabel,
            subject: 'Cơ cấu doanh thu đơn hàng COMPLETED',
            currentValue: `Doanh thu SP: ${fmtVnd(summary.recognizedRevenue)} | Phí ship: ${fmtVnd(summary.shippingRevenue)}`,
            benchmarkValue: `Lợi nhuận gộp = Doanh thu SP − COGS = ${fmtVnd(summary.grossProfit)}`,
            dataSource: 'Order (totalAmount, shippingFee), OrderItem (price, quantity, totalCost)',
            formulaOrCondition: 'GrossOrderValue = RecognizedProductRevenue + ShippingRevenue (trước điều chỉnh)',
            threshold: 'Sai lệch đối soát <= 1 đ',
            dataQuality: finance.metadata.dataQuality.status,
            limitation: 'Không gộp phí vận chuyển vào mẫu số tính biên lợi nhuận gộp sản phẩm.',
            recommendedCheck: 'Đối chiếu chi phí giao hàng thực tế riêng với doanh thu phí vận chuyển nếu cần đánh giá lãi ròng vận chuyển.',
            modulePath: '/admin/orders'
        });
    }

    // Insight 3: ABC Revenue Concentration
    if (products.abcAnalysis.status === 'AVAILABLE') {
        const groupA = products.abcAnalysis.groups.find((g) => g.abcClass === 'A');
        if (groupA && groupA.productCount > 0) {
            const topNames = products.allProducts
                .filter((p) => p.abcClass === 'A')
                .slice(0, 3)
                .map((p) => p.productName)
                .join(', ');
            insights.push({
                id: 'insight-abc-concentration',
                type: 'PRODUCT',
                title: `Nhóm A (${groupA.productCount} sản phẩm) đóng góp ${groupA.revenueSharePercent.toFixed(1)}% doanh thu`,
                description: `Doanh thu kỳ hiện tại tập trung vào nhóm sản phẩm chủ lực (${topNames}) với tổng đóng góp ${fmtVnd(groupA.revenue)} / ${fmtVnd(products.abcAnalysis.totalRecognizedRevenue)}.`,
                severity: groupA.productCount <= 2 && groupA.revenueSharePercent >= 75 ? 'WARNING' : 'INFO',
                period: periodLabel,
                subject: topNames || 'Sản phẩm nhóm A',
                currentValue: `${groupA.productCount} sản phẩm (${groupA.revenueSharePercent.toFixed(1)}% doanh thu)`,
                benchmarkValue: 'Phân nhóm ABC theo ngưỡng tích lũy 80% / 95%',
                dataSource: 'OrderItem (COMPLETED, SALE), Product',
                formulaOrCondition: 'Sắp xếp doanh thu giảm dần; cộng dồn tỷ trọng đến ngưỡng 80% (nhóm A)',
                threshold: 'Rủi ro tập trung khi <= 2 sản phẩm chiếm >= 75% doanh thu',
                dataQuality: products.metadata.dataQuality.status,
                limitation: 'Phân tích phản ánh cơ cấu trong kỳ đã chọn; chưa đủ để kết luận nguyên nhân thị trường.',
                recommendedCheck: 'Ưu tiên đảm bảo tồn kho nguyên liệu cho nhóm A và kiểm tra độ ổn định biên lợi nhuận của các sản phẩm này.',
                modulePath: '/admin/products'
            });
        }
    }

    // Insight 4: Unpaid completed orders
    if (summary.unpaidCompletedOrders > 0) {
        insights.push({
            id: 'insight-unpaid-completed-orders',
            type: 'DATA_QUALITY',
            title: 'Cần đối soát thanh toán cho các đơn hàng đã hoàn tất',
            description: `${summary.unpaidCompletedOrders}/${summary.completedOrders} đơn hàng COMPLETED (tổng doanh thu sản phẩm ${fmtVnd(summary.unpaidCompletedRevenue)}) hiện chưa có trạng thái paymentStatus = PAID.`,
            severity: 'WARNING',
            period: periodLabel,
            subject: `${summary.unpaidCompletedOrders} đơn COMPLETED chưa PAID`,
            currentValue: `${summary.unpaidCompletedOrders} đơn (${fmtVnd(summary.unpaidCompletedRevenue)})`,
            benchmarkValue: '0 đơn COMPLETED chưa xác nhận thanh toán',
            dataSource: 'Order (status, paymentStatus)',
            formulaOrCondition: 'status = COMPLETED AND paymentStatus != PAID',
            threshold: '0 đơn lệch trạng thái thanh toán',
            dataQuality: 'WARNING',
            limitation: 'Một số đơn tiền mặt hoặc đơn cũ có thể đã thu tiền thực tế nhưng chưa bấm xác nhận thanh toán trên hệ thống.',
            recommendedCheck: 'Mở danh sách Đơn hàng, lọc đơn COMPLETED có trạng thái thanh toán PENDING để đối chiếu thu ngân.',
            modulePath: '/admin/orders'
        });
    }

    // Insight 5: Inventory availability & brewability risk
    const criticalIngs = inventory.ingredientItems.filter(
        (i) => i.isActive && (i.status === 'OUT_OF_STOCK' || i.status === 'LOW_STOCK')
    );
    const unavailablePrepared = inventory.preparedItems.filter(
        (p) => p.isActive && p.status === 'UNAVAILABLE'
    );
    if (criticalIngs.length > 0 || unavailablePrepared.length > 0) {
        const outCount = criticalIngs.filter((i) => i.status === 'OUT_OF_STOCK').length;
        const lowCount = criticalIngs.filter((i) => i.status === 'LOW_STOCK').length;
        insights.push({
            id: 'insight-inventory-risk',
            type: 'INVENTORY',
            title: 'Cảnh báo tồn kho nguyên liệu và khả năng pha chế tại thời điểm hiện tại',
            description: `Tại snapshot hiện tại có ${outCount} nguyên liệu hết tồn khả dụng, ${lowCount} nguyên liệu dưới ngưỡng tối thiểu và ${unavailablePrepared.length} món pha chế đang bán không đủ nguyên liệu pha chế.`,
            severity: outCount > 0 || unavailablePrepared.length > 0 ? 'CRITICAL' : 'WARNING',
            period: `Snapshot lúc ${new Date(inventory.snapshotAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`,
            subject: criticalIngs.slice(0, 4).map((i) => i.ingredientName).join(', ') || 'Kho nguyên liệu',
            currentValue: `${outCount} hết hàng · ${lowCount} dưới ngưỡng · ${unavailablePrepared.length} món không thể pha`,
            benchmarkValue: 'availableQty > minThreshold cho tất cả nguyên liệu đang dùng',
            dataSource: 'Ingredient, IngredientBatch, Recipe, RecipeIngredient',
            formulaOrCondition: 'available = min(physical, usableUnexpiredLots) - reserved <= minThreshold',
            threshold: 'minThreshold cấu hình theo từng nguyên liệu',
            dataQuality: inventory.metadata.dataQuality.status,
            limitation: 'Đây là trạng thái snapshot hiện tại, không phải tồn kho lịch sử của kỳ lọc. Dashboard không tự tạo PR hay kích hoạt Agent.',
            recommendedCheck: 'Kiểm tra chi tiết tại trang Nguyên liệu & Kho để quyết định tạo yêu cầu nhập hàng hoặc kiểm kê.',
            modulePath: '/admin/ingredients'
        });
    }

    // Insight 6: Period-over-period growth or contraction
    if (comparison.recognizedRevenue.growthPercent !== null) {
        const g = comparison.recognizedRevenue.growthPercent;
        insights.push({
            id: 'insight-period-revenue-comparison',
            type: 'TREND',
            title: g >= 0 ? `Doanh thu sản phẩm tăng ${g.toFixed(1)}% so với kỳ trước` : `Doanh thu sản phẩm giảm ${Math.abs(g).toFixed(1)}% so với kỳ trước`,
            description: `Doanh thu ghi nhận đạt ${fmtVnd(summary.recognizedRevenue)} so với ${fmtVnd(comparison.recognizedRevenue.previous ?? 0)} của kỳ liền trước (${finance.metadata.comparisonPeriod.from} → ${finance.metadata.comparisonPeriod.to}).`,
            severity: g <= -25 ? 'WARNING' : 'INFO',
            period: periodLabel,
            subject: 'Tăng trưởng doanh thu kỳ hiện tại vs kỳ trước',
            currentValue: fmtVnd(summary.recognizedRevenue),
            benchmarkValue: fmtVnd(comparison.recognizedRevenue.previous ?? 0),
            dataSource: 'Order, OrderItem (COMPLETED)',
            formulaOrCondition: '(CurrentRevenue - PreviousRevenue) / PreviousRevenue × 100',
            threshold: 'Cảnh báo khi giảm >= 25%',
            dataQuality: finance.metadata.dataQuality.status,
            limitation: trends.historySufficiency.canAssertStrongTrend
                ? 'Biến động kỳ-trước thể hiện tương quan theo thời gian, không khẳng định nguyên nhân đơn lẻ.'
                : trends.historySufficiency.note,
            recommendedCheck: 'So sánh thêm số đơn hoàn tất, AOV và cơ cấu sản phẩm bán chạy trong tab Tài chính & Sản phẩm.',
            modulePath: '/admin/orders'
        });
    }

    // Insight 7: Forecast data sufficiency transparency
    if (trends.forecasts.length > 0) {
        const validatedCount = trends.forecasts.filter(
            (f) => f.validationStatus === 'VALIDATED_ON_OBSERVED_USAGE'
        ).length;
        insights.push({
            id: 'insight-forecast-readiness',
            type: 'TREND',
            title:
                validatedCount > 0
                    ? `${validatedCount}/${trends.forecasts.length} mặt hàng đủ dữ liệu xác thực dự báo nhu cầu`
                    : 'Dữ liệu lịch sử tiêu hao chưa đủ để xác thực mô hình dự báo SMA',
            description:
                validatedCount > 0
                    ? `Nguồn dự báo BUSINESS_DAY_SMA_V1 đã xác thực backtest cho ${validatedCount} mặt hàng theo ngày kinh doanh Việt Nam.`
                    : `Cả ${trends.forecasts.length} mặt hàng theo dõi hiện có số điểm kiểm thử lăn (commonOrigins) thấp hơn ngưỡng tối thiểu 7 ngày (cần 30 ngày quan sát liên tục trước mỗi điểm kiểm thử).`,
            severity: 'INFO',
            period: 'Cửa sổ lịch sử 90 ngày kinh doanh đã hoàn tất (Asia/Ho_Chi_Minh)',
            subject: 'Dự báo nhu cầu tiêu hao (demand-forecast.ts)',
            currentValue: `${validatedCount}/${trends.forecasts.length} mặt hàng đạt VALIDATED_ON_OBSERVED_USAGE`,
            benchmarkValue: 'commonOrigins >= 7 và không có bất thường chưa rà soát',
            dataSource: 'packages/database/src/demand-forecast.ts (readDemandForecastEvidence)',
            formulaOrCondition: 'Rolling 1-day backtest trên SMA 7/14/30 ngày với 30 ngày quan sát liền trước',
            threshold: 'MIN_COMMON_ORIGINS = 7',
            dataQuality: validatedCount > 0 ? 'GOOD' : 'WARNING',
            limitation: 'Không hiển thị MAE/WAPE/Bias giả khi thiếu điểm kiểm thử; chỉ dùng tỷ lệ tham khảo 30 ngày (referenceDailyRate) để quan sát mô tả.',
            recommendedCheck: 'Theo dõi tích lũy giao dịch tiêu hao thực tế trong tab Phân tích dữ liệu và màn hình Kho.',
            modulePath: '/admin/inventory'
        });
    }

    const dataAnomalyCount = anomalies.filter((a) => a.category === 'DATA_QUALITY').length;
    const businessAnomalyCount = anomalies.filter((a) => a.category === 'BUSINESS').length;

    const allWarnings = Array.from(
        new Set([
            ...finance.metadata.dataQuality.warnings,
            ...products.metadata.dataQuality.warnings,
            ...inventory.metadata.dataQuality.warnings,
            ...trends.metadata.dataQuality.warnings
        ])
    );

    const allLimitations = Array.from(
        new Set([
            ...finance.metadata.dataQuality.limitations,
            ...inventory.metadata.dataQuality.limitations,
            ...trends.metadata.dataQuality.limitations
        ])
    );

    const level =
        anomalies.some((a) => a.severity === 'CRITICAL')
            ? 'DEGRADED'
            : anomalies.some((a) => a.severity === 'WARNING') || allWarnings.length > 0
              ? 'WARNING'
              : 'GOOD';

    return {
        metadata: {
            ...finance.metadata,
            dataSources: [
                'Order',
                'OrderItem',
                'Product',
                'Inventory',
                'Ingredient',
                'InventoryTransaction',
                'demand-forecast.ts'
            ],
            dataQuality: {
                status: level,
                warnings: allWarnings,
                limitations: allLimitations
            }
        },
        anomalies,
        insights,
        dataQualitySummary: {
            level,
            dataAnomalyCount,
            businessAnomalyCount,
            warnings: allWarnings,
            limitations: allLimitations
        }
    };
}
