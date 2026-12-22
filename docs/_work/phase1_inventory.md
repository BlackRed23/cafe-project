# Phase 1 • Bản đồ hệ thống quán cà phê

Gốc `D:\KLTN\source\cafe-project`. Kiểm kê tĩnh trên cây làm việc hiện tại, gồm thay đổi có sẵn trong và ngoài index Git. Phạm vi đọc gồm mã ứng dụng TypeScript, khai báo khởi động, schema và cấu trúc migration. Loại trừ bí mật, dữ liệu thật, fixtures, tests, thư viện cài sẵn và bản build.

## Điểm chạy và ranh giới

- Web React qua Vite (`apps/web/package.json:7-7`). `apps/web/src/main.tsx:4-8` — render App, `apps/web/src/App.tsx:5-15` — AppRoutes(). Màn hình khách và quản trị dùng chung ứng dụng.
- API Express (`apps/api/package.json:8-10`, `apps/api/src/index.ts:46-90`) — app.use() theo thứ tự quan sát HTTP, CORS, JSON, router, GET /health, xử lý lỗi rồi app.listen(). Prisma Client với PostgreSQL theo `packages/database/prisma/schema/main.prisma:1-7`.
- Agent HTTP riêng và tiến trình quét riêng (`apps/agent/package.json:21-28`, `apps/agent/src/index.ts:1-4` — startServer(), `apps/agent/src/server.ts:330-355` — server.listen()). Không suy ra các tiến trình đã chạy cùng nhau.
- `packages/database/prisma/schema/user.prisma:1-18` — UserRole gồm CUSTOMER (mặc định), STAFF, ADMIN. Khách chưa đăng nhập, dịch vụ nội bộ, bộ lập lịch và bên gọi callback là tác nhân kỹ thuật hoặc ngữ cảnh truy cập ngoài enum.
- `apps/api/src/modules/auth/auth.middleware.ts:39-56` — verifyAuthToken(), gắn danh tính từ tài khoản hiện tại. Cùng file dòng 60–79 — roleMiddleware() kiểm tra vai trò trong danh sách, requireRole() chuyển tiếp. Quyền ở giao diện và API kiểm tra riêng. Actor dưới đây đại diện cho nhóm, không cấp mọi thao tác cho cả nhóm.

## 18 module API và dịch vụ agent

Số trong ngoặc là dòng app.use() tại `apps/api/src/index.ts:61-83`. Model tiêu biểu theo miền, không khẳng định mọi endpoint truy cập trực tiếp. Cột bằng chứng dẫn đến đăng ký đầu tiên, danh sách chi tiết bên dưới.

| Module | Trách nhiệm | Actor | Entry point | Data models | Evidence |
|---|---|---|---|---|---|
| agent | Phân tích kho và đề xuất mua | ADMIN, dịch vụ | /api/agent (62) | AgentExecution AgentPurchaseProposal AgentLog | apps/api/src/modules/agent/agent.route.ts:84-84 — router.post() |
| auth | Đăng nhập, tài khoản và mật khẩu | Khách, người đăng nhập | /api/auth (61) | User | apps/api/src/modules/auth/auth.routes.ts:11-11 — router.post() |
| category | Danh mục hàng | Khách, STAFF, ADMIN | /api/categories (63) | Category | apps/api/src/modules/category/category.route.ts:19-19 — router.get() |
| cron | Dọn sản phẩm và xử lý hết hạn | Lịch API | scheduleJobs() | Product Payment Order ProductImageCleanup | apps/api/src/modules/cron/cron.service.ts:107-112 — scheduleJobs() |
| dashboard | Tổng hợp chỉ số | STAFF, ADMIN | /api/dashboard (81) | Order Inventory | apps/api/src/modules/dashboard/dashboard.route.ts:19-19 — router.get() |
| email | Chọn kênh gửi thư mua hàng | Dịch vụ | resolveDispatchTransport() | PurchaseOrderEmailAccount | apps/api/src/modules/email/email.service.ts:427-435 — resolveDispatchTransport() |
| email-account | Cấu hình tài khoản gửi | ADMIN | /api/purchase-order-email-account (79) | PurchaseOrderEmailAccount PurchaseOrderEmailAccountAudit | apps/api/src/modules/email-account/email-account.route.ts:21-21 — router.get() |
| ingredient | Nguyên liệu và lô | STAFF, ADMIN | /api/ingredients (67), /api/ingredient-batches (82) | Ingredient IngredientBatch LotEvent | apps/api/src/modules/ingredient/ingredient.route.ts:32-32 — ingredientRoutes.get() |
| inventory | Tồn kho, giao dịch và kiểm kê | STAFF, ADMIN | /api/inventories (68), /api/inventory-transactions (69), /api/stocktakes (83) | Inventory InventoryTransaction StockCount StocktakeRequest | apps/api/src/modules/inventory/inventory.route.ts:16-16 — inventoryRoutes.get() |
| order | Đặt và quản lý đơn | Người đăng nhập, STAFF, ADMIN | /api/orders (70) | Order OrderItem | apps/api/src/modules/order/order.route.ts:22-22 — router.post() |
| payment | Thanh toán, đối soát và hoàn tiền | Người đăng nhập, ADMIN, VNPay | /api/payments (71) | Payment PaymentCallback PaymentRefund | apps/api/src/modules/payment/payment.route.ts:30-30 — router.get() |
| product | Tra cứu và quản lý sản phẩm | Khách, ADMIN | /api/products (64) | Product ProductAuditLog | apps/api/src/modules/product/product.route.ts:33-33 — router.get() |
| purchase | Yêu cầu mua, đơn mua và nhận hàng | Nhân sự theo quyền | /api/purchase-requests (72), /api/purchase-orders (73) | PurchaseRequest PurchaseOrder GoodsReceipt | apps/api/src/modules/purchase/purchase.route.ts:110-110 — router.get() |
| recipe | Công thức và topping | Người xem, quản trị | /api/products (65), /api/toppings (66) | Recipe RecipeIngredient Topping | apps/api/src/modules/recipe/recipe.route.ts:16-16 — productRecipeRoutes.get() |
| simulate-sale | Mô phỏng bán | ADMIN | /api/simulate-sale (77) | Product Ingredient IngredientBatch InventoryTransaction (simulate-sale.repository.ts:825-886) | apps/api/src/modules/simulate-sale/simulate-sale.route.ts:9-9 — router.get() |
| supplier | Nhà cung cấp và nguồn hàng | ADMIN | /api/suppliers (74), /api/supplier-products (75), /api/products (76) | Supplier SupplierProduct SupplierIngredient | apps/api/src/modules/supplier/supplier.route.ts:22-22 — supplierRoutes.get() |
| system-setting | Thiết lập hệ thống | ADMIN | /api/system-settings (78) | SystemSetting | apps/api/src/modules/system-setting/system-setting.route.ts:11-11 — router.get() |
| user | Quản lý thành viên | ADMIN | /api/users (80) | User | apps/api/src/modules/user/user.route.ts:11-11 — router.get() |
| apps/agent | Quét và phân tích kho | Worker, dịch vụ | HTTP, CLI | AgentExecution, AgentLog | apps/agent/src/worker.ts:27-51 — runScan(), initInventoryScanJob() |

## Giao diện

`apps/web/src/routes/AppRoutes.tsx:77-176` — AppRoutes(). Mỗi dòng dưới đây chỉ vị trí khai báo, gồm cả layout và chuyển hướng. ProtectedRoute kiểm tra đăng nhập (`apps/web/src/routes/ProtectedRoute.tsx:13-18`), AdminRoute yêu cầu ADMIN hoặc STAFF (`apps/web/src/routes/AdminRoute.tsx:13-22`), AdminOnlyRoute yêu cầu ADMIN (`apps/web/src/routes/AdminOnlyRoute.tsx:23-32`).

| URL | Component hoặc chuyển hướng | Điều kiện tại route | Dòng |
|---|---|---|---|
| `/` | `<CustomerLayout />` | Không thấy chặn tại route | 77 |
| `/` | `<HomePage />` | Không thấy chặn tại route | 78 |
| `/login` | `<LoginPage />` | Không thấy chặn tại route | 79 |
| `/register` | `<RegisterPage />` | Không thấy chặn tại route | 80 |
| `/forgot-password` | `<ForgotPasswordPage />` | Không thấy chặn tại route | 81 |
| `/reset-password` | `<ResetPasswordPage />` | Không thấy chặn tại route | 82 |
| `/products` | `<ProductListPage />` | Không thấy chặn tại route | 83 |
| `/products/:id` | `<ProductDetailPage />` | Không thấy chặn tại route | 84 |
| `/cart` | `<CartPage />` | Không thấy chặn tại route | 85 |
| `/checkout` | `<ProtectedRoute> <CheckoutPage /> </ProtectedRoute>` | Đăng nhập | 88 |
| `/payment/result` | `<ProtectedRoute> <PaymentResultPage /> </ProtectedRoute>` | Đăng nhập | 96 |
| `/my-orders` | `<ProtectedRoute> <MyOrdersPage /> </ProtectedRoute>` | Đăng nhập | 104 |
| `/change-password` | `<ProtectedRoute> <ChangePasswordPage /> </ProtectedRoute>` | Đăng nhập | 112 |
| `/profile` | `<ProtectedRoute> <ProfilePage /> </ProtectedRoute>` | Đăng nhập | 120 |
| `/admin` | `<AdminRoute> <AdminLayout /> </AdminRoute>` | Không thấy chặn tại route | 131 |
| `/admin` | `<Navigate to="/admin/dashboard" replace />` | ADMIN, STAFF | 140 |
| `/admin/dashboard` | `<AdminDashboardPage />` | ADMIN, STAFF | 141 |
| `/admin/products` | `<AdminProductsPage />` | ADMIN, STAFF | 142 |
| `/admin/recipes` | `<AdminProductsPage view="recipes" />` | ADMIN, STAFF | 143 |
| `/admin/products/create` | `<AdminOnlyRoute><AdminProductFormPage /></AdminOnlyRoute>` | ADMIN | 144 |
| `/admin/products/:id/edit` | `<AdminOnlyRoute><AdminProductFormPage /></AdminOnlyRoute>` | ADMIN | 145 |
| `/admin/ingredients` | `<AdminIngredientsPage />` | ADMIN, STAFF | 146 |
| `/admin/ingredients/:id` | `<AdminIngredientDetailPage />` | ADMIN, STAFF | 147 |
| `/admin/stocktakes` | `<LegacyStocktakeRedirect />` | ADMIN, STAFF | 148 |
| `/admin/ingredient-batches` | `<AdminIngredientBatchesPage />` | ADMIN, STAFF | 150 |
| `/admin/categories` | `<AdminCategoriesPage />` | ADMIN, STAFF | 155 |
| `/admin/inventory` | `<AdminInventoryPage />` | ADMIN, STAFF | 156 |
| `/admin/inventory/transactions` | `<AdminInventoryTransactionsPage />` | ADMIN, STAFF | 157 |
| `/admin/inventory/:inventoryId` | `<AdminInventoryDetailPage />` | ADMIN, STAFF | 158 |
| `/admin/suppliers` | `<AdminOnlyRoute><AdminSuppliersPage /></AdminOnlyRoute>` | ADMIN | 159 |
| `/admin/orders` | `<AdminOrdersPage />` | ADMIN, STAFF | 160 |
| `/admin/orders/:id` | `<AdminOrderDetailPage />` | ADMIN, STAFF | 161 |
| `/admin/simulate-sale` | `<AdminOnlyRoute><AdminSimulateSalePage /></AdminOnlyRoute>` | ADMIN | 162 |
| `/admin/purchase-requests` | `<AdminPurchaseRequestsPage />` | ADMIN, STAFF | 163 |
| `/admin/purchase-requests/:id` | `<AdminPurchaseRequestDetailPage />` | ADMIN, STAFF | 164 |
| `/admin/purchasing` | `<PurchasingRedirect />` | ADMIN, STAFF | 165 |
| `/admin/agent-logs` | `<AdminAgentLogsPage />` | ADMIN, STAFF | 166 |
| `/admin/agent` | `<Navigate to="/admin/agent-logs" replace />` | ADMIN, STAFF | 167 |
| `/admin/agent/*` | `<Navigate to="/admin/agent-logs" replace />` | ADMIN, STAFF | 168 |
| `/admin/users` | `<AdminOnlyRoute><AdminUsersPage /></AdminOnlyRoute>` | ADMIN | 169 |
| `/admin/change-password` | `<ChangePasswordPage />` | ADMIN, STAFF | 170 |
| `/admin/system-settings` | `<AdminOnlyRoute><AdminSystemSettingsPage /></AdminOnlyRoute>` | ADMIN | 171 |
| `/admin/notifications` | `<AdminNotificationsPage />` | ADMIN, STAFF | 172 |
| `/*` | `<Navigate to="/" replace />` | Không thấy chặn tại route | 176 |

