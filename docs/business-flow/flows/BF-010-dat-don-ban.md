# BF-010 · Đặt đơn bán

CORE · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN
[Bảng truy vết](../../_work/phase3_traceability.md) · [Đơn tại quán](BF-079-lap-don-tai-quan.md) · [Xử lý đơn](BF-012-xu-ly-don.md)

## 0. Giải thích bằng ngôn ngữ đời thường

Khách đã đăng nhập chọn món từ giỏ, nhập người nhận và chọn tiền mặt hoặc VNPay. Hệ thống tính lại số tiền, tạo đơn chờ xử lý và giữ hàng nếu đủ tồn. Nếu chưa mở được trang thanh toán sau khi tạo đơn, khách cần xem đơn đã có trong lịch sử để tránh đặt lại. [A–F]

## 1. Mục đích nghiệp vụ

Chuyển giỏ hàng thành một đơn gắn với người đặt, có giá bán, phí giao, giao dịch thanh toán ban đầu và số lượng giữ cho đơn. Việc tạo đơn thành công chưa xác nhận đã thu tiền. [D–F]

## 2. Actor và phân quyền

Khách dùng trang checkout được bảo vệ. POST /api/orders yêu cầu xác thực nhưng không giới hạn CUSTOMER. Middleware lấy danh tính hiện tại từ phiên hợp lệ, thiếu token trả 401. Controller dùng ID người gọi để tạo đơn. Đây cũng là cơ chế dùng cho BF-079. [A,C]

## 3. Điều kiện thực hiện

- Giao diện chặn gửi khi đang xử lý, giỏ trống, thiếu mã hàng, số lượng không nguyên dương hoặc sai thông tin giao hàng. Phải chọn tỉnh, huyện, xã và nhập địa chỉ chi tiết dài 3–250 ký tự. Tên có chữ, dài 2–100 ký tự, số điện thoại theo mẫu Việt Nam, ghi chú tối đa 500 ký tự. [A]
- API kiểm tra riêng theo mục 8. Tại thời điểm ghi, hàng phải còn bán, có phân loại kho và đủ tồn khả dụng. [C–E]

## 4. Trigger

Người mua gửi biểu mẫu tại /checkout. handleSubmit() ghép địa chỉ, chuyển mỗi dòng giỏ thành mã sản phẩm và số lượng, rồi gọi ordersApi.createOrder(). Không thấy requestId hoặc topping trong dữ liệu được tạo tại bước này. [A,B]

## 5. Luồng chính

1. Web chuẩn hóa thông tin và gửi POST /api/orders. Middleware kiểm tra xác thực, dữ liệu và chuyển sang storeOrder(). [A–C]
2. createOrder() gọi orderRepository.create(). Trong một giao dịch, hệ thống khóa đọc sản phẩm, kiểm tra trạng thái bán, tải kho, công thức và lựa chọn kèm nếu có. [C,D]
3. Tính giá từ dữ liệu máy chủ, xác định vùng giao và tạo đơn cùng các dòng món, lựa chọn kèm và khoản thanh toán. [D]
4. Giữ lượng nguyên liệu hoặc hàng đóng gói cho từng dòng. Nếu một dòng thất bại, toàn bộ giao dịch tạo đơn không hoàn tất. [D,E]
5. Controller trả HTTP 201 kèm order. Khi nhận được đơn, web xóa giỏ. Với tiền mặt, khách được chuyển đến /my-orders?success=true. [A–C]

## 6. Luồng thay thế

