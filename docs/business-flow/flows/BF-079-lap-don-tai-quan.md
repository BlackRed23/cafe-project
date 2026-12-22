# BF-079 · Lập đơn tại quán

CORE · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN
[Bảng truy vết](../../_work/phase3_traceability.md) · [BF-010](BF-010-dat-don-ban.md) · [BF-012](BF-012-xu-ly-don.md)

## 0. Giải thích bằng ngôn ngữ đời thường

Nhân viên hoặc quản trị viên chọn món và cách thanh toán trên màn hình đơn hàng. Hệ thống lưu yêu cầu trên trình duyệt, tạo đơn trên máy chủ và mở trang chi tiết khi nhận được kết quả. Nếu phản hồi bị mất, nhân viên có thể dùng lại yêu cầu đã lưu để kiểm tra đơn trước khi gửi lại. [A–D]

## 1. Mục đích nghiệp vụ

Lập đơn từ khu vực vận hành và giữ được căn cứ tìm lại đơn trong trường hợp chưa rõ lần gửi đã thành công hay chưa. Phạm vi này kết thúc khi có đơn để xử lý tại BF-012. [A–C]

## 2. Actor và phân quyền

Màn hình /admin/orders nằm trong AdminRoute dành cho STAFF và ADMIN. API tạo và tra mã yêu cầu chỉ đòi hỏi đăng nhập. Máy chủ lấy ID người đang đăng nhập làm chủ đơn và làm thành phần định danh yêu cầu. Tên người nhận không thay đổi chủ tài khoản của đơn. [A,D,E]

## 3. Điều kiện thực hiện

Cần có sản phẩm được chọn, số lượng nguyên dương trong giới hạn số nguyên an toàn và khả năng ghi sessionStorage. Khi mở biểu mẫu, giao diện tải sản phẩm, lọc bỏ món được đánh dấu hết hàng. Khả năng cung ứng cuối cùng phụ thuộc lần kiểm tra trên máy chủ. [B,E]

## 4. Trigger

Nhấn tạo đơn tại danh sách quản trị, nhập mặt hàng, chọn CASH hoặc VNPAY, rồi gửi biểu mẫu. Khi mở lại với dữ liệu đã lưu, biểu mẫu khôi phục yêu cầu theo khóa có ID người dùng. [A,B]

## 5. Luồng chính

1. SalesCreateForm lấy lựa chọn hiện tại, tạo requestId bằng randomUUID() nếu chưa có yêu cầu cần tiếp tục. [B]
2. Ghi yêu cầu vào sessionStorage trước khi gọi mạng. Biểu mẫu khóa gửi đồng thời và khóa trường chỉnh sửa khi đã có yêu cầu. [B]
3. submitSalesOrder() gọi ordersApi.createOrder(). API chuẩn hóa và giữ requestId, gửi POST /api/orders. [C,D]
4. Máy chủ kiểm tra trùng theo mục 12. Nếu mới, áp dụng quy tắc tính giá, tạo thanh toán và giữ hàng tại [BF-010, mục 5–12](BF-010-dat-don-ban.md). [D,E]
5. Khi lấy được đơn, web xóa yêu cầu lưu, bỏ cờ chưa rõ kết quả, báo xác nhận và mở /admin/orders/:id. [A,B]

## 6. Luồng thay thế

