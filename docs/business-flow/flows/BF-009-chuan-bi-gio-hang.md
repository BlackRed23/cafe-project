# BF-009 · Chuẩn bị giỏ hàng

CORE · IMPORTANT · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Khách đăng nhập chọn số lượng trên trang món, thêm vào giỏ rồi có thể tăng, giảm hoặc bỏ món. Giỏ lưu trong trình duyệt theo tài khoản và tính tạm bằng giá đã lưu khi thêm món. Đưa món vào giỏ chưa giữ hàng hay chốt giá, nên số tiền và khả năng đáp ứng có thể thay đổi khi đặt đơn. [A–G]

## 1. Mục đích, actor và trigger

Khách chuẩn bị danh sách mua trước khi đặt. /cart là đường dẫn công khai, nhưng khi chưa đăng nhập, nút thêm ở trang chi tiết cảnh báo và chuyển sang /login kèm đường dẫn hiện tại trong returnUrl. Chính CartProvider dùng dữ liệu tài khoản để chọn giỏ. Không thấy thao tác tự thêm sản phẩm sau đăng nhập trong đoạn xử lý nút này. [A,B]

## 2. Điều kiện thực hiện

Trang chi tiết dùng sản phẩm vừa tải theo [BF-008](BF-008-duyet-thuc-don.md). Khi sản phẩm không thể bán theo isProductOutOfStock(), điều khiển số lượng và nút thêm bị vô hiệu. Số lượng ban đầu là 1. Cần có dòng trong giỏ để thấy phần chỉnh sửa và nút đi tới checkout. [A,C,D]

## 3. Các bước xử lý

| Thao tác | Cách xử lý | Kết quả |
|---|---|---|
| Chọn số lượng | Ô nhập dùng parseInt. handleQtyChange() đưa giá trị không phải số hoặc dưới 1 về 1. Mức có thể thêm lấy số trên trang chi tiết trừ số cùng mã trong giỏ. [A] | Nếu vượt phần còn lại thì giới hạn và cảnh báo. Khi không còn phần nào, ô vẫn có thể hiện 1, chưa phải đã thêm thành công. |
| Thêm món mới | addToCart() kiểm tra số lượng, cờ bán và tồn của sản phẩm được truyền vào, rồi tìm theo product.id. [B,C] | Chưa có thì lưu cả đối tượng sản phẩm và số lượng. Trang chi tiết điều hướng đến /cart khi hàm báo thành công. |
| Thêm lại cùng món | Cộng với số đã có. So tổng với số khả dụng trên sản phẩm đang được thêm nếu đó là số. [B] | Vượt giới hạn thì giữ nguyên danh sách. Nếu hợp lệ chỉ thay quantity trên dòng cũ, không thay đối tượng product đã lưu. |
| Tăng hoặc giảm | Nút trong giỏ gọi updateQuantity() với số hiện tại cộng hoặc trừ 1. Hàm tra tồn từ dòng đã lưu. [B,D] | Nếu vượt tồn dạng số, trả false và trang cảnh báo. Nếu số mới không dương, gọi removeFromCart(). |
| Xóa | Nút xóa gọi removeFromCart(product.id), lọc bỏ dòng có mã tương ứng. [B,D] | Khi hết dòng, hiện giỏ trống. Không có bước hoàn lại hàng vì giỏ chưa giữ tồn. |
| Chuyển sang đặt | Nút trong giỏ chuyển /checkout. Trang cần đăng nhập, dùng tổng giỏ để tính dự kiến rồi chuyển sang [BF-010](BF-010-dat-don-ban.md). [D,E] | clearCart() chạy sau khi web nhận đơn tạo thành công, trước lần xin URL VNPay nếu có. |

## 4. Quy tắc và phân quyền

### Phân biệt kiểm tra trên web và máy chủ

