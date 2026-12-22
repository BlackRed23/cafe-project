# BF-029 · Tra cứu tồn và biến động

CORE · IMPORTANT · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Nhân viên và quản trị viên có thể kiểm tra hàng còn trong kho, phần đã giữ, lô sắp hết hạn và các lần tăng giảm. Lượng còn trên sổ có thể cao hơn lượng dùng được. Người xem có thể lần từ một mặt hàng đến lịch sử của nó mà không lập phiếu nhập hay xuất [A–H].

## 1. Mục đích, actor và trigger

Từ danh sách hoặc chi tiết nguyên liệu, trang lô, danh sách hoặc chi tiết kho hàng đóng gói và trang biến động, ADMIN hoặc STAFF mở màn hình, chọn hàng hay lọc lịch sử. Sáu màn hình dùng các đường đọc khác nhau cho cùng mục đích đối chiếu [A–C].

## 2. Điều kiện thực hiện

Các GET yêu cầu đăng nhập và vai trò phù hợp. Danh sách nguyên liệu loại bản ghi đã xóa, mặc định chỉ lấy đang hoạt động, hỗ trợ includeInactive, danh mục, tìm tên hoặc SKU không phân biệt hoa thường. lowStock=true giữ cả sắp hết và hết. Chi tiết theo ID chỉ yêu cầu chưa xóa [B,D]. Kho hàng đóng gói lấy sản phẩm không dùng công thức, đang hoạt động hoặc còn tồn hoặc còn giữ chỗ. Chi tiết dùng phạm vi physical, không giới hạn theo trạng thái hoạt động [C,G].

## 3. Các bước xử lý

1. GET /api/ingredients, /:id và /:id/transactions trả danh sách, chi tiết và giao dịch mới nhất trước. GET /:id/batches đọc nguyên liệu và lô trong giao dịch RepeatableRead, trả lượng thực, dùng được, khả dụng, tình trạng hạn và còn hàng riêng [B,D–E].

2. GET /api/ingredient-batches cho lọc theo nguyên liệu và trạng thái. Các nhánh /expiring, /:id và /:id/transactions lần lượt trả lô còn dương có hạn trong khoảng sau hiện tại đến hết cửa sổ, chi tiết và giao dịch theo lô. Có bằng chứng đăng ký API, chưa gán mọi đường này cho màn hình lô vốn gọi listLots [A,F].

3. GET /api/inventories và /:id đọc tồn hàng đóng gói. GET /api/inventory-transactions lấy giao dịch giảm dần theo thời gian, bổ sung liên hệ món bán khi có dữ liệu. Web nhóm theo lần bán rồi lọc theo loại, tên, SKU, mã lô hoặc ghi chú [A,C,G–H].

## 4. Quy tắc và phân quyền

Nguyên liệu dùng phép tính khả dụng trong [BF-032](BF-032-xuat-dung-noi-bo.md) mục 8. stockValid là cờ riêng. Hàng đóng gói tính từ lô dương chưa hết hạn trừ giữ chỗ, trả khả dụng 0 nếu tổng lô lệch tồn, có lô âm, giữ âm hoặc vượt lượng đủ hạn. Khả dụng ≤ 0 là OUT_OF_STOCK, còn dương không quá ngưỡng là LOW_STOCK, cao hơn là IN_STOCK [D,G].

Với API lô độc lập, derivedStatus ưu tiên hết lượng, hết hạn, sắp hết hạn, còn hạn rồi chưa rõ hạn. expirationEligible chỉ xét còn lượng và chưa hết hạn. Không dùng cờ này để kết luận chất lượng cho phép xuất. Màn hình theo nguyên liệu có đường đọc riêng xét chất lượng [D–F].

## 5. Dữ liệu và kết quả

Đọc Ingredient, IngredientBatch, Inventory, InventoryBatch, Product, InventoryTransaction và liên hệ đơn bán. Danh sách kho còn tra PR mở, đề xuất, cảnh báo và lịch sử bán. Bỏ phần gợi ý ngưỡng khi không đủ điều kiện bổ sung hoặc lịch sử bị cắt hay chưa xác minh. STAFF nhận bản rút gọn của danh sách và chi tiết kho, gồm thông tin hàng, tồn, giữ, khả dụng, ngưỡng, đơn vị và trạng thái [C,G–H].

