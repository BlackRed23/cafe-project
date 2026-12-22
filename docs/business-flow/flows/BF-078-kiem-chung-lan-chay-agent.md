# BF-078 — Kiểm chứng lần chạy agent

Nhóm: SUPPORTING · Mức độ: IMPORTANT (phục vụ quyết định và truy vết vận hành) · Xác minh: PARTIAL · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên có API để yêu cầu kiểm chứng theo một nguyên liệu. Phản hồi cho biết đã ghi bằng chứng, đang bận, đang chờ, bị tắt hoặc chưa có chứng cứ; chưa thấy thao tác UI gọi API này.

## 1. Mục đích, actor và trigger

ADMIN qua E207; có client web nhưng U06 chưa xác nhận điểm kích hoạt giao diện.

## 2. Điều kiện thực hiện

API chỉ nhận ingredientId đúng định dạng và actor đã xác thực. Agent yêu cầu nhiều cờ chế độ đọc, đồng thời không bật chế độ mua graph; thiếu điều kiện trả MODE_UNAVAILABLE.

## 3. Các bước xử lý

API gửi ingredientId và actor đến agent. Khi chế độ cho phép, agent quét riêng nguyên liệu, kiểm định kết quả và ánh xạ RECORDED, COOLDOWN, BUSY, DISABLED, NO_EVIDENCE hoặc UNCONFIRMED.

## 4. Quy tắc và phân quyền

Chỉ khẳng định các điều kiện và phạm vi nêu tại các đường mã được dẫn. Xác thực danh tính và vai trò dùng cơ chế chung đã truy vết ở BF-002; không sao chép lại.

## 5. Dữ liệu và kết quả

Có thể gọi scanInventory, vì vậy không kết luận chỉ đọc hoặc không ghi log. RECORDED cần graph ID. BF-077 có thể dùng dữ liệu lần chạy đã lưu; BF-063 là quét kho thủ công rộng hơn.

## 6. Ngoại lệ quan trọng

PARTIAL theo U06/U07/U08: chưa xác nhận caller UI, cấu hình hoạt động, dữ liệu hoặc kết quả runtime. Không nâng VERIFIED_STATIC.

## 7. Bằng chứng mã nguồn

`apps/web/src/api/agentWorkspace.api.ts:20 — verifyWorkflow()`; `apps/api/src/modules/agent/agent-frontend-summary.route.ts:835 — router.post()`; `apps/api/src/modules/agent/agent.client.ts:881 — startWorkflowVerificationViaAgentService()`; `apps/agent/src/server.ts:136 — handleRequest()`; `apps/agent/src/server.ts:144 — scanInventory()`
