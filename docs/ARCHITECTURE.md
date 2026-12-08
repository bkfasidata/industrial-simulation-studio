# Kiến trúc
## Quy ước (bắt buộc, xem `packages/core/src/units.ts`)
- Hệ World tay phải, **Z hướng lên** (khớp URDF/MG400). 1 đơn vị scene = 1 mm.
- Giao diện, file dự án, API engine: **mm, độ, giây**. Hàm nội bộ lượng giác dùng radian và đặt hậu tố `Rad`; chuyển đổi chỉ qua `deg2rad/rad2deg`.
- Xoay lưu quaternion `[x,y,z,w]`; Euler hiển thị là ZYX nội tại (Roll X, Pitch Y, Yaw Z), độ.
- Khớp quay dương theo quy tắc bàn tay phải quanh trục khớp; tịnh tiến: mm dọc trục.
- Glb/glTF: mét, Y-up → quy đổi sang mm, Z-up khi nhập. STL/OBJ: mặc định mm, Z-up.
## Phân tầng
| Tầng | Package | Phụ thuộc |
|---|---|---|
| Toán, ID, Command, log | core | zod |
| Động học (độc lập hiển thị) | kinematics-engine | core |
| Hệ tọa độ | coordinate-engine | core |
| Chuyển động (clock cố định, MoveJ/L) | motion-engine | kinematics, core |
| Thiết bị (schema, registry, hành vi data-driven) | device-engine | motion-engine, zod |
| Dự án (schema, migration, đóng gói zip) | project-manager | device-engine |
| Chương trình (IR, compiler, runtime) | program-runtime | motion-engine |
| UI/3D/lưu trữ (IndexedDB) | apps/web | tất cả |
Engine không import React/three (three chỉ dùng trong test làm tham chiếu độc lập).
## Quyết định chính
- **Command system** (`core/command.ts`): mỗi lệnh chỉ lưu delta; transaction gộp nhiều lệnh thành một bước undo; gộp kéo-thả liên tiếp (merge 600 ms). Không snapshot cả scene.
- **Simulation state tách khỏi UI state**: `MotionController`/`DeviceBehavior` nằm ngoài React; 3D đọc trực tiếp mỗi frame; UI nhận bản sao ~10 Hz.
- **Clock cố định 250 Hz** (`SimulationClock`) → kết quả không phụ thuộc FPS (có test 60/144/jitter).
- **Asset Definition ≠ Scene Instance**: mesh parse một lần, `clone()` chia sẻ geometry/material; file gốc trong IndexedDB, dự án chỉ giữ `assetId`.
- **Program không dùng eval**: Blockly JSON → IR (zod) → `ProgramRuntime` thông dịch theo tick, có ngân sách lệnh/tick.
- **Tham chiếu hỏng không bị che**: dropdown Blockly giữ giá trị mồ côi hiển thị “⚠ … (đã xóa)”; `validateReferences` chặn chạy.
- Thay đổi so với đề xuất: không dùng Tailwind-only styling cho dock (dùng CSS biến); gizmo trục thay ViewCube.
## Ranh giới mở rộng (định nghĩa từ Phase 1)
`ActionDispatcher` (runtime ↔ thiết bị), `DeviceBehaviorFactory` + `DeviceRegistry.registerAdapter` (thiết bị mới/adapter), `FrameGraph` (hệ tọa độ), `MIGRATIONS` (schema dự án).

## Phase 2 (bổ sung)
| Tầng | Package |
|---|---|
| IR v2, Interpreter (task/call stack/debugger), Compiler (Blockly JSON → IR + validation), Block Registry | program-runtime |
| Virtual I/O Bus, SimDevice (Robot/Cylinder/Gripper/Conveyor/Sensor/Source), Object Interaction, Workcell, Simulation, ví dụ | simulation-engine |
Luồng: `Blockly → compileProgramSet → IR v2 → Interpreter → Workcell.host → SimDevice → 3D`. Thứ tự một bước 250 Hz: thiết bị → bus.propagate → interpreter → bus.propagate. Chi tiết: PHASE_2_FINAL_REPORT.md §5.

## Phase 3
| Thành phần | Vị trí |
|---|---|
| Quy ước khớp Controller ↔ URDF, User Frame, đối chiếu dữ liệu | kinematics-engine/adapter.ts |
| CollisionEngine (Rapier shape query, rời rạc), model collider MG400 | simulation-engine/collision.ts |
| Hybrid Physics (Rapier World) | simulation-engine/physics.ts |
| Vùng làm việc / reachability | simulation-engine/reachability.ts |
| Device Adapter Registry (thêm thiết bị không sửa `Workcell.build`) | simulation-engine/adapters.ts |
| Trace, chỉ số sản xuất, kịch bản, báo cáo | simulation-engine/{simulation,analytics,scenario,report}.ts |
| STEP (occt-import-js), URDF | cad-import |
| DOBOT Python postprocessor (từ Program IR) | program-runtime/postprocess.ts |
| UI phân tích, dialog nhập/xuất, worker STEP | apps/web (state/analysis.ts, components/, workers/) |

- Một vòng thời gian duy nhất: physics và collision chạy trong bước 250 Hz của `Simulation`; collision kiểm tra mỗi 4 bước.
- Kinematic engine luôn là nguồn chuyển động của robot/thiết bị; physics chỉ làm chủ sản phẩm tự do.
- Dry-run và so sánh kịch bản dựng một `Simulation` riêng từ bản sao dữ liệu dự án.
- STEP được chuyển thành asset GLB (mm, Z-up) rồi đi theo luồng asset sẵn có.
- Collision: broad phase riêng (`broadphase.ts`: BVH cho vật tĩnh, sweep cho vật động), narrow phase Rapier.
- Dry-run / kịch bản chạy trong `workers/scenario.worker.ts`.
