# Báo cáo Beta Hardening — khắc phục theo audit độc lập

Xuất phát: commit `116f8ab`. Ngày: 2026-12-08.
Không viết lại kiến trúc, không thêm module mới. **Không gửi lệnh tới robot thật.** Collision engine **không phải** hệ thống an toàn được chứng nhận. Không tuyên bố độ chính xác công nghiệp hay OEE.

## 1. Tóm tắt
- Sửa đủ 7 mục P0 về va chạm; mỗi lỗi có test tái hiện chạy **fail trước khi sửa** (14/16 test của `hardening.test.ts`; 2 test còn lại là hành vi phải giữ nguyên).
- Scene 300 hộp + 1 robot bật collision: **2,8 FPS → 138–142 FPS** (mục tiêu ≥ 30: đạt).
- MG400: tìm thấy 4 sai lệch so với tài liệu DOBOT, trong đó mã DOBOT xuất ra dùng **sai hệ toạ độ**.
- CI chỉ deploy khi typecheck, unit, E2E, endurance và build đều đạt; sau deploy kiểm tra lại site.
- `Controller Validation Pending` giữ nguyên: chưa có dữ liệu controller thật.

## 2. P0 — Tính đúng của va chạm
| # | Lỗi | Nguyên nhân gốc | Trước | Sau | Test |
|---|---|---|---|---|---|
| 1 | Model STEP/STL/GLB/OBJ không cản được robot | `registerColliders` bỏ qua mọi object không có `primitive` | robot đi xuyên model | hộp bao (mặc định) hoặc bao lồi; chọn/tắt trong Thuộc tính; hiển thị được. Part mesh của thiết bị URDF cũng có hộp bao | `P0-1` (3), E2E H4, H9 |
| 2 | Sản phẩm sinh lúc chạy không có collider ở Kinematic | `objects.onAdd` chỉ được gắn trong `buildPhysics` | 10 sản phẩm, 0 collider | 10/10; Reset dựng lại engine nên giải phóng | `P0-2` |
| 3 | Mọi gripper được miễn va chạm với **mọi** robot | `allowOwners(gripper, robot)` cho mọi cặp | robot khác đâm vào gripper không báo | chỉ miễn collider gripper ↔ `flange`/`wrist` của robot đang gắn; sản phẩm đang giữ/sắp gắp ↔ gripper đó | `P0-3` (2) |
| 4 | Va chạm có sẵn khi Run không kích hoạt Pause/Stop | chỉ cặp **mới** mới được xử lý; cặp đã ghi lúc idle bị coi là cũ | chạy tiếp bình thường | kiểm tra lại trước khi bất cứ thứ gì chuyển động | `P0-4` Stop, Pause; E2E H11 |
| 5 | Log Collision và thẻ Phân tích lệch nhau | log gồm cả va chạm lúc idle; metrics chỉ đếm trong lần chạy; panel đếm tối đa 200; sau Stop metrics không cập nhật | thẻ ghi 0, panel ghi 2 | log tách "trong lần chạy / ngoài lần chạy"; số trong lần chạy = `metrics.collisions` | `P0-4/5`, E2E H6 |
| 6 | Xem trước quỹ đạo bỏ qua tool và vật đang gắp | chỉ di chuyển 6 link robot; tool đứng yên tại chỗ | không phát hiện | tool và vật đang giữ đi theo TCP mô phỏng; áp dụng cả cho reachability có va chạm | `P0-6` (3) |
| 7 | Thiếu test hồi quy | — | — | `packages/simulation-engine/src/hardening.test.ts` | — |

**Quy tắc cần biết**
- Hai vật tĩnh chồng lên nhau được **ghi log nhưng không Pause/Stop** (chương trình không gây ra và không tránh được).
- Sản phẩm nằm yên chồng lên nhau không tính là va chạm; sản phẩm **đang được gắp** thì tính với mọi thứ, kể cả thiết bị.
- Khi không chạy chương trình, Pause/Stop chỉ tác động lên robot đang jog.

**Phát hiện đúng làm lộ lỗi trong ví dụ 8–9**: xi lanh lún 16 mm vào mặt bàn; chương trình đặt sản phẩm rộng 40 mm với bước 35 mm và từ chu kỳ 9 đặt đè lên chỗ cũ. Đã sửa hình học (khay 12 ô, hàm kẹp mở hẹp hơn); ví dụ 8/9 nay chạy hết ở chế độ Stop. Quá 12 chu kỳ khay đầy và sẽ báo va chạm — đúng với mô hình không lấy sản phẩm ra.

