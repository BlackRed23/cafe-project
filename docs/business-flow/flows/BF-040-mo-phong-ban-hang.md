# BF-040 · Mô phỏng bán hàng

SUPPORTING · IMPORTANT · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên chọn món hoặc để hệ thống chọn ngẫu nhiên, xem số lượng có thể phân bổ từng ngày rồi xác nhận. Xem trước chưa làm giảm kho. Khi áp dụng, hệ thống thực sự trừ hàng đóng gói hoặc nguyên liệu pha chế. [A–G]

## 1. Mục đích, actor và trigger

ADMIN tại W33 /admin/simulate-sale dùng kịch bản bán hàng để tạo biến động kho. IMPORTANT vì thao tác thử ảnh hưởng lượng hàng còn dùng được. Trang tải danh sách bán được và dữ liệu phục hồi, có nút tạo bản xem trước và hộp xác nhận áp dụng. [A,B]

## 2. Điều kiện thực hiện

Sản phẩm đang hoạt động, chưa xóa, không chờ xóa và đã phân loại. Hàng đóng gói cần kho. Món pha chế cần đúng một công thức hoạt động còn hiệu lực, sản lượng và định mức dương, nguyên liệu hoạt động chưa xóa, có thành phần bắt buộc. Tồn dùng cho dự tính lấy số nhỏ hơn giữa tồn tổng và tổng lô đủ điều kiện, trừ phần giữ chỗ, chặn dưới ở 0. Các món dùng chung nguyên liệu cùng tiêu vào một quỹ dự tính. [D–G]

## 3. Các bước xử lý

1. GET /api/simulate-sale/sellable-products lọc món đủ khả năng bán ban đầu. POST /preview đọc lại kho. Chế độ chọn tay phân bổ tổng yêu cầu mỗi món qua các ngày. Chế độ ngẫu nhiên chọn món và giới hạn lượng theo khoảng. Thuật toán giảm phần còn lại trong bộ nhớ, chỉ đưa số lượng dương vào ngày, trả lượng yêu cầu, lượng phân bổ và tổng. Có thể phân bổ thiếu. [B–E]

2. Web cần danh mục sẵn sàng, cấu hình hợp lệ, bản xem trước có dòng, các món còn trong danh mục, ghi chú hợp lệ, không bận hoặc chờ đối soát. Xác nhận gửi days và ghi chú tới POST /api/simulate-sale. Service tạo scenarioId mới, khóa chia sẻ sản phẩm theo ID, đọc lại và xử lý lần lượt ngày, dòng. [A–D]

3. Hàng đóng gói khóa Inventory, kiểm cả tồn tổng và tổng lô sau giữ chỗ, trừ lô còn hàng có hạn từ đầu hôm nay theo hạn tăng dần. Món pha chế tính lượng bắt buộc bằng số ly × định mức / sản lượng, làm tròn ba số lẻ. Khóa từng Ingredient theo thứ tự ID, kiểm tồn khả dụng và lô AVAILABLE còn lượng, không hạn hoặc chưa hết hạn tại thời điểm chạy, ưu tiên hạn rồi ngày nhận. Ngày mô phỏng được ghi trong ghi chú, không thay mốc kiểm hạn thực tế. [D,F,G]

## 4. Quy tắc và phân quyền

UI và ba route đều yêu cầu ADMIN. API xem trước nhận ngày liên tiếp cùng danh sách chọn hoặc số món và khoảng lượng. API ghi nhận đúng một dạng kịch bản hợp lệ theo schema, không yêu cầu mã xem trước. Có thể gửi days, danh sách trong ngày hoặc một sản phẩm. Chế độ lượng mỗi ngày hỗ trợ 1, 7, 30 ngày hoặc khoảng tùy chọn. Ngày mặc định theo giờ Việt Nam. Tối đa 90 ngày, 2.000 dòng, lượng nguyên dương tới 1.000.000, không trùng món trong ngày. Ghi chú tối đa 500 ký tự, cấm dấu đánh dấu nội bộ. isPreview bật ở lệnh ghi bị từ chối. [A–D]

## 5. Dữ liệu và kết quả

