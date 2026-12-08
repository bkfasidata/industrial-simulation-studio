# Báo cáo cuối Phase 2 — Industrial Block Programming & Simulation Engine

Ngày: 2026-12-08. Máy kiểm thử: Windows 11, 8 luồng CPU, 16 GB RAM, Intel UHD Graphics, Node 22.16, Microsoft Edge (Playwright, headless).

## 1. Kết luận ngắn
Lõi Phase 2 **chạy thật và đã kiểm chứng**: lập trình Blockly → Compiler → Program IR v2 → Interpreter → Device Engine → mô phỏng 3D, có Virtual I/O, tương tác vật thể động học, đa tác vụ, debugger, quản lý nhiều chương trình, 5 ví dụ. Workcell mẫu chạy 100 chu kỳ xác định, không treo. **Chưa đủ 100% danh sách block trong đề bài** (xem mục 4 "Chưa có"). Không có tiêu chí nghiệm thu nào được đánh dấu đạt mà chưa kiểm chứng; các điểm chưa kiểm chứng được liệt kê ở mục 9.

## 2. Những gì thực sự hoạt động (đã có test)
- **Programming Studio** (tab *Lập trình*): chọn/tạo/đổi tên/nhân bản/xóa/đặt Main/nhập-xuất chương trình; Undo/Redo (của Blockly); Run, Pause, Resume, Stop, Step Into, Step Over, Reset; tốc độ 0.25×–10×; nút *Kiểm tra chương trình*; xem **Program IR (JSON)**; tìm block (`@blockly/plugin-workspace-search`); comment, collapse, copy/paste, context menu; **breakpoint** (menu chuột phải); highlight block đang chạy; lỗi/cảnh báo hiển thị **tại block** (viền đỏ/vàng + tooltip) và danh sách bấm-để-tới-block; bố cục *Blockly toàn màn hình / chia đôi / 3D toàn màn hình*.
- **Panel Kiểm tra trạng thái**: runtime state, thời gian mô phỏng/chương trình, **chu kỳ vòng ngoài** (đo bằng Simulation Clock), tác vụ + block hiện tại + **lý do đang chờ** ("Đang chờ Robot.DI2 == ON"…) + call stack, biến, robot (J, TCP), trạng thái thiết bị, I/O, vòng đời hành động.
- **I/O Mapping**: danh sách tín hiệu (lọc theo thiết bị), đổi tên, tạo/xóa kết nối, theo dõi thời gian thực, **Force / Hủy force / Reset** (giá trị thực và giá trị force hiển thị riêng).
- **Dynamic Block Registry**: block sinh từ `DeviceDefinition.actions/states`; toolbox và dropdown thiết bị cập nhật khi thêm/xóa thiết bị; đổi tên giữ tham chiếu ID; xóa thiết bị → block báo lỗi rõ ràng, **không** chuyển sang thiết bị khác; đăng ký block thủ công qua `registerCustom`.
- **Thiết bị mô phỏng**: robot MG400, xi lanh (chuyển động theo thời gian + tín hiệu Extended/Retracted), tay kẹp 2 ngón và giác hút, băng tải, cảm biến vùng, nguồn sản phẩm (Spawn).
- **Object Interaction Engine** (mô hình **động học**): sản phẩm graspable, băng tải vận chuyển theo thời gian mô phỏng (có end-stop), cảm biến phát hiện vào/ra theo vị trí thật, gắp/nhả với sở hữu độc quyền, nhả giữ nguyên world transform.
- **Multi-task**: Task, On Program Start, On Signal (cạnh lên/xuống/đổi), Parallel, Start/Stop/Wait Task, Wait All; trọng tài tài nguyên (xem 5.3).
- **Dự án**: schema v2 (`programs[]`, `ioConfig`), **migration từ Phase 1** (chương trình cũ thành Main), khôi phục block/biến/hàm/tham chiếu/điểm/I-O sau reload.
- **Ví dụ** (Dự án → Ví dụ có sẵn): 1 Robot Motion, 2 Pneumatic (Virtual I/O), 3 Conveyor & Sensor, 4 Pick & Place, 5 Workcell hoàn chỉnh. Mỗi ví dụ là cảnh thật + chương trình Blockly **chỉnh sửa được**; không có animation viết sẵn (test chứng minh: đổi số chu kỳ → số sản phẩm đổi; dời cảm biến → chương trình chờ).

