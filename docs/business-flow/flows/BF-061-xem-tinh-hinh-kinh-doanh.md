# BF-061 · Xem tình hình kinh doanh

SUPPORTING · IMPORTANT · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Nhân viên xem số đơn hôm nay, hàng thiếu và đơn mua chờ nhận. Quản trị viên còn xem tiền bán hàng, lãi gộp, món bán chạy và khả năng phục vụ. Doanh thu được xếp vào ngày tạo đơn, có thể gồm đơn hoàn tất chưa thu tiền. Chọn kỳ cũ vẫn thấy tồn kho hiện tại. [A–H]

## 1. Mục đích, actor và trigger

W17 /admin/dashboard phục vụ giám sát vận hành (IMPORTANT). AdminRoute cho STAFF và ADMIN. STAFF gọi staff-summary. ADMIN mở overview mặc định 30 ngày, tất cả sản phẩm, rồi chọn tab kinh doanh hoặc kho. API cũng cho ADMIN đọc staff-summary. CUSTOMER không được vào các tuyến này. [A–C]

## 2. Điều kiện thực hiện

API nhận today, 7d, 14d, 30d, 90d, days từ 1 đến 365 hoặc khoảng from/to gồm hai đầu, tối đa 365 ngày. Kỳ đặt sẵn ưu tiên trước days. Thiếu đầu mốc tùy chọn, ngày sai, đảo chiều hoặc trộn kỳ đặt sẵn với from/to trả 400. Ngày Asia/Ho_Chi_Minh (UTC+7), truy vấn từ đầu ngày đầu đến trước đầu ngày sau ngày cuối. Kỳ trước liền kề, dài bằng kỳ đang xem. Bộ lọc ALL/PACKAGED/PREPARED chỉ chuyển vào phép tổng hợp sản phẩm. [B–D]

## 3. Các bước xử lý

1. Trang gọi hook → dashboardApi → GET /api/dashboard/staff-summary hoặc /analytics/{overview,finance,products,inventory,trends,insights} → controller → dashboardService → dashboardRepository. Các tab nạp dữ liệu theo nhu cầu. Hook lưu bộ nhớ 60 giây theo người, vai trò, phần và bộ lọc, kiểm yêu cầu đang chạy và bỏ kết quả cũ. Có thử lại và làm mới. [A–D]

2. STAFF đọc song song số đơn, sản phẩm đóng gói, nguyên liệu và PO. ADMIN đọc Order cùng dòng, topping, trạng thái thanh toán liên quan, danh mục, lô và biến động kho theo phần cần xem. Đây là các lần đọc riêng, chưa thấy transaction cố định cùng thời điểm cho toàn màn hình. Không thấy ghi lại doanh số hay tồn. [D,E]

3. Overview dùng lại bộ tính tài chính, sản phẩm ALL và kho, lấy sáu món đầu và bốn nhận định đầu. Xu hướng rút gọn ở đây có chuỗi ngày nhưng bỏ dự báo và xu hướng tiêu hao nguyên liệu. Insights đầy đủ dựng lại các nhóm, nhận diện bất thường và sinh nhận định theo điều kiện trong mã. [D,M,N]

## 4. Quy tắc và phân quyền

**Đơn và thanh toán.** totalOrders là số Order tạo trong kỳ, gồm hủy. Đếm riêng CANCELLED, PENDING, PREPARING, PROCESSING. completedOrders chỉ đếm COMPLETED nếu paymentStatus khác REFUNDED và không có bất kỳ Payment REFUNDED. Chỉ một giao dịch hoàn tiền cũng loại toàn đơn, không trừ riêng số tiền hoàn. Các Payment chỉ dùng để kiểm điều kiện, không nhân số dòng tiền theo số lần trả. Tách PAID và phần còn lại theo paymentStatus của đơn. Đơn hủy không tạo doanh thu hoặc giá vốn trong phép tính này dù đã có tiêu hao. Không thấy khoản hoàn hàng độc lập được trừ thêm. [E,F]

**Dòng bán.** Chỉ SALE chưa bị thay và chưa VOIDED. Cộng số lượng món, không cộng số topping vào lượng bán. Doanh thu dòng = làm tròn hai số lẻ của giá lưu × số món + tổng giá từng topping × số lượng topping đã lưu. Không nhân topping lần nữa. Phí vận chuyển, tổng giá trị đơn và điều chỉnh lần lượt cộng shippingFee, totalAmount, adjustmentTotal trên đơn đủ điều kiện, không cộng lại vào doanh thu sản phẩm. Dòng thay thế hợp lệ được xét thay dòng cũ. [F,H]

