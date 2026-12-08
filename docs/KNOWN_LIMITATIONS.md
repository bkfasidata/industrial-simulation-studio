# Giới hạn đã biết (không che giấu)
Cập nhật sau Phase 3. Số đo và bằng chứng: [PHASE_3_FINAL_REPORT.md](PHASE_3_FINAL_REPORT.md).

## Va chạm
- Không phải hệ thống an toàn được chứng nhận. Kiểm tra rời rạc (mỗi 16 ms; xem trước quỹ đạo 20 ms), vật mỏng có thể lọt.
- Asset mesh (STEP/STL/GLB) và hình nón không phải vật cản.
- Kinematic Mode: sản phẩm sinh ra lúc chạy không có collider.
- Tiếp xúc có sẵn trước khi Run không được đếm vào lần chạy và không kích hoạt Pause/Stop.
- Ví dụ 8–9 có sẵn tiếp xúc xi lanh ↔ mặt bàn; ví dụ 1–5 chưa tính mặt bích nên để collision Disabled.
- Scene lớn rất chậm khi bật collision: 300 hộp ≈ 2,8 FPS (O(n²), kể cả cặp tĩnh–tĩnh).
- Không có UI chỉnh Collision Matrix hay loại collider.

## Động học / robot
- Giới hạn khớp lấy từ URDF, chưa đối chiếu controller; TCP mặc định là gốc trục J4; mặt bích −85 mm là ước lượng từ mesh; quy ước R, tốc độ/gia tốc chưa xác minh.
- IK chỉ cho MG400. User Frame và bộ chuyển đổi quy ước R chỉ có API, chưa có UI; jog có Base/World/Tool, chưa có User.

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
- Dry-run và so sánh kịch bản chạy đồng bộ trên luồng chính; mỗi lần dry-run chỉ đại diện một kịch bản.

## Scene editor / Device Builder
- Device Builder dạng biểu mẫu/template; chưa chọn bộ phận bằng chuột hay đặt joint bằng gizmo.
- Chưa có Pivot Point, chỉnh origin, căn chỉnh nhiều đối tượng; gizmo trục thay ViewCube.
- Jog robot và chuyển động mô phỏng không nằm trong Undo/Redo. Reset đưa robot về tư thế lúc bấm Run gần nhất.

## Khác
- Chỉ kiểm thử Microsoft Edge trên một máy Windows; Light Mode mới soát hai màn hình.
- Chưa kiểm tra mất WebGL context, autosave khi đóng tab.
- Dự án phải đặt ở đường dẫn Windows ngắn.