## 3. Danh sách block
**Block ISS (32)**: Start Program, On Program Start, Task, On Signal, Stop Program, Print Log, Comment · Teaching Point, Cartesian, Joint, Get/Set/Offset position component, Current Position · Delay, Timer (Start/Reset), Elapsed, Wait Until, Wait With Timeout · Read Signal, Set Output, Set Analog Output, Pulse Output, Wait Signal (ON/OFF/Change) · Start/Stop/Wait Task, Wait All, Parallel · Device State, Wait Device Complete, Reset Device.
**Block sinh từ schema** (theo thiết bị đang có trong dự án; 52 loại khi dùng đủ workcell mẫu): Robot: MoveJ, MoveL, Home, MoveRelative, MoveJointRelative, SetSpeed, SetAcceleration, SetTool + trạng thái (Busy, J1–J4, X/Y/Z/R) · Xi lanh: Extend, Retract, SetSpeed, Is Extended/Retracted, Wait Extended/Retracted, Stroke · Tay kẹp: Open, Close (hoặc VacuumOn/VacuumOff), Holding, Object, Closed/Opened · Băng tải: Start, Stop, SetSpeed, SetDirection, Running/Speed/Direction/Count · Cảm biến: Detected (đọc và Wait) · Nguồn: Spawn.
**Block Blockly chuẩn được compiler hỗ trợ (30)**: If / Else If / Else (mutator), So sánh, AND/OR, NOT, Boolean, Repeat, While/Until, For, For Each, Break/Continue, Number, Arithmetic, Single/Trig/Round/Constrain/Modulo/Constant, Text, Print, Biến get/set/change, List create/length, Function define/call (có/không trả giá trị), If-Return.

## 4. Chưa có / chưa làm đủ so với đề bài (nói thẳng)
SetUserFrame, MoveArc (Motion Engine không có), Transform Position, Set Device Parameter (tham số chỉnh trong Properties), Execute Device Action *dạng một khối chung* (thay bằng khối sinh theo từng action), biến cục bộ dạng khối riêng (chỉ tham số hàm là cục bộ), kiểu biến `Device/Signal Reference` làm giá trị chạy (tham chiếu thiết bị/tín hiệu là trường dropdown, không phải giá trị), tác động xi lanh lên sản phẩm (đẩy), động cơ/bàn xoay chuyên biệt, cảm biến proximity/photoelectric/limit **dùng chung một mô hình vùng hộp** (trường `kind` chỉ để gắn nhãn), Monaco (không dùng; IR xem bằng JSON thuần), mutator/custom field tự viết (dùng mutator có sẵn của Blockly), theme tối riêng của Blockly (chỉ CSS nền/toolbox).