## 3. P1 — Hiệu năng
**Profile `CollisionEngine.check` (bản cũ)**: > 80% thời gian ở vòng lặp mọi cặp và `isAllowed` (tạo chuỗi khoá cho từng cặp); phép kiểm hình học của Rapier ≈ 0,1%.

**Sửa**: BVH cho collider tĩnh (dựng một lần) + sort-and-sweep cho collider động; cặp tĩnh–tĩnh tính một lần rồi cache. Narrow phase vẫn là Rapier. Không dùng broad phase của Rapier World vì sẽ phải duy trì thêm một world song song chỉ để truy vấn.

| Số hộp tĩnh | `check()` trước (ms) | sau (ms) | Tick TB ví dụ 9 headless trước → sau (ms) |
|---|---|---|---|
| 30 | 0,43 | 0,05 | 0,18 → 0,04 |
| 100 | 2,47 | 0,07 | 1,00 → 0,04 |
| 300 | 20,0 | 0,11 | 6,96 → 0,05 |
| 1.000 | 249 | 0,28 | — → 0,07 |

**Trình duyệt** (cùng cấu hình Phase 3: i5-10300H, Intel UHD, Edge 158 có cửa sổ, 1600×900, bản production; màn hình 144 Hz):
| Kịch bản | FPS | Frame p95 / p99 (ms) | Mô phỏng / thời gian thực |
|---|---|---|---|
| Robot + 300 hộp, collision bật (**mục tiêu ≥ 30**) | **142** (trước 2,8) | 8,8 / 12,6 | 1,00 (trước 0,69) |
| Ví dụ 9 chạy + 30 hộp, bật | 144 | 9,0 / 10,8 | 1,00 |
| Ví dụ 9 chạy + 100 hộp, bật | 142 | 9,6 / 13,7 | 1,00 |
| Ví dụ 9 chạy + 300 hộp, bật | 138 | 9,4 / 19,8 | 1,00 |
| Ví dụ 9 chạy + 1.000 hộp, **tắt** | 61 | 12,9 / 214 | 0,87 |
| Ví dụ 9 chạy + 1.000 hộp, bật | 53 | 15,6 / 238 | 0,86 |

Ở 1.000 object có những lần khựng đến ≈ 0,8 s **kể cả khi tắt collision**; nghi do giao diện React vẽ lại khi trạng thái đổi (chưa profile, chưa sửa).

**Web Worker**: dry-run, "Kiểm tra chương trình" và so sánh kịch bản chạy trong worker, có tiến độ và nút Hủy (E2E H2, H3 kiểm tra trang vẫn vẽ trong lúc chạy). Đồng thời sửa phép đếm chu kỳ bậc hai trong `runScenario`.

Bộ nhớ qua run/reset: engine 200 lần heap 23,6–23,8 MB từ lần 50; trình duyệt 60 lần heap ≈ 25 MB, DOM đi ngang từ lần 35.