- VNPay chuyển tiếp BF-015. Sau khi xóa giỏ, web xin liên kết bằng ID đơn rồi chuyển trình duyệt đến trang thanh toán. [A]
- API cho phép mã yêu cầu và topping dù biểu mẫu khách không gửi hai trường này. Cơ chế dùng lại mã được mô tả tại [BF-079, mục 12](BF-079-lap-don-tai-quan.md#ma-yeu-cau). [B,C,G]

## 7. Luồng ngoại lệ

| Điều kiện | Kết quả quan sát từ mã |
|---|---|
| Món vừa ngừng bán, bị xóa hoặc không tìm thấy khi khóa | Từ chối 409, yêu cầu làm mới giỏ. [D] |
| Hàng chưa phân loại, công thức không hợp lệ hoặc thiếu nguyên liệu khả dụng | Dừng tạo. Lỗi nghiệp vụ có mã riêng được giữ, nhóm lỗi thiếu tồn được chuẩn hóa thành 400. [D,E,H] |
| Tạo đơn báo lỗi hoặc mất phản hồi | Web báo lỗi, chưa đến lệnh xóa giỏ. Không thể từ lỗi mạng suy ra máy chủ chưa ghi đơn. [A,B] |
| Đã có đơn nhưng xin URL VNPay lỗi | Báo lỗi và chuyển /my-orders. Đơn đã tạo nằm ngoài lần gọi thanh toán này. [A] |

## 8. Quy tắc nghiệp vụ và validation

- Tối thiểu một dòng, mã hàng không rỗng, số lượng món và topping nguyên dương. Tên, điện thoại và địa chỉ có thể vắng hoặc rỗng ở API. Nếu có nội dung, địa chỉ ghép dài 5–400 ký tự. Điện thoại được bỏ khoảng trắng, dấu chấm và gạch ngang. CASH là mặc định, lựa chọn còn lại là VNPAY. [C]
- Tiền hàng là tổng giá sản phẩm nhân số lượng cộng tổng giá từng topping nhân số lượng topping trên dòng. Không nhân khoản topping thêm lần nữa theo số món. [D]
- Từ 500.000 đồng tiền hàng, phí bằng 0. Dưới mốc này, dò từ khóa nội thành trước, ngoại thành sau, còn lại là tỉnh. Phí tương ứng 20.000, 35.000 và 50.000 đồng. Không có địa chỉ cũng đi qua phép tính này. [D]
- Món pha chế cần đúng một công thức hoạt động đúng thời hạn, sản lượng dương, có thành phần bắt buộc và nguyên liệu hợp lệ. Nhu cầu thành phần bắt buộc bằng định lượng nhân số món chia sản lượng, làm tròn ba chữ số thập phân. Cộng nhu cầu topping trong nhánh pha chế. [D,E]
- Đối chiếu tổng theo lô với tồn, kiểm tra lô âm và số đã giữ. Nguyên liệu loại phần hết hạn hoặc chất lượng không AVAILABLE ra khỏi khả dụng. Hàng đóng gói chỉ tính lô còn hạn. [E]

## 9. Dữ liệu đọc và ghi

| Vai trò | Dữ liệu |
|---|---|
| Đọc | User qua xác thực, Product, Recipe và thành phần, Ingredient, Topping và thành phần, IngredientBatch, Inventory, InventoryBatch. [C–E] |
| Ghi | Order, OrderItem, OrderItemTopping nếu có, Payment. Tăng Ingredient.reserved hoặc Inventory.reservedStock. InventoryTransaction dùng RESERVE cho nguyên liệu, ORDER cho giữ hàng đóng gói. [D,E] |
| Phía khách | Xóa giỏ sau phản hồi tạo thành công. Việc lấy URL là yêu cầu khác. [A] |

## 10. Trạng thái trước và sau

Chưa có đơn → Order.status PENDING và Order.paymentStatus PENDING. Payment.status là PENDING với CASH hoặc INITIATED với VNPAY. Tồn vật lý chưa bị trừ ở bước giữ. Lượng sẵn sàng cho đơn khác giảm theo phần giữ. [D,E]

## 11. Transaction và rollback

Ghi đơn, thanh toán và giữ hàng nằm trong cùng prisma.$transaction(). Ngoại lệ làm giao dịch thất bại, kể cả sau khi đã gọi tạo bản ghi đơn. Giỏ hàng, điều hướng và yêu cầu lấy URL không thuộc transaction này. [A,D,E]

## 12. Concurrency, retry và idempotency

Khóa sản phẩm theo mã đã sắp xếp. Khóa dòng nguyên liệu hoặc kho và chỉ tăng lượng giữ nếu điều kiện số lượng còn đúng. Kiểm tra đang gửi trên UI chỉ chặn thao tác tại chỗ. Checkout không truyền requestId nên nhánh tìm lại theo mã của máy chủ không chạy cho yêu cầu này. [A,D,E,G]

## 13. Kết quả nghiệp vụ

Khách có mã đơn để theo dõi, quán có đơn chờ xử lý và hàng được giữ. Chỉ thông báo thanh toán hoặc xác nhận thu tiền ở luồng khác mới cung cấp thêm bằng chứng về khoản thu. [A,C,D]

## 14. Quan hệ với nghiệp vụ khác

BF-009 cung cấp giỏ. BF-011 nhận điều hướng lịch sử. BF-015 xử lý thanh toán trực tuyến. BF-079 dùng chung API tạo. BF-081 bao quát giữ, tiêu hao và nhả hàng, trong đó [BF-012](BF-012-xu-ly-don.md) mô tả các thay đổi khi xử lý đơn. [A,D,E,G]

## 15. Bằng chứng mã nguồn

- **A** `apps/web/src/routes/AppRoutes.tsx:88-94 — AppRoutes()`, `apps/web/src/pages/CheckoutPage.tsx:173-281 — handleSubmit()`.
- **B** `apps/web/src/api/orders.api.ts:96-117 — normalizeOrderPayload()`, `apps/web/src/api/orders.api.ts:178-184 — createOrder()`.
- **C** `apps/api/src/index.ts:70-70 — app.use()`, `apps/api/src/modules/auth/auth.middleware.ts:32-52 — verifyAuthToken()`, `apps/api/src/modules/order/order.route.ts:22-22 — router.post()`, `apps/api/src/modules/order/order.validator.ts:4-43 — createOrderSchema`, `apps/api/src/modules/order/order.controller.ts:21-34 — storeOrder()`, `apps/api/src/modules/order/order.service.ts:267-273 — createOrder()`.
- **D** `apps/api/src/modules/order/order.repository.ts:28-51 — lockActiveProducts()`, `apps/api/src/modules/order/order.repository.ts:596-759 — create()`, `apps/api/src/modules/order/shipping.service.ts:3-43 — detectShippingZone(), calculateShippingFee()`.
- **E** `apps/api/src/modules/order/order.repository.ts:760-891 — create()`.
- **F** `apps/api/src/modules/order/order.repository.ts:698-756 — tx.order.create()`.
- **G** `apps/api/src/modules/order/order.repository.ts:597-610 — create()`.
- **H** `apps/api/src/modules/order/order.service.ts:235-265 — normalizeOrderError()`.

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
 A[Khách gửi giỏ] --> B{Hợp lệ và đã đăng nhập?}
 B -->|Không| X[Dừng trước khi tạo]
 B -->|Có| C[Kiểm tra hàng và tính tổng tiền]
 C --> D[Tạo đơn và giao dịch trong transaction]
 D --> E{Giữ đủ hàng?}
 C -->|Dữ liệu không hợp lệ| F[Rollback]
 E -->|Không| F
 E -->|Có| G[Commit và trả đơn]
 G -->|Web nhận đơn| H[Xóa giỏ]
 G -->|Mất phản hồi| I[Chưa rõ kết quả ở web]
 H -->|Tiền mặt| J[Lịch sử đơn]
 H -->|VNPay| K{Lấy được URL?}
 K -->|Có| L[Trang thanh toán]
 K -->|Không| J
```
