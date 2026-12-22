# Phase 2 • Danh mục nghiệp vụ

[Kiểm kê Phase 1](phase1_inventory.md) · [Checkpoint](checkpoint.md)

**83 nghiệp vụ** • SUPPORTING 14, RECOVERY 18, ADMINISTRATIVE 13, CORE 27, AUTOMATED 11.
**Mức độ** • CRITICAL 56, MINOR 3, IMPORTANT 24.

Một dòng biểu diễn mục tiêu có kết quả riêng. Ví dụ, khách đặt hàng và nhân viên lập đơn tại quán dùng cùng API nhưng có điểm vào và cách xử lý gián đoạn khác nhau. PR là yêu cầu mua nội bộ, PO là đơn mua gửi nhà cung cấp. Agent là dịch vụ phân tích và hỗ trợ mua.

- **UI** có màn hình hoặc thành phần được gọi. **API-only** chỉ xác nhận đường gọi HTTP trong phạm vi đã đối chiếu, chưa tìm thấy thao tác UI tương ứng. **Nền** chạy theo lịch, worker hay khi phục hồi. **Tự động** chạy theo sự kiện. Cột Trigger nêu kênh chính. Phụ lục B gắn từng đường dẫn với ID, gồm cả API phụ chưa chứng minh có nút riêng.
- **CRITICAL** liên quan quyền, tiền, đơn hoặc tính đúng của dữ liệu. **IMPORTANT** phục vụ vận hành. **MINOR** tác động cục bộ, có thể tiếp tục công việc qua chức năng khác. Lý do sau dấu gạch ngang trong từng dòng.
- **VERIFIED_STATIC** xác nhận điểm vào và hành vi được mô tả trong mã. **PARTIAL** có nhánh điều kiện hoặc quan hệ chưa xác minh nêu ở C. Không khẳng định dịch vụ đang chạy, đã có người dùng hay dữ liệu đã thay đổi. Actor là vai trò tham gia, quyền cụ thể tùy thao tác. STAFF không mặc nhiên có quyền duyệt.
- Mã W, E, G trỏ đến bảng đối chiếu bên dưới. Bằng chứng chính kết hợp vị trí kích hoạt và đoạn xử lý khi cần. Vị trí tương đối tính từ gốc repository.