**Giá vốn.** Chỉ nhận totalCost của dòng COMMITTED có committedAt. Thêm chi phí REMAKE đủ điều kiện một lần, không thêm doanh thu. Khi chốt tiêu hao, món pha chế dùng chi phí nguyên liệu, topping và phần nhân công, chi phí chung theo sản lượng. Đóng gói dùng costPrice tại bước tạo snapshot nhân lượng. Dashboard không lấy giá vốn hiện tại để bù snapshot thiếu. Dòng bán thiếu snapshot đóng góp 0 vào giá vốn, có cảnh báo riêng cho thiếu dữ liệu và dòng có doanh thu nhưng chi phí bằng 0. [F–H]

**Thời gian và mô phỏng.** Đơn dùng createdAt, không lọc theo ngày thu tiền, hoàn tất hay hoàn tiền. Trạng thái hiện tại có thể làm kỳ cũ thay đổi. Chuỗi ngày nhóm theo ngày Việt Nam, cùng điều kiện đơn và dòng. WASTE lấy ngày giao dịch kho. SIMULATE_SALE không nằm trong các loại truy vấn tiêu hao, bán và hao hụt. [BF-040](BF-040-mo-phong-ban-hang.md) vẫn làm thay đổi lượng tồn hiện tại. [D–G,J,O]

## 5. Dữ liệu và kết quả

**Nhân viên.** Đơn hôm nay đếm mọi trạng thái từ đầu ngày Việt Nam, nhánh này không truyền mốc kết thúc. Cảnh báo cộng thiếu và hết của nguyên liệu hoạt động và sản phẩm đóng gói hoạt động chưa xóa. Khả dụng ≤0 là hết, dương đến ngưỡng là thấp, thiếu kho đóng gói tính hết, số dư không hợp lệ bị bỏ qua. Nhãn chờ nhận đếm PurchaseOrder CONFIRMED hoặc PARTIALLY_RECEIVED dù biến web có chữ PR. [A,D,E,J]

**Tài chính.** Lãi gộp = doanh thu sản phẩm − giá vốn đã ghi nhận. Biên = 100 × lãi gộp / doanh thu khi doanh thu dương, thiếu giá vốn có thể mang PARTIAL_DATA. AOV = doanh thu / completedOrders. Tỷ lệ hoàn tất = 100 × completedOrders / totalOrders. Hai tỷ số sau trả null khi mẫu bằng 0. Hao hụt = tổng trị tuyệt đối totalCost của WASTE, trình bày riêng. Không suy ra lãi ròng. So kỳ trước dùng chênh lệch chia trị tuyệt đối kỳ trước × 100, nền 0 không tính tăng trưởng, biên dùng điểm phần trăm. [F,G]

**Sản phẩm.** Cộng theo productId và so lượng kỳ trước, ghép danh mục chưa xóa hiện tại. Giá và giá vốn hiện tại là thông tin danh mục. Đếm toàn danh mục và trạng thái hoạt động riêng với các hàng sau lọc. Top 10 theo lượng rồi doanh thu, nhóm bán ít bỏ A và món không bán, chưa bán xét món hoạt động. Biên thấp dưới 30%. ABC xếp doanh thu dương giảm dần, tỷ trọng trên tổng trong danh sách lọc, xét tích lũy trước dòng dưới 80% là A, dưới 95% là B, còn lại C. [I]

**Tồn hiện tại.** Đóng gói lấy lô dương còn hạn trừ giữ chỗ. Nguyên liệu lấy số nhỏ hơn giữa tồn vật lý và lô AVAILABLE chưa hết hạn hoặc không hạn, trừ giữ chỗ. Kiểm tổng lô và số giữ, dữ liệu lệch có trạng thái riêng. Cận hạn trong bảy ngày. Giá trị vật lý cộng tồn đóng gói × costPrice hiện tại khi giá dương và tổng lượng nguyên liệu còn trong lô × đơn giá lô, kể cả phần không dùng được. Vòng quay trả null, INSUFFICIENT_DATA vì thiếu tồn bình quân lịch sử. [J,K]

**Tiêu hao và phục vụ.** Nguyên liệu cộng trị tuyệt đối lượng và chi phí CONSUME, WASTE tách riêng. Đóng gói dùng xuất ORDER âm, thiếu số xuất thì dùng lượng bán. Số ngày đủ dùng dựa trên khả dụng / mức dùng trung bình ngày. Tồn dương không dùng trong kỳ từ bảy ngày được đánh dấu chậm. Khả năng pha lấy nhỏ nhất của phần nguyên khả dụng / định mức mỗi phần trên nguyên liệu bắt buộc của công thức hoạt động phiên bản cao nhất. Tách thiếu công thức, hết, thấp đến 10 phần và sẵn sàng. [E,J,K]

