# BF-038 — Nhận lại nguyên liệu đã xuất

Nhóm: RECOVERY · Mức độ: CRITICAL (toàn vẹn kho hoặc nghĩa vụ mua) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên nhận lại một phần nguyên liệu đã tiêu hao, gắn với giao dịch xuất gốc và để riêng trong lô cách ly.

## 1. Actor, trigger và quyền

ADMIN từ W25 gọi POST /ingredients/:id/returns; API kiểm quyền/validator.

## 2. Trạng thái bất thường và điều kiện

Cần giao dịch gốc CONSUME âm của đúng nguyên liệu và lô. Tổng lượng nhận lại không vượt lượng xuất; requestId chưa dùng khác nội dung.

## 3. Chuỗi xử lý

returnStock khóa nguyên liệu và requestId; tạo lô mới QUARANTINED với giá vốn/hạn của lô nguồn, ghi giao dịch RETURN, LotReturn và LotEvent, tăng Ingredient.quantity trong transaction.

## 4. Dữ liệu, trạng thái và quan hệ

Trước: lượng đã xuất, không có lô trả. Sau: tồn vật lý tăng trong lô cách ly, releaseToUsable NOT_VERIFIED; không tự đưa vào tồn khả dụng. Liên hệ BF-037 và BF-032/BF-081.

## 5. Transaction, xử lý trùng và thất bại

Gửi lại cùng dữ liệu trả replayed; vượt lượng gốc, giao dịch sai hoặc requestId xung đột trả 409. Không có bước tự phê duyệt chất lượng ở đây.

## 6. Giới hạn xác minh

Chỉ xác nhận đường mã được dẫn. Không suy diễn kết quả bên ngoài, chính sách chưa phê duyệt hoặc runtime.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/ingredient/ingredient.route.ts:76 — ingredientRoutes.post()`; `apps/api/src/modules/ingredient/ingredient-lot.service.ts:84 — returnStock()`; `apps/api/src/modules/ingredient/ingredient-lot.service.ts:103 — returnStock()`

## 8. Sơ đồ

```mermaid
flowchart LR
 A[Actor] --> C{Quyền và điều kiện}
 C -->|đủ| P[Xử lý ngoại lệ]
 C -->|không| H[Giữ hoặc từ chối]
 P --> D[(Dữ liệu)]
```
