# BF-012 · Xử lý đơn tại quán

CORE · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN
[Bảng truy vết](../../_work/phase3_traceability.md) · [Đơn khách](BF-010-dat-don-ban.md) · [Đơn tại quán](BF-079-lap-don-tai-quan.md)

## 0. Giải thích bằng ngôn ngữ đời thường

Nhân viên hoặc quản trị viên mở đơn, xác nhận món, chuyển sang chuẩn bị và hoàn tất. Hệ thống kiểm tra giá, trừ phần hàng đã giữ khi bắt đầu chuẩn bị và ghi lịch sử từng thay đổi. Nếu đơn bị hủy, quán cần kiểm tra khoản đã thu vì dấu hiệu cần hoàn chưa có nghĩa tiền đã về tay khách. [A–H]

## 1. Mục đích nghiệp vụ

Đưa đơn đã lập qua các bước phục vụ, đồng bộ trạng thái món, phần hàng đã giữ và số tiền cần thu. Phân biệt ba thao tác có kết quả khác nhau gồm đổi trạng thái đơn, sửa danh sách món và bắt đầu chuẩn bị món thay thế. [A–G]

## 2. Actor và phân quyền

STAFF hoặc ADMIN vào /admin/orders và /admin/orders/:id. API danh sách và các lệnh thay đổi tại đây kiểm tra đăng nhập và vai trò, thiếu danh tính trả 401, sai vai trò trả 403. API xem chi tiết chỉ yêu cầu đăng nhập tại route, service chặn CUSTOMER xem đơn của người khác. Phê duyệt hủy sau tiêu hao thuộc quyền ADMIN của BF-013. [A,B,H]

## 3. Điều kiện thực hiện

Đơn phải tồn tại. Khi gửi phiên bản kỳ vọng, phiên bản phải còn đúng. Chuyển trạng thái theo mục 10. Sửa món và chuẩn bị riêng món thay thế có điều kiện riêng tại mục 6. Khách thanh toán và quán ghi nhận thu là các mục tiêu khác. [B,C,F]

## 4. Trigger

Từ danh sách, mở chi tiết, chọn hành động và xác nhận. perform() chặn nếu đang gửi hoặc dữ liệu đã cũ. Luồng đổi trạng thái gửi PATCH /api/orders/:id/status kèm expectedVersion. SalesOperations gửi lệnh sửa hoặc chuẩn bị món riêng. [A,B]

## 5. Luồng chính

1. GET /api/orders đọc danh sách, GET /api/orders/:id đọc chi tiết. Web hiển thị PROCESSING thành CONFIRMED. [A–C]
2. Xác nhận đơn PENDING. Controller gọi updateOrderStatus(), chuẩn hóa CONFIRMED thành PROCESSING. Trong giao dịch, máy chủ khóa đơn, đọc lại trạng thái, khóa sản phẩm và kiểm tra giá của các dòng bán còn hiệu lực. [B–D]
3. Khi chuyển sang PREPARING lần đầu, ghi thời điểm trừ kho và gọi consumeReservedOrder() trên các dòng PENDING. Món pha chế đối chiếu nhu cầu với bản giữ nguyên liệu. Hàng đóng gói kiểm tra tồn theo lô. Giảm tồn và phần đã giữ, ghi giao dịch và chuyển các dòng được xử lý sang COMMITTED. [D,E]
4. Khi chuyển sang COMPLETED, từ chối nếu còn dòng PENDING chưa bị thay thế. Điều kiện này xét tình trạng chuẩn bị món. Trong updateOrderStatus() không thấy điều kiện bắt buộc đã trả tiền cho mọi lần hoàn tất. [C]
5. Mỗi lần chuyển qua updateStatus() ghi OrderOperation loại STATUS, đọc lại đơn, trả HTTP 200 kèm order. Giao diện thay dữ liệu hiển thị bằng phản hồi. [A,B,D]

## 6. Luồng thay thế