## 5. Kiến trúc
### 5.1 Compiler và Runtime
`Blockly workspace (serialization JSON)` → `compileWorkspace` (kiểm tra tĩnh + ánh xạ block nguồn) → **Program IR v2** (`ir2.ts`) → `Interpreter` (tick-driven, không `eval`) → `ProgramHost` (Workcell) → thiết bị/Motion Engine → 3D. Nguồn dữ liệu duy nhất là Blockly JSON; IR luôn tái tạo (không lưu).
- IR: statement có `id`, `blockId`, `op`; biểu thức có `b` (block nguồn). Opcode: SET, IF, WHILE, REPEAT, FOR, FOREACH, BREAK, CONTINUE, RETURN, CALL, DELAY, WAIT_UNTIL(+timeout/onTimeout), DEVICE (sync/async), WAIT_DEVICE, DEVICE_RESET, SIGNAL_SET, SIGNAL_PULSE, LOG, STOP_PROGRAM, TIMER, TASK_START/STOP/WAIT/WAIT_ALL, PARALLEL, NOP. `validateIr` kiểm cấu trúc.
- Validation tĩnh: thiếu tham số, thiết bị/điểm/tín hiệu/hàm/tác vụ không tồn tại, action không hỗ trợ, sai kiểu, ngoài giới hạn (literal), tín hiệu chỉ-đọc bị ghi, Break ngoài vòng lặp, trùng tên, nhiều/không có Start, **block bị tách rời** (cảnh báo), biến đọc mà chưa gán (cảnh báo). Có lỗi nghiêm trọng thì **không chạy**.
- Runtime: trạng thái `idle/ready/running/paused/waiting/stopping/completed/error`; call stack (tối đa 200), biến toàn cục + tham số hàm cục bộ; mỗi tick tối đa 2000 lệnh/tác vụ, vòng lặp không nhường quyền bị lỗi sau 100 tick; vòng đời hành động `requested → accepted/running → completed/cancelled/failed`; lỗi luôn có block nguồn + nguyên nhân + tác vụ.
- Debugger: breakpoint dừng **trước** block (trạng thái nhất quán); **một bước = hoàn tất cả instruction**, kể cả chờ MoveL/Extend kết thúc; Step Over bỏ qua thân hàm; Pause đóng băng đồng bộ robot/thiết bị/timer/tác vụ.
### 5.2 Dynamic Block Registry
`BlockRegistry.syncDevices(defs)` sinh `ActionBlockSpec/StateBlockSpec/WaitStateBlockSpec` từ `actions`/`states`, khóa theo `adapter:type`. Web (`blocks/definitions.ts`) định nghĩa block Blockly và dựng toolbox động từ registry; dropdown (`LiveDropdown`) đọc dự án sống và giữ tham chiếu hỏng dưới dạng "⚠ … (đã xóa)". Spec của loại thiết bị đã biến mất được **giữ lại** trong phiên để chương trình cũ báo "thiết bị đã bị xóa" thay vì "khối lạ".
### 5.3 Virtual I/O, thiết bị, trọng tài
`SignalBus`: id = `<deviceId>.<signal>`; có owner, direction, kiểu bool/number, giá trị thực, mặc định, timestamp, force, writable, min/max. **Chính sách**: mỗi đầu vào tối đa **một** nguồn; đầu ra nối nhiều đầu vào; kiểu phải trùng; chương trình chỉ ghi được tín hiệu `programWritable` (DO/AO của robot) và trong giới hạn; **mỗi lần propagate chỉ một lượt** nên vòng tín hiệu không thể lặp vô hạn; cạnh lên/xuống được ghi log để kích hoạt sự kiện.
Thứ tự mỗi bước mô phỏng (250 Hz cố định): thiết bị → propagate → interpreter → propagate. Trọng tài: một thiết bị chỉ do một tác vụ điều khiển tại một thời điểm; yêu cầu thứ hai bị **từ chối** (mặc định) hoặc **xếp hàng** (`conflictPolicy: 'wait'`) kèm timeout chống deadlock.
### 5.4 Thêm thiết bị / action mới
1. Tạo `DeviceDefinition` (JSON hoặc template) với `actions` (id, tên, `group`, `params` có kiểu/min/max/đơn vị, `async`), `states`, `inputSignals/outputSignals`, `behavior.adapter`.
2. Hành vi: dùng `JointDevice` (khớp prismatic/revolute khai báo) hoặc viết lớp `SimDevice` và thêm một nhánh trong `Workcell.build`. **Không** sửa Interpreter/Compiler: block xuất hiện tự động sau `registry.syncDevices`.
3. Test: thêm vào `workcell.test.ts` (mẫu: xi lanh, băng tải).
Ghi chú trung thực: bước (2) cho adapter *mới hoàn toàn* vẫn cần thêm một dòng vào `Workcell.build` (chưa có cơ chế đăng ký adapter động cho `SimDevice`).

## 6. Thay đổi so với Phase 1
- `program-runtime`: thêm IR v2, Interpreter, Compiler v2, Registry (code Phase 1 `compileBlockly/ProgramRuntime` còn trong package để giữ test, **không còn được app dùng**).
- Package mới `simulation-engine`; `device-engine` mở rộng schema (group/async/states/programWritable) và template (băng tải, cảm biến, tay kẹp/giác hút, nguồn); `project-manager` schema 2 + migration; `store`/`sim` của web viết lại quanh `Simulation`.
- **Bug Phase 1 được phát hiện và sửa** trong Phase 2: `RobotPanel` dùng mảng khớp cũ trong closure (nhập nhanh nhiều ô ghi đè nhau).
- **Bug Phase 2 do e2e phát hiện và sửa**: autosave ghi trạng thái mô phỏng vào store làm dựng lại workcell (thế giới bị reset sau khi chương trình xong; điểm Reset bị đổi).
- Ràng buộc từ dữ liệu: với giới hạn khớp **lấy từ URDF**, vùng làm việc dùng được của MG400 chỉ từ z ≈ 190 mm (so với đế), ρ 280–440 mm. Các ví dụ vì vậy dùng băng tải/khay cao 175 mm và đầu kẹp ngắn 20 mm. Đây là hệ quả của giới hạn khớp chưa xác minh (xem KINEMATICS_VALIDATION.md), không phải lựa chọn thiết kế.

