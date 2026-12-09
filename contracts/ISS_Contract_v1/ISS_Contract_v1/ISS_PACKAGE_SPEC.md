# ISS Package Contract 1.0.0

**Trạng thái:** đề xuất contract-first, bộ fixture và validator tham chiếu đã chạy ngoại tuyến. Chưa được Industrial Simulation Studio triển khai. Kỹ sư dùng bộ này làm nguồn chuẩn; không tự đổi tên/trục/đơn vị. Nếu cần sửa, version và ghi rõ migration. Không phải dữ liệu DOBOT thương mại hay chứng nhận an toàn.

## 1. Phân chia trách nhiệm

- Package author: cung cấp mesh, hình học cơ khí, cấu trúc joint, frame, tham số động học, controller profile, behavior, dữ liệu đối chiếu độc lập, nguồn/giấy phép. Không yêu cầu người dùng hay AI runtime suy ra cấu trúc từ mesh.
- Web: đọc/kiểm tra/đăng ký package, chọn solver và behavior đã lập trình, thực hiện FK/IK và nội suy quỹ đạo theo lệnh người dùng, cập nhật scene, I/O, chương trình. Không cần AI, API AI, backend hay code thực thi nhúng trong package.
- Instance/project: chứa tên, vị trí, hướng, ID controller, chương trình, binding cổng, tham số setup, attachment và TCP đã chọn. Không ghi các binding instance vào gói model gốc.
- Runtime: vị trí joint, hàng đợi motion, I/O, phôi đang giữ, trạng thái chương trình; tách khỏi definition/instance. Reset có ngữ nghĩa rõ ràng.

Không có solver chung đúng cho mọi cơ cấu. V1 chạy hai họ fixture bên dưới; MG400 chuyên biệt hiện tại giữ nguyên và có thể được chuẩn hóa bằng extension có version sau khi adapter được kiểm chứng. Cơ cấu chưa hỗ trợ phải báo lỗi, không dùng nhầm MG400. Các fixture không phải CR5, M1 Pro hay sản phẩm nào của hãng.

## 2. Container và schema

| Extension | manifest.kind | Engine |
|---|---|---|
| .issrobot | robot | robot/controller/motion |
| .isstool | tool | attachment, TCP, tool behavior |
| .issactuator | actuator | joint, digital control |
| .isssensor | sensor | object detection, DI |
| .isstransport | transport | transport độc lập |

ZIP UTF-8, tên file case-sensitive, không thư mục bọc ngoài; path tương đối dùng `/`:

```
manifest.json       # metadata, kind, version, requiredCapabilities, SHA-256
 device.json        # toàn bộ định nghĩa, tham số, setup profile
 validation.json    # reference FK/IK hoặc behavior acceptance cases
 sources.json       # provenance, quyền phân phối, giả định
 models/*.glb       # GLB 2.0 tự chứa tài nguyên
 thumbnail.png      # tùy chọn
```
(Bỏ khoảng trắng đầu dòng trong cây minh họa.)

`schemas/package.schema.json` (JSON Schema Draft 2020-12) kiểm tra đối tượng tổng hợp `{manifest, device, validation, sources}` tạo từ 4 file JSON; các schema theo từng loại bổ sung điều kiện `kind`. Không yêu cầu URDF, DH hay nhiều file metadata trùng lặp: `device.json` là biểu diễn chuẩn. Nếu có URDF/STEP chính thức, người tạo package chuyển sang biểu diễn này và lưu nguồn; STEP có thể dùng trực tiếp với asset importer riêng. Hash của từng file ngoài manifest phải xuất hiện trong `manifest.files`; không hash manifest vào chính nó. SHA-256 chỉ kiểm tra toàn vẹn, không chứng thực nhà sản xuất. JSON không có duplicate key, NaN, Infinity. V1 không cho JS/WASM/Python, URL fetch hay executable trong package. GLB không tham chiếu tài nguyên ngoài. File chưa khai báo hoặc thiếu, traversal path, symlink, encrypted ZIP, entry trùng tên, file quá 128 MiB, toàn bộ giải nén quá 512 MiB hoặc trên 2048 entries phải bị từ chối. Import atomic/rollback. UI có thể cho lựa chọn preview model-only ngoài luồng package nếu không tương thích, không đánh dấu là smart device đã sẵn sàng.

`packageId` ổn định theo model + biến thể, `packageVersion` thay đổi khi package thay đổi; project pin ID+version và chứa snapshot cần thiết khi export. `schemaVersion` 1.0.0 khác version model và version web. Unknown schema/capability/behavior => reject, không silently fallback. Bộ schema v1 mô tả những gì được nghiệm thu hiện tại, không hứa toàn bộ robot.

## 3. Hệ tọa độ và cơ khí

