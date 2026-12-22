# Phase 3 · Bảng truy vết nghiệp vụ

[Danh mục hiện hành](phase2_flow_catalog.md) · [Quyết định trước truy vết](phase3_preflight.md) · [Tiến độ](checkpoint.md)

## Phase 3.1 · Lượt 1

Chọn hai nguồn tạo đơn BF-010 và BF-079 trước BF-012 vì chính đơn, khoản thu và số lượng đã giữ là đầu vào của khâu xử lý. Truy vết cả hai kênh giúp phân biệt lần gửi lại ở quầy với checkout của khách. Hai nhánh BF-080 và BF-083 có dòng riêng do dùng chung tài liệu đã duyệt. Không mở thêm nhóm RECOVERY hay AUTOMATED.

**Cuối lượt 1** 3/27 CORE, 5/83 ID có truy vết, 3/81 tệp nghiệp vụ dự kiến. Trạng thái dưới đây chỉ xác nhận tĩnh phần đã nêu. Runtime NOT_RUN. Các mục bằng chứng trong từng tệp nối mã tham chiếu với dòng nguồn cụ thể.

| Flow ID | Trigger | Call chain | Read models | Write models | Side effects | Evidence | Status |
|---|---|---|---|---|---|---|---|
| [BF-010](../business-flow/flows/BF-010-dat-don-ban.md) | Khách gửi /checkout | handleSubmit → ordersApi.createOrder → POST /api/orders → authenticate → validateBody(createOrderSchema) → storeOrder → createOrder → orderRepository.create → toOrderDto → 201 | User, Product, Recipe, RecipeIngredient, Topping, ToppingIngredient, Ingredient, IngredientBatch, Inventory, InventoryBatch | Order, OrderItem, OrderItemTopping nếu có, Payment, Ingredient hoặc Inventory, InventoryTransaction | Giữ hàng, xóa giỏ sau nhận đơn, điều hướng lịch sử hoặc xin URL VNPay | `apps/web/src/pages/CheckoutPage.tsx:242-278 — handleSubmit()` và `apps/api/src/modules/order/order.repository.ts:596-891 — create()` | VERIFIED_STATIC |
| [BF-079](../business-flow/flows/BF-079-lap-don-tai-quan.md) | Nhân sự gửi biểu mẫu ở /admin/orders | SalesCreateForm.submit → submitSalesOrder → API tạo như BF-010 → submissionOrderId, submissionPaymentId → tìm đơn hoặc ghi mới → 201 → onCreated | Như BF-010, thêm Order và Payment theo mã, sessionStorage | Tạo mới như BF-010 hoặc trả đơn hiện có, lưu và xóa yêu cầu phiên | Mở chi tiết quản trị sau xác nhận | `apps/web/src/features/sales/SalesCreateOrder.tsx:194-247 — submit()`, `apps/api/src/modules/order/order.repository.ts:596-610 — create()` | VERIFIED_STATIC |
| [BF-080](../business-flow/flows/BF-079-lap-don-tai-quan.md#bf-080) | Lần gửi chưa rõ kết quả hoặc mở lại yêu cầu đã lưu | submitSalesOrder → GET /api/orders/by-request/:requestId → authenticate → findOrderByRequest → submissionOrderId → getOrderById → assertCanView → 200. Tra trước trả 404 mới tiếp tục POST | Yêu cầu phiên, Order, OrderItem, Payment, quan hệ trong orderInclude | GET không ghi DB. Nếu POST thì theo BF-079 | Giữ yêu cầu chưa rõ, xóa khi nhận đơn | `apps/web/src/features/sales/salesFeedback.ts:90-118 — submitSalesOrder()`, `apps/api/src/modules/order/order.controller.ts:48-55 — findOrderByRequest()` | VERIFIED_STATIC |
| [BF-012](../business-flow/flows/BF-012-xu-ly-don.md) | Nhân viên mở đơn, đổi trạng thái, sửa món hoặc chuẩn bị món thay | perform hoặc SalesOperations.submit → router đơn → authenticate, requireRole, validateBody → patchOrderStatus → updateOrderStatus → updateStatus hoặc editOrderItems, prepareReplacementItem → 200 với order hoặc operation | User, Order, OrderItem, OrderItemTopping, Product, Recipe và thành phần, Topping và thành phần, Payment, OrderOperation, kho và lô | Order, OrderItem, OrderOperation, Payment, Ingredient, IngredientBatch, Inventory, InventoryBatch, InventoryTransaction tùy nhánh | Cập nhật giá hoặc phần giữ, trừ hàng, gửi sự kiện sau khi bắt đầu chuẩn bị | `apps/api/src/modules/order/order.service.ts:327-370 — updateOrderStatus()`, `apps/api/src/modules/order/order.repository.ts:980-1156 — updateStatus()`, `apps/api/src/modules/order/order-operations.ts:151-178 — editOrderItems(), prepareReplacementItem()` | VERIFIED_STATIC |
| [BF-083](../business-flow/flows/BF-012-xu-ly-don.md#bf-083) | Hủy trước khi pha, lịch hủy, duyệt hủy sau tiêu hao hoặc IPN đến muộn | updateOrderStatus hoặc autoCancelStaleUnpaidOnlineOrders → updateStatus. Đường riêng approveOrderOperation hoặc processVNPayIpn → applySuccessfulWebhookTx | Order, Payment, OrderOperation, PaymentCallback tùy đường | Payment, Order, OrderOperation hoặc PaymentCallback. Nhả giữ theo BF-012 khi đủ điều kiện | Đánh dấu cần hoàn hoặc đóng lần chờ theo từng nhánh. Trả theo lệnh mẹ, kết quả lịch hoặc phản hồi IPN | `apps/api/src/modules/order/order.repository.ts:1100-1128 — updateStatus()`, `apps/api/src/modules/order/order-operations.ts:125-129 — approveOrderOperation()`, `apps/api/src/modules/payment/payment.repository.ts:351-382 — applySuccessfulWebhookTx()` | VERIFIED_STATIC |

## Phase 3.1 · Lượt 2

**Cuối lượt 2, lũy kế 6/27 CORE, 8/83 ID, 6/81 tệp.** Truy vết hai cách nhận tiền trước, sau đó đối chiếu những gì người đặt có thể nhìn thấy. BF-016, BF-017, BF-018 và BF-019 chỉ được viện dẫn ở ranh giới liên quan, không tính hoàn thành. Runtime NOT_RUN.

| Flow ID | Trigger | Call chain | Read models | Write models | Side effects | Evidence | Status |
|---|---|---|---|---|---|---|---|
| [BF-014](../business-flow/flows/BF-014-ghi-nhan-thanh-toan.md) | STAFF hoặc ADMIN xác nhận thu tại chi tiết đơn | perform → confirmPayment → POST /api/orders/:id/confirm-payment → authenticate, requireRole, validateBody → confirmOrderPaymentHandler → confirmOrderPayment → confirmManualPayment → 200 order. PATCH /api/payments/:id/status đi qua patchPaymentStatus → updatePaymentStatus → updateStatus hoặc nhánh hoàn riêng | User, Order, Payment, quan hệ orderInclude | Order.paymentStatus và paidAt, Payment và lịch sử manualUpdates | POST gọi nhật ký agent sau giao dịch, không tự hoàn tất phục vụ | `apps/api/src/modules/order/order.service.ts:293-325 — confirmOrderPayment()`, `apps/api/src/modules/order/order.repository.ts:894-967 — confirmManualPayment()`, `apps/api/src/modules/payment/payment.repository.ts:471-544 — updateStatus()` | VERIFIED_STATIC |
| [BF-015](../business-flow/flows/BF-015-thanh-toan-truc-tuyen.md) | Checkout, thử lại tại kết quả hoặc lịch sử | POST /api/payments/create-url → authenticate, validateBody → createPaymentUrlHandler → createPaymentUrl → createAttemptSupersedingActive → createVNPayUrl → markAttemptPendingWithPayload → 200 URL. Trang quay về gọi GET /api/payments/order/:orderId → findPaymentByOrder → getPaymentByOrderId → findLatestByOrderId → 200 payment | Order, Payment, User | Payment và có thể Order.paymentMethod lúc cấp lần. BF-016 ghi PaymentCallback, Payment và Order tùy kết quả | Chuyển tới VNPay, thăm dò độc lập với IPN, không tạo lại đơn | `apps/api/src/modules/payment/payment.service.ts:208-282 — createPaymentUrl()`, `apps/api/src/modules/payment/payment.repository.ts:95-207 — createAttemptSupersedingActive(), markAttemptPendingWithPayload(), markAttemptGatewayError()`, `apps/web/src/pages/PaymentResultPage.tsx:42-100 — poll()` | VERIFIED_STATIC |
| [BF-011](../business-flow/flows/BF-011-theo-doi-don.md) | Người đã đăng nhập mở /my-orders | ProtectedRoute → fetchOrders → ordersApi.getMyOrders → GET /api/orders/me → authenticate → listMyOrders → getMyOrders → findByUser → toOrderDto → 200 orders → normalizeOrder | User, Order, OrderItem, Product, Recipe, OrderItemTopping, Topping, OrderOperation, Payment | Không ghi DB trong GET | Sắp xếp, mở chi tiết tại chỗ, chuyển BF-015 theo lựa chọn | `apps/api/src/modules/order/order.controller.ts:36-40 — listMyOrders()`, `apps/api/src/modules/order/order.repository.ts:564-566 — findByUser()`, `apps/web/src/pages/MyOrdersPage.tsx:43-90 — fetchOrders(), handleRetryOnlinePayment()` | VERIFIED_STATIC |

### Ba trạng thái trên cùng một đơn

| Trường | Câu hỏi cần trả lời | Ví dụ có căn cứ |
|---|---|---|
| Order.status | Quán đã xử lý đơn đến đâu? | Nhận tiền mặt không tự chuyển sang COMPLETED. VNPay thành công theo nhánh thường chuyển đơn PENDING sang PROCESSING. `apps/api/src/modules/order/order.repository.ts:901-915 — confirmManualPayment()`, `apps/api/src/modules/payment/payment.repository.ts:407-416 — applySuccessfulWebhookTx()`. |
| Order.paymentStatus | Đơn được ghi nhận thu ra sao? | Lịch sử ưu tiên trường này. Một lần thu qua cổng thất bại không tự cập nhật trường này trong applyFailedWebhookTx(). `apps/web/src/api/orders.api.ts:72-82 — normalizeOrder()`, `apps/api/src/modules/payment/payment.repository.ts:432-469 — applyFailedWebhookTx()`. |
| Payment.status | Lần thanh toán cụ thể có kết quả gì? | Trang kết quả lấy lần mới nhất theo số lần, rồi thời gian tạo. URL trỏ về từ một lần cũ không ép API đọc đúng lần đó. `apps/api/src/modules/payment/payment.service.ts:143-148 — getPaymentByOrderId()`, `apps/api/src/modules/payment/payment.repository.ts:64-70 — findLatestByOrderId()`. |

## Phase 3.1 · Lượt 3

**Lũy kế 8/27 CORE, 10/83 ID, 8/81 tệp.** BF-008 đọc khả năng bán lúc tải, BF-009 lưu lựa chọn trên trình duyệt. BF-010 mới ghi giữ hàng trong chuỗi này. Runtime NOT_RUN.

| Flow ID | Trigger | Call chain | Read models | Write models | Side effects | Evidence | Status |
|---|---|---|---|---|---|---|---|
| [BF-008](../business-flow/flows/BF-008-duyet-thuc-don.md) | Khách mở trang chủ, danh sách hoặc chi tiết | fetchProducts, fetchData hoặc fetchProduct → GET /api/products hoặc /api/products/:id → authenticateReader → listProducts hoặc findProduct → getProducts hoặc getProductForReader → findMany hoặc findById → toProductDto, forReader → 200. GET /api/categories/storefront → listStorefrontCategories → getStorefrontCategories → findManyStorefront → 200 | Product, Category, Inventory, InventoryBatch, Recipe, RecipeIngredient, Ingredient, IngredientBatch. API topping riêng đọc Topping | Không ghi DB | Lọc, sắp xếp trên web. Món có thể xem nhưng bị khóa chọn | `apps/api/src/modules/product/product.service.ts:67-146 — toProductDto()`, `apps/api/src/modules/product/product.service.ts:276-305 — visibleToReader(), getProducts(), getProductForReader()`, `apps/web/src/pages/ProductListPage.tsx:84-133 — getFilteredAndSortedProducts()` | VERIFIED_STATIC |
| [BF-009](../business-flow/flows/BF-009-chuan-bi-gio-hang.md) | Thêm từ chi tiết, chỉnh hoặc xóa ở /cart | ProductDetailPage → kiểm tra đăng nhập và số lượng → addToCart → CartProvider → useEffect lưu giỏ. CartPage → updateQuantity hoặc removeFromCart → tính lại tổng. Checkout → BF-010 → clearCart khi nhận đơn | Người dùng, sản phẩm đã tải, số lượng khả dụng đã lưu, localStorage | State React và localStorage theo ID tài khoản, không ghi DB | Giữ bản sản phẩm cũ khi cộng cùng mã. BF-010 tính lại giá và kiểm tra tồn | `apps/web/src/pages/ProductDetailPage.tsx:258-274 — ProductDetailPage()`, `apps/web/src/contexts/CartProvider.tsx:14-100 — CartProvider(), addToCart(), updateQuantity(), removeFromCart()`, `apps/web/src/pages/CheckoutPage.tsx:229-256 — handleSubmit()` | VERIFIED_STATIC |

<a id="kho4"></a>

## Phase 3.1 · Lượt 4

**Lũy kế 11/27 CORE, 13/83 ID, 11/81 tệp.** Chọn theo vòng đời lô từ nhập đến hai cách giảm tồn có mục đích khác nhau. Runtime NOT_RUN.

| Flow ID | Trigger | Call chain | Read models | Write models | Side effects | Evidence | Status |
|---|---|---|---|---|---|---|---|
| [BF-030](../business-flow/flows/BF-030-nhap-kho-truc-tiep.md) | Nhận trực tiếp | handleImportSubmit → importStock hoặc handleModalSubmit → importInventory → importStock | Ingredient, Inventory, Product, SupplierProduct, Recipe, InventoryTransaction | Tồn, lô, InventoryTransaction, Product | Tính giá vốn, quét lần mới | `apps/api/src/modules/ingredient/ingredient.service.ts:351-524 — importStock()`, `apps/api/src/modules/inventory/inventory.repository.ts:143-232 — importStock()` | VERIFIED_STATIC |
| [BF-032](../business-flow/flows/BF-032-xuat-dung-noi-bo.md) | Xác nhận dùng nội bộ | submit → internalUse → confirm → allocateFifoBatches | Ingredient, IngredientBatch, InventoryTransaction | Cả ba | Phản hồi chi phí, tải lại | `apps/api/src/modules/ingredient/ingredient-internal-use.service.ts:9-55 — confirm()` | VERIFIED_STATIC |
| [BF-033](../business-flow/flows/BF-033-ghi-nhan-hao-hut.md) | Báo lượng bỏ | handleWasteSubmit → recordWaste → allocateFifoBatches | Ingredient, IngredientBatch | Ingredient, IngredientBatch, InventoryTransaction | Quét sau commit | `apps/api/src/modules/ingredient/ingredient.service.ts:526-605 — recordWaste()` | VERIFIED_STATIC |

### Đối chiếu kho

Chữ trong ngoặc dẫn đến mục 15 của tài liệu cùng cột. Q là tồn sổ, q là lượng giao dịch sau quy đổi, R là phần giữ.

| Tiêu chí | BF-030 | BF-032 | BF-033 |
|---|---|---|---|
| Nguồn tồn | Ingredient hoặc Inventory (E–H) | Tối đa bằng phần chưa giữ của số nhỏ hơn giữa Q và tổng lô dùng được (D,G) | Web xét khả dụng, API xét Q − R và lượng lô (B,G) |
| Đơn vị | Gốc nguyên liệu hoặc số nguyên đơn vị kho đóng gói (D–H) | Đơn vị gốc, 3 số lẻ (E,G) | Cùng quy đổi, có thể về 0 (E,G) |
| Lô | Tạo mới, hạn tùy loại (E–H) | Ưu tiên hạn gần trong lô dùng được (D–H) | Lô chỉ định hoặc ưu tiên hạn gần trên mọi lô còn dương (D–G) |
| Trước → sau | Q → Q + q (F–G) | Q → Q − q (H) | Q → Q − q (H) |
| Lịch sử | IMPORT dương theo lần nhập (F–G) | CONSUME âm theo lô và mã yêu cầu (H) | WASTE âm theo lô và mã sự kiện (H) |
| Giá vốn | Bình quân, tính lại sản phẩm liên quan (F–J) | Cộng tiền từng lô, giữ bình quân (E,H) | Cộng giá trị bỏ theo lô, giữ bình quân (E,H) |
| Toàn vẹn | Khóa dòng, ghi cùng giao dịch, nguyên liệu có thử lại khi xung đột (E–G,N) | Khóa nguyên liệu, ghi đồng thời lô, tổng và sổ (G–H) | Cùng phạm vi khóa và ghi, bù theo dòng riêng (F–H) |
| Gửi trùng | Khóa duy nhất theo loại và UUID (F–G,N) | Tra mã theo nguyên liệu và InternalUsage (G) | Khóa nút, UUID mới mỗi lần gọi (B,G) |
| Sau ghi | INGREDIENT_IMPORTED hoặc INVENTORY_IMPORTED, kho đóng gói có log (F,I,K) | Tải lại UI, chưa thấy quét trong confirm (B,H) | INGREDIENT_WASTE (H–I) |

## Phase 3.1 · Lượt 5

**Lũy kế 14/27 CORE, 16/83 ID, 14/81 tệp.** Runtime NOT_RUN. BF-039 và BF-045 giữ quyết định preflight đã áp dụng. BF-046 theo catalog CORE / IMPORTANT, không có dòng quyết định riêng trong preflight.

| Flow ID | Trigger | Call chain | Read models | Write models | Side effects | Evidence | Status |
|---|---|---|---|---|---|---|---|
| [BF-039](../business-flow/flows/BF-039-xu-ly-phien-kiem-ke-da-co.md) | Lịch sử kho, ghi đếm và quyết định | perform → save / submit / approve / reject / reopen, examine khi nộp và duyệt | StockCount, dòng đếm, nguyên liệu, lô, biến động | Phiên, dòng, lịch sử, StocktakeRequest, tồn và ADJUSTMENT khi có chênh được duyệt | STOCKTAKE_APPROVED sau duyệt mới thành công | `apps/api/src/modules/inventory/stocktake.service.ts:193-265 — save(), submit()`, `apps/api/src/modules/inventory/stocktake.service.ts:267-390 — approve(), reject(), reopen()` | VERIFIED_STATIC |
| [BF-045](../business-flow/flows/BF-045-lap-va-quan-ly-yeu-cau-mua.md) | Danh sách, chi tiết, biểu mẫu kho, API xóa | storePurchaseRequest → create → persistPendingPurchaseRequest, list / get / delete | Nhà cung cấp, hàng, tồn, phiếu và đơn mua | PurchaseRequest, PurchaseRequestItem, AgentLog theo nhánh | Trả phiếu PENDING khi tạo mới, chưa cộng kho | `apps/api/src/modules/purchase/purchase.service.ts:334-398 — list(), get(), create()`, `apps/api/src/modules/purchase/purchase.service.ts:836-841 — delete()` | VERIFIED_STATIC |
| [BF-046](../business-flow/flows/BF-046-tim-nguon-cho-nhu-cau-mua.md) | Thiếu nguồn, gán hoặc đổi đối tác | createSourcingHold / assignSupplier / selectSupplier | Nguyên liệu, kho, quy cách, đối tác, phiếu và đơn gần nhất | Phiếu, dòng, PurchaseOrderEvent khi đổi | Tính lại tiền khi gán, giữ giá đã duyệt khi đổi | `apps/api/src/modules/purchase/purchase-order.service.ts:396-517 — createSourcingHold(), assignSupplier()`, `apps/api/src/modules/purchase/purchase-order.service.ts:1042-1075 — selectSupplier()` | VERIFIED_STATIC |

Kiểm kê chưa chốt có dòng của nguyên liệu sẽ chặn nhánh xác minh nhu cầu tự động. Duyệt kiểm kê chỉ xác nhận có gọi quét, chưa chứng minh luôn phát sinh phiếu mua. Khi chưa có nguồn đủ điều kiện, BF-046 lưu phiếu chờ thay cho bước tạo có nhà cung cấp của BF-045. Xem `apps/api/src/modules/purchase/purchase-need.guard.ts:95-137 — verifyAndLockAutomaticNeed()`, `apps/api/src/modules/inventory/stocktake.service.ts:341-345 — approve()` và BF-046 [A,C,E].

## Phase 3.1 · Lượt 6

**Lũy kế 17/27 CORE, 19/83 ID, 17/81 tệp.** Runtime NOT_RUN. Từ phiếu BF-045 đã có nhà cung cấp, có thể gộp trước khi xét duyệt hoặc dùng từng phiếu đã duyệt để lập đơn mua. BF-046 liên quan chọn đối tác. Điều kiện kiểm kê BF-039 đã ghi ở lượt 5 thuộc bước kiểm tra nhu cầu tự động, chưa xác định là điều kiện trực tiếp của ba lệnh lượt này.

| Flow ID | Trigger | Call chain | Read models | Write models | Side effects | Evidence | Status |
|---|---|---|---|---|---|---|---|
| [BF-047](../business-flow/flows/BF-047-gop-nhu-cau-mua.md) | ADMIN chọn nhiều phiếu chờ | submitMerge → aggregate → aggregateIndependentDemand → prepareOrder | Phiếu, dòng, nhóm, nhà cung cấp, đề xuất Agent | PurchaseRequest, dòng, nhóm và thành viên | Nguồn MERGED, mở phiếu mới PENDING | `apps/api/src/modules/purchase/purchase-order.service.ts:1218-1323 — aggregateIndependentDemand()` | VERIFIED_STATIC |
| [BF-048](../business-flow/flows/BF-048-xet-duyet-yeu-cau-mua.md) | Xác nhận duyệt hoặc từ chối | handleApprove → approve → currentSupplyEvidence hoặc handleReject → reject | Phiếu, nhóm, liên kết nhà cung cấp, bằng chứng, PO, đề xuất | PurchaseRequest, SystemSetting, AgentLog tùy nhánh | APPROVED hoặc REJECTED, xóa đề xuất khi từ chối | `apps/api/src/modules/purchase/purchase.service.ts:401-523 — approve()`, `apps/api/src/modules/purchase/purchase.service.ts:526-700 — reject()` | VERIFIED_STATIC |
| [BF-049](../business-flow/flows/BF-049-lap-don-mua-cho-nha-cung-cap.md) | Chi tiết phiếu, API gom, tra cứu PO | checkCreate → prepareOrder, create hoặc consolidateApprovedRequestsToOrder, list và get | Phiếu duyệt, quy cách, hàng, PO và sự kiện | PurchaseOrder, dòng, PurchaseOrderEvent | Tạo đơn CREATED, chưa gửi hoặc nhận hàng | `apps/api/src/modules/purchase/purchase-order.service.ts:690-733 — checkCreate(), create()`, `apps/api/src/modules/purchase/purchase-order.service.ts:736-936 — consolidateApprovedRequestsToOrder()` | VERIFIED_STATIC |

## Phase 3.1 · Lượt 7

**Tài liệu hoàn thành cho 19/27 CORE, 21/83 ID, 19/81 tệp.** Trong 21 ID đã có tài liệu, 20 VERIFIED_STATIC và 1 PARTIAL. Cột Status ghi mức xác minh nghiệp vụ. Cả hai tài liệu lượt 7 đã đủ mục CRITICAL. Runtime NOT_RUN.

| Flow ID | Trigger | Call chain | Read models | Write models | Side effects | Evidence | Status |
|---|---|---|---|---|---|---|---|
| [BF-050](../business-flow/flows/BF-050-soan-va-gui-don-mua.md) | ADMIN xem, sửa, xác nhận gửi từ PO | emailPreview → orderEmailPreview, updateEmailRecipient nếu sửa, sendEmail → sendMail | PO, dòng, PR trực tiếp, đối tác, tài khoản, lịch sử gửi | PO, Supplier khi đồng bộ, PurchaseDispatchAttempt, PurchaseOrderEvent | Gọi SMTP sau commit nếu đủ điều kiện, chưa xác minh chuyển phát | `apps/api/src/modules/purchase/purchase-order.service.ts:545-601 — emailPreview(), updateEmailRecipient()`, `apps/api/src/modules/purchase/purchase-order.service.ts:607-687 — sendEmail()` | PARTIAL |
| [BF-052](../business-flow/flows/BF-052-ghi-nhan-phan-hoi-don-mua.md) | ADMIN ghi phản hồi tại quản lý mua hàng hoặc xác nhận từ chi tiết PR | decision → confirm / reject → captureSupplierEvidence → event | PO, dòng, lần gửi, sự kiện | PurchaseSupplierEvidence, PurchaseOrderEvent, PO và PR trực tiếp | Xác nhận hoặc từ chối, chưa nhập kho | `apps/api/src/modules/purchase/purchase-order.service.ts:986-1039 — confirm(), reject()` | VERIFIED_STATIC |

**Giới hạn BF-050.** [Danh mục Phase 2](phase2_flow_catalog.md) U02 và [preflight mục C](phase3_preflight.md) U02, U08 giữ mở. Đã truy vết kiểm tra quyền, điều kiện cấu hình, ghi lần gửi và xử lý phản hồi SMTP. Còn thiếu bằng chứng cờ bật và tài khoản thực tế, kết quả chuyển phát, điểm gọi khác của router email riêng và xác minh môi trường chạy. Chi tiết ở BF-050 mục 13–15.

**Điều kiện BF-052.** Quan hệ BF-052 với BF-050 ở bảng A Phase 2 cần đọc theo từng quyết định. Kết quả chưa rõ không đủ để ghi đồng ý. Khi DISPATCH_UNKNOWN, chỉ có thể ghi từ chối nếu không còn lần SMTP đang SUBMISSION_RESERVED và chưa nhận hàng. Xem `apps/api/src/modules/purchase/purchase-order.service.ts:997-1002 — confirm()` và `apps/api/src/modules/purchase/purchase-order.service.ts:1026-1030 — reject()`.

## Phase 3.1 · Lượt 8

**Đã tài liệu hóa 24/83 Flow ID, gồm 22/27 CORE, trong 22/81 tệp nghiệp vụ.** Trong 24 ID có 23 VERIFIED_STATIC và 1 PARTIAL (BF-050, U02 và U08). Cả ba tài liệu mới thuộc CORE / CRITICAL. Runtime NOT_RUN.

| Flow ID | Trigger | Call chain | Read models | Write models | Side effects | Evidence | Status |
|---|---|---|---|---|---|---|---|
| [BF-054](../business-flow/flows/BF-054-nhan-hang-mua.md) | ADMIN hoặc STAFF ghi nhận thực nhận | PO receive hoặc PR receive → purchaseService.receive → purchaseRepository.receive | PO, PR, dòng, quy cách, ngưỡng hạn, lô và tồn | GoodsReceipt, dòng, PO, PR, lô, tồn, giá vốn, InventoryTransaction | Ghi log, gọi PURCHASE_RECEIVED khi có ID phiếu nhận | `apps/api/src/modules/purchase/purchase-order.service.ts:1326-1378 — receive()`, `apps/api/src/modules/purchase/purchase.repository.ts:286-702 — receive()`, `apps/api/src/modules/purchase/purchase.service.ts:759-813 — receive()` | VERIFIED_STATIC |
| [BF-057](../business-flow/flows/BF-057-doi-chieu-hoa-don-mua.md) | ADMIN nhập hóa đơn | submitInvoice → invoice → reconcileInvoice | PO, dòng, lần đối chiếu cũ | PurchaseInvoiceReconciliation | MATCHED hoặc DISPUTED, financialApproval = NOT_GRANTED | `apps/api/src/modules/purchase/purchase-order.service.ts:1492-1536 — reconcileInvoice()` | VERIFIED_STATIC |
| [BF-058](../business-flow/flows/BF-058-ghi-thanh-toan-va-dong-yeu-cau-mua.md) | ADMIN ghi đã trả trên web hoặc gọi API đóng | handleMarkPaid → markPaid hoặc complete → updateStatus | PR, trạng thái nhận và receivedAmount | PurchaseRequest | Ghi PAID hoặc đặt COMPLETED riêng | `apps/api/src/modules/purchase/purchase.service.ts:816-834 — markPaid(), complete()`, `apps/api/src/modules/purchase/purchase.repository.ts:282-284 — updateStatus()` | VERIFIED_STATIC |

BF-054 cộng tiền nhận trên PR theo đợt. BF-057 so lượng trên hóa đơn với lượng đã nhận trên dòng PO, tính thành tiền đối chiếu từ lượng hóa đơn và giá PO. BF-058 lấy số đã nhận trên PR để ghi đã trả. Không thấy điều kiện bắt buộc thực hiện tuần tự cả ba bước trong các hàm trên.

## Phase 3.1 · Lượt 9

**Đã tài liệu hóa 27/83 ID, gồm 25/27 CORE, trong 25/81 tệp nghiệp vụ.** Trong 27 ID đã có tài liệu, 26 VERIFIED_STATIC và 1 PARTIAL (BF-050, U02 và U08). Runtime NOT_RUN. Các trạng thái phiên xử lý của BF-071 không thay đổi mức xác minh nghiệp vụ.

| Flow ID | Trigger | Call chain | Read models | Write models | Side effects | Evidence | Status |
|---|---|---|---|---|---|---|---|
| [BF-029](../business-flow/flows/BF-029-tra-cuu-ton-va-bien-dong.md) | ADMIN hoặc STAFF mở kho, lô và lịch sử | list / getById / getTransactions, getInventories / getInventoryById / getInventoryTransactions | Nguyên liệu, kho, lô, giao dịch, liên kết đơn và PR | Không thấy ghi biến động kho | Hiển thị tồn, khả dụng, hạn và lịch sử theo phạm vi | `apps/api/src/modules/ingredient/ingredient.service.ts:190-210 — list(), getById()`, `apps/api/src/modules/inventory/inventory.service.ts:389-431 — getInventoryById(), getInventoryTransactions()` | VERIFIED_STATIC |
| [BF-070](../business-flow/flows/BF-070-chuyen-khuyen-nghi-thanh-yeu-cau-mua.md) | ADMIN gọi API theo ID nhật ký | createPurchaseRequestFromRecommendation → proposeFromRecommendation → submitPurchaseProposal → create | AgentLog, hàng, đối tác, quy cách, phiên bản | AgentPurchaseProposal, AgentPurchaseProposalVersion | HTTP 202 trả đề xuất phiên bản 1, chưa tạo PR trực tiếp | `apps/agent/src/repositories/agent.repository.ts:260-285 — proposeFromRecommendation()`, `apps/api/src/modules/agent/purchase-proposal.service.ts:161-174 — create()` | VERIFIED_STATIC |
| [BF-071](../business-flow/flows/BF-071-lap-phuong-an-mua-bang-agent.md) | ADMIN yêu cầu lập phương án, worker xử lý | proposePurchases → enqueuePurchaseScan → scanInventory → runPendingPurchaseBatch → Backend | Tồn, lô, tiêu thụ, PR mở, điều kiện cung ứng, bằng chứng | SystemSetting, AgentLog, dữ liệu đồ thị, PR và dòng nếu đủ điều kiện | Phiên có thể hoàn thành mà không tạo PR, có đường đối chiếu gián đoạn | `apps/agent/src/services/agent.service.ts:855-899 — scanInventory()`, `apps/api/src/modules/purchase/purchase-intelligence.service.ts:965-1149 — createUnifiedPurchaseRequests()` | VERIFIED_STATIC |

BF-029 là đường đọc dành cho người dùng. BF-071 chọn mục tiêu bằng truy vấn riêng, không yêu cầu mở màn hình kho trước. BF-070 nhận một nhật ký qua API và trả bản đề xuất chờ xem xét. Chưa xác định quan hệ tự kích hoạt giữa ba nghiệp vụ. Xem BF-029 [A–H], BF-070 [A–H] và BF-071 [A–F].

## Phase 3.1 · Lượt 10

| Flow ID | Trigger | Call chain | Read models | Write models | Side effects | Evidence | Status |
|---|---|---|---|---|---|---|---|
| [BF-074](../business-flow/flows/BF-074-kiem-soat-phien-ban-de-xuat-mua.md) | API dịch vụ hoặc ADMIN | create/revise → approve hoặc reject → execute riêng | User, phiên bản, điều khoản, kho, nhu cầu, PR | Đề xuất, quyết định, PR, dòng, biên nhận, AgentLog | Có thể tạo PR APPROVED hoặc trả lại PR | §15 A–J, U05/U07/U08 | PARTIAL |
| [BF-075](../business-flow/flows/BF-075-xem-xet-phuong-an-mua-theo-tung-buoc.md) | ADMIN chọn phiên W37 | decide → enqueue → tick → resumeGraphPurchasing → quan sát và thực thi có điều kiện | AgentLog, phiên bản, nhu cầu, SystemSetting | Quyết định, việc chờ, checkpoint Agent | Đọc lại PR qua BF-074 nếu đủ điều kiện | §15 A–I, U05/U08 | PARTIAL |

Hoàn thành tài liệu Phase 3.1. CORE 27/27 (24 VERIFIED_STATIC, 3 PARTIAL). Tổng 29/83 Flow ID (26 VERIFIED_STATIC, 3 PARTIAL gồm BF-050, BF-074, BF-075), 27/81 tệp nghiệp vụ. BF-080 nằm trong BF-079, BF-083 trong BF-012. Runtime NOT_RUN.

## Phase 3.2 · Lượt 1

| Flow ID | Trigger | Call chain | Read models | Write models | Side effects | Evidence | Status |
|---|---|---|---|---|---|---|---|
| [BF-001](../business-flow/flows/BF-001-dang-ky-tai-khoan.md) | W04 | handleSubmit → register → registerUser | User theo email | User local CUSTOMER | 201, tới đăng nhập | §15 A–G | VERIFIED_STATIC |
| [BF-002](../business-flow/flows/BF-002-dang-nhap-va-nhan-dien-phien.md) | W03, W04 và mở lại trang | loginUser hoặc loginWithGoogle → signAccessToken → authMiddleware → me | User, danh tính Google, JWT | User Google nếu mới, lastLoginAt, localStorage | Nhận diện và kiểm quyền hiện tại | §15 A–I | VERIFIED_STATIC |
| [BF-003](../business-flow/flows/BF-003-dang-xuat.md) | Menu, màn hình không xác minh được phiên hoặc sau đổi mật khẩu | logout → finish → leaveSession | Token và thế hệ phiên | Bộ nhớ web, localStorage, sessionStorage | Dọn phiên và về đăng nhập | §15 A–F | VERIFIED_STATIC |

CORE 27/27 (24 VERIFIED_STATIC, 3 PARTIAL). SUPPORTING 3/14 (3 VERIFIED_STATIC, 0 PARTIAL). Tổng 32/83 Flow ID (29 VERIFIED_STATIC, 3 PARTIAL gồm BF-050, BF-074, BF-075), 30/81 tệp nghiệp vụ. Runtime NOT_RUN.

## Phase 3.2 · Lượt 2

| Flow ID | Trigger | Call chain | Read models | Write models | Side effects | Evidence | Status |
|---|---|---|---|---|---|---|---|
| [BF-005](../business-flow/flows/BF-005-sua-ho-so.md) | W14 /profile | handleSubmit → usersApi.updateProfile → PATCH /api/auth/profile → authMiddleware → updateProfile → updateUserProfile → repository.updateProfile → loadMe | User của phiên | User.name, phone | Đọc lại /me và đồng bộ hồ sơ nếu thành công | BF-005 [A–F] | VERIFIED_STATIC |
| [BF-006](../business-flow/flows/BF-006-doi-mat-khau.md) | W13, W41 | handleSubmit → authApi.changePassword → PATCH /api/auth/change-password → authMiddleware → changePassword → changeUserPassword → updatePassword | User theo req.user.id | password, resetToken, resetTokenExpiresAt | Web hẹn logout sau 3 giây | BF-006 §15 [A–H] | VERIFIED_STATIC |

CORE 27/27 (24 VERIFIED_STATIC, 3 PARTIAL). SUPPORTING 5/14 (5 VERIFIED_STATIC, 0 PARTIAL). Tổng 34/83 Flow ID (31 VERIFIED_STATIC, 3 PARTIAL gồm BF-050, BF-074, BF-075), 32/81 tệp nghiệp vụ. Runtime NOT_RUN.

## Phase 3.2 · Lượt 3

Phase 3.0 xác định thứ tự nhóm, chưa thấy xếp hạng riêng trong SUPPORTING. Chọn hai ID chưa hoàn thành đầu tiên theo danh mục để đối chiếu tác động của thao tác thử lên dữ liệu vận hành. BF-040 có hai nhánh trừ kho, BF-051 có ghi trạng thái PO.

| Flow ID | Trigger | Call chain | Read models | Write models | Side effects | Evidence | Status |
|---|---|---|---|---|---|---|---|
| [BF-040](../business-flow/flows/BF-040-mo-phong-ban-hang.md) | W33, E169/E171/E172 | generatePreview → previewAllocation → allocateSimulation, xác nhận → run → applyScenario → applySale hoặc applyRecipeSale | Sản phẩm, công thức, tồn, lô | Kho, lô, InventoryTransaction | Sau commit gọi đánh giá BF-065, hoàn tác riêng BF-041 | §7 A–H | VERIFIED_STATIC |
| [BF-051](../business-flow/flows/BF-051-ghi-nhan-dieu-phoi-thu.md) | E142, ADMIN | poDispatchSchema → dispatch → orderTransaction → event | PR, PO, dòng hàng, lịch sử, bản xem trước nếu có | PurchaseDispatchAttempt, PurchaseOrderEvent, PurchaseOrder | Thay trạng thái PO, không gửi SMTP | §7 A–F | VERIFIED_STATIC |

CORE 27/27 (24 VERIFIED_STATIC, 3 PARTIAL). SUPPORTING 7/14 (7 VERIFIED_STATIC, 0 PARTIAL). Tổng 36/83 Flow ID (33 VERIFIED_STATIC, 3 PARTIAL gồm BF-050, BF-074, BF-075), 34/81 tệp nghiệp vụ. Runtime NOT_RUN.

## Phase 3.2 · Lượt 4

| Flow ID | Trigger | Call chain | Read models | Write models | Side effects | Evidence | Status |
|---|---|---|---|---|---|---|---|
| [BF-061](../business-flow/flows/BF-061-xem-tinh-hinh-kinh-doanh.md) | W17, STAFF hoặc ADMIN | useStaffDashboard hoặc useDashboardAnalytics → dashboardApi → controller → dashboardService → repository → analytics | Order, Payment, dòng bán, topping, danh mục, kho, lô, giao dịch, PO | Không ghi nghiệp vụ | Bộ nhớ đệm theo phần, dự báo đọc lịch sử đã đóng | §7 A–O | VERIFIED_STATIC |
| [BF-062](../business-flow/flows/BF-062-theo-doi-thong-bao.md) | W43 và chuông quản trị | fetchAll hoặc fetchNotifications → API kho, đơn, PR và log theo quyền → dựng danh sách | Inventory, Order, thao tác, PR, AgentLog | Dấu đọc localStorage, toast sessionStorage | Làm mới, điều hướng, nhánh dự phòng khi Agent lỗi | BF-062 A–K | VERIFIED_STATIC |

CORE 27/27 (24 VERIFIED_STATIC, 3 PARTIAL). SUPPORTING 9/14 (9 VERIFIED_STATIC, 0 PARTIAL). Tổng 38/83 Flow ID (35 VERIFIED_STATIC, 3 PARTIAL gồm BF-050, BF-074, BF-075), 36/81 tệp nghiệp vụ. Runtime NOT_RUN.

## Phase 3.2 · Lượt 5

| Flow ID | Trigger | Call chain | Read models | Write models | Side effects | Evidence | Status |
|---|---|---|---|---|---|---|---|
| [BF-063](../business-flow/flows/BF-063-quet-kho-theo-yeu-cau.md) | ADMIN W22, E027 | handleScanIngredients → scanInventoryViaAgentService → G12 → scanInventory → nhánh quan sát, graph hoặc tính trực tiếp | Kho, lô, sổ tiêu hao, nguồn cung, PR và PO | Log, khóa, checkpoint tùy nhánh, có thể lưu đề xuất | Làm mới thông báo. Quyết định mua theo BF-074/075 nếu vào graph mua | §7 A–J | VERIFIED_STATIC |
| [BF-067](../business-flow/flows/BF-067-phan-tich-nguy-co-thieu-hang.md) | ADMIN W27, E018–020 | G09/G10 → enqueue → worker → snapshot E016/017 → graph → verifier → trạng thái | Kho, lô, công thức, lịch sử, dự báo | AgentLog, SystemSetting, checkpoint, cache | Kết quả phân tích, chưa thấy ghi kho hay lệnh mua. E013–015 và E031–033 là các đường đọc riêng | §7 A–J | VERIFIED_STATIC |

CORE 27/27 (24 VERIFIED_STATIC, 3 PARTIAL). SUPPORTING 11/14 (11 VERIFIED_STATIC, 0 PARTIAL). Tổng 40/83 Flow ID (37 VERIFIED_STATIC, 3 PARTIAL gồm BF-050, BF-074, BF-075), 38/81 tệp nghiệp vụ. Runtime NOT_RUN.

## Điểm chuyển Phase 4

Ghi nhận hành vi hiện tại để đối chiếu quy tắc mong đợi. Chưa kết luận lỗi.

1. **BR-Q01 · Phí giao đơn tại quán.** Biểu mẫu cho phép khởi tạo địa chỉ rỗng. Với chuỗi rỗng, hàm tính phí dùng vùng tỉnh, dưới 500.000 đồng tính 50.000 đồng. Chưa có bằng chứng về chính sách miễn phí riêng tại quầy. `apps/web/src/features/sales/SalesCreateOrder.tsx:194-215 — submit()`, `apps/api/src/modules/order/order.repository.ts:697-700 — create()`, `apps/api/src/modules/order/shipping.service.ts:3-43 — detectShippingZone(), calculateShippingFee()`.
2. **BR-Q02 · Mất phản hồi khi checkout.** Dữ liệu trang khách không có requestId. Cơ chế tìm lại theo mã chỉ áp dụng cho yêu cầu có mã. Chưa có bằng chứng xảy ra trùng đơn thực tế. `apps/web/src/pages/CheckoutPage.tsx:242-255 — handleSubmit()`, `apps/api/src/modules/order/order.repository.ts:597-610 — create()`.
3. **BR-Q03 · Hoàn tất và ghi nhận sự kiện.** Lệnh chuyển bước kiểm tra món chưa chuẩn bị, không thấy buộc mọi lần hoàn tất phải PAID tại đây. Bước chuẩn bị đặt stockDeductedAt, trong khi gửi ORDER_COMPLETED còn yêu cầu thiếu mốc đó trên đơn trước cập nhật. Cần phân biệt ý nghĩa hoàn tất phục vụ, hoàn tất thu và điều kiện ghi sự kiện. `apps/api/src/modules/order/order.service.ts:327-364 — updateOrderStatus()`, `apps/api/src/modules/order/order.repository.ts:1013-1041 — updateStatus()`.
4. **BR-Q04 · Hủy sau tiêu hao.** Nhánh phê duyệt hủy đánh dấu tiền đã thu, không có khối đóng giao dịch đang chờ giống hủy trực tiếp. Callback đến muộn có thể ghi đã thu kèm yêu cầu hoàn. Không kết luận mọi đơn hủy đều đã được hoàn tiền. Xem ba dẫn chứng ở BF-083.
5. **BR-Q05 · Điều kiện thanh toán lại.** BF-011 hiện nút cho VNPay khi đơn chưa hủy và Order.paymentStatus là PENDING. BF-015 có thể hiện nút khi giao dịch VNPay thất bại, bị hủy, hết hạn hoặc trang đã đợi hết thời gian mà vẫn đang chờ. API chặn nếu còn GATEWAY_OUTCOME_UNKNOWN hoặc lần INITIATED, PENDING hay EXPIRED chưa xác minh, trừ trường hợp tái sử dụng lần khởi tạo đầu đủ điều kiện. Cần đối chiếu ở Phase 4 khi nào khách được tạo liên kết mới và khi nào phải chờ đối soát. Chưa kết luận lỗi. `apps/web/src/pages/MyOrdersPage.tsx:160-164 — MyOrdersPage()`, `apps/web/src/pages/PaymentResultPage.tsx:126-130 — PaymentResultPage()`, `apps/web/src/pages/PaymentResultPage.tsx:246-255 — handleRetryPayment()`, `apps/api/src/modules/payment/payment.repository.ts:101-138 — createAttemptSupersedingActive()`.

6. **BR-Q06 · UI chọn topping, chưa xác minh.** Có API topping, chưa xác nhận thao tác chọn và chuyển lựa chọn vào đơn từ giao diện. `apps/api/src/modules/recipe/recipe.route.ts:53-56 — toppingRoutes.get()`, `apps/web/src/pages/ProductDetailPage.tsx:258-274 — ProductDetailPage()`, `apps/web/src/pages/CheckoutPage.tsx:242-255 — handleSubmit()`.
7. **BR-Q07 · Giỏ khi bị chặn lưu hoặc vượt tồn, chưa xác minh.** Đọc lỗi trả danh sách rỗng, chưa thấy bắt lỗi ghi tại effect. Cờ thêm thành công được gán trong hàm cập nhật state. Chưa xác nhận phản hồi thực tế khi vượt tồn hoặc trình duyệt chặn ghi. `apps/web/src/contexts/CartProvider.tsx:18-69 — readItems(), useEffect(), addToCart()`, `apps/web/src/pages/ProductDetailPage.tsx:264-272 — ProductDetailPage()`.

### Kho cần đối chiếu ở Phase 4

- BF-030 [C,D,L] đối chiếu yêu cầu thiếu UUID và chi phí trên trang chi tiết kho với schema nhập. Chưa xác nhận phản hồi thực tế.
- BF-033 [B–E,G–H] xác minh phạm vi lô được phép bỏ khi web giới hạn theo khả dụng nhưng API xét tồn chưa giữ, cùng trường hợp lượng đổi về 0 và gửi lại sau mất phản hồi. Chưa kết luận lỗi.

### Bổ sung lượt 2 cho BR-Q01–BR-Q04

1. **BR-Q01 · Phí tại quán.** BF-015 dựng URL từ tổng tiền đã lưu. BF-014 dùng tổng này nếu tạo Payment bị thiếu, còn cập nhật Payment hiện hữu không tính lại số tiền. BF-011 hiển thị phí riêng. Không thấy bước loại phí tại ba điểm này. Chưa xác nhận chính sách miễn phí. `apps/api/src/modules/payment/payment.service.ts:232-254 — createPaymentUrl()`, `apps/api/src/modules/order/order.repository.ts:931-959 — confirmManualPayment()`, `apps/web/src/pages/MyOrdersPage.tsx:356-377 — MyOrdersPage()`.
2. **BR-Q02 · Chống trùng.** BF-080 tìm lại đơn đã gửi. BF-015 chặn lần thanh toán chưa xác minh trên một đơn có sẵn. BF-011 có thể hiển thị nút thử lại khi PENDING, nhưng API còn có thể trả 409 cho lần PENDING hoặc EXPIRED. Hai cơ chế này không xác nhận tính duy nhất của đơn checkout không có mã yêu cầu. `apps/web/src/pages/MyOrdersPage.tsx:160-164 — MyOrdersPage()`, `apps/api/src/modules/payment/payment.repository.ts:101-138 — createAttemptSupersedingActive()`.
3. **BR-Q03 · Hoàn tất và sự kiện.** Nút hoàn tất xét món thay thế còn chờ. Nút xác nhận tiền xét điều kiện khác và không loại trừ riêng COMPLETED. Nhận tiền mặt gọi PAYMENT_CONFIRMED_MANUAL, khác ORDER_COMPLETED. Không kết luận quy định bắt buộc thu trước khi phục vụ xong. `apps/web/src/pages/admin/AdminOrderDetailPage.tsx:122-136 — SalesDetailContent()`, `apps/web/src/pages/admin/AdminOrderDetailPage.tsx:379-414 — SalesDetailContent()`, `apps/api/src/modules/order/order.service.ts:293-325 — confirmOrderPayment()`.
4. **BR-Q04 · Hủy và tiền về muộn.** Cả hai lệnh xin URL và xác nhận tiền mặt đều từ chối đơn đã hủy. Trường hợp IPN thành công sau hủy khác với yêu cầu tạo lần mới. Đơn vẫn CANCELLED, có thể cùng tồn tại với PAID và REFUND_REQUIRED. Lịch sử không mở nút thanh toán lại cho đơn hủy. Chưa xác minh xử lý hoàn bên ngoài. `apps/api/src/modules/payment/payment.service.ts:213-228 — createPaymentUrl()`, `apps/api/src/modules/order/order.service.ts:298-310 — confirmOrderPayment()`, `apps/api/src/modules/payment/payment.repository.ts:351-382 — applySuccessfulWebhookTx()`, `apps/web/src/pages/MyOrdersPage.tsx:161-164 — MyOrdersPage()`.


### Điểm đối chiếu lượt 5

- BF-045 [A,B,J] xác nhận API xóa, chưa xác minh nút xóa. Điều kiện xóa ở dịch vụ chưa xác nhận kết quả với mọi liên kết dữ liệu.
- BF-046 [A–C,F–G] web có nhánh đề nghị dành cho STAFF trong khi API giữ yêu cầu giới hạn ADMIN. Bộ chọn chi tiết chỉ xét nguyên liệu và phạm vi gán hẹp hơn dịch vụ. Chưa xác minh khả năng tiếp cận thực tế của từng vai trò và đường thao tác với hàng đóng gói. Chưa kết luận lỗi.


### Quy tắc dùng chung và điểm đối chiếu lượt 6

Các chữ trong ngoặc trỏ tới mục 15 của tài liệu tương ứng trong bảng lượt 6. Chưa kết luận lỗi.

| Nội dung | Bằng chứng và phạm vi cần đối chiếu ở Phase 4 |
|---|---|
| Trách nhiệm theo bước | BF-047 [C–G] khóa và gộp phiếu chờ, BF-048 [D–E] xét bằng chứng cung ứng theo từng dòng, BF-049 [D–K] kiểm tra phê duyệt rồi lập đơn. Có nguồn từ BF-046 chưa chứng minh đủ lượng hoặc hạn. |
| Gửi lại và ghi đồng thời | BF-047 [C,G] so tập ID đã sắp xếp, người và lý do. BF-049 [H–L] so mã băm nội dung, loại sự kiện và người. BF-048 [E–G] cập nhật theo trạng thái, chỉ phát lại kết quả duyệt cùng người. |
| Hủy trên web và từ chối ở API | BF-048 [B,F] web có nút hủy cho phiếu đã duyệt hoặc có dấu hiệu đã gửi. API reject chỉ nhận PENDING. Cần xác minh phạm vi thao tác thực tế và quy tắc hủy sau duyệt. |
| Lượng đặt và bằng chứng cung ứng | BF-049 [E–K] khi gom sau duyệt có thể nâng lượng theo mức tối thiểu hoặc làm tròn kiện. Chưa xác minh việc đối chiếu tổng sau làm tròn với xác nhận cung ứng từng dòng ở BF-048 [E]. |
| Truy nguồn và ngăn đặt trùng | BF-049 [A,E,I–L] nhánh gom lưu nhiều nguồn trong sự kiện nhưng đầu đơn chỉ trỏ một phiếu. Web và prepareOrder tìm theo liên kết đầu đơn. Cần xác minh kết quả khi lập riêng từ nguồn phụ sau gom. Đã xác nhận API gom, chưa xác minh nút web. |


### Điểm đối chiếu lượt 7

- Giữ U02 và U08 cho BF-050. Khi đã ghi lần gửi nhưng chưa lưu kết quả, cả gửi mới, xác nhận và từ chối đều bị giới hạn. Cần phân biệt SUBMISSION_RESERVED với UNKNOWN khi đối chiếu chứng từ. Xem BF-050 [H–J], BF-052 [F–G].
- Bổ sung vào điểm truy nguồn PO gom của lượt 6. BF-050 kiểm tra phê duyệt theo PR trên đầu PO. BF-052 đặt PR này thành SENT hoặc APPROVED. Chưa xác minh trạng thái mong đợi của các phiếu nguồn phụ. Xem BF-050 [E], BF-052 [F–H].
- BF-052 [A–C,F–G] khung xác nhận trên chi tiết PR giới hạn dòng nguyên liệu. Chưa thấy cùng điều kiện ở thao tác quản lý mua hàng và API quyết định. Cần đối chiếu phạm vi hỗ trợ hàng đóng gói giữa hai màn hình. Chưa kết luận lỗi.


### Điểm đối chiếu lượt 8

Dẫn chiếu mục 15 của tài liệu tương ứng. Các điểm sau chưa xác nhận chính sách mong đợi hoặc kết quả runtime.

- **Bổ sung điểm PO gom lượt 6–7.** BF-054 [E,H,N] ánh xạ dòng PO về dòng đại diện, rồi kiểm tra dòng thuộc PR đầu đơn và lượng còn lại của PR. Cần đối chiếu trường hợp nguồn phụ hoặc lượng tăng do làm tròn. Phân bổ theo mergedIntoItemId chỉ được chứng minh với các dòng liên kết như BF-047.
- **Phạm vi nhận hàng.** BF-054 [A–E,M] web và ngữ cảnh nhận giới hạn STAFF với hàng đóng gói. Chưa thấy cùng giới hạn ở hàm ghi. Đường PATCH theo PR nhận cả purchaseOrderId, nhưng chưa thấy cùng bước xét hạn DRAFT của đường POST theo PO.
- **Đối chiếu sau khi ghi kho.** BF-054 [F–H,K–L] kiểm tra ngưỡng và ghi log sau commit. Nhánh trả lại sớm cho mã đã nhận trả isStockSafe=true, chưa chứng minh tình trạng tồn tại thời điểm gọi lại.
- **Đối chiếu và đóng phiếu.** BF-057 [D–F] không cấp quyền tài chính. BF-058 [A,D–E] không thấy yêu cầu MATCHED trước khi ghi tiền hoặc PAID trước khi đóng. Web chỉ hiện nút với UNPAID nhưng API có thể ghi lại ngày và ghi chú. Cần đối chiếu chính sách ghi lặp, hóa đơn còn chênh và đóng trước khi trả. Chưa xác minh nút web gọi complete.


### Điểm đối chiếu lượt 9

- BF-029 [D–G] đối chiếu cách hiểu hạn dùng và khả dụng. API lô độc lập dùng expirationEligible, còn dữ liệu theo nguyên liệu xét thêm chất lượng. Cửa sổ cảnh báo theo tham số hoặc cấu hình, chưa xác minh giá trị thực tế.
- BF-070 [A,D–I] giữ tên và trạng thái theo Phase 2. URL và tên nghiệp vụ có thể gợi ý đã tạo PR. Bằng chứng dừng ở bản đề xuất. Chưa xác định bước nào đặt CONVERTED_TO_PR trong chuỗi này. Giữ U07 về điểm gọi API. Không suy ra mỗi đề xuất đã được duyệt hoặc thực thi.
- BF-071 [J–N] API tổng hợp giới hạn 100 mục, chưa xác minh trường hợp vượt giới hạn. Giữ U04, U05 và U08 theo phạm vi gốc. Chưa xác minh cấu hình hiệu lực, kết quả thật của worker hoặc phiên phục hồi. Không kết luận lỗi.


### Đối chiếu riêng khi kết thúc CORE

- BF-070 có tên “Chuyển khuyến nghị thành yêu cầu mua” nhưng đường đã truy vết chỉ lưu đề xuất V1. Chưa xác minh tạo PR và chuyển AgentLog sang CONVERTED_TO_PR từ đường này. Nhánh execute() ở BF-074 [G] không tự chứng minh liên kết đó. Giữ cùng điểm mở lượt 9.
- BF-074 [A,J] còn thiếu chuỗi người gọi đầy đủ. BF-075 [D–I] cần đối chiếu từng chế độ rủi ro và kết quả cùng phiên sau gián đoạn. Phân biệt quyết định được ghi với xác nhận PR. Giữ U05/U07/U08 theo từng tài liệu, chưa kết luận lỗi.


### Phase 3.2 · Lượt 1 — Đối chiếu tại Phase 4

- BF-001 [A,D,E,G] đối chiếu giới hạn tên và số điện thoại khác nhau giữa UI và API. Chưa biết phản hồi khi hai đăng ký cùng vượt bước kiểm tra email trước khi ghi.
- BF-002 [E,G,I] validUser() chấp nhận thêm USER, trong khi enum UserRole và verifySignedToken() chỉ có CUSTOMER, STAFF, ADMIN. Chưa có bằng chứng phát sinh USER thực tế.
- BF-003 [B–E] xác nhận dọn tại trình duyệt. Chưa xác minh hiệu lực bản JWT còn lưu ở nơi khác sau đăng xuất. Giữ liên hệ BF-082, chưa kết luận lỗi.


### Phase 3.2 · Lượt 2 — Đối chiếu tại Phase 4

- BF-005 [B–F] nối tiếp điểm validation BF-001. Xác nhận có cần duy trì điều kiện số điện thoại khi sửa. Web gửi cả hai ô, có thể ghi đè giá trị mới từ thẻ khác. Việc đọc lại dùng chung lần xác minh đang chạy, chưa chứng minh luôn hiển thị bản mới nhất.
- BF-006 [B,D,E] **FIX_CANDIDATE** (chưa sửa). Cần bảo đảm quy tắc mật khẩu mới khác mật khẩu hiện tại trên giá trị thực dùng để băm. API so sánh chuỗi đầu vào nhưng băm sau trim, trong khi web đã trim trước khi gửi. Nếu giữ nguyên, mật khẩu có thể không đổi dù API báo thành công. Dự kiến so sánh với trimmedNew trước khi băm. Xác nhận thêm kỳ vọng khi hai lệnh cùng xác thực mật khẩu cũ trước khi ghi.
- BF-006 [C,E,F] bổ sung cho điểm JWT của BF-003 ở lượt 1, không tính vấn đề mới. Xóa thông tin đặt lại mật khẩu và hẹn logout phía web chưa xác nhận thu hồi mọi phiên. Chưa có yêu cầu đã xác minh về phạm vi thu hồi.


### Phase 3.2 · Lượt 3 — Đối chiếu tại Phase 4

- BF-040 §6 [A,C,D] **FIX_CANDIDATE** chưa sửa, nghi vấn lặp trừ kho khi mất phản hồi rồi gửi lại. Đối soát lịch sử trước khi áp dụng lại, chưa xác nhận cần tự động chống trùng xuyên yêu cầu.
- BF-051 §6 [D,F] giới hạn đã thấy trong mã. Trạng thái sau thử chặn gửi email lần đầu và không đủ bằng chứng xác nhận của nhà cung cấp. Dùng đơn thử riêng nếu phù hợp. Chưa xác minh yêu cầu dùng lại cùng PO, không kết luận lỗi.


### Phase 3.2 · Lượt 4 — Đối chiếu tại Phase 4

- BF-061 §6 [E–I] xác nhận khác phạm vi giá vốn khi có REMAKE và khác tập dòng khi danh mục thay đổi. Cần xác minh yêu cầu khớp tổng theo sản phẩm trước khi thay cách tính. Phân biệt tiền thu, doanh thu theo ngày tạo và tiêu hao. Kiểm cùng kỳ sau làm mới khi đối chiếu các phần.
- BF-062 [B,C,F] **FIX_CANDIDATE** chưa sửa. Cùng một nguyên nhân ở hai danh sách, lọc CONFIRMED trên status trong khi API trả PROCESSING và chỉ displayStatus đổi nhãn. Nếu cần nhóm đơn đã xác nhận, thống nhất xét PROCESSING.
- BF-062 [B,C,E,I] giữ riêng các giới hạn về phạm vi bộ đếm, dấu đọc theo ID và khác biệt tại ngưỡng tồn. Không coi danh sách W43 là tổng chưa đọc. Xem điều kiện, tác động và lựa chọn tối thiểu trong tài liệu.


### Phase 3.2 · Lượt 5 — Đối chiếu tại Phase 4

- BF-063 §6 [A,G,I] kiểm thông báo an toàn khi chỉ có RECOMMENDED. Đối chiếu theo phiên, phân biệt đề xuất với PR. Kiểm cùng dữ liệu lô và giữ chỗ khi so với BF-067, không tính lại khác biệt ngưỡng của BF-062.
- BF-067 §6 [F,G] xác nhận mục tiêu phát hiện khi còn đủ dùng tối đa bảy ngày nhưng không trúng bộ lọc đầu vào.
- BF-067 §6 [B–G] kiểm phạm vi dùng chung phiên theo mục đích, giới hạn chuỗi mã khi chuyển tiếp và độ mới của kết quả dùng lại. Các điểm này chưa phải lỗi xác nhận.


### Phase 3.2 · Lượt 6 — Kết thúc SUPPORTING

| Flow ID | Tài liệu | Xác minh | Ranh giới |
|---|---|---|---|
| BF-069 | [Tài liệu](../business-flow/flows/BF-069-xin-goi-y-nhap-bo-sung.md) | VERIFIED_STATIC | Runtime NOT_RUN |
| BF-077 | [Tài liệu](../business-flow/flows/BF-077-tra-cuu-hoat-dong-agent.md) | VERIFIED_STATIC | Runtime NOT_RUN |
| BF-078 | [Tài liệu](../business-flow/flows/BF-078-kiem-chung-lan-chay-agent.md) | PARTIAL | U06/U07/U08 giữ mở |

- BF-078 [A–E]: xác nhận API và trạng thái trả về; chưa xác nhận UI gọi client hoặc chế độ đang bật. Giữ U06/U07/U08, không tạo điểm mở trùng. BF-069 tạo khuyến nghị, BF-070 là bước dùng khuyến nghị; BF-077 chỉ tra cứu.


### Phase 3.3 · Lượt 1 — Tài khoản và hàng bán

| Flow ID | Tài liệu | Xác minh |
|---|---|---|
| BF-007 | [Tài liệu](../business-flow/flows/BF-007-quan-ly-thanh-vien.md) | VERIFIED_STATIC |
| BF-020 | [Tài liệu](../business-flow/flows/BF-020-quan-ly-danh-muc.md) | VERIFIED_STATIC |
| BF-021 | [Tài liệu](../business-flow/flows/BF-021-quan-ly-hang-ban.md) | VERIFIED_STATIC |
| BF-022 | [Tài liệu](../business-flow/flows/BF-022-ngung-kinh-doanh-san-pham.md) | VERIFIED_STATIC |

- BF-007: giữ điểm chưa xác minh hiệu lực JWT khi khóa/đổi quyền cùng BF-002/BF-003, không tính trùng. BF-022: phân biệt hẹn xóa với purge. Runtime NOT_RUN.


### Phase 3.3 · Lượt 2 — Công thức và kho chuẩn

| Flow ID | Tài liệu | Xác minh |
|---|---|---|
| BF-026 | [Tài liệu](../business-flow/flows/BF-026-thiet-lap-cong-thuc-pha-che.md) | VERIFIED_STATIC |
| BF-027 | [Tài liệu](../business-flow/flows/BF-027-quan-ly-topping.md) | VERIFIED_STATIC |
| BF-028 | [Tài liệu](../business-flow/flows/BF-028-quan-ly-nguyen-lieu.md) | VERIFIED_STATIC |
| BF-031 | [Tài liệu](../business-flow/flows/BF-031-dat-nguong-ton.md) | VERIFIED_STATIC |

- BF-027 giữ BR-Q06 và U07; BF-031 phân biệt gợi ý ngưỡng với mốc quản trị lưu. Runtime NOT_RUN.


### Phase 3.3 · Lượt 3 — Nguồn mua và cấu hình

| Flow ID | Tài liệu | Xác minh |
|---|---|---|
| BF-042 | [Tài liệu](../business-flow/flows/BF-042-quan-ly-nha-cung-cap.md) | VERIFIED_STATIC |
| BF-043 | [Tài liệu](../business-flow/flows/BF-043-quan-ly-nguon-cung-san-pham.md) | VERIFIED_STATIC |
| BF-044 | [Tài liệu](../business-flow/flows/BF-044-thiet-lap-yeu-cau-han-dung.md) | VERIFIED_STATIC |
| BF-059 | [Tài liệu](../business-flow/flows/BF-059-quan-ly-hop-thu-dat-hang.md) | VERIFIED_STATIC |
| BF-060 | [Tài liệu](../business-flow/flows/BF-060-cau-hinh-van-hanh.md) | VERIFIED_STATIC |

- BF-044 chỉ lưu DRAFT, chưa có phê duyệt chính sách. BF-059 giữ phân biệt xác minh SMTP và gửi PO thành công. BF-060 chưa xác minh thời điểm worker nhận cờ mới. Bảo lưu U01–U08, BR-Q01–BR-Q07 và FIX_CANDIDATE BF-006/BF-040/BF-062; không tính trùng. Runtime NOT_RUN.


### Phase 3.4 · Lượt 1 — Thanh toán, dọn dữ liệu và phiên

| Flow ID | Tài liệu | Xác minh |
|---|---|---|
| BF-016 | [Tài liệu](../business-flow/flows/BF-016-tiep-nhan-ket-qua-thanh-toan.md) | VERIFIED_STATIC |
| BF-019 | [Tài liệu](../business-flow/flows/BF-019-het-han-thanh-toan-va-huy-don-qua-han.md) | VERIFIED_STATIC |
| BF-024 | [Tài liệu](../business-flow/flows/BF-024-don-san-pham-den-han.md) | VERIFIED_STATIC |
| BF-025 | [Tài liệu](../business-flow/flows/BF-025-don-anh-san-pham.md) | VERIFIED_STATIC |
| BF-082 | [Tài liệu](../business-flow/flows/BF-082-ngat-phien-khong-con-hop-le.md) | VERIFIED_STATIC |

- BF-019: expiration chỉ áp dụng payment chưa gửi provider; giữ BR-Q03–BR-Q05. BF-082 chỉ ngắt phiên cục bộ, giữ điểm JWT chung BF-003. Không tính BF-083 hoàn thành từ các tham chiếu này. Runtime NOT_RUN.


### Phase 3.4 · Lượt 2 — Quét và chứng từ tự động

| Flow ID | Tài liệu | Xác minh |
|---|---|---|
| BF-064 | [Tài liệu](../business-flow/flows/BF-064-giam-sat-ton-dinh-ky.md) | VERIFIED_STATIC |
| BF-065 | [Tài liệu](../business-flow/flows/BF-065-danh-gia-lai-ton-sau-bien-dong.md) | VERIFIED_STATIC |
| BF-073 | [Tài liệu](../business-flow/flows/BF-073-tao-yeu-cau-cho-duyet-tu-phan-tich.md) | PARTIAL |

- BF-064 lịch worker và startup API khác nhau. BF-065 chỉ nhận sự kiện đã xác thực sau commit. BF-073 giữ U04/U08 và PARTIAL; chưa xác minh cờ hiệu lực hoặc PR được tạo trong runtime. Runtime NOT_RUN.


### Phase 3.4 · Lượt 3 — Tiếp tục phiên và hàng giữ

| Flow ID | Tài liệu | Xác minh |
|---|---|---|
| BF-076 | [Tài liệu](../business-flow/flows/BF-076-tiep-tuc-phien-mua-dang-cho.md) | PARTIAL |
| BF-081 | [Tài liệu](../business-flow/flows/BF-081-giu-va-giai-phong-hang-cho-don.md) | VERIFIED_STATIC |

- *(Phase 6.1: Đã loại bỏ dòng tham chiếu lặp 3 cột của `BF-083` khỏi bảng này vì `BF-083` đã có dòng đầy đủ 8 cột tại Phase 3.1 · Lượt 1. Lịch sử nhầm cộng đôi trước Phase 3.5 vẫn được bảo lưu trong `phase3_consolidation.md`.)*
- BF-083 giữ Flow ID riêng và mục riêng trong BF-012; xử lý dấu khoản thu, không tự chuyển tiền. BF-076 giữ U05/U08 và PARTIAL. BF-081 không lặp lại toàn bộ xử lý đơn BF-012. Giữ 9 PARTIAL gốc, U01–U08, BR-Q và FIX_CANDIDATE hiện có. Runtime NOT_RUN.


### Phase 3.5 · Đối chiếu baseline trước phân tích

- Phase 3.0 chỉ gộp BF-080 vào BF-079 và BF-083 vào BF-012. Danh sách hiện có 64 tệp cho 66 Flow ID duy nhất; hai ID dùng chung là BF-080/BF-083. BF-083 đã được tính trong tổng từ lượt đầu CORE, rồi bị cộng lại ở lũy kế Phase 3.4. Không thiếu tệp nào cho 66 ID đã tài liệu hóa.
- Số đúng trước Phase 3.5: CORE 27/27, SUPPORTING 14/14, ADMINISTRATIVE 13/13, AUTOMATED 11/11, RECOVERY 1/18 (BF-080); tổng 66/83 = 60 VERIFIED_STATIC + 6 PARTIAL, 64/81 tệp. Còn 17 ID RECOVERY cần tệp riêng, theo danh mục đã thống nhất. Sửa phép đếm, giữ nguyên quyết định gộp, Flow ID và phạm vi 18 RECOVERY.


### Phase 3.5 · Lượt 1 — Tiền bán và đơn ngoại lệ

| Flow ID | Tài liệu | Xác minh |
|---|---|---|
| BF-017 | [Tài liệu](../business-flow/flows/BF-017-doi-soat-giao-dich-ban.md) | VERIFIED_STATIC |
| BF-018 | [Tài liệu](../business-flow/flows/BF-018-xu-ly-hoan-tien.md) | PARTIAL |
| BF-013 | [Tài liệu](../business-flow/flows/BF-013-xu-ly-don-can-huy-lam-lai-hoac-sua-sai.md) | VERIFIED_STATIC |

- BF-018 giữ PARTIAL và U01/U08; dấu REFUND_REQUIRED của BF-083 không đồng nghĩa hoàn tiền. BF-017 tra provider độc lập, BF-013 duyệt ngoại lệ sau tiêu hao. Runtime NOT_RUN.


### Phase 3.5 · Lượt 2 — Tài khoản, sản phẩm và sổ kho

| Flow ID | Tài liệu | Xác minh |
|---|---|---|
| BF-004 | [Tài liệu](../business-flow/flows/BF-004-khoi-phuc-mat-khau.md) | VERIFIED_STATIC |
| BF-023 | [Tài liệu](../business-flow/flows/BF-023-khoi-phuc-san-pham-cho-xoa.md) | VERIFIED_STATIC |
| BF-034 | [Tài liệu](../business-flow/flows/BF-034-xu-ly-su-co-nguyen-lieu.md) | VERIFIED_STATIC |
| BF-035 | [Tài liệu](../business-flow/flows/BF-035-doi-chieu-va-sua-so-nguyen-lieu.md) | VERIFIED_STATIC |
| BF-036 | [Tài liệu](../business-flow/flows/BF-036-dieu-chinh-va-doi-chieu-ton-hang.md) | VERIFIED_STATIC |

- BF-004 nối điểm hiệu lực JWT BF-003, không tạo vấn đề trùng. BF-034 khác ghi hao hụt trực tiếp BF-033. BF-035 tách đối chiếu chỉ đọc, phiếu chờ duyệt và bút toán đảo. BF-036 phát sự kiện sau commit. Runtime NOT_RUN.


### Phase 3.5 · Lượt 3 — Lô, mô phỏng và PO

| Flow ID | Tài liệu | Xác minh |
|---|---|---|
| BF-037 | [Tài liệu](../business-flow/flows/BF-037-truy-xuat-cach-ly-hoac-thu-hoi-lo.md) | VERIFIED_STATIC |
| BF-038 | [Tài liệu](../business-flow/flows/BF-038-nhan-lai-nguyen-lieu-da-xuat.md) | VERIFIED_STATIC |
| BF-041 | [Tài liệu](../business-flow/flows/BF-041-hoan-tac-mo-phong.md) | VERIFIED_STATIC |
| BF-053 | [Tài liệu](../business-flow/flows/BF-053-xu-ly-huy-don-mua.md) | VERIFIED_STATIC |
| BF-055 | [Tài liệu](../business-flow/flows/BF-055-xu-ly-giao-hang-sai-lech.md) | PARTIAL |

- BF-055 giữ PARTIAL/U03/U08. BF-053 yêu cầu hủy PO khác hủy thành công. BF-041 giữ điểm BF-040 gửi lại sau commit, không tính trùng. Runtime NOT_RUN.


### Phase 3.5 · Lượt 4 — Trả hàng và phục hồi Agent

| Flow ID | Tài liệu | Xác minh |
|---|---|---|
| BF-056 | [Tài liệu](../business-flow/flows/BF-056-tra-hang-nha-cung-cap.md) | VERIFIED_STATIC |
| BF-066 | [Tài liệu](../business-flow/flows/BF-066-khoi-phuc-canh-bao-ton.md) | PARTIAL |
| BF-068 | [Tài liệu](../business-flow/flows/BF-068-thu-lai-phan-tich-kho.md) | VERIFIED_STATIC |
| BF-072 | [Tài liệu](../business-flow/flows/BF-072-khoi-phuc-phien-de-xuat-mua.md) | VERIFIED_STATIC |

- BF-066 giữ PARTIAL/U04/U08. BF-068 và BF-072 chỉ xếp lại hoặc loại item lỗi, không tự xác nhận kết quả phân tích/PR. BF-056 trả hàng vật lý, công nợ vẫn UNSETTLED. Giữ 9 PARTIAL gốc, U01–U08, FIX_CANDIDATE, BR-Q và nghi vấn BF-070; không tạo mã trùng. Runtime NOT_RUN.


## Phase 3.6 · Hợp nhất và chuẩn hóa truy vết (83/83)

Báo cáo đối chiếu đầy đủ tại [phase3_consolidation.md](phase3_consolidation.md). Phần lịch sử theo từng lượt phía trên được giữ nguyên.

- **Baseline kiểm chứng:** 83/83 Flow ID duy nhất (`BF-001`..`BF-083`), 81 tệp nghiệp vụ (`BF-080` trong `BF-079#bf-080`, `BF-083` trong `BF-012#bf-083`), 74 `VERIFIED_STATIC`, 9 `PARTIAL` (`BF-018, BF-050, BF-055, BF-066, BF-073, BF-074, BF-075, BF-076, BF-078`).
- **Phân loại & mức độ:** CORE 27/27, SUPPORTING 14/14, ADMINISTRATIVE 13/13, AUTOMATED 11/11, RECOVERY 18/18; CRITICAL 56, IMPORTANT 24, MINOR 3. Khớp 100% với [phase2_flow_catalog.md](phase2_flow_catalog.md).
- **Ghi chú lịch sử & chuẩn hóa bảng (Phase 6.1):** Dòng tóm tắt lặp 3 cột của `BF-083` ở Phase 3.4 lượt 3 đã được loại bỏ khỏi bảng để tránh trùng; `BF-083` chỉ còn duy nhất 1 dòng chuẩn 8 cột ở Phase 3.1 lượt 1. Bảng tổng hợp chính thức duy nhất 83/83 ID đồng nhất cấu trúc nằm tại [03-flow-catalog.md](../business-flow/03-flow-catalog.md) (7 cột: `Flow ID`, `Tên nghiệp vụ`, `Mức độ`, `Actor`, `Kênh kích hoạt`, `Xác minh`, `Tài liệu chi tiết`). Trong tệp làm việc này, lịch sử các lượt vẫn giữ nguyên: Phase 3.1–3.2 lượt 5 (8 cột, 40 dòng), lượt 6 (4 cột, 3 dòng), Phase 3.3–3.5 (3 cột, 40 dòng duy nhất).
- **Độ bao phủ & liên kết:** 18 API module (+1 `apps/agent`), 44 web route (42 gắn BF, 2 layout `W01`/`W15`), 220 Express endpoint (219 gắn BF, 1 health `E220`), 20 Agent endpoint (19 gắn BF, 1 health `G01`), 59 DB model, 20 enum, 8 background job, 6 nhóm tích hợp. 0 liên kết Markdown hỏng; 1.195/1.195 tham chiếu `file:line` trong 81 tệp hợp lệ.
- **Bảo lưu chuyển Phase 4:** 9 `PARTIAL`, `U01`–`U08`, `BR-Q01`–`BR-Q07`, `FIX_CANDIDATE` (`BF-006`, `BF-040`, `BF-062`), nghi vấn phạm vi `BF-070` (chỉ xác nhận lưu V1, chưa xác minh `CONVERTED_TO_PR`), và các điểm gom trùng nguyên nhân (JWT, PO gom, hàng đóng gói, validation hồ sơ, ngưỡng cảnh báo Agent). Runtime `NOT_RUN`.