| Điểm kiểm tra | Số lượng và khả năng cung ứng | Giá |
|---|---|---|
| Chi tiết và thêm vào giỏ | Ô nhập chuyển thành số nguyên. Provider chặn lượng không dương và sản phẩm không bán được, kiểm tra tổng cùng mã. Không thấy Provider tự xác minh toàn bộ cấu trúc dữ liệu lưu. [A–C] | Tạm tính chi tiết bằng giá đang xem nhân số chọn. [A] |
| Chỉnh giỏ | updateQuantity() dựa vào inventory.quantity đã lưu nếu có kiểu số, không gọi lại API sản phẩm hoặc kiểm tra lại canSell trong hàm này. Không thấy kiểm tra nguyên dương độc lập trong chính hàm cập nhật. [B,D] | Mỗi dòng dùng giá trên product đã lưu. totalAmount cộng giá nhân số lượng. [B,D] |
| Checkout | Web kiểm tra giỏ không trống, có mã sản phẩm và số lượng nguyên dương. Mỗi dòng gửi productId và quantity. [E] | Tạm tính từ giỏ cộng phí dự kiến. Không truyền giá của giỏ trong từng dòng. [E] |
| Tạo đơn | POST /api/orders yêu cầu đăng nhập. Schema kiểm tra danh sách, mã và lượng nguyên dương. Máy chủ đọc lại sản phẩm, phân loại, công thức và kho, rồi kiểm tra khả năng giữ hàng cho đơn. [F,G] | Dùng Product.price tại thời điểm xử lý và tính lại tổng trên máy chủ. [G] |

Thêm và sửa giỏ ở phía web không phải lệnh đặt hàng. Không thấy endpoint lưu giỏ hoặc bước giữ lô trong chuỗi thao tác này. Cơ chế ghi đơn và rollback được mô tả tại BF-010. [B,D–G]

## 5. Dữ liệu và kết quả

- **Trong phiên giao diện**. CartProvider nằm dưới AuthProvider và bao quanh các trang. Mỗi dòng có product và quantity, nhận diện bằng ID sản phẩm. totalItems là tổng số lượng, khác số dòng. [A,B]
- **Trong trình duyệt**. Khi có người dùng, khóa localStorage là `cart_${user.id}`. readItems() đọc JSON, chấp nhận giá trị dạng mảng. Khi khóa tài khoản thay đổi, provider đọc lại theo khóa mới. Khi danh sách hoặc khóa thay đổi, useEffect() ghi toàn bộ mảng dạng JSON nếu có khóa. Không có người dùng thì đọc ra giỏ rỗng và không ghi khóa giỏ. [B]
- **Khi xóa hết**. clearCart() đặt danh sách thành mảng rỗng. Với tài khoản hiện tại, hiệu ứng lưu ghi mảng này. Không có căn cứ từ cơ chế trên để khẳng định đồng bộ giỏ qua thiết bị hoặc xóa bản lưu của tài khoản cũ khi đổi người dùng. [B]
- **Dữ liệu nghiệp vụ**. BF-009 chỉ thay đổi trạng thái web và bản lưu trình duyệt. Khi nhận đơn thành công mới có kết quả giữ hàng do BF-010 thực hiện. [B,E,G]

## 6. Ngoại lệ quan trọng

