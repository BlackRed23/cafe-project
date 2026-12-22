# BF-008 · Duyệt thực đơn

CORE · IMPORTANT · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Khách có thể xem thực đơn mà không cần đăng nhập, lọc theo tên, danh mục hoặc giá rồi mở từng món. Quán vẫn có thể hiển thị một món đang hết hàng, nhưng khách không thể bấm thêm món đó vào giỏ. Ngay cả khi món đang có sẵn, quán chỉ giữ hàng sau khi máy chủ kiểm tra và tạo đơn thành công. [A–G,J]

## 1. Mục đích, actor và trigger

Khách mở trang chủ, /products hoặc /products/:id để tìm món, xem giá và biết số lượng có thể chọn theo dữ liệu tại thời điểm tải. Ba trang này không được bọc trong ProtectedRoute. Việc xem chi tiết tách khỏi thao tác thêm vào giỏ có yêu cầu đăng nhập ở [BF-009](BF-009-chuan-bi-gio-hang.md). [A,G]

## 2. Điều kiện thực hiện

Ba câu hỏi có câu trả lời khác nhau.

| Câu hỏi | Điều kiện áp dụng |
|---|---|
| Khách có thấy món không? | Danh sách công khai yêu cầu isActive, không có deletedAt và không có pendingDeleteUntil. Điều kiện này không đòi hỏi hàng còn đủ bán. Khi xem chi tiết công khai, bản ghi không tồn tại hoặc không thuộc phạm vi hiển thị trả 404. [C] |
| Web có cho chọn mua không? | isProductOutOfStock() chặn nếu một trong hai cờ hoạt động trả về false, đang chờ xóa, đã xóa, canSell là false hoặc số lượng không dương. Thiếu số lượng được coi là 0. Thẻ vẫn có liên kết xem chi tiết. [G] |
| Máy chủ có chấp nhận đơn không? | Đến BF-010, máy chủ đọc lại hàng bán, công thức, giá và lượng có thể giữ. Dữ liệu trên thẻ không bảo đảm đủ hàng cho số lượng khách chọn. [J] |

## 3. Các bước xử lý

1. Trang chủ gọi getProducts(), ưu tiên món còn hàng rồi lấy tối đa ba món. Nếu chưa đủ ba món còn hàng, kết quả vẫn có thể gồm món hết hàng. [A,G]
2. Trang thực đơn gọi đồng thời GET /api/products và GET /api/categories/storefront. API sản phẩm đọc danh sách, tính khả năng bán và giới hạn các trường theo vai trò. API danh mục trả nhóm hàng bán đủ điều kiện. Hai phản hồi thành công trả HTTP 200. [A–D]
3. Web thêm lựa chọn “Tất cả”, lọc và sắp xếp danh sách đã tải, rồi chia trang chín món. Tìm kiếm hoặc đổi mức giá không tạo một lần giữ kho. [A,B]
4. Khách mở liên kết trên thẻ hoặc nút thao tác của thẻ. Với nút, handleAddToCart() ở trang chủ và danh sách kiểm tra số lượng rồi chuyển sang trang chi tiết, chưa ghi món vào giỏ. Trang chi tiết gọi lại GET /api/products/:id trước khi cho chọn số lượng. [A,B,G]

## 4. Quy tắc và phân quyền

### Phạm vi dữ liệu

- Có header Authorization thì authenticateReader() chuyển qua xác thực. Không có header thì cho đọc tiếp. Chỉ khi truy vấn includeInactive bằng chuỗi true **và** vai trò là STAFF hoặc ADMIN thì danh sách dùng phạm vi nội bộ. Hai trang khách gọi getProducts() không truyền tham số này. Với chi tiết, STAFF và ADMIN có thể tra theo mã trong phạm vi nội bộ mà không cần cờ danh sách. [A–C]
- ADMIN nhận dữ liệu đầy đủ do service dựng. STAFF không nhận giá vốn, deletedAt và các mốc tạo, cập nhật. Khách và CUSTOMER còn bị lược mốc chờ xóa, danh sách nguyên liệu thiếu và chi tiết khả dụng từng nguyên liệu. Thông tin tồn trả cho nhóm này chỉ giữ số lượng và đơn vị nếu có. [C]
- Bộ lọc danh mục chỉ lấy loại PRODUCT có ít nhất một sản phẩm hoạt động, chưa xóa, không chờ xóa. Sắp theo sortOrder tăng, sau đó ngày tạo giảm. Không kiểm tra từng lô hàng để quyết định đưa danh mục vào bộ lọc. Đây là truy vấn khác với lấy sản phẩm. [D]
- Web tìm chuỗi trong tên hoặc mô tả sau khi chuyển chữ thường, so mã danh mục và chia giá thành dưới 100.000 đồng, từ 100.000 đến 200.000 đồng kể cả hai đầu và trên 200.000 đồng. Người dùng có thể sắp giá tăng, giảm hoặc tên tăng. Bước cuối luôn ưu tiên nhóm còn hàng. Danh sách gốc từ API xếp mới trước. [A,C,G]