Các bước đọc không cập nhật lượng, giá vốn hoặc lịch sử kho. Có thể đối chiếu các bút toán từ [BF-030](BF-030-nhap-kho-truc-tiep.md), [BF-033](BF-033-ghi-nhan-hao-hut.md), [BF-039](BF-039-xu-ly-phien-kiem-ke-da-co.md) và [BF-054](BF-054-nhan-hang-mua.md). Chưa có căn cứ coi các GET riêng là một ảnh chụp cùng thời điểm. Không thấy khóa chống trùng hoặc cơ chế thử lại giao dịch ghi trong các lệnh tra cứu [D–H].

## 6. Ngoại lệ quan trọng

Không tìm thấy nguyên liệu, lô hoặc bản ghi kho theo ID trả 404. API lô độc lập từ chối status ngoài tập hỗ trợ hoặc days không nguyên trong khoảng 0–365 bằng 400, mặc định 7 ngày. Danh sách lô theo nguyên liệu dùng inventory.lotNearExpiryDays, cấu hình không hợp lệ trả 409. Chưa xác minh hai cửa sổ cảnh báo thực tế có trùng nhau [D–H].

## 7. Bằng chứng mã nguồn

- [A] `apps/web/src/pages/admin/AdminIngredientsPage.tsx:157-166 — loadData()`, `apps/web/src/pages/admin/AdminIngredientDetailPage.tsx:23-29 — load()`, `apps/web/src/pages/admin/AdminIngredientBatchesPage.tsx:28-43 — loadIngredients(), loadLots()`, `apps/web/src/api/ingredient-batches.api.ts:25-30 — listLots()`, `apps/web/src/pages/admin/AdminInventoryPage.tsx:80-85 — fetchInventories()`, `apps/web/src/pages/admin/AdminInventoryDetailPage.tsx:50-64 — fetchData()`, `apps/web/src/pages/admin/AdminInventoryTransactionsPage.tsx:65-70 — fetchTransactions()`, `apps/web/src/pages/admin/AdminInventoryTransactionsPage.tsx:147-162 — groupTransactionsBySale()`
- [B] `apps/api/src/index.ts:67-69 — app.use()`, `apps/api/src/index.ts:82-82 — app.use()`, `apps/api/src/modules/ingredient/ingredient.route.ts:30-35 — ingredientRoutes.get()`, `apps/api/src/modules/ingredient/ingredient.route.ts:107-123 — roleMiddleware()`, `apps/api/src/modules/ingredient/ingredient.controller.ts:14-22 — list(), getById()`, `apps/api/src/modules/ingredient/ingredient.controller.ts:49-52 — getTransactions()`
- [C] `apps/api/src/modules/inventory/inventory.route.ts:13-26 — inventoryRoutes.get(), inventoryTransactionRoutes.get()`, `apps/api/src/modules/inventory/inventory.controller.ts:7-29 — operationalStock(), listInventories(), findInventory(), listInventoryTransactions()`
- [D] `apps/api/src/modules/ingredient/ingredient.repository.ts:60-103 — findMany(), findById(), findTransactions()`, `apps/api/src/modules/ingredient/ingredient.service.ts:33-104 — getIngredientStatus(), toIngredientDto()`, `apps/api/src/modules/ingredient/ingredient.service.ts:190-210 — list(), getById()`, `apps/api/src/modules/ingredient/ingredient.service.ts:607-614 — getTransactions()`
- [E] `apps/api/src/modules/ingredient/ingredient-lot.service.ts:21-43 — list(), isIngredientBatchUsable()`
- [F] `apps/api/src/modules/ingredient/ingredient-batch.route.ts:11-52 — view(), validDays(), ingredientBatchRoutes.get()`, `apps/api/src/modules/ingredient/ingredient-batch.route.ts:55-82 — ingredientBatchRoutes.get()`
- [G] `apps/api/src/modules/inventory/inventory.repository.ts:92-130 — findMany(), findById(), findTransactions()`, `apps/api/src/modules/inventory/inventory.service.ts:90-123 — getStatus(), toInventoryDto()`, `packages/database/src/inventory-alert.ts:17-24 — packagedStockBalance()`
- [H] `apps/api/src/modules/inventory/inventory.service.ts:272-386 — getInventories()`, `apps/api/src/modules/inventory/inventory.service.ts:389-431 — getInventoryById(), getInventoryTransactions()`