## 4. P1 — MG400
Nguồn đối chiếu: **MG400 User Guide V1.6** (19/07/2023) — [bản PDF đã đọc](https://digioptima.eu/wp-content/uploads/2023/10/Dobot-MG400-User-Guide-V1.6_20230920_en.pdf) (bản do nhà phân phối đăng lại). Đây là tài liệu, **không phải số đo trên robot**.

| Phát hiện | Trước | Sau |
|---|---|---|
| J1 rộng hơn robot thật: URDF ±179,9°, hướng dẫn ±160° | chấp nhận J1 = 170° | giới hạn áp dụng = **giao** của hai nguồn (J1 ±160; J2 −8…79,6; J3 0…79,6; J4 ±179,9). Không khớp nào được nới; chiều dài link giữ nguyên |
| Gốc toạ độ controller nằm trên trục J1 ở cao độ J2 (hình 5.5) | đối chiếu coi gốc ở đáy đế | `MG400_GUIDE_POSE_ADAPTER` (gốc −5, 0, 228) |
| Mặt bích cách gốc J4 80 mm (hình 5.1: cao 357 mm ở home) | dùng 85 mm (đáy mesh) | 80 mm = mặt bích; 85 mm chỉ còn là kích thước collider. UI tách Gốc J4 / Mặt bích / TCP và cảnh báo khi TCP nằm trên mặt bích |
| `validateAgainstDataset` áp phép đổi **sai chiều** (`controllerPoseToBase` lên kết quả đã ở hệ base) | R offset ≠ 0 hoặc sign −1 cho kết quả sai | dùng `basePoseToController`; test R offset 30°, sign −1, kết hợp |
| Dữ liệu hỏng bị đổi thành số (`null` → 0, `true` → 1) | nhận | từ chối từng dòng, báo lỗi |
| 3 mẫu khớp đã được ghi "Controller Validated" | — | cần ≥ 10 mẫu trải rộng, nếu không vẫn `Pending` |
| **Mã DOBOT xuất `MovL`/`MovJ` bằng toạ độ mô phỏng** | Z lệch ≈ 308 mm so với hệ controller | quy đổi sang User 0 / Tool 0 và gắn cảnh báo bắt buộc đối chiếu `GetPose()` |

Test: `packages/kinematics-engine/src/validation.test.ts` (16/21 fail trước khi sửa; số còn lại là hành vi đã đúng).

**Còn chưa xác minh**
- Ràng buộc kết hợp J2–J3: hướng dẫn không công bố; **không mô hình hoá**. Controller thật có thể từ chối một số tư thế mà mô phỏng chấp nhận.
- Chiều/gốc của R, TCP mặc định của controller (hình 5.5 gợi ý TCP thấp hơn mặt bích vài mm), tốc độ/gia tốc.
- URDF và bản vẽ lệch 1,1 mm theo X ở home (283,4 so với 284,5). Không chỉnh link.

## 5. P1 — Kiểm thử sản phẩm
`apps/web/e2e/hardening.spec.ts`: H1 xem trước MoveL · H2 dry-run · H3 kịch bản trong worker (tiến độ, hủy) · H4 URDF kèm mesh · H5 STEP assembly chọn component · H6 tải báo cáo JSON/HTML/CSV/in · H7 export/import dự án nhiều thiết bị · H8 va chạm hai robot · H9 va chạm với CAD, cấu hình collider · H10 Light Mode (đo độ tương phản tab) · H11 va chạm có sẵn + ba điểm tham chiếu. Nút bố cục: P3-7.

**1.000 chu kỳ headless** (`endurance.test.ts`, `LONG=1`): hoàn tất, 0 lỗi, 1.000/1.000 sản phẩm, 6.725,6 s mô phỏng, **500 s thực**, heap ≤ 54 MB. 100 chu kỳ chỉ mất ≈ 4 s: thời gian tăng theo bình phương vì sản phẩm tích lại mãi và băng tải/cảm biến/tay kẹp duyệt toàn bộ mỗi tick (có từ trước, chưa tối ưu).

E2E nay chạy trên **bản build production**. Trên máy sạch, dev server tự tải lại trang khi gặp dependency nạp muộn và làm test STEP fail.

## 6. CI/CD
`.github/workflows/pages.yml`: `verify` (Windows: frozen lockfile → typecheck → unit → E2E → build) và `endurance` phải đạt → `build` → `deploy` → `check-deployed` (model robot, hai Web Worker, WASM, không tài nguyên 404). Pull request chỉ chạy kiểm tra. `perf.spec.ts` bỏ qua trên CI vì cần GPU thật.

**Lần chạy CI đầu tiên (`22a134e`) fail 5 E2E và không deploy.** Nguyên nhân: một dòng chú thích trong cấu hình Playwright đã vô hiệu `workers: 1` nên test chạy song song, trong khi runner không có GPU. Đã sửa; trên CI khung 3D dùng WARP và công tắc `localStorage["iss.renderScale"]` (độ phân giải thấp, ≈ 15 FPS; kết quả mô phỏng không đổi, người dùng máy yếu cũng dùng được). Sửa thêm ba tranh chấp thời gian trong test (P5, P3-1, và test breakpoint: Blockly chạy hành động menu ở khung hình sau).

Kết quả cuối trên commit `dbff782`: cả năm job (kiểm tra, endurance, build, deploy, kiểm tra site đã deploy) **đạt**.

## 7. Hạn chế còn tồn tại
- Va chạm vẫn lấy mẫu rời rạc (16 ms; xem trước 20 ms): vật mỏng có thể lọt.
- Collider của model là **hộp bao hoặc bao lồi**: phần rỗng (khung, cổng) thành đặc. Cụm lắp ráp nên nhập mỗi component một asset. Chưa có bao lồi phân rã.
- Tỉ lệ (scale) của **group cha** không áp vào collider.
- Part mesh của thiết bị URDF dùng hộp bao và không tự kiểm tra va chạm giữa các part của chính nó; `<collision>` của URDF chưa dùng.
- Chỉ gripper được coi là thiết bị gắn trên robot khi xem trước quỹ đạo.
- Dự án cũ: model nhập vào nay **trở thành vật cản**, và điểm có |J1| > 160° nay bị từ chối.
- 1.000 object: khựng giao diện (mục 3). Chạy rất nhiều chu kỳ: chậm dần (mục 5).
- Chưa có dữ liệu controller thật; mã DOBOT xuất ra chưa chạy trên robot.
- Chỉ kiểm thử Microsoft Edge.
