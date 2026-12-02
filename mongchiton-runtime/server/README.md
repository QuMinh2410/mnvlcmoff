# Server

Chạy từ thư mục dự án bằng `npm start`; kiểm tra bằng `npm test`.

```text
server/
├── index.cjs          # Điểm khởi động cố định
├── src/
│   ├── app.cjs        # HTTP, WebSocket và vòng đời server
│   ├── gameplay/     # Combat, thuộc tính, kỹ năng và auto
│   ├── world/        # Bản đồ và vùng nhìn thấy
│   ├── network/      # Mã hóa gói tin và giới hạn lưu lượng
│   ├── auth/         # Tài khoản, portal /lapi, giới hạn đăng nhập
│   ├── combat/       # Hiệu ứng, kỹ năng, mục tiêu, thời gian hồi
│   ├── movement/     # Nhảy
│   ├── map/          # Va chạm địa hình (VMAP)
│   ├── session/      # Phiên đăng nhập
│   ├── database/     # MySQL
│   ├── cache/        # Redis
│   ├── persistence/  # Lưu trạng thái
│   ├── monitoring/   # Health và số liệu vận hành
│   └── config/       # Đọc cấu hình môi trường
├── data/             # Danh mục kỹ năng, thú cưỡi, kinh mạch, nhiệm vụ, đồ VIP
├── config/           # Khóa tài nguyên client và cấu hình hiệu ứng kỹ năng (có trong Git)
├── storage/          # Trạng thái JSON dự phòng và backups (có trong Git; chỉ file .sql bị bỏ qua)
├── public/           # Trang đăng ký /dang-ky/
├── migrations/       # Cấu trúc cơ sở dữ liệu
├── scripts/          # Migrate, import, backup, đặt mật khẩu, VIP, giải mã dữ liệu client
└── tests/            # Test đơn vị và tích hợp
```

> Lưu ý: các script `capture-*.cjs`, `smoke-*.cjs`, `download-missing-terrain.cjs` và `report-world-coverage.cjs` nhắc tới bên dưới **không có trong repo này**. Thư mục `scripts/` chỉ có `migrate`, `import-state`, `backup-state`, `set-password`, `make-vip` và `client-data`.

`config/resources.json` chứa khóa tài nguyên. `storage/state.json` là đường dẫn mặc định khi chạy bằng JSON; `storage/backups/` giữ các bản sao trước đây. Có thể chỉ định file khác bằng `STATE_FILE`. Khi có `MYSQL_URL`, dữ liệu nhân vật vẫn được đọc/ghi qua MySQL; việc sắp xếp thư mục không đổi cơ sở dữ liệu.


Quái dùng dữ liệu đã quan sát từ bản gốc tại `resolved-data/original-monsters.json`:
tên, cfgId (ảnh mục tiêu/loại quái), model (mid), cấp, HP và tọa độ quan sát.
Chỉ sinh trên ô đi được; giới hạn số lượng mỗi loại theo danh sách bãi gốc ở
`original-monster-spots.json`, loại tọa độ trùng do quái di chuyển/hồi sinh.
Map chưa có thông tin gốc không được thay bằng quái hoặc model NPC tự đặt.
Bãi có trong danh sách gốc nhưng thiếu tọa độ quan sát được bổ sung bằng đúng
cfgId/tên/cấp/model đã xác minh trên bản gốc; vị trí được chọn trên vùng đi được
nối với lối vào, tránh NPC/cổng và đánh dấu local-walkable. Model chưa xác minh
không được thay bằng model khác. Mộc Nhân chỉ mở cho kiểm thử bằng TRAINING_DUMMY=1. Vệ binh gốc không cho
EXP/đồng. EXP, tiền đồng, hồi sinh 5 giây và tiến trình cấp vẫn là công thức local,
chưa có bảng thưởng gốc. Có thể bổ sung map bằng `scripts/capture-original-monsters.cjs`
với ORIGINAL_CDP_URL trỏ tới trình duyệt đã đăng nhập bản gốc.

Quái hồi sinh bằng gói xuất hiện đầy đủ (leave/enter AOI), vì client gốc xóa
xác sau 3 giây và bỏ qua gói Revive khi entity đã mất. Cast/auto chỉ nhận mục
tiêu đang sống và nằm trong tập entity đã đồng bộ cho người chơi. Kiểm tra
hai vòng chết/hồi sinh với `STAGING_URL=... node scripts/smoke-monster-respawn.cjs`.

Liên trảm PVE dùng gói S.PveCombo (2380) của client gốc: mỗi quái có thưởng
bị hạ tăng 1 cho người kết liễu, gồm đánh thường, auto và độc; xác đã chết
không tăng lại. Cửa sổ nối chuỗi local là 10 giây từ mạng gần nhất. Hết giờ,
đổi map, tử vong hoặc đăng nhập lại sẽ xóa chuỗi và giao diện. Kỷ lục lưu ở
pveBestCombo của nhân vật. Chưa áp dụng thưởng/chỉ số theo mốc liên trảm.

Địa hình đã có cho toàn bộ 144 scene (kể cả các scene dùng chung pathName),
được tải qua bộ giải mã tài nguyên của client và kiểm tra header VMAP/kích thước.
Chạy `node scripts/download-missing-terrain.cjs` để tải phần thiếu và
`node scripts/report-world-coverage.cjs` để cập nhật báo cáo chi tiết ở
`resolved-data/world-coverage.json`. Số map có địa hình và số map đã ghi nhận
quái là hai chỉ số riêng; không mặc định cho quái xuất hiện ở thành/nội thất.

Nguồn bổ sung `play.volamcm.com` (bản e40fe908): 1.327 model và bãi quái của
84 map, trong đó 82 map tương ứng bộ 144 scene hiện tại. Dữ liệu sạch ở
`resolved-data/volamcm/`; không chứa tài khoản/token. Model, tên, HP và điểm
bãi lấy từ bảng đã tải bởi client. Giữ các quái đã quan sát trực tiếp trước đó;
bãi còn thiếu tạo nhóm local quanh điểm gốc (quái thường 4 con, boss 1 con),
chỉ đặt trên ô đi được. Cấp ưu tiên dữ liệu đã ghi nhận, tiếp đến dải cấp map;
instance chưa có grade dùng cấp vào map hoặc 0 (không bịa grade). Mật độ,
EXP/đồng và hồi sinh vẫn là quy tắc local, chưa phải bản sao logic phó bản.

`scripts/capture-volamcm-reference.cjs` xuất lại ba bảng từ trình duyệt đã vào
game qua ORIGINAL_CDP_URL. `scripts/smoke-new-map.cjs` nhận SMOKE_SCENE và
kiểm tra model của toàn bộ quái đang dùng; `reference-packs.test.cjs` kiểm tra
cả 187 điểm bãi thuộc 82 map local.
