# BF-069 — Xin gợi ý nhập bổ sung

Nhóm: SUPPORTING · Mức độ: IMPORTANT (phục vụ quyết định và truy vết vận hành) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên yêu cầu hệ thống xem sản phẩm hoặc nguyên liệu cần nhập thêm. Kết quả là danh sách khuyến nghị và mục bị bỏ qua; yêu cầu này chưa tự tạo phiếu mua.

## 1. Mục đích, actor và trigger

ADMIN gọi API E028; API E029 dùng xem lại. API xác thực và giới hạn ADMIN.

## 2. Điều kiện thực hiện

Đầu vào có scope ALL, PRODUCT hoặc INGREDIENT, danh sách ID tùy chọn và force; nếu không đưa danh sách, agent lấy ID đang hoạt động.

## 3. Các bước xử lý

API kiểm tra body, chuyển yêu cầu đến agent. Agent duyệt từng sản phẩm và nguyên liệu, gọi dịch vụ tạo gợi ý; từng mục lỗi được ghi log rồi tiếp tục. Trả số mục đã xét, khuyến nghị mới và mục bỏ qua. GET đọc các AgentLog RECOMMEND_REORDER và RECOMMEND_REORDER_INGREDIENT.

## 4. Quy tắc và phân quyền

Chỉ khẳng định các điều kiện và phạm vi nêu tại các đường mã được dẫn. Xác thực danh tính và vai trò dùng cơ chế chung đã truy vết ở BF-002; không sao chép lại.

## 5. Dữ liệu và kết quả

Đọc danh sách sản phẩm/nguyên liệu hoạt động và AgentLog; dịch vụ khuyến nghị có thể ghi nhật ký. Không có bước tạo PR trong đường E028/E029. BF-070 dùng khuyến nghị đã ghi để đi bước tiếp; BF-063 và BF-067 là các đường quét/phân tích khác.

## 6. Ngoại lệ quan trọng

Lỗi một mục không chặn các mục khác. Chưa chứng minh lần gọi từ UI hay nguồn LLM nào được chọn trong từng phiên; giữ U07/U08.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/agent/agent.route.ts:393 — router.post()`; `apps/api/src/modules/agent/agent.route.ts:394 — router.get()`; `apps/api/src/modules/agent/agent.validator.ts:28 — recommendReorderSchema`; `apps/api/src/modules/agent/agent.controller.ts:35 — recommendReorder()`; `apps/agent/src/server.ts:277 — handleRequest()`; `apps/agent/src/services/agent.service.ts:2169 — recommendReorder()`; `apps/agent/src/services/agent.service.ts:2223 — getRecommendations()`
