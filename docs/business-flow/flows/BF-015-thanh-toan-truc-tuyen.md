# BF-015 · Thanh toán trực tuyến

CORE · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Khách chọn VNPay khi đặt hàng hoặc xin thanh toán lại một đơn đủ điều kiện. Hệ thống tạo đường dẫn thanh toán rồi hiển thị kết quả dựa trên giao dịch mà máy chủ đang lưu. Nếu trang báo chưa rõ kết quả, khách có thể kiểm tra lại, nhưng quán có thể cần đối soát lần trước khi hệ thống cho tạo lần mới. [A–G]

## 1. Mục đích nghiệp vụ

Tạo liên kết VNPay cho đúng đơn và số tiền, cho phép theo dõi kết quả mà không dùng tham số trên trang quay về làm bằng chứng đã thu. Tách ba hành động là xin URL, tiếp nhận thông báo của cổng và đọc trạng thái mới nhất. Phần thông báo chỉ mô tả giao điểm với BF-016 và BF-083. [A–J]

## 2. Actor và phân quyền

- Checkout, kết quả và lịch sử đều nằm trong vùng cần đăng nhập. API tạo URL và đọc trạng thái xác thực người gọi. Khi vai trò là CUSTOMER, service trả 403 nếu đơn thuộc người khác. Hai kiểm tra này không áp giới hạn chủ đơn cho mọi vai trò. [A–C,F]
- VNPay gửi thông báo máy chủ qua GET /api/payments/webhook/vnpay-ipn. Đường này không dùng phiên người mua. Service kiểm tra chữ ký và mã đơn vị nhận thanh toán. [H]

## 3. Điều kiện thực hiện

Có orderId không rỗng và method là VNPAY. Đơn phải tồn tại, chưa CANCELLED, Order.paymentStatus chưa PAID và không có Payment PAID. Phải vượt kiểm tra các lần chưa xác minh tại mục 12. Liên kết cần cấu hình cổng khả dụng. Không thấy điều kiện bắt buộc Order.status phải PENDING trong createPaymentUrl(). [B–E]

## 4. Trigger

| Nơi bắt đầu | Điều kiện trên web |
|---|---|
| [BF-010](BF-010-dat-don-ban.md) | Đã nhận đơn mới, đã xóa giỏ, phương thức VNPAY. [A] |
| [BF-011](BF-011-theo-doi-don.md) | Đơn VNPay có paymentStatus PENDING, trạng thái đơn khác CANCELLED. Chặn khi đang khởi tạo lại một đơn. [A] |
| /payment/result | Có mã đơn, giao dịch VNPAY và kết quả FAILED, CANCELLED, EXPIRED hoặc còn chờ sau thời gian thăm dò. Nút không tự tạo giao dịch. [G] |

## 5. Luồng chính

1. paymentsApi.createPaymentUrl() gửi POST /api/payments/create-url. Controller chuyển danh tính, dữ liệu hợp lệ và IP khách cho service. [B]
2. Service lấy đơn cùng các lần thanh toán, kiểm tra quyền và tình trạng thu. Dùng Order.totalAmount đã lưu, đặt thời điểm hết hạn sau 15 phút. [C]
3. Repository khóa đơn và kiểm tra lại. Với đơn VNPay vừa tạo, ưu tiên sử dụng bản ghi INITIATED đầu tiên đủ điều kiện. Gắn mã tham chiếu và hạn thanh toán. Nếu được phép tạo mới thì tăng số lần. [D]
4. Máy chủ tạo URL có chữ ký với mã tham chiếu, số tiền, địa chỉ quay về, thời điểm tạo và hạn. Ghi dữ liệu yêu cầu và URL, chuyển giao dịch còn INITIATED sang PENDING. Trả HTTP 200 gồm payUrl, paymentId, merchantRef và expiresAt. Web chuyển trình duyệt sang payUrl. [A–E]
5. Thông báo máy chủ và việc khách quay về không có thứ tự bắt buộc trong mã đã đọc. Thông báo được xác thực cập nhật dữ liệu theo mục 10. Trang kết quả chỉ gọi API đọc, không tự đánh dấu đã trả. [F–J]

## 6. Luồng thay thế

