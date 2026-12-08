# Industrial Simulation Studio (ISS) — Phase 1

Web app thiết kế / lập trình / mô phỏng thiết bị công nghiệp. Giao diện tiếng Việt, mã nguồn tiếng Anh. Chạy local.
Tham chiếu trải nghiệm từ DobotStudio Sim; **không** dùng mã của DobotStudio Sim. Robot chuẩn đầu tiên: DOBOT MG400 (URDF + STL chính thức, MIT).

## Chạy
```powershell
pnpm install
pnpm dev            # http://localhost:5173
pnpm test           # unit/integration (Vitest)
pnpm e2e            # Playwright (dùng Microsoft Edge: PW_CHANNEL=msedge; hoặc chrome)
pnpm typecheck
```
Yêu cầu: Node ≥ 22, pnpm ≥ 10. **Lưu ý Windows:** đặt dự án ở đường dẫn ngắn (< ~100 ký tự); đường dẫn dài làm esbuild không khởi chạy được (đã gặp thực tế, 311 ký tự).

## Cấu trúc
`apps/web` (React + R3F + Dockview) · `packages/{core,coordinate-engine,kinematics-engine,motion-engine,device-engine,project-manager,program-runtime}` · `assets/robots/mg400` (nguồn: SOURCE.md) · `docs/`.
Các package Phase 2/3 (scene-engine, asset-manager, block-editor, simulation-engine…) **chưa** tạo thư mục rỗng; xem ARCHITECTURE.md để biết ranh giới.

## Tài liệu
ARCHITECTURE · THIRD_PARTY_DEPENDENCIES · DEVICE_SCHEMA · DEVICE_BUILDER_GUIDE · MODEL_IMPORT_GUIDE · KINEMATICS_VALIDATION · PROGRAM_IR_SPEC · TEST_REPORT · KNOWN_LIMITATIONS · PHASE_1_FINAL_REPORT · PHASE_2_ROADMAP (trong `docs/`).

## Phase 2 — Industrial Block Programming & Simulation Engine
Dự án → **Ví dụ có sẵn** → mở "5 — Workcell công nghiệp hoàn chỉnh" → tab **Lập trình** → Run. Chi tiết, kiến trúc, kết quả kiểm thử và giới hạn: [docs/PHASE_2_FINAL_REPORT.md](docs/PHASE_2_FINAL_REPORT.md).
Package mới: `simulation-engine` (Virtual I/O Bus, thiết bị, Object Interaction, Workcell, ví dụ). `program-runtime` có IR v2, Interpreter, Compiler, Block Registry.
```powershell
pnpm test    # 141 test, gồm chạy 100 chu kỳ workcell headless
```
