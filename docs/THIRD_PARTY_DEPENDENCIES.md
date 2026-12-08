# Đánh giá repository / thư viện
Giấy phép và phiên bản lấy từ `package.json` thực tế đã cài (2026-12-08).
| Thành phần | Phiên bản | Giấy phép | Dùng cho | Giới hạn |
|---|---|---|---|---|
| three | 0.170.0 | MIT | Render 3D, STL/OBJ/GLTF loader | API đổi giữa phiên bản; pin ^0.170 |
| @react-three/fiber | 8.18.0 | MIT | React renderer cho three | v8 để khớp React 18 |
| @react-three/drei | 9.122.0 | MIT | Orbit/Transform controls, Grid, Gizmo | GizmoViewcube giả định Y-up → dùng GizmoViewport |
| dockview | 4.13.1 | MIT | Layout panel kéo-thả | – |
| zustand | 5.1.0 | MIT | UI/scene state | – |
| lucide-react | 0.460.0 | ISC | Icon | – |
| blockly | 11.2.2 | Apache-2.0 | Block editor (dùng chính thức, không tự viết) | Bundle lớn |
| urdf-loader | 0.12.7 | Apache-2.0 | Nạp URDF MG400 + mimic joint | – |
| zod | 3.x | MIT | Schema thiết bị/dự án/IR | – |
| fflate | 0.8.4 | MIT | Gói dự án .issproj (zip) | – |
| idb-keyval | 6.3.0 | Apache-2.0 | IndexedDB cho asset/dự án | – |
| vite / vitest / tailwindcss / @playwright/test | 5.4.21 / 2.1.9 / 3.4.19 / 1.65.2 | MIT / MIT / MIT / Apache-2.0 | Build, test | – |
| **Dobot-Arm/MG400_ROS** | commit trong `assets/robots/mg400/SOURCE.md` | MIT (© 2022 Dobot) | URDF + 9 STL, **nguồn tham số động học** | Giới hạn khớp URDF ≠ manual (xem KINEMATICS_VALIDATION) |
## Đã nghiên cứu nhưng chưa dùng trong Phase 1 (lý do)
- three-mesh-bvh: chưa cần (không có va chạm/raycast nặng). Pinocchio/MuJoCo: IK giải tích MG400 đủ; sẽ xét cho robot nhiều khớp tổng quát (Phase 2).
- Rapier: vật lý ngoài phạm vi Phase 1. OpenCascade.js: STEP/IGES để Phase 2. Monaco: chưa có text editor.
- Dobot TCP/IP SDK, RoboStation (robot-digital-twin-simulator): **chưa được kiểm tra mã nguồn/giấy phép chi tiết trong phiên này** — chưa khẳng định khả năng tái sử dụng; việc cần làm đầu Phase 2.

## Phase 2
| Thành phần | Phiên bản | Giấy phép | Dùng cho |
|---|---|---|---|
| @blockly/plugin-workspace-search | 9.1.10 | Apache-2.0 | Tìm block trong workspace (v9 ↔ Blockly 11) |
| blockly (mở rộng) | 11.2.2 | Apache-2.0 | Custom blocks, dynamic toolbox, procedures, variables, serialization, context menu, locale `vi` |
Không dùng trong Phase 2: Monaco (IR xem bằng JSON thuần), 4diac-forte, Beremiz (chưa đọc mã/giấy phép), PLC runtime.