| Flow ID | Tên nghiệp vụ | Mục đích | Actor | Trigger | Module | Nhóm | Mức độ | Evidence | Verification |
|---|---|---|---|---|---|---|---|---|---|
| BF-001 | Đăng ký tài khoản | Tạo danh tính để đặt và theo dõi đơn. | Khách | UI W04 | auth | SUPPORTING | CRITICAL — quyền truy cập | `apps/web/src/pages/RegisterPage.tsx:69-69 — await register()`<br>`apps/api/src/modules/auth/auth.routes.ts:11-11 — router.post()`<br>`apps/api/src/modules/auth/auth.service.ts:80-105 — registerUser` | VERIFIED_STATIC |
| BF-002 | Đăng nhập và nhận diện phiên | Dùng mật khẩu hoặc Google để vào đúng tài khoản. | Khách | UI W03, W04 | auth | SUPPORTING | CRITICAL — quyền truy cập | `apps/web/src/pages/LoginPage.tsx:70-70 — await login()`<br>`apps/api/src/modules/auth/auth.routes.ts:12-12 — router.post()`<br>`apps/api/src/modules/auth/auth.service.ts:143-201 — loginUser/loginWithGoogle` | VERIFIED_STATIC |
| BF-003 | Đăng xuất | Kết thúc phiên trên trình duyệt dùng chung. | Người đăng nhập | UI • đăng xuất | auth | SUPPORTING | CRITICAL — phiên dùng chung | `apps/web/src/layouts/CustomerLayout.tsx:102-102 — logout()`<br>`apps/web/src/contexts/AuthProvider.tsx:24-31 — finish` | VERIFIED_STATIC |
| BF-004 | Khôi phục mật khẩu | Yêu cầu thư và dùng mã đặt lại để lấy lại quyền truy cập. | Khách | UI W05, W06 | auth | RECOVERY | CRITICAL — lấy lại quyền | `apps/web/src/pages/ResetPasswordPage.tsx:56-56 — resetPassword()`<br>`apps/api/src/modules/auth/auth.routes.ts:14-14 — router.post()`<br>`apps/api/src/modules/auth/auth.service.ts:216-245 — forgotPassword/resetPassword` | VERIFIED_STATIC |
| BF-005 | Sửa hồ sơ | Cập nhật thông tin cá nhân. | Người đăng nhập | UI W14 | auth | SUPPORTING | MINOR — hồ sơ cá nhân | `apps/web/src/pages/ProfilePage.tsx:35-35 — updateProfile()`<br>`apps/api/src/modules/auth/auth.routes.ts:17-17 — router.patch()`<br>`apps/api/src/modules/auth/auth.service.ts:106-110 — updateUserProfile` | VERIFIED_STATIC |
| BF-006 | Đổi mật khẩu | Thay thông tin đăng nhập của tài khoản đang dùng. | Người đăng nhập | UI W13, W41 | auth | SUPPORTING | CRITICAL — bảo mật | `apps/web/src/pages/ChangePasswordPage.tsx:60-60 — changePassword()`<br>`apps/api/src/modules/auth/auth.routes.ts:18-18 — router.patch()`<br>`apps/api/src/modules/auth/auth.service.ts:111-139 — changeUserPassword` | VERIFIED_STATIC |
| BF-007 | Quản lý thành viên | Tạo, sửa hoặc loại tài khoản theo quyền quản trị. | ADMIN | UI W40 | user | ADMINISTRATIVE | CRITICAL — quyền người dùng | `apps/web/src/pages/admin/AdminUsersPage.tsx:122-122 — updateUser()`<br>`apps/api/src/modules/user/user.route.ts:11-11 — router.get()` | VERIFIED_STATIC |
| BF-008 | Duyệt thực đơn | Tìm sản phẩm theo danh mục và xem chi tiết. API cũng cho tra topping. | Khách | UI W02, W07, W08 | category, product, recipe | CORE | IMPORTANT — tìm món | `apps/web/src/pages/ProductListPage.tsx:49-49 — getStorefrontCategories()`<br>`apps/api/src/modules/category/category.route.ts:19-19 — router.get()` | VERIFIED_STATIC |
| BF-009 | Chuẩn bị giỏ hàng | Gom món, sửa số lượng hoặc bỏ món trước khi đặt. | Khách | UI W08, W09 | web/cart | CORE | IMPORTANT — chọn món | `apps/web/src/pages/CartPage.tsx:20-20 — updateQuantity()`<br>`apps/web/src/contexts/CartProvider.tsx:42-91 — addToCart/updateQuantity` | VERIFIED_STATIC |
| BF-010 | Đặt đơn bán | Chốt giỏ với tiền mặt hoặc VNPay. | Người đăng nhập | UI W10 | order | CORE | CRITICAL — đơn và doanh thu | `apps/web/src/pages/CheckoutPage.tsx:255-255 — createOrder()`<br>`apps/api/src/modules/order/order.route.ts:22-22 — router.post()`<br>`apps/api/src/modules/order/order.repository.ts:705-740 — order.create` | VERIFIED_STATIC |
| BF-011 | Theo dõi đơn của mình | Xem lại đơn và tình trạng để biết còn cần thanh toán không. | Người đăng nhập | UI W12 | order | CORE | IMPORTANT — theo dõi đơn | `apps/web/src/pages/MyOrdersPage.tsx:46-46 — getMyOrders()`<br>`apps/api/src/modules/order/order.route.ts:23-23 — router.get()` | VERIFIED_STATIC |
| BF-012 | Xử lý đơn tại quán | Tra đơn, điều chỉnh món, ghi nhận chuẩn bị và cập nhật tiến độ tới hoàn tất. | STAFF, ADMIN | UI W31, W32 | order | CORE | CRITICAL — giao món | `apps/web/src/pages/admin/AdminOrderDetailPage.tsx:82-82 — updateOrderStatus()`<br>`apps/api/src/modules/order/order.route.ts:25-25 — router.get()`<br>`apps/web/src/features/sales/SalesOperations.tsx:165-186 — prepareItem/editItems`<br>`apps/api/src/modules/order/order.service.ts:327-345 — updateOrderStatus` | VERIFIED_STATIC |
| BF-013 | Xử lý đơn cần hủy, làm lại hoặc sửa sai | Lưu lý do và xét duyệt thao tác ngoại lệ theo thẩm quyền. | STAFF, ADMIN | UI W32 | order | RECOVERY | CRITICAL — đơn và kho | `apps/web/src/features/sales/SalesOperations.tsx:186-186 — requestOperation()`<br>`apps/api/src/modules/order/order.route.ts:27-27 — router.post()`<br>`apps/api/src/modules/order/order.validator.ts:69-70 — kind` | VERIFIED_STATIC |
| BF-014 | Ghi nhận thanh toán tại quán | Xác nhận khoản thu hoặc cập nhật trạng thái giao dịch được phép. | STAFF, ADMIN | UI W32 | order, payment | CORE | CRITICAL — tiền thu | `apps/web/src/pages/admin/AdminOrderDetailPage.tsx:88-88 — confirmPayment()`<br>`apps/api/src/modules/order/order.route.ts:51-51 — router.post()`<br>`apps/api/src/modules/payment/payment.service.ts:154-169 — updatePaymentStatus` | VERIFIED_STATIC |
| BF-015 | Thanh toán trực tuyến | Tạo liên kết VNPay, xem kết quả và có thể khởi tạo lại khi đủ điều kiện. | Người đăng nhập | UI W10, W11, W12 | payment | CORE | CRITICAL — tiền thu | `apps/web/src/pages/PaymentResultPage.tsx:46-46 — getPaymentByOrder()`<br>`apps/api/src/modules/payment/payment.route.ts:33-33 — router.post()`<br>`apps/api/src/modules/payment/payment.service.ts:208-266 — createPaymentUrl` | VERIFIED_STATIC |
| BF-016 | Tiếp nhận kết quả thanh toán | Xử lý thông báo từ cổng, kiểm tra chữ ký, số tiền và kết quả đã ghi trước đó. | VNPay | Callback VNPay | payment | AUTOMATED | CRITICAL — chốt tiền | `apps/api/src/modules/payment/payment.route.ts:30-30 — router.get()`<br>`apps/api/src/modules/payment/payment.service.ts:285-438 — processVNPayIpn` | VERIFIED_STATIC |
| BF-017 | Đối soát giao dịch bán | Tra lại kết quả nhà cung cấp khi trạng thái thanh toán cần kiểm chứng. | ADMIN | API-only E105 | payment | RECOVERY | CRITICAL — số tiền thực | `apps/api/src/modules/payment/payment.route.ts:35-35 — router.post()`<br>`apps/api/src/modules/payment/payment-reconciliation.service.ts:9-33 — queryProviderPayment` | VERIFIED_STATIC |
| BF-018 | Xử lý hoàn tiền | Ghi nhận khoản cần hoàn đã xử lý. API riêng quản lý yêu cầu, thực thi, đối soát và chứng từ hoàn tiền mặt theo chính sách. | ADMIN | UI W32 + API-only cho sổ hoàn | payment | RECOVERY | CRITICAL — tiền hoàn | `apps/web/src/pages/admin/AdminOrderDetailPage.tsx:90-90 — markPaymentRefunded()`<br>`apps/api/src/modules/payment/payment.route.ts:36-36 — router.post()`<br>`apps/api/src/modules/payment/payment.service.ts:171-191 — markPaymentRefunded`<br>`apps/api/src/modules/payment/payment-refund.repository.ts:79-86 — beginDispatch` | PARTIAL |
| BF-019 | Hết hạn thanh toán và hủy đơn quá hạn | Đóng giao dịch trực tuyến cũ, xét hủy đơn chưa trả khi bật tùy chọn. | Hệ thống | Nền • lịch API hoặc khởi động | cron, order, payment | AUTOMATED | CRITICAL — công nợ và đơn | `apps/api/src/modules/cron/cron.service.ts:60-69 — runPaymentExpiration`<br>`apps/api/src/modules/cron/cron.service.ts:95-111 — scheduleJobs` | VERIFIED_STATIC |
| BF-020 | Quản lý danh mục | Tổ chức nhóm sản phẩm để quán quản lý và khách lọc món. | ADMIN | UI W26 | category | ADMINISTRATIVE | IMPORTANT — phân nhóm | `apps/web/src/pages/admin/AdminCategoriesPage.tsx:122-122 — createCategory()`<br>`apps/api/src/modules/category/category.route.ts:20-20 — router.get()` | VERIFIED_STATIC |
| BF-021 | Quản lý hàng bán | Tạo và cập nhật sản phẩm, thông tin dùng khi bán. | ADMIN | UI W18, W20, W21 | product | ADMINISTRATIVE | CRITICAL — giá bán | `apps/web/src/pages/admin/AdminProductFormPage.tsx:220-220 — createProduct()`<br>`apps/api/src/modules/product/product.route.ts:33-33 — router.get()`<br>`apps/api/src/modules/product/product-image.service.ts:28-31 — uploadCloudinaryImage` | VERIFIED_STATIC |
| BF-022 | Ngừng kinh doanh sản phẩm | Kiểm tra điều kiện, xóa hoặc hẹn xóa và xử lý xóa hẳn khi cho phép. | ADMIN | UI W18 | product | ADMINISTRATIVE | CRITICAL — dữ liệu sản phẩm | `apps/web/src/pages/admin/AdminProductsPage.tsx:211-211 — deleteProduct()`<br>`apps/api/src/modules/product/product.route.ts:34-34 — router.get()`<br>`apps/api/src/modules/product/product.service.ts:409-425 — scheduleDelete` | VERIFIED_STATIC |
| BF-023 | Khôi phục sản phẩm chờ xóa | Rút quyết định xóa khi bản ghi vẫn còn. | ADMIN | UI W18 | product | RECOVERY | CRITICAL — khả năng bán | `apps/web/src/pages/admin/AdminProductsPage.tsx:250-250 — restoreProduct()`<br>`apps/api/src/modules/product/product.route.ts:42-42 — router.patch()`<br>`apps/api/src/modules/product/product.service.ts:428-437 — restore` | VERIFIED_STATIC |
| BF-024 | Dọn sản phẩm đến hạn | Xử lý từng sản phẩm chờ xóa và giữ lại trường hợp bị chặn. | Hệ thống | Nền • lịch API hoặc khởi động | cron, product | AUTOMATED | IMPORTANT — dọn danh mục | `apps/api/src/modules/cron/cron.service.ts:24-36 — runProductPurge`<br>`apps/api/src/modules/product/product.service.ts:440-447 — purge` | VERIFIED_STATIC |
| BF-025 | Dọn ảnh sản phẩm | Thử xử lý ảnh cần dọn để giảm tệp tồn đọng. | Hệ thống | Nền • mỗi 5 phút | cron, product | AUTOMATED | MINOR — tệp phụ | `apps/api/src/modules/cron/cron.service.ts:112-112 — cron.schedule`<br>`apps/api/src/modules/product/product-image.service.ts:84-90 — runProductImageCleanup` | VERIFIED_STATIC |
| BF-026 | Thiết lập công thức pha chế | Ước tính chi phí, lưu phiên bản và chọn công thức áp dụng. | ADMIN | UI W18, W19, W21 | recipe | ADMINISTRATIVE | CRITICAL — định mức kho | `apps/web/src/features/recipes/RecipeManager.tsx:119-119 — createRecipeVersion()`<br>`apps/api/src/modules/recipe/recipe.route.ts:16-16 — productRecipeRoutes.get()`<br>`apps/web/src/pages/admin/AdminProductsPage.tsx:603-603 — RecipeManager` | VERIFIED_STATIC |
| BF-027 | Quản lý topping | Thêm, sửa hoặc gỡ lựa chọn bán kèm. | ADMIN | API-only E056 | recipe | ADMINISTRATIVE | IMPORTANT — món thêm | `apps/api/src/modules/recipe/recipe.route.ts:58-58 — toppingRoutes.post()` | VERIFIED_STATIC |
| BF-028 | Quản lý nguyên liệu | Duy trì danh sách nguyên liệu để nhập và sử dụng. | ADMIN | UI W22, W23 | ingredient | ADMINISTRATIVE | CRITICAL — dữ liệu kho | `apps/web/src/pages/admin/AdminIngredientsPage.tsx:376-376 — createIngredient()`<br>`apps/api/src/modules/ingredient/ingredient.route.ts:107-107 — ingredientRoutes.get()` | VERIFIED_STATIC |
| BF-029 | Tra cứu tồn và biến động | Kiểm tra số còn, các lô, hạn dùng và lịch sử tăng giảm. | STAFF, ADMIN | UI W22, W23, W25, W27, W28, W29 | ingredient, inventory | CORE | IMPORTANT — tra cứu kho | `apps/web/src/pages/admin/AdminInventoryTransactionsPage.tsx:68-68 — getInventoryTransactions()`<br>`apps/api/src/modules/ingredient/ingredient.route.ts:32-32 — ingredientRoutes.get()` | VERIFIED_STATIC |
| BF-030 | Nhập kho trực tiếp | Ghi tăng nguyên liệu hoặc hàng đóng gói theo quyền, ngoài màn hình nhận PO. | STAFF, ADMIN | UI W22, W27, W29 | ingredient, inventory | CORE | CRITICAL — tồn thực | `apps/web/src/pages/admin/AdminInventoryPage.tsx:395-395 — importInventory()`<br>`apps/api/src/modules/ingredient/ingredient.route.ts:145-145 — ingredientRoutes.post()`<br>`apps/web/src/pages/admin/AdminIngredientsPage.tsx:444-444 — importStock` | VERIFIED_STATIC |
| BF-031 | Đặt ngưỡng tồn | Xem gợi ý và cập nhật mốc cảnh báo thiếu hàng. | ADMIN | UI W27, W29 | inventory | ADMINISTRATIVE | CRITICAL — cảnh báo | `apps/web/src/pages/admin/AdminInventoryPage.tsx:245-245 — getThresholdSuggestion()`<br>`apps/api/src/modules/inventory/inventory.route.ts:17-17 — inventoryRoutes.get()` | VERIFIED_STATIC |
| BF-032 | Xuất dùng nội bộ | Ghi nhận nguyên liệu quán dùng ngoài đơn bán. | ADMIN | UI W23 | ingredient | CORE | CRITICAL — trừ kho | `apps/web/src/features/ingredients/IngredientOperations.tsx:49-49 — internalUse()`<br>`apps/api/src/modules/ingredient/ingredient.route.ts:86-86 — ingredientRoutes.post()` | VERIFIED_STATIC |
| BF-033 | Ghi nhận hao hụt | Trừ nguyên liệu bị bỏ để số tồn phản ánh thực tế. | STAFF, ADMIN | UI W22 | ingredient | CORE | CRITICAL — trừ kho | `apps/web/src/pages/admin/AdminIngredientsPage.tsx:492-492 — recordWaste()`<br>`apps/api/src/modules/ingredient/ingredient.route.ts:152-152 — ingredientRoutes.post()` | VERIFIED_STATIC |
| BF-034 | Xử lý sự cố nguyên liệu | Lập hồ sơ, kiểm tra và duyệt sự cố cần xử lý. | STAFF, ADMIN | UI W23 | ingredient | RECOVERY | CRITICAL — chênh lệch tồn | `apps/web/src/features/ingredients/IngredientOperations.tsx:58-58 — createIncident()`<br>`apps/api/src/modules/ingredient/ingredient.route.ts:92-92 — ingredientRoutes.post()`<br>`apps/api/src/modules/ingredient/ingredient-incident.service.ts:32-49 — approve` | VERIFIED_STATIC |
| BF-035 | Đối chiếu và sửa sổ nguyên liệu | So số tồn, đề nghị điều chỉnh, duyệt hoặc từ chối và đính chính giao dịch. | STAFF, ADMIN | UI W23 | ingredient | RECOVERY | CRITICAL — sổ kho | `apps/web/src/features/inventory/InventoryVerification.tsx:82-82 — createAdjustment()`<br>`apps/api/src/modules/ingredient/ingredient.route.ts:36-36 — ingredientRoutes.get()` | VERIFIED_STATIC |
| BF-036 | Điều chỉnh và đối chiếu tồn hàng | Xử lý chênh lệch số lượng bằng điều chỉnh hoặc đối chiếu kho. | ADMIN | UI W27, W29 | inventory | RECOVERY | CRITICAL — sổ kho | `apps/web/src/features/inventory/StockReconciliation.tsx:101-101 — reconcileStock()`<br>`apps/api/src/modules/inventory/inventory.route.ts:20-20 — inventoryRoutes.post()`<br>`apps/api/src/modules/inventory/inventory-adjustment.service.ts:29-45 — reconcileStock` | VERIFIED_STATIC |
| BF-037 | Truy xuất, cách ly hoặc thu hồi lô | Lần theo lô bị ảnh hưởng, đổi trạng thái chất lượng và giữ lịch sử. Xóa vật lý bị chặn. | ADMIN | UI W25 | ingredient | RECOVERY | CRITICAL — an toàn lô | `apps/web/src/features/inventory/LotOperations.tsx:59-59 — transitionLot()`<br>`apps/api/src/modules/ingredient/ingredient.route.ts:65-65 — ingredientRoutes.get()`<br>`apps/api/src/modules/ingredient/ingredient-lot.service.ts:47-63 — lotEvent.create`<br>`apps/api/src/modules/ingredient/ingredient-lot.service.ts:130-140 — remove` | VERIFIED_STATIC |
| BF-038 | Nhận lại nguyên liệu đã xuất | Gắn hàng trả với giao dịch gốc và ghi nhận chất lượng lúc trả. | ADMIN | UI W25 | ingredient | RECOVERY | CRITICAL — số tồn và chất lượng | `apps/web/src/features/inventory/LotOperations.tsx:55-55 — returnLot()`<br>`apps/api/src/modules/ingredient/ingredient.route.ts:76-76 — ingredientRoutes.post()`<br>`apps/api/src/modules/ingredient/ingredient-lot.service.ts:84-125 — returnStock` | VERIFIED_STATIC |
| BF-039 | Xử lý phiên kiểm kê đã có | Xem lịch sử, ghi số đếm, nộp, duyệt, từ chối hoặc mở lại để đếm lại. Không tạo phiên mới. | STAFF, ADMIN | UI W24, W27 | inventory | CORE | CRITICAL — số liệu kiểm kê | `apps/web/src/pages/admin/AdminStocktakesPage.tsx:95-95 — submit()`<br>`apps/api/src/modules/inventory/stocktake.route.ts:15-15 — stocktakeRoutes.get()`<br>`apps/api/src/modules/inventory/stocktake.route.ts:23-46 — stocktakeRoutes.post`<br>`apps/web/src/pages/admin/AdminInventoryPage.tsx:861-861 — AdminStocktakesPage` | VERIFIED_STATIC |
| BF-040 | Mô phỏng bán hàng | Xem trước phân bổ rồi ghi nghiệp vụ mô phỏng có ảnh hưởng đến kho. | ADMIN | UI W33 | simulate-sale | SUPPORTING | IMPORTANT — biến động kho | `apps/web/src/pages/admin/AdminSimulateSalePage.tsx:313-313 — simulateSale()`<br>`apps/api/src/modules/simulate-sale/simulate-sale.route.ts:9-9 — router.get()`<br>`apps/api/src/modules/simulate-sale/simulate-sale.repository.ts:825-886 — inventoryTransaction.create` | VERIFIED_STATIC |
| BF-041 | Hoàn tác mô phỏng | Tìm giao dịch chưa khôi phục và hoàn lại theo đợt hoặc từng giao dịch. | ADMIN | UI W33 | simulate-sale | RECOVERY | CRITICAL — khôi phục tồn | `apps/web/src/pages/admin/AdminSimulateSalePage.tsx:355-355 — restoreSimulationBatch()`<br>`apps/api/src/modules/simulate-sale/simulate-sale.route.ts:10-10 — router.get()` | VERIFIED_STATIC |
| BF-042 | Quản lý nhà cung cấp | Duy trì hồ sơ đối tác để dùng khi chọn nguồn hàng. | ADMIN | UI W30 | supplier | ADMINISTRATIVE | IMPORTANT — hồ sơ mua | `apps/web/src/pages/admin/AdminSuppliersPage.tsx:255-255 — createSupplier()`<br>`apps/api/src/modules/supplier/supplier.route.ts:22-22 — supplierRoutes.get()` | VERIFIED_STATIC |
| BF-043 | Quản lý nguồn cung sản phẩm | Liên kết hàng với nhà cung cấp, xem gợi ý điều khoản và lưu bằng chứng cung ứng. | ADMIN | UI W30 | supplier | ADMINISTRATIVE | IMPORTANT — chọn nguồn | `apps/web/src/features/agent/SupplierSupplyEvidencePanel.tsx:58-58 — recordSupplyEvidence()`<br>`apps/api/src/modules/supplier/supplier.route.ts:29-29 — supplierRoutes.get()`<br>`apps/web/src/pages/admin/AdminSuppliersPage.tsx:925-925 — SupplierSupplyEvidencePanel` | VERIFIED_STATIC |
| BF-044 | Thiết lập yêu cầu hạn dùng | Tra và lưu ngưỡng hạn sử dụng dự thảo cho hàng mua. | ADMIN | API-only E116 | purchase | ADMINISTRATIVE | IMPORTANT — chuẩn nhận hàng | `apps/api/src/modules/purchase/purchase.route.ts:119-119 — router.get()` | VERIFIED_STATIC |
| BF-045 | Lập và quản lý yêu cầu mua | Đưa nhu cầu bổ sung hàng vào danh sách xem xét, tra cứu hoặc xóa khi được phép. | ADMIN | UI W27, W29, W34, W35 | purchase | CORE | CRITICAL — nhu cầu mua | `apps/web/src/pages/admin/AdminPurchaseRequestsPage.tsx:231-231 — createPurchaseRequest()`<br>`apps/api/src/modules/purchase/purchase.route.ts:110-110 — router.get()`<br>`apps/api/src/modules/purchase/purchase.service.ts:836-841 — delete` | VERIFIED_STATIC |
| BF-046 | Tìm nguồn cho nhu cầu mua | Giữ yêu cầu chưa có nguồn, kiểm tra đối tác đủ điều kiện rồi gắn nhà cung cấp. | ADMIN | UI W34, W35 | purchase, supplier | CORE | IMPORTANT — nguồn hàng | `apps/web/src/pages/admin/AdminPurchaseRequestsPage.tsx:193-193 — sourcingHold()`<br>`apps/api/src/modules/purchase/purchase.route.ts:111-111 — router.post()`<br>`apps/api/src/modules/purchase/purchase-order.service.ts:1042-1058 — selectSupplier` | VERIFIED_STATIC |
| BF-047 | Gộp nhu cầu mua | Tổng hợp các yêu cầu độc lập trước khi đặt hàng. | ADMIN | UI W34 | purchase | CORE | CRITICAL — trùng nhu cầu | `apps/web/src/pages/admin/AdminPurchaseRequestsPage.tsx:103-103 — aggregate()`<br>`apps/api/src/modules/purchase/purchase.route.ts:115-115 — router.post()`<br>`apps/api/src/modules/purchase/purchase-order.service.ts:1218-1235 — aggregateIndependentDemand` | VERIFIED_STATIC |
| BF-048 | Xét duyệt yêu cầu mua | Đồng ý hoặc từ chối nhu cầu trước khi lập đơn mua. | ADMIN | UI W35 | purchase | CORE | CRITICAL — quyết định mua | `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:214-214 — approvePurchaseRequest()`<br>`apps/api/src/modules/purchase/purchase.route.ts:158-158 — router.patch()` | VERIFIED_STATIC |
| BF-049 | Lập đơn mua cho nhà cung cấp | Kiểm tra điều kiện, tạo PO hoặc gom các yêu cầu đã duyệt vào PO và tra cứu đơn. | ADMIN | UI W34, W35, W36 | purchase | CORE | CRITICAL — cam kết mua | `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:275-275 — createOrder()`<br>`apps/api/src/modules/purchase/purchase.route.ts:153-153 — router.get()`<br>`apps/api/src/modules/purchase/purchase-order.service.ts:736-752 — consolidateApprovedRequestsToOrder` | VERIFIED_STATIC |
| BF-050 | Soạn và gửi đơn mua | Xem trước, sửa người nhận, gửi từ PO nếu SMTP được bật. PR chỉ tra cứu, không gửi hoặc gửi lại trực tiếp. | ADMIN | UI W35 | purchase, email | CORE | CRITICAL — đơn gửi ra ngoài | `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:1548-1548 — sendEmail()`<br>`apps/api/src/modules/purchase/purchase.route.ts:160-160 — router.patch()`<br>`apps/api/src/modules/email/email.controller.ts:5-14 — sendEmail/retryEmail`<br>`apps/api/src/modules/purchase/purchase.service.ts:703-709 — markSent`<br>`apps/api/src/modules/purchase/purchase-order.service.ts:647-684 — sendMail`<br>`apps/api/src/modules/purchase/purchase.route.ts:44-54 — sendEmail()` | PARTIAL |
| BF-051 | Ghi nhận điều phối thử | Lưu tình huống gửi thử hoặc chưa rõ kết quả, không liên hệ nhà cung cấp. | ADMIN | API-only E142 | purchase | SUPPORTING | IMPORTANT — kiểm tra gửi | `apps/api/src/modules/purchase/purchase.route.ts:60-60 — purchaseOrderRoutes.post()`<br>`apps/api/src/modules/purchase/purchase-order.service.ts:950-976 — dispatch` | VERIFIED_STATIC |
| BF-052 | Ghi nhận phản hồi đơn mua | Nhập bằng chứng đối tác xác nhận hoặc từ chối đơn, không tự xác thực đối tác. | ADMIN | UI W34, W35 | purchase | CORE | CRITICAL — cam kết mua | `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:369-369 — decision()`<br>`apps/api/src/modules/purchase/purchase.route.ts:64-64 — purchaseOrderRoutes.post()`<br>`apps/api/src/modules/purchase/purchase-order.service.ts:986-1035 — confirm/reject` | VERIFIED_STATIC |
| BF-053 | Xử lý hủy đơn mua | Hủy khi được phép hoặc ghi yêu cầu hủy và chứng cứ phản hồi, không mặc định nghĩa vụ đã hết. | ADMIN | UI W34 | purchase | RECOVERY | CRITICAL — nghĩa vụ mua | `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:371-371 — cancellation()`<br>`apps/api/src/modules/purchase/purchase.route.ts:72-72 — purchaseOrderRoutes.post()`<br>`apps/api/src/modules/purchase/purchase-order.service.ts:1108-1146 — requestCancellation/recordCancellationResolution` | VERIFIED_STATIC |
| BF-054 | Nhận hàng mua | Đối chiếu hàng thực nhận theo PO hoặc nhận theo PR đủ điều kiện, ghi nhập kho. | STAFF, ADMIN | UI W34, W35 | purchase | CORE | CRITICAL — nhập kho | `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:307-307 — receipt()`<br>`apps/api/src/modules/purchase/purchase.route.ts:161-161 — router.patch()`<br>`apps/api/src/modules/purchase/purchase.service.ts:712-759 — receive`<br>`apps/api/src/modules/purchase/purchase-order.service.ts:1326-1350 — receive` | VERIFIED_STATIC |
| BF-055 | Xử lý giao hàng sai lệch | Ghi sai lệch, đề nghị sửa đổi khi giao vượt. Đề nghị chưa phải phê duyệt nhập thêm. | STAFF, ADMIN | UI W34 | purchase | RECOVERY | CRITICAL — số thực nhận | `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:410-410 — discrepancy()`<br>`apps/api/src/modules/purchase/purchase.route.ts:90-90 — purchaseOrderRoutes.post()`<br>`apps/api/src/modules/purchase/purchase-order.service.ts:1157-1182 — requestOverdeliveryAmendment` | PARTIAL |
| BF-056 | Trả hàng nhà cung cấp | Lập bút toán trả hàng, chưa đồng nghĩa đã tất toán. | ADMIN | UI W34 | purchase | RECOVERY | CRITICAL — hàng và công nợ | `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:421-421 — supplierReturn()`<br>`apps/api/src/modules/purchase/purchase.route.ts:101-101 — purchaseOrderRoutes.post()`<br>`apps/api/src/modules/purchase/purchase-order.service.ts:1425-1448 — returnToSupplier` | VERIFIED_STATIC |
| BF-057 | Đối chiếu hóa đơn mua | So hóa đơn với chứng từ mua, tách khỏi ghi nhận thanh toán. | ADMIN | UI W34 | purchase | CORE | CRITICAL — giá trị hóa đơn | `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:321-321 — invoice()`<br>`apps/api/src/modules/purchase/purchase.route.ts:105-105 — purchaseOrderRoutes.post()`<br>`apps/api/src/modules/purchase/purchase-order.service.ts:1492-1509 — reconcileInvoice` | VERIFIED_STATIC |
| BF-058 | Ghi thanh toán và đóng yêu cầu mua | Ghi khoản đã trả sau nhận hàng hoặc hoàn tất yêu cầu đã nhận. Đây là hai thao tác riêng. | ADMIN | UI W35 | purchase | CORE | CRITICAL — khoản phải trả | `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:397-397 — markPurchaseRequestPaid()`<br>`apps/api/src/modules/purchase/purchase.route.ts:162-162 — router.post()`<br>`apps/api/src/modules/purchase/purchase.service.ts:816-834 — markPaid/complete` | VERIFIED_STATIC |
| BF-059 | Quản lý hộp thư đặt hàng | Kiểm tra, kích hoạt, đổi thông tin xác thực và xem lịch sử tài khoản gửi. | ADMIN | UI W42 | email-account | ADMINISTRATIVE | CRITICAL — quyền gửi thư | `apps/web/src/features/email-account/PurchaseOrderEmailAccountPanel.tsx:135-135 — verify()`<br>`apps/api/src/modules/email-account/email-account.route.ts:21-21 — router.get()`<br>`apps/web/src/pages/admin/AdminSystemSettingsPage.tsx:536-536 — PurchaseOrderEmailAccountPanel` | VERIFIED_STATIC |
| BF-060 | Cấu hình vận hành | Tra và thay đổi giá trị thiết lập hệ thống. | ADMIN | UI W42 | system-setting | ADMINISTRATIVE | CRITICAL — cấu hình dùng chung | `apps/web/src/pages/admin/AdminSystemSettingsPage.tsx:244-244 — updateSetting()`<br>`apps/api/src/modules/system-setting/system-setting.route.ts:11-11 — router.get()` | VERIFIED_STATIC |
| BF-061 | Xem tình hình kinh doanh | Nhân viên xem tóm tắt, quản trị xem tài chính, sản phẩm, tồn, xu hướng và nhận định. | STAFF, ADMIN | UI W17 | dashboard | SUPPORTING | IMPORTANT — giám sát | `apps/web/src/pages/admin/AdminDashboardPage.tsx:126-126 — useDashboardAnalytics()`<br>`apps/api/src/modules/dashboard/dashboard.route.ts:19-19 — router.get()`<br>`apps/web/src/pages/admin/AdminDashboardPage.tsx:25-28 — useStaffDashboard` | VERIFIED_STATIC |
| BF-062 | Theo dõi thông báo | Gom tin tồn thấp, đề nghị mua, đơn bán và nhật ký để mở mục cần xử lý. | STAFF, ADMIN | UI W43 | inventory, order, agent, purchase | SUPPORTING | MINOR — lối tắt tra cứu | `apps/web/src/pages/admin/AdminNotificationsPage.tsx:56-56 — getLowStock()`<br>`apps/web/src/pages/admin/AdminNotificationsPage.tsx:51-59 — getOrders` | VERIFIED_STATIC |
| BF-063 | Quét kho theo yêu cầu | Yêu cầu agent kiểm tra tồn tại thời điểm vận hành. | ADMIN | UI W22 | agent, apps/agent | SUPPORTING | IMPORTANT — phát hiện thiếu | `apps/web/src/pages/admin/AdminIngredientsPage.tsx:183-183 — scanInventory()`<br>`apps/api/src/modules/agent/agent.route.ts:392-392 — router.post()` | VERIFIED_STATIC |
| BF-064 | Giám sát tồn định kỳ | Quét theo lịch hoặc chạy một lần bằng worker. API có nhánh quét khi khởi động. | Hệ thống | Nền • lịch, CLI hoặc API khởi động | cron, apps/agent | AUTOMATED | IMPORTANT — giám sát định kỳ | `apps/api/src/modules/cron/cron.service.ts:114-118 — runInventoryScan`<br>`apps/agent/src/worker.ts:27-51 — runScan/initInventoryScanJob`<br>`apps/agent/src/jobs/inventory-scan.job.ts:10-44 — cron.schedule`<br>`apps/agent/src/services/agent.service.ts:2289-2305 — runScan` | VERIFIED_STATIC |
| BF-065 | Đánh giá lại tồn sau biến động | Đọc phạm vi sự kiện đã xác thực để phân tích phần kho vừa thay đổi. | Hệ thống | Tự động • sự kiện kho | apps/agent | AUTOMATED | IMPORTANT — phát hiện rủi ro | `apps/agent/src/server.ts:102-102 — handleRequest()`<br>`apps/agent/src/services/restricted-analysis.ts:399-405 — runCommittedBusinessEvent`<br>`apps/api/src/modules/inventory/inventory.service.ts:513-513 — scanCommittedBusinessEvent()` | VERIFIED_STATIC |
| BF-066 | Khôi phục cảnh báo tồn | Tìm cảnh báo còn chờ khi khởi động và theo chu kỳ để xử lý lại nếu cấu hình cho phép. | Hệ thống | Nền • khởi động và định kỳ | apps/agent | RECOVERY | IMPORTANT — duy trì cảnh báo | `apps/agent/src/server.ts:363-375 — recoverAlerts`<br>`apps/agent/src/services/restricted-analysis.ts:502-542 — recoverPendingInventoryAlerts` | PARTIAL |
| BF-067 | Phân tích nguy cơ thiếu hàng | Xem phân tích hàng đóng gói hoặc pha chế, đối chiếu tồn với nhu cầu và nguồn cung. | ADMIN | UI W27 | agent, apps/agent | SUPPORTING | IMPORTANT — kế hoạch mua | `apps/web/src/features/inventory/InventoryAnalysisPanel.tsx:1064-1064 — startInventoryAnalysis()`<br>`apps/api/src/modules/agent/agent.route.ts:229-229 — router.get()`<br>`apps/api/src/modules/agent/agent.route.ts:346-368 — startInventoryAnalysisViaAgentService` | VERIFIED_STATIC |
| BF-068 | Thử lại phân tích kho | Chạy lại phần lỗi của phiên phân tích thay vì bỏ toàn bộ kết quả. | ADMIN | UI W27 | agent, apps/agent | RECOVERY | IMPORTANT — kết quả phân tích | `apps/web/src/features/inventory/InventoryAnalysisPanel.tsx:1085-1085 — retryFailedInventoryAnalysis()`<br>`apps/api/src/modules/agent/agent.route.ts:370-370 — router.post()` | VERIFIED_STATIC |
| BF-069 | Xin gợi ý nhập bổ sung | Sinh và tra lại khuyến nghị mua theo sản phẩm hoặc nguyên liệu. | ADMIN | API-only E028 | agent, apps/agent | SUPPORTING | IMPORTANT — kế hoạch mua | `apps/api/src/modules/agent/agent.route.ts:393-393 — router.post()`<br>`apps/agent/src/services/agent.service.ts:2169-2229 — recommendReorder/getRecommendations` | VERIFIED_STATIC |
| BF-070 | Chuyển khuyến nghị thành yêu cầu mua | Dùng đề xuất trong nhật ký để khởi tạo nhu cầu mua, ngăn chuyển lại kết quả đã dùng. | ADMIN | API-only E030 | agent, apps/agent | CORE | CRITICAL — phát sinh PR | `apps/api/src/modules/agent/agent.route.ts:395-395 — router.post()`<br>`apps/agent/src/services/agent.service.ts:2258-2285 — createPurchaseRequestFromRecommendation` | VERIFIED_STATIC |
| BF-071 | Lập phương án mua bằng agent | Chạy phiên đề xuất và theo dõi kết quả tổng hợp dựa trên nhu cầu kho. | ADMIN | UI W34 | agent, apps/agent | CORE | IMPORTANT — kế hoạch mua | `apps/web/src/features/agent/AgentPurchaseScanPanel.tsx:136-136 — proposePurchases()`<br>`apps/api/src/modules/agent/agent.route.ts:84-84 — router.post()`<br>`apps/agent/src/services/agent.service.ts:857-895 — createPending` | VERIFIED_STATIC |
| BF-072 | Khôi phục phiên đề xuất mua | Thử lại mặt hàng lỗi kỹ thuật hoặc loại chúng để tiếp tục tổng hợp phần còn lại. | ADMIN | UI W34 | agent, apps/agent | RECOVERY | CRITICAL — phạm vi mua | `apps/web/src/features/agent/AgentPurchaseScanPanel.tsx:173-173 — retryFailedPurchaseScan()`<br>`apps/api/src/modules/agent/agent.route.ts:386-386 — router.post()`<br>`apps/api/src/modules/agent/agent.route.ts:386-390 — router.post` | VERIFIED_STATIC |
| BF-073 | Tạo yêu cầu chờ duyệt từ phân tích | Chuyển phương án đủ bằng chứng thành yêu cầu chờ duyệt khi được bật, không tự đặt hàng. | Hệ thống | Tự động • gọi API nội bộ | agent | AUTOMATED | CRITICAL — phát sinh PR | `apps/api/src/modules/agent/agent.route.ts:99-99 — router.post()`<br>`apps/api/src/modules/agent/agent.route.ts:99-141 — createUnifiedPurchaseRequests`<br>`apps/api/src/modules/agent/agent.route.ts:165-196 — createAutomaticPurchaseDraft` | PARTIAL |
| BF-074 | Kiểm soát phiên bản đề xuất mua | Lưu hoặc sửa đề xuất, duyệt đúng phiên bản hay từ chối, yêu cầu thực thi bản được duyệt. | ADMIN | API-only E034 | agent, apps/agent | CORE | CRITICAL — quyền thực thi | `apps/api/src/modules/agent/agent.route.ts:434-434 — router.get()`<br>`apps/api/src/modules/agent/purchase-proposal.service.ts:284-338 — execute` | PARTIAL |
| BF-075 | Xem xét phương án mua theo từng bước | Xem hồ sơ và rủi ro của phiên mua, quyết định trên phương án đã xem. | ADMIN | UI W37 | agent, apps/agent | CORE | CRITICAL — quyết định mua | `apps/web/src/features/agent/GraphPurchasingPanel.tsx:162-162 — decide()`<br>`apps/api/src/modules/agent/graph-purchasing-admin.ts:142-142 — router.get()`<br>`apps/api/src/modules/agent/graph-purchasing-admin.ts:246-260 — decide` | PARTIAL |
| BF-076 | Tiếp tục phiên mua đang chờ | Định kỳ thử tiếp tục quy trình mua với phạm vi đã lưu. | Hệ thống | Nền • khi mở API và mỗi 10 giây | apps/agent, agent | AUTOMATED | CRITICAL — tiếp tục quyết định | `apps/agent/src/server.ts:246-246 — handleRequest()`<br>`apps/api/src/modules/agent/graph-purchasing-admin.ts:273-305 — tick`<br>`apps/api/src/index.ts:102-102 — startGraphPurchasingContinuations()` | PARTIAL |
| BF-077 | Tra cứu hoạt động agent | Đọc nhật ký, lần chạy và tóm tắt để biết agent đã xử lý gì. | ADMIN | UI W37, W38, W39 | agent, apps/agent | SUPPORTING | IMPORTANT — truy vết | `apps/web/src/pages/admin/AdminAgentLogsPage.tsx:537-537 — getAgentLogsResponse()`<br>`apps/api/src/modules/agent/agent.route.ts:379-379 — router.get()`<br>`apps/web/src/features/agent/AgentTechnicalPanel.tsx:50-50 — runSummary` | VERIFIED_STATIC |
| BF-078 | Kiểm chứng lần chạy agent | Yêu cầu kiểm chứng cho nguyên liệu và nhận trạng thái bằng chứng hoặc lý do chưa chạy. | ADMIN | API-only E207 | agent, apps/agent | SUPPORTING | IMPORTANT — xác minh kết quả | `apps/api/src/modules/agent/agent-frontend-summary.route.ts:835-835 — router.post()`<br>`apps/api/src/modules/agent/agent-frontend-summary.route.ts:835-843 — startWorkflowVerificationViaAgentService` | PARTIAL |
| BF-079 | Lập đơn tại quán | Nhân sự nhập món và chọn cách thu tiền trên màn hình quản lý đơn. | STAFF, ADMIN | UI W31 | order | CORE | CRITICAL — đơn và doanh thu | `apps/web/src/features/sales/SalesCreateOrder.tsx:230-230 — submitSalesOrder()`<br>`apps/api/src/modules/order/order.route.ts:22-22 — router.post()`<br>`apps/web/src/pages/admin/AdminOrdersPage.tsx:212-212 — SalesCreateOrder` | VERIFIED_STATIC |
| BF-080 | Tìm lại đơn chưa rõ kết quả | Giữ mã yêu cầu khi gửi gặp gián đoạn và tra lại đơn trước khi gửi tiếp. | STAFF, ADMIN | UI W31 | order | RECOVERY | CRITICAL — nguy cơ trùng đơn | `apps/web/src/features/sales/SalesCreateOrder.tsx:230-230 — submitSalesOrder()`<br>`apps/api/src/modules/order/order.route.ts:24-24 — router.get()`<br>`apps/web/src/features/sales/salesFeedback.ts:90-113 — submitSalesOrder` | VERIFIED_STATIC |
| BF-081 | Giữ và giải phóng hàng cho đơn | Giữ hàng khi tạo đơn, trừ phần đã giữ khi chuyển sang chuẩn bị hoặc nhả phần giữ khi hủy hợp lệ. | Hệ thống | Tự động • tạo hoặc đổi trạng thái đơn | order, inventory | AUTOMATED | CRITICAL — khả dụng kho | `apps/api/src/modules/order/order.route.ts:22-22 — router.post()`<br>`apps/api/src/modules/order/order.repository.ts:809-880 — RESERVE`<br>`apps/api/src/modules/order/order.repository.ts:1014-1018 — shouldFinalizeStock`<br>`apps/api/src/modules/order/order.repository.ts:1130-1132 — consumeReservedOrder/releaseReservedOrder` | VERIFIED_STATIC |
| BF-082 | Ngắt phiên không còn hợp lệ | Khi phát hiện phiên hết hạn hoặc tài khoản bị vô hiệu hóa, xóa thông tin đăng nhập tại trình duyệt. | Hệ thống | Tự động • xác minh phiên | auth | AUTOMATED | CRITICAL — bảo mật phiên | `apps/api/src/modules/auth/auth.routes.ts:16-16 — router.get()`<br>`apps/web/src/contexts/AuthProvider.tsx:58-76 — finish`<br>`apps/web/src/contexts/AuthProvider.tsx:118-123 — addEventListener`<br>`apps/web/src/contexts/AuthProvider.tsx:24-31 — finish()` | VERIFIED_STATIC |
| BF-083 | Xử lý khoản thu khi đơn bị hủy | Đánh dấu khoản đã thu cần hoàn và đóng lần trả tiền còn chờ, không tự chuyển tiền hoàn. | Hệ thống | Tự động • hủy đơn | order, payment | AUTOMATED | CRITICAL — tiền hoàn | `apps/api/src/modules/order/order.route.ts:58-58 — router.patch()`<br>`apps/api/src/modules/order/order.repository.ts:1101-1122 — payment.updateMany` | VERIFIED_STATIC |