### Nguồn giá và tình trạng bán

Giá hiển thị lấy từ Product.price, chuyển sang số trong toProductDto(). normalizeProduct() giữ giá này. Thẻ hiển thị đơn giá, trang chi tiết tính tạm theo số lượng đang chọn. Không thấy bước lấy giá từ giỏ hoặc tính lại giá bán theo giá vốn tại đây. [B,E,G]

| Loại hàng | Cách tính số lượng mà web nhận |
|---|---|
| Món pha chế | Phải có đúng một công thức hoạt động còn hiệu lực, sản lượng dương, ít nhất một thành phần bắt buộc, nguyên liệu hợp lệ và định lượng đủ độ chính xác. Từng nguyên liệu bắt buộc phải khớp tổng lô với sổ, các lô và lượng giữ không âm. Chỉ tính lô AVAILABLE, chưa hết hạn hoặc không ghi hạn, trừ phần đã giữ. Số phần bị giới hạn bởi nguyên liệu bắt buộc pha được ít phần nhất, có xét làm tròn định lượng ba chữ số thập phân. Thành phần tùy chọn không tham gia phép lấy mức thấp nhất. [E,F] |
| Hàng đóng gói | Tổng lô phải khớp số tồn, không có lô âm, lượng giữ nằm từ 0 đến tổng hàng dương còn hạn. Số có thể bán là lượng còn hạn trừ đã giữ. Khi số liệu không khớp, trả số khả dụng bằng 0. [E,F] |
| Chưa phân loại hoặc thiếu kho | Trả số lượng 0. Chưa phân loại có lý do CLASSIFICATION_REQUIRED. Hàng đóng gói thiếu kho đi vào nhánh OUT_OF_STOCK. [E] |

saleStatus ưu tiên chờ xóa, sau đó ngừng hoạt động hoặc đã xóa. Chỉ khi không có lý do chặn và số tính được dương mới là AVAILABLE với canSell bằng true. Ví dụ, một món đang hoạt động nhưng công thức chưa hợp lệ vẫn có thể hiện trên danh sách với số lượng 0. [C,E]

### Topping

Hai GET /api/toppings và /api/toppings/:id không gắn middleware đăng nhập tại route. Danh sách mặc định chỉ lấy topping hoạt động, có thể yêu cầu includeInactive=true. Khi có productId, lấy topping dùng chung hoặc của sản phẩm đó. Truy vấn chi tiết dùng ID, thiếu bản ghi trả 404. Chưa xác định thao tác gọi hai API này trên các trang khách đã xét. Không suy ra khách đã chọn topping trong giỏ. [H]

## 5. Dữ liệu và kết quả

Đọc Category, Product, Inventory, InventoryBatch, Recipe, RecipeIngredient, Ingredient và IngredientBatch. API topping đọc Topping riêng. Trả danh sách products, categories hoặc một product. Web lưu kết quả tải, bộ lọc và trang hiện tại trong trạng thái giao diện. Không có ghi đơn, giữ hàng hay thay đổi số tồn trong các truy vấn duyệt này. [A–F,H]

## 6. Ngoại lệ quan trọng

