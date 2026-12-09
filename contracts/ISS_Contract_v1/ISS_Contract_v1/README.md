# ISS Contract Kit v1.0.0 — bàn giao cho kỹ sư AI

**Mục đích:** contract-first, kiểm thử định dạng và engine trước khi sản xuất thư viện thương mại. Không phải bản cập nhật của web. Tất cả 8 package là thiết bị mẫu tự tạo; không phải CR5/M1 Pro/MG400 chính hãng, không có số liệu I/O hãng. Hai STEP là model mẫu hợp lệ. Không dùng để điều khiển robot thật.

## Bắt đầu
1. Giải nén ZIP vào thư mục riêng cạnh repo.
2. Gửi `PROMPT_KY_SU_AI.md` và toàn bộ thư mục kit cho kỹ sư AI.
3. Kỹ sư đọc `ISS_PACKAGE_SPEC.md`, `schemas/`, `tests/STUDIO_ACCEPTANCE.md`; xây web theo contract, kiểm tra nguyên fixtures.
4. Sau khi web pass, bàn giao lại phiên bản spec/schema, capability list, validator và commit. Không sản xuất hàng loạt thư viện trước khi chuẩn được chốt.

## Nội dung
- `ISS_PACKAGE_SPEC.md`: ngữ nghĩa chuẩn (quan trọng nhất), transform, solver, controller, setup, behavior, units, bảo mật, compatibility.
- `schemas/`: JSON Schema tổng hợp và 5 schema theo kind.
- `packages/`: 2 robot (6R external, SCARA integrated), 2 tool (vacuum, gripper), 2 actuator (linear, rotary), sensor, conveyor. ZIP có mesh GLB chuẩn, manifest/device/validation/sources và SHA-256.
- `geometry/`: STEP bàn 800×600×750 mm, phôi 40×40×30 mm.
- `tools/`: Python validator tham chiếu ngoại tuyến và requirements; không cần website/API AI.
- `tests/validation_results.json`: kết quả chạy thực tế Python (8 packages; 12 FK, 10 reachable IK, 2 unreachable IK). `tests/STUDIO_ACCEPTANCE.md`: kiểm thử web cần thực hiện; chưa chạy. `tests/negative_results.json`: kết quả kiểm tra lỗi package.
- `PROMPT_KY_SU_AI.md`: prompt triển khai tập trung.

## Chạy validator
Python 3.10+; từ thư mục kit:

```
python -m pip install -r tools/requirements.txt
python tools/validate_package.py --ik --json packages/Fixture_6R_External.issrobot
```

Linux/macOS dùng `python tools/validate_package.py --ik packages/*`; PowerShell dùng `python tools/validate_package.py --ik (Get-ChildItem packages/* | ForEach-Object FullName)` hoặc cung cấp từng path. Exit code 0 nếu pass. Không có `--ik` thì vẫn chạy FK, không chạy numerical IK. CLI không render GLB, không mô phỏng Blockly, snap, tín hiệu hoặc behavior; chỉ kiểm tra định dạng GLB header/resource, semantic, và động học tham chiếu. Engine web cần chạy bộ acceptance riêng. Không coi hash hay fixture test là xác nhận thông số robot thương mại.

## Điều cần biết
- V1 hỗ trợ chính xác contract các fixture serial 6R/SCARA + behavior cơ bản; robot khép kín, solver khác, IO analog, tool phức tạp cần capability/version mới. Giữ MG400 legacy hiện có.
- Không tự động suy ra cơ cấu từ file STEP. Gói thông minh chứa dữ liệu chuẩn; engine web thực thi phép tính.
- Model thương mại sẽ cần nguồn CAD, thông số joint, flange/TCP, controller profile và giấy phép phù hợp. Package mẫu không thay thế bước này.
- Các fixture geometry và dữ liệu tổng hợp mới được cung cấp CC0-1.0; không có tài nguyên CAD bên thứ ba. Mã validator/prompt/spec được cung cấp để tích hợp vào dự án của bạn.
