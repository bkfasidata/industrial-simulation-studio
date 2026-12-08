# Báo cáo cuối Phase 3 — Advanced Industrial Simulation & Engineering Validation

> Cập nhật sau audit: [BETA_HARDENING_REPORT.md](BETA_HARDENING_REPORT.md). Số liệu va chạm, hiệu năng và hệ toạ độ MG400 trong tài liệu này là của thời điểm cuối Phase 3 và đã được thay bằng báo cáo đó.

Ngày: 2026-12-08. Phase 3 do một phiên AI làm phần lớn, phiên tiếp quản kiểm chứng, sửa lỗi, đo hiệu năng và viết tài liệu.

## 1. Kết luận ngắn
- Kiểm tra tự động đạt: **213 unit/integration** (2 test benchmark bỏ qua mặc định), **21/21 e2e** (13 cũ + 8 Phase 3), `pnpm -r typecheck`, `tsc` web và `vite build`.
- **Chưa kiểm chứng trên robot/controller thật.** Trạng thái động học là `Controller Validation Pending`. Không lệnh nào được gửi tới robot.
- **Không tuyên bố độ chính xác công nghiệp hay OEE.** Mọi thời gian là thời gian mô phỏng.
- **Collision engine không phải hệ thống an toàn được chứng nhận.**
- Có giới hạn đáng kể cần biết trước khi dùng: mục 5.

Nhãn bằng chứng dùng trong báo cáo: **SIM** = đã chạy và kiểm tra trên mô phỏng; **ESTIMATE** = giá trị suy ra/ước lượng, chưa đo trên thiết bị; **PENDING** = chưa kiểm chứng.

## 2. Đối chiếu tiêu chí nghiệm thu

### P0
| Tiêu chí | Kết quả | Bằng chứng / phần chưa kiểm chứng |
|---|---|---|
| Baseline trước Phase 3 | Đạt (theo hồ sơ bàn giao) | 141 unit + 13 e2e + 100 chu kỳ do phiên trước chạy; nay hồi quy vẫn đạt |
| Rà soát động học MG400 | SIM đạt, controller PENDING | `adapter.test.ts`, `mg400.test.ts`; không có dữ liệu đo thật |
| Collision engine | SIM đạt | `collision.test.ts`, `collision.integration.test.ts` |
| Phát hiện va chạm khi chuyển động, kèm đối tượng và block | SIM đạt | e2e P3-1: chế độ Stop trên ví dụ 6 báo lỗi đúng block gây va chạm |
| Phân tích vùng làm việc | SIM đạt | `reachability.test.ts`, e2e P3-2, P3-8. Lát cắt trên UI chưa có e2e |
| Reachability của Teaching Point | SIM đạt | e2e P3-2 (5 điểm) |
| Xem trước / kiểm tra quỹ đạo | **Một phần** | e2e chỉ kiểm tra nút MoveJ ra kết quả. MoveL, dry-run, biểu đồ trên UI **chưa kiểm chứng tự động** |
| Chế độ Kinematic + Hybrid Physics | SIM đạt | `physics.test.ts`, `workcell.test.ts`, e2e P3-3 |
| Đồng bộ physics với Simulation Clock | SIM đạt | cùng kết quả ở các tốc độ khung/mô phỏng khác nhau |
| Gắp / nhả / rơi | SIM đạt | tay kẹp; giác hút chưa có test riêng ở chế độ physics |
| Phân tích cycle time | SIM đạt | `analytics.test.ts`, e2e P3-3 |
| 100 chu kỳ ở Kinematic | SIM đạt | ví dụ 5, collision Disabled: 673,0 s mô phỏng, 6,73 s/chu kỳ, chạy hai lần cho fingerprint giống hệt |
| Build | Đạt | `vite build` |

