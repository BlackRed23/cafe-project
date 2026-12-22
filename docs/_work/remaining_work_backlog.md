# Phase 6.2 — Remaining work backlog

Nguồn: [quyết định Phase 4.2](phase4_validation.md), [Independent Review 5.1](phase5_review.md), [sign-off](phase6_signoff.md). Các nhóm là **hàng đợi công việc**, không tạo Issue ID mới và không thay đổi `Decision` của 41 mục (`FIX` 6, `KEEP` 4, `DEFER` 31). Một Issue ID có thể cần cả xác nhận chính sách và kiểm thử runtime; trong bảng dưới, mỗi ID chỉ có một hàng chính, các phụ thuộc được ghi trong nội dung.

## SOURCE_FIX_BACKLOG

| Issue ID | Decision / Resolution | Công việc còn lại | Điều kiện nghiệm thu |
|---|---|---|---|
| `NEW-01` | FIX / OPEN | Sửa phân loại lỗi hoàn tiền tại `payment-refund.service.ts:28-43`; giữ 409 cho phương thức/định danh không hợp lệ, chỉ đánh dấu UNKNOWN khi kết quả cổng thật sự bất định. | Kiểm thử nhánh 409, transport timeout và trạng thái refund; chưa chạy. |
| `ISS-001` | FIX / OPEN | Đồng nhất giá trị so sánh và giá trị hash ở `auth.service.ts:126-139`. | Mật khẩu mới chỉ khác khoảng trắng hai đầu bị chặn; chưa chạy. |
| `ISS-002` | FIX / OPEN | Quy định khóa yêu cầu và bảo vệ gửi lại mô phỏng bán hàng ở `simulate-sale.service.ts:43-47` cùng lớp lưu giao dịch. | Gửi lại cùng yêu cầu không trừ tồn hai lần; chưa chạy. |
| `ISS-003` | FIX / OPEN | Đồng bộ lọc đơn tại chuông thông báo và trang thông báo với trạng thái đơn thật (`NotificationPanel.tsx:87`, `AdminNotificationsPage.tsx:122`). | Đơn `PROCESSING` hiển thị theo quyết định nghiệp vụ; chưa chạy. |

`NEW-02` là `FIX / RESOLVED_DOC`, không nằm trong source fix. `ISS-018` là `FIX / PARTIAL`; yêu cầu thay đổi hành vi PR chưa được xác nhận nên không nằm trong source fix.

## BUSINESS_POLICY_BACKLOG

| Issue ID | Decision | Câu hỏi cần chốt trước khi sửa hoặc đóng |
|---|---|---|
| `ISS-004`–`ISS-008` | DEFER | BR-Q01–BR-Q05: phí tại quán, mã checkout, hoàn tất đơn, khoản thu khi hủy, điều kiện thanh toán lại. Xem từng mục trong `phase4_validation.md`; không gộp quyết định. |
| `ISS-009`–`ISS-017` | DEFER | Quy tắc mua, giá vốn/báo cáo, tài khoản và phân quyền/nhận hàng theo từng Issue ID; xem `phase4_validation.md`. |
| `ISS-018` | FIX / PARTIAL | Xác nhận yêu cầu BF-070: chỉ sửa tên/mô tả/thông điệp API cho hành vi lưu đề xuất V1, hay yêu cầu thực thi tạo PR. Tài liệu luồng đã mô tả hành vi V1; chưa ủy quyền tạo PR hay `CONVERTED_TO_PR`. |
| `ISS-020`, `ISS-022`, `ISS-023` | DEFER | Xác nhận ngưỡng, nguồn tồn và ý nghĩa thao tác kho trước khi thay đổi. |
| `ISS-025`–`ISS-027` | DEFER | Chính sách phân quyền và ranh giới thao tác mua/Agent. |
| `ISS-029`, `ISS-030` | DEFER | BR-Q06 UI topping, BR-Q07 giỏ khi storage bị chặn/vượt tồn; xác nhận phạm vi sản phẩm trước khi coi là lỗi. |
| `ISS-033`, `ISS-036`, `ISS-037` | DEFER | Giao vượt, mục đích endpoint Agent và caller API-only. |

Các mục `KEEP` (`ISS-019`, `ISS-021`, `ISS-024`, `ISS-028`) đã có quyết định chấp nhận phạm vi hiện tại; không tự thêm vào backlog sửa. `DEFER` còn lại được đặt vào nhóm runtime hoặc documentation bên dưới theo lý do chính, không mặc nhiên là bug.