| Trường hợp | Xử lý |
|---|---|
| Giá thay đổi lúc xác nhận | Nếu phương thức CASH, chưa thu, không có giao dịch đã thu hoặc khác CASH, cập nhật giá món, cộng topping theo giá đã lưu và giữ nguyên phí giao. Cập nhật tổng và khoản CASH INITIATED hoặc PENDING. Ngoài điều kiện này trả 409 để đối soát. [D] |
| Sửa danh sách trước khi pha | PATCH /api/orders/:id/items. Đơn PENDING hoặc PROCESSING, chưa trừ kho, không có khoản đã thu hoặc giao dịch khác CASH. Nhả giữ cũ, đánh dấu thay thế các dòng VOIDED, tạo dòng mới cho sản phẩm pha chế hợp lệ, giữ nguyên liệu và tính lại tổng với phí giao đã lưu. Cập nhật khoản CASH PENDING, tăng phiên bản và ghi EDIT. [B,E,F] |
| Chuẩn bị món thay thế | POST /api/orders/:id/items/:itemId/prepare. Chỉ khi PREPARING và dòng bán đang hiệu lực, có originalItemId, còn PENDING. Tiêu hao cho dòng đó, tăng phiên bản và ghi PREPARE_REPLACEMENT. Không dùng lệnh này để chuẩn bị mọi món ban đầu. [B,F] |
| Cập nhật khoản thu | Schema đổi trạng thái chỉ chấp nhận PAID nếu có paymentStatus. Cho phép giữ cùng trạng thái khi kèm yêu cầu thanh toán. Khi chuyển từ chưa trả sang đã trả, kiểm tra đơn không bị hủy và điều kiện xác nhận thủ công. Màn hình có lệnh xác nhận tiền riêng thuộc BF-014. [A–D] |
| Hủy trước khi pha | Từ PENDING hoặc PROCESSING, nếu chưa trừ kho thì nhả phần giữ và vô hiệu hóa dòng còn chờ. Xử lý tiền tại [BF-083](#bf-083). Sau tiêu hao phải phân biệt với phê duyệt ngoại lệ BF-013. [C–H] |

## 7. Luồng ngoại lệ

- Không tìm thấy đơn trả 404. Chuyển sai bước trả 400. Lệch phiên bản hoặc hàng đang chờ chuẩn bị khi yêu cầu hoàn tất trả 409. Web đánh dấu dữ liệu cũ khi gặp 409 tại perform(). [A,C,D]
- Khi nhu cầu công thức khác lượng giữ, lô không khớp hoặc không đủ hàng còn hạn, không chốt chuyển bước. Lỗi kho được chuẩn hóa trong service. [C,E]
- Sửa hoặc chuẩn bị món trả 200 với operation. Nếu đã nhận thành công nhưng tải lại thất bại, SalesOperations báo thao tác đã thành công và cần tải lại. Không coi lỗi làm mới là giao dịch bị hủy. [A,B]

## 8. Quy tắc nghiệp vụ và validation

Schema trạng thái nhận các giá trị ở mục 10 và CONFIRMED. expectedVersion tùy chọn ở lệnh trạng thái. Hai lệnh theo món yêu cầu phiên bản nguyên không âm và requestId 1–128 ký tự. Lệnh sửa cần lý do 1–1.000 ký tự, danh sách không rỗng, số lượng nguyên dương. snapshot() không nhận hàng đóng gói cho dòng thay thế mới. [B,C,F]

## 9. Dữ liệu đọc và ghi

| Phạm vi | Model và tác động |
|---|---|
| Đơn và giá | Đọc Order, OrderItem, OrderItemTopping, Product, Payment. Cập nhật Order, dòng món, khoản thanh toán liên quan và ghi OrderOperation. [C,D,F] |
| Chuẩn bị và nhả giữ | Đọc Recipe, thành phần, Topping, dữ liệu giữ hàng. Cập nhật Ingredient, IngredientBatch, Inventory, InventoryBatch tùy nhánh, ghi InventoryTransaction. Nhả giữ chỉ xét dòng PENDING. [E,F] |
| Sau commit | Khi bắt đầu chuẩn bị lần đầu và có người thao tác, phát ORDER_STOCK_CONSUMED. Lỗi gọi agent được bắt riêng. Nhánh ghi ORDER_COMPLETED trong service còn kiểm tra đơn trước cập nhật chưa có stockDeductedAt. Không mặc định mọi đơn hoàn tất đều ghi sự kiện này. [C,D] |

## 10. Trạng thái trước và sau

| Trạng thái lưu | Bước tiếp theo qua API trạng thái | Ý nghĩa |
|---|---|---|
| PENDING | PROCESSING hoặc CANCELLED | Xác nhận hoặc hủy trước khi pha |
| PROCESSING | PREPARING hoặc CANCELLED | Giao diện gọi trạng thái hiện tại là CONFIRMED |
| PREPARING | COMPLETED | Cần xử lý hết dòng còn chờ chưa bị thay |
| COMPLETED, CANCELLED | Không chuyển sang trạng thái khác qua đường thông thường | Lệnh ngoại lệ sau tiêu hao có quyền và điều kiện riêng |

Bảng mô tả thay đổi trạng thái, không tính trường hợp giữ nguyên trạng thái kèm paymentStatus. Dòng món đang giữ có thể chuyển từ PENDING sang COMMITTED khi tiêu hao hoặc VOIDED khi nhả. [C,E,H]

## 11. Transaction và rollback

updateStatus() ghi đơn, thanh toán liên quan, thay đổi tồn và nhật ký thao tác trong cùng transaction. Lỗi ghi hoặc thiếu hàng làm rollback lần chuyển đó. Sửa danh sách và chuẩn bị món thay thế dùng các transaction riêng, mỗi lệnh có timeout 15 giây. Hành động đã commit không bị đảo bởi lỗi gọi agent hoặc tải lại UI. [A,D–F]

## 12. Concurrency, retry và idempotency

- Khi xác nhận, khóa dòng đơn và kiểm tra lại trạng thái cùng tình trạng thanh toán. Cập nhật có điều kiện theo ID, trạng thái và phiên bản. Hủy đơn chưa thu còn kiểm tra chưa chuyển sang PAID. Nếu không đúng một dòng được cập nhật thì trả 409. [D]
- Đổi trạng thái ghi mã thao tác từ phiên bản, trạng thái đích và thông tin thanh toán. Không suy ra có thể phát lại như lệnh sửa món. Với sửa và chuẩn bị món, hệ thống khóa đơn, tìm OrderOperation theo cặp đơn và requestId trước kiểm tra phiên bản. Cùng nội dung và actor trả thao tác cũ, khác trả 409. [D,F]

<a id="bf-083"></a>
### BF-083 · Xử lý khoản thu khi đơn bị hủy

AUTOMATED · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

Khi quán hoặc lịch tự động hủy đơn, hệ thống xem khoản thu đang ở trạng thái nào. Giao dịch đang chờ có thể bị đóng, còn khoản đã thu được đánh dấu để xử lý hoàn. Nếu VNPay báo thu thành công sau khi đơn đã hủy, quán vẫn cần theo dõi tiền về muộn. [G–J]

**Mục 1–4.** Đây là xử lý tự động theo sự kiện, không có nút hoàn tiền trong nhánh này. Điểm vào gồm hủy thông thường của STAFF hoặc ADMIN, lịch hủy đơn chưa thu, ADMIN duyệt hủy sau tiêu hao và callback VNPay đã qua kiểm tra. Các đường này không dùng chung toàn bộ logic. [B,G–J]

| Mục 5–10 · Trigger và điều kiện | Dữ liệu trước và sau, ngoại lệ |
|---|---|
| updateStatus() hủy khi Order.paymentStatus là PAID | Cập nhật Payment đang PAID của đơn với failureCode REFUND_REQUIRED. Không đổi giao dịch thành REFUNDED. [G] |
| updateStatus() hủy khi đơn chưa PAID | Chỉ Payment INITIATED hoặc PENDING chuyển EXPIRED. Mã ORDER_CANCELLED nếu có actor, ORDER_AUTO_CANCELLED nếu không. Khi không truyền paymentStatus, trạng thái thanh toán trên Order không tự chuyển FAILED trong lần ghi này. [D,G] |
| BF-019 gọi hủy tự động | Lịch xét hủy nếu không bị tắt. Chọn đơn VNPay PENDING, thanh toán PENDING, cũ hơn ngưỡng, không có lần PAID hay lần INITIATED/PENDING chưa hết hạn. Mặc định 120 phút, cấu hình không hữu hạn hoặc dưới 15 phút quay về 120. Gọi updateStatus() với CANCELLED và FAILED. Ghi kết quả từng đơn, lỗi một đơn tăng số thất bại, tiếp tục vòng lặp. [I] |
| BF-013 duyệt hủy sau tiêu hao | ADMIN duyệt yêu cầu hợp lệ khi đã trừ kho và đang PREPARING hoặc COMPLETED. Nhả phần giữ còn chờ, đổi đơn sang CANCELLED, đánh dấu Payment PAID cần hoàn. Không thấy lệnh đóng khoản chờ như nhánh updateStatus() trong khối CANCEL này. [E,H] |
| BF-016 nhận VNPay thành công sau hủy | Khi đã qua nhánh xử lý trùng, nếu đơn vẫn CANCELLED, ghi Payment PAID và REFUND_REQUIRED, cập nhật Order.paymentStatus thành PAID, giữ trạng thái đơn CANCELLED. PaymentCallback thành APPLIED kèm PAID_AFTER_CANCEL. Service phát cảnh báo và trả mã 00 cho cổng. [J] |

**Mục 11–12.** Đường hủy thông thường dùng transaction và kiểm tra phiên bản ở trên. Duyệt hủy có transaction riêng, thao tác APPLIED được trả lại nếu duyệt lặp. Callback xử lý trong transaction riêng, kiểm tra lại Order và Payment, phân biệt lần đã thanh toán, đã hoàn và khoản thu khác trước khi xử lý tiền về sau hủy. Không khẳng định mọi tình huống cạnh tranh đã được thử. [D,H,J]

**Mục 13–16.** Kết quả là cập nhật chứng từ hoặc dấu hiệu phải hoàn, không chuyển tiền. Quyết định và thực thi hoàn thuộc BF-018, vẫn PARTIAL. Điểm dừng là commit của đường gọi tương ứng hoặc lỗi. Bằng chứng G–J và sơ đồ thứ hai ở mục 16. [G–J]

## 13. Kết quả nghiệp vụ

Quán nhận trạng thái đơn mới hoặc kết quả thao tác theo món. Phiên bản và lịch sử cho biết đơn đã thay đổi. Đơn hoàn tất và việc thu đủ tiền cần được đọc riêng trên chứng từ. [B–F]

## 14. Quan hệ với nghiệp vụ khác

BF-010 và BF-079 tạo đơn. BF-081 bao quát giữ và trừ tồn. BF-013 xử lý làm lại, sửa sai, hủy sau tiêu hao. BF-014 xác nhận thu. BF-065 có thể nhận sự kiện tiêu hao. BF-083 nối BF-016, BF-019 và BF-018 theo bảng trên. [A–J]

## 15. Bằng chứng mã nguồn

- **A** `apps/web/src/routes/AppRoutes.tsx:132-161 — AppRoutes()`, `apps/web/src/pages/admin/AdminOrdersPage.tsx:30-35 — getOrders()`, `apps/web/src/pages/admin/AdminOrderDetailPage.tsx:51-109 — getOrderById(), perform()`, `apps/web/src/features/sales/SalesOperations.tsx:113-215 — submit()`, `apps/web/src/api/orders.api.ts:160-175 — editItems(), prepareItem()`, `apps/web/src/api/orders.api.ts:214-232 — updateOrderStatus()`.
- **B** `apps/api/src/modules/auth/auth.middleware.ts:60-74 — roleMiddleware()`, `apps/api/src/modules/order/order.route.ts:25-26 — router.get()`, `apps/api/src/modules/order/order.route.ts:41-64 — router.patch(), router.post()`, `apps/api/src/modules/order/order.controller.ts:42-69 — findOrder(), listOrders(), patchOrderStatus()`, `apps/api/src/modules/order/order.validator.ts:45-49 — orderStatusSchema`, `apps/api/src/modules/order/order.validator.ts:73-77 — editItemsSchema, prepareItemSchema`.
- **C** `apps/api/src/modules/order/order.service.ts:90-99 — toOrderDto()`, `apps/api/src/modules/order/order.service.ts:162-265 — ensureOrderExists(), normalizeStatus(), assertCanView(), assertTransition(), normalizeOrderError()`, `apps/api/src/modules/order/order.service.ts:279-288 — getAllOrders(), getOrderById()`, `apps/api/src/modules/order/order.service.ts:327-370 — updateOrderStatus()`, `apps/api/src/modules/payment/payment.service.ts:35-37 — MANUAL_CONFIRMABLE_METHODS`.
- **D** `apps/api/src/modules/order/order.repository.ts:970-1047 — updateStatus()`, `apps/api/src/modules/order/order.repository.ts:1050-1098 — appendManualPaymentAudit()`, `apps/api/src/modules/order/order.repository.ts:1130-1156 — updateStatus()`.
- **E** `apps/api/src/modules/order/order.repository.ts:73-185 — consumeReservedOrder()`, `apps/api/src/modules/order/order.repository.ts:213-438 — consumeReservedOrder()`, `apps/api/src/modules/order/order.repository.ts:450-536 — releaseReservedOrder()`.
- **F** `apps/api/src/modules/order/order-operations.ts:11-83 — lock(), eligibleBefore(), snapshot(), replay()`, `apps/api/src/modules/order/order-operations.ts:151-178 — editOrderItems(), prepareReplacementItem()`, `packages/database/prisma/schema/order.prisma:134-134 — @@unique([orderId, requestId])`.
- **G** `apps/api/src/modules/order/order.repository.ts:1100-1128 — updateStatus()`.
- **H** `apps/api/src/modules/order/order.route.ts:36-40 — approveOrderOperation()`, `apps/api/src/modules/order/order-operations.ts:115-149 — approveOrderOperation()`.
- **I** `apps/api/src/modules/cron/cron.service.ts:60-69 — runPaymentExpiration()`, `apps/api/src/modules/order/order.repository.ts:572-594 — findStaleUnpaidOnlineOrders()`, `apps/api/src/modules/order/order.service.ts:376-417 — resolveUnpaidOnlineOrderCancelMinutes(), autoCancelStaleUnpaidOnlineOrders()`.
- **J** `apps/api/src/modules/payment/payment.route.ts:30-30 — router.get()`, `apps/api/src/modules/payment/payment.service.ts:285-358 — processVNPayIpn()`, `apps/api/src/modules/payment/payment.service.ts:368-425 — processVNPayIpn()`, `apps/api/src/modules/payment/payment.repository.ts:271-382 — applySuccessfulWebhookTx()`.

## 16. Sơ đồ nghiệp vụ

### BF-012 · Tiến độ và thao tác món

```mermaid
flowchart TD
 A[PENDING] -->|Xác nhận và kiểm tra giá| B[PROCESSING]
 A -->|Hủy| X[CANCELLED]
 B -->|Hủy| X
 A -->|Sửa hợp lệ| E[Đổi món và giữ lại hàng]
 B -->|Sửa hợp lệ| E
 E --> K[Giữ trạng thái trước khi sửa]
 B -->|Đủ tồn và khớp lượng giữ| C[PREPARING]
 B -->|Lỗi khi trừ kho| F[Rollback lần chuyển]
 C -->|Có món thay thế chờ| G[Chuẩn bị riêng món thay thế]
 G --> C
 C -->|Không còn món chờ chưa bị thay| D[COMPLETED]
 X --> H[Nhả phần giữ và xử lý BF-083]
```

### BF-083 · Các đường xử lý thanh toán

```mermaid
flowchart TD
 M[Hủy thông thường] --> P{Đơn đã thu?}
 T[Lịch hủy đủ điều kiện] --> N[Đóng lần chờ nếu có]
 P -->|Chưa| N
 P -->|Có| R[Đánh dấu khoản PAID cần hoàn]
 A[ADMIN duyệt hủy sau tiêu hao] --> R
 L[IPN thành công sau hủy] --> C{Qua kiểm tra trùng?}
 C -->|Có| V[Ghi tiền đã thu và giữ đơn hủy]
 V --> R
 C -->|Không| Q[Xử lý theo nhánh giao dịch trùng]
 R --> B[Theo dõi hoàn tại BF-018]
```
