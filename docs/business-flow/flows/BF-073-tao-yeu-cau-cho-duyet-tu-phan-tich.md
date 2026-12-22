# BF-073 — Tạo yêu cầu chờ duyệt từ phân tích

Nhóm: AUTOMATED · Mức độ: CRITICAL (phát sinh chứng từ mua) · Xác minh: PARTIAL · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Khi phân tích thiếu hàng có bằng chứng và chế độ cho phép, hệ thống có thể lập PR chờ ADMIN duyệt. Phân tích hoặc gợi ý đơn thuần chưa phải chứng từ mua.

## 1. Actor, trigger và quyền

Caller là nhánh runPendingPurchaseGraph/runPendingPurchaseBatch của phân tích phạm vi, gọi API nội bộ /internal/pending-purchase-requests hoặc /internal/unified-purchase-requests.

## 2. Điều kiện kích hoạt, bỏ qua và dừng

API yêu cầu AGENT_AUTO_PENDING_PR=YES và principal proposal-service. Với SYSTEM_READ_ONLY, cần attestation đọc có alertAttempt; actor khác phải là ADMIN hoạt động. Bằng chứng và phạm vi items phải khớp, graph ID được verify trong transaction.

## 3. Chuỗi xử lý

Nhánh đơn mục validate automaticDraftSchema hoặc preliminaryPurchaseRequestSchema rồi tạo draft/preliminary PR; nhánh gộp validate unifiedCreateBodySchema, so từng proof rồi createUnifiedPurchaseRequests. Các PR tạo ra chờ duyệt, không phải PO đã gửi.

## 4. Quy tắc và quyết định

Quy tắc phạm vi, claim, proof và trạng thái do mã kiểm; graph có thể đề xuất/đưa dữ liệu đầu vào nhưng không thay thế xác minh backend. Đọc graph audit, tồn/nhu cầu/nguồn; ghi PurchaseRequest và lineage khi nhánh thành công. Liên hệ BF-045/BF-048/BF-070/BF-071/BF-074.

## 5. Dữ liệu và tác động

Các đối tượng đọc/ghi được phân biệt trong phần quy tắc; trạng thái phát sinh chứng từ chỉ thuộc nhánh đủ bằng chứng. Cơ chế quét chung đã ghi ở BF-063 và BF-067.

## 6. Ngoại lệ, retry và giới hạn

PARTIAL theo U04/U08: chưa xác minh cấu hình bật, tập cảnh báo đủ chứng cứ, caller thực tế ở mọi nhánh và kết quả runtime. Thiếu chứng cứ/khác proof trả 400/403; kết quả UNCONFIRMED giữ đối soát, không coi đã tạo PR.

## 7. Bằng chứng mã nguồn

`apps/agent/src/services/restricted-analysis.ts:135 — executeScoped()`; `apps/agent/src/services/restricted-analysis.ts:318 — executeScoped()`; `apps/api/src/modules/agent/agent.route.ts:99 — router.post()`; `apps/api/src/modules/agent/agent.route.ts:165 — router.post()`; `apps/api/src/modules/agent/agent.route.ts:138 — createUnifiedPurchaseRequests()`; `apps/agent/src/config/scan-config.ts:36 — getScanConfig()`

## 8. Sơ đồ

```mermaid
flowchart LR
 E[Phân tích có phạm vi] --> G{Cờ và bằng chứng}
 G -->|đủ| A[API xác minh proof]
 G -->|thiếu| H[Giữ hoặc bỏ qua]
 A --> P[(PR chờ duyệt)]
```