- Scene và JSON: hệ tay phải, Z-up, mm, degree đối với joint quay, mm đối với joint tịnh tiến, giây. Hướng quaternion `[x,y,z,w]`, unit norm, dấu q và -q tương đương. Vector cột, transform local-to-parent, active rotation. Nội bộ có thể dùng radian/metre nhưng đổi đúng một lần ở ranh giới. GLB chuẩn glTF: mét, Y-up. Chuyển GLB sang scene: `(x,y,z)_scene = 1000*(x,-z,y)_gltf`. Không áp dụng lại nếu loader đã chuẩn hóa. `mesh.localPose` là pose mm/Z-up từ geometry đã chuẩn hóa tới part frame.
- `rootPartId`: part gốc, pose tại origin instance. `parts` có ID duy nhất, một GLB cho mỗi part (có thể nhiều mesh trong GLB). `joints` là cạnh parent-child; v1 graph cây, mỗi part khác root có đúng một parent, không vòng lặp, không part rời. Root không có parent. Frame gắn vào part, không phải world. Geometry và joint origin không nhất thiết trùng nhau.
- Với một joint, đặt `u = direction * q + offset`, q là giá trị người dùng/controller; limits/home trong q, không phải u. Axis unit vector biểu diễn trong joint origin frame. Công thức `T_world_child = T_world_parent * T_origin * M(axis,u)`. `M`: rotation theo quy tắc tay phải (deg → rad) cho revolute/continuous, translation `axis*u` (mm) cho prismatic, identity cho fixed. `T_world_mesh = T_world_part * T_mesh.localPose` sau chuẩn hóa GLB. Không xoay mesh bằng Euler riêng rồi quên transform joint.
- Mimic: q phụ = multiplier * q nguồn + mimic.offset (đơn vị cùng type), rồi áp dụng direction/offset riêng. Không có mimic cycle. Kiểm tra limits cả dependent joints. `jointOrder` chỉ các joint chủ động, thứ tự controller/IK vector. Không đưa fixed/mimic vào. V1 reference validator yêu cầu active joint hữu hạn revolute/prismatic (continuous có chỗ trong schema để mở rộng; chưa nghiệm thu active continuous). Không có closed loop tùy ý. MG400 legacy vẫn cần solver/adapter chuyên biệt.
- `frames`: ID duy nhất, partId, role, interfaceId, pose. `T_world_frame = T_world_part * T_frame.pose`. `base-mount` +Z hướng vào thân/robot; `support-surface` +Z hướng ra khỏi bề mặt theo chiều đặt đế; hai frame mating đã định hướng để **trùng nhau** (không tự thêm flip 180°). `flange-mount` +Z hướng ra khỏi flange về phía tool; `tool-mount` +Z hướng vào tool, trùng flange khi lắp. Interface ID phải tương thích, `none` không tự snap. `fixture.flange.35` chỉ là interface fixture, không đại diện ISO hay flange thương mại.
- Attachment lưu parent instance + frame ID, child instance + frame ID, offset pose. Khi khớp: `T_world_childRoot = T_world_parentFrame * T_offset * inverse(T_childRoot_childFrame)` (child frame ở cấu hình hiện tại). Snap preview không tạo ràng buộc cho tới khi xác nhận; child chuyển động theo parent link ở mỗi tick. Cấm vòng lặp và hai parent attachment. Giữ world pose khi tháo. Chỉnh góc quanh trục, undo/redo. Lắp fixture tool vào flange tương thích; sau này adapter là part/device có hai interface frames.
- TCP là pose tool làm việc; flange là pose cơ khí. Với tool gắn, `T_world_TCP = T_world_flange * T_flange_toolMountOffset * inverse(T_toolRoot_mount) * T_toolRoot_TCP`. IK khi target TCP dùng inverse TCP offset để xác định target flange; tool không gắn thì dùng flange làm TCP mặc định. Dữ liệu FK/IK trong package là **base-local flange**, không có tool. Controller riêng có base/world transform, điểm dạy lưu trong base/user frame ghi rõ.

## 4. Robot / solver / controller

`serial-chain-v1` / `pose6`: 6R fixture dùng biến đổi chuỗi tổng quát, FK pose 3D, IK bounded numerical, position+orientation residual (rotation log hoặc tương đương), nhiều seed, joint limits, không silent clamp, kiểm tra nghiệm bằng FK. Nghiệm không cần trùng góc tham chiếu nếu pose và giới hạn đúng. Chọn nghiệm gần trạng thái hiện tại, kiểm tra nhảy nhánh. `scara-v1` / `position-yaw`: R-R-P-R fixture, prismatic mm, yaw quay quanh Z của base, `R_target = Rz(yaw)*R(yawReferenceXYZW)`. Chỉ pose đúng manifold được hỗ trợ; báo lỗi nếu yêu cầu roll/pitch không thể đạt. SCARA có thể dùng IK analytic hoặc numerical miễn đạt các reference. Không ép 4 DOF phải đạt mọi orientation.