**Xu hướng và nhận định.** Đọc thêm 29 ngày, trung bình trượt doanh thu 7/14/30 ngày, lãi 7 ngày. Chỉ đủ cơ sở xu hướng mạnh khi kỳ ≥14 ngày và ≥7 ngày có giao dịch. Tăng tiêu hao so kỳ trước chỉ tính khi lượng trước dương. Dự báo theo ngày kinh doanh đã đóng tại lúc tính, tối đa sáu nguyên liệu và ba hàng đóng gói, dùng xuất theo đơn đã đối chiếu, gồm SALE và REMAKE. So cửa sổ 7/14/30 theo sai số tuyệt đối trung bình khi đủ dữ liệu, lỗi một mục có thể bỏ mục đó. Nhận định gồm thiếu giá vốn, đơn chưa trả, sức pha, cảnh báo biên, hao hụt, thiếu hàng khi mức dùng tăng. Nhánh giảm doanh thu yêu cầu kỳ đã đóng, nền dương, ít nhất ba đơn đủ điều kiện kỳ trước và giảm từ 25%. [L–O]

## 6. Ngoại lệ quan trọng

**Khác phạm vi đã xác nhận [E–I].** Tài chính và chuỗi ngày cộng chi phí làm lại. Bảng sản phẩm chỉ lấy SALE rồi ghép danh mục hiện tại. Khi có REMAKE đã chốt, ngay cả bộ lọc ALL cũng có thể cho tổng lãi theo món cao hơn lãi gộp. Món đã xóa khỏi danh mục còn có thể thiếu ở chi tiết. Nếu bảng nhằm phân tích riêng dòng bán, chưa cần sửa phép tính, nên ghi rõ phần loại trừ. Nếu yêu cầu đối soát tuyệt đối, cần tách khoản chênh do làm lại và món ngoài danh mục trước khi cộng. Chưa xác nhận yêu cầu này.

**Giới hạn ghi nhận [F–H].** Nếu dùng báo cáo để đo dòng tiền hoặc lãi đầy đủ sau hủy, số liệu có thể lệch vì tiêu chí là đơn hoàn tất, không phải tiền thực thu hay mọi lần xuất kho. Chi phí thiếu có thể làm lãi hiển thị cao. Giữ cảnh báo và đối chiếu các dòng thiếu trước khi sử dụng. Chưa có căn cứ đổi sang PAID hay giá hiện tại.

**Nghi vấn lệch giữa các lần tải [B,D,M].** Các tab đọc riêng và có cache. Khi đơn đổi trạng thái trong khoảng đó, hai số có thể khác nhau. So cùng kỳ sau làm mới trước khi kết luận. Có lặp phép đọc và tổng hợp giữa overview, insights và các tab, nhưng cả sáu endpoint đều có nơi gọi và trả phạm vi khác nhau. Chưa có căn cứ xóa hoặc hợp nhất. [Rà soát Dashboard trước](../../final-audit/01_ADMIN_DASHBOARD.md) dùng làm chỉ dẫn, không kế thừa kết luận runtime.

## 7. Bằng chứng mã nguồn