- Trang kết quả chọn tham số đầu tiên có giá trị theo thứ tự orderId, vnp_TxnRef, merchantRef. Hàm tách mã bỏ phần sau dấu gạch dưới cuối nếu chỉ có chữ số. API đọc cũng chuẩn hóa đầu vào trước khi lấy giao dịch mới nhất theo attemptNo rồi createdAt giảm dần. Không bảo đảm đó là đúng lần trong liên kết cũ. [F,G]
- Trang gọi ngay GET /api/payments/order/:orderId, nhận HTTP 200 kèm payment. Sau từng kết quả chưa kết thúc, hẹn đọc lại sau 2 giây. Khi kiểm tra thấy đã qua 30 giây thì dừng. Đây là giới hạn thăm dò của web, khác hạn liên kết 15 phút. Người dùng có thể kiểm tra thủ công hoặc về lịch sử. [F,G]
- Thanh toán lại đi qua chính API tạo URL. Không tạo lại đơn bán hoặc giữ thêm hàng qua API này. [B–E]

## 7. Luồng ngoại lệ

| Điều kiện | Hành vi |
|---|---|
| Không có mã trên trang kết quả, thiếu đơn hoặc thiếu giao dịch | Trang báo thiếu mã và không thăm dò khi không có ID. API trả 404 khi không tìm thấy dữ liệu cần thiết. [C,F,G] |
| Đơn đã thu, đã hủy hoặc tồn tại lần chưa xác minh | Từ chối 409. Nút thử lại ở web không bảo đảm máy chủ chấp nhận. [C,D,G] |
| Tạo URL hoặc ghi dữ liệu liên kết lỗi sau khi đã có giao dịch | Gọi markAttemptGatewayError() cho lần còn INITIATED hoặc PENDING rồi ném lại lỗi. GATEWAY_OUTCOME_UNKNOWN giữ PENDING, mã khác chuyển FAILED. Lỗi cấu hình được phân biệt khi có PAYMENT_CONFIG_ERROR. [C,E] |
| Mất phản hồi sau tạo đơn | Checkout chuyển về lịch sử nếu đã nhận đơn nhưng không lấy được URL. Sự cố trước khi nhận đơn thuộc BF-010. [A] |
| Cổng từ chối hoặc giao dịch bị hủy | Nhánh thông báo thất bại chỉ đổi Payment còn INITIATED hoặc PENDING sang CANCELLED với mã được chỉ định, còn lại FAILED. Không có lệnh hủy đơn trong nhánh này. [H,J] |

## 8. Quy tắc nghiệp vụ và validation

- Số tiền không lấy từ trình duyệt. Service làm tròn tổng đơn sang đơn vị đồng, bộ tạo URL nhân 100 để lập vnp_Amount. Khi nhận thông báo, kiểm tra VNPAY, VND, giá trị dạng số và khớp Payment.amount nhân 100. [C,E,H]
- Thông báo thành công cần cả mã phản hồi và trạng thái giao dịch là 00, tham chiếu tìm được Payment và có số giao dịch cổng. Mã trả về 97 khi sai kiểm tra chữ ký hoặc mã đơn vị, 01 khi thiếu giao dịch cần thiết, 04 khi sai thông tin tiền. Phản hồi 00 cho một thông báo thất bại đã xử lý không có nghĩa khách đã trả tiền. [H]
- Trang kết quả dừng thăm dò với PAID, FAILED, CANCELLED, EXPIRED hoặc REFUNDED. Chờ hết 30 giây không tự đổi trạng thái dữ liệu. [G]

## 9. Dữ liệu đọc và ghi

| Giai đoạn | Đọc | Ghi |
|---|---|---|
| Xin URL | Order, Payment của đơn | Bổ sung tham chiếu, hạn, dữ liệu gửi và phản hồi cho Payment hoặc tạo lần mới. Nhánh tạo mới cập nhật Order.paymentMethod. [C–E] |
| Thông báo | Order, Payment, PaymentCallback | Ghi nhật ký thông báo, mã giao dịch cổng, kết quả và thời điểm thu tùy nhánh. [H–J] |
| Xem kết quả | Payment mới nhất, đơn và người dùng liên quan | Trả dữ liệu hiển thị. Không ghi trạng thái thanh toán trong GET này. [F,G] |

## 10. Trạng thái trước và sau