`validation.json`: FK test gồm joint vector và expectedFlange. IK test gồm seed, targetFlange, expected reachable/unreachable; dùng sai số vị trí Euclidean mm, geodesic angle deg (quaternion dấu tương đương). Reference fixture tolerance <=0.1 mm và <=0.05°. IK không được tuyên bố thành công nếu residual vượt tolerance. Không giải được trong budget thì trả thất bại có lý do; numerical search không phải chứng minh mọi target đều không thể đạt. MoveJ nội suy trong joint space; MoveL vị trí thẳng + quaternion shortest-path slerp đối với 6R, yaw liên tục đối với SCARA, kiểm tra giới hạn và nghiệm ở các mẫu trung gian. Với tốc độ, giữ mô hình timing đơn giản hiện có; không cần servo dynamics.

Controller profile: `placement=integrated` không có hộp riêng; double click đế/robot mở controller. `placement=external` có GLB model + spawnOffsetMm (tương đối base lúc tạo, sau đó bố trí độc lập). Cả hai tạo 1 controller cho mỗi robot instance, không dùng tên làm ID. `ports`: ID ổn định như `controller.DO1`, `tool.DO1`, direction input/output nhìn từ controller, signal digital boolean, default. Hai controller có DO1 độc lập. Các số cổng của fixture là **minh họa**, không phải thông số DOBOT. Chọn cổng từ profile thật của package, không hardcode số lượng.

Controller instance có robot ID, tên, main/subprogram, Blockly JSON, teaching points, variables, IO namespace. Chương trình chỉ điều khiển robot sở hữu và I/O đã bind. Engine dùng shared simulation clock, runtime độc lập, run/stop từng controller và global pause/reset. Nối DO của A sang DI của B bằng tín hiệu ảo; không cho hai nguồn ghi cùng DI nếu chưa có explicit merge policy. Tín hiệu propagate xác định tại tick; tránh cycle zero-time. Không tự đấu thiết bị vào robot đầu tiên.

## 5. Behavior và Setup Profiles (V1)

Đây là bảng engine contract, không phải mã thực thi. `behavior.id` chọn engine; `setup.profileId` chọn giao diện khai báo. Dữ liệu runtime/IO binding phải nằm ở instance.

| Behavior | Setup | Tham số instance cần có |
|---|---|---|
| static-v1 | tool-static-v1 | attachment, TCP nếu chỉnh |
| vacuum-v1 | tool-one-do-v1 | controllerId, outputPortId, polarity, attachment |
| parallel-gripper-v1 | tool-one-do-v1 | controllerId, outputPortId, polarity, attachment |
| linear-binary-v1 / rotary-binary-v1 | actuator-one-do-v1 | controllerId, outputPortId, configuredTravel, speed, polarity |
| object-detector-v1 | sensor-one-di-v1 | controllerId, inputPortId, rangeMm (0..default X), polarity |
| linear-transport-v1 | transport-independent-v1 | configuredTravelMm, speedMmPerSec, direction, enabled |
| robot | robot-v1 | controller name, main program, pose/setup |

Default `activeOn` trong package có thể override tại instance: active iff output equals activeOn khi bound. Không có binding hoặc binding sai => chưa cấu hình; không tự hoạt động. UI Test ON/OFF dùng Virtual I/O, không ghi dữ liệu thiết bị gốc. Port type/direction và namespace phải đúng.

