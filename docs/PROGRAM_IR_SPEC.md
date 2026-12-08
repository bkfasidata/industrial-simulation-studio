# Program IR v1
Schema chuẩn: `packages/program-runtime/src/ir.ts`. `{schemaVersion:1,id,name,instructions[]}`.
| type | trường |
|---|---|
| START / END | blockId |
| MOVE_J / MOVE_L | blockId, deviceId, targetId (teaching point), speedPercent 1–100 |
| DELAY | blockId, ms |
| REPEAT | blockId, count, body[] |
Ví dụ: `{"type":"MOVE_J","blockId":"block_001","deviceId":"robot_001","targetId":"point_001","speedPercent":50}`.
Compiler `compileBlockly` nhận JSON của Blockly (`serialization.workspaces.save`), từ chối khối lạ / thiếu Start / chưa chọn robot-điểm. `validateReferences` phát hiện thiết bị/điểm đã xóa. Runtime: tick-driven, phát `onBlock` (highlight), `Stop`, `Reset`; ngân sách 10 000 lệnh/tick chống vòng lặp vô hạn. Không dùng `eval`.
Chuẩn bị Phase 2 (interface, chưa triển khai): Dynamic Block Registry, Virtual I/O Bus, Debugger, Parallel Tasks — qua `ActionDispatcher`.
