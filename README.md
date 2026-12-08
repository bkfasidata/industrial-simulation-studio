# Industrial Simulation Studio (ISS)

Bản chạy online: **https://sim.bkfasi.online/** (GitHub Pages; CNAME `sim` → `bkfasidata.github.io`, proxy Cloudflare bật, SSL mode Full: HTTPS do Cloudflare cấp).

Web app thiết kế / lập trình / mô phỏng thiết bị công nghiệp. Giao diện tiếng Việt, mã nguồn tiếng Anh. Chạy local.
Tham chiếu trải nghiệm từ DobotStudio Sim; **không** dùng mã của DobotStudio Sim. Robot chuẩn đầu tiên: DOBOT MG400 (URDF + STL chính thức, MIT).

## Chạy
```powershell
pnpm install
pnpm dev            # http://localhost:5173
pnpm test           # unit/integration (Vitest)
pnpm e2e            # Playwright (dùng Microsoft Edge: PW_CHANNEL=msedge; hoặc chrome)
pnpm typecheck
pnpm build
```
Benchmark (tuỳ chọn, không nằm trong bộ test): xem [docs/PHASE_3_FINAL_REPORT.md](docs/PHASE_3_FINAL_REPORT.md) §6.
Yêu cầu: Node ≥ 22, pnpm ≥ 10. **Lưu ý Windows:** đặt dự án ở đường dẫn ngắn (< ~100 ký tự); đường dẫn dài làm esbuild không khởi chạy được (đã gặp thực tế, 311 ký tự).

## Cấu trúc
`apps/web` (React + R3F + Dockview + Blockly) · `packages/{core,coordinate-engine,kinematics-engine,motion-engine,device-engine,project-manager,program-runtime,simulation-engine,cad-import}` · `assets/robots/mg400` (nguồn: SOURCE.md) · `tests/` · `docs/`.

## Dùng thử
Dự án → **Ví dụ có sẵn**:
- Ví dụ 5: workcell công nghiệp hoàn chỉnh (Phase 2) → tab **Lập trình** → Run.
- Ví dụ 6–9 (Phase 3): va chạm, vùng làm việc, Hybrid Physics, phân tích sản xuất → các tab **Mô phỏng** / **Phân tích**.

Thư viện có nút **Nhập STEP…** và **Nhập URDF…**; tab Lập trình có **Xuất mã DOBOT**.

## Lưu ý quan trọng
- Ứng dụng **không điều khiển robot thật**. Mã DOBOT xuất ra **chưa kiểm chứng** trên controller.
- Thời gian là thời gian mô phỏng, không phải số đo công nghiệp.
- Phát hiện va chạm **không phải hệ thống an toàn được chứng nhận**.

## Tài liệu
Trong `docs/`: BETA_HARDENING_REPORT · PHASE_3_FINAL_REPORT · KNOWN_LIMITATIONS · ARCHITECTURE · TEST_REPORT · KINEMATICS_VALIDATION · THIRD_PARTY_DEPENDENCIES · DEVICE_SCHEMA · DEVICE_BUILDER_GUIDE · MODEL_IMPORT_GUIDE · PROGRAM_IR_SPEC · PHASE_1_FINAL_REPORT · PHASE_2_ROADMAP · PHASE_2_FINAL_REPORT.