- [A] `apps/web/src/routes/AppRoutes.tsx:131-141 — AppRoutes()`, `apps/web/src/routes/AdminRoute.tsx:10-28 — AdminRoute()`, `apps/web/src/pages/admin/AdminDashboardPage.tsx:25-67 — StaffOperationalDashboard()`, `apps/web/src/pages/admin/AdminDashboardPage.tsx:115-193 — AdminDashboardPage()`, `apps/web/src/api/dashboard.api.ts:42-116 — getStaffStats(), getAnalyticsOverview(), getAnalyticsFinance(), getAnalyticsProducts(), getAnalyticsInventory(), getAnalyticsTrends(), getAnalyticsInsights()`
- [B] `apps/web/src/features/dashboard/hooks/useDashboardAnalytics.ts:36-65 — getCached(), setCached()`, `apps/web/src/features/dashboard/hooks/useDashboardAnalytics.ts:116-151 — useStaffDashboard()`, `apps/web/src/features/dashboard/hooks/useDashboardAnalytics.ts:164-314 — useDashboardAnalytics()`, `apps/web/src/features/dashboard/hooks/useDashboardAnalytics.ts:318-555 — useDashboardAnalytics()`
- [C] `apps/api/src/index.ts:81-81 — app.use()`, `apps/api/src/modules/dashboard/dashboard.route.ts:14-27 — router.get()`, `apps/api/src/modules/dashboard/dashboard.controller.ts:17-86 — getStaffSummary(), getAnalyticsOverview(), getAnalyticsFinance(), getAnalyticsProducts(), getAnalyticsInventory(), getAnalyticsTrends(), getAnalyticsInsights()`, `apps/api/src/modules/dashboard/dashboard.validator.ts:6-151 — vnDayStartUtc(), parseDashboardAnalyticsQuery()`
- [D] `apps/api/src/modules/dashboard/dashboard.service.ts:34-84 — getStaffSummary()`, `apps/api/src/modules/dashboard/dashboard.service.ts:90-214 — getAnalyticsFinance(), getAnalyticsProducts(), getAnalyticsInventory(), getAnalyticsTrends()`, `apps/api/src/modules/dashboard/dashboard.service.ts:215-286 — getAnalyticsInsights()`, `apps/api/src/modules/dashboard/dashboard.service.ts:289-404 — getAnalyticsOverview()`
- [E] `apps/api/src/modules/dashboard/dashboard.repository.ts:8-105 — findOrdersInRange(), countOrdersByStatus()`, `apps/api/src/modules/dashboard/dashboard.repository.ts:106-215 — findPackagedProductsForStock(), findCatalogProducts(), findIngredientsWithBatches()`, `apps/api/src/modules/dashboard/dashboard.repository.ts:217-255 — findInventoryTransactionsInRange(), countPurchaseOrdersAwaitingReceipt()`
- [F] `apps/api/src/modules/dashboard/analytics/financial.analytics.ts:25-127 — isOrderEligibleForRevenue(), isSaleOrderItem(), hasConfirmedCostSnapshot(), computeOrderItemRevenue(), compareMetric()`, `apps/api/src/modules/dashboard/analytics/financial.analytics.ts:129-309 — computeFinancialPeriodSummary()`
- [G] `apps/api/src/modules/dashboard/analytics/financial.analytics.ts:318-403 — buildDailyFinancialSeries()`, `apps/api/src/modules/dashboard/analytics/financial.analytics.ts:407-523 — buildFinanceAnalytics()`, `apps/web/src/features/dashboard/tabs/OverviewTab.tsx:23-124 — OverviewTab()`, `apps/web/src/features/dashboard/tabs/BusinessAnalyticsTab.tsx:71-279 — BusinessAnalyticsTab()`
- [H] `apps/api/src/modules/order/order.repository.ts:313-334 — consumeReservedOrder()`, `apps/api/src/modules/order/order.repository.ts:427-443 — consumeReservedOrder()`, `apps/api/src/common/ingredient-cost.utils.ts:284-334 — calculateOrderItemCostSnapshot()`, `apps/api/src/modules/order/order-operations.ts:28-52 — snapshot()`, `apps/api/src/modules/order/order-operations.ts:115-144 — approveOrderOperation()`
- [I] `apps/api/src/modules/dashboard/analytics/product.analytics.ts:34-155 — buildProductAnalytics()`, `apps/api/src/modules/dashboard/analytics/product.analytics.ts:156-293 — buildProductAnalytics()`
- [J] `apps/api/src/modules/dashboard/analytics/inventory.analytics.ts:27-183 — computeDaysOfCover(), ingredientStockBalance(), buildInventoryAnalytics()`, `apps/api/src/modules/dashboard/analytics/inventory.analytics.ts:220-376 — buildInventoryAnalytics()`, `apps/api/src/modules/dashboard/analytics/inventory.analytics.ts:421-467 — buildInventoryAnalytics()`, `apps/web/src/features/dashboard/tabs/InventoryAnalyticsTab.tsx:75-164 — InventoryAnalyticsTab()`
- [K] `packages/database/src/inventory-alert.ts:7-24 — inventoryExpiryCutoff(), packagedStockBalance()`, `apps/api/src/modules/agent/ingredient-demand-risk.ts:192-222 — assessLotEvidence()`
- [L] `apps/api/src/modules/dashboard/analytics/trend.analytics.ts:29-128 — movingAverage(), computeDailyTrendsWithMovingAverages()`, `apps/api/src/modules/dashboard/analytics/trend.analytics.ts:131-248 — readReadOnlyDemandForecasts()`, `apps/api/src/modules/dashboard/analytics/trend.analytics.ts:251-326 — buildTrendAnalytics()`
- [M] `apps/api/src/modules/dashboard/analytics/business-insight.analytics.ts:14-220 — buildBusinessInsights()`
- [N] `apps/api/src/modules/dashboard/analytics/data-quality.analytics.ts:11-198 — detectDashboardAnomalies()`
- [O] `packages/database/src/demand-forecast.ts:6-10 — FORECAST_WINDOWS`, `packages/database/src/demand-forecast.ts:91-154 — evaluateDemandForecast(), readDemandForecastEvidence()`, `packages/database/src/demand-history.ts:15-24 — demandLedgerWhere()`, `packages/database/src/demand-history.ts:42-83 — readDemandLedger()`