| Sự kiện | Payment.status | Order.paymentStatus và Order.status |
|---|---|---|
| Xin URL thành công ở nhánh thông thường | INITIATED → PENDING | Chưa ghi nhận thu, không chuyển bước phục vụ. [C–E] |
| Thông báo thành công thông thường và cập nhật trúng giao dịch | PAID | Ghi PAID và paidAt. Riêng đơn PENDING chuyển PROCESSING, trạng thái khác không được đẩy sang COMPLETED. [I] |
| Thông báo thất bại cho lần đang mở | FAILED hoặc CANCELLED | applyFailedWebhookTx() không cập nhật Order. Đơn có thể vẫn hiển thị chờ thanh toán. [J] |
| Tiền về sau hủy, qua kiểm tra trùng | PAID kèm REFUND_REQUIRED | Order.paymentStatus thành PAID, Order.status vẫn CANCELLED. Xem [BF-083](BF-012-xu-ly-don.md#bf-083). [I] |

## 11. Transaction và rollback

Khóa và cấp lần thanh toán nằm trong transaction thứ nhất. Tạo URL diễn ra sau đó. Ghi payload dùng transaction khác có khóa đơn và chỉ đổi trạng thái nếu lần còn INITIATED. Thất bại sau khi cấp lần không tự rollback lần cấp trước đó. Thông báo thành công hoặc thất bại được xử lý trong giao dịch riêng. Không có transaction bao trùm tạo đơn, cổng và trình duyệt. [C–E,H–J]

## 12. Concurrency, retry và idempotency

**Khi xin URL.** Khóa Order bằng FOR UPDATE. Chặn nếu có GATEWAY_OUTCOME_UNKNOWN hoặc lần INITIATED, PENDING, EXPIRED chưa xác minh. Ngoại lệ duy nhất trong tập này là chỉ có một giao dịch trên đơn, trạng thái INITIATED, số lần 1, đúng phương thức và số tiền, chưa có merchantRef, payload gửi hoặc nhận, hạn và mã lỗi. Khi đủ điều kiện, sử dụng lại bản ghi và gắn hậu tố _1. Nếu không còn lần cản trở, tạo attemptNo bằng số lớn nhất cộng một. Một lần EXPIRED không tự cho phép tạo URL mới. [D]

**Khi nhận thông báo.** Mã sự kiện ghép tham chiếu, số giao dịch nếu có và các mã kết quả. Nếu trùng khóa, tăng số lần nhận lại, chỉ tiếp tục với bản ghi VERIFIED hoặc lỗi xử lý có tiền tố PROCESSING_ERROR. Có ràng buộc duy nhất trên providerEventId và providerTxnId trong schema. [H,K]

**Khi tiền được báo nhiều lần.** Sau khi khóa đơn và đọc lại dữ liệu, cùng lần đã PAID hoặc REFUNDED không ghi thu lần nữa. Nếu đơn đã PAID hoặc có khoản khác đã thanh toán hay hoàn thỏa điều kiện kiểm tra, lần nhận thêm có thể mang DUPLICATE_PAYMENT. Nếu đã có lần mới hơn và đơn chưa hủy, nhánh tiền về muộn ghi LATE_SETTLEMENT. Không suy ra tiền đã hoàn tự động. [H,I]

## 13. Kết quả nghiệp vụ

Tạo URL thành công chỉ chứng minh có đường dẫn. Kết quả mà trang khách đọc là Payment mới nhất trên máy chủ. Trạng thái PAID của một lần còn cần được đọc cùng các dấu hiệu thu trùng, đến muộn hoặc phải hoàn khi đối soát. [C,F–I]

## 14. Quan hệ với nghiệp vụ khác

BF-010 khởi tạo yêu cầu sau đặt hàng. [BF-079](BF-079-lap-don-tai-quan.md) có thể tạo đơn VNPay nhưng callback giao diện tại quán mở chi tiết. [BF-080](BF-079-lap-don-tai-quan.md#bf-080) chống lặp gửi đơn, không cấp lại liên kết. [BF-012](BF-012-xu-ly-don.md) tiếp nhận đơn PROCESSING, BF-083 xử lý tiền sau hủy. BF-016 sở hữu thông báo, BF-017 đối soát, BF-019 xử lý quá hạn. BF-014 không thay cho xác nhận của VNPay. [A–K]

## 15. Bằng chứng mã nguồn

- **A** `apps/web/src/routes/AppRoutes.tsx:88-110 — AppRoutes()`, `apps/web/src/pages/CheckoutPage.tsx:255-276 — handleSubmit()`, `apps/web/src/pages/MyOrdersPage.tsx:71-90 — handleRetryOnlinePayment()`, `apps/web/src/pages/MyOrdersPage.tsx:156-164 — MyOrdersPage()`, `apps/web/src/pages/admin/AdminOrdersPage.tsx:212-216 — onCreated()`.
- **B** `apps/web/src/api/payments.api.ts:12-23 — createPaymentUrl(), getPaymentByOrder()`, `apps/api/src/modules/payment/payment.route.ts:30-34 — router.post(), router.get()`, `apps/api/src/modules/payment/payment.validator.ts:22-25 — createPaymentUrlSchema`, `apps/api/src/modules/payment/payment.controller.ts:57-62 — createPaymentUrlHandler()`.
- **C** `apps/api/src/modules/payment/payment.service.ts:208-282 — createPaymentUrl()`.
- **D** `apps/api/src/modules/payment/payment.repository.ts:88-167 — findOrderWithPayments(), createAttemptSupersedingActive()`.
- **E** `apps/api/src/modules/payment/vnpay.gateway.ts:110-142 — createVNPayUrl()`, `apps/api/src/modules/payment/payment.repository.ts:169-207 — markAttemptPendingWithPayload(), markAttemptGatewayError()`.
- **F** `apps/api/src/modules/payment/payment.controller.ts:38-42 — findPaymentByOrder()`, `apps/api/src/modules/payment/payment.service.ts:44-81 — extractOrderIdFromMerchantRef(), toPaymentDto(), ensurePayment()`, `apps/api/src/modules/payment/payment.service.ts:143-148 — getPaymentByOrderId()`, `apps/api/src/modules/payment/payment.repository.ts:64-70 — findLatestByOrderId()`.
- **G** `apps/web/src/utils/payment.ts:17-26 — extractOrderIdFromMerchantRef()`, `apps/web/src/pages/PaymentResultPage.tsx:19-100 — PaymentResultPage(), fetchPaymentStatus(), poll()`, `apps/web/src/pages/PaymentResultPage.tsx:102-130 — handleManualCheck(), handleRetryPayment()`, `apps/web/src/pages/PaymentResultPage.tsx:235-259 — PaymentResultPage()`.
- **H** `apps/api/src/modules/payment/payment.controller.ts:65-69 — vnpayIpnHandler()`, `apps/api/src/modules/payment/payment.service.ts:285-364 — processVNPayIpn()`, `apps/api/src/modules/payment/payment.service.ts:368-455 — processVNPayIpn()`.
- **I** `apps/api/src/modules/payment/payment.repository.ts:271-428 — applySuccessfulWebhookTx()`.
- **J** `apps/api/src/modules/payment/payment.repository.ts:432-469 — applyFailedWebhookTx()`.
- **K** `packages/database/prisma/schema/order.prisma:158-183 — Payment.providerTxnId, PaymentCallback.providerEventId`, `apps/api/src/modules/payment/payment.repository.ts:592-609 — expireStaleOnlinePayments()`, `apps/api/src/modules/order/order.service.ts:177-189 — assertCanManuallyMarkPaid()`.

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
 A[Khách xin URL VNPay] --> B{Đủ quyền và đơn hợp lệ?}
 B -->|Không| X[Từ chối]
 B -->|Có| C[Khóa đơn và xét các lần trước]
 C -->|Còn lần chưa xác minh ngoài ngoại lệ| X
 C -->|Đủ điều kiện| D[Dùng lần đầu hoặc tạo lần mới]
 D --> E{Tạo và lưu URL?}
 E -->|Lỗi| F[Ghi lỗi hoặc giữ trạng thái chưa rõ]
 E -->|Được| G[Chuyển khách tới VNPay]
 G -.-> H[Khách quay về trang kết quả]
 G -.-> I[Cổng gửi thông báo độc lập]
 I --> J{Hợp lệ và chưa xử lý?}
 J -->|Không| K[Trả mã kiểm tra hoặc trùng]
 J -->|Có| L[Ghi kết quả theo tình trạng đơn và giao dịch]
 H --> M[Đọc lần thanh toán mới nhất]
 L -.-> M
 M -->|Còn chờ và chưa hết thời gian| N[Đợi 2 giây]
 N --> M
 M -->|Có kết quả hoặc hết thời gian| O[Hiển thị và cho chọn thao tác phù hợp]
 O -->|Khách chọn thanh toán lại| A
```
