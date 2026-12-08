# Kiểm chứng động học MG400
## Nguồn dữ liệu
URDF chính thức `Dobot-Arm/MG400_ROS` (MIT). Tọa độ gốc khớp (m→mm): j1 (-5, 0, 109); j2 +(43.50, -35.77, 119.00); khuỷu +(-1.05, 35.77, 175.00); cẳng tay +(174.97, -17, 3.25); cổ tay +(66.00, 17, 31.00). Các offset Y triệt tiêu → TCP nằm trong mặt phẳng J1.
Cơ cấu hình bình hành (mimic trong URDF): `j2_2=j2, j3_2=-j2, j4_2=j3, j3_1=j3_2, j4_1=-j4_2` ⇒ góc tuyệt đối cẳng tay = j3, mặt bích luôn nằm ngang.
## Phương pháp kiểm chứng (mg400.test.ts, 22 test)
1. **Tham chiếu độc lập**: test tự parse file URDF thật, dựng chuỗi biến đổi (kể cả mimic) bằng three.js và so với FK giải tích: sai số vị trí < 5×10⁻⁴ mm, yaw < 10⁻³ độ trên 6 cấu hình (gồm biên).
2. FK→IK→FK: sai số < 10⁻⁶ mm; IK chọn nghiệm gần tư thế tham chiếu trả lại đúng j1..j4.
3. Nhiều nghiệm (elbow-up/down × front/back) đều thỏa FK; ngoài vùng làm việc → `unreachable-*`; vi phạm giới hạn → báo, không clamp; tâm trục J1 → `singular-base-axis`; gần duỗi thẳng → cờ `nearSingularity`.
4. Offset công cụ xoay theo mặt bích; IK tính đúng với tool offset.
## CHƯA kiểm chứng / cần dữ liệu từ bạn
- **Giới hạn khớp**: đang dùng giá trị URDF (J1 ±179.9°, J2 −8.0°…79.6°, J3 0…79.6°, J4 ±179.9°). Chưa đối chiếu với manual/controller DOBOT (có thể khác; chưa kiểm tra trong phiên này). *Cần: bảng giới hạn chính thức và định nghĩa J3 (tuyệt đối hay tương đối J2) của controller.*
- **TCP/mặt bích**: URDF không có khung tool; mặc định TCP = gốc trục J4. *Cần: offset mặt bích/tay kẹp thực tế.*
- **Quy ước R** của DOBOT (gốc 0°, chiều) — hiện R = J1 + J4 (yaw mặt bích quanh Z).
- **Giá trị tham chiếu từ controller thật** (cặp joint↔pose đo thực) để đối chiếu cuối cùng.
- Tốc độ/gia tốc mặc định (120°/s, 500 mm/s…) là **giá trị tạm**, chưa hiệu chỉnh.