| Tình huống | Hành vi có bằng chứng |
|---|---|
| Giá đổi sau khi đã thêm | Không thấy bước tự thay giá dòng cũ trong addToCart() hoặc updateQuantity(). Ví dụ, lần đầu lưu giá 30.000 đồng, sau đó thêm cùng mã ở mức 35.000 đồng, nếu được cộng thành hai món thì giỏ tính 60.000 đồng. Nếu giá máy chủ lúc đặt vẫn là 35.000 đồng, tiền hai món là 70.000 đồng trước phí. Đây là ví dụ tính theo mã, chưa chạy thử. [B,E,G] |
| Hàng vừa hết, ngừng bán hoặc công thức mất hiệu lực | Dòng cũ có thể còn trong giỏ. Trang chi tiết khi tải lại có thể chặn thêm. Máy chủ kiểm tra lại khi tạo đơn và có thể từ chối. Không thấy cơ chế tự xóa dòng đó khi đơn lỗi. [A–C,E,G] |
| Nhiều món cùng dùng một nguyên liệu | Kiểm tra số lượng trên giỏ diễn ra theo mã sản phẩm. BF-010 mới giữ nguyên liệu trong giao dịch tạo đơn. Đủ riêng từng món không bảo đảm đủ cả giỏ. [B,G] |
| Đọc bản lưu lỗi hoặc dữ liệu không phải mảng | readItems() trả mảng rỗng. Chưa xác minh trường hợp dữ liệu dạng mảng nhưng sai cấu trúc dòng hoặc trình duyệt từ chối ghi. [B] |
| Mất phản hồi hoặc lấy URL thanh toán lỗi | Nếu chưa nhận được đơn, web chưa gọi clearCart(). Nếu đã nhận đơn thì giỏ đã xóa trước khi xin URL. Lỗi URL không đồng nghĩa phải đặt lại. Xem [BF-011](BF-011-theo-doi-don.md) và [BF-015](BF-015-thanh-toan-truc-tuyen.md). [E] |

Ở nhánh vượt tồn, addToCart() gán cờ kết quả bên trong hàm cập nhật trạng thái rồi trả cờ bên ngoài. Xác nhận tĩnh rằng nhánh đó trả danh sách cũ. Chưa kiểm chứng thời điểm giao diện nhận cờ để cảnh báo hay điều hướng trong mọi lần bấm. [A,B]

## 7. Bằng chứng mã nguồn

- **A** `apps/web/src/routes/AppRoutes.tsx:83-94 — AppRoutes()`, `apps/web/src/App.tsx:10-17 — App()`, `apps/web/src/contexts/CartContext.ts:1-2 — CartProvider`, `apps/web/src/pages/ProductDetailPage.tsx:18-67 — fetchProduct(), handleQtyChange()`, `apps/web/src/pages/ProductDetailPage.tsx:93-95 — isProductOutOfStock()`, `apps/web/src/pages/ProductDetailPage.tsx:222-274 — ProductDetailPage()`.
- **B** `apps/web/src/contexts/CartProvider.tsx:9-40 — getInventoryQuantity(), CartProvider(), readItems(), useEffect()`, `apps/web/src/contexts/CartProvider.tsx:42-69 — addToCart()`, `apps/web/src/contexts/CartProvider.tsx:72-100 — removeFromCart(), updateQuantity(), clearCart()`.
- **C** `apps/web/src/utils/productStock.ts:3-7 — isProductOutOfStock()`, `apps/web/src/pages/ProductDetailPage.tsx:28-42 — fetchProduct()`.
- **D** `apps/web/src/pages/CartPage.tsx:11-26 — CartPage(), handleQuantityChange()`, `apps/web/src/pages/CartPage.tsx:85-117 — handleQuantityChange(), removeFromCart()`, `apps/web/src/pages/CartPage.tsx:147-161 — CartPage()`.
- **E** `apps/web/src/routes/ProtectedRoute.tsx:13-21 — ProtectedRoute()`, `apps/web/src/pages/CheckoutPage.tsx:50-50 — useCart()`, `apps/web/src/pages/CheckoutPage.tsx:157-163 — calculateShippingFee()`, `apps/web/src/pages/CheckoutPage.tsx:173-281 — handleSubmit()`, `apps/web/src/api/orders.api.ts:96-117 — normalizeOrderPayload()`.
- **F** `apps/api/src/modules/order/order.route.ts:22-22 — router.post()`, `apps/api/src/modules/order/order.validator.ts:9-15 — createOrderSchema`, `apps/api/src/modules/order/order.controller.ts:21-33 — storeOrder()`, `apps/api/src/modules/order/order.service.ts:267-273 — createOrder()`.
- **G** `apps/api/src/modules/order/order.repository.ts:28-51 — lockActiveProducts()`, `apps/api/src/modules/order/order.repository.ts:596-640 — create()`, `apps/api/src/modules/order/order.repository.ts:661-730 — create()`, `apps/api/src/modules/order/order.repository.ts:760-891 — create()`.