Một transaction cho cả kịch bản, timeout 60 giây. Các hàm trừ kho dùng cùng tx. Ghi giảm kho và lô, tăng rowVersion nguyên liệu, tạo InventoryTransaction loại SIMULATE_SALE số âm theo lô kèm người thao tác và nhóm dòng. Nhánh nguyên liệu ghi thêm đơn giá lô và giá trị tiêu hao. HTTP 200 trả scenarioId, dailyResults, affectedProducts và tổng lượng. Các trường đơn ở cấp ngoài lấy dòng đầu. Với đồ uống, trước/sau là sức pha ước tính từ tồn trừ giữ chỗ, không phải số đơn đã bán. Sau commit, service gọi scanCommittedBusinessEvent với SIMULATION_CHANGED, không chờ kết quả và ghi log nếu lỗi. Điểm nối BF-065 đọc phạm vi đã ghi, chuẩn bị cảnh báo cho từng nguyên liệu và sản phẩm. Không có cảnh báo chờ thì trả NO_NEW_SHORTAGE. Nếu ai.enabled là chuỗi false thì trả DISABLED khi có việc chờ. Nếu đi tiếp thì gọi POST /internal/agent/business-event, lỗi gọi có nhánh ghi nhật ký. Không suy ra Agent đã chạy thành công. [H] Hoàn tác thuộc BF-041. [C,D,F,G]

## 6. Ngoại lệ quan trọng

Thiếu sản phẩm trả 404, sản phẩm không khả dụng hoặc tồn thay đổi có nhánh 409, thiếu lô có nhánh 400. Lỗi trong transaction hủy cả kịch bản. Lỗi sau commit không chứng minh kho chưa bị trừ. [C,D,F,G]

**Giới hạn khi mất phản hồi.** Mỗi lần run sinh UUID mới. Nếu lần đầu đã commit mà gửi lại như lệnh mới, có thể trừ hai lần khi còn đủ hàng. Web khóa thao tác, tải lại và yêu cầu người dùng đối soát trước khi mở lại. Đây là biện pháp tại UI, chưa thấy khóa chống trùng theo yêu cầu ở API. Trước mắt dùng lịch sử và mã kịch bản để đối chiếu, chỉ cần xem xét khóa ổn định nếu nghiệp vụ phải cho phép gửi lại an toàn. Chưa có bằng chứng giao dịch trùng thực tế. [A,C,D]

## 7. Bằng chứng mã nguồn

- [A] `apps/web/src/routes/AppRoutes.tsx:162-162 — AppRoutes()`, `apps/web/src/routes/AdminOnlyRoute.tsx:12-31 — AdminOnlyRoute()`, `apps/web/src/pages/admin/AdminSimulateSalePage.tsx:128-238 — AdminSimulateSalePage(), loadData()`, `apps/web/src/pages/admin/AdminSimulateSalePage.tsx:267-334 — generatePreview(), apply()`, `apps/web/src/pages/admin/AdminSimulateSalePage.tsx:572-588 — AdminSimulateSalePage()`, `apps/web/src/pages/admin/AdminSimulateSalePage.tsx:837-848 — AdminSimulateSalePage()`, `apps/web/src/pages/admin/AdminSimulateSalePage.tsx:1314-1321 — apply()`
- [B] `apps/web/src/api/simulateSale.api.ts:116-179 — getSellableProducts(), previewAllocation(), simulateSale()`, `apps/api/src/index.ts:77-77 — app.use()`, `apps/api/src/modules/simulate-sale/simulate-sale.route.ts:9-12 — router.get(), router.post()`, `apps/api/src/modules/simulate-sale/simulate-sale.validator.ts:4-59 — randomPreviewSchema, simulateSaleSchema, isConsecutive()`
- [C] `apps/api/src/modules/simulate-sale/simulate-sale.controller.ts:7-24 — getSellableSimulateSaleProducts(), previewSimulateSale(), runSimulateSale()`, `apps/api/src/modules/simulate-sale/simulate-sale.service.ts:7-63 — dateLabel(), normalizeDays(), sellableProducts(), preview(), run(), scanCommittedBusinessEvent()`
- [D] `apps/api/src/modules/simulate-sale/simulate-sale.repository.ts:307-341 — applyScenario()`, `apps/api/src/modules/simulate-sale/simulate-sale.repository.ts:344-438 — readSaleSnapshot(), findSellableProducts(), previewAllocation()`
- [E] `apps/api/src/modules/simulate-sale/simulation-allocation.ts:20-149 — isInitiallySellable(), allocateSimulation()`
- [F] `apps/api/src/modules/simulate-sale/simulate-sale.repository.ts:507-584 — applySale()`
- [G] `apps/api/src/modules/simulate-sale/simulate-sale.repository.ts:757-923 — applyRecipeSale(), computeDrinkAvailableCups()`

- [H] `apps/api/src/modules/agent/agent.client.ts:850-877 — scanCommittedBusinessEvent(), readCommittedInventoryEventScope(), prepareInventoryAlert()`