## Tệp theo tầng

Tương đối với `apps/api/src/modules/`. Danh sách theo quy ước tên tệp, dấu — nghĩa là không thấy tệp riêng theo tên đó. Có route gọi trực tiếp service. Không suy ra mọi tệp đều được gọi.

| Module | Route | Controller | Service | Repository |
|---|---|---|---|---|
| agent | agent-frontend-summary.route.ts, agent.route.ts, purchase-proposal.route.ts | agent.controller.ts | agent-failure-log.service.ts, inventory-analysis-evidence.service.ts, purchase-proposal.service.ts | — |
| auth | auth.routes.ts | auth.controller.ts | auth.service.ts | auth.repository.ts |
| category | category.route.ts | category.controller.ts | category.service.ts | category.repository.ts |
| cron | — | — | cron.service.ts | — |
| dashboard | dashboard.route.ts | dashboard.controller.ts | dashboard.service.ts | dashboard.repository.ts |
| email | email.route.ts | email.controller.ts | email.service.ts | — |
| email-account | email-account.route.ts | email-account.controller.ts | email-account.service.ts | email-account.repository.ts |
| ingredient | ingredient-batch.route.ts, ingredient.route.ts | ingredient.controller.ts | ingredient-incident.service.ts, ingredient-internal-use.service.ts, ingredient-lot.service.ts, ingredient.service.ts | ingredient.repository.ts |
| inventory | inventory.route.ts, stocktake.route.ts | inventory.controller.ts | inventory-adjustment.service.ts, inventory-correction.service.ts, inventory-reconciliation.service.ts, inventory.service.ts, stocktake.service.ts | inventory.repository.ts |
| order | order.route.ts | order.controller.ts | order.service.ts, shipping.service.ts | order.repository.ts |
| payment | payment.route.ts | payment.controller.ts | payment-reconciliation.service.ts, payment-refund.service.ts, payment.service.ts | payment-refund.repository.ts, payment.repository.ts |
| product | product.route.ts | product.controller.ts | product-image.service.ts, product.service.ts | product.repository.ts |
| purchase | purchase.route.ts | purchase.controller.ts | automatic-purchase-draft.service.ts, purchase-intelligence.service.ts, purchase-order.service.ts, purchase-receipt-context.service.ts, purchase.service.ts | purchase.repository.ts |
| recipe | recipe.route.ts | recipe.controller.ts | recipe.service.ts | recipe.repository.ts |
| simulate-sale | simulate-sale.route.ts | simulate-sale.controller.ts | simulate-sale.service.ts | simulate-sale.repository.ts |
| supplier | supplier.route.ts | supplier.controller.ts | supplier-supply-evidence.service.ts, supplier.service.ts | supplier.repository.ts |
| system-setting | system-setting.route.ts | system-setting.controller.ts | system-setting.service.ts | system-setting.repository.ts |
| user | user.route.ts | user.controller.ts | user.service.ts | — |

## API Express • 219 đăng ký theo phương thức và URI, cộng GET /health

`apps/api/src/index.ts:84-88` — app.get('/health'). Tiền tố lấy từ bảng module. Router con tại `apps/api/src/modules/agent/agent.route.ts:56-59` — router.use(), phân nhánh internal tại `apps/api/src/modules/agent/purchase-proposal.route.ts:23-36`. Hai thao tác lô sinh từ vòng lặp tại `apps/api/src/modules/ingredient/ingredient.route.ts:69-70`. Dòng tính trong tệp ghi trên mỗi bảng. Cột handler chỉ trích phần đầu để định vị, có thể bị cắt. Không suy ra client đã gọi hoặc kết quả thực thi. `apps/api/src/modules/email/email.route.ts` chưa thấy gắn trực tiếp tại index, chưa kết luận mã thừa. Ba khai báo tương đối tại `apps/api/src/modules/email/email.route.ts:9-11` — router.get(), router.post() gồm GET /:id/email-preview, POST /:id/send-email và POST /:id/retry-email. Không cộng riêng vào số route đã gắn.

### /api/auth • auth.routes • router

`apps/api/src/modules/auth/auth.routes.ts`


| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| POST | `/api/auth/register` | `throttleAuth(10, 15 * 60_000), validateBody(registerSchema), asyncHandler(register))` | 11 |
| POST | `/api/auth/login` | `throttleAuth(20, 15 * 60_000), validateBody(loginSchema), asyncHandler(login))` | 12 |
| POST | `/api/auth/google` | `throttleAuth(20, 15 * 60_000), validateBody(googleAuthSchema), asyncHandler(google))` | 13 |
| POST | `/api/auth/forgot-password` | `throttleAuth(5, 15 * 60_000), validateBody(forgotPasswordSchema), asyncHandler(forgot))` | 14 |
| POST | `/api/auth/reset-password` | `throttleAuth(10, 15 * 60_000), validateBody(resetPasswordSchema), asyncHandler(reset))` | 15 |
| GET | `/api/auth/me` | `authMiddleware, asyncHandler(me))` | 16 |
| PATCH | `/api/auth/profile` | `authMiddleware, asyncHandler(updateProfile))` | 17 |
| PATCH | `/api/auth/change-password` | `authMiddleware, asyncHandler(changePassword))` | 18 |

### /api/agent • agent.route • router

`apps/api/src/modules/agent/agent.route.ts`

- L59 `const adminOnly = [authenticate, requireRole(['ADMIN'])];`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| POST | `/api/agent/internal/unified-purchase-plan` | `requireProposalService, asyncHandler(async (req, res)` | 84 |
| POST | `/api/agent/internal/unified-purchase-requests` | `requireProposalService, asyncHandler(async (req, res)` | 99 |
| GET | `/api/agent/internal/purchase-draft-plan/:itemType/:itemId` | `requireProposalService, asyncHandler(async (req, res)` | 150 |
| POST | `/api/agent/internal/pending-purchase-requests` | `requireProposalService, asyncHandler(async (req, res)` | 165 |
| GET | `/api/agent/internal/products/:productId/inventory-evidence` | `requireProposalService, asyncHandler(async (req, res)` | 229 |
| GET | `/api/agent/internal/ingredients/:ingredientId/open-purchase-requests` | `requireProposalService, asyncHandler(async (req, res)` | 296 |
| GET | `/api/agent/internal/ingredients/:ingredientId/reconcile-purchase-demand` | `requireProposalService, asyncHandler(async (req, res)` | 304 |
| GET | `/api/agent/internal/inventory-analysis/packaged/snapshot` | `requireProposalService, asyncHandler(async (req, res)` | 326 |
| GET | `/api/agent/internal/inventory-analysis/prepared/snapshot` | `requireProposalService, asyncHandler(async (req, res)` | 335 |
| POST | `/api/agent/inventory-analysis/packaged` | `...adminOnly, validateBody(startInventoryAnalysisSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 346 |
| POST | `/api/agent/inventory-analysis/prepared` | `...adminOnly, validateBody(startInventoryAnalysisSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 352 |
| GET | `/api/agent/inventory-analysis/status` | `...adminOnly, asyncHandler(async (req: AuthenticatedRequest, res)` | 358 |
| POST | `/api/agent/inventory-analysis/:sessionId/retry-failed` | `...adminOnly, asyncHandler(async (req: AuthenticatedRequest, res)` | 370 |
| GET | `/api/agent/logs` | `...adminOnly, asyncHandler(getLogs))` | 379 |
| GET | `/api/agent/ai-purchase-proposal` | `...adminOnly, asyncHandler(async (req: AuthenticatedRequest, res)` | 380 |
| POST | `/api/agent/ai-purchase-proposal` | `...adminOnly, asyncHandler(async (req: AuthenticatedRequest, res)` | 383 |
| POST | `/api/agent/ai-purchase-proposal/:sessionId/retry-failed` | `...adminOnly, asyncHandler(async (req: AuthenticatedRequest, res)` | 386 |
| POST | `/api/agent/ai-purchase-proposal/:sessionId/exclude-failed` | `...adminOnly, asyncHandler(async (req: AuthenticatedRequest, res)` | 389 |
| POST | `/api/agent/scan-inventory` | `...adminOnly, validateBody(scanInventorySchema), asyncHandler(scanInventory))` | 392 |
| POST | `/api/agent/recommend-reorder` | `...adminOnly, validateBody(recommendReorderSchema), asyncHandler(recommendReorder))` | 393 |
| GET | `/api/agent/recommendations` | `...adminOnly, asyncHandler(getRecommendations))` | 394 |
| POST | `/api/agent/recommendations/:id/create-purchase-request` | `...adminOnly, asyncHandler(createPurchaseRequestFromRecommendation))` | 395 |
| GET | `/api/agent/demand-risk/:ingredientId` | `...adminOnly, asyncHandler(async (req, res)` | 398 |
| GET | `/api/agent/internal/demand-risk/:ingredientId` | `requireProposalService, asyncHandler(async (req, res)` | 404 |
| GET | `/api/agent/internal/ingredients/:ingredientId/supplier-eligibility` | `requireProposalService, asyncHandler(async (req, res)` | 415 |
| GET | `/api/agent/internal/purchase-proposals/:id/status` | `requireProposalService, asyncHandler(async (req, res)` | 434 |

### /api/categories • category.route • router

`apps/api/src/modules/category/category.route.ts`

- L15 `const adminOrStaff = [authenticate, requireRole(['ADMIN', 'STAFF'])];`
- L16 `const adminOnly = [authenticate, requireRole(['ADMIN'])];`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/categories/storefront` | `asyncHandler(listStorefrontCategories))` | 19 |
| GET | `/api/categories` | `...adminOrStaff, asyncHandler(listCategories))` | 20 |
| POST | `/api/categories` | `...adminOnly, validateBody(createCategorySchema), asyncHandler(storeCategory))` | 21 |
| PUT | `/api/categories/:id` | `...adminOnly, validateBody(updateCategorySchema), asyncHandler(patchCategory))` | 22 |
| DELETE | `/api/categories/:id` | `...adminOnly, asyncHandler(removeCategory))` | 23 |

### /api/products • product.route • router

`apps/api/src/modules/product/product.route.ts`

- L11 `const adminOnly = [authenticate, requireRole(['ADMIN'])];`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/products` | `authenticateReader, asyncHandler(listProducts))` | 33 |
| GET | `/api/products/:id/deletion-eligibility` | `...adminOnly, asyncHandler(checkProductDeletion))` | 34 |
| GET | `/api/products/:id` | `authenticateReader, asyncHandler(findProduct))` | 35 |
| POST | `/api/products` | `...adminOnly, receiveProductImage, parseProductBody, validateBody(createProductSchema), asyncHandler(storeProduct))` | 36 |
| PUT | `/api/products/:id` | `...adminOnly, receiveProductImage, parseProductBody, validateUpdate, asyncHandler(patchProduct))` | 37 |
| DELETE | `/api/products/:id` | `...adminOnly, asyncHandler(removeProduct))` | 38 |
| PATCH | `/api/products/:id/schedule-delete` | `...adminOnly, asyncHandler(scheduleDeleteProduct))` | 41 |
| PATCH | `/api/products/:id/restore` | `...adminOnly, asyncHandler(restoreProduct))` | 42 |
| DELETE | `/api/products/:id/purge` | `...adminOnly, asyncHandler(purgeProduct))` | 43 |

