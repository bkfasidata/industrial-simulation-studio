# Nhập model 3D
Hỗ trợ: **GLB, GLTF (nhúng), STL, OBJ**. Kéo-thả hoặc nút “Nhập model”. File được *parse thử* trước khi nhận; lỗi → thông báo + không đổi dự án.
- Đơn vị/trục: glTF = mét & Y-up; STL/OBJ = mm & Z-up (lưu ở `AssetRef.sourceUnit/upAxis`, chuẩn hóa khi tạo template).
- Bounding box tính sau chuẩn hóa (mm) và lưu vào asset.
- Nhiều instance dùng chung geometry/material (clone nông).
- Asset thiếu (không có bytes trong IndexedDB): hiển thị khung đỏ thay thế + cảnh báo trong Console, dự án vẫn mở.
- Export dự án = file `.issproj` (zip: `project.json` + `assets/<id>`), mở được trên máy khác.
**Chưa hỗ trợ:** STEP/IGES (cần adapter OpenCascade — Phase 2), glTF có file ngoài (dùng GLB), nhập URDF qua UI (URDF MG400 có sẵn), thumbnail tự động, thay model giữ cấu hình (trường `version` đã có, chưa có UI).