## INDEPENDENT_REVIEW_BACKLOG

**60 Flow ID chưa được kiểm chứng source trực tiếp trong mẫu Phase 5.1**; đây là hàng đợi kiểm chứng nghiệp vụ sâu, không phải 60 lỗi. Danh sách lấy nguyên từ [Phase 5.1 §5](phase5_review.md):

`BF-001`, `BF-002`, `BF-003`, `BF-004`, `BF-007`, `BF-008`, `BF-009`, `BF-011`, `BF-012`, `BF-013`, `BF-014`, `BF-015`, `BF-017`, `BF-020`, `BF-021`, `BF-022`, `BF-023`, `BF-026`, `BF-027`, `BF-028`, `BF-029`, `BF-030`, `BF-031`, `BF-032`, `BF-033`, `BF-034`, `BF-035`, `BF-036`, `BF-037`, `BF-038`, `BF-041`, `BF-042`, `BF-043`, `BF-044`, `BF-045`, `BF-046`, `BF-047`, `BF-048`, `BF-049`, `BF-051`, `BF-052`, `BF-053`, `BF-054`, `BF-056`, `BF-057`, `BF-058`, `BF-059`, `BF-060`, `BF-061`, `BF-063`, `BF-065`, `BF-067`, `BF-068`, `BF-069`, `BF-070`, `BF-071`, `BF-072`, `BF-077`, `BF-081`, `BF-082`.

Ưu tiên xác minh `BF-070`/`ISS-018` và các điểm `U`/`BR-Q` liên quan. Kiểm tra điểm FIX trong Phase 6.2 không nâng các Flow ID ngoài mẫu Phase 5.1 thành đã review đầy đủ.

## RUNTIME_VERIFICATION_BACKLOG

| Issue ID | Decision | Điều kiện còn phải chạy/xác nhận |
|---|---|---|
| `ISS-031`–`ISS-036` | DEFER | Chín Flow ID `PARTIAL` và `U01`–`U06`: cổng hoàn tiền, SMTP, giao vượt, cấu hình Agent, graph/continuation, mode verify. Chi tiết theo từng hàng tại `phase4_validation.md` §P3. |
| `ISS-038` | DEFER | `U08`: cấu hình/môi trường, tích hợp VNPay/SMTP/Cloudinary/LLM, worker và độ trễ đồng bộ. |
| `ISS-030` | DEFER | Nếu BR-Q07 xác nhận cần bảo vệ trường hợp storage bị chặn: kiểm thử browser thực tế. |
| `ISS-002` | FIX | Sau khi sửa source, test gửi lại và cạnh tranh dữ liệu; phụ thuộc SOURCE_FIX_BACKLOG, không tính Issue ID mới. |
| `ISS-003` | FIX | Sau khi sửa source, test hiển thị thông báo; phụ thuộc SOURCE_FIX_BACKLOG. |

`ISS-032`–`ISS-036` được bảo lưu riêng trong dải trên, không nâng `PARTIAL`. Runtime toàn dự án: `NOT_RUN`.

## DOCUMENTATION_BACKLOG

| Issue ID | Decision / Resolution | Nội dung |
|---|---|---|
| `NEW-03` | DEFER / OPEN | 29 tài liệu CRITICAL rút gọn đã được đối chiếu **nội dung** trong [Phase 6.2](phase6_signoff.md) §3. Chỉ bổ sung sau khi có bằng chứng/nhu cầu rõ; các ô `U` chuyển sang review trực tiếp hoặc runtime, không thêm heading rỗng. |
| `ISS-018` | FIX / PARTIAL | Khi chốt chính sách BF-070, đồng bộ tên/mô tả và thông điệp API nếu cần; giữ Flow ID lịch sử. |
| `NEW-02` | FIX / RESOLVED_DOC | Không còn việc tài liệu cho URI IPN hiện hành; lưu hàng này để đối chiếu quyết định lịch sử, không đưa vào số việc mở. |

Các tài liệu chứa chuỗi cũ trong phần lịch sử sai lệch phải tiếp tục gắn ngữ cảnh “trước khi sửa”; URI vận hành hiện hành là `GET /api/payments/webhook/vnpay-ipn`.
