# Roadmap Phase 2
1. Xác minh dữ liệu MG400 với tài liệu/controller (limits, TCP, R) → cập nhật KINEMATICS_VALIDATION; hiệu chỉnh profile tốc độ.
2. Điều tra RoboStation / DOBOT TCP-IP SDK (giấy phép, tái sử dụng) và three-mesh-bvh, Pinocchio, MuJoCo cho IK/va chạm.
3. Block Programming Studio: Dynamic Block Registry theo `DeviceDefinition.actions`, Virtual I/O Bus, Debugger (breakpoint/step), Parallel Tasks, thêm khối điều kiện/biến.
4. Device Builder trực quan đầy đủ: chọn part trong 3D, gizmo đặt trục khớp, preview, template robot nhiều khớp, cơ cấu liên kết kín.
5. Asset: STEP/IGES (OpenCascade.js), thumbnail, thay model giữ cấu hình, phiên bản, glTF ngoài, URDF import UI.
6. User Frame UI + frame trong teaching points; ViewCube thật; Pivot/origin; căn chỉnh.
7. Băng tải/cảm biến/động cơ + vật thể di chuyển; va chạm (BVH/Rapier) khi có yêu cầu.
8. Hiệu năng: Worker cho IK/preview, instancing, giải phóng GPU, đo bộ nhớ dài hạn.
