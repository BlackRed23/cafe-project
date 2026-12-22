# BF-044 — Thiết lập yêu cầu hạn dùng

Nhóm: ADMINISTRATIVE · Mức độ: IMPORTANT (chuẩn nhận hàng) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên ghi ngưỡng số ngày hạn dùng mong muốn cho nguyên liệu hoặc nhóm nguyên liệu khi mua.

## 1. Mục đích, actor và trigger

ADMIN qua API-only E116–E117; GET và POST /purchase-requests/shelf-life-rules adminOnly.

## 2. Điều kiện thực hiện

Cần requestId, phạm vi nguyên liệu hoặc danh mục hợp lệ; cùng requestId chỉ được phát lại nếu nội dung và actor giống nhau.

## 3. Các bước xử lý

Trong transaction, service tìm requestId cũ; nếu chưa có thì kiểm nguyên liệu/danh mục INGREDIENT rồi lưu PurchaseShelfLifeRule trạng thái DRAFT.

## 4. Quy tắc và phân quyền

Quyền API kiểm soát thao tác ghi; chỉ khẳng định hành vi được chỉ ra trong bằng chứng bên dưới.

## 5. Dữ liệu và kết quả

Đọc/ghi PurchaseShelfLifeRule, Ingredient, Category. Quan hệ BF-049/BF-054 về lập PO và nhận hàng; chưa có phê duyệt chính sách từ đường này.

## 6. Ngoại lệ quan trọng

Cùng requestId khác nội dung bị 409; phản hồi policyApproval BLOCKED_POLICY và approvedDefault null. Giữ U07 về caller UI.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/purchase/purchase.route.ts:119 — router.get()`; `apps/api/src/modules/purchase/purchase.route.ts:123 — router.post()`; `apps/api/src/modules/purchase/purchase-order.service.ts:1186 — configureShelfLifeRule()`; `apps/api/src/modules/purchase/purchase-order.service.ts:1211 — listShelfLifeRules()`
