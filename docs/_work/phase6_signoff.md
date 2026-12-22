# Phase 6.2 — Final consistency & documentation sign-off

## 1. Trạng thái hiện hành

**PASS đối với đối chiếu tài liệu tĩnh; runtime `NOT_RUN`.** 83/83 Flow ID được tài liệu hóa bằng 81 tệp luồng và hai mục gộp `BF-080` trong `BF-079`, `BF-083` trong `BF-012`; 9 tài liệu tổng hợp, tổng 90 tài liệu chính thức. Phân loại xác minh của bộ luồng vẫn là 74 `VERIFIED_STATIC`, 9 `PARTIAL`. Có 61 quy tắc, 41 Issue ID duy nhất: quyết định lịch sử `FIX` 6, `KEEP` 4, `DEFER` 31. `DEFER` không đồng nghĩa lỗi.

Đối chiếu [Phase 5.1](phase5_review.md) và [discrepancy](phase5_discrepancies.md): kiểm tra cấu trúc 83/83 Flow ID; kiểm chứng source trực tiếp 23/83 (CRITICAL 15/56, IMPORTANT 5/24, MINOR 3/3, các luồng `PARTIAL` 9/9). **60 Flow ID** còn thiếu kiểm chứng source trực tiếp. Bảng review có **26 assertion**: `VERIFIED` 13, `PARTIAL` 8, `INCORRECT` 1, `MISSING` 2, `NOT_REVERIFIED` 2, `BLOCKED` 0. Báo cáo discrepancy có **9 phát hiện**, là đơn vị đếm riêng, không cộng vào Flow ID hay assertion. Kết quả assertion giữ lịch sử thời điểm review dù Phase 6.1 đã sửa một số tài liệu.

## 2. Sáu quyết định FIX và trạng thái xử lý

`Decision` là quyết định Phase 4.2; `Resolution` là tình trạng hiện tại. Không có mục nào được đánh dấu `RESOLVED_CODE`.

| Issue ID | Flow ID | Decision | Resolution | Đối chiếu hiện tại |
|---|---|---|---|---|
| `NEW-01` | BF-018 | FIX | OPEN | `apps/api/src/modules/payment/payment-refund.service.ts:28-43 — executePaymentRefund()`: kiểm tra 409 trong `try`, `catch` gọi `markTransportUnknown()` rồi trả 502; BF-018 đã ghi nhận, source chưa sửa. |
| `ISS-001` | BF-006 | FIX | OPEN | `apps/api/src/modules/auth/auth.service.ts:126-139 — changePassword()`: so mật khẩu trước trim, hash sau trim; source chưa sửa. |
| `ISS-002` | BF-040/BF-041 | FIX | OPEN | `apps/api/src/modules/simulate-sale/simulate-sale.service.ts:43-47 — run()`: `randomUUID()` mỗi lần gọi; chưa có khóa yêu cầu dùng lại. |
| `ISS-003` | BF-062 | FIX | OPEN | `apps/web/src/components/admin/NotificationPanel.tsx:87 — buildNotifications()` và `apps/web/src/pages/admin/AdminNotificationsPage.tsx:122 — AdminNotificationsPage()`: vẫn lọc `CONFIRMED`; quyết định Phase 4.2 là sửa lọc trạng thái. |
| `ISS-018` | BF-070 | FIX | PARTIAL | [BF-070](../business-flow/flows/BF-070-chuyen-khuyen-nghi-thanh-yeu-cau-mua.md) đã ghi hành vi chỉ lưu đề xuất V1. Tên Flow ID lịch sử và tên controller vẫn gợi tạo PR. Cần xác nhận yêu cầu là mô tả/thông điệp đúng thực tế hay đổi hành vi; chưa có căn cứ triển khai tạo PR/`CONVERTED_TO_PR`. |
| `NEW-02` | BF-016 | FIX | RESOLVED_DOC | `apps/api/src/modules/payment/payment.route.ts:30 — router.get()` đăng ký `/webhook/vnpay-ipn`; URI `GET /api/payments/webhook/vnpay-ipn` đã khớp ở `phase4_business_rules.md:76`, `04-business-rules.md` và BF-016. Các chuỗi URI cũ còn trong lịch sử phát hiện/sửa đổi đều được ghi là **trước khi sửa**, không phải hướng dẫn hiện hành. |

Các kết luận về source ở bảng này chỉ là kiểm tra điểm FIX đã chọn; không thay đổi mẫu 23/83 Flow ID của Independent Review.

## 3. Đánh giá nội dung 29 tài liệu CRITICAL rút gọn

Đối chiếu ý nghĩa trong các phần 0–8 của từng tài liệu với [template 16 nội dung](phase3_preflight.md), không dùng số heading hoặc số dòng làm tiêu chí. Bảng dưới là đánh giá **sự hiện diện nội dung**, không xác minh lại logic source. Ký hiệu: `P` = PRESENT trong chính tệp, `R` = REFERENCED rõ đến tài liệu liên quan, `N` = NOT_APPLICABLE với luồng cụ thể, `M` = MISSING dù có thể mô tả từ bằng chứng sẵn có, `U` = UNVERIFIED: tài liệu không đủ cơ sở xác nhận cơ chế. Thứ tự 16 vị trí: **1** mục đích; **2** actor/quyền; **3** điều kiện; **4** trigger; **5** chính; **6** thay thế; **7** ngoại lệ; **8** quy tắc/validation; **9** đọc/ghi; **10** trạng thái; **11** transaction/rollback; **12** concurrency/retry/idempotency; **13** kết quả; **14** liên hệ luồng; **15** bằng chứng; **16** Mermaid. `P` ở mục 11/12 có nghĩa tài liệu nêu rõ cơ chế hoặc giới hạn có bằng chứng, không hàm ý luôn có transaction/retry.