### P1
| Tiêu chí | Kết quả | Bằng chứng / phần chưa kiểm chứng |
|---|---|---|
| Nhập STEP | SIM đạt | `cad.test.ts`, e2e P3-4 (khối inch ra 1000 mm, lưu/reload), P3-5 (file hỏng) |
| Assembly | **Một phần** | engine giữ cây, tên, màu (unit test); chọn/tách component trên UI chưa có e2e |
| UI nhập URDF | **Một phần** | e2e P3-6 dùng URDF nhỏ không có mesh; chọn file mesh trên UI chưa kiểm chứng |
| DOBOT postprocessor | SIM đạt, controller PENDING | chạy mã sinh ra với SDK giả ghi lại lời gọi; chưa chạy trên controller |
| Simulation Report | **Một phần** | nội dung HTML/JSON/CSV có unit test; các nút tải và "In / PDF" chưa có e2e |
| Device Adapter Registry | SIM đạt | thiết bị mới chạy được mà không sửa `Workcell.build` |
| UI ổn định | **Một phần** | e2e đạt, không lỗi console ở các test có kiểm tra; Light Mode chỉ soát bằng mắt hai màn hình (Lập trình, Phân tích) |

## 3. Những gì đã làm
- **Động học**: adapter quy ước khớp Controller/URDF, User Frame (chỉ API), nhập CSV/JSON đối chiếu controller (có UI ở tab Vùng làm việc, chưa có e2e).
- **Collision** (Rapier): collider đơn giản, ma trận/lọc va chạm (chỉ trong mã), chế độ Disabled/Warning/Pause/Stop, log gắn block, tô đỏ (phần tô màu trên 3D chưa kiểm chứng tự động).
- **Vùng làm việc**: tách lớp động học thuần / trong giới hạn khớp / theo hướng Tool / có va chạm; cache.
- **Hybrid Physics** (Rapier), dùng chung Simulation Clock.
- **Phân tích**: trace, cycle time, Gantt, ứng viên điểm nghẽn (theo thời gian chương trình bị chặn, không phải thiết bị bận nhất), so sánh kịch bản.
- **CAD**: STEP qua occt-import-js trong Web Worker; URDF.
- **Offline programming**: mục tiêu duy nhất là Python dùng SDK TCP-IP chính thức của DOBOT.
- **Báo cáo** HTML/JSON/CSV/in; ví dụ 6–9.

## 4. Lỗi tìm thấy và sửa trong đợt kiểm chứng cuối
| Lỗi | Nguyên nhân gốc | Sửa |
|---|---|---|
| P3-1, P3-3 fail | **Test sai**: chờ `finished/done/idle`, trạng thái kết thúc thật là `completed` | sửa test, thêm kiểm tra block id của lỗi |
| P3-4 qua dù không kiểm tra gì | assert `\|\| v > 0` luôn đúng | siết về 1000 ± 0,5 mm |
| Vùng làm việc có va chạm trả kết quả cũ | cache key chỉ gồm id + vị trí vật cản | đưa toàn bộ object và định nghĩa thiết bị vào key; e2e P3-8 (fail trước khi sửa: 45 → 45) |
| Light Mode không đọc được tiêu đề tab | theme sáng của dockview thiếu biến màu chữ | dùng chung bộ biến với theme tối |
| `pnpm -r typecheck` fail | lỗi kiểu trong hai file test; một lệnh `remove` chưa bao giờ được chạy | sửa test |
| P3-7 không bấm nút bố cục nào | test thiếu bước | bấm thật ba nút, kiểm tra kích thước |

Hai lỗi UI do phiên trước sửa (theo hồ sơ bàn giao): vòng lặp render ở `ReachPanel`/`TrajectoryPanel`, và prop `data-layer` làm crash Canvas.

## 5. Giới hạn và điều phải biết

### Collision
- Kiểm tra **rời rạc** mỗi 4 tick (16 ms); xem trước quỹ đạo lấy mẫu 20 ms. Vật mỏng có thể lọt giữa hai mẫu.
- **Không phải hệ thống an toàn được chứng nhận.**
- **Asset mesh (STEP/STL/GLB) và hình nón không phải vật cản**: chỉ hộp, cầu, trụ cơ bản và collider của thiết bị được kiểm tra.
- Ở chế độ **Kinematic, sản phẩm sinh ra lúc chạy không có collider** (đo: 10 sản phẩm, 0 collider). Chỉ Hybrid Physics đăng ký chúng.
- **Tiếp xúc đã có trước khi bấm Run** được ghi vào log lúc idle, nhưng không được đếm vào chỉ số của lần chạy và **không kích hoạt Pause/Stop**. Vì vậy thẻ "Va chạm" ở tab Phân tích có thể ghi 0 trong khi panel Collision ghi khác 0. Chạy headless (dry-run, kịch bản) thì tiếp xúc đó được ghi ngay trong lần chạy.
- Ví dụ 8–9 có sẵn tiếp xúc "Xi lanh ↔ Mặt bàn" (hình học ví dụ), nên log có 2 mục ngay khi mở.
- Ví dụ 1–5 (Phase 2) chưa tính mặt bích trong hình học nên chạm nhau về mặt vật lý; chúng dùng collision **Disabled**.
- Scene lớn rất chậm khi bật collision (mục 6).