- Một trong hai yêu cầu tải danh sách hoặc danh mục thất bại thì fetchData() đi vào nhánh báo lỗi. Trang chủ có cờ tải thất bại riêng. Chi tiết báo không tìm thấy thông tin khi lời gọi lỗi, nên không thể chỉ từ câu báo đó kết luận sản phẩm bị xóa. [A,B]
- Dữ liệu lô không khớp, công thức không hợp lệ và nguyên liệu không đủ là các lý do khác nhau khiến món chưa thể bán. Chúng không tự loại sản phẩm khỏi danh sách công khai. Khi dữ liệu thay đổi, mở chi tiết có thể cho kết quả khác thẻ vừa xem. [C,E,G]
- Không có bảo đảm giá hoặc tồn được khóa trong khi duyệt. Xem [BF-009](BF-009-chuan-bi-gio-hang.md) về dữ liệu giỏ đã lưu và [BF-010](BF-010-dat-don-ban.md) về kiểm tra lúc tạo đơn. [J]

## 7. Bằng chứng mã nguồn

- **A** `apps/web/src/routes/AppRoutes.tsx:77-85 — AppRoutes()`, `apps/web/src/pages/HomePage.tsx:19-46 — fetchProducts(), handleAddToCart()`, `apps/web/src/pages/ProductListPage.tsx:28-80 — fetchData(), handleAddToCart()`, `apps/web/src/pages/ProductListPage.tsx:84-133 — getFilteredAndSortedProducts()`, `apps/web/src/pages/ProductDetailPage.tsx:28-43 — fetchProduct()`.
- **B** `apps/web/src/api/products.api.ts:4-17 — normalizeProduct()`, `apps/web/src/api/products.api.ts:40-52 — getProducts(), getProductById()`, `apps/web/src/api/categories.api.ts:22-25 — getStorefrontCategories()`, `apps/api/src/index.ts:63-66 — app.use()`, `apps/api/src/modules/product/product.controller.ts:7-18 — listProducts(), findProduct()`.
- **C** `apps/api/src/modules/product/product.route.ts:28-35 — authenticateReader()`, `apps/api/src/modules/product/product.service.ts:197-205 — ensureProductExists()`, `apps/api/src/modules/product/product.service.ts:276-305 — forReader(), visibleToReader(), getProducts(), getProductForReader()`, `apps/api/src/modules/product/product.repository.ts:106-127 — findMany()`, `apps/api/src/modules/product/product.repository.ts:142-146 — findById()`.
- **D** `apps/api/src/modules/category/category.route.ts:19-19 — router.get()`, `apps/api/src/modules/category/category.controller.ts:17-21 — listStorefrontCategories()`, `apps/api/src/modules/category/category.service.ts:94-97 — getStorefrontCategories()`, `apps/api/src/modules/category/category.repository.ts:5-9 — STOREFRONT_ACTIVE_PRODUCT_WHERE`, `apps/api/src/modules/category/category.repository.ts:55-65 — findManyStorefront()`.
- **E** `apps/api/src/modules/product/product.service.ts:58-111 — toProductDto()`, `apps/api/src/modules/product/product.service.ts:112-156 — toProductDto()`.
- **F** `apps/api/src/common/ingredient-batch-availability.ts:2-11 — isIngredientBatchUnexpired(), isIngredientBatchUsable()`, `packages/database/src/inventory-alert.ts:17-25 — packagedStockBalance()`.
- **G** `apps/web/src/utils/productStock.ts:3-26 — isProductOutOfStock(), sortProductsInStockFirst()`, `apps/web/src/features/storefront/ProductCard.tsx:14-106 — ProductCard()`, `apps/web/src/pages/ProductDetailPage.tsx:93-95 — isProductOutOfStock()`, `apps/web/src/pages/ProductDetailPage.tsx:222-274 — ProductDetailPage()`.
- **H** `apps/api/src/modules/recipe/recipe.route.ts:53-56 — toppingRoutes.get()`, `apps/api/src/modules/recipe/recipe.controller.ts:32-43 — listToppings(), getTopping()`, `apps/api/src/modules/recipe/recipe.service.ts:384-395 — listToppings(), getTopping()`, `apps/api/src/modules/recipe/recipe.repository.ts:69-84 — findToppings(), findToppingById()`.
- **J** `apps/api/src/modules/order/order.repository.ts:28-51 — lockActiveProducts()`, `apps/api/src/modules/order/order.repository.ts:661-710 — create()`, `apps/api/src/modules/order/order.repository.ts:806-890 — create()`.