- Chọn VNPAY tạo giao dịch INITIATED. Sau khi có đơn, callback của màn hình này mở chi tiết đơn. Không thấy lệnh mở URL thanh toán như checkout của khách trong callback này. [A,B,E]
- Khi có yêu cầu lưu, xử lý theo [BF-080](#bf-080). Nếu mã khớp với đơn đã tạo, có thể nhận lại đơn mà không ghi thêm lần giữ hàng. [C–E]

## 7. Luồng ngoại lệ

Không tải được món thì giao diện báo lỗi. Không lưu được mã yêu cầu thì dừng trước lệnh mạng. Nếu kết quả tạo đơn chưa rõ hoặc máy chủ trả 409, giữ nguyên ý định gửi. Lỗi xác định khác khi chưa ở chế độ đối chiếu sẽ xóa yêu cầu lưu để nhập lại. [B,C]

## 8. Quy tắc nghiệp vụ và validation

Tiền mặt là mặc định khi mở mới. Các trường giao hàng được cắt khoảng trắng và đi qua cùng schema với BF-010. Không thấy ngoại lệ miễn phí riêng cho màn hình tại quán trong create(). Với địa chỉ trống, detectShippingZone() trả PROVINCE. Dưới 500.000 đồng tiền hàng, phí theo mã là 50.000 đồng. Đây là hệ quả tĩnh cần đối chiếu ở Phase 4, chưa xác nhận chính sách bán tại quán. [B,D,E,F]

## 9. Dữ liệu đọc và ghi

Đọc danh mục hàng và bản yêu cầu trong sessionStorage. Ghi yêu cầu theo khóa sales-create-intent kèm ID người dùng. Máy chủ tra Order kèm Payment trước khi ghi mới. Các model ghi mới và giữ tồn dùng chung [BF-010, mục 9](BF-010-dat-don-ban.md). Không có căn cứ cho rằng dữ liệu phiên trình duyệt đồng bộ sang thiết bị khác. [A,B,E]

## 10. Trạng thái trước và sau

Chưa có yêu cầu → đã lưu nội dung và mã → đang gửi → đã xác nhận và xóa bản lưu, hoặc còn bản lưu để đối chiếu. Đơn mới là PENDING, thanh toán của đơn PENDING. Đơn tìm lại có thể đã sang trạng thái khác, vì API đọc bản ghi hiện có. [B–E]

## 11. Transaction và rollback

Khóa theo mã, tìm đơn cũ và tạo đơn mới trong cùng giao dịch cơ sở dữ liệu. Lưu hoặc xóa trên trình duyệt nằm ngoài giao dịch ấy. Khi mạng gián đoạn, không thể dùng việc còn bản lưu để kết luận giao dịch đã rollback. [B,C,E]

<a id="ma-yeu-cau"></a>
## 12. Concurrency, retry và idempotency

Máy chủ tính mã đơn từ người gọi và requestId, tính mã thanh toán ban đầu từ mã đơn và nội dung yêu cầu gồm các dòng, topping, thông tin giao, ghi chú và cách thanh toán. Khóa giao dịch theo mã đơn. Nếu đơn tồn tại, có mã thanh toán khớp thì trả bản ghi hiện có, nếu không trả 409. Nhánh POST vẫn đi qua phản hồi 201 khi trả lại bản ghi. Khóa UI và kiểm tra ở máy chủ có phạm vi khác nhau. [B,D,E]

<a id="bf-080"></a>
### BF-080 · Tìm lại đơn chưa rõ kết quả

RECOVERY · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

Nhân viên kiểm tra lại yêu cầu đã gửi khi không biết quán đã nhận đơn hay chưa. Hệ thống dùng mã lưu trong phiên để tìm đơn thuộc lần gửi đó. Chỉ khi lần tra trước khi gửi lại trả 404 thì nhánh đối chiếu mới chuyển sang thử tạo với cùng mã. [B–E]

| Nội dung riêng của BF-080 | Hành vi |
|---|---|
| Mục tiêu, actor và điều kiện, mục 1–4 | Nhân viên hoặc quản trị dùng lại yêu cầu còn mã và danh sách món. Khôi phục biểu mẫu đặt cờ chưa rõ kết quả. Không có vòng lặp tự gửi khi mở trang. [A,B] |
| Luồng chính, mục 5 | Khi đang đối chiếu, gọi GET /api/orders/by-request/:requestId trước. Controller kiểm tra mã không rỗng, không dư khoảng trắng và tối đa 128 ký tự, suy ra ID theo người gọi, gọi getOrderById() và kiểm tra quyền xem. Tìm thấy trả 200 kèm order và kết thúc. [C–E] |
| Thay thế và lỗi, mục 6–8 | Tra trước trả 404 mới đi tiếp POST. Lỗi khác được chuyển lên. Nếu POST lỗi không có mã trạng thái, 408, 429 hoặc từ 500, thử GET ngay một lần. Nếu lần tra này lỗi, trả lại lỗi ban đầu, không lặp POST ngay. 409 tự nó không kích hoạt GET tức thì nhưng giữ bản lưu cho lần kiểm tra sau. [B,C] |
| Dữ liệu và trạng thái, mục 9–10 | GET đọc Order và dữ liệu liên quan, không tạo đơn hoặc giữ hàng. Khi nhận được đơn thì xóa bản lưu và mở chi tiết. Nếu chưa xác nhận, giữ yêu cầu theo quy tắc mục 7. [B–E] |
| Transaction và chống lặp, mục 11–12 | GET và POST độc lập. Chỉ POST có giao dịch ghi. GET xác định đơn bằng người dùng và mã yêu cầu, không so lại nội dung biểu mẫu như POST. Không thực hiện giao dịch đảo. [C–E] |
| Kết quả và quan hệ, mục 13–16 | Trả đơn cũ hoặc tạo theo BF-079 nếu chưa tìm thấy. Không áp dụng mặc định cho BF-010. Bằng chứng B–E, sơ đồ mục 16 dùng chung. |

## 13. Kết quả nghiệp vụ

Người vận hành có một đơn đã xác nhận trên máy chủ để mở chi tiết hoặc thấy lỗi cùng trạng thái yêu cầu còn lưu. Chưa đủ căn cứ kết luận khách đã thanh toán. [A–E]

## 14. Quan hệ với nghiệp vụ khác

BF-010 sở hữu mô tả chung của API tạo đơn. BF-080 bảo toàn kết quả chưa rõ trong màn hình này. BF-012 tiếp nhận đơn, BF-014 và BF-015 quản lý phần thanh toán tương ứng. [A,D,E]

## 15. Bằng chứng mã nguồn

- **A** `apps/web/src/routes/AppRoutes.tsx:132-160 — AppRoutes()`, `apps/web/src/routes/AdminRoute.tsx:13-22 — AdminRoute()`, `apps/web/src/pages/admin/AdminOrdersPage.tsx:79-79 — setCreate()`, `apps/web/src/pages/admin/AdminOrdersPage.tsx:212-216 — onCreated()`.
- **B** `apps/web/src/features/sales/SalesCreateOrder.tsx:104-168 — SalesCreateOrder(), SalesCreateForm()`, `apps/web/src/features/sales/SalesCreateOrder.tsx:170-248 — useEffect(), submit()`, `apps/web/src/features/sales/SalesCreateOrder.tsx:258-301 — SalesCreateForm()`.
- **C** `apps/web/src/features/sales/salesFeedback.ts:53-56 — uncertainOutcome()`, `apps/web/src/features/sales/salesFeedback.ts:90-118 — submitSalesOrder()`.
- **D** `apps/web/src/api/orders.api.ts:96-117 — normalizeOrderPayload()`, `apps/web/src/api/orders.api.ts:129-139 — getOrderByRequest()`, `apps/web/src/api/orders.api.ts:178-184 — createOrder()`, `apps/api/src/modules/order/order.route.ts:22-24 — router.post(), router.get()`, `apps/api/src/modules/order/order.controller.ts:21-34 — storeOrder()`, `apps/api/src/modules/order/order.controller.ts:48-55 — findOrderByRequest()`.
- **E** `apps/api/src/modules/order/order-submission.ts:8-18 — submissionOrderId(), submissionPaymentId()`, `apps/api/src/modules/order/order.service.ts:162-175 — ensureOrderExists(), assertCanView()`, `apps/api/src/modules/order/order.service.ts:283-287 — getOrderById()`, `apps/api/src/modules/order/order.repository.ts:596-610 — create()`, `apps/api/src/modules/order/order.repository.ts:694-759 — tx.order.create()`.
- **F** `apps/api/src/modules/order/order.validator.ts:16-43 — createOrderSchema`, `apps/api/src/modules/order/shipping.service.ts:3-43 — detectShippingZone(), calculateShippingFee()`.

## 16. Sơ đồ BF-079 và BF-080

```mermaid
flowchart TD
 A[Nhân sự gửi biểu mẫu] --> B{Lưu được yêu cầu?}
 B -->|Không| X[Dừng và báo lỗi]
 B -->|Có| C{Cần tìm lại?}
 C -->|Có| D[BF-080 tra theo mã]
 D -->|Tìm thấy| S[Xóa bản lưu và mở đơn]
 D -->|404| E[POST với mã đã lưu]
 D -->|Lỗi khác| F[Giữ yêu cầu]
 C -->|Không| E
 E -->|Đơn mới hoặc trùng khớp| S
 E -->|Chưa rõ kết quả| G[Tra lại một lần]
 G -->|Có đơn| S
 G -->|Không xác nhận được| F
 E -->|409 hoặc lỗi khi đang đối chiếu| F
 E -->|Lỗi xác định khác khi gửi mới| H[Xóa yêu cầu và báo lỗi]
```
