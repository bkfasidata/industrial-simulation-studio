# Giới hạn đã biết (không che giấu)
**Động học/robot**: giới hạn khớp lấy từ URDF (chưa đối chiếu manual); TCP mặc định = trục J4; quy ước R chưa đối chiếu DOBOT; tốc độ/gia tốc chưa hiệu chỉnh; IK chỉ cho MG400 (giải tích), chưa có solver tổng quát. MG400 được nối trực tiếp trong `apps/web/src/state/sim.ts`, chưa đi qua `DeviceRegistry` adapter. Trajectory preview: API `previewTrajectory` có, chưa vẽ lên 3D.
**Device Builder**: dạng template/biểu mẫu; chưa chọn bộ phận bằng chuột, chưa thiết lập joint bằng gizmo, chưa có template robot nhiều khớp trong UI (chỉ khai báo qua schema), chưa preview trong dialog (preview bằng instance trong scene).
**Asset**: không STEP/IGES, glTF phụ thuộc ngoài, URDF import UI, thumbnail, thay model/giữ cấu hình, quản lý phiên bản (chỉ có trường `version`), tách mesh đơn.
**Scene editor**: chưa có Pivot Point, chỉnh origin, căn chỉnh nhiều đối tượng; gizmo trục thay cho ViewCube; Measure đọc điểm bằng click lên mesh (đo bounding box ở Thuộc tính); Frame (hệ tọa độ) tạo được như đối tượng nhưng chưa dùng làm User Frame trong jog (FrameGraph đã có và đã test); jog có Base/World/Tool, chưa có User; `frames[]` trong file dự án chưa dùng.
**Undo/Redo**: jog robot và chuyển động mô phỏng không nằm trong lịch sử (chỉ thay đổi dữ liệu scene/điểm/thiết bị).
**Hiệu năng**: chưa dùng Web Worker/instancing/lazy-load theo khung nhìn; template asset được cache vĩnh viễn trong phiên; chưa kiểm tra rò rỉ GPU.
**Lập trình**: 6 khối; chưa có I/O ảo, debugger, song song; Reset đưa robot về tư thế lúc bấm Run gần nhất (không phải “tư thế ban đầu của dự án”).
**Khác**: chỉ kiểm thử Edge; Light Mode chưa rà soát; dự án phải đặt ở đường dẫn Windows ngắn.

## Phase 2
Xem PHASE_2_FINAL_REPORT.md §4 (block chưa có) và §9 (giới hạn). Tóm tắt: tương tác vật thể chỉ động học; vùng làm việc MG400 bị giới hạn bởi giới hạn khớp URDF chưa xác minh; adapter thiết bị mới cần 1 dòng trong `Workcell.build`; chưa e2e nút bố cục, Light Mode, Chrome/Firefox; thiếu SetUserFrame/MoveArc/Transform Position/Set Device Parameter.
