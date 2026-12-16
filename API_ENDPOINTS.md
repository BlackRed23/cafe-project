# Café HTTP endpoints

249 explicit service, method and path combinations. Parameters begin with `:`. Agent regex captures use `:id`. Source links point to registrations. Access depends on credentials and record state. Automatic HEAD and OPTIONS handling is excluded.

The legacy `POST /api/stocktakes` route returns HTTP 410. Use inventory reconciliation for new counts.

## Backend (229)

### Health (1)

| Method | Path | Source |
|---|---|---|
| GET | `/health` | [index.ts L84](apps/api/src/index.ts#L84) |

### agent (39)

| Method | Path | Source |
|---|---|---|
| GET | `/api/agent/ai-purchase-proposal` | [agent.route.ts L294](apps/api/src/modules/agent/agent.route.ts#L294) |
| POST | `/api/agent/ai-purchase-proposal` | [agent.route.ts L297](apps/api/src/modules/agent/agent.route.ts#L297) |
| POST | `/api/agent/ai-purchase-proposal/:sessionId/exclude-failed` | [agent.route.ts L303](apps/api/src/modules/agent/agent.route.ts#L303) |
| POST | `/api/agent/ai-purchase-proposal/:sessionId/retry-failed` | [agent.route.ts L300](apps/api/src/modules/agent/agent.route.ts#L300) |
| GET | `/api/agent/demand-analysis/:kind/:id` | [agent.route.ts L315](apps/api/src/modules/agent/agent.route.ts#L315) |
| GET | `/api/agent/demand-risk/:ingredientId` | [agent.route.ts L312](apps/api/src/modules/agent/agent.route.ts#L312) |
| GET | `/api/agent/executions/:runId/summary` | [agent-frontend-summary.route.ts L845](apps/api/src/modules/agent/agent-frontend-summary.route.ts#L845) |
| GET | `/api/agent/graph-purchasing` | [graph-purchasing-admin.ts L142](apps/api/src/modules/agent/graph-purchasing-admin.ts#L142) |
| GET | `/api/agent/graph-purchasing/:graphId` | [graph-purchasing-admin.ts L199](apps/api/src/modules/agent/graph-purchasing-admin.ts#L199) |
| POST | `/api/agent/graph-purchasing/:graphId/:decision` | [graph-purchasing-admin.ts L246](apps/api/src/modules/agent/graph-purchasing-admin.ts#L246) |
| GET | `/api/agent/internal/demand-risk/:ingredientId` | [agent.route.ts L324](apps/api/src/modules/agent/agent.route.ts#L324) |
| GET | `/api/agent/internal/ingredients/:ingredientId/open-purchase-requests` | [agent.route.ts L210](apps/api/src/modules/agent/agent.route.ts#L210) |
| GET | `/api/agent/internal/ingredients/:ingredientId/reconcile-purchase-demand` | [agent.route.ts L218](apps/api/src/modules/agent/agent.route.ts#L218) |
| GET | `/api/agent/internal/ingredients/:ingredientId/supplier-eligibility` | [agent.route.ts L335](apps/api/src/modules/agent/agent.route.ts#L335) |
| GET | `/api/agent/internal/inventory-analysis/packaged/snapshot` | [agent.route.ts L240](apps/api/src/modules/agent/agent.route.ts#L240) |
| GET | `/api/agent/internal/inventory-analysis/prepared/snapshot` | [agent.route.ts L249](apps/api/src/modules/agent/agent.route.ts#L249) |
| POST | `/api/agent/internal/pending-purchase-requests` | [agent.route.ts L81](apps/api/src/modules/agent/agent.route.ts#L81) |
| GET | `/api/agent/internal/products/:productId/inventory-evidence` | [agent.route.ts L143](apps/api/src/modules/agent/agent.route.ts#L143) |
| GET | `/api/agent/internal/purchase-draft-plan/:itemType/:itemId` | [agent.route.ts L66](apps/api/src/modules/agent/agent.route.ts#L66) |
| POST | `/api/agent/internal/purchase-proposals` | [purchase-proposal.route.ts L24](apps/api/src/modules/agent/purchase-proposal.route.ts#L24) |
| GET | `/api/agent/internal/purchase-proposals/:id` | [purchase-proposal.route.ts L28](apps/api/src/modules/agent/purchase-proposal.route.ts#L28) |
| PUT | `/api/agent/internal/purchase-proposals/:id` | [purchase-proposal.route.ts L29](apps/api/src/modules/agent/purchase-proposal.route.ts#L29) |
| POST | `/api/agent/internal/purchase-proposals/:id/execute` | [purchase-proposal.route.ts L33](apps/api/src/modules/agent/purchase-proposal.route.ts#L33) |
| GET | `/api/agent/internal/purchase-proposals/:id/status` | [agent.route.ts L354](apps/api/src/modules/agent/agent.route.ts#L354) |
| POST | `/api/agent/inventory-analysis/:sessionId/retry-failed` | [agent.route.ts L284](apps/api/src/modules/agent/agent.route.ts#L284) |
| POST | `/api/agent/inventory-analysis/packaged` | [agent.route.ts L260](apps/api/src/modules/agent/agent.route.ts#L260) |
| POST | `/api/agent/inventory-analysis/prepared` | [agent.route.ts L266](apps/api/src/modules/agent/agent.route.ts#L266) |
| GET | `/api/agent/inventory-analysis/status` | [agent.route.ts L272](apps/api/src/modules/agent/agent.route.ts#L272) |
| GET | `/api/agent/logs` | [agent.route.ts L293](apps/api/src/modules/agent/agent.route.ts#L293) |
| GET | `/api/agent/purchase-proposals/:id` | [purchase-proposal.route.ts L38](apps/api/src/modules/agent/purchase-proposal.route.ts#L38) |
| POST | `/api/agent/purchase-proposals/:id/approve` | [purchase-proposal.route.ts L41](apps/api/src/modules/agent/purchase-proposal.route.ts#L41) |
| POST | `/api/agent/purchase-proposals/:id/execute` | [purchase-proposal.route.ts L49](apps/api/src/modules/agent/purchase-proposal.route.ts#L49) |
| POST | `/api/agent/purchase-proposals/:id/reject` | [purchase-proposal.route.ts L45](apps/api/src/modules/agent/purchase-proposal.route.ts#L45) |
| POST | `/api/agent/recommend-reorder` | [agent.route.ts L307](apps/api/src/modules/agent/agent.route.ts#L307) |
| GET | `/api/agent/recommendations` | [agent.route.ts L308](apps/api/src/modules/agent/agent.route.ts#L308) |
| POST | `/api/agent/recommendations/:id/create-purchase-request` | [agent.route.ts L309](apps/api/src/modules/agent/agent.route.ts#L309) |
| POST | `/api/agent/scan-inventory` | [agent.route.ts L306](apps/api/src/modules/agent/agent.route.ts#L306) |
| GET | `/api/agent/workflow-runs` | [agent-frontend-summary.route.ts L799](apps/api/src/modules/agent/agent-frontend-summary.route.ts#L799) |
| POST | `/api/agent/workflow-verification` | [agent-frontend-summary.route.ts L835](apps/api/src/modules/agent/agent-frontend-summary.route.ts#L835) |

### auth (8)

| Method | Path | Source |
|---|---|---|
| PATCH | `/api/auth/change-password` | [auth.routes.ts L18](apps/api/src/modules/auth/auth.routes.ts#L18) |
| POST | `/api/auth/forgot-password` | [auth.routes.ts L14](apps/api/src/modules/auth/auth.routes.ts#L14) |
| POST | `/api/auth/google` | [auth.routes.ts L13](apps/api/src/modules/auth/auth.routes.ts#L13) |
| POST | `/api/auth/login` | [auth.routes.ts L12](apps/api/src/modules/auth/auth.routes.ts#L12) |
| GET | `/api/auth/me` | [auth.routes.ts L16](apps/api/src/modules/auth/auth.routes.ts#L16) |
| PATCH | `/api/auth/profile` | [auth.routes.ts L17](apps/api/src/modules/auth/auth.routes.ts#L17) |
| POST | `/api/auth/register` | [auth.routes.ts L11](apps/api/src/modules/auth/auth.routes.ts#L11) |
| POST | `/api/auth/reset-password` | [auth.routes.ts L15](apps/api/src/modules/auth/auth.routes.ts#L15) |

### categories (6)

| Method | Path | Source |
|---|---|---|
| GET | `/api/categories` | [category.route.ts L21](apps/api/src/modules/category/category.route.ts#L21) |
| POST | `/api/categories` | [category.route.ts L23](apps/api/src/modules/category/category.route.ts#L23) |
| DELETE | `/api/categories/:id` | [category.route.ts L25](apps/api/src/modules/category/category.route.ts#L25) |
| GET | `/api/categories/:id` | [category.route.ts L22](apps/api/src/modules/category/category.route.ts#L22) |
| PUT | `/api/categories/:id` | [category.route.ts L24](apps/api/src/modules/category/category.route.ts#L24) |
| GET | `/api/categories/storefront` | [category.route.ts L20](apps/api/src/modules/category/category.route.ts#L20) |

### dashboard (14)

| Method | Path | Source |
|---|---|---|
| GET | `/api/dashboard/analytics/finance` | [dashboard.route.ts L39](apps/api/src/modules/dashboard/dashboard.route.ts#L39) |
| GET | `/api/dashboard/analytics/insights` | [dashboard.route.ts L43](apps/api/src/modules/dashboard/dashboard.route.ts#L43) |
| GET | `/api/dashboard/analytics/inventory` | [dashboard.route.ts L41](apps/api/src/modules/dashboard/dashboard.route.ts#L41) |
| GET | `/api/dashboard/analytics/overview` | [dashboard.route.ts L38](apps/api/src/modules/dashboard/dashboard.route.ts#L38) |
| GET | `/api/dashboard/analytics/products` | [dashboard.route.ts L40](apps/api/src/modules/dashboard/dashboard.route.ts#L40) |
| GET | `/api/dashboard/analytics/trends` | [dashboard.route.ts L42](apps/api/src/modules/dashboard/dashboard.route.ts#L42) |
| GET | `/api/dashboard/ingredient-usage` | [dashboard.route.ts L33](apps/api/src/modules/dashboard/dashboard.route.ts#L33) |
| GET | `/api/dashboard/low-stock` | [dashboard.route.ts L34](apps/api/src/modules/dashboard/dashboard.route.ts#L34) |
| GET | `/api/dashboard/product-margins` | [dashboard.route.ts L32](apps/api/src/modules/dashboard/dashboard.route.ts#L32) |
| GET | `/api/dashboard/profit` | [dashboard.route.ts L31](apps/api/src/modules/dashboard/dashboard.route.ts#L31) |
| GET | `/api/dashboard/recent-activity` | [dashboard.route.ts L35](apps/api/src/modules/dashboard/dashboard.route.ts#L35) |
| GET | `/api/dashboard/revenue` | [dashboard.route.ts L30](apps/api/src/modules/dashboard/dashboard.route.ts#L30) |
| GET | `/api/dashboard/staff-summary` | [dashboard.route.ts L26](apps/api/src/modules/dashboard/dashboard.route.ts#L26) |
| GET | `/api/dashboard/summary` | [dashboard.route.ts L29](apps/api/src/modules/dashboard/dashboard.route.ts#L29) |

### ingredient-batches (4)

| Method | Path | Source |
|---|---|---|
| GET | `/api/ingredient-batches` | [ingredient-batch.route.ts L39](apps/api/src/modules/ingredient/ingredient-batch.route.ts#L39) |
| GET | `/api/ingredient-batches/:id` | [ingredient-batch.route.ts L67](apps/api/src/modules/ingredient/ingredient-batch.route.ts#L67) |
| GET | `/api/ingredient-batches/:id/transactions` | [ingredient-batch.route.ts L76](apps/api/src/modules/ingredient/ingredient-batch.route.ts#L76) |
| GET | `/api/ingredient-batches/expiring` | [ingredient-batch.route.ts L55](apps/api/src/modules/ingredient/ingredient-batch.route.ts#L55) |

### ingredients (24)

| Method | Path | Source |
|---|---|---|
| GET | `/api/ingredients` | [ingredient.route.ts L107](apps/api/src/modules/ingredient/ingredient.route.ts#L107) |
| POST | `/api/ingredients` | [ingredient.route.ts L125](apps/api/src/modules/ingredient/ingredient.route.ts#L125) |
| DELETE | `/api/ingredients/:id` | [ingredient.route.ts L139](apps/api/src/modules/ingredient/ingredient.route.ts#L139) |
| GET | `/api/ingredients/:id` | [ingredient.route.ts L113](apps/api/src/modules/ingredient/ingredient.route.ts#L113) |
| PATCH | `/api/ingredients/:id` | [ingredient.route.ts L132](apps/api/src/modules/ingredient/ingredient.route.ts#L132) |
| POST | `/api/ingredients/:id/adjustments` | [ingredient.route.ts L40](apps/api/src/modules/ingredient/ingredient.route.ts#L40) |
| GET | `/api/ingredients/:id/adjustments/:requestId` | [ingredient.route.ts L45](apps/api/src/modules/ingredient/ingredient.route.ts#L45) |
| POST | `/api/ingredients/:id/adjustments/:requestId/approve` | [ingredient.route.ts L50](apps/api/src/modules/ingredient/ingredient.route.ts#L50) |
| POST | `/api/ingredients/:id/adjustments/:requestId/reject` | [ingredient.route.ts L55](apps/api/src/modules/ingredient/ingredient.route.ts#L55) |
| GET | `/api/ingredients/:id/batches` | [ingredient.route.ts L32](apps/api/src/modules/ingredient/ingredient.route.ts#L32) |
| DELETE | `/api/ingredients/:id/batches/:batchId` | [ingredient.route.ts L81](apps/api/src/modules/ingredient/ingredient.route.ts#L81) |
| POST | `/api/ingredients/:id/batches/:batchId/quarantine` | [ingredient.route.ts L70](apps/api/src/modules/ingredient/ingredient.route.ts#L70) |
| POST | `/api/ingredients/:id/batches/:batchId/recall` | [ingredient.route.ts L70](apps/api/src/modules/ingredient/ingredient.route.ts#L70) |
| GET | `/api/ingredients/:id/batches/:batchId/trace` | [ingredient.route.ts L65](apps/api/src/modules/ingredient/ingredient.route.ts#L65) |
| POST | `/api/ingredients/:id/import` | [ingredient.route.ts L145](apps/api/src/modules/ingredient/ingredient.route.ts#L145) |
| POST | `/api/ingredients/:id/incidents` | [ingredient.route.ts L92](apps/api/src/modules/ingredient/ingredient.route.ts#L92) |
| GET | `/api/ingredients/:id/incidents/:incidentId` | [ingredient.route.ts L97](apps/api/src/modules/ingredient/ingredient.route.ts#L97) |
| POST | `/api/ingredients/:id/incidents/:incidentId/approve` | [ingredient.route.ts L101](apps/api/src/modules/ingredient/ingredient.route.ts#L101) |
| POST | `/api/ingredients/:id/internal-use` | [ingredient.route.ts L86](apps/api/src/modules/ingredient/ingredient.route.ts#L86) |
| GET | `/api/ingredients/:id/reconciliation` | [ingredient.route.ts L36](apps/api/src/modules/ingredient/ingredient.route.ts#L36) |
| POST | `/api/ingredients/:id/returns` | [ingredient.route.ts L76](apps/api/src/modules/ingredient/ingredient.route.ts#L76) |
| GET | `/api/ingredients/:id/transactions` | [ingredient.route.ts L119](apps/api/src/modules/ingredient/ingredient.route.ts#L119) |
| POST | `/api/ingredients/:id/transactions/:transactionId/corrections` | [ingredient.route.ts L60](apps/api/src/modules/ingredient/ingredient.route.ts#L60) |
| POST | `/api/ingredients/:id/waste` | [ingredient.route.ts L152](apps/api/src/modules/ingredient/ingredient.route.ts#L152) |

### inventories (7)

| Method | Path | Source |
|---|---|---|
| GET | `/api/inventories` | [inventory.route.ts L16](apps/api/src/modules/inventory/inventory.route.ts#L16) |
| GET | `/api/inventories/:id` | [inventory.route.ts L18](apps/api/src/modules/inventory/inventory.route.ts#L18) |
| GET | `/api/inventories/:id/suggest-threshold` | [inventory.route.ts L17](apps/api/src/modules/inventory/inventory.route.ts#L17) |
| POST | `/api/inventories/adjust` | [inventory.route.ts L20](apps/api/src/modules/inventory/inventory.route.ts#L20) |
| POST | `/api/inventories/import` | [inventory.route.ts L19](apps/api/src/modules/inventory/inventory.route.ts#L19) |
| POST | `/api/inventories/reconcile` | [inventory.route.ts L21](apps/api/src/modules/inventory/inventory.route.ts#L21) |
| POST | `/api/inventories/threshold` | [inventory.route.ts L24](apps/api/src/modules/inventory/inventory.route.ts#L24) |

### inventory-transactions (1)

| Method | Path | Source |
|---|---|---|
| GET | `/api/inventory-transactions` | [inventory.route.ts L26](apps/api/src/modules/inventory/inventory.route.ts#L26) |

### orders (11)

| Method | Path | Source |
|---|---|---|
| GET | `/api/orders` | [order.route.ts L25](apps/api/src/modules/order/order.route.ts#L25) |
| POST | `/api/orders` | [order.route.ts L22](apps/api/src/modules/order/order.route.ts#L22) |
| GET | `/api/orders/:id` | [order.route.ts L26](apps/api/src/modules/order/order.route.ts#L26) |
| POST | `/api/orders/:id/confirm-payment` | [order.route.ts L51](apps/api/src/modules/order/order.route.ts#L51) |
| PATCH | `/api/orders/:id/items` | [order.route.ts L41](apps/api/src/modules/order/order.route.ts#L41) |
| POST | `/api/orders/:id/items/:itemId/prepare` | [order.route.ts L46](apps/api/src/modules/order/order.route.ts#L46) |
| POST | `/api/orders/:id/operations` | [order.route.ts L27](apps/api/src/modules/order/order.route.ts#L27) |
| POST | `/api/orders/:id/operations/:operationId/approve` | [order.route.ts L36](apps/api/src/modules/order/order.route.ts#L36) |
| PATCH | `/api/orders/:id/status` | [order.route.ts L58](apps/api/src/modules/order/order.route.ts#L58) |
| GET | `/api/orders/by-request/:requestId` | [order.route.ts L24](apps/api/src/modules/order/order.route.ts#L24) |
| GET | `/api/orders/me` | [order.route.ts L23](apps/api/src/modules/order/order.route.ts#L23) |

### payments (12)

| Method | Path | Source |
|---|---|---|
| POST | `/api/payments/:id/mark-refunded` | [payment.route.ts L44](apps/api/src/modules/payment/payment.route.ts#L44) |
| POST | `/api/payments/:id/reconcile` | [payment.route.ts L38](apps/api/src/modules/payment/payment.route.ts#L38) |
| POST | `/api/payments/:id/refunds` | [payment.route.ts L39](apps/api/src/modules/payment/payment.route.ts#L39) |
| GET | `/api/payments/:id/refunds/:refundId` | [payment.route.ts L40](apps/api/src/modules/payment/payment.route.ts#L40) |
| POST | `/api/payments/:id/refunds/:refundId/attest-cash` | [payment.route.ts L43](apps/api/src/modules/payment/payment.route.ts#L43) |
| POST | `/api/payments/:id/refunds/:refundId/execute` | [payment.route.ts L41](apps/api/src/modules/payment/payment.route.ts#L41) |
| POST | `/api/payments/:id/refunds/:refundId/reconcile` | [payment.route.ts L42](apps/api/src/modules/payment/payment.route.ts#L42) |
| PATCH | `/api/payments/:id/status` | [payment.route.ts L51](apps/api/src/modules/payment/payment.route.ts#L51) |
| POST | `/api/payments/create-url` | [payment.route.ts L36](apps/api/src/modules/payment/payment.route.ts#L36) |
| GET | `/api/payments/order/:orderId` | [payment.route.ts L37](apps/api/src/modules/payment/payment.route.ts#L37) |
| POST | `/api/payments/webhook/momo` | [payment.route.ts L32](apps/api/src/modules/payment/payment.route.ts#L32) |
| GET | `/api/payments/webhook/vnpay-ipn` | [payment.route.ts L33](apps/api/src/modules/payment/payment.route.ts#L33) |

### products (15)

| Method | Path | Source |
|---|---|---|
| GET | `/api/products` | [product.route.ts L28](apps/api/src/modules/product/product.route.ts#L28) |
| POST | `/api/products` | [product.route.ts L31](apps/api/src/modules/product/product.route.ts#L31) |
| DELETE | `/api/products/:id` | [product.route.ts L33](apps/api/src/modules/product/product.route.ts#L33) |
| GET | `/api/products/:id` | [product.route.ts L30](apps/api/src/modules/product/product.route.ts#L30) |
| PUT | `/api/products/:id` | [product.route.ts L32](apps/api/src/modules/product/product.route.ts#L32) |
| GET | `/api/products/:id/deletion-eligibility` | [product.route.ts L29](apps/api/src/modules/product/product.route.ts#L29) |
| DELETE | `/api/products/:id/purge` | [product.route.ts L38](apps/api/src/modules/product/product.route.ts#L38) |
| PATCH | `/api/products/:id/restore` | [product.route.ts L37](apps/api/src/modules/product/product.route.ts#L37) |
| PATCH | `/api/products/:id/schedule-delete` | [product.route.ts L36](apps/api/src/modules/product/product.route.ts#L36) |
| GET | `/api/products/:productId/recipes` | [recipe.route.ts L16](apps/api/src/modules/recipe/recipe.route.ts#L16) |
| POST | `/api/products/:productId/recipes` | [recipe.route.ts L38](apps/api/src/modules/recipe/recipe.route.ts#L38) |
| POST | `/api/products/:productId/recipes/:recipeId/activate` | [recipe.route.ts L46](apps/api/src/modules/recipe/recipe.route.ts#L46) |
| GET | `/api/products/:productId/recipes/active` | [recipe.route.ts L23](apps/api/src/modules/recipe/recipe.route.ts#L23) |
| POST | `/api/products/:productId/recipes/cost-preview` | [recipe.route.ts L30](apps/api/src/modules/recipe/recipe.route.ts#L30) |
| GET | `/api/products/:productId/suppliers` | [supplier.route.ts L88](apps/api/src/modules/supplier/supplier.route.ts#L88) |

### purchase-order-email-account (5)

| Method | Path | Source |
|---|---|---|
| GET | `/api/purchase-order-email-account` | [email-account.route.ts L21](apps/api/src/modules/email-account/email-account.route.ts#L21) |
| POST | `/api/purchase-order-email-account/activate` | [email-account.route.ts L23](apps/api/src/modules/email-account/email-account.route.ts#L23) |
| PATCH | `/api/purchase-order-email-account/credential` | [email-account.route.ts L24](apps/api/src/modules/email-account/email-account.route.ts#L24) |
| GET | `/api/purchase-order-email-account/history` | [email-account.route.ts L25](apps/api/src/modules/email-account/email-account.route.ts#L25) |
| POST | `/api/purchase-order-email-account/verify` | [email-account.route.ts L22](apps/api/src/modules/email-account/email-account.route.ts#L22) |

### purchase-orders (19)

| Method | Path | Source |
|---|---|---|
| GET | `/api/purchase-orders` | [purchase.route.ts L30](apps/api/src/modules/purchase/purchase.route.ts#L30) |
| POST | `/api/purchase-orders` | [purchase.route.ts L33](apps/api/src/modules/purchase/purchase.route.ts#L33) |
| GET | `/api/purchase-orders/:id` | [purchase.route.ts L41](apps/api/src/modules/purchase/purchase.route.ts#L41) |
| POST | `/api/purchase-orders/:id/cancel` | [purchase.route.ts L72](apps/api/src/modules/purchase/purchase.route.ts#L72) |
| POST | `/api/purchase-orders/:id/cancellation-resolution` | [purchase.route.ts L80](apps/api/src/modules/purchase/purchase.route.ts#L80) |
| POST | `/api/purchase-orders/:id/confirm` | [purchase.route.ts L64](apps/api/src/modules/purchase/purchase.route.ts#L64) |
| POST | `/api/purchase-orders/:id/discrepancies` | [purchase.route.ts L90](apps/api/src/modules/purchase/purchase.route.ts#L90) |
| POST | `/api/purchase-orders/:id/dispatch` | [purchase.route.ts L60](apps/api/src/modules/purchase/purchase.route.ts#L60) |
| GET | `/api/purchase-orders/:id/email-preview` | [purchase.route.ts L44](apps/api/src/modules/purchase/purchase.route.ts#L44) |
| PATCH | `/api/purchase-orders/:id/email-recipient` | [purchase.route.ts L47](apps/api/src/modules/purchase/purchase.route.ts#L47) |
| POST | `/api/purchase-orders/:id/invoices/reconcile` | [purchase.route.ts L105](apps/api/src/modules/purchase/purchase.route.ts#L105) |
| POST | `/api/purchase-orders/:id/overdelivery-amendments` | [purchase.route.ts L96](apps/api/src/modules/purchase/purchase.route.ts#L96) |
| GET | `/api/purchase-orders/:id/receipt-context` | [purchase.route.ts L56](apps/api/src/modules/purchase/purchase.route.ts#L56) |
| POST | `/api/purchase-orders/:id/receipts` | [purchase.route.ts L84](apps/api/src/modules/purchase/purchase.route.ts#L84) |
| POST | `/api/purchase-orders/:id/reject` | [purchase.route.ts L68](apps/api/src/modules/purchase/purchase.route.ts#L68) |
| POST | `/api/purchase-orders/:id/request-cancel` | [purchase.route.ts L76](apps/api/src/modules/purchase/purchase.route.ts#L76) |
| POST | `/api/purchase-orders/:id/returns` | [purchase.route.ts L101](apps/api/src/modules/purchase/purchase.route.ts#L101) |
| POST | `/api/purchase-orders/:id/send-email` | [purchase.route.ts L51](apps/api/src/modules/purchase/purchase.route.ts#L51) |
| POST | `/api/purchase-orders/consolidate` | [purchase.route.ts L37](apps/api/src/modules/purchase/purchase.route.ts#L37) |

### purchase-requests (21)

| Method | Path | Source |
|---|---|---|
| GET | `/api/purchase-requests` | [purchase.route.ts L110](apps/api/src/modules/purchase/purchase.route.ts#L110) |
| POST | `/api/purchase-requests` | [purchase.route.ts L157](apps/api/src/modules/purchase/purchase.route.ts#L157) |
| DELETE | `/api/purchase-requests/:id` | [purchase.route.ts L164](apps/api/src/modules/purchase/purchase.route.ts#L164) |
| GET | `/api/purchase-requests/:id` | [purchase.route.ts L156](apps/api/src/modules/purchase/purchase.route.ts#L156) |
| PATCH | `/api/purchase-requests/:id/approve` | [purchase.route.ts L158](apps/api/src/modules/purchase/purchase.route.ts#L158) |
| POST | `/api/purchase-requests/:id/assign-supplier` | [purchase.route.ts L127](apps/api/src/modules/purchase/purchase.route.ts#L127) |
| PATCH | `/api/purchase-requests/:id/complete` | [purchase.route.ts L163](apps/api/src/modules/purchase/purchase.route.ts#L163) |
| GET | `/api/purchase-requests/:id/email-preview` | [purchase.route.ts L167](apps/api/src/modules/purchase/purchase.route.ts#L167) |
| POST | `/api/purchase-requests/:id/mark-paid` | [purchase.route.ts L162](apps/api/src/modules/purchase/purchase.route.ts#L162) |
| PATCH | `/api/purchase-requests/:id/mark-sent` | [purchase.route.ts L160](apps/api/src/modules/purchase/purchase.route.ts#L160) |
| GET | `/api/purchase-requests/:id/po-readiness` | [purchase.route.ts L153](apps/api/src/modules/purchase/purchase.route.ts#L153) |
| PATCH | `/api/purchase-requests/:id/receive` | [purchase.route.ts L161](apps/api/src/modules/purchase/purchase.route.ts#L161) |
| PATCH | `/api/purchase-requests/:id/reject` | [purchase.route.ts L159](apps/api/src/modules/purchase/purchase.route.ts#L159) |
| POST | `/api/purchase-requests/:id/retry-email` | [purchase.route.ts L169](apps/api/src/modules/purchase/purchase.route.ts#L169) |
| POST | `/api/purchase-requests/:id/select-supplier` | [purchase.route.ts L149](apps/api/src/modules/purchase/purchase.route.ts#L149) |
| POST | `/api/purchase-requests/:id/send-email` | [purchase.route.ts L168](apps/api/src/modules/purchase/purchase.route.ts#L168) |
| POST | `/api/purchase-requests/demand-aggregations` | [purchase.route.ts L115](apps/api/src/modules/purchase/purchase.route.ts#L115) |
| GET | `/api/purchase-requests/ingredients/:ingredientId/eligible-suppliers` | [purchase.route.ts L131](apps/api/src/modules/purchase/purchase.route.ts#L131) |
| GET | `/api/purchase-requests/shelf-life-rules` | [purchase.route.ts L119](apps/api/src/modules/purchase/purchase.route.ts#L119) |
| POST | `/api/purchase-requests/shelf-life-rules` | [purchase.route.ts L123](apps/api/src/modules/purchase/purchase.route.ts#L123) |
| POST | `/api/purchase-requests/sourcing-holds` | [purchase.route.ts L111](apps/api/src/modules/purchase/purchase.route.ts#L111) |

### simulate-sale (6)

| Method | Path | Source |
|---|---|---|
| POST | `/api/simulate-sale` | [simulate-sale.route.ts L12](apps/api/src/modules/simulate-sale/simulate-sale.route.ts#L12) |
| POST | `/api/simulate-sale/:transactionId/restore` | [simulate-sale.route.ts L14](apps/api/src/modules/simulate-sale/simulate-sale.route.ts#L14) |
| GET | `/api/simulate-sale/pending-restore` | [simulate-sale.route.ts L10](apps/api/src/modules/simulate-sale/simulate-sale.route.ts#L10) |
| POST | `/api/simulate-sale/preview` | [simulate-sale.route.ts L11](apps/api/src/modules/simulate-sale/simulate-sale.route.ts#L11) |
| POST | `/api/simulate-sale/restore-batch` | [simulate-sale.route.ts L13](apps/api/src/modules/simulate-sale/simulate-sale.route.ts#L13) |
| GET | `/api/simulate-sale/sellable-products` | [simulate-sale.route.ts L9](apps/api/src/modules/simulate-sale/simulate-sale.route.ts#L9) |

### stocktakes (8)

| Method | Path | Source |
|---|---|---|
| GET | `/api/stocktakes` | [stocktake.route.ts L15](apps/api/src/modules/inventory/stocktake.route.ts#L15) |
| POST | `/api/stocktakes` | [stocktake.route.ts L24](apps/api/src/modules/inventory/stocktake.route.ts#L24) |
| GET | `/api/stocktakes/:id` | [stocktake.route.ts L27](apps/api/src/modules/inventory/stocktake.route.ts#L27) |
| POST | `/api/stocktakes/:id/approve` | [stocktake.route.ts L36](apps/api/src/modules/inventory/stocktake.route.ts#L36) |
| POST | `/api/stocktakes/:id/entries` | [stocktake.route.ts L30](apps/api/src/modules/inventory/stocktake.route.ts#L30) |
| POST | `/api/stocktakes/:id/reject` | [stocktake.route.ts L40](apps/api/src/modules/inventory/stocktake.route.ts#L40) |
| POST | `/api/stocktakes/:id/reopen` | [stocktake.route.ts L44](apps/api/src/modules/inventory/stocktake.route.ts#L44) |
| POST | `/api/stocktakes/:id/submit` | [stocktake.route.ts L33](apps/api/src/modules/inventory/stocktake.route.ts#L33) |

### supplier-products (7)

| Method | Path | Source |
|---|---|---|
| GET | `/api/supplier-products` | [supplier.route.ts L61](apps/api/src/modules/supplier/supplier.route.ts#L61) |
| POST | `/api/supplier-products` | [supplier.route.ts L71](apps/api/src/modules/supplier/supplier.route.ts#L71) |
| DELETE | `/api/supplier-products/:id` | [supplier.route.ts L85](apps/api/src/modules/supplier/supplier.route.ts#L85) |
| PUT | `/api/supplier-products/:id` | [supplier.route.ts L84](apps/api/src/modules/supplier/supplier.route.ts#L84) |
| GET | `/api/supplier-products/:id/supply-evidence` | [supplier.route.ts L62](apps/api/src/modules/supplier/supplier.route.ts#L62) |
| POST | `/api/supplier-products/:id/supply-evidence` | [supplier.route.ts L65](apps/api/src/modules/supplier/supplier.route.ts#L65) |
| POST | `/api/supplier-products/with-evidence` | [supplier.route.ts L72](apps/api/src/modules/supplier/supplier.route.ts#L72) |

### suppliers (8)

| Method | Path | Source |
|---|---|---|
| GET | `/api/suppliers` | [supplier.route.ts L22](apps/api/src/modules/supplier/supplier.route.ts#L22) |
| POST | `/api/suppliers` | [supplier.route.ts L57](apps/api/src/modules/supplier/supplier.route.ts#L57) |
| DELETE | `/api/suppliers/:id` | [supplier.route.ts L59](apps/api/src/modules/supplier/supplier.route.ts#L59) |
| GET | `/api/suppliers/:id` | [supplier.route.ts L28](apps/api/src/modules/supplier/supplier.route.ts#L28) |
| PUT | `/api/suppliers/:id` | [supplier.route.ts L58](apps/api/src/modules/supplier/supplier.route.ts#L58) |
| GET | `/api/suppliers/:supplierId/products` | [supplier.route.ts L29](apps/api/src/modules/supplier/supplier.route.ts#L29) |
| POST | `/api/suppliers/:supplierId/products/:productId/terms-suggestion` | [supplier.route.ts L30](apps/api/src/modules/supplier/supplier.route.ts#L30) |
| GET | `/api/suppliers/ingredients/:ingredientId/eligibility` | [supplier.route.ts L24](apps/api/src/modules/supplier/supplier.route.ts#L24) |

### system-settings (3)

| Method | Path | Source |
|---|---|---|
| GET | `/api/system-settings` | [system-setting.route.ts L12](apps/api/src/modules/system-setting/system-setting.route.ts#L12) |
| GET | `/api/system-settings/:key` | [system-setting.route.ts L13](apps/api/src/modules/system-setting/system-setting.route.ts#L13) |
| PATCH | `/api/system-settings/:key` | [system-setting.route.ts L14](apps/api/src/modules/system-setting/system-setting.route.ts#L14) |

### toppings (5)

| Method | Path | Source |
|---|---|---|
| GET | `/api/toppings` | [recipe.route.ts L55](apps/api/src/modules/recipe/recipe.route.ts#L55) |
| POST | `/api/toppings` | [recipe.route.ts L58](apps/api/src/modules/recipe/recipe.route.ts#L58) |
| DELETE | `/api/toppings/:id` | [recipe.route.ts L74](apps/api/src/modules/recipe/recipe.route.ts#L74) |
| GET | `/api/toppings/:id` | [recipe.route.ts L56](apps/api/src/modules/recipe/recipe.route.ts#L56) |
| PATCH | `/api/toppings/:id` | [recipe.route.ts L66](apps/api/src/modules/recipe/recipe.route.ts#L66) |

### users (5)

| Method | Path | Source |
|---|---|---|
| GET | `/api/users` | [user.route.ts L11](apps/api/src/modules/user/user.route.ts#L11) |
| POST | `/api/users` | [user.route.ts L13](apps/api/src/modules/user/user.route.ts#L13) |
| DELETE | `/api/users/:id` | [user.route.ts L15](apps/api/src/modules/user/user.route.ts#L15) |
| GET | `/api/users/:id` | [user.route.ts L12](apps/api/src/modules/user/user.route.ts#L12) |
| PUT | `/api/users/:id` | [user.route.ts L14](apps/api/src/modules/user/user.route.ts#L14) |

## Agent (20)

### Health (1)

| Method | Path | Source |
|---|---|---|
| GET | `/health` | [server.ts L88](apps/agent/src/server.ts#L88) |

### Internal (19)

| Method | Path | Source |
|---|---|---|
| GET | `/internal/agent/ai-purchase-proposal` | [server.ts L165](apps/agent/src/server.ts#L165) |
| POST | `/internal/agent/ai-purchase-proposal` | [server.ts L165](apps/agent/src/server.ts#L165) |
| POST | `/internal/agent/ai-purchase-proposal/:id/exclude-failed` | [server.ts L186](apps/agent/src/server.ts#L186) |
| POST | `/internal/agent/ai-purchase-proposal/:id/retry-failed` | [server.ts L179](apps/agent/src/server.ts#L179) |
| POST | `/internal/agent/business-event` | [server.ts L100](apps/agent/src/server.ts#L100) |
| POST | `/internal/agent/graph-proposal-review` | [server.ts L236](apps/agent/src/server.ts#L236) |
| POST | `/internal/agent/graph-proposal-risk-review` | [server.ts L263](apps/agent/src/server.ts#L263) |
| POST | `/internal/agent/graph-purchasing-resume` | [server.ts L244](apps/agent/src/server.ts#L244) |
| POST | `/internal/agent/inventory-analysis` | [server.ts L195](apps/agent/src/server.ts#L195) |
| POST | `/internal/agent/inventory-analysis/:id/retry-failed` | [server.ts L220](apps/agent/src/server.ts#L220) |
| GET | `/internal/agent/inventory-analysis/status` | [server.ts L205](apps/agent/src/server.ts#L205) |
| GET | `/internal/agent/logs` | [server.ts L270](apps/agent/src/server.ts#L270) |
| POST | `/internal/agent/logs` | [server.ts L302](apps/agent/src/server.ts#L302) |
| POST | `/internal/agent/purchase-proposals/:id/execute` | [server.ts L286](apps/agent/src/server.ts#L286) |
| POST | `/internal/agent/recommend-reorder` | [server.ts L275](apps/agent/src/server.ts#L275) |
| GET | `/internal/agent/recommendations` | [server.ts L281](apps/agent/src/server.ts#L281) |
| POST | `/internal/agent/recommendations/:id/create-purchase-request` | [server.ts L295](apps/agent/src/server.ts#L295) |
| POST | `/internal/agent/scan-inventory` | [server.ts L231](apps/agent/src/server.ts#L231) |
| POST | `/internal/agent/workflow-verification` | [server.ts L134](apps/agent/src/server.ts#L134) |