### /api/products • recipe.route • productRecipeRoutes

`apps/api/src/modules/recipe/recipe.route.ts`


| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/products/:productId/recipes` | `authMiddleware, roleMiddleware(UserRole.ADMIN, UserRole.STAFF), asyncHandler(recipeController.listByProduct) )` | 16 |
| GET | `/api/products/:productId/recipes/active` | `authMiddleware, roleMiddleware(UserRole.ADMIN, UserRole.STAFF), asyncHandler(recipeController.getActiveByProduct) )` | 23 |
| POST | `/api/products/:productId/recipes/cost-preview` | `authMiddleware, roleMiddleware(UserRole.ADMIN, UserRole.STAFF), validateBody(previewRecipeCostSchema), asyncHandler(recipeCon` | 30 |
| POST | `/api/products/:productId/recipes` | `authMiddleware, roleMiddleware(UserRole.ADMIN), validateBody(createRecipeSchema), asyncHandler(recipeController.createVersion` | 38 |
| POST | `/api/products/:productId/recipes/:recipeId/activate` | `authMiddleware, roleMiddleware(UserRole.ADMIN), asyncHandler(recipeController.activateVersion) )` | 46 |

### /api/toppings • recipe.route • toppingRoutes

`apps/api/src/modules/recipe/recipe.route.ts`


| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/toppings` | `asyncHandler(recipeController.listToppings))` | 55 |
| GET | `/api/toppings/:id` | `asyncHandler(recipeController.getTopping))` | 56 |
| POST | `/api/toppings` | `authMiddleware, roleMiddleware(UserRole.ADMIN), validateBody(createToppingSchema), asyncHandler(recipeController.createToppin` | 58 |
| PATCH | `/api/toppings/:id` | `authMiddleware, roleMiddleware(UserRole.ADMIN), validateBody(updateToppingSchema), asyncHandler(recipeController.updateToppin` | 66 |
| DELETE | `/api/toppings/:id` | `authMiddleware, roleMiddleware(UserRole.ADMIN), asyncHandler(recipeController.deleteTopping) )` | 74 |

### /api/ingredients • ingredient.route • ingredientRoutes

`apps/api/src/modules/ingredient/ingredient.route.ts`

- L30 `ingredientRoutes.use(authMiddleware);`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/ingredients/:id/batches` | `roleMiddleware(UserRole.ADMIN, UserRole.STAFF), asyncHandler(async (req, res)` | 32 |
| GET | `/api/ingredients/:id/reconciliation` | `roleMiddleware(UserRole.ADMIN, UserRole.STAFF), asyncHandler(async (req, res)` | 36 |
| POST | `/api/ingredients/:id/adjustments` | `roleMiddleware(UserRole.ADMIN, UserRole.STAFF), validateBody(ingredientAdjustmentSchema), asyncHandler(async (req: Authentica` | 40 |
| GET | `/api/ingredients/:id/adjustments/:requestId` | `roleMiddleware(UserRole.ADMIN, UserRole.STAFF), asyncHandler(async (req, res)` | 45 |
| POST | `/api/ingredients/:id/adjustments/:requestId/approve` | `roleMiddleware(UserRole.ADMIN), asyncHandler(async (req: AuthenticatedRequest, res)` | 50 |
| POST | `/api/ingredients/:id/adjustments/:requestId/reject` | `roleMiddleware(UserRole.ADMIN), asyncHandler(async (req: AuthenticatedRequest, res)` | 55 |
| POST | `/api/ingredients/:id/transactions/:transactionId/corrections` | `roleMiddleware(UserRole.ADMIN), validateBody(ingredientCorrectionSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 60 |
| GET | `/api/ingredients/:id/batches/:batchId/trace` | `roleMiddleware(UserRole.ADMIN, UserRole.STAFF), asyncHandler(async (req, res)` | 65 |
| POST | `/api/ingredients/:id/batches/:batchId/quarantine` | `roleMiddleware(UserRole.ADMIN), validateBody(lotTransitionSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 70 |
| POST | `/api/ingredients/:id/batches/:batchId/recall` | `roleMiddleware(UserRole.ADMIN), validateBody(lotTransitionSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 70 |
| POST | `/api/ingredients/:id/returns` | `roleMiddleware(UserRole.ADMIN), validateBody(lotReturnSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 76 |
| DELETE | `/api/ingredients/:id/batches/:batchId` | `roleMiddleware(UserRole.ADMIN), asyncHandler(async (req, res)` | 81 |
| POST | `/api/ingredients/:id/internal-use` | `roleMiddleware(UserRole.ADMIN), validateBody(ingredientInternalUseSchema), asyncHandler(async (req: AuthenticatedRequest, res` | 86 |
| POST | `/api/ingredients/:id/incidents` | `roleMiddleware(UserRole.ADMIN, UserRole.STAFF), validateBody(ingredientIncidentSchema), asyncHandler(async (req: Authenticate` | 92 |
| GET | `/api/ingredients/:id/incidents/:incidentId` | `roleMiddleware(UserRole.ADMIN, UserRole.STAFF), asyncHandler(async (req, res)` | 97 |
| POST | `/api/ingredients/:id/incidents/:incidentId/approve` | `roleMiddleware(UserRole.ADMIN), asyncHandler(async (req: AuthenticatedRequest, res)` | 101 |
| GET | `/api/ingredients` | `roleMiddleware(UserRole.ADMIN, UserRole.STAFF), asyncHandler(ingredientController.list) )` | 107 |
| GET | `/api/ingredients/:id` | `roleMiddleware(UserRole.ADMIN, UserRole.STAFF), asyncHandler(ingredientController.getById) )` | 113 |
| GET | `/api/ingredients/:id/transactions` | `roleMiddleware(UserRole.ADMIN, UserRole.STAFF), asyncHandler(ingredientController.getTransactions) )` | 119 |
| POST | `/api/ingredients` | `roleMiddleware(UserRole.ADMIN), validateBody(createIngredientSchema), asyncHandler(ingredientController.create) )` | 125 |
| PATCH | `/api/ingredients/:id` | `roleMiddleware(UserRole.ADMIN), validateBody(updateIngredientSchema), asyncHandler(ingredientController.update) )` | 132 |
| DELETE | `/api/ingredients/:id` | `roleMiddleware(UserRole.ADMIN), asyncHandler(ingredientController.remove) )` | 139 |
| POST | `/api/ingredients/:id/import` | `roleMiddleware(UserRole.ADMIN, UserRole.STAFF), validateBody(importIngredientSchema), asyncHandler(ingredientController.impor` | 145 |
| POST | `/api/ingredients/:id/waste` | `roleMiddleware(UserRole.ADMIN, UserRole.STAFF), validateBody(wasteIngredientSchema), asyncHandler(ingredientController.record` | 152 |

### /api/inventories • inventory.route • inventoryRoutes

`apps/api/src/modules/inventory/inventory.route.ts`

- L13 `const canViewInventory = [authenticate, requireRole(['ADMIN', 'STAFF'])];`
- L14 `const adminOnly = [authenticate, requireRole(['ADMIN'])];`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/inventories` | `...canViewInventory, asyncHandler(listInventories))` | 16 |
| GET | `/api/inventories/:id/suggest-threshold` | `...adminOnly, asyncHandler(suggestThreshold))` | 17 |
| GET | `/api/inventories/:id` | `...canViewInventory, asyncHandler(findInventory))` | 18 |
| POST | `/api/inventories/import` | `...adminOnly, validateBody(importInventorySchema), asyncHandler(importStock))` | 19 |
| POST | `/api/inventories/adjust` | `...adminOnly, validateBody(adjustInventorySchema), asyncHandler(adjustStock))` | 20 |
| POST | `/api/inventories/reconcile` | `...adminOnly, validateBody(reconcileStockSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 21 |
| POST | `/api/inventories/threshold` | `...adminOnly, validateBody(updateThresholdSchema), asyncHandler(updateThreshold))` | 24 |

### /api/inventory-transactions • inventory.route • inventoryTransactionRoutes

`apps/api/src/modules/inventory/inventory.route.ts`

- L13 `const canViewInventory = [authenticate, requireRole(['ADMIN', 'STAFF'])];`
- L14 `const adminOnly = [authenticate, requireRole(['ADMIN'])];`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/inventory-transactions` | `...canViewInventory, asyncHandler(listInventoryTransactions))` | 26 |

### /api/orders • order.route • router

`apps/api/src/modules/order/order.route.ts`


| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| POST | `/api/orders` | `authenticate, validateBody(createOrderSchema), asyncHandler(storeOrder))` | 22 |
| GET | `/api/orders/me` | `authenticate, asyncHandler(listMyOrders))` | 23 |
| GET | `/api/orders/by-request/:requestId` | `authenticate, asyncHandler(findOrderByRequest))` | 24 |
| GET | `/api/orders` | `authenticate, requireRole(['ADMIN', 'STAFF']), asyncHandler(listOrders))` | 25 |
| GET | `/api/orders/:id` | `authenticate, asyncHandler(findOrder))` | 26 |
| POST | `/api/orders/:id/operations` | `authenticate, requireRole(['ADMIN', 'STAFF']), validateBody(orderOperationSchema), asyncHandler(async (req: AuthenticatedRequ` | 27 |
| POST | `/api/orders/:id/operations/:operationId/approve` | `authenticate, requireRole(['ADMIN']), validateBody(approveOperationSchema), asyncHandler(async (req: AuthenticatedRequest, re` | 36 |
| PATCH | `/api/orders/:id/items` | `authenticate, requireRole(['ADMIN', 'STAFF']), validateBody(editItemsSchema), asyncHandler(async (req: AuthenticatedRequest, ` | 41 |
| POST | `/api/orders/:id/items/:itemId/prepare` | `authenticate, requireRole(['ADMIN', 'STAFF']), validateBody(prepareItemSchema), asyncHandler(async (req: AuthenticatedRequest` | 46 |
| POST | `/api/orders/:id/confirm-payment` | `authenticate, requireRole(['ADMIN', 'STAFF']), validateBody(confirmPaymentSchema), asyncHandler(confirmOrderPaymentHandler) )` | 51 |
| PATCH | `/api/orders/:id/status` | `authenticate, requireRole(['ADMIN', 'STAFF']), validateBody(orderStatusSchema), asyncHandler(patchOrderStatus) )` | 58 |

### /api/payments • payment.route • router

`apps/api/src/modules/payment/payment.route.ts`


| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/payments/webhook/vnpay-ipn` | `asyncHandler(vnpayIpnHandler))` | 30 |
| POST | `/api/payments/create-url` | `authenticate, validateBody(createPaymentUrlSchema), asyncHandler(createPaymentUrlHandler))` | 33 |
| GET | `/api/payments/order/:orderId` | `authenticate, asyncHandler(findPaymentByOrder))` | 34 |
| POST | `/api/payments/:id/reconcile` | `authenticate, requireRole(['ADMIN']), asyncHandler(reconcilePaymentHandler))` | 35 |
| POST | `/api/payments/:id/refunds` | `authenticate, requireRole(['ADMIN']), validateBody(requestRefundSchema), asyncHandler(requestRefundHandler))` | 36 |
| GET | `/api/payments/:id/refunds/:refundId` | `authenticate, requireRole(['ADMIN']), asyncHandler(getRefundHandler))` | 37 |
| POST | `/api/payments/:id/refunds/:refundId/execute` | `authenticate, requireRole(['ADMIN']), asyncHandler(executeRefundHandler))` | 38 |
| POST | `/api/payments/:id/refunds/:refundId/reconcile` | `authenticate, requireRole(['ADMIN']), asyncHandler(reconcileRefundHandler))` | 39 |
| POST | `/api/payments/:id/refunds/:refundId/attest-cash` | `authenticate, requireRole(['ADMIN']), validateBody(attestCashRefundSchema), asyncHandler(attestCashRefundHandler))` | 40 |
| POST | `/api/payments/:id/mark-refunded` | `authenticate, requireRole(['ADMIN']), validateBody(markRefundedSchema), asyncHandler(markPaymentRefundedHandler) )` | 41 |
| PATCH | `/api/payments/:id/status` | `authenticate, requireRole(['ADMIN', 'STAFF']), validateBody(paymentStatusSchema), asyncHandler(patchPaymentStatus) )` | 48 |

### /api/purchase-requests • purchase.route • router

`apps/api/src/modules/purchase/purchase.route.ts`

- L24 `const canView = [authenticate, requireRole(['ADMIN', 'STAFF'])];`
- L25 `const adminOnly = [authenticate, requireRole(['ADMIN'])];`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/purchase-requests` | `...adminOnly, asyncHandler(listPurchaseRequests))` | 110 |
| POST | `/api/purchase-requests/sourcing-holds` | `...adminOnly, validateBody(purchasingHoldSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 111 |
| POST | `/api/purchase-requests/demand-aggregations` | `...adminOnly, validateBody(purchasingAggregationSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 115 |
| GET | `/api/purchase-requests/shelf-life-rules` | `...adminOnly, asyncHandler(async (req: AuthenticatedRequest, res)` | 119 |
| POST | `/api/purchase-requests/shelf-life-rules` | `...adminOnly, validateBody(poShelfLifeRuleSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 123 |
| POST | `/api/purchase-requests/:id/assign-supplier` | `...adminOnly, validateBody(purchasingAssignSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 127 |
| GET | `/api/purchase-requests/ingredients/:ingredientId/eligible-suppliers` | `...adminOnly, asyncHandler(async (req, res)` | 131 |
| POST | `/api/purchase-requests/:id/select-supplier` | `...adminOnly, validateBody(poSelectSupplierSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 149 |
| GET | `/api/purchase-requests/:id/po-readiness` | `...adminOnly, asyncHandler(async (req: AuthenticatedRequest, res)` | 153 |
| GET | `/api/purchase-requests/:id` | `...adminOnly, asyncHandler(findPurchaseRequest))` | 156 |
| POST | `/api/purchase-requests` | `...adminOnly, validateBody(createPurchaseRequestSchema), asyncHandler(storePurchaseRequest))` | 157 |
| PATCH | `/api/purchase-requests/:id/approve` | `...adminOnly, asyncHandler(approvePurchaseRequest))` | 158 |
| PATCH | `/api/purchase-requests/:id/reject` | `...adminOnly, validateBody(rejectPurchaseRequestSchema), asyncHandler(rejectPurchaseRequest))` | 159 |
| PATCH | `/api/purchase-requests/:id/mark-sent` | `...adminOnly, asyncHandler(markPurchaseRequestSent))` | 160 |
| PATCH | `/api/purchase-requests/:id/receive` | `...canView, validateBody(receivePurchaseRequestSchema), asyncHandler(receivePurchaseRequest))` | 161 |
| POST | `/api/purchase-requests/:id/mark-paid` | `...adminOnly, validateBody(markPurchaseRequestPaidSchema), asyncHandler(markPurchaseRequestPaid))` | 162 |
| PATCH | `/api/purchase-requests/:id/complete` | `...adminOnly, asyncHandler(completePurchaseRequest))` | 163 |
| DELETE | `/api/purchase-requests/:id` | `...adminOnly, asyncHandler(removePurchaseRequest))` | 164 |
| GET | `/api/purchase-requests/:id/email-preview` | `...adminOnly, asyncHandler(getEmailPreview))` | 167 |
| POST | `/api/purchase-requests/:id/send-email` | `...adminOnly, asyncHandler(sendEmail))` | 168 |
| POST | `/api/purchase-requests/:id/retry-email` | `...adminOnly, asyncHandler(retryEmail))` | 169 |

### /api/purchase-orders • purchase.route • purchaseOrderRoutes

`apps/api/src/modules/purchase/purchase.route.ts`

- L24 `const canView = [authenticate, requireRole(['ADMIN', 'STAFF'])];`
- L25 `const adminOnly = [authenticate, requireRole(['ADMIN'])];`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/purchase-orders` | `...canView, asyncHandler(async (req: AuthenticatedRequest, res)` | 30 |
| POST | `/api/purchase-orders` | `...adminOnly, validateBody(poCreateSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 33 |
| POST | `/api/purchase-orders/consolidate` | `...adminOnly, validateBody(poConsolidateSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 37 |
| GET | `/api/purchase-orders/:id` | `...adminOnly, asyncHandler(async (req: AuthenticatedRequest, res)` | 41 |
| GET | `/api/purchase-orders/:id/email-preview` | `...adminOnly, asyncHandler(async (req: AuthenticatedRequest, res)` | 44 |
| PATCH | `/api/purchase-orders/:id/email-recipient` | `...adminOnly, validateBody(poEmailRecipientSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 47 |
| POST | `/api/purchase-orders/:id/send-email` | `...adminOnly, validateBody(poEmailSendSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 51 |
| GET | `/api/purchase-orders/:id/receipt-context` | `...canView, asyncHandler(async (req: AuthenticatedRequest, res)` | 56 |
| POST | `/api/purchase-orders/:id/dispatch` | `...adminOnly, validateBody(poDispatchSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 60 |
| POST | `/api/purchase-orders/:id/confirm` | `...adminOnly, validateBody(poDecisionSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 64 |
| POST | `/api/purchase-orders/:id/reject` | `...adminOnly, validateBody(poDecisionSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 68 |
| POST | `/api/purchase-orders/:id/cancel` | `...adminOnly, validateBody(poCancelSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 72 |
| POST | `/api/purchase-orders/:id/request-cancel` | `...adminOnly, validateBody(poCancelSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 76 |
| POST | `/api/purchase-orders/:id/cancellation-resolution` | `...adminOnly, validateBody(poCancelResolutionSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 80 |
| POST | `/api/purchase-orders/:id/receipts` | `...canView, validateBody(poReceiptSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 84 |
| POST | `/api/purchase-orders/:id/discrepancies` | `...canView, validateBody(poDiscrepancySchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 90 |
| POST | `/api/purchase-orders/:id/overdelivery-amendments` | `...adminOnly, validateBody(poOverdeliveryAmendmentSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 96 |
| POST | `/api/purchase-orders/:id/returns` | `...adminOnly, validateBody(poReturnSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 101 |
| POST | `/api/purchase-orders/:id/invoices/reconcile` | `...adminOnly, validateBody(poInvoiceSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 105 |

### /api/suppliers • supplier.route • supplierRoutes

`apps/api/src/modules/supplier/supplier.route.ts`

- L19 `const canView = [authenticate, requireRole(['ADMIN'])];`
- L20 `const adminOnly = [authenticate, requireRole(['ADMIN'])];`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/suppliers` | `...canView, asyncHandler(listSuppliers))` | 22 |
| GET | `/api/suppliers/ingredients/:ingredientId/eligibility` | `...adminOnly, asyncHandler(async (req, res)` | 24 |
| GET | `/api/suppliers/:id` | `...canView, asyncHandler(findSupplier))` | 28 |
| GET | `/api/suppliers/:supplierId/products` | `...canView, asyncHandler(listProductsBySupplier))` | 29 |
| POST | `/api/suppliers/:supplierId/products/:productId/terms-suggestion` | `...adminOnly, asyncHandler(async (req: AuthenticatedRequest, res)` | 30 |
| POST | `/api/suppliers` | `...adminOnly, validateBody(createSupplierSchema), asyncHandler(storeSupplier))` | 57 |
| PUT | `/api/suppliers/:id` | `...adminOnly, validateBody(updateSupplierSchema), asyncHandler(patchSupplier))` | 58 |
| DELETE | `/api/suppliers/:id` | `...adminOnly, asyncHandler(removeSupplier))` | 59 |

### /api/supplier-products • supplier.route • supplierProductRoutes

`apps/api/src/modules/supplier/supplier.route.ts`

- L19 `const canView = [authenticate, requireRole(['ADMIN'])];`
- L20 `const adminOnly = [authenticate, requireRole(['ADMIN'])];`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/supplier-products` | `...canView, asyncHandler(listSupplierProducts))` | 61 |
| GET | `/api/supplier-products/:id/supply-evidence` | `...adminOnly, asyncHandler(async (req, res)` | 62 |
| POST | `/api/supplier-products/:id/supply-evidence` | `...adminOnly, validateBody(supplyEvidenceInput), asyncHandler(async (req: AuthenticatedRequest, res)` | 65 |
| POST | `/api/supplier-products` | `...adminOnly, validateBody(createSupplierProductSchema), asyncHandler(storeSupplierProduct))` | 71 |
| POST | `/api/supplier-products/with-evidence` | `...adminOnly, validateBody(z.strictObject(` | 72 |
| PUT | `/api/supplier-products/:id` | `...adminOnly, validateBody(updateSupplierProductSchema), asyncHandler(patchSupplierProduct))` | 84 |
| DELETE | `/api/supplier-products/:id` | `...adminOnly, asyncHandler(removeSupplierProduct))` | 85 |

### /api/products • supplier.route • productSupplierRoutes

`apps/api/src/modules/supplier/supplier.route.ts`

- L19 `const canView = [authenticate, requireRole(['ADMIN'])];`
- L20 `const adminOnly = [authenticate, requireRole(['ADMIN'])];`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/products/:productId/suppliers` | `...canView, asyncHandler(listSuppliersByProduct))` | 88 |

### /api/simulate-sale • simulate-sale.route • router

`apps/api/src/modules/simulate-sale/simulate-sale.route.ts`


| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/simulate-sale/sellable-products` | `authenticate, requireRole(['ADMIN']), asyncHandler(getSellableSimulateSaleProducts))` | 9 |
| GET | `/api/simulate-sale/pending-restore` | `authenticate, requireRole(['ADMIN']), asyncHandler(getPendingSimulateSaleRestore))` | 10 |
| POST | `/api/simulate-sale/preview` | `authenticate, requireRole(['ADMIN']), validateBody(randomPreviewSchema), asyncHandler(previewSimulateSale))` | 11 |
| POST | `/api/simulate-sale` | `authenticate, requireRole(['ADMIN']), validateBody(simulateSaleSchema), asyncHandler(runSimulateSale))` | 12 |
| POST | `/api/simulate-sale/restore-batch` | `authenticate, requireRole(['ADMIN']), validateBody(restoreBatchSchema), asyncHandler(restoreSimulateSaleBatch))` | 13 |
| POST | `/api/simulate-sale/:transactionId/restore` | `authenticate, requireRole(['ADMIN']), asyncHandler(restoreSimulateSale))` | 14 |

### /api/system-settings • system-setting.route • router

`apps/api/src/modules/system-setting/system-setting.route.ts`

- L9 `const adminOnly = [authenticate, requireRole(['ADMIN'])];`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/system-settings` | `...adminOnly, asyncHandler(listSystemSettings))` | 11 |
| GET | `/api/system-settings/:key` | `...adminOnly, asyncHandler(findSystemSetting))` | 12 |
| PATCH | `/api/system-settings/:key` | `...adminOnly, validateBody(updateSystemSettingSchema), asyncHandler(patchSystemSetting))` | 13 |

### /api/purchase-order-email-account • email-account.route • router

`apps/api/src/modules/email-account/email-account.route.ts`

- L19 `const adminOnly = [authenticate, requireRole(['ADMIN'])];`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/purchase-order-email-account` | `...adminOnly, asyncHandler(getEmailAccountStatus))` | 21 |
| POST | `/api/purchase-order-email-account/verify` | `...adminOnly, validateBody(verifyEmailAccountSchema), asyncHandler(verifyEmailAccount))` | 22 |
| POST | `/api/purchase-order-email-account/activate` | `...adminOnly, validateBody(activateEmailAccountSchema), asyncHandler(activateEmailAccount))` | 23 |
| PATCH | `/api/purchase-order-email-account/credential` | `...adminOnly, validateBody(updateEmailCredentialSchema), asyncHandler(patchEmailAccountCredential))` | 24 |
| GET | `/api/purchase-order-email-account/history` | `...adminOnly, asyncHandler(listEmailAccountHistory))` | 25 |

### /api/users • user.route • router

`apps/api/src/modules/user/user.route.ts`

- L9 `const adminOnly = [authenticate, requireRole(['ADMIN'])];`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/users` | `...adminOnly, asyncHandler(listUsers))` | 11 |
| POST | `/api/users` | `...adminOnly, validateBody(createUserSchema), asyncHandler(storeUser))` | 12 |
| PUT | `/api/users/:id` | `...adminOnly, validateBody(updateUserSchema), asyncHandler(patchUser))` | 13 |
| DELETE | `/api/users/:id` | `...adminOnly, asyncHandler(removeUser))` | 14 |