## 7. Kết quả kiểm thử (chạy thật)
- **Unit/integration: 141 test, 10 file đạt** (55 test Phase 1 không hồi quy + 86 mới: interpreter 28, compiler/registry 30, workcell/bus/interaction 23, acceptance 4, migration 1).
- **E2E Playwright (Edge): 13 kịch bản đạt** — Phase 1: A, B, C, D (4) + đo hiệu năng (1); Phase 2: P1–P8 (8): kéo-thả block thật và chạy, workcell hoàn chỉnh (pause/resume/đổi tốc độ/reset/lặp lại cho kết quả y hệt), breakpoint + Step Over/Into, xóa thiết bị bị tham chiếu → lỗi tại block → Undo → chạy lại, I/O mapping + force, lưu/reload/migration Phase 1, đổi tên giữ ID, toolbox động.
- `tsc` strict sạch; **production build thành công**.
- Hiệu năng (1 robot + 30 hộp, Intel UHD): ≈ **142 FPS**, heap ≈ 57 MB. Chưa đo với workcell đầy đủ đang chạy.

## 8. Chạy 100 chu kỳ (Workcell mẫu, `acceptance.test.ts`)
Engine thật, headless, 250 Hz: **100 sản phẩm được sinh, gắp và đặt vào khay; 100 lần Close/Open; không lỗi; thời gian mô phỏng 705,8 s (≈ 7,06 s/chu kỳ), ≈ 176 455 bước, thực tế 4,5 s**. Chạy lần hai cho **fingerprint giống từng byte** (biến, vị trí vật thể, khớp robot, I/O, thời gian). Cùng chương trình ở 60 FPS, 144 FPS, khung giật, ×0.5, ×5, ×10 cho kết quả y hệt (trạng thái cuối, biến, vị trí, log gắp/nhả, thời gian chương trình). Thời gian chu kỳ là của **mô hình mô phỏng**, chưa hiệu chỉnh với controller DOBOT.

## 9. Lỗi và giới hạn còn lại
- Chưa kiểm thử: Light Mode của Blockly, các nút bố cục Blockly/3D (đã code, chưa có e2e), kéo-thả gizmo bằng chuột, Chrome/Firefox, chạy nhiều giờ/đo rò rỉ bộ nhớ, workcell lớn hơn 1 robot.
- Tương tác vật thể là **động học**: không tiếp xúc, trọng lực, ma sát, lực kẹp; không va chạm; vật nhả giữa không trung vẫn đứng yên; tay kẹp không dừng ở bề rộng vật khi khép.
- Điều khiển tay (jog/Go to) bỏ qua trọng tài tác vụ.
- Mất dữ liệu có thể xảy ra khi mở dự án chứa block của **loại thiết bị không còn trong dự án** sau khi tải lại trang (block trở thành khối giữ chỗ ⚠; tham số bị mất). Trong cùng phiên không mất.
- Thêm adapter thiết bị hoàn toàn mới cần 1 dòng trong `Workcell.build`.
- Undo/Redo của Blockly độc lập với Undo/Redo của cảnh 3D; thay đổi kết nối I/O không nằm trong Undo.
- **Nghiên cứu nguồn mở còn hạn chế (nói thẳng)**: trong Phase 2 tôi chỉ tra cứu và cài thêm `@blockly/plugin-workspace-search` (Apache-2.0, bản 9.x tương thích Blockly 11) và dùng API Blockly đã biết. **Chưa đọc** mã của `blockly-samples` (ngoài plugin trên), `TCP-IP-4Axis-Python`, DobotStudio Pro/Dobot Blockly, `4diac-forte`, `Beremiz`, `Monaco`; bộ lệnh robot được thiết kế theo năng lực thật của Motion Engine chứ không đối chiếu với tập lệnh DOBOT. Các khái niệm Function Block/Event chỉ là tham chiếu ý tưởng, không có mã nào được tái sử dụng.

## 10. Chạy và kiểm chứng
```powershell
pnpm install
pnpm dev                                # http://localhost:5173 → Dự án → Ví dụ có sẵn → "5 — Workcell…" → tab Lập trình → Run
pnpm test                               # 141 unit/integration (gồm 100 chu kỳ headless, ~8 s)
cd apps/web; $env:PW_CHANNEL='msedge'; npx playwright test   # 13 e2e
pnpm --filter @iss/web build            # production build
```

## 11. Đề xuất Phase 3
Xác minh giới hạn khớp/TCP MG400 với controller (mở rộng vùng làm việc, bỏ ràng buộc chiều cao ví dụ); đăng ký adapter `SimDevice` động; MoveArc + SetUserFrame + khung User trong Motion/Coordinate Engine; va chạm/vật lý mức cơ bản (BVH) cho gắp/đặt; xi lanh đẩy vật, động cơ/bàn xoay; cảm biến nhiều mô hình; debugger nâng cao (watch, data breakpoint, dòng thời gian tín hiệu); xuất/nhập chương trình sang văn bản; hiệu năng (Worker cho IK/validate, đo nhiều robot).
