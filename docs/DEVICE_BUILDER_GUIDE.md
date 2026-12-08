# Device Builder — hướng dẫn
**Trạng thái Phase 1:** builder dạng *template + biểu mẫu* (Thư viện → Device Builder…). Template: xi lanh khí nén, cơ cấu trượt thẳng, cơ cấu quay, tay kẹp đơn giản. Chưa có quy trình 15 bước chọn bộ phận bằng chuột/gizmo trong 3D (xem KNOWN_LIMITATIONS).
## Tạo xi lanh từ hai model
1. Nhập model thân và cần piston (GLB/STL/OBJ) ở panel Thư viện.
2. Device Builder → template “Xi lanh”, chọn asset thân và asset cần, nhập hành trình (mm) → Lưu vào thư viện.
3. Thiết bị xuất hiện trong mục *Thiết bị*; thêm nhiều instance, chọn instance → Thuộc tính → Extend/Retract.
## Yêu cầu model
Gốc tọa độ thân tại **mặt đầu**, trục piston dọc **+X**; cần piston có gốc tại điểm bắt đầu của hành trình. Nếu model là một mesh duy nhất, hãy tách thành 2 file trước (không tự tách được cơ khí chính xác).
## Thiết bị phức tạp
Khai báo bằng JSON theo DEVICE_SCHEMA.md rồi `registry.registerDefinition(json)`. Robot nhiều khớp: dùng `behavior.adapter` riêng (MG400 hiện được nối trực tiếp trong `apps/web/src/state/sim.ts`).
