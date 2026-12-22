# BF-041 — Hoàn tác mô phỏng

Nhóm: RECOVERY · Mức độ: CRITICAL (toàn vẹn kho hoặc nghĩa vụ mua) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên chọn một giao dịch mô phỏng hoặc một đợt để khôi phục số lượng đã giảm.

## 1. Actor, trigger và quyền

ADMIN từ W33; API simulate-sale restore và batch restore theo route riêng.

## 2. Trạng thái bất thường và điều kiện

Cần transactionId hoặc danh sách/scenario hợp lệ. Repository kiểm giao dịch mô phỏng chưa khôi phục và điều kiện tồn; không coi lỗi Agent là lỗi hoàn tác đã commit.

## 3. Chuỗi xử lý

restore gọi repository.restoreSale; restoreBatch gọi restoreSalesBatch và trả số thành công/thất bại. Sau commit gọi Agent đánh giá biến động; lỗi đánh giá trả VERIFICATION_FAILED nhưng không rollback tồn.

## 4. Dữ liệu, trạng thái và quan hệ

Đọc/ghi giao dịch mô phỏng, tồn/lô và sổ kho tại repository; BF-040 tạo mô phỏng, BF-065 có thể đánh giá sau bù trừ.

## 5. Transaction, xử lý trùng và thất bại

Batch có thể thành công một phần; kết quả từng giao dịch cần xem cụ thể. Giữ FIX_CANDIDATE BF-040 về gửi lại sau commit, không tạo vấn đề trùng.

## 6. Giới hạn xác minh

Chỉ xác nhận đường mã được dẫn. Không suy diễn kết quả bên ngoài, chính sách chưa phê duyệt hoặc runtime.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/simulate-sale/simulate-sale.service.ts:65 — restore()`; `apps/api/src/modules/simulate-sale/simulate-sale.service.ts:86 — restoreBatch()`; `apps/api/src/modules/simulate-sale/simulate-sale.repository.ts:586 — restoreSale()`; `apps/api/src/modules/simulate-sale/simulate-sale.repository.ts:592 — restoreSalesBatch()`; `apps/web/src/pages/admin/AdminSimulateSalePage.tsx:355 — restoreSimulationBatch()`

## 8. Sơ đồ

```mermaid
flowchart LR
 A[Actor] --> C{Quyền và điều kiện}
 C -->|đủ| P[Xử lý ngoại lệ]
 C -->|không| H[Giữ hoặc từ chối]
 P --> D[(Dữ liệu)]
```