### /api/dashboard • dashboard.route • router

`apps/api/src/modules/dashboard/dashboard.route.ts`

- L15 `const adminOnly = [authenticate, requireRole(['ADMIN'])];`
- L16 `const canView = [authenticate, requireRole(['ADMIN', 'STAFF'])];`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/dashboard/staff-summary` | `...canView, asyncHandler(getStaffSummary))` | 19 |
| GET | `/api/dashboard/analytics/overview` | `...adminOnly, asyncHandler(getAnalyticsOverview))` | 22 |
| GET | `/api/dashboard/analytics/finance` | `...adminOnly, asyncHandler(getAnalyticsFinance))` | 23 |
| GET | `/api/dashboard/analytics/products` | `...adminOnly, asyncHandler(getAnalyticsProducts))` | 24 |
| GET | `/api/dashboard/analytics/inventory` | `...adminOnly, asyncHandler(getAnalyticsInventory))` | 25 |
| GET | `/api/dashboard/analytics/trends` | `...adminOnly, asyncHandler(getAnalyticsTrends))` | 26 |
| GET | `/api/dashboard/analytics/insights` | `...adminOnly, asyncHandler(getAnalyticsInsights))` | 27 |

### /api/ingredient-batches • ingredient-batch.route • ingredientBatchRoutes

`apps/api/src/modules/ingredient/ingredient-batch.route.ts`

- L11 `ingredientBatchRoutes.use(authMiddleware, roleMiddleware(UserRole.ADMIN, UserRole.STAFF));`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/ingredient-batches` | `asyncHandler(async (req, res)` | 39 |
| GET | `/api/ingredient-batches/expiring` | `asyncHandler(async (req, res)` | 55 |
| GET | `/api/ingredient-batches/:id` | `asyncHandler(async (req, res)` | 67 |
| GET | `/api/ingredient-batches/:id/transactions` | `asyncHandler(async (req, res)` | 76 |

