# BF-037 — Truy xuất, cách ly hoặc thu hồi lô

Nhóm: RECOVERY · Mức độ: CRITICAL (toàn vẹn kho hoặc nghĩa vụ mua) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên tìm các đơn và giao dịch liên quan tới lô nghi ngờ, rồi cách ly hoặc đánh dấu thu hồi để lô không tiếp tục được dùng.

## 1. Actor, trigger và quyền

ADMIN từ W25; GET trace cho ADMIN/STAFF, POST quarantine/recall và DELETE lô chỉ ADMIN.

## 2. Trạng thái bất thường và điều kiện

Chuyển trạng thái cần lô thuộc đúng nguyên liệu, requestId và lý do. RECALL không bị hạ xuống QUARANTINED. Không có thao tác trả lô về AVAILABLE ở đường này.

## 3. Chuỗi xử lý

trace đọc LotEvent, giao dịch xuất, đơn và lô nhận lại trong RepeatableRead. transition khóa nguyên liệu, dùng advisory lock theo requestId, kiểm replay, ghi qualityStatus/LotEvent và tăng rowVersion trong transaction. remove luôn từ chối xóa vật lý.

## 4. Dữ liệu, trạng thái và quan hệ

Đọc/ghi IngredientBatch, LotEvent; đọc Order, InventoryTransaction, LotReturn. BF-038 là nhận lại lô; BF-008/BF-081 dùng điều kiện lô khả dụng.

## 5. Transaction, xử lý trùng và thất bại

requestId dùng lại khác nội dung trả 409. Chưa xác minh hành động thu hồi ngoài kho hoặc thông báo cho khách; không tự suy ra từ danh sách truy xuất.

## 6. Giới hạn xác minh

Chỉ xác nhận đường mã được dẫn. Không suy diễn kết quả bên ngoài, chính sách chưa phê duyệt hoặc runtime.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/ingredient/ingredient.route.ts:65 — ingredientRoutes.get()`; `apps/api/src/modules/ingredient/ingredient-lot.service.ts:46 — transition()`; `apps/api/src/modules/ingredient/ingredient-lot.service.ts:69 — trace()`; `apps/api/src/modules/ingredient/ingredient-lot.service.ts:130 — remove()`

## 8. Sơ đồ

```mermaid
flowchart LR
 A[Actor] --> C{Quyền và điều kiện}
 C -->|đủ| P[Xử lý ngoại lệ]
 C -->|không| H[Giữ hoặc từ chối]
 P --> D[(Dữ liệu)]
```
