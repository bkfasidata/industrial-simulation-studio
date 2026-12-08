# Tóm tắt yêu cầu PHASE 3 — ADVANCED INDUSTRIAL SIMULATION & ENGINEERING VALIDATION

Xây trên repo hiện có, không viết lại engine. Commit sau mỗi nhóm ổn định.

**Baseline audit**: chạy lại toàn bộ test, build, workcell 100 chu kỳ; tạo checkpoint.

**Nhóm A — Engineering validation**
- MG400 kinematics review: quy ước khớp Controller/URDF/Mechanical/Dependent, Robot Coordinate Adapter, TCP/Tool/User Frame, import CSV/JSON dữ liệu đối chiếu, trạng thái `Controller Validation Pending`. Không nới limit, không đổi link; không gửi lệnh robot thật.
- Collision Engine (Rapier hoặc three-mesh-bvh): loại collider, Collision Matrix/filter, chế độ Disabled/Warning/Pause/Stop, log, highlight đỏ, lấy mẫu quỹ đạo, nêu giới hạn (rời rạc, không phải safety certified).
- Workspace & Reachability: các lớp tách riêng, slice, cache, kiểm tra Teaching Point.
- Trajectory analysis: preview, biểu đồ, dry-run.

**Nhóm B — Advanced simulation**
- Hybrid Physics (Rapier) dùng chung Simulation Clock; chế độ Kinematic vs Hybrid; body static/kinematic/dynamic; gripper/vacuum/conveyor/cylinder-push; ngữ nghĩa Reset.
- Device Adapter Registry (không sửa `Workcell.build`).
- Trace Collector, cycle time, phân tích sản xuất, Gantt, phát hiện bottleneck (không phải "thiết bị bận nhất"), so sánh kịch bản, không đếm trùng, không tuyên bố OEE.

**Nhóm C — Industrial integration**
- CAD import STEP (occt-import-js/OpenCascade, assembly, đơn vị, worker, progress, không crash); URDF import UI với tuyên bố khả năng trung thực.
- Offline programming: DOBOT postprocessor một mục tiêu có tài liệu; khối không hỗ trợ phải báo lỗi, không bỏ lặng lẽ; không EnableRobot.
- Simulation Report (HTML/JSON/CSV/print).
- UI polish (mode Design/Program/Simulate/Analyze; kiểm tra Light Mode, nút layout Blockly/3D).
- Examples 6–9 (Collision, Workspace Analysis, Physics Interaction, Production Analysis).

**Testing**: hồi quy 141 unit + 13 e2e; test kinematics, collision, physics, cycle-time, CAD, offline programming; Playwright cho luồng UI mới; benchmark (không chỉ FPS headless; tăng bộ nhớ qua run/reset lặp lại).

**Nghiệm thu P0**: baseline, kinematics review, collision engine, phát hiện va chạm khi chuyển động kèm định danh object/block, workspace analysis, reachability, trajectory preview/validation, Kinematic + Hybrid, đồng bộ physics, grasp/release/fall, cycle-time analysis, 100 cycle ở Kinematic, build. **P1**: STEP, URDF UI, assembly, DOBOT postprocessor, report, adapter registry, UI ổn định.

**Deliverable**: `docs/PHASE_3_FINAL_REPORT.md` + cập nhật README/architecture/limitations. Không doc trùng. Không đánh dấu tiêu chí chưa kiểm chứng là đạt.

**Ngoài phạm vi**: AI, điều khiển robot thật, PLC, OPC UA/Modbus, CAD editor, CFD/FEA, cloud, plugin marketplace.
