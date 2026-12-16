# Café business workflow log

This register describes business actions available through the web app and API. It records expected outcomes, not live activity. Each ID identifies a scenario for review or acceptance testing. Screen paths are entry points. Some actions are API-only or depend on record state and configuration.

## Customer journey

| ID | Entry | Action and expected outcome | Exception or handoff |
|---|---|---|---|
| U01 | `/`, `/products` | Browse the menu and open `/products/:id` to review an item. | Return to the menu if unavailable. |
| U02 | `/cart` | Add items, change quantities or remove lines. Review the total before checkout. | An empty cart needs an item before ordering. |
| U03 | `/register`, `/login` | Register and sign in, or use Google sign-in when configured. | Sign in before opening protected checkout, payment results, order history or account pages. |
| U04 | `/forgot-password` | Request a reset, follow the link to `/reset-password`, set a password and sign in. | Request another link if expired. |
| U05 | `/profile`, `/change-password` | Review account details, update profile or change password. Sign out when finished. | Correct rejected fields before saving again. |
| U06 | `/checkout` | Review items, enter applicable shipping name, address and phone, select payment and submit. Keep the order reference. | If submission times out, check history or look up the original request ID before retrying. |
| U07 | Cash | Submit the order and pay staff. Staff confirm collection in S03. | An order reference alone does not prove payment. |
| U08 | Online payment | Follow the payment link. Return to `/payment/result` and check the recorded payment for the order. | MoMo or VNPay notifications may arrive separately. If charged with an unresolved result, give staff the reference for A02. |
| U09 | `/my-orders` | Review own orders and follow fulfillment through completion or cancellation. | Contact staff for changes, cancellation or refund review. No customer cancellation endpoint identified. |

## Staff operations

Staff and admins share these operational tasks. Paths below are relative to `/admin`. Access to a screen does not grant every action on it.

| ID | Entry | Action and expected outcome | Exception or handoff |
|---|---|---|---|
| S01 | `dashboard`, `notifications` | Sign in, review outstanding work and open the affected order or inventory record. | Use `change-password` for credentials. Sign out after the shift. |
| S02 | `orders`, `orders/:id` | Find the order, verify lines, correct editable items, confirm and start fulfillment. Record preparation per item and complete when fulfilled. | Refresh if a transition is rejected. Use S04 for exceptions. |
| S03 | Order payment | Check the payment record, confirm eligible collections and verify the updated status. | Escalate provider mismatches to A02 before collecting again. |
| S04 | Order exception | Record a cancellation, remake or correction with a reason. Check the operation result. | Send operations requiring approval to A01. Track any refund separately. |
| S05 | `products`, `categories`, `recipes` | Look up menu and recipe information for preparation. | Refer product or recipe changes to A03. |
| S06 | `inventory`, `inventory/:inventoryId`, `inventory/transactions` | Compare physical and recorded stock. Review movements and identify the affected ingredient. | Route unresolved variance to S07. |
| S07 | `ingredients`, `ingredients/:id` | Trace batches, review reconciliation and submit an adjustment request or report an incident. Track its ID. | Pending requests need review in A04. |
| S08 | `purchase-requests` | Locate the delivery using the permitted receipt context. Match quantities and units, record received lots and check the receipt result. | Report discrepancies against the purchase order. Refer excess or returned goods to A07. Staff receive limited details. |
| S09 | Existing stocktake | Open an existing session, enter counts and submit for review where allowed. | New sessions return HTTP 410. Use inventory reconciliation for new counts. |

Order status vocabulary includes `PENDING`, `CONFIRMED`, `PROCESSING`, `PREPARING`, `COMPLETED` and `CANCELLED`. These are accepted labels. Follow the actions allowed for the current order. Track payment and refund outcomes independently.

## Administrator decisions

| ID | Entry under `/admin` | Action and expected outcome | Exception or handoff |
|---|---|---|---|
| A01 | `orders/:id` | Review the requested operation, affected items and reason. Approve eligible operations and verify the resulting order. | Check whether a payment adjustment is due. |
| A02 | Payment API | Reconcile the payment. If a refund is due, create the request, inspect it, execute the provider refund or attest cash repayment as applicable, then verify status. | Reconcile uncertain results against the existing refund ID before retrying. |
| A03 | `categories`, `products`, `recipes` | Maintain categories and products, map ingredient quantities and publish the intended recipe version. Verify menu availability. | Check existing orders against their saved recipe version. |
| A04 | `ingredients`, `inventory` | Maintain ingredients, import stock, review adjustments and incidents, record corrections, internal use or returns, and verify movements. Approve, reject or reopen legacy counts as appropriate. | Trace the batch and compare balances before closing a variance. |
| A05 | `inventory`, `suppliers` | Review threshold suggestions, set thresholds, maintain supplier information and check sourcing restrictions, shelf life and pack units. | Resolve missing supplier eligibility before ordering. |
| A06 | `purchase-requests/:id` | Create or review demand, select an eligible supplier and approve or reject the purchase request. Check readiness and create or consolidate purchase orders. | Preview email, verify recipient, send and track dispatch and supplier confirmation. Resolve rejection or cancellation before replacement. |
| A07 | Purchasing API | Compare S08 receipts with ordered quantities. Decide on overdelivery amendments or returns. Reconcile invoices, record payment and complete eligible requests. | Keep unresolved differences open. A receipt alone does not establish invoice payment. |
| A08 | `agent-logs` | Review authorized workflow runs, verify findings and inspect replenishment proposals. Route accepted demand through A06. | Agent proposals require admin review. Run summaries are restricted even when the route is visible. |
| A09 | `users` | Review accounts, create or edit users, verify role and active status, or remove an account when appropriate. | Verify the intended account before changing access. |
| A10 | `system-settings` | Review configuration, update settings and verify saved values. Check mail configuration for purchasing email failures. | Check send history before retrying a failed email. |
| A11 | `simulate-sale` | Select a simulation scenario, run it and review results and affected records. | Verify the target environment before running a simulation. |

## Example handoff log

Illustrative entries for one online order. Replace references with actual record IDs during acceptance testing.

| Step | Actor | Flow | Evidence | Next owner |
|---|---|---|---|---|
| 1 | Customer | U06 | Order O1 created | Customer |
| 2 | Customer | U08 | Payment P1 unresolved after return | Staff |
| 3 | Staff | S03 | P1 still unresolved for O1 | Admin |
| 4 | Admin | A02 | Reconciliation confirms payment P1 | Staff |
| 5 | Staff | S02 | Items prepared and O1 completed | Customer |
| 6 | Customer | U09 | O1 appears completed in history | Closed |

For actual reviews, record timestamp, actor role, flow ID, record reference, previous state, action, resulting state, exception reason and next owner. Omit credentials and payment secrets.

## Implementation references

- [Web routes and page guards](apps/web/src/routes/AppRoutes.tsx)
- [Authentication](apps/api/src/modules/auth/auth.routes.ts), [accounts](apps/api/src/modules/user/user.route.ts)
- [Orders](apps/api/src/modules/order/order.route.ts), [order inputs](apps/api/src/modules/order/order.validator.ts), [payments](apps/api/src/modules/payment/payment.route.ts)
- [Inventory](apps/api/src/modules/inventory/inventory.route.ts), [ingredients](apps/api/src/modules/ingredient/ingredient.route.ts), [legacy counts](apps/api/src/modules/inventory/stocktake.route.ts)
- [Purchasing](apps/api/src/modules/purchase/purchase.route.ts), [agent summaries](apps/api/src/modules/agent/agent-frontend-summary.route.ts)
