# Báo cáo cuối Phase 1
**Tóm tắt trung thực:** nền tảng chạy được và có kiểm chứng cho các luồng chính (A–F theo e2e/unit), nhưng Phase 1 **chưa hoàn tất toàn bộ đặc tả**: nhiều hạng mục nâng cao còn thiếu (KNOWN_LIMITATIONS.md).
## Đã triển khai & kiểm chứng
Scene Editor (primitive, transform bằng gizmo và nhập số, snap, nhóm/cha-con, nhân bản, ẩn/khóa, Scene Tree, đo, camera/preset/ortho, wireframe/bbox, Light/Dark); Command system + transaction; Project Manager (IndexedDB, autosave, khôi phục, recent, export/import zip, migration, validate); Asset import STL/OBJ/GLB/GLTF(nhúng) với đơn vị/trục/bbox, instance dùng chung mesh; Device Engine + Registry + schema/validate + hành vi data-driven; Device Builder (template); MG400 (URDF chính thức, FK/IK/limits/nhiều nghiệm, so khớp độc lập); Coordinate Engine; Robot Control Panel (jog khớp/Cartesian, đích, teaching points); Motion Engine (MoveJ/MoveL, trapezoid, queue, cancel, clock cố định); Blockly → IR → Runtime → Motion → 3D, highlight, Stop/Reset, kiểm tra tham chiếu.
## Repository tận dụng
three, R3F, drei, dockview, zustand, lucide, Blockly, urdf-loader, zod, fflate, idb-keyval, Dobot MG400_ROS (URDF+STL). Chi tiết: THIRD_PARTY_DEPENDENCIES.md.
## Quyết định kiến trúc
Xem ARCHITECTURE.md (Z-up/mm/độ; sim tách UI; clock cố định; command delta; IR không eval).
## Kết quả kiểm thử
55 unit/integration + 5 e2e đạt; ≈144 FPS trên máy kiểm thử (TEST_REPORT.md).
## Chưa hoàn thiện / lỗi & giới hạn
Xem KNOWN_LIMITATIONS.md. Nổi bật: Device Builder dạng template; chưa có ViewCube/Pivot/origin/align; không STEP/IGES; MG400 chưa đối chiếu controller thật; tốc độ chưa hiệu chỉnh.
## Cần bạn cung cấp
Giới hạn khớp & quy ước J3/R chính thức của MG400; offset TCP/tay kẹp; cặp (joint, pose) đo từ robot thật; model 3D thật (xi lanh, tay kẹp, băng tải…) theo quy ước gốc/trục ở DEVICE_BUILDER_GUIDE.md.
## Hướng dẫn thêm thiết bị mới
Cách 1 (không code): nhập model → Device Builder. Cách 2: JSON theo DEVICE_SCHEMA.md → `DeviceRegistry.registerDefinition`. Cách 3 (hành vi riêng): `registerAdapter(id, factory)` trả `DeviceBehavior`.
## Phase 2
PHASE_2_ROADMAP.md.