| Flow ID | 1–4 | 5–8 | 9–12 | 13–16 | Điểm cần giữ mở |
|---|---|---|---|---|---|
| BF-004 | PPPP | PPPP | PPUU | PPPP | Hiệu lực gửi thư/token cần runtime. |
| BF-013 | PPPP | PPPP | PPPP | PPPP | Điều kiện vận hành theo cấu hình chưa chạy. |
| BF-017 | PPPP | PPPP | PPPP | PPPP | Kết quả đối soát cổng thật chưa chạy. |
| BF-018 | PPPP | PPPP | PPPP | PPPP | U01/U07/U08 và `NEW-01`; trạng thái tài liệu vẫn PARTIAL. |
| BF-023 | PPPP | PPPP | PPUU | PPPP | Không suy ra rollback khi purge đã xóa bản ghi. |
| BF-034 | PPPP | PPPP | PPPP | PPPP | Cần xác minh dữ liệu vận hành nếu triển khai. |
| BF-035 | PPPP | PPPP | PPPP | PPPP | Chưa chạy nhánh cạnh tranh thực tế. |
| BF-036 | PPPP | PPPP | PPPP | PPPP | Chưa chạy nhánh cạnh tranh thực tế. |
| BF-037 | PPPP | PPPP | PPPP | PPPP | Kết quả cách ly/thu hồi ngoài hệ thống chưa xác minh. |
| BF-038 | PPPP | PPPP | PPPP | PPPP | Chưa chạy hoàn lô thực tế. |
| BF-041 | PPPP | PPPP | PPPU | PPPP | Hoàn tác theo batch có thể thành công một phần; xử lý cạnh tranh cần review sâu. |
| BF-053 | PPPP | PPPP | PPPP | PPPP | Chính sách xử lý sau hủy tùy trạng thái PO. |
| BF-055 | PPPP | PPPP | PPUU | PPPP | U03: quyết định cuối cho giao vượt chưa xác minh. |
| BF-056 | PPPP | PPPP | PPPP | PPPP | Chưa chạy trả hàng thực tế. |
| BF-072 | PPPP | PPPP | PPUU | PPPP | Caller/tiếp tục sau gián đoạn cần review sâu. |
| BF-007 | PPPP | PPPP | PPUU | PPPP | Hiệu lực JWT sau đổi quyền còn mở. |
| BF-021 | PPPP | PPPP | PPUU | PPPP | Không suy ra giao dịch nguyên tử ảnh và DB. |
| BF-022 | PPPP | PPPP | PPUU | PPPP | Điều kiện purge thay đổi đồng thời cần review sâu. |
| BF-026 | PPPP | PPPP | PPPU | PPPP | Đồng thời khi kích hoạt công thức cần review sâu. |
| BF-028 | PPPP | PPPP | PPPU | PPPP | Đồng thời khi sửa đơn vị/giá vốn cần review sâu. |
| BF-031 | PPPP | PPPP | PPUU | PPPP | Độ tin cậy gợi ý phụ thuộc dữ liệu tiêu thụ. |
| BF-059 | PPPP | PPPP | PPPU | PPPP | SMTP thật/khóa mã hóa cần runtime. |
| BF-060 | PPPP | PPPP | PPUU | PPPP | Độ trễ đồng bộ cấu hình cần runtime. |
| BF-016 | PPPP | PPPP | PPPP | PPPP | Phase 6.1 đã bổ sung mã trả IPN; cổng thật chưa chạy. |
| BF-019 | PPPP | PPPP | PPPP | PPPP | Scheduler và kết quả chạy chưa xác minh runtime. |
| BF-076 | PPPP | PPPP | PPPU | PPPP | U05/U08: chuỗi tiếp tục qua gián đoạn còn mở. |
| BF-081 | PPPP | PPPP | PPPP | PPPP | Đồng thời giữ/giải phóng chưa chạy thực tế. |
| BF-082 | PPPP | PPPP | PPNU | PPPP | Không có transaction DB cho thao tác xóa phiên ở browser; trạng thái token server sau logout còn mở ở BF-003. |
| BF-073 | PPPP | PPPP | PPUU | PPPP | U04/U08: cấu hình bật, caller và đầu vào runtime còn mở. |

Các phần luồng thay thế, ngoại lệ, dữ liệu và kết quả được viết gộp theo mạch nghiệp vụ ở 29 tệp; không thiếu chỉ vì thiếu heading riêng. Mục `U` không được lấp bằng suy đoán. Chưa có nội dung `M` có thể bổ sung chỉ từ bằng chứng hiện có trong đợt đối chiếu này; nội dung sâu hơn được ghi ở [backlog](remaining_work_backlog.md), không tự mở rộng truy vết source. Quyết định `NEW-03 = DEFER` được bảo lưu.

## 4. Nghiệm thu và giới hạn

- Cấu trúc: 83 Flow ID, 81 tệp luồng, 9 tệp tổng hợp; BF-080/BF-083 có mục neo trong tệp cha. 74 `VERIFIED_STATIC` và 9 `PARTIAL` không đổi.
- Liên kết Markdown và tham chiếu `path:line` trong tài liệu chính thức được kiểm tra tĩnh theo file hiện có; chi tiết kiểm tra được ghi trong checkpoint. Tham chiếu hợp lệ về đường dẫn/dòng không chứng minh tính đúng của mọi kết luận nghiệp vụ.
- Không có xác nhận runtime, dữ liệu sản xuất hoặc tính sẵn sàng production. Các mục còn tồn đọng được chia ở [remaining_work_backlog.md](remaining_work_backlog.md); không tự động thực hiện `FIX`.