### /api/stocktakes • stocktake.route • stocktakeRoutes

`apps/api/src/modules/inventory/stocktake.route.ts`

- L14 `stocktakeRoutes.use(authMiddleware, roleMiddleware(UserRole.ADMIN, UserRole.STAFF));`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/stocktakes` | `asyncHandler(async (req: AuthenticatedRequest, res)` | 15 |
| POST | `/api/stocktakes` | `(_req, res)` | 24 |
| GET | `/api/stocktakes/:id` | `asyncHandler(async (req: AuthenticatedRequest, res)` | 27 |
| POST | `/api/stocktakes/:id/entries` | `validateBody(stocktakeEntrySchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 30 |
| POST | `/api/stocktakes/:id/submit` | `validateBody(stocktakeSubmitSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 33 |
| POST | `/api/stocktakes/:id/approve` | `roleMiddleware(UserRole.ADMIN), validateBody(stocktakeSubmitSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 36 |
| POST | `/api/stocktakes/:id/reject` | `roleMiddleware(UserRole.ADMIN), validateBody(stocktakeDecisionSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 40 |
| POST | `/api/stocktakes/:id/reopen` | `roleMiddleware(UserRole.ADMIN), validateBody(stocktakeDecisionSchema), asyncHandler(async (req: AuthenticatedRequest, res)` | 44 |

### /api/agent • agent-frontend-summary.route • router

`apps/api/src/modules/agent/agent-frontend-summary.route.ts`


| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/agent/workflow-runs` | `authentication, requireRole(['ADMIN']), asyncHandler(async (req, res)` | 799 |
| POST | `/api/agent/workflow-verification` | `authentication, requireRole(['ADMIN']), asyncHandler(async (req, res)` | 835 |
| GET | `/api/agent/executions/:runId/summary` | `authentication, requireRole(['ADMIN']), asyncHandler(async (req, res)` | 845 |

### /api/agent • purchase-proposal.route • router

`apps/api/src/modules/agent/purchase-proposal.route.ts`

- L37 `const admin = [authenticate, requireRole(['ADMIN'])];`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/agent/purchase-proposals/:id` | `...admin, asyncHandler(async (req, res)` | 38 |
| POST | `/api/agent/purchase-proposals/:id/approve` | `...admin, asyncHandler(async (req: AuthenticatedRequest, res)` | 41 |
| POST | `/api/agent/purchase-proposals/:id/reject` | `...admin, asyncHandler(async (req: AuthenticatedRequest, res)` | 45 |
| POST | `/api/agent/purchase-proposals/:id/execute` | `...admin, asyncHandler(async (req, res)` | 49 |

### /api/agent • graph-purchasing-admin • router

`apps/api/src/modules/agent/graph-purchasing-admin.ts`

- L139 `const admin = [authenticate, requireRole(['ADMIN'])];`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| GET | `/api/agent/graph-purchasing` | `...admin, asyncHandler(async (req, res)` | 142 |
| GET | `/api/agent/graph-purchasing/:graphId` | `...admin, asyncHandler(async (req, res)` | 199 |
| POST | `/api/agent/graph-purchasing/:graphId/:decision` | `...admin, asyncHandler(async (req: AuthenticatedRequest, res)` | 246 |

### /api/agent/internal/purchase-proposals • purchase-proposal.route • internal

`apps/api/src/modules/agent/purchase-proposal.route.ts`

- L23 `internal.use(requireProposalService);`
- L37 `const admin = [authenticate, requireRole(['ADMIN'])];`

| HTTP | URI | Middleware và đầu handler | Dòng |
|---|---|---|---|
| POST | `/api/agent/internal/purchase-proposals` | `asyncHandler(async (req, res)` | 24 |
| GET | `/api/agent/internal/purchase-proposals/:id` | `asyncHandler(async (req, res)` | 28 |
| PUT | `/api/agent/internal/purchase-proposals/:id` | `asyncHandler(async (req, res)` | 29 |
| POST | `/api/agent/internal/purchase-proposals/:id/execute` | `asyncHandler(async (req, res)` | 33 |

## Agent HTTP

`apps/agent/src/server.ts:76-136` — handleRequest() phân biệt health, token nội bộ, danh tính và sự kiện. Dòng dưới đây là nhánh so khớp URL, kể cả biểu thức chính quy chuẩn hóa thành :id.

| Phương thức | URI | Dòng |
|---|---|---|
| GET | `/health` | 90 |
| POST | `/internal/agent/logs` | 100 |
| POST | `/internal/agent/business-event` | 102 |
| POST | `/internal/agent/workflow-verification` | 136 |
| GET | `/internal/agent/ai-purchase-proposal` | 167 |
| POST | `/internal/agent/ai-purchase-proposal` | 167 |
| POST | `/internal/agent/ai-purchase-proposal/:id/retry-failed` | 181 |
| POST | `/internal/agent/ai-purchase-proposal/:id/exclude-failed` | 188 |
| POST | `/internal/agent/inventory-analysis` | 197 |
| GET | `/internal/agent/inventory-analysis/status` | 207 |
| POST | `/internal/agent/inventory-analysis/:id/retry-failed` | 222 |
| POST | `/internal/agent/scan-inventory` | 233 |
| POST | `/internal/agent/graph-proposal-review` | 238 |
| POST | `/internal/agent/graph-purchasing-resume` | 246 |
| POST | `/internal/agent/graph-proposal-risk-review` | 265 |
| GET | `/internal/agent/logs` | 272 |
| POST | `/internal/agent/recommend-reorder` | 277 |
| GET | `/internal/agent/recommendations` | 283 |
| POST | `/internal/agent/purchase-proposals/:id/execute` | 288 |
| POST | `/internal/agent/recommendations/:id/create-purchase-request` | 297 |

## Tác vụ nền và tích hợp

- `apps/api/src/index.ts:90-102` — scheduleJobs(), startGraphPurchasingContinuations(). `apps/api/src/modules/cron/cron.service.ts:60-118` — lịch dọn sản phẩm và hết hạn thanh toán có cờ bật, lịch mặc định lần lượt 0 giờ và mỗi 5 phút. Có nhánh hủy đơn chưa thanh toán. Dọn ảnh mỗi 5 phút. RUN_CRON_ON_START có thể kích hoạt thêm quét kho ngay lúc chạy. `apps/api/src/modules/agent/graph-purchasing-admin.ts:305-305` — setInterval() gọi tick mỗi 10 giây.
- `apps/agent/src/worker.ts:27-57` — runScan('MANUAL') hoặc initInventoryScanJob(). `apps/agent/src/jobs/inventory-scan.job.ts:10-44` — cron.schedule() theo cấu hình, bỏ qua khi tắt hoặc đang bận.
- `apps/agent/src/server.ts:375-378` — phục hồi cảnh báo, startPurchaseScanWorker(), startInventoryAnalysisWorker(). Vòng lấy việc setInterval() tại `apps/agent/src/services/purchase-scan-session.ts:569-569` và `apps/agent/src/services/inventory-analysis-session.ts:569-569`.
- Google và email xác thực tại `apps/api/src/modules/auth/auth.google.ts:17-17` — fetch(), `apps/api/src/modules/auth/auth.service.ts:67-67` — sendMail(). SMTP mua hàng theo module email. VNPay IPN tại `apps/api/src/modules/payment/payment.route.ts:30-30` — router.get(), gọi nhà cung cấp tại `apps/api/src/modules/payment/payment-provider.ts:28-28` — fetch().
- Agent gọi API đề xuất mua tại `apps/agent/src/integrations/backend/purchase-proposal-client.ts:26-26` — fetch(). Nhánh gọi Anthropic hoặc chat/completions tại `apps/agent/src/integrations/llm/llm-recommendation.ts:49-57` — fetch().

## Mô hình dữ liệu

Trong mỗi khối, tên trường đi kèm kiểu đích, ? là tùy chọn, [] là danh sách. @relation ghi khóa tham chiếu và hành vi xóa nếu khai báo. @id là khóa chính, @unique là duy nhất, @@ áp dụng cấp bảng. Index thường không bảo đảm duy nhất. Bảng tập trung vào liên kết, trường enum và khóa, không liệt kê toàn bộ thuộc tính.

59 model, 20 enum.

### enum CategoryKind

`packages/database/prisma/schema/category.prisma:1-4`

`PRODUCT` · `INGREDIENT`

### model Category

`packages/database/prisma/schema/category.prisma:6-20`

`id String @id @default(cuid())`

`kind CategoryKind @default(PRODUCT)`

`products Product[]`

`ingredients Ingredient[]`

`@@unique([name, kind])`

### enum InventoryTransactionType

`packages/database/prisma/schema/inventory.prisma:1-14`

`IMPORT` · `ORDER` · `CANCEL` · `DAMAGE` · `ADJUSTMENT` · `SIMULATE_SALE` · `CONSUME` · `WASTE` · `RETURN` · `RESERVE` · `RELEASE` · `RETURN_OUT`

### enum WasteReason

`packages/database/prisma/schema/inventory.prisma:16-21`

`CUSTOMER_CANCELLED` · `STAFF_ERROR` · `EXPIRED` · `DAMAGED`

### enum StockCountStatus

`packages/database/prisma/schema/inventory.prisma:23-31`

`DRAFT` · `PENDING` · `COMPLETED` · `CANCELLED` · `PENDING_APPROVAL` · `REJECTED` · `NEEDS_INVESTIGATION`

### model Ingredient

`packages/database/prisma/schema/inventory.prisma:33-68`

`id String @id @default(cuid())`

`sku String @unique`

`category Category? @relation(fields: [categoryId], references: [id], onDelete: Restrict)`

`batches IngredientBatch[]`

`recipeItems RecipeIngredient[]`

`toppingItems ToppingIngredient[]`

`transactions InventoryTransaction[]`

`supplierLinks SupplierIngredient[]`

`purchaseItems PurchaseRequestItem[]`

`stockCountItems StockCountItem[]`

`@@index([categoryId])`

### model IngredientBatch

`packages/database/prisma/schema/inventory.prisma:70-100`

`id String @id @default(cuid())`

`ingredient Ingredient @relation(fields: [ingredientId], references: [id])`

`goodsReceipt GoodsReceipt? @relation(fields: [goodsReceiptId], references: [id])`

`purchaseRequestItem PurchaseRequestItem? @relation(fields: [purchaseRequestItemId], references: [id])`

`transactions InventoryTransaction[]`

`lotEvents LotEvent[]`

`sourceReturns LotReturn[] @relation("LotReturnSourceBatch")`

`returnedStock LotReturn? @relation("LotReturnTargetBatch")`

`@@index([ingredientId])`

`@@index([expirationDate])`

### model InventoryTransaction

`packages/database/prisma/schema/inventory.prisma:102-137`

`id String @id @default(cuid())`

`ingredient Ingredient? @relation(fields: [ingredientId], references: [id])`

`batch IngredientBatch? @relation(fields: [batchId], references: [id])`

`type InventoryTransactionType`

`performedByUser User? @relation("InventoryTransactionPerformedBy", fields: [performedBy], references: [id])`

`idempotencyKey String? @unique`

`wasteReason WasteReason?`

`sourceReturns LotReturn[] @relation("LotReturnSource")`

`returnRecord LotReturn? @relation("LotReturnMovement")`

`legacyBatch InventoryBatch? @relation(fields: [legacyBatchId], references: [id])`

`@@index([ingredientId, createdAt])`

`@@index([ingredientId, movementSeq])`

`@@index([referenceType, referenceId])`

`@@index([orderItemId])`

`@@index([type, createdAt])`

### model LotEvent

`packages/database/prisma/schema/inventory.prisma:139-152`

`id String @id @default(cuid())`

`batch IngredientBatch @relation(fields: [batchId], references: [id], onDelete: Restrict)`

`requestId String @unique`

`@@index([batchId, createdAt])`

### model LotReturn

`packages/database/prisma/schema/inventory.prisma:154-173`

`id String @id @default(cuid())`

`requestId String @unique`

`sourceTransaction InventoryTransaction @relation("LotReturnSource", fields: [sourceTransactionId], references: [id], onDelete: Restrict)`

`sourceBatch IngredientBatch @relation("LotReturnSourceBatch", fields: [sourceBatchId], references: [id], onDelete: Restrict)`

`targetBatchId String @unique`

`targetBatch IngredientBatch @relation("LotReturnTargetBatch", fields: [targetBatchId], references: [id], onDelete: Restrict)`

`transactionId String @unique`

`transaction InventoryTransaction @relation("LotReturnMovement", fields: [transactionId], references: [id], onDelete: Restrict)`

`@@index([sourceTransactionId])`

### model StockCount

`packages/database/prisma/schema/inventory.prisma:175-203`

`id String @id @default(cuid())`

`code String @unique`

`status StockCountStatus @default(DRAFT)`

`createdBy User @relation("StockCountCreatedBy", fields: [createdById], references: [id])`

`approvedBy User? @relation("StockCountApprovedBy", fields: [approvedById], references: [id])`

`items StockCountItem[]`

`stocktakeEntries StocktakeEntry[]`

`stocktakeRequests StocktakeRequest[]`

`@@index([status])`

### model StocktakeEntry

`packages/database/prisma/schema/inventory.prisma:207-233`

`id String @id @default(cuid())`

`stockCount StockCount @relation(fields: [stockCountId], references: [id], onDelete: Restrict)`

`history StocktakeEntryHistory[]`

`@@unique([stockCountId, batchId])`

`@@index([stockCountId, ingredientId])`

### model StocktakeEntryHistory

`packages/database/prisma/schema/inventory.prisma:235-247`

`id String @id @default(cuid())`

`entry StocktakeEntry @relation(fields: [entryId], references: [id], onDelete: Restrict)`

`@@unique([entryId, revision])`

### model StocktakeRequest

`packages/database/prisma/schema/inventory.prisma:249-258`

`requestId String @id`

`stockCount StockCount @relation(fields: [stockCountId], references: [id], onDelete: Restrict)`

`@@index([stockCountId, action])`

### model StockCountItem

`packages/database/prisma/schema/inventory.prisma:260-275`

`id String @id @default(cuid())`

`stockCount StockCount @relation(fields: [stockCountId], references: [id], onDelete: Cascade)`

`ingredient Ingredient @relation(fields: [ingredientId], references: [id])`

`@@unique([stockCountId, ingredientId])`

`@@index([ingredientId])`

### model Inventory

`packages/database/prisma/schema/inventory.prisma:280-293`

`id String @id @default(cuid())`

`productId String @unique`

`product Product @relation(fields: [productId], references: [id])`

`purchaseRequestItems PurchaseRequestItem[]`

`batches InventoryBatch[]`

### model InventoryBatch

`packages/database/prisma/schema/inventory.prisma:295-310`

`id String @id @default(cuid())`

`inventory Inventory @relation(fields: [inventoryId], references: [id])`

`transactions InventoryTransaction[]`

`@@index([inventoryId])`

`@@index([expirationDate])`

### enum OrderStatus

`packages/database/prisma/schema/order.prisma:1-7`

`PENDING` · `PROCESSING` · `PREPARING` · `COMPLETED` · `CANCELLED`

### enum ConsumptionStatus

`packages/database/prisma/schema/order.prisma:9-13`

`PENDING` · `COMMITTED` · `VOIDED`

### enum PaymentStatus

`packages/database/prisma/schema/order.prisma:15-20`

`PENDING` · `PAID` · `FAILED` · `REFUNDED`

### enum PaymentMethod

`packages/database/prisma/schema/order.prisma:22-28`

`CASH` · `BANK_TRANSFER` · `VIET_QR` · `MOMO` · `VNPAY`

### enum TransactionStatus

`packages/database/prisma/schema/order.prisma:30-39`

`INITIATED` · `PENDING` · `AUTHORIZED` · `PAID` · `FAILED` · `CANCELLED` · `EXPIRED` · `REFUNDED`

### enum CallbackStatus

`packages/database/prisma/schema/order.prisma:41-48`

`RECEIVED` · `VERIFIED` · `APPLIED` · `DUPLICATED` · `REJECTED_INVALID_SIGNATURE` · `FAILED`

### enum PaymentRefundStatus

`packages/database/prisma/schema/order.prisma:50-56`

`REQUESTED` · `PROCESSING` · `UNKNOWN` · `SUCCEEDED` · `FAILED`

### model Order

`packages/database/prisma/schema/order.prisma:58-83`

`id String @id @default(cuid())`

`user User @relation(fields: [userId], references: [id])`

`status OrderStatus @default(PENDING)`

`paymentMethod PaymentMethod?`

`paymentStatus PaymentStatus @default(PENDING)`

`operations OrderOperation[]`

`items OrderItem[]`

`payments Payment[]`

### model OrderItem

`packages/database/prisma/schema/order.prisma:85-114`

`id String @id @default(cuid())`

`order Order @relation(fields: [orderId], references: [id], onDelete: Cascade)`

`product Product @relation(fields: [productId], references: [id])`

`recipe Recipe? @relation(fields: [recipeId], references: [id])`

`consumptionStatus ConsumptionStatus @default(PENDING)`

`toppings OrderItemTopping[]`

`@@index([orderId, productId])`

### model OrderOperation

`packages/database/prisma/schema/order.prisma:116-136`

`id String @id @default(cuid())`

`order Order @relation(fields: [orderId], references: [id])`

`@@unique([orderId, requestId])`

`@@index([orderId, createdAt])`

### model OrderItemTopping

`packages/database/prisma/schema/order.prisma:138-151`

`id String @id @default(cuid())`

`orderItem OrderItem @relation(fields: [orderItemId], references: [id], onDelete: Cascade)`

`topping Topping @relation(fields: [toppingId], references: [id])`

`@@index([orderItemId])`

### model Payment

`packages/database/prisma/schema/order.prisma:153-178`

`id String @id @default(cuid())`

`order Order @relation(fields: [orderId], references: [id], onDelete: Cascade)`

`method PaymentMethod`

`providerTxnId String? @unique`

`status TransactionStatus @default(INITIATED)`

`callbacks PaymentCallback[]`

`refunds PaymentRefund[]`

`@@index([orderId])`

### model PaymentCallback

`packages/database/prisma/schema/order.prisma:180-195`

`id String @id @default(cuid())`

`method PaymentMethod`

`providerEventId String? @unique`

`payment Payment? @relation(fields: [paymentId], references: [id])`

`status CallbackStatus @default(RECEIVED)`

### model PaymentReconciliation

`packages/database/prisma/schema/order.prisma:197-215`

`id String @id @default(cuid())`

`method PaymentMethod`

`@@unique([method, businessDate])`

### model PaymentRefund

`packages/database/prisma/schema/order.prisma:217-241`

`id String @id @default(cuid())`

`payment Payment @relation(fields: [paymentId], references: [id])`

`status PaymentRefundStatus @default(REQUESTED)`

`events PaymentRefundEvent[]`

`@@unique([paymentId, requestId])`

`@@index([paymentId, status])`

### model PaymentRefundEvent

`packages/database/prisma/schema/order.prisma:243-255`

`id String @id @default(cuid())`

`refund PaymentRefund @relation(fields: [refundId], references: [id])`

`status PaymentRefundStatus`

`@@index([refundId, createdAt])`

### enum ToppingType

`packages/database/prisma/schema/product.prisma:1-5`

`ADD` · `REMOVE` · `SUBSTITUTE`

### model Product

`packages/database/prisma/schema/product.prisma:7-47`

`id String @id @default(cuid())`

`sku String @unique`

`category Category @relation(fields: [categoryId], references: [id], onDelete: Restrict)`

`recipes Recipe[]`

`orderItems OrderItem[]`

`toppings Topping[]`

`auditLogs ProductAuditLog[]`

`inventory Inventory?`

`supplierProducts SupplierProduct[]`

`purchaseRequestItems PurchaseRequestItem[]`

`@@index([imagePublicId])`

### model ProductImageCleanup

`packages/database/prisma/schema/product.prisma:50-56`

`publicId String @id`

`@@index([availableAt])`

### model ProductAuditLog

`packages/database/prisma/schema/product.prisma:58-70`

`id String @id @default(cuid())`

`product Product @relation(fields: [productId], references: [id], onDelete: Restrict)`

`@@index([productId, createdAt])`

### model Recipe

`packages/database/prisma/schema/product.prisma:72-93`

`id String @id @default(cuid())`

`product Product @relation(fields: [productId], references: [id])`

`ingredients RecipeIngredient[]`

`orderItems OrderItem[]`

`@@unique([productId, version])`

`@@index([productId, isActive])`

### model RecipeIngredient

`packages/database/prisma/schema/product.prisma:95-112`

`id String @id @default(cuid())`

`recipe Recipe @relation(fields: [recipeId], references: [id], onDelete: Cascade)`

`ingredient Ingredient @relation(fields: [ingredientId], references: [id])`

`@@unique([recipeId, ingredientId])`

### model Topping

`packages/database/prisma/schema/product.prisma:114-129`

`id String @id @default(cuid())`

`toppingType ToppingType @default(ADD)`

`product Product? @relation(fields: [productId], references: [id])`

`ingredients ToppingIngredient[]`

`orderItems OrderItemTopping[]`

### model ToppingIngredient

`packages/database/prisma/schema/product.prisma:131-143`

`id String @id @default(cuid())`

`topping Topping @relation(fields: [toppingId], references: [id], onDelete: Cascade)`

`ingredient Ingredient @relation(fields: [ingredientId], references: [id])`

`@@unique([toppingId, ingredientId])`

### enum PurchaseRequestStatus

`packages/database/prisma/schema/purchase.prisma:3-11`

`PENDING` · `APPROVED` · `SENT` · `RECEIVED` · `COMPLETED` · `REJECTED` · `MERGED`

### enum GoodsReceiptStatus

`packages/database/prisma/schema/purchase.prisma:13-17`

`DRAFT` · `CONFIRMED` · `CANCELLED`

### model PurchaseRequest

`packages/database/prisma/schema/purchase.prisma:19-69`

`id String @id @default(cuid())`

`requestNumber String @unique`

`status PurchaseRequestStatus @default(PENDING)`

`supplier Supplier? @relation(fields: [supplierId], references: [id])`

`requester User? @relation("PurchaseRequestRequestedBy", fields: [requestedBy], references: [id], onDelete: Restrict)`

`approver User? @relation("PurchaseRequestApprovedBy", fields: [approvedBy], references: [id])`

`demandSourceKey String? @unique`

`supplierAssignmentRequestId String? @unique`

`items PurchaseRequestItem[]`

`receipts GoodsReceipt[]`

`purchaseOrders PurchaseOrder[]`

`agentProposal AgentPurchaseProposalVersion? @relation(fields: [agentProposalId, agentProposalVersion], references: [proposalId, version], onDelete: Restrict, map: "PurchaseRequest_agentProposal_fkey")`

`agentCommandReceipts AgentPurchaseCommandReceipt[]`

`aggregationMember PurchaseDemandAggregationMember?`

`aggregationResult PurchaseDemandAggregation? @relation("AggregationResult")`

`@@unique([agentProposalId, agentProposalVersion])`

### model AgentPurchaseProposal

`packages/database/prisma/schema/purchase.prisma:72-77`

`id String @id @default(cuid())`

`revisions AgentPurchaseProposalVersion[]`

### model AgentPurchaseProposalVersion

`packages/database/prisma/schema/purchase.prisma:79-96`

`proposal AgentPurchaseProposal @relation(fields: [proposalId], references: [id], onDelete: Restrict)`

`purchaseRequest PurchaseRequest?`

`@@id([proposalId, version])`

### model AgentPurchaseCommandReceipt

`packages/database/prisma/schema/purchase.prisma:98-104`

`key String @id`

`purchaseRequest PurchaseRequest @relation(fields: [purchaseRequestId], references: [id], onDelete: Restrict)`

### model PurchaseRequestItem

`packages/database/prisma/schema/purchase.prisma:106-134`

`id String @id @default(cuid())`

`request PurchaseRequest @relation(fields: [requestId], references: [id], onDelete: Cascade)`

`ingredient Ingredient? @relation(fields: [ingredientId], references: [id])`

`mergedIntoItem PurchaseRequestItem? @relation("MergedItems", fields: [mergedIntoItemId], references: [id], onDelete: Restrict)`

`sourceItems PurchaseRequestItem[] @relation("MergedItems")`

`@@index([mergedIntoItemId])`

`receivedBatches IngredientBatch[]`

`purchaseOrderItems PurchaseOrderItem[]`

`inventory Inventory? @relation(fields: [inventoryId], references: [id])`

`product Product? @relation(fields: [productId], references: [id])`

### model GoodsReceipt

`packages/database/prisma/schema/purchase.prisma:136-158`

`id String @id @default(cuid())`

`receiptNumber String @unique`

`status GoodsReceiptStatus @default(DRAFT)`

`purchaseRequest PurchaseRequest @relation(fields: [purchaseRequestId], references: [id])`

`idempotencyKey String? @unique`

`purchaseOrder PurchaseOrder? @relation(fields: [purchaseOrderId], references: [id])`

`batches IngredientBatch[]`

`@@index([purchaseRequestId, receivedAt])`

`@@index([status])`

### model PurchaseOrder

`packages/database/prisma/schema/purchase.prisma:162-196`

`id String @id @default(cuid())`

`code String @unique`

`purchaseRequest PurchaseRequest @relation(fields: [purchaseRequestId], references: [id], onDelete: Restrict)`

`supplier Supplier @relation(fields: [supplierId], references: [id], onDelete: Restrict)`

`items PurchaseOrderItem[]`

`events PurchaseOrderEvent[]`

`discrepancies PurchaseDeliveryDiscrepancy[]`

`receipts GoodsReceipt[]`

`supplierReturns PurchaseSupplierReturn[]`

`invoices PurchaseInvoiceReconciliation[]`

`dispatchAttempts PurchaseDispatchAttempt[]`

`supplierEvidence PurchaseSupplierEvidence[]`

`overdeliveryAmendments PurchaseOverdeliveryAmendment[]`

`@@index([purchaseRequestId, status])`

`@@index([supplierId, createdAt])`

### model PurchaseOrderItem

`packages/database/prisma/schema/purchase.prisma:198-212`

`id String @id @default(cuid())`

`purchaseOrder PurchaseOrder @relation(fields: [purchaseOrderId], references: [id], onDelete: Restrict)`

`requestItem PurchaseRequestItem @relation(fields: [purchaseRequestItemId], references: [id], onDelete: Restrict)`

`@@unique([purchaseOrderId, purchaseRequestItemId])`

### model PurchaseOrderEvent

`packages/database/prisma/schema/purchase.prisma:214-225`

`id String @id @default(cuid())`

`purchaseOrder PurchaseOrder @relation(fields: [purchaseOrderId], references: [id], onDelete: Restrict)`

`requestId String @unique`

`@@index([purchaseOrderId, createdAt])`

### model PurchaseDeliveryDiscrepancy

`packages/database/prisma/schema/purchase.prisma:227-245`

`id String @id @default(cuid())`

`requestId String @unique`

`purchaseOrder PurchaseOrder @relation(fields: [purchaseOrderId], references: [id], onDelete: Restrict)`

`@@index([purchaseOrderId, createdAt])`

### model PurchaseSupplierReturn

`packages/database/prisma/schema/purchase.prisma:247-263`

`id String @id @default(cuid())`

`requestId String @unique`

`purchaseOrder PurchaseOrder @relation(fields: [purchaseOrderId], references: [id], onDelete: Restrict)`

`ledgerId String @unique`

`@@index([goodsReceiptId, batchId])`

### model PurchaseInvoiceReconciliation

`packages/database/prisma/schema/purchase.prisma:265-279`

`id String @id @default(cuid())`

`requestId String @unique`

`purchaseOrder PurchaseOrder @relation(fields: [purchaseOrderId], references: [id], onDelete: Restrict)`

`@@index([purchaseOrderId, createdAt])`

### model PurchaseDispatchAttempt

`packages/database/prisma/schema/purchase.prisma:283-298`

`id String @id @default(cuid())`

`requestId String @unique`

`purchaseOrder PurchaseOrder @relation(fields: [purchaseOrderId], references: [id], onDelete: Restrict)`

`@@unique([purchaseOrderId, attemptNumber])`

`@@index([purchaseOrderId, createdAt])`

### model PurchaseSupplierEvidence

`packages/database/prisma/schema/purchase.prisma:300-315`

`id String @id @default(cuid())`

`requestId String @unique`

`evidenceFingerprint String @unique`

`purchaseOrder PurchaseOrder @relation(fields: [purchaseOrderId], references: [id], onDelete: Restrict)`

`@@index([purchaseOrderId, recordedAt])`

### model PurchaseOverdeliveryAmendment

`packages/database/prisma/schema/purchase.prisma:317-329`

`id String @id @default(cuid())`

`requestId String @unique`

`purchaseOrder PurchaseOrder @relation(fields: [purchaseOrderId], references: [id], onDelete: Restrict)`

`discrepancyId String @unique`

`@@index([purchaseOrderId, createdAt])`

### model PurchaseShelfLifeRule

`packages/database/prisma/schema/purchase.prisma:332-343`

`id String @id @default(cuid())`

`requestId String @unique`

`@@index([ingredientId, categoryId])`

### model PurchaseDemandAggregation

`packages/database/prisma/schema/purchase.prisma:345-356`

`id String @id @default(cuid())`

`requestId String @unique`

`members PurchaseDemandAggregationMember[]`

`mergedRequestId String? @unique`

`mergedRequest PurchaseRequest? @relation("AggregationResult", fields: [mergedRequestId], references: [id], onDelete: Restrict)`

### model PurchaseDemandAggregationMember

`packages/database/prisma/schema/purchase.prisma:358-367`

`id String @id @default(cuid())`

`aggregation PurchaseDemandAggregation @relation(fields: [aggregationId], references: [id], onDelete: Restrict)`

`purchaseRequestId String @unique`

`purchaseRequest PurchaseRequest @relation(fields: [purchaseRequestId], references: [id], onDelete: Restrict)`

`@@index([aggregationId])`

### model Supplier

`packages/database/prisma/schema/supplier.prisma:1-24`

`id String @id @default(cuid())`

`ingredients SupplierIngredient[]`

`purchaseRequests PurchaseRequest[]`

`purchaseOrders PurchaseOrder[]`

`products SupplierProduct[]`

### model SupplierIngredient

`packages/database/prisma/schema/supplier.prisma:26-45`

`id String @id @default(cuid())`

`supplier Supplier @relation(fields: [supplierId], references: [id], onDelete: Cascade)`

`ingredient Ingredient @relation(fields: [ingredientId], references: [id])`

`@@unique([supplierId, ingredientId])`

### model SupplierProduct

`packages/database/prisma/schema/supplier.prisma:48-67`

`id String @id @default(cuid())`

`supplier Supplier @relation(fields: [supplierId], references: [id], onDelete: Cascade)`

`product Product @relation(fields: [productId], references: [id], onDelete: Cascade)`

`@@unique([supplierId, productId])`

### model SupplierSupplyEvidence

`packages/database/prisma/schema/supplier.prisma:71-88`

`id String @id @default(cuid())`

`@@index([mappingId, itemType, kind, recordedAt])`

### enum ExecutionStatus

`packages/database/prisma/schema/system.prisma:1-8`

`RUNNING` · `WAITING_APPROVAL` · `SUCCEEDED` · `FAILED` · `TIMEOUT` · `CANCELLED`

### enum ToolCallStatus

`packages/database/prisma/schema/system.prisma:10-17`

`PENDING` · `RUNNING` · `SUCCEEDED` · `FAILED` · `BLOCKED_BY_PERMISSION` · `SKIPPED`

### model AgentExecution

`packages/database/prisma/schema/system.prisma:19-42`

`id String @id @default(cuid())`

`status ExecutionStatus @default(RUNNING)`

`triggeredByUser User? @relation("AgentExecutionTriggeredBy", fields: [triggeredBy], references: [id])`

`idempotencyKey String? @unique`

`toolCalls AgentToolCall[]`

`evaluations AgentEvaluation[]`

`@@index([status])`

### model AgentToolCall

`packages/database/prisma/schema/system.prisma:44-59`

`id String @id @default(cuid())`

`execution AgentExecution @relation(fields: [executionId], references: [id], onDelete: Cascade)`

`status ToolCallStatus @default(PENDING)`

`@@unique([executionId, stepNo])`

### model AgentEvaluation

`packages/database/prisma/schema/system.prisma:61-79`

`id String @id @default(cuid())`

`execution AgentExecution? @relation(fields: [executionId], references: [id])`

`@@index([batchLabel])`

### model SystemSetting

`packages/database/prisma/schema/system.prisma:81-85`

`key String @id`

### enum PurchaseOrderEmailProvider

`packages/database/prisma/schema/system.prisma:87-89`

`GMAIL`

### enum PurchaseOrderEmailAuthMethod

`packages/database/prisma/schema/system.prisma:91-93`

`APP_PASSWORD`

### enum PurchaseOrderEmailAccountStatus

`packages/database/prisma/schema/system.prisma:95-99`

`UNCONFIGURED` · `ACTIVE` · `INACTIVE`

### model PurchaseOrderEmailAccount

`packages/database/prisma/schema/system.prisma:101-126`

`id String @id @default(cuid())`

`provider PurchaseOrderEmailProvider`

`authMethod PurchaseOrderEmailAuthMethod`

`status PurchaseOrderEmailAccountStatus @default(INACTIVE)`

`auditLogs PurchaseOrderEmailAccountAudit[]`

`@@index([status])`

`@@index([email])`

### model PurchaseOrderEmailAccountAudit

`packages/database/prisma/schema/system.prisma:128-145`

`id String @id @default(cuid())`

`account PurchaseOrderEmailAccount? @relation(fields: [accountId], references: [id], onDelete: SetNull)`

`@@index([createdAt])`

`@@index([accountId])`

### model AgentLog

`packages/database/prisma/schema/system.prisma:148-162`

`id String @id @default(uuid())`

`creator User? @relation("AgentLogCreatedBy", fields: [createdBy], references: [id])`

### enum UserRole

`packages/database/prisma/schema/user.prisma:1-5`

`ADMIN` · `STAFF` · `CUSTOMER`

### model User

`packages/database/prisma/schema/user.prisma:7-35`

`id String @id @default(cuid())`

`email String @unique`

`googleId String? @unique`

`resetToken String? @unique`

`role UserRole @default(CUSTOMER)`

`orders Order[]`

`inventoryTransactions InventoryTransaction[] @relation("InventoryTransactionPerformedBy")`

`requestedPurchaseRequests PurchaseRequest[] @relation("PurchaseRequestRequestedBy")`

`approvedPurchaseRequests PurchaseRequest[] @relation("PurchaseRequestApprovedBy")`

`createdStockCounts StockCount[] @relation("StockCountCreatedBy")`

`approvedStockCounts StockCount[] @relation("StockCountApprovedBy")`

`agentExecutions AgentExecution[] @relation("AgentExecutionTriggeredBy")`

`legacyAgentLogs AgentLog[] @relation("AgentLogCreatedBy")`

## Giới hạn

VERIFIED_STATIC cho khai báo và điểm gọi đã dẫn. UNCLEAR với mức sử dụng thực tế của từng API, vị trí triển khai, cấu hình đang bật, quyền theo từng bản ghi, đăng ký động ngoài các điểm chạy đã xét, ràng buộc SQL ngoài schema và độ khớp với DB thật. Chưa thực thi dịch vụ, worker hay tích hợp. Chưa truy vết nghiệp vụ hoặc review độc lập. [Checkpoint](checkpoint.md).
