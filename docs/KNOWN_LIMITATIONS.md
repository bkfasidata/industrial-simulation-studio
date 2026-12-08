# Giới hạn đã biết (không che giấu)
Cập nhật sau đợt Beta Hardening. Số đo và bằng chứng: [BETA_HARDENING_REPORT.md](BETA_HARDENING_REPORT.md).

## Va chạm
- Không phải hệ thống an toàn được chứng nhận. Kiểm tra rời rạc (mỗi 16 ms; xem trước quỹ đạo 20 ms), vật mỏng có thể lọt.
- Model nhập vào dùng hộp bao hoặc bao lồi: phần rỗng thành đặc. Scale của group cha không áp vào collider.
- Part mesh của URDF dùng hộp bao, không tự kiểm tra giữa các part; `<collision>` của URDF chưa dùng.
- Xem trước quỹ đạo chỉ coi gripper là thiết bị gắn trên robot.
- Hai vật tĩnh chồng nhau chỉ được ghi log. Ví dụ 1–5 chưa tính mặt bích nên để collision Disabled.
- Không có UI chỉnh Collision Matrix.

## Động học / robot
- Giới hạn khớp là giao của URDF và User Guide V1.6, chưa đối chiếu controller; không mô hình ràng buộc kết hợp J2–J3.
- Gốc toạ độ controller và mặt bích (80 mm dưới J4) lấy từ bản vẽ; quy ước R, TCP controller, tốc độ/gia tốc chưa xác minh.
- IK chỉ cho MG400. User Frame và bộ chuyển đổi quy ước R chỉ có API, chưa có UI; jog có Base/World/Tool, chưa có User.

## Hiệu năng
- Khoảng 1.000 object: giao diện khựng từng lúc (kể cả khi tắt collision).
- Chạy rất nhiều chu kỳ: chậm dần vì sản phẩm tích lại (1.000 chu kỳ ≈ 500 s thực headless).

## Physics
- Không mô hình hoá lực kẹp, áp suất hút, biến dạng; vật đang giữ là kinematic; băng tải áp vận tốc trực tiếp.

## CAD / URDF / Asset
- IGES chưa bật. STEP chỉ báo tiến độ theo giai đoạn.
- URDF: chỉ hiển thị + Joint Jog; `<collision>` không đưa vào Collision Engine; mesh DAE không hỗ trợ.
- Chưa có: glTF phụ thuộc ngoài, thumbnail, thay model giữ cấu hình, quản lý phiên bản asset, tách mesh đơn.

## Lập trình / xuất mã
- DOBOT export chưa kiểm chứng trên controller; không xuất đa tác vụ, sự kiện, thiết bị chỉ có trong mô phỏng, đọc trạng thái robot.
- Block chưa có: xem PHASE_2_FINAL_REPORT.md §4.

## Phân tích
- Số liệu là thời gian mô phỏng; không có OEE.
- Mỗi lần dry-run chỉ đại diện một kịch bản.

## Scene editor / Device Builder
- Device Builder dạng biểu mẫu/template; chưa chọn bộ phận bằng chuột hay đặt joint bằng gizmo.
- Chưa có Pivot Point, chỉnh origin, căn chỉnh nhiều đối tượng; gizmo trục thay ViewCube.
- Jog robot và chuyển động mô phỏng không nằm trong Undo/Redo. Reset đưa robot về tư thế lúc bấm Run gần nhất.

## Khác
- Chỉ kiểm thử Microsoft Edge trên một máy Windows; Light Mode mới soát hai màn hình.
- Chưa kiểm tra mất WebGL context, autosave khi đóng tab.
- Dự án phải đặt ở đường dẫn Windows ngắn.
