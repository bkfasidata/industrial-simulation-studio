# Device Definition schema (v1)
Nguồn chuẩn: `packages/device-engine/src/schema.ts` (zod) + `validateDefinition` (kiểm tra tham chiếu).
Trường: `id, name, type, version, parts[], joints[], connectionPoints[], tcp, actions[], parameters, inputSignals[], outputSignals[], initialState, behavior{adapter,config}, collision?, fixedDimensions`.
- **parts**: cây cha–con; `model` = `asset` | `primitive` (đánh dấu `testResource: true`) | `none`; `local` là offset của mesh so với khung khớp.
- **joints**: `fixed | revolute | continuous | prismatic | mimic`; `origin` (vị trí/quaternion trong khung cha), `axis`, `limits` (mm hoặc độ — **bắt buộc** cho revolute/prismatic), `maxSpeed/maxAcceleration`, `mimic{jointId, multiplier, offset}`.
- **actions** (data-driven): `moveJointTo` (target `min|max|number|param`, param `value`, `speed`), `moveJointBy`, `setSignal`, `adapter` (hành động do adapter cung cấp, vd MoveJ/MoveL). Có `params`, `cancellable`.
- Validate: ID trùng, tham chiếu part/joint/signal, vòng lặp mimic, vòng lặp cây part, limits min>max, trục 0, initialState ngoài giới hạn.
- Instance: `SceneObject.device{definitionId, jointValues, robotJoints, toolOffset}` — trạng thái độc lập từng instance (test: `device.test.ts`).
- Chưa hỗ trợ: cơ cấu liên kết kín tổng quát (chỉ mimic tuyến tính), collision geometry thực thi.
