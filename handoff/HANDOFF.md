# HANDOFF — Industrial Simulation Studio (ISS), Phase 3

Ngày: 2026-12-08. Repo: `D:\_spiano_stage\iss` (pnpm monorepo, TypeScript strict, Vite + React + R3F + Dockview + Blockly, Vitest, Playwright/Edge). UI tiếng Việt, code tiếng Anh. Đơn vị mm / độ / giây, trục Z hướng lên.

## 1. Yêu cầu gốc
User giao 3 phase: Phase 1 (scene editor, device engine, MG400 kinematics...), Phase 2 (Blockly programming + runtime + I/O + 100-cycle workcell), **Phase 3 — "ADVANCED INDUSTRIAL SIMULATION & ENGINEERING VALIDATION"** (đang làm). Chi tiết Phase 3 xem `PHASE3_REQUIREMENTS_SUMMARY.md` cùng thư mục.

Ràng buộc cứng: KHÔNG gửi lệnh tới robot thật (EnableRobot/MoveJ...); KHÔNG nới giới hạn khớp / đổi chiều dài link MG400; không tuyên bố độ chính xác công nghiệp / OEE; không nút giả/kết quả giả; không viết lại engine đang chạy tốt; kiểm tra license trước khi tích hợp; không sửa kỳ vọng test chỉ để pass; Collision engine KHÔNG phải hệ thống an toàn được chứng nhận; không đánh dấu tiêu chí chưa kiểm chứng là đạt; commit sau mỗi nhóm ổn định.

## 2. Trạng thái hiện tại (đã xong, đã xác minh)
- Baseline: 141 unit + 13 e2e + build + 100-cycle workcell đã chạy lại trước Phase 3.
- Engine Phase 3 hoàn chỉnh và có test (vitest ~178+ pass lần chạy đầy đủ cuối): kinematics adapter/validation (`packages/kinematics-engine/src/adapter.ts`), CollisionEngine (Rapier, `packages/simulation-engine/src/collision.ts`), reachability (`reachability.ts`), Hybrid Physics (`physics.ts`), Device Adapter Registry (`adapters.ts`), trace/analytics/scenario/report (`analytics.ts`, `scenario.ts`, `report.ts`), examples 6–9 (`examples.ts`), DOBOT postprocessor (`packages/program-runtime/src/postprocess.ts`), `packages/cad-import` (STEP qua occt-import-js, URDF parser).
- Web UI đã làm: SimBar, AnalysisPanel, CollisionPanel, ReachPanel, TrajectoryPanel, AnalysisLayers, charts, `Dialogs3.tsx` (STEP import / URDF import / DOBOT export), nút "Nhập STEP…/Nhập URDF…" trong Library, nút "Xuất mã DOBOT" trong Studio, hosting dialog trong `App.tsx` qua `useStore.dialogReq`.
- `npx tsc -p apps/web/tsconfig.json --noEmit` → exit 0. `vite build` thành công.
- Phiên này đã sửa 2 bug UI thật do e2e phát hiện:
  1. `ReachPanel`/`TrajectoryPanel`: selector `useSim(s => (s.tick, robots.keys()))` trả iterator mới mỗi render → vòng lặp vô hạn. Đã đổi thành `useSim(s=>s.tick); const robotIds=[...robots.keys()]`.
  2. `AnalysisLayers.tsx`: prop `data-layer` bị R3F hiểu là piercing (`object.data.layer`) → crash Canvas. Đã xóa.
- E2E mới `apps/web/e2e/phase3.spec.ts` (7 test). Kết quả lần chạy sau fix: **P3-2, P3-6, P3-7 PASS**; P3-5 PASS (lần đầu). **P3-1, P3-3, P3-4 chưa biết kết quả sau fix** (lần chạy cuối bị user ngắt giữa chừng). Lần chạy đầu chúng fail nhưng có thể do 2 bug trên.

