# Prompt dán cho AI mới (copy nguyên khối bên dưới)

---

Bạn đang tiếp quản một dự án dở dang: Industrial Simulation Studio tại `D:\_spiano_stage\iss` (pnpm monorepo, TypeScript, React/R3F/Blockly, Rapier, Playwright). Một AI khác đã làm gần hết **Phase 3** và để lại hồ sơ bàn giao.

Việc đầu tiên: đọc toàn bộ `D:\_spiano_stage\iss\handoff\HANDOFF.md` và `D:\_spiano_stage\iss\handoff\PHASE3_REQUIREMENTS_SUMMARY.md` (cần chi tiết hơn thì xem `handoff\transcript.jsonl`). Sau đó chạy `git status` và `git log -5` để nắm trạng thái.

Rồi tiếp tục đúng theo mục "Việc còn lại" trong HANDOFF.md, theo thứ tự:
1. Chạy `apps/web/e2e/phase3.spec.ts`, sửa các test còn fail (P3-1, P3-3, P3-4) bằng cách tìm nguyên nhân gốc trong code; chỉ sửa test nếu test sai thật, không hạ kỳ vọng cho dễ pass.
2. Chạy lại toàn bộ 13 e2e cũ + toàn bộ vitest + tsc + vite build.
3. Làm benchmark có ghi rõ môi trường đo.
4. Viết `docs/PHASE_3_FINAL_REPORT.md` và cập nhật các doc liệt kê (không tạo doc trùng lặp), nêu trung thực cái gì đã kiểm chứng và chưa.
5. Commit theo nhóm.

Ràng buộc bắt buộc: không gửi lệnh tới robot thật; không nới giới hạn khớp hay đổi chiều dài link MG400; không tuyên bố độ chính xác công nghiệp hay OEE; không nút/kết quả giả; không viết lại engine đang chạy; UI tiếng Việt, code tiếng Anh; collision không phải hệ thống an toàn được chứng nhận. Trả lời tôi bằng tiếng Việt, ngắn gọn, và báo cáo kết quả thật (test fail thì nói fail kèm output).

---
