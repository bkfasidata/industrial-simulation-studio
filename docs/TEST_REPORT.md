# Báo cáo kiểm thử (chạy thật, 2026-12-08)
Máy: Windows 11, 8 luồng CPU, 16 GB RAM, Intel UHD Graphics (ANGLE/D3D11), Node 22.16, Microsoft Edge (Playwright channel `msedge`, headless).
## Unit / integration — `pnpm test`: 6 file, **55 test đạt**
| Package | Test | Nội dung chính |
|---|---|---|
| kinematics-engine | 22 | FK đối chiếu URDF chính thức (độc lập), IK round-trip, nhiều nghiệm, ngoài vùng, giới hạn, tool offset |
| motion-engine | 10 | Profile hình thang, MoveJ nội suy khớp, MoveL thẳng < 0.01 mm mọi bước, MoveL lỗi giữa đường (không bỏ qua), flush hàng đợi, **bất biến FPS** (60/144/jitter), cancel |
| coordinate-engine | 5 | base↔world có xoay/dời, thuận nghịch, đổi tool, vòng lặp frame, Euler↔quaternion |
| device-engine | 8 | Xi lanh extend/retract, instance độc lập, cancel, từ chối ngoài giới hạn, mimic tay kẹp, phát hiện lỗi schema |
| program-runtime | 7 | Compile, thứ tự thực thi + highlight, Delay 500 ms mô phỏng, Stop/Reset/chạy lại 5 lần, REPEAT, ngân sách chống treo, tham chiếu hỏng |
| project-manager | 3 | Round-trip JSON, gói zip giữ bytes asset, file hỏng/schema mới/tham chiếu hỏng |
Lỗi thật do test phát hiện và đã sửa: `FrameGraph.upsert` để lại frame vòng lặp sau khi ném lỗi.
## E2E (Playwright, trình duyệt thật) — `pnpm e2e`: **5 kịch bản đạt**
- A Scene editor: thêm 3 primitive, nhập vị trí/góc, undo/redo, nhân bản, group (1 undo gỡ cả transaction), 12×undo/redo cho kết quả y hệt, lưu → reload → dữ liệu giống hệt (so sánh toàn bộ objects).
- B Asset: nhập STL (bbox 100×… đúng), 2 instance, file hỏng và `.step` bị từ chối không crash, export `.issproj` → xóa IndexedDB → import → asset + 2 instance còn nguyên, bytes asset khôi phục.
- C Device Builder: xi lanh 80 mm từ builder, 2 instance, Extend đạt 80 (instance kia vẫn 0), Retract về 0.
- D MG400: jog khớp, TCP hiển thị = FK, nhập J2=120° bị từ chối (thông báo giới hạn), đích X=900 → “Không thể tiếp cận”, lưu điểm, MoveJ về điểm, MoveL kết thúc tại TCP đã dạy (< 1 µm).
- E+F Blockly: chương trình mẫu; thứ tự khối thực thi đúng; kết thúc tại Home; Reset + chạy lại 3 lần cho thứ tự giống nhau; Stop giữa chừng dừng cả chuyển động; xóa điểm P1 → chạy báo `error`; không lỗi console/pageerror trong A, D, E+F.
## Hiệu suất (đo thật, không phải cam kết)
1 robot MG400 (≈ 75k tam giác STL) + 30 hộp: **≈ 144 FPS** (rAF 5 s, headless Edge, Intel UHD), JS heap ≈ 54 MB, 73 geometry. FPS có thể bị giới hạn bởi tần số quét màn hình. Chưa đo: nhiều robot, scene lớn, rò rỉ bộ nhớ qua chu kỳ dài, GPU memory.
## Chưa kiểm thử
Light Mode (chỉ bật được, chưa kiểm tra mắt), mất WebGL context (đã code xử lý, chưa mô phỏng), import GLB/OBJ (mới test STL), kéo gizmo bằng chuột (test e2e dùng nhập số), Autosave khi đóng tab, tương thích Chrome/Firefox.

# Phase 2 (2026-12-08)
Unit/integration: **141 test / 10 file đạt**. E2E (Edge): **13 đạt** (A, B, C, D, perf + P1–P8). 100 chu kỳ headless: 705,8 s mô phỏng, 7,06 s/chu kỳ, 4,5 s thực, fingerprint hai lần chạy giống hệt. FPS ≈ 142 (1 robot + 30 hộp). Chi tiết: PHASE_2_FINAL_REPORT.md §7–§8.