### Động học MG400
- Chỉ có một profile giới hạn khớp `urdf-export`, **chưa xác minh**; không nới giới hạn, không đổi chiều dài link.
- Mặt bích vật lý thấp hơn gốc trục J4 khoảng 85 mm (**ESTIMATE**, đo từ mesh `link5`).
- Quy ước R, TCP, tốc độ/gia tốc: **PENDING**. Chi tiết: [KINEMATICS_VALIDATION.md](KINEMATICS_VALIDATION.md).

### Physics
- Không mô hình hoá lực kẹp, áp suất hút, biến dạng. Vật đang được giữ chuyển sang kinematic. Băng tải áp vận tốc trực tiếp lên vật.
- Lỗi gốc đã sửa ở Phase 3: `{...DEFAULT, ...props}` với giá trị `undefined` sinh NaN (nay dùng `productProps()`); Rapier cần `lengthUnit = 1000` cho thang mm.

### Thay đổi số liệu so với Phase 2
- 100 chu kỳ: **705,8 s → 673,0 s** mô phỏng, do sửa tay kẹp (ngón dừng ở nửa bề rộng vật).

### DOBOT export
- Mọi output mang trạng thái `unverified`.
- Khối không hỗ trợ sinh `NotImplementedError` và báo lỗi tại block, không bỏ lặng lẽ.
- `EnableRobot()` bị comment.

### CAD / thư viện
- `occt-import-js` giấy phép **LGPL-2.1** (WASM được đóng gói trong bản build; cần rà soát nghĩa vụ trước khi phân phối).
- **IGES chưa bật, chưa kiểm chứng.**
- `three-mesh-bvh` **không dùng** (chọn Rapier).
- URDF: chỉ hiển thị và Joint Jog, không IK/MoveL/cơ cấu khép kín; phần `<collision>` được đọc nhưng không đưa vào Collision Engine.

### Chưa có / chưa nghiên cứu
- Chưa nghiên cứu Pinocchio, OMPL, MoveIt, MuJoCo.
- Không có UI cho User Frame, bộ chuyển đổi quy ước R, hay chỉnh Collision Matrix.
- Dry-run và so sánh kịch bản chạy đồng bộ trên luồng chính (UI đứng trong lúc chạy).
- Chỉ kiểm thử Microsoft Edge trên một máy.

## 6. Benchmark (SIM, một máy, không phải cam kết)

**Máy**: ASUS TUF Gaming F15 FX506LH, Intel Core i5-10300H (8 luồng), 15,8 GB RAM, Windows 11 (10.0.26300), cắm nguồn, power plan Balanced. Màn hình 1920×1080 @144 Hz. Máy có GTX 1650 nhưng Edge dựng hình bằng **Intel UHD** (ANGLE/D3D11).
**Trình duyệt**: Edge 158.0.4370.61, **có cửa sổ** (không headless), bản build production qua `vite preview`, viewport **1600×900**, DPR 1. Node 22.16.

Chạy lại:
```powershell
$env:BENCH='1'; pnpm vitest run tests/bench
```
```powershell
cd apps\web; pnpm exec vite build; pnpm exec playwright test -c bench/playwright.config.ts
```

### Thời gian
| Phép đo | Kết quả |
|---|---|
| Tải trang → engine sẵn sàng (localhost, 5 lần) | 999, 550, 570, 610, 574 ms |
| Compile ví dụ 5 (30 lần) | p50 0,32 ms · p99 4,1 ms |
| Dựng workcell ví dụ 5 | p50 0,09 ms · p99 2,2 ms |
| 100 chu kỳ Kinematic headless, chạy riêng | 3,68–3,89 s thực (≈ 9 s khi chạy chung bộ test song song) |
| STEP `assembly-as1.stp` (18 mesh, 3848 tam giác) | đọc 1,07 s · nhập 0,12 s |

