# Kế hoạch rà soát LangGraph cho luồng tạo yêu cầu mua hàng

PR trong tài liệu này là yêu cầu mua hàng (Purchase Request). Các ô bên dưới dùng để theo dõi nghiệm thu. Chỉ đánh dấu khi có bằng chứng kiểm thử hoặc số liệu đo.

## Lộ trình

| Giai đoạn | Công việc | Ưu tiên |
|---|---|---|
| 01 | Rà soát toàn bộ Node, Edge, State và Checkpoint | P0 |
| 02 | Hợp nhất nghiệp vụ tạo PR | P0 |
| 03 | Sửa điều hướng lỗi và chống tạo PR trùng | P0 |
| 04 | Kiểm soát vòng lặp D4 | P0 |
| 05 | Chuẩn hóa Audit | P0 |
| 06 | Xóa thành phần dư thừa | P1 |
| 07 | Tách Router và tổ chức lại mã nguồn | P1 |
| 08 | Kiểm thử hồi quy và nghiệm thu thực tế | P1 |
| 09 | Đo độ trễ, token và chi phí LLM | P2 |

## Tiêu chí nghiệm thu đề xuất

### P0 — Độ tin cậy của luồng tạo PR

- [ ] **01** Lập sơ đồ toàn bộ Node và Edge. Ghi rõ State đầu vào, đầu ra, vị trí lưu Checkpoint và điểm tiếp tục của `resume_checkpoint`. Dừng tiến trình trước và sau khi ghi PR, sau đó khôi phục từ checkpoint. Đối chiếu trạng thái, node chạy tiếp và số lần ghi với lần chạy liền mạch.
- [ ] **02** Đối chiếu quy tắc tạo PR tại 5 node. Dùng chung logic kiểm tra điều kiện và ghi PR, giữ nguyên các điều kiện riêng của từng nhánh.
- [ ] **03** Lần lượt mô phỏng lỗi nghiêm trọng tại từng node trong 5 node. Xác nhận luồng dừng, ghi nguyên nhân và không gọi bước nghiệp vụ tiếp theo.
- [ ] **03** Dùng cùng một nhu cầu đủ điều kiện tạo PR cho ba kịch bản thử lại, khởi động lại và quét liên tục. Mỗi kịch bản chỉ tạo một PR. Kiểm tra thêm một nhu cầu mới độc lập để phát hiện trường hợp chặn nhầm.
- [ ] **04** Ghi rõ giới hạn số vòng D4 và kết quả khi chạm giới hạn. Kiểm thử thoát sớm, chạm giới hạn và khôi phục giữa vòng lặp để xác nhận bộ đếm không bị đặt lại.
- [ ] **05** Đối chiếu bốn tình huống với nhật ký. Mỗi bản ghi cần cho phép truy lại lần chạy, node, kết quả và lý do.

| Kết quả Audit | Tình huống kiểm thử |
|---|---|
| Thành công | Đã tạo PR và tra cứu được mã PR. |
| Thất bại | Phát sinh lỗi khi ghi PR. |
| Bị chặn | Có nhu cầu mua nhưng thiếu điều kiện bắt buộc. |
| Không cần xử lý | Không có nhu cầu mua mới. |

### P1 — Điều hướng và tổ chức mã nguồn

- [ ] **06** Kiểm tra tham chiếu và khả năng khôi phục từ Checkpoint cũ trước khi xóa thành phần dư thừa. Xác nhận không còn Edge trỏ tới Node đã xóa.
- [ ] **07** Tách quyết định chọn nhánh khỏi thao tác ghi dữ liệu. Kiểm thử hàm điều hướng bằng trạng thái đầu vào và đích dự kiến.
- [ ] **07** Lập bảng đối chiếu từng nhánh với ca kiểm thử, gồm cả điều kiện biên, lỗi và kết thúc. So sánh đích thực tế với đích dự kiến.
- [ ] **08** Chạy cùng bộ ca kiểm thử trước và sau khi tách file. Đối chiếu đường đi qua các node, trạng thái cuối, số PR và kết quả Audit.
- [ ] **08** Nghiệm thu trên môi trường thực tế đã chọn. Ghi mã lần chạy, kết quả mong đợi, kết quả thực tế và bằng chứng cho từng kịch bản.

### P2 — Số liệu trước tối ưu

- [ ] **09** Ghi mô hình, số lần gọi, token đầu vào và đầu ra, chi phí cùng độ trễ cho từng lần chạy. Tính cả các lần thử lại. Tách thời gian gọi LLM khỏi tổng thời gian chạy luồng.

| Kịch bản | Mô hình | Số lượt chạy | Số lần gọi LLM | Token vào / ra | Chi phí trung bình mỗi lượt (USD) | Độ trễ LLM p50 / p95 (ms) | Độ trễ toàn luồng p50 / p95 (ms) |
|---|---|---:|---:|---:|---:|---:|---:|
| Tạo PR thành công | — | — | — | — | — | — | — |
| Không cần tạo PR | — | — | — | — | — | — | — |
| Thử lại sau lỗi | — | — | — | — | — | — | — |

Dấu “—” biểu thị chưa đo. Khi tính chi phí từ token, ghi nguồn đơn giá và ngày áp dụng.