- **Binary actuator:** `offPosition` là điểm gốc, `onPosition` là endpoint tối đa. `configuredTravel` là độ lớn trong [0, abs(on-off)], target ON = off + sign(on-off)*configuredTravel, target OFF=off; chuyển động constant speed clamp tới target. Speed dùng mm/s hoặc deg/s theo joint. Nếu DO đổi giữa hành trình, đi về target mới từ vị trí hiện tại; moving-end frame chuyển động theo joint. Package sample cylinder max80mm, 100mm/s; rotary max90°, 90°/s. Không mô phỏng van/áp suất. Position/AO, multi-DO sau.
- **Vacuum:** một hoặc nhiều contact frame, +Z hướng về sản phẩm. Khi DO active, xét phôi graspable gần điểm tiếp xúc (khoảng cách <= captureDistanceMm, góc giữa +Z contact và hướng vào bề mặt phôi <= maxNormalAngleDeg; hướng vào là đối của outward normal). Chỉ nhận phôi chưa có chủ; nếu nhiều ứng viên chọn khoảng cách rồi stable ID. Gắn giữ relative transform, không teleport. V1 mẫu một contact; nhiều contact có thể cùng điều khiển một DO, cùng một phôi; không bắt buộc multi-pick. Khi inactive nhả, giữ pose world, đặt hỗ trợ nếu có; không tự mô phỏng rơi. Không gắp vật thể tĩnh. Capture khi có điều kiện trong lúc active, không phải cứ ON là gắp từ xa.
- **Gripper:** list jointIds tương ứng openValuesMm, closedValuesMm, di chuyển bằng speedMmPerSec tới mục tiêu; đóng không vật thì tới closed; đóng có vật graspable trong capture zone (OBB centered at captureFrame, size full extents), vừa kích thước khoảng mở và vùng hàm thì stop tại tiếp xúc gần đúng và attach; không mô phỏng lực. Gói fixture hàm di theo +/-X, open inner gap 44mm, closed inner gap 14mm; chỉ kẹp phôi 14..44mm theo X trong vùng, khoảng mở không được xuyên phôi. Khi OFF nhả và mở. Ca kiểm tra package đóng/mở không phôi; nghiệm thu web thêm ca có phôi.
- **Detector:** tọa độ tâm phôi trong detection frame, X∈[0,range], |Y|<=width/2, |Z|<=height/2; phát hiện các instance `workpiece` đủ điều kiện, không nhận thân robot/table. V1 dùng tâm phôi để cho fixture xác định; nâng cấp volume intersection sau khi version rõ. DI=activeOn nếu detected, ngược lại !activeOn. Sensor unbound chỉ có preview/local state; không cập nhật cổng bất kỳ.
- **Linear transport:** transport-origin tại đầu path, +X chiều thuận, +Y ngang, +Z lên. path u∈[0,configuredTravelMm], <=lengthMm; phôi đủ điều kiện có tâm chiếu ngang trong path/width và mặt đáy gần support surface (heightToleranceMm). Chỉ vận chuyển phôi không bị tool giữ; move u by signed speed*dt, clamp tại endpoint; default enabled khi run global, pause đồng bộ. Giữ local orientation và lateral offset, không auto delete/respawn. Chuyển từ conveyor sang robot qua ownership. Transport không yêu cầu controller. V1 chỉ tuyến tính. Rotary/path transport có thể bổ sung version sau.

`validation.behaviorCases`: initial/event/expected là fixtures dữ liệu thụ động để kỹ sư viết adapter chạy acceptance, không phải ngôn ngữ lập trình hay script chạy tùy ý. Các giá trị elapsedSec là thời gian mô phỏng. CLI kiểm tra cấu trúc/cơ khí/FK/IK; không giả định đã thực thi behavior trong app.

## 6. Geometry STEP và Space

STEP/STP, STL, OBJ, GLB/GLTF sử dụng importer đã có; không cần .iss package. Chọn static hoặc workpiece, lưu thuộc tính instance. `Fixture_Table_800x600x750.step` là 800×600×750 mm, đáy z=0, mặt bàn z=750. `Fixture_Workpiece_40x40x30.step` là 40×40×30 mm, đáy z=0. Với bàn ở world origin, robot base-mount phải đặt đúng z=750 tại XY người dùng chọn; không tự hút vào tâm bàn. Ground snap dùng base-mount hoặc bounding bottom có kiểm chứng. Phôi khi đặt lên băng tải mặt z=100 thì đáy z=100, tâm z=115. Không cần gravity. Chọn mặt/điểm lắp cho model chưa có frame, giữ local transform. Không mặc định mọi mặt CAD là mặt gá hợp lệ. White CAD scene, grid off mặc định, shadow nhẹ, snap ghost, undo/redo, ngưỡng theo zoom/hysteresis.

Custom tool geometry STEP: chỉ dự phòng chuyển đổi, static attach + TCP nếu có sẵn UI; builder tool nhiều cơ cấu/user-defined behaviors hoãn. Tool fixture đã đóng gói dùng chung engine tiêu chuẩn.

## 7. Scope & compatibility

Core v1: hai robot fixture, one-DO tool/actuator, one-DI detector, linear transport, CAD static/workpiece, snap và controller workspace. MG400 hiện có được regression test, không coi fixture như MG400. Hỗ trợ thêm DOBOT commercial sau khi đủ nguồn và solver; không yêu cầu engineer tự xây thư viện thương mại. AMR, machine assemblies, dynamics/FEA, arbitrary plug-in, tool nhiều DO, pressure/flow, PLC, cloud chưa làm.

CLI Python độc lập (`tools/validate_package.py`), schema và fixtures là reference contract. Kỹ sư viết TypeScript tương thích, nên dùng cùng JSON Schema và shared validation logic cho UI/CLI của app; đối chiếu kết quả của validator Python. Giữ nguyên fixture gốc khi test. Nếu phát hiện lỗi contract, ghi đề xuất, không chỉnh fixture để test pass âm thầm. Phiên bản 1.0.0 này không phải format đã phát hành của web.