### FPS và frame time trên trình duyệt (cửa sổ đo 8 s; FPS bị chặn ở 144 Hz)
| Kịch bản | FPS | Frame avg / p95 / p99 (ms) | Tick TB (ms) | Draw call | Heap (MB) |
|---|---|---|---|---|---|
| 1 robot, đứng yên | 144 | 6,9 / 8,6 / 11,4 | 0,018 | 23 | 37 |
| + 300 hộp, collision tắt | 143 | 7,0 / 8,5 / 12,3 | 0,011 | 241 | 64 |
| + 300 hộp, **collision Warning** | **2,8** | 360 / 384 / 413 | 5,65 | 252 | 75 |
| Ví dụ 9 đang chạy, collision tắt | 140 | 7,2 / 9,9 / 15,5 | 0,087 | 36 | 51 |
| Ví dụ 9 đang chạy, Warning | 142 | 7,0 / 9,6 / 12,5 | 0,18 | 40 | 38 |
| Ví dụ 8 physics + Warning | 142 | 7,1 / 9,4 / 14,4 | 0,38 | 40 | 44 |
| Assembly STEP trong scene | 144 | 6,9 / 8,0 / 8,9 | 0,008 | 30 | 33 |

Với 300 hộp và collision bật, mô phỏng chỉ đạt **0,69× thời gian thực**. Nguyên nhân (suy ra từ mã, chưa profile): `CollisionEngine.check` duyệt mọi cặp, kể cả tĩnh–tĩnh, O(n²).

### Tick headless (ms mỗi bước 4 ms)
| Kịch bản | avg | p95 | p99 | max |
|---|---|---|---|---|
| Ví dụ 9, collision tắt | 0,011 | 0,011 | 0,035 | 0,9 |
| Ví dụ 9, Warning | 0,055 | 0,19 | 0,34 | 5,6 |
| Ví dụ 8 physics, tắt | 0,15 | 0,42 | 0,52 | 66 (một lần) |
| Ví dụ 8 physics, Warning | 0,20 | 0,52 | 0,82 | 3,2 |
| Ví dụ 9 + 30 hộp, Warning | 0,18 | 0,67 | 1,0 | 1,7 |
| Ví dụ 9 + 100 hộp, Warning | 1,0 | 4,2 | 5,1 | 7,0 |
| Ví dụ 9 + 300 hộp, Warning | 7,0 | 27,9 | 31,7 | 46 |

### Bộ nhớ qua nhiều lần run/reset (ví dụ 8, physics + Warning)
- **Engine (Node, 200 lần)**: heap 23,1 MB ở lần 10 → 23,4 MB ở lần 200; RSS 217–219 MB. Không thấy xu hướng tăng đáng kể.
- **Trình duyệt (60 lần, đã ép GC)**: heap 21,3 MB → ≈ 25,5 MB, đi ngang từ lần 20; geometry (35), texture (6) và listener (4130 sau lần đầu) không đổi.
- DOM node tăng 4950 → 8020: 78/lần đến khoảng lần 28, sau đó 12/lần. Khớp với hai danh sách log (mỗi danh sách tối đa 300 dòng) đang đầy dần (suy ra, chưa chạy đủ lâu để thấy danh sách thứ hai đầy).

## 7. Kiểm thử đã chạy
Xem [TEST_REPORT.md](TEST_REPORT.md). Test P5 (Virtual I/O) từng chập chờn khi CPU bận theo phiên trước; trong đợt này đạt ở cả hai lần chạy bộ e2e.

## 8. Việc nên làm tiếp
1. Quyết định hành vi với tiếp xúc có sẵn khi bấm Run (có nên Pause/Stop ngay không) và sửa hình học ví dụ 8–9.
2. Đăng ký collider cho sản phẩm sinh ra ở chế độ Kinematic và cho asset mesh (hộp bao).
3. Thêm broad phase / bỏ cặp tĩnh–tĩnh khỏi vòng kiểm tra.
4. Lấy dữ liệu `GetAngle()`/`GetPose()` từ controller thật để đối chiếu động học.
5. Bổ sung e2e cho dry-run, MoveL preview, tải báo cáo, nhập URDF kèm mesh.
