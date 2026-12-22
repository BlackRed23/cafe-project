# BF-077 — Tra cứu hoạt động agent

Nhóm: SUPPORTING · Mức độ: IMPORTANT (phục vụ quyết định và truy vết vận hành) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên xem nhật ký, lần chạy và bản tóm tắt để hiểu agent đã làm gì. Đây là thao tác đọc; không phải yêu cầu agent hành động lại.

## 1. Mục đích, actor và trigger

ADMIN qua W37/W38/W39; các API E022, E206, E208 đều giới hạn ADMIN.

## 2. Điều kiện thực hiện

Trang nhật ký tải danh sách có phân trang và bộ lọc. Bản chạy theo ingredient, auditIds hoặc scanSessionId; summary theo runId.

## 3. Các bước xử lý

Web gọi danh sách log, tra lần chạy theo phiên hoặc ID nhật ký và xem tóm tắt execution được chọn. API lọc bản graph theo actor và phạm vi, bổ sung tên nguyên liệu, sản phẩm, nhà cung cấp; summary chỉ trả execution do actor kích hoạt.

## 4. Quy tắc và phân quyền

Chỉ khẳng định các điều kiện và phạm vi nêu tại các đường mã được dẫn. Xác thực danh tính và vai trò dùng cơ chế chung đã truy vết ở BF-002; không sao chép lại.

## 5. Dữ liệu và kết quả

Đọc AgentLog, audit graph, execution và tên thực thể liên quan; không thấy thao tác ghi nghiệp vụ trong ba đường đọc. Liên hệ BF-063/BF-067/BF-071/BF-074/BF-075: các luồng đó sinh dữ liệu để tra. BF-078 tạo yêu cầu kiểm chứng riêng.

## 6. Ngoại lệ quan trọng

Phạm vi truy cập của GET logs cần đối chiếu cách lọc ở agent; bản summary từ chối ID của người khác bằng 404. Chưa suy ra mọi bản log đều cùng phạm vi sở hữu.

## 7. Bằng chứng mã nguồn

`apps/web/src/pages/admin/AdminAgentLogsPage.tsx:537 — getAgentLogsResponse()`; `apps/web/src/pages/admin/AdminAgentLogsPage.tsx:493 — workflowRuns()`; `apps/api/src/modules/agent/agent.route.ts:379 — router.get()`; `apps/api/src/modules/agent/agent-frontend-summary.route.ts:799 — router.get()`; `apps/api/src/modules/agent/agent-frontend-summary.route.ts:845 — router.get()`; `apps/web/src/features/agent/AgentTechnicalPanel.tsx:50 — runSummary()`