## 3. Việc còn lại (theo thứ tự)
1. Chạy lại: `cd apps/web; $env:PW_CHANNEL='msedge'; npx playwright test e2e/phase3.spec.ts --reporter=line`. Sửa P3-1 (collision Stop trên ex6: cần `prog-run`, trạng thái runtime 'error', `collisions[0].blockId`; có thể selector/giá trị `runtime` chưa đúng — đọc `error-context.md` trong `apps/web/test-results/`), P3-3 (ex8 Hybrid Physics + view Cycle Time), P3-4 (STEP import `cube-in.step`, lưu/reload). Test chỉ được sửa khi test sai thật, không hạ kỳ vọng cho dễ qua.
2. Chạy lại toàn bộ e2e Phase 1–2 (13 test: `studio.spec.ts`, `phase2.spec.ts`, `perf.spec.ts`) để chắc không hồi quy. Lưu ý: P5 từng flake khi CPU bận.
3. `pnpm vitest run` toàn bộ + `tsc` + `vite build`.
4. Benchmark (FPS/frame time/tick time/memory; scene lớn, collision, physics, CAD; thời gian load/compile/100-cycle; tăng bộ nhớ qua nhiều lần run/reset), ghi rõ máy/GPU/trình duyệt/độ phân giải. Đo lại 100-cycle Kinematic (hiện 673.0 s mô phỏng = 6.73 s/cycle, deterministic).
5. Docs: viết `docs/PHASE_3_FINAL_REPORT.md`; cập nhật README, ARCHITECTURE, KNOWN_LIMITATIONS, THIRD_PARTY_DEPENDENCIES (Rapier Apache-2.0, occt-import-js LGPL-2.1, three-mesh-bvh KHÔNG dùng, ECharts không bundle), KINEMATICS_VALIDATION (bảng ROS mapping, flange −85 mm, các mục chưa xác minh), TEST_REPORT. Không tạo doc trùng lặp.
6. Commit theo nhóm (repo chưa commit phần web/UI: analysis state, panels, layers, SimBar, Dialogs3, step worker, e2e...). Commit cuối từng có: "Phase 3 (C3): report generator, examples 6-9". Kèm dòng `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` nếu commit bằng Claude.

## 4. Báo cáo cuối PHẢI nêu rõ (trung thực)
- Ví dụ 1–5 (Phase 2) hình học chưa tính flange → dùng collision Disabled (chúng va chạm vật lý).
- Thời gian 100-cycle đổi 705.8 s → 673.0 s do sửa tay kẹp (ngón dừng ở nửa bề rộng vật).
- occt-import-js LGPL-2.1; IGES chưa bật/chưa kiểm chứng; three-mesh-bvh không dùng (chọn Rapier).
- Collision là lấy mẫu rời rạc (mỗi 4 tick), không phải hệ thống an toàn.
- Gốc rễ lỗi vật lý: `{...DEFAULT, ...props}` với giá trị undefined → NaN (đã sửa bằng `productProps()`); Rapier cần `lengthUnit=1000` cho thang mm.
- Chưa nghiên cứu pinocchio/OMPL/MoveIt/MuJoCo. MG400 limit profile duy nhất `urdf-export`, trạng thái `Controller Validation Pending` (không có dữ liệu controller thật).
- DOBOT export: mục tiêu duy nhất là Python dùng SDK TCP-IP chính thức; mọi output "unverified"; khối không hỗ trợ → `NotImplementedError` + lỗi, không bỏ lặng lẽ; EnableRobot bị comment.
- Nhãn bằng chứng: SIM / ESTIMATE / PENDING.

## 5. Lưu ý kỹ thuật cho AI tiếp quản
- Windows, đường dẫn ngắn `D:\_spiano_stage\iss` (đường dẫn dài làm esbuild ENOENT). Python 3.13 có sẵn (chạy mã export với fake SDK bằng `python -I -X utf8`).
- Shell hay làm hỏng `\d`, `${}`; dùng file hoặc script node để patch.
- Dockview: panel analysis/reach/trajectory là các TAB cùng nhóm (click tab `.dv-default-tab` theo tiêu đề: 'Phân tích', 'Vùng làm việc', 'Quỹ đạo', 'Collision').
- `window.__iss` expose `useStore, useSim, robots, devices, history, actions, sim, registry` (dùng trong e2e).
- Test dev server: Playwright tự chạy `npx vite --port 5199`.
- Vòng lặp tick cố định 250 Hz; thứ tự devices → bus.propagate → interpreter → bus.propagate.
- Mọi file đã sửa nằm trong repo; `handoff/transcript.jsonl` là toàn bộ hội thoại trước đó nếu cần chi tiết.

## 6. Prompt để dán cho AI mới
Xem `NEXT_PROMPT.md`.
