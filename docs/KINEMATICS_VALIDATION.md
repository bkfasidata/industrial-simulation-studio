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
- **Giới hạn khớp**: đang dùng giá trị URDF (J1 ±179.9°, J2 −8.0°…79.6°, J3 0…79.6°, J4 ±179.9°). Chưa đối chiếu với manual/controller DOBOT (có thể khác; chưa kiểm tra trong phiên này). *Cần: bảng giới hạn chính thức.* Về J3, xem ánh xạ ROS bên dưới.
- **TCP/mặt bích**: URDF không có khung tool; mặc định TCP = gốc trục J4. *Cần: offset mặt bích/tay kẹp thực tế.*
- **Quy ước R** của DOBOT (gốc 0°, chiều) — hiện R = J1 + J4 (yaw mặt bích quanh Z).
- **Giá trị tham chiếu từ controller thật** (cặp joint↔pose đo thực) để đối chiếu cuối cùng.
- Tốc độ/gia tốc mặc định (120°/s, 500 mm/s…) là **giá trị tạm**, chưa hiệu chỉnh.

## Đối chiếu với MG400 User Guide V1.6 (Beta Hardening)
Phần này **thay thế** các nhận định cũ hơn trong tài liệu về giới hạn khớp, mặt bích và gốc toạ độ.
| Đại lượng | Giá trị dùng | Nguồn |
|---|---|---|
| Giới hạn khớp áp dụng | J1 ±160 · J2 −8…79,6 · J3 0…79,6 · J4 ±179,9 (độ) | giao của URDF và bảng Motion range |
| Gốc J4 | điểm tính của solver | URDF |
| Mặt bích | 80 mm dưới gốc J4 | hình 5.1 (357 mm ở home) |
| Collider đầu cuối | 85 mm dưới gốc J4 | mesh link5 |
| Gốc toạ độ controller trong hệ mô hình | (−5, 0, 228) mm | hình 5.5 |
| Ràng buộc kết hợp J2–J3 | không có | hướng dẫn không công bố |

Tất cả **chưa kiểm chứng trên controller**. Dữ liệu đối chiếu phải ở hệ controller (User 0, Tool 0).

## Phase 3: quy ước khớp Controller ↔ URDF
Nguồn: `Dobot-Arm/MG400_ROS`, `bringup/include/bringup/convert.h` (MIT), cài đặt ở `adapter.ts`.
| Khớp ROS | Giá trị theo khớp controller |
|---|---|
| j1 | J1 |
| j2_1, j2_2 | J2 |
| j3_1 | J3 − J2 |
| j3_2 | −J2 |
| j4_1 | −J3 |
| j4_2 | J3 |
| j5 | J4 |

Suy ra góc tuyệt đối cẳng tay = J3 của controller; test xác nhận khớp với mimic của URDF đang dùng. Đây là bằng chứng từ mã driver chính thức, **không phải** số đo trên robot.

## Mặt bích
Mesh `link5.STL` kéo xuống khoảng 85 mm dưới gốc trục J4 (`MG400_FLANGE_BELOW_J4_MM = 85`). Solver mặc định vẫn đặt TCP tại gốc J4; ví dụ 6–9 đặt tool offset z = −85 mm. Giá trị **ước lượng**, cần đo trên robot.

## Trạng thái: `Controller Validation Pending`
- Một profile giới hạn duy nhất `urdf-export`, chưa xác minh; không nới giới hạn, không đổi chiều dài link.
- Có thể nhập CSV/JSON (j1,j2,j3,j4,x,y,z,r) ở tab Vùng làm việc để so với FK (dung sai mặc định 1 mm / 0,5°). Test chỉ dùng dữ liệu tự sinh thay thế, không phải dữ liệu controller.
- Chưa xác minh: định nghĩa cơ khí của khớp servo, quy ước R, chỉ số Tool/User, giới hạn khớp, tốc độ/gia tốc.
- Hệ quả: trong giới hạn URDF, TCP chỉ xuống được độ cao khá lớn so với mặt đế (có test ghi nhận).