## Lịch sử quyết định sau Phase 2

Phiên bản gốc có 83 ID, CORE 25 và RECOVERY 20. Sau [Preflight](phase3_preflight.md), giữ đủ 83 ID, dự kiến 81 tài liệu. 55 quyết định KEEP giữ nguyên, 24 ID ngoài phạm vi preflight không thay đổi. Không điều chỉnh mức độ hoặc trạng thái xác minh. 9 PARTIAL và U01–U08 ở phần C tiếp tục có hiệu lực.

| Flow ID | Thay đổi đã duyệt | Căn cứ |
|---|---|---|
| BF-033 | RECOVERY → CORE, vẫn CRITICAL | Xuất hao hụt có lý do và giảm tồn tại `apps/api/src/modules/ingredient/ingredient.service.ts:526-596 — recordWaste()`. |
| BF-039 | RECOVERY → CORE, vẫn CRITICAL | Kiểm kê có quyết định điều chỉnh tồn tại `apps/api/src/modules/inventory/stocktake.service.ts:267-330 — approve()`. Mở lại là nhánh riêng. Không khôi phục đường tạo đã trả 410. |
| BF-080 | Giữ RECOVERY, dùng [mục riêng trong BF-079](../business-flow/flows/BF-079-lap-don-tai-quan.md#bf-080) | Tra lại theo mã là nhánh của `apps/web/src/features/sales/salesFeedback.ts:90-118 — submitSalesOrder()`. |
| BF-083 | Giữ AUTOMATED, dùng [mục riêng trong BF-012](../business-flow/flows/BF-012-xu-ly-don.md#bf-083) | `apps/api/src/modules/order/order.repository.ts:1100-1128 — updateStatus()` xử lý tiền lúc hủy. Phạm vi truy vết riêng còn có duyệt hủy và IPN muộn. |

[Bảng truy vết Phase 3](phase3_traceability.md) giữ dòng riêng cho từng ID.

## A. Quan hệ giữa các nghiệp vụ

Các dòng thể hiện phụ thuộc hoặc dữ liệu chung. Không phải mọi cặp đều nối tiếp bắt buộc.

| Flow ID | Nghiệp vụ liên quan | Quan hệ | Evidence |
|---|---|---|---|
| BF-002 | BF-003, BF-082 | Đăng xuất chủ động và phát hiện phiên mất hiệu lực cùng dọn phiên trình duyệt. | `apps/web/src/contexts/AuthProvider.tsx:24-31 — finish()` |
| BF-010 | BF-079, BF-081 | Hai kênh tạo đơn dùng chung nghiệp vụ giữ tồn. | `apps/api/src/modules/order/order.repository.ts:809-880 — RESERVE` |
| BF-012 | BF-081 | Chuyển sang chuẩn bị quyết định thời điểm trừ phần hàng đã giữ. | `apps/api/src/modules/order/order.repository.ts:1014-1018 — shouldFinalizeStock` |
| BF-013 | BF-083 | Hủy đơn dẫn đến rà soát các khoản đã thu hoặc đang chờ. | `apps/api/src/modules/order/order.repository.ts:1101-1122 — payment.updateMany` |
| BF-018 | BF-083 | Ghi hoàn thủ công kiểm tra dấu hiệu cần hoàn do hủy. | `apps/api/src/modules/payment/payment.service.ts:171-191 — markPaymentRefunded` |
| BF-019 | BF-015, BF-083 | Hết hạn giao dịch và xét hủy đơn chưa trả là hai bước riêng. | `apps/api/src/modules/cron/cron.service.ts:60-69 — runPaymentExpiration` |
| BF-022 | BF-023, BF-024 | Có thể khôi phục khi còn bản ghi. Xóa hẳn theo hạn được kiểm tra lại. | `apps/api/src/modules/product/product.service.ts:440-447 — purge` |
| BF-037 | BF-038 | Truy xuất bao gồm lô nguồn lẫn lô nhận lại. | `apps/api/src/modules/ingredient/ingredient-lot.service.ts:73-79 — lotReturn.findMany()` |
| BF-039 | BF-065 | Duyệt phiên có thể phát sự kiện kiểm kê. | `apps/api/src/modules/inventory/stocktake.service.ts:343-343 — scanCommittedBusinessEvent()` |
| BF-045 | BF-047 | Chứng từ đã tham gia tổng hợp bị hạn chế xóa. | `apps/api/src/modules/purchase/purchase.service.ts:836-841 — delete` |
| BF-049 | BF-048 | Có nhánh gom các yêu cầu đã duyệt để lập PO. | `apps/api/src/modules/purchase/purchase-order.service.ts:736-752 — consolidateApprovedRequestsToOrder` |
| BF-050 | BF-059 | Kênh gửi dùng cấu hình người gửi và kiểm tra điều kiện gửi. | `apps/api/src/modules/email/email.service.ts:423-435 — resolvePurchaseOrderSender()` |
| BF-052 | BF-050 | Phản hồi thủ công có thể ghi cho PO đã nộp SMTP hoặc có kết quả gửi chưa rõ. | `apps/api/src/modules/purchase/purchase-order.service.ts:986-998 — confirm()` |
| BF-054 | BF-058 | Ghi trả tiền hoặc đóng yêu cầu đòi hỏi trạng thái nhận hàng phù hợp. | `apps/api/src/modules/purchase/purchase.service.ts:816-834 — markPaid/complete` |
| BF-054 | BF-065 | Nhận theo PR phát sự kiện sau khi ghi nhận. | `apps/api/src/modules/purchase/purchase.service.ts:805-805 — scanCommittedBusinessEvent()` |
| BF-062 | BF-029, BF-045, BF-077, BF-012 | Màn hình tổng hợp đọc nhiều nguồn, giới hạn theo vai trò. | `apps/web/src/pages/admin/AdminNotificationsPage.tsx:51-59 — getOrders` |
| BF-065 | BF-030, BF-036 | Nhập hoặc điều chỉnh hàng có thể kích hoạt phân tích. | `apps/api/src/modules/inventory/inventory.service.ts:513-579 — scanCommittedBusinessEvent()` |
| BF-066 | BF-065 | Dùng lại cơ chế phân tích theo phạm vi cho cảnh báo tồn chưa xử lý. | `apps/agent/src/services/restricted-analysis.ts:502-542 — recoverPendingInventoryAlerts` |
| BF-068 | BF-067 | Yêu cầu thử lại mang định danh phiên phân tích. | `apps/api/src/modules/agent/agent.route.ts:370-370 — router.post()` |
| BF-070 | BF-069 | Đọc lại nhật ký đề xuất trước khi chuyển sang nhu cầu mua. | `apps/agent/src/services/agent.service.ts:2258-2285 — createPurchaseRequestFromRecommendation` |
| BF-071 | BF-072 | Phiên đề xuất cho phép thử lại hoặc loại phần lỗi. | `apps/api/src/modules/agent/agent.route.ts:386-390 — router.post` |
| BF-073 | BF-064, BF-065 | Khi có đủ điều kiện, phân tích theo phạm vi có nhánh lập phương án mua. | `apps/agent/src/services/restricted-analysis.ts:313-319 — runPendingPurchaseBatch()` |
| BF-074 | BF-045 | Thực thi đề xuất đã duyệt có nhánh tạo PR. | `apps/api/src/modules/agent/purchase-proposal.service.ts:284-338 — execute` |
| BF-075 | BF-074 | Quyết định trong giao diện từng bước sử dụng cùng dịch vụ duyệt phiên bản. | `apps/api/src/modules/agent/graph-purchasing-admin.ts:246-260 — decide` |
| BF-076 | BF-075 | Sau quyết định, bộ xử lý nền có thể tiếp tục phiên. | `apps/api/src/modules/agent/graph-purchasing-admin.ts:273-305 — tick` |
| BF-079 | BF-080 | Đơn tại quán dùng lại mã yêu cầu khi chưa biết kết quả. | `apps/web/src/features/sales/salesFeedback.ts:90-113 — submitSalesOrder` |
| BF-081 | BF-065 | Tiêu hao khi chuẩn bị món có thể kích hoạt phân tích. | `apps/api/src/modules/order/order.repository.ts:1151-1153 — scanCommittedBusinessEvent()` |

## B. Đối chiếu phạm vi

Đếm theo đăng ký của Phase 1, kể cả chuyển hướng, hai máy chủ có health riêng và đường dẫn phát sinh trong vòng lặp. Đã đối chiếu nghĩa là đã phân loại vai trò, không phải đã kiểm thử. Đếm lịch theo nhiệm vụ có mục đích riêng, không tách heartbeat, khóa, timer phụ hay lần chạy đầu. Tích hợp đếm theo ranh giới kỹ thuật của Phase 1, hai dạng gọi mô hình tính chung một nhóm.

| Thành phần Phase 1 | Tổng số | Đã đối chiếu | Chưa đối chiếu | Lý do |
|---|---:|---:|---:|---|
| Module API | 18 | 18 | 0 | Dịch vụ agent riêng ở bảng G |
| Route web | 44 | 44 | 0 | Gồm layout, index và các chuyển hướng |
| Endpoint Express | 220 | 220 | 0 | 219 gắn theo mục tiêu hoặc giới hạn, 1 health |
| Endpoint Agent | 20 | 20 | 0 | 19 phục vụ luồng, 1 health |
| Tác vụ nền | 8 | 8 | 0 | 4 phía API, 4 phía agent |
| Tích hợp Phase 1 | 6 | 6 | 0 | Không gọi hệ thống ngoài. Cloudinary bổ sung ngoài mẫu số |

### Module và mục tiêu

| Module | Flow ID |
|---|---|
| agent | BF-062, BF-063, BF-067, BF-068, BF-069, BF-070, BF-071, BF-072, BF-073, BF-074, BF-075, BF-076, BF-077, BF-078 |
| apps/agent | BF-063, BF-064, BF-065, BF-066, BF-067, BF-068, BF-069, BF-070, BF-071, BF-072, BF-074, BF-075, BF-076, BF-077, BF-078 |
| auth | BF-001, BF-002, BF-003, BF-004, BF-005, BF-006, BF-082 |
| category | BF-008, BF-020 |
| cron | BF-019, BF-024, BF-025, BF-064 |
| dashboard | BF-061 |
| email | BF-050 |
| email-account | BF-059 |
| ingredient | BF-028, BF-029, BF-030, BF-032, BF-033, BF-034, BF-035, BF-037, BF-038 |
| inventory | BF-029, BF-030, BF-031, BF-036, BF-039, BF-062, BF-081 |
| order | BF-010, BF-011, BF-012, BF-013, BF-014, BF-019, BF-062, BF-079, BF-080, BF-081, BF-083 |
| payment | BF-014, BF-015, BF-016, BF-017, BF-018, BF-019, BF-083 |
| product | BF-008, BF-021, BF-022, BF-023, BF-024, BF-025 |
| purchase | BF-044, BF-045, BF-046, BF-047, BF-048, BF-049, BF-050, BF-051, BF-052, BF-053, BF-054, BF-055, BF-056, BF-057, BF-058, BF-062 |
| recipe | BF-008, BF-026, BF-027 |
| simulate-sale | BF-040, BF-041 |
| supplier | BF-042, BF-043, BF-046 |
| system-setting | BF-060 |
| user | BF-007 |
| web/cart | BF-009 |

### Điểm vào web

Bằng chứng tại `apps/web/src/routes/AppRoutes.tsx` — AppRoutes(). Dòng ghi bên cạnh URL. BF trên route chuyển hướng chỉ đích nghiệp vụ, không cộng lần hai.

| Mã | URL | Dòng | Flow ID hoặc vai trò |
|---|---|---|---|
| W01 | `/` | 77 | Layout khách, phiên |
| W02 | `/` | 78 | BF-008 |
| W03 | `/login` | 79 | BF-002 |
| W04 | `/register` | 80 | BF-001, BF-002 |
| W05 | `/forgot-password` | 81 | BF-004 |
| W06 | `/reset-password` | 82 | BF-004 |
| W07 | `/products` | 83 | BF-008 |
| W08 | `/products/:id` | 84 | BF-008, BF-009 |
| W09 | `/cart` | 85 | BF-009 |
| W10 | `/checkout` | 88 | BF-010, BF-015 |
| W11 | `/payment/result` | 96 | BF-015 |
| W12 | `/my-orders` | 104 | BF-011, BF-015 |
| W13 | `/change-password` | 112 | BF-006 |
| W14 | `/profile` | 120 | BF-005 |
| W15 | `/admin` | 131 | Layout quản trị, phiên |
| W16 | `/admin` | 140 | Chuyển đến BF-061 |
| W17 | `/admin/dashboard` | 141 | BF-061 |
| W18 | `/admin/products` | 142 | BF-021, BF-022, BF-023, BF-026 |
| W19 | `/admin/recipes` | 143 | BF-026 |
| W20 | `/admin/products/create` | 144 | BF-021 |
| W21 | `/admin/products/:id/edit` | 145 | BF-021, BF-026 |
| W22 | `/admin/ingredients` | 146 | BF-028, BF-029, BF-030, BF-033, BF-063 |
| W23 | `/admin/ingredients/:id` | 147 | BF-028, BF-029, BF-032, BF-034, BF-035 |
| W24 | `/admin/stocktakes` | 148 | BF-039 |
| W25 | `/admin/ingredient-batches` | 150 | BF-029, BF-037, BF-038 |
| W26 | `/admin/categories` | 155 | BF-020 |
| W27 | `/admin/inventory` | 156 | BF-029, BF-030, BF-031, BF-036, BF-039, BF-045, BF-067, BF-068 |
| W28 | `/admin/inventory/transactions` | 157 | BF-029 |
| W29 | `/admin/inventory/:inventoryId` | 158 | BF-029, BF-030, BF-031, BF-036, BF-045 |
| W30 | `/admin/suppliers` | 159 | BF-042, BF-043 |
| W31 | `/admin/orders` | 160 | BF-012, BF-079, BF-080 |
| W32 | `/admin/orders/:id` | 161 | BF-012, BF-013, BF-014, BF-018 |
| W33 | `/admin/simulate-sale` | 162 | BF-040, BF-041 |
| W34 | `/admin/purchase-requests` | 163 | BF-045, BF-046, BF-047, BF-049, BF-052, BF-053, BF-054, BF-055, BF-056, BF-057, BF-071, BF-072 |
| W35 | `/admin/purchase-requests/:id` | 164 | BF-045, BF-046, BF-048, BF-049, BF-050, BF-052, BF-054, BF-058 |
| W36 | `/admin/purchasing` | 165 | BF-049 |
| W37 | `/admin/agent-logs` | 166 | BF-075, BF-077 |
| W38 | `/admin/agent` | 167 | BF-077 |
| W39 | `/admin/agent/*` | 168 | BF-077 |
| W40 | `/admin/users` | 169 | BF-007 |
| W41 | `/admin/change-password` | 170 | BF-006 |
| W42 | `/admin/system-settings` | 171 | BF-059, BF-060 |
| W43 | `/admin/notifications` | 172 | BF-062 |
| W44 | `/*` | 176 | Đường dẫn khác quay về trang chủ BF-008 |

### Express

| Mã | Điểm vào | Flow ID hoặc giới hạn | Evidence |
|---|---|---|---|
| E001 | `POST /api/auth/register` | BF-001 | `apps/api/src/modules/auth/auth.routes.ts:11-11 — router.post()` |
| E002 | `POST /api/auth/login` | BF-002 | `apps/api/src/modules/auth/auth.routes.ts:12-12 — router.post()` |
| E003 | `POST /api/auth/google` | BF-002 | `apps/api/src/modules/auth/auth.routes.ts:13-13 — router.post()` |
| E004 | `POST /api/auth/forgot-password` | BF-004 | `apps/api/src/modules/auth/auth.routes.ts:14-14 — router.post()` |
| E005 | `POST /api/auth/reset-password` | BF-004 | `apps/api/src/modules/auth/auth.routes.ts:15-15 — router.post()` |
| E006 | `GET /api/auth/me` | BF-002, BF-082 | `apps/api/src/modules/auth/auth.routes.ts:16-16 — router.get()` |
| E007 | `PATCH /api/auth/profile` | BF-005 | `apps/api/src/modules/auth/auth.routes.ts:17-17 — router.patch()` |
| E008 | `PATCH /api/auth/change-password` | BF-006 | `apps/api/src/modules/auth/auth.routes.ts:18-18 — router.patch()` |
| E009 | `POST /api/agent/internal/unified-purchase-plan` | BF-071 | `apps/api/src/modules/agent/agent.route.ts:84-84 — router.post()` |
| E010 | `POST /api/agent/internal/unified-purchase-requests` | BF-073 | `apps/api/src/modules/agent/agent.route.ts:99-99 — router.post()` |
| E011 | `GET /api/agent/internal/purchase-draft-plan/:itemType/:itemId` | BF-071 | `apps/api/src/modules/agent/agent.route.ts:150-150 — router.get()` |
| E012 | `POST /api/agent/internal/pending-purchase-requests` | BF-073 | `apps/api/src/modules/agent/agent.route.ts:165-165 — router.post()` |
| E013 | `GET /api/agent/internal/products/:productId/inventory-evidence` | BF-067 | `apps/api/src/modules/agent/agent.route.ts:229-229 — router.get()` |
| E014 | `GET /api/agent/internal/ingredients/:ingredientId/open-purchase-requests` | BF-067 | `apps/api/src/modules/agent/agent.route.ts:296-296 — router.get()` |
| E015 | `GET /api/agent/internal/ingredients/:ingredientId/reconcile-purchase-demand` | BF-067 | `apps/api/src/modules/agent/agent.route.ts:304-304 — router.get()` |
| E016 | `GET /api/agent/internal/inventory-analysis/packaged/snapshot` | BF-067 | `apps/api/src/modules/agent/agent.route.ts:326-326 — router.get()` |
| E017 | `GET /api/agent/internal/inventory-analysis/prepared/snapshot` | BF-067 | `apps/api/src/modules/agent/agent.route.ts:335-335 — router.get()` |
| E018 | `POST /api/agent/inventory-analysis/packaged` | BF-067 | `apps/api/src/modules/agent/agent.route.ts:346-346 — router.post()` |
| E019 | `POST /api/agent/inventory-analysis/prepared` | BF-067 | `apps/api/src/modules/agent/agent.route.ts:352-352 — router.post()` |
| E020 | `GET /api/agent/inventory-analysis/status` | BF-067 | `apps/api/src/modules/agent/agent.route.ts:358-358 — router.get()` |
| E021 | `POST /api/agent/inventory-analysis/:sessionId/retry-failed` | BF-068 | `apps/api/src/modules/agent/agent.route.ts:370-370 — router.post()` |
| E022 | `GET /api/agent/logs` | BF-077 | `apps/api/src/modules/agent/agent.route.ts:379-379 — router.get()` |
| E023 | `GET /api/agent/ai-purchase-proposal` | BF-071 | `apps/api/src/modules/agent/agent.route.ts:380-380 — router.get()` |
| E024 | `POST /api/agent/ai-purchase-proposal` | BF-071 | `apps/api/src/modules/agent/agent.route.ts:383-383 — router.post()` |
| E025 | `POST /api/agent/ai-purchase-proposal/:sessionId/retry-failed` | BF-072 | `apps/api/src/modules/agent/agent.route.ts:386-386 — router.post()` |
| E026 | `POST /api/agent/ai-purchase-proposal/:sessionId/exclude-failed` | BF-072 | `apps/api/src/modules/agent/agent.route.ts:389-389 — router.post()` |
| E027 | `POST /api/agent/scan-inventory` | BF-063 | `apps/api/src/modules/agent/agent.route.ts:392-392 — router.post()` |
| E028 | `POST /api/agent/recommend-reorder` | BF-069 | `apps/api/src/modules/agent/agent.route.ts:393-393 — router.post()` |
| E029 | `GET /api/agent/recommendations` | BF-069 | `apps/api/src/modules/agent/agent.route.ts:394-394 — router.get()` |
| E030 | `POST /api/agent/recommendations/:id/create-purchase-request` | BF-070 | `apps/api/src/modules/agent/agent.route.ts:395-395 — router.post()` |
| E031 | `GET /api/agent/demand-risk/:ingredientId` | BF-067 | `apps/api/src/modules/agent/agent.route.ts:398-398 — router.get()` |
| E032 | `GET /api/agent/internal/demand-risk/:ingredientId` | BF-067 | `apps/api/src/modules/agent/agent.route.ts:404-404 — router.get()` |
| E033 | `GET /api/agent/internal/ingredients/:ingredientId/supplier-eligibility` | BF-067 | `apps/api/src/modules/agent/agent.route.ts:415-415 — router.get()` |
| E034 | `GET /api/agent/internal/purchase-proposals/:id/status` | BF-074 | `apps/api/src/modules/agent/agent.route.ts:434-434 — router.get()` |
| E035 | `GET /api/categories/storefront` | BF-008 | `apps/api/src/modules/category/category.route.ts:19-19 — router.get()` |
| E036 | `GET /api/categories` | BF-020 | `apps/api/src/modules/category/category.route.ts:20-20 — router.get()` |
| E037 | `POST /api/categories` | BF-020 | `apps/api/src/modules/category/category.route.ts:21-21 — router.post()` |
| E038 | `PUT /api/categories/:id` | BF-020 | `apps/api/src/modules/category/category.route.ts:22-22 — router.put()` |
| E039 | `DELETE /api/categories/:id` | BF-020 | `apps/api/src/modules/category/category.route.ts:23-23 — router.delete()` |
| E040 | `GET /api/products` | BF-008, BF-021 | `apps/api/src/modules/product/product.route.ts:33-33 — router.get()` |
| E041 | `GET /api/products/:id/deletion-eligibility` | BF-022 | `apps/api/src/modules/product/product.route.ts:34-34 — router.get()` |
| E042 | `GET /api/products/:id` | BF-008, BF-021 | `apps/api/src/modules/product/product.route.ts:35-35 — router.get()` |
| E043 | `POST /api/products` | BF-021 | `apps/api/src/modules/product/product.route.ts:36-36 — router.post()` |
| E044 | `PUT /api/products/:id` | BF-021 | `apps/api/src/modules/product/product.route.ts:37-37 — router.put()` |
| E045 | `DELETE /api/products/:id` | BF-022 | `apps/api/src/modules/product/product.route.ts:38-38 — router.delete()` |
| E046 | `PATCH /api/products/:id/schedule-delete` | BF-022 | `apps/api/src/modules/product/product.route.ts:41-41 — router.patch()` |
| E047 | `PATCH /api/products/:id/restore` | BF-023 | `apps/api/src/modules/product/product.route.ts:42-42 — router.patch()` |
| E048 | `DELETE /api/products/:id/purge` | BF-022 | `apps/api/src/modules/product/product.route.ts:43-43 — router.delete()` |
| E049 | `GET /api/products/:productId/recipes` | BF-026 | `apps/api/src/modules/recipe/recipe.route.ts:16-16 — productRecipeRoutes.get()` |
| E050 | `GET /api/products/:productId/recipes/active` | BF-026 | `apps/api/src/modules/recipe/recipe.route.ts:23-23 — productRecipeRoutes.get()` |
| E051 | `POST /api/products/:productId/recipes/cost-preview` | BF-026 | `apps/api/src/modules/recipe/recipe.route.ts:30-30 — productRecipeRoutes.post()` |
| E052 | `POST /api/products/:productId/recipes` | BF-026 | `apps/api/src/modules/recipe/recipe.route.ts:38-38 — productRecipeRoutes.post()` |
| E053 | `POST /api/products/:productId/recipes/:recipeId/activate` | BF-026 | `apps/api/src/modules/recipe/recipe.route.ts:46-46 — productRecipeRoutes.post()` |
| E054 | `GET /api/toppings` | BF-008 | `apps/api/src/modules/recipe/recipe.route.ts:55-55 — toppingRoutes.get()` |
| E055 | `GET /api/toppings/:id` | BF-008 | `apps/api/src/modules/recipe/recipe.route.ts:56-56 — toppingRoutes.get()` |
| E056 | `POST /api/toppings` | BF-027 | `apps/api/src/modules/recipe/recipe.route.ts:58-58 — toppingRoutes.post()` |
| E057 | `PATCH /api/toppings/:id` | BF-027 | `apps/api/src/modules/recipe/recipe.route.ts:66-66 — toppingRoutes.patch()` |
| E058 | `DELETE /api/toppings/:id` | BF-027 | `apps/api/src/modules/recipe/recipe.route.ts:74-74 — toppingRoutes.delete()` |
| E059 | `GET /api/ingredients/:id/batches` | BF-029 | `apps/api/src/modules/ingredient/ingredient.route.ts:32-32 — ingredientRoutes.get()` |
| E060 | `GET /api/ingredients/:id/reconciliation` | BF-035 | `apps/api/src/modules/ingredient/ingredient.route.ts:36-36 — ingredientRoutes.get()` |
| E061 | `POST /api/ingredients/:id/adjustments` | BF-035 | `apps/api/src/modules/ingredient/ingredient.route.ts:40-40 — ingredientRoutes.post()` |
| E062 | `GET /api/ingredients/:id/adjustments/:requestId` | BF-035 | `apps/api/src/modules/ingredient/ingredient.route.ts:45-45 — ingredientRoutes.get()` |
| E063 | `POST /api/ingredients/:id/adjustments/:requestId/approve` | BF-035 | `apps/api/src/modules/ingredient/ingredient.route.ts:50-50 — ingredientRoutes.post()` |
| E064 | `POST /api/ingredients/:id/adjustments/:requestId/reject` | BF-035 | `apps/api/src/modules/ingredient/ingredient.route.ts:55-55 — ingredientRoutes.post()` |
| E065 | `POST /api/ingredients/:id/transactions/:transactionId/corrections` | BF-035 | `apps/api/src/modules/ingredient/ingredient.route.ts:60-60 — ingredientRoutes.post()` |
| E066 | `GET /api/ingredients/:id/batches/:batchId/trace` | BF-037 | `apps/api/src/modules/ingredient/ingredient.route.ts:65-65 — ingredientRoutes.get()` |
| E067 | `POST /api/ingredients/:id/batches/:batchId/quarantine` | BF-037 | `apps/api/src/modules/ingredient/ingredient.route.ts:70-70 — ingredientRoutes.post()` |
| E068 | `POST /api/ingredients/:id/batches/:batchId/recall` | BF-037 | `apps/api/src/modules/ingredient/ingredient.route.ts:70-70 — ingredientRoutes.post()` |
| E069 | `POST /api/ingredients/:id/returns` | BF-038 | `apps/api/src/modules/ingredient/ingredient.route.ts:76-76 — ingredientRoutes.post()` |
| E070 | `DELETE /api/ingredients/:id/batches/:batchId` | BF-037 • chặn xóa 409 | `apps/api/src/modules/ingredient/ingredient.route.ts:81-81 — ingredientRoutes.delete()` |
| E071 | `POST /api/ingredients/:id/internal-use` | BF-032 | `apps/api/src/modules/ingredient/ingredient.route.ts:86-86 — ingredientRoutes.post()` |
| E072 | `POST /api/ingredients/:id/incidents` | BF-034 | `apps/api/src/modules/ingredient/ingredient.route.ts:92-92 — ingredientRoutes.post()` |
| E073 | `GET /api/ingredients/:id/incidents/:incidentId` | BF-034 | `apps/api/src/modules/ingredient/ingredient.route.ts:97-97 — ingredientRoutes.get()` |
| E074 | `POST /api/ingredients/:id/incidents/:incidentId/approve` | BF-034 | `apps/api/src/modules/ingredient/ingredient.route.ts:101-101 — ingredientRoutes.post()` |
| E075 | `GET /api/ingredients` | BF-028, BF-029 | `apps/api/src/modules/ingredient/ingredient.route.ts:107-107 — ingredientRoutes.get()` |
| E076 | `GET /api/ingredients/:id` | BF-028, BF-029 | `apps/api/src/modules/ingredient/ingredient.route.ts:113-113 — ingredientRoutes.get()` |
| E077 | `GET /api/ingredients/:id/transactions` | BF-029 | `apps/api/src/modules/ingredient/ingredient.route.ts:119-119 — ingredientRoutes.get()` |
| E078 | `POST /api/ingredients` | BF-028 | `apps/api/src/modules/ingredient/ingredient.route.ts:125-125 — ingredientRoutes.post()` |
| E079 | `PATCH /api/ingredients/:id` | BF-028 | `apps/api/src/modules/ingredient/ingredient.route.ts:132-132 — ingredientRoutes.patch()` |
| E080 | `DELETE /api/ingredients/:id` | BF-028 | `apps/api/src/modules/ingredient/ingredient.route.ts:139-139 — ingredientRoutes.delete()` |
| E081 | `POST /api/ingredients/:id/import` | BF-030 | `apps/api/src/modules/ingredient/ingredient.route.ts:145-145 — ingredientRoutes.post()` |
| E082 | `POST /api/ingredients/:id/waste` | BF-033 | `apps/api/src/modules/ingredient/ingredient.route.ts:152-152 — ingredientRoutes.post()` |
| E083 | `GET /api/inventories` | BF-029 | `apps/api/src/modules/inventory/inventory.route.ts:16-16 — inventoryRoutes.get()` |
| E084 | `GET /api/inventories/:id/suggest-threshold` | BF-031 | `apps/api/src/modules/inventory/inventory.route.ts:17-17 — inventoryRoutes.get()` |
| E085 | `GET /api/inventories/:id` | BF-029 | `apps/api/src/modules/inventory/inventory.route.ts:18-18 — inventoryRoutes.get()` |
| E086 | `POST /api/inventories/import` | BF-030 | `apps/api/src/modules/inventory/inventory.route.ts:19-19 — inventoryRoutes.post()` |
| E087 | `POST /api/inventories/adjust` | BF-036 | `apps/api/src/modules/inventory/inventory.route.ts:20-20 — inventoryRoutes.post()` |
| E088 | `POST /api/inventories/reconcile` | BF-036 | `apps/api/src/modules/inventory/inventory.route.ts:21-21 — inventoryRoutes.post()` |
| E089 | `POST /api/inventories/threshold` | BF-031 | `apps/api/src/modules/inventory/inventory.route.ts:24-24 — inventoryRoutes.post()` |
| E090 | `GET /api/inventory-transactions` | BF-029 | `apps/api/src/modules/inventory/inventory.route.ts:26-26 — inventoryTransactionRoutes.get()` |
| E091 | `POST /api/orders` | BF-010, BF-079, BF-081 | `apps/api/src/modules/order/order.route.ts:22-22 — router.post()` |
| E092 | `GET /api/orders/me` | BF-011 | `apps/api/src/modules/order/order.route.ts:23-23 — router.get()` |
| E093 | `GET /api/orders/by-request/:requestId` | BF-080 | `apps/api/src/modules/order/order.route.ts:24-24 — router.get()` |
| E094 | `GET /api/orders` | BF-012 | `apps/api/src/modules/order/order.route.ts:25-25 — router.get()` |
| E095 | `GET /api/orders/:id` | BF-011, BF-012 | `apps/api/src/modules/order/order.route.ts:26-26 — router.get()` |
| E096 | `POST /api/orders/:id/operations` | BF-013 | `apps/api/src/modules/order/order.route.ts:27-27 — router.post()` |
| E097 | `POST /api/orders/:id/operations/:operationId/approve` | BF-013 | `apps/api/src/modules/order/order.route.ts:36-36 — router.post()` |
| E098 | `PATCH /api/orders/:id/items` | BF-012 | `apps/api/src/modules/order/order.route.ts:41-41 — router.patch()` |
| E099 | `POST /api/orders/:id/items/:itemId/prepare` | BF-012 | `apps/api/src/modules/order/order.route.ts:46-46 — router.post()` |
| E100 | `POST /api/orders/:id/confirm-payment` | BF-014 | `apps/api/src/modules/order/order.route.ts:51-51 — router.post()` |
| E101 | `PATCH /api/orders/:id/status` | BF-012, BF-013, BF-081, BF-083 | `apps/api/src/modules/order/order.route.ts:58-58 — router.patch()` |
| E102 | `GET /api/payments/webhook/vnpay-ipn` | BF-016 | `apps/api/src/modules/payment/payment.route.ts:30-30 — router.get()` |
| E103 | `POST /api/payments/create-url` | BF-015 | `apps/api/src/modules/payment/payment.route.ts:33-33 — router.post()` |
| E104 | `GET /api/payments/order/:orderId` | BF-015 | `apps/api/src/modules/payment/payment.route.ts:34-34 — router.get()` |
| E105 | `POST /api/payments/:id/reconcile` | BF-017 | `apps/api/src/modules/payment/payment.route.ts:35-35 — router.post()` |
| E106 | `POST /api/payments/:id/refunds` | BF-018 | `apps/api/src/modules/payment/payment.route.ts:36-36 — router.post()` |
| E107 | `GET /api/payments/:id/refunds/:refundId` | BF-018 | `apps/api/src/modules/payment/payment.route.ts:37-37 — router.get()` |
| E108 | `POST /api/payments/:id/refunds/:refundId/execute` | BF-018 | `apps/api/src/modules/payment/payment.route.ts:38-38 — router.post()` |
| E109 | `POST /api/payments/:id/refunds/:refundId/reconcile` | BF-018 | `apps/api/src/modules/payment/payment.route.ts:39-39 — router.post()` |
| E110 | `POST /api/payments/:id/refunds/:refundId/attest-cash` | BF-018 | `apps/api/src/modules/payment/payment.route.ts:40-40 — router.post()` |
| E111 | `POST /api/payments/:id/mark-refunded` | BF-018 | `apps/api/src/modules/payment/payment.route.ts:41-41 — router.post()` |
| E112 | `PATCH /api/payments/:id/status` | BF-014 | `apps/api/src/modules/payment/payment.route.ts:48-48 — router.patch()` |
| E113 | `GET /api/purchase-requests` | BF-045 | `apps/api/src/modules/purchase/purchase.route.ts:110-110 — router.get()` |
| E114 | `POST /api/purchase-requests/sourcing-holds` | BF-046 | `apps/api/src/modules/purchase/purchase.route.ts:111-111 — router.post()` |
| E115 | `POST /api/purchase-requests/demand-aggregations` | BF-047 | `apps/api/src/modules/purchase/purchase.route.ts:115-115 — router.post()` |
| E116 | `GET /api/purchase-requests/shelf-life-rules` | BF-044 | `apps/api/src/modules/purchase/purchase.route.ts:119-119 — router.get()` |
| E117 | `POST /api/purchase-requests/shelf-life-rules` | BF-044 | `apps/api/src/modules/purchase/purchase.route.ts:123-123 — router.post()` |
| E118 | `POST /api/purchase-requests/:id/assign-supplier` | BF-046 | `apps/api/src/modules/purchase/purchase.route.ts:127-127 — router.post()` |
| E119 | `GET /api/purchase-requests/ingredients/:ingredientId/eligible-suppliers` | BF-046 | `apps/api/src/modules/purchase/purchase.route.ts:131-131 — router.get()` |
| E120 | `POST /api/purchase-requests/:id/select-supplier` | BF-046 | `apps/api/src/modules/purchase/purchase.route.ts:149-149 — router.post()` |
| E121 | `GET /api/purchase-requests/:id/po-readiness` | BF-049 | `apps/api/src/modules/purchase/purchase.route.ts:153-153 — router.get()` |
| E122 | `GET /api/purchase-requests/:id` | BF-045 | `apps/api/src/modules/purchase/purchase.route.ts:156-156 — router.get()` |
| E123 | `POST /api/purchase-requests` | BF-045 | `apps/api/src/modules/purchase/purchase.route.ts:157-157 — router.post()` |
| E124 | `PATCH /api/purchase-requests/:id/approve` | BF-048 | `apps/api/src/modules/purchase/purchase.route.ts:158-158 — router.patch()` |
| E125 | `PATCH /api/purchase-requests/:id/reject` | BF-048 | `apps/api/src/modules/purchase/purchase.route.ts:159-159 — router.patch()` |
| E126 | `PATCH /api/purchase-requests/:id/mark-sent` | BF-050 • kiểm tra bằng chứng gửi | `apps/api/src/modules/purchase/purchase.route.ts:160-160 — router.patch()` |
| E127 | `PATCH /api/purchase-requests/:id/receive` | BF-054 | `apps/api/src/modules/purchase/purchase.route.ts:161-161 — router.patch()` |
| E128 | `POST /api/purchase-requests/:id/mark-paid` | BF-058 | `apps/api/src/modules/purchase/purchase.route.ts:162-162 — router.post()` |
| E129 | `PATCH /api/purchase-requests/:id/complete` | BF-058 | `apps/api/src/modules/purchase/purchase.route.ts:163-163 — router.patch()` |
| E130 | `DELETE /api/purchase-requests/:id` | BF-045 | `apps/api/src/modules/purchase/purchase.route.ts:164-164 — router.delete()` |
| E131 | `GET /api/purchase-requests/:id/email-preview` | BF-050 | `apps/api/src/modules/purchase/purchase.route.ts:167-167 — router.get()` |
| E132 | `POST /api/purchase-requests/:id/send-email` | BF-050 • chặn 409 | `apps/api/src/modules/purchase/purchase.route.ts:168-168 — router.post()` |
| E133 | `POST /api/purchase-requests/:id/retry-email` | BF-050 • chặn 409 | `apps/api/src/modules/purchase/purchase.route.ts:169-169 — router.post()` |
| E134 | `GET /api/purchase-orders` | BF-049 | `apps/api/src/modules/purchase/purchase.route.ts:30-30 — purchaseOrderRoutes.get()` |
| E135 | `POST /api/purchase-orders` | BF-049 | `apps/api/src/modules/purchase/purchase.route.ts:33-33 — purchaseOrderRoutes.post()` |
| E136 | `POST /api/purchase-orders/consolidate` | BF-049 | `apps/api/src/modules/purchase/purchase.route.ts:37-37 — purchaseOrderRoutes.post()` |
| E137 | `GET /api/purchase-orders/:id` | BF-049 | `apps/api/src/modules/purchase/purchase.route.ts:41-41 — purchaseOrderRoutes.get()` |
| E138 | `GET /api/purchase-orders/:id/email-preview` | BF-050 | `apps/api/src/modules/purchase/purchase.route.ts:44-44 — purchaseOrderRoutes.get()` |
| E139 | `PATCH /api/purchase-orders/:id/email-recipient` | BF-050 | `apps/api/src/modules/purchase/purchase.route.ts:47-47 — purchaseOrderRoutes.patch()` |
| E140 | `POST /api/purchase-orders/:id/send-email` | BF-050 | `apps/api/src/modules/purchase/purchase.route.ts:51-51 — purchaseOrderRoutes.post()` |
| E141 | `GET /api/purchase-orders/:id/receipt-context` | BF-054 | `apps/api/src/modules/purchase/purchase.route.ts:56-56 — purchaseOrderRoutes.get()` |
| E142 | `POST /api/purchase-orders/:id/dispatch` | BF-051 | `apps/api/src/modules/purchase/purchase.route.ts:60-60 — purchaseOrderRoutes.post()` |
| E143 | `POST /api/purchase-orders/:id/confirm` | BF-052 | `apps/api/src/modules/purchase/purchase.route.ts:64-64 — purchaseOrderRoutes.post()` |
| E144 | `POST /api/purchase-orders/:id/reject` | BF-052 | `apps/api/src/modules/purchase/purchase.route.ts:68-68 — purchaseOrderRoutes.post()` |
| E145 | `POST /api/purchase-orders/:id/cancel` | BF-053 | `apps/api/src/modules/purchase/purchase.route.ts:72-72 — purchaseOrderRoutes.post()` |
| E146 | `POST /api/purchase-orders/:id/request-cancel` | BF-053 | `apps/api/src/modules/purchase/purchase.route.ts:76-76 — purchaseOrderRoutes.post()` |
| E147 | `POST /api/purchase-orders/:id/cancellation-resolution` | BF-053 | `apps/api/src/modules/purchase/purchase.route.ts:80-80 — purchaseOrderRoutes.post()` |
| E148 | `POST /api/purchase-orders/:id/receipts` | BF-054 | `apps/api/src/modules/purchase/purchase.route.ts:84-84 — purchaseOrderRoutes.post()` |
| E149 | `POST /api/purchase-orders/:id/discrepancies` | BF-055 | `apps/api/src/modules/purchase/purchase.route.ts:90-90 — purchaseOrderRoutes.post()` |
| E150 | `POST /api/purchase-orders/:id/overdelivery-amendments` | BF-055 | `apps/api/src/modules/purchase/purchase.route.ts:96-96 — purchaseOrderRoutes.post()` |
| E151 | `POST /api/purchase-orders/:id/returns` | BF-056 | `apps/api/src/modules/purchase/purchase.route.ts:101-101 — purchaseOrderRoutes.post()` |
| E152 | `POST /api/purchase-orders/:id/invoices/reconcile` | BF-057 | `apps/api/src/modules/purchase/purchase.route.ts:105-105 — purchaseOrderRoutes.post()` |
| E153 | `GET /api/suppliers` | BF-042 | `apps/api/src/modules/supplier/supplier.route.ts:22-22 — supplierRoutes.get()` |
| E154 | `GET /api/suppliers/ingredients/:ingredientId/eligibility` | BF-046 | `apps/api/src/modules/supplier/supplier.route.ts:24-24 — supplierRoutes.get()` |
| E155 | `GET /api/suppliers/:id` | BF-042 | `apps/api/src/modules/supplier/supplier.route.ts:28-28 — supplierRoutes.get()` |
| E156 | `GET /api/suppliers/:supplierId/products` | BF-043 | `apps/api/src/modules/supplier/supplier.route.ts:29-29 — supplierRoutes.get()` |
| E157 | `POST /api/suppliers/:supplierId/products/:productId/terms-suggestion` | BF-043 | `apps/api/src/modules/supplier/supplier.route.ts:30-30 — supplierRoutes.post()` |
| E158 | `POST /api/suppliers` | BF-042 | `apps/api/src/modules/supplier/supplier.route.ts:57-57 — supplierRoutes.post()` |
| E159 | `PUT /api/suppliers/:id` | BF-042 | `apps/api/src/modules/supplier/supplier.route.ts:58-58 — supplierRoutes.put()` |
| E160 | `DELETE /api/suppliers/:id` | BF-042 | `apps/api/src/modules/supplier/supplier.route.ts:59-59 — supplierRoutes.delete()` |
| E161 | `GET /api/supplier-products` | BF-043 | `apps/api/src/modules/supplier/supplier.route.ts:61-61 — supplierProductRoutes.get()` |
| E162 | `GET /api/supplier-products/:id/supply-evidence` | BF-043 | `apps/api/src/modules/supplier/supplier.route.ts:62-62 — supplierProductRoutes.get()` |
| E163 | `POST /api/supplier-products/:id/supply-evidence` | BF-043 | `apps/api/src/modules/supplier/supplier.route.ts:65-65 — supplierProductRoutes.post()` |
| E164 | `POST /api/supplier-products` | BF-043 | `apps/api/src/modules/supplier/supplier.route.ts:71-71 — supplierProductRoutes.post()` |
| E165 | `POST /api/supplier-products/with-evidence` | BF-043 | `apps/api/src/modules/supplier/supplier.route.ts:72-72 — supplierProductRoutes.post()` |
| E166 | `PUT /api/supplier-products/:id` | BF-043 | `apps/api/src/modules/supplier/supplier.route.ts:84-84 — supplierProductRoutes.put()` |
| E167 | `DELETE /api/supplier-products/:id` | BF-043 | `apps/api/src/modules/supplier/supplier.route.ts:85-85 — supplierProductRoutes.delete()` |
| E168 | `GET /api/products/:productId/suppliers` | BF-043 | `apps/api/src/modules/supplier/supplier.route.ts:88-88 — productSupplierRoutes.get()` |
| E169 | `GET /api/simulate-sale/sellable-products` | BF-040 | `apps/api/src/modules/simulate-sale/simulate-sale.route.ts:9-9 — router.get()` |
| E170 | `GET /api/simulate-sale/pending-restore` | BF-041 | `apps/api/src/modules/simulate-sale/simulate-sale.route.ts:10-10 — router.get()` |
| E171 | `POST /api/simulate-sale/preview` | BF-040 | `apps/api/src/modules/simulate-sale/simulate-sale.route.ts:11-11 — router.post()` |
| E172 | `POST /api/simulate-sale` | BF-040 | `apps/api/src/modules/simulate-sale/simulate-sale.route.ts:12-12 — router.post()` |
| E173 | `POST /api/simulate-sale/restore-batch` | BF-041 | `apps/api/src/modules/simulate-sale/simulate-sale.route.ts:13-13 — router.post()` |
| E174 | `POST /api/simulate-sale/:transactionId/restore` | BF-041 | `apps/api/src/modules/simulate-sale/simulate-sale.route.ts:14-14 — router.post()` |
| E175 | `GET /api/system-settings` | BF-060 | `apps/api/src/modules/system-setting/system-setting.route.ts:11-11 — router.get()` |
| E176 | `GET /api/system-settings/:key` | BF-060 | `apps/api/src/modules/system-setting/system-setting.route.ts:12-12 — router.get()` |
| E177 | `PATCH /api/system-settings/:key` | BF-060 | `apps/api/src/modules/system-setting/system-setting.route.ts:13-13 — router.patch()` |
| E178 | `GET /api/purchase-order-email-account` | BF-059 | `apps/api/src/modules/email-account/email-account.route.ts:21-21 — router.get()` |
| E179 | `POST /api/purchase-order-email-account/verify` | BF-059 | `apps/api/src/modules/email-account/email-account.route.ts:22-22 — router.post()` |
| E180 | `POST /api/purchase-order-email-account/activate` | BF-059 | `apps/api/src/modules/email-account/email-account.route.ts:23-23 — router.post()` |
| E181 | `PATCH /api/purchase-order-email-account/credential` | BF-059 | `apps/api/src/modules/email-account/email-account.route.ts:24-24 — router.patch()` |
| E182 | `GET /api/purchase-order-email-account/history` | BF-059 | `apps/api/src/modules/email-account/email-account.route.ts:25-25 — router.get()` |
| E183 | `GET /api/users` | BF-007 | `apps/api/src/modules/user/user.route.ts:11-11 — router.get()` |
| E184 | `POST /api/users` | BF-007 | `apps/api/src/modules/user/user.route.ts:12-12 — router.post()` |
| E185 | `PUT /api/users/:id` | BF-007 | `apps/api/src/modules/user/user.route.ts:13-13 — router.put()` |
| E186 | `DELETE /api/users/:id` | BF-007 | `apps/api/src/modules/user/user.route.ts:14-14 — router.delete()` |
| E187 | `GET /api/dashboard/staff-summary` | BF-061 | `apps/api/src/modules/dashboard/dashboard.route.ts:19-19 — router.get()` |
| E188 | `GET /api/dashboard/analytics/overview` | BF-061 | `apps/api/src/modules/dashboard/dashboard.route.ts:22-22 — router.get()` |
| E189 | `GET /api/dashboard/analytics/finance` | BF-061 | `apps/api/src/modules/dashboard/dashboard.route.ts:23-23 — router.get()` |
| E190 | `GET /api/dashboard/analytics/products` | BF-061 | `apps/api/src/modules/dashboard/dashboard.route.ts:24-24 — router.get()` |
| E191 | `GET /api/dashboard/analytics/inventory` | BF-061 | `apps/api/src/modules/dashboard/dashboard.route.ts:25-25 — router.get()` |
| E192 | `GET /api/dashboard/analytics/trends` | BF-061 | `apps/api/src/modules/dashboard/dashboard.route.ts:26-26 — router.get()` |
| E193 | `GET /api/dashboard/analytics/insights` | BF-061 | `apps/api/src/modules/dashboard/dashboard.route.ts:27-27 — router.get()` |
| E194 | `GET /api/ingredient-batches` | BF-029 | `apps/api/src/modules/ingredient/ingredient-batch.route.ts:39-39 — ingredientBatchRoutes.get()` |
| E195 | `GET /api/ingredient-batches/expiring` | BF-029 | `apps/api/src/modules/ingredient/ingredient-batch.route.ts:55-55 — ingredientBatchRoutes.get()` |
| E196 | `GET /api/ingredient-batches/:id` | BF-029 | `apps/api/src/modules/ingredient/ingredient-batch.route.ts:67-67 — ingredientBatchRoutes.get()` |
| E197 | `GET /api/ingredient-batches/:id/transactions` | BF-029 | `apps/api/src/modules/ingredient/ingredient-batch.route.ts:76-76 — ingredientBatchRoutes.get()` |
| E198 | `GET /api/stocktakes` | BF-039 | `apps/api/src/modules/inventory/stocktake.route.ts:15-15 — stocktakeRoutes.get()` |
| E199 | `POST /api/stocktakes` | BF-039 • ngừng tạo mới 410 | `apps/api/src/modules/inventory/stocktake.route.ts:24-24 — stocktakeRoutes.post()` |
| E200 | `GET /api/stocktakes/:id` | BF-039 | `apps/api/src/modules/inventory/stocktake.route.ts:27-27 — stocktakeRoutes.get()` |
| E201 | `POST /api/stocktakes/:id/entries` | BF-039 | `apps/api/src/modules/inventory/stocktake.route.ts:30-30 — stocktakeRoutes.post()` |
| E202 | `POST /api/stocktakes/:id/submit` | BF-039 | `apps/api/src/modules/inventory/stocktake.route.ts:33-33 — stocktakeRoutes.post()` |
| E203 | `POST /api/stocktakes/:id/approve` | BF-039 | `apps/api/src/modules/inventory/stocktake.route.ts:36-36 — stocktakeRoutes.post()` |
| E204 | `POST /api/stocktakes/:id/reject` | BF-039 | `apps/api/src/modules/inventory/stocktake.route.ts:40-40 — stocktakeRoutes.post()` |
| E205 | `POST /api/stocktakes/:id/reopen` | BF-039 | `apps/api/src/modules/inventory/stocktake.route.ts:44-44 — stocktakeRoutes.post()` |
| E206 | `GET /api/agent/workflow-runs` | BF-077 | `apps/api/src/modules/agent/agent-frontend-summary.route.ts:799-799 — router.get()` |
| E207 | `POST /api/agent/workflow-verification` | BF-078 | `apps/api/src/modules/agent/agent-frontend-summary.route.ts:835-835 — router.post()` |
| E208 | `GET /api/agent/executions/:runId/summary` | BF-077 | `apps/api/src/modules/agent/agent-frontend-summary.route.ts:845-845 — router.get()` |
| E209 | `GET /api/agent/purchase-proposals/:id` | BF-074 | `apps/api/src/modules/agent/purchase-proposal.route.ts:38-38 — router.get()` |
| E210 | `POST /api/agent/purchase-proposals/:id/approve` | BF-074 | `apps/api/src/modules/agent/purchase-proposal.route.ts:41-41 — router.post()` |
| E211 | `POST /api/agent/purchase-proposals/:id/reject` | BF-074 | `apps/api/src/modules/agent/purchase-proposal.route.ts:45-45 — router.post()` |
| E212 | `POST /api/agent/purchase-proposals/:id/execute` | BF-074 | `apps/api/src/modules/agent/purchase-proposal.route.ts:49-49 — router.post()` |
| E213 | `GET /api/agent/graph-purchasing` | BF-075 | `apps/api/src/modules/agent/graph-purchasing-admin.ts:142-142 — router.get()` |
| E214 | `GET /api/agent/graph-purchasing/:graphId` | BF-075 | `apps/api/src/modules/agent/graph-purchasing-admin.ts:199-199 — router.get()` |
| E215 | `POST /api/agent/graph-purchasing/:graphId/:decision` | BF-075 | `apps/api/src/modules/agent/graph-purchasing-admin.ts:246-246 — router.post()` |
| E216 | `POST /api/agent/internal/purchase-proposals` | BF-074 | `apps/api/src/modules/agent/purchase-proposal.route.ts:24-24 — internal.post()` |
| E217 | `GET /api/agent/internal/purchase-proposals/:id` | BF-074 | `apps/api/src/modules/agent/purchase-proposal.route.ts:28-28 — internal.get()` |
| E218 | `PUT /api/agent/internal/purchase-proposals/:id` | BF-074 | `apps/api/src/modules/agent/purchase-proposal.route.ts:29-29 — internal.put()` |
| E219 | `POST /api/agent/internal/purchase-proposals/:id/execute` | BF-074 | `apps/api/src/modules/agent/purchase-proposal.route.ts:33-33 — internal.post()` |
| E220 | `GET /health` | Kiểm tra dịch vụ API | `apps/api/src/index.ts:84-84 — app.get()` |

### Agent HTTP

| Mã | Điểm vào | Flow ID hoặc giới hạn | Evidence |
|---|---|---|---|
| G01 | `GET /health` | Kiểm tra dịch vụ agent | `apps/agent/src/server.ts:90-90 — handleRequest()` |
| G02 | `POST /internal/agent/logs` | BF-077 | `apps/agent/src/server.ts:100-100 — handleRequest()` |
| G03 | `POST /internal/agent/business-event` | BF-065 | `apps/agent/src/server.ts:102-102 — handleRequest()` |
| G04 | `POST /internal/agent/workflow-verification` | BF-078 | `apps/agent/src/server.ts:136-136 — handleRequest()` |
| G05 | `GET /internal/agent/ai-purchase-proposal` | BF-071 | `apps/agent/src/server.ts:167-167 — handleRequest()` |
| G06 | `POST /internal/agent/ai-purchase-proposal` | BF-071 | `apps/agent/src/server.ts:167-167 — handleRequest()` |
| G07 | `POST /internal/agent/ai-purchase-proposal/:id/retry-failed` | BF-072 | `apps/agent/src/server.ts:181-181 — handleRequest()` |
| G08 | `POST /internal/agent/ai-purchase-proposal/:id/exclude-failed` | BF-072 | `apps/agent/src/server.ts:188-188 — handleRequest()` |
| G09 | `POST /internal/agent/inventory-analysis` | BF-067 | `apps/agent/src/server.ts:197-197 — handleRequest()` |
| G10 | `GET /internal/agent/inventory-analysis/status` | BF-067 | `apps/agent/src/server.ts:207-207 — handleRequest()` |
| G11 | `POST /internal/agent/inventory-analysis/:id/retry-failed` | BF-068 | `apps/agent/src/server.ts:222-222 — handleRequest()` |
| G12 | `POST /internal/agent/scan-inventory` | BF-063 | `apps/agent/src/server.ts:233-233 — handleRequest()` |
| G13 | `POST /internal/agent/graph-proposal-review` | BF-075 | `apps/agent/src/server.ts:238-238 — handleRequest()` |
| G14 | `POST /internal/agent/graph-purchasing-resume` | BF-076 | `apps/agent/src/server.ts:246-246 — handleRequest()` |
| G15 | `POST /internal/agent/graph-proposal-risk-review` | BF-075 | `apps/agent/src/server.ts:265-265 — handleRequest()` |
| G16 | `GET /internal/agent/logs` | BF-077 | `apps/agent/src/server.ts:272-272 — handleRequest()` |
| G17 | `POST /internal/agent/recommend-reorder` | BF-069 | `apps/agent/src/server.ts:277-277 — handleRequest()` |
| G18 | `GET /internal/agent/recommendations` | BF-069 | `apps/agent/src/server.ts:283-283 — handleRequest()` |
| G19 | `POST /internal/agent/purchase-proposals/:id/execute` | BF-074 | `apps/agent/src/server.ts:288-288 — handleRequest()` |
| G20 | `POST /internal/agent/recommendations/:id/create-purchase-request` | BF-070 | `apps/agent/src/server.ts:297-297 — handleRequest()` |

### Tác vụ nền

| Điểm chạy | Mục tiêu | Evidence |
|---|---|---|
| API • dọn sản phẩm | BF-024 | `apps/api/src/modules/cron/cron.service.ts:89-91` — cron.schedule() |
| API • hết hạn giao dịch, xét hủy đơn | BF-019, BF-083 | `apps/api/src/modules/cron/cron.service.ts:95-103` — runPaymentExpiration() |
| API • dọn ảnh | BF-025 | `apps/api/src/modules/cron/cron.service.ts:112-112` — cron.schedule() |
| API • tiếp tục phiên mua | BF-076 | `apps/api/src/modules/agent/graph-purchasing-admin.ts:273-305` — tick() |
| Worker độc lập • quét theo lịch | BF-064 | `apps/agent/src/worker.ts:27-51` — initInventoryScanJob(). Cờ chạy một lần dùng cùng mục tiêu. `apps/api/src/modules/cron/cron.service.ts:114-118` — runInventoryScan() là điểm bổ sung khi API khởi động. |
| Agent • phục hồi cảnh báo | BF-066 | `apps/agent/src/server.ts:363-375` — recoverAlerts() |
| Agent • xử lý hàng đợi phiên mua | BF-071, BF-072 | `apps/agent/src/server.ts:377-377` — startPurchaseScanWorker(), `apps/agent/src/services/purchase-scan-session.ts:569-569` — processNext() |
| Agent • xử lý hàng đợi phân tích | BF-067, BF-068 | `apps/agent/src/server.ts:378-378` — startInventoryAnalysisWorker(), `apps/agent/src/services/inventory-analysis-session.ts:569-569` — processNext() |

### Tích hợp

| Ranh giới | Liên quan | Evidence |
|---|---|---|
| Google | BF-002 | `apps/api/src/modules/auth/auth.google.ts:17-17` — fetch() |
| Thư đặt lại mật khẩu | BF-004 | `apps/api/src/modules/auth/auth.service.ts:67-67` — sendMail() |
| SMTP đặt hàng | BF-050, BF-059 | `apps/api/src/modules/purchase/purchase-order.service.ts:647-684` — sendMail() |
| Cổng thanh toán, gồm IPN VNPay | BF-015 đến BF-018 | `apps/api/src/modules/payment/payment.route.ts:30-40` — router.get(), router.post(). `apps/api/src/modules/payment/payment-provider.ts:28-28` — fetch() |
| Agent gọi API nội bộ | BF-073, BF-074 | `apps/agent/src/integrations/backend/purchase-proposal-client.ts:26-26` và `apps/agent/src/workflows/orchestration/pending-purchase-graph.ts:326-326` — fetch() |
| Dịch vụ mô hình ngôn ngữ | Hỗ trợ khuyến nghị BF-069, chưa gắn chắc với từng phiên | `apps/agent/src/integrations/llm/llm-recommendation.ts:49-57` — fetch() |
| Bổ sung • Cloudinary | BF-021, BF-025 | `apps/api/src/modules/product/product-image.service.ts:28-53` — uploadCloudinaryImage(), deleteCloudinaryImage() |

### Phân biệt nghiệp vụ và cơ chế kỹ thuật

- **Email PR**. `apps/api/src/modules/email/email.route.ts:9-11` khai báo ba đường dẫn tương đối. Chưa thấy router này gắn trực tiếp ở `apps/api/src/index.ts:61-83`. Router mua gắn cùng handler tại `apps/api/src/modules/purchase/purchase.route.ts:7-7` và `:167-169`. `apps/api/src/modules/email/email.controller.ts:5-14` — getEmailPreview() đọc bản xem trước, sendEmail() trả 409, retryEmail trỏ tới cùng handler. E126 kiểm tra bằng chứng gửi, không thay thế gửi SMTP. Không đếm thêm ba endpoint hoặc nghiệp vụ gửi PR.
- **Điểm đã ngừng**. E070 luôn từ chối xóa lô sau bước kiểm tra tham chiếu. E199 trả 410. W24 đưa người dùng tới tab lịch sử kho, W36 tới tab đơn mua theo `apps/web/src/routes/AppRoutes.tsx:46-50` và `:64-68`. E201–E205 xử lý phiên có sẵn. W38, W39 chỉ chuyển về nhật ký. Các layout, route dự phòng, kiểm tra sức khỏe dịch vụ, ghi log, đọc snapshot, kiểm tra quyền, đọc tiến độ và khóa chống lặp không có mục tiêu người dùng độc lập.
- **Dữ liệu**. `packages/database/prisma/schema/migrations/20261116090000_expand_preserve_legacy/migration.sql:480-480` tạo unique index cho GoodsReceipt.idempotencyKey. `packages/database/prisma/schema/migrations/20261117090000_agent_purchase_proposal/migration.sql:18-26` ràng buộc cặp mã và phiên bản đề xuất trên PR, gồm chỉ mục duy nhất. Liên quan BF-054, BF-074. Chỉ xác nhận nội dung SQL, không xác nhận phiên bản đã triển khai.
- **Cùng mục tiêu qua nhiều kênh**. BF-018 có UI ghi nhận hoàn, nhóm E106–E110 quản lý hồ sơ hoàn qua API. BF-049 có UI tạo PO, E136 là nhánh gom nhiều PR. BF-055 có UI ghi sai lệch, E150 là API đề nghị nhận vượt. BF-058 có UI ghi trả tiền, E129 là API hoàn tất. BF-074 quản lý dữ liệu phiên bản và thực thi, BF-075 trình bày phiên mua để con người quyết định, BF-076 xử lý phần tiếp theo. Không cộng mỗi thao tác phê duyệt thành một lần mua mới.

## C. Các điểm chưa xác minh

| ID | Vấn đề | Bằng chứng hiện có | Cần xác minh thêm |
|---|---|---|---|
| U01 | BF-018 • chính sách hoàn và quyền gọi nhà cung cấp | `apps/api/src/modules/payment/payment-refund.repository.ts:13-18` và `:79-86` chặn khi chưa đủ điều kiện | Cấu hình hiệu lực, kết quả thực thi và đối soát thực tế |
| U02 | BF-050 • gửi PO ra ngoài | `apps/api/src/modules/purchase/purchase-order.service.ts:48-48` — emailEnabled(), dòng 647–684 phân biệt kết quả chưa rõ với được SMTP tiếp nhận | Trạng thái bật, tài khoản thực tế và kết quả chuyển phát. Chưa xác định caller khác của router email riêng |
| U03 | BF-055 • giao vượt | `apps/api/src/modules/purchase/purchase-order.service.ts:1157-1182` — requestOverdeliveryAmendment() | Chưa thấy điểm quyết định cuối cho sửa đổi. Không coi đề nghị là quyền nhập vượt |
| U04 | BF-066, BF-073 • tự động xử lý cảnh báo, tạo PR | `apps/agent/src/services/restricted-analysis.ts:502-542` — recoverPendingInventoryAlerts(). `apps/api/src/modules/agent/agent.route.ts:99-105` và `:165-169` kiểm tra AGENT_AUTO_PENDING_PR | Điều kiện bật trên môi trường và tập cảnh báo đủ chứng cứ. Không coi mọi lần quét là tạo PR |
| U05 | BF-074, BF-075, BF-076 • liên kết giữa phân tích, quyết định và PR | `apps/api/src/modules/agent/graph-purchasing-admin.ts:246-260` và `:273-305` — decide(), tick(). `apps/api/src/modules/agent/purchase-proposal.service.ts:284-338` — execute() | Chưa xác minh mọi cấu hình graph, các caller nội bộ và kết quả tiếp tục sau gián đoạn |
| U06 | BF-078 • chưa xác định điểm kích hoạt UI | `apps/web/src/api/agentWorkspace.api.ts:20-23` — verifyWorkflow() có client. `apps/agent/src/server.ts:136-158` — handleRequest() có nhánh MODE_UNAVAILABLE | Chưa tìm thấy thao tác ở màn hình gọi client. Chưa biết chế độ khả dụng |
| U07 | Các nhánh chỉ xác nhận API | E105, E056–058, E116–117, E142, E028–030, E209–212 và E207 có đăng ký. Các API phụ nêu ở B | Chưa chứng minh người gọi thực tế hay UI ngoài web được kiểm kê. Không kết luận mã thừa |
| U08 | Phạm vi chung | Các bảng B xác nhận đăng ký, điểm gọi và khai báo SQL. Bộ gọi LLM có nhiều nhánh | Chưa kiểm tra dịch vụ ngoài, chọn mô hình, trạng thái worker, dữ liệu và schema đang chạy. Không chạy runtime hoặc review độc lập ở Phase 2 |

**Kết luận phạm vi**. 74 mục VERIFIED_STATIC và 9 mục PARTIAL. Không có mục VERIFIED_RUNTIME. Chưa gán ID cho khả năng chỉ suy từ tên hàm hoặc chức năng bị chặn hoàn toàn.
