# VLCM-Offline

Server tự dựng cho client H5 **Mộng Chí Tôn**. Client web gốc được giữ nguyên, còn backend Node.js viết lại mọi thứ game cần từ server: cổng đăng nhập, HTTP API, phục vụ file tĩnh/CDN, giao thức WebSocket nhị phân và gameplay.

## Chạy nhanh

Không cần cài gì trước, kể cả Node.js. Script tự lo hết rồi mở trình duyệt vào game.

### Bước 1: Tải mã nguồn (chỉ làm một lần)

```bash
git clone https://github.com/zhaduchanhzz/Vo-lam-chi-mong-Offline.git
cd Vo-lam-chi-mong-Offline
```

Hai lệnh này chạy được trên Windows (PowerShell, CMD), Linux và macOS. Không có git thì tải ZIP từ GitHub (**Code → Download ZIP**), giải nén rồi mở thư mục vừa giải nén.

### Bước 2: Chạy game (mỗi lần chơi)

Trong thư mục mã nguồn:

**Windows** (PowerShell hoặc CMD):

```powershell
.\run.bat
```

Hoặc bấm đúp vào file `run.bat`.

**Linux / macOS:**

```bash
./run.sh
```

Lần sau chơi tiếp chỉ cần làm bước 2.

Khi server lên, màn hình in ra:

```
[vlcm] Đăng ký:   http://localhost:3100/dang-ky/
[vlcm] Đăng nhập: http://localhost:3100/
[vlcm] Quản trị:  http://localhost:3100/admin/  (không cần mã trên máy này)
[vlcm] Nhấn Ctrl+C để dừng.
```

| Địa chỉ | Dùng để |
|---|---|
| `http://localhost:3100/dang-ky/` | Đăng ký tài khoản (tên 4–32 ký tự `a-z 0-9 _`, mật khẩu từ 6 ký tự) |
| `http://localhost:3100/` | Đăng nhập, chọn server rồi vào game |
| `http://localhost:3100/admin/` | Trang quản trị nhân vật: cấp, tiền, điểm tiềm năng, ngoại hình, vật phẩm và vật phẩm nâng cấp, mặc nguyên bộ trang bị, kỹ năng (phái / Giang Hồ / khác), thú cưỡi kèm trang bị và ảo hóa, kinh mạch, rèn luyện, 14 danh hiệu, **thành tựu** (mở khóa tất cả / trao từng mã), nhiệm vụ (giao, hoàn thành, **hoàn thành tất cả / hoàn thành chuỗi**), bang hội, buff, tài khoản (khoá, tạo/xoá nhân vật), gói VIP. Không cần mã khi chạy bằng `run` trên máy mình |

Dừng server bằng **Ctrl+C**. Lần chạy sau dùng lại đúng lệnh `run.bat` / `./run.sh`, nhân vật vẫn còn.

### Script làm những gì

1. **Node.js:** dùng Node.js có sẵn nếu từ bản 20 trở lên. Nếu không có, tải Node.js 24.x mới nhất từ nodejs.org vào `.runtime/`, kiểm tra SHA-256 rồi dùng. Không cần quyền admin và không đổi gì trên hệ thống.
2. **Thư viện:** chạy `npm ci` ở lần đầu, và chỉ chạy lại khi `package-lock.json` thay đổi.
3. **Dữ liệu:** lưu nhân vật vào `.local/state.json`. Không dùng MySQL hay Redis và không đụng tới `server/storage/state.json` trong repo. Không cần cấu hình database, Redis hay nginx.
4. **Trình duyệt:** tự mở khi server đã sẵn sàng.
5. **Admin:** bật trang `/admin/` không cần mã (`ADMIN_LOCAL=1`). Trang chỉ nhận truy cập từ chính máy này. Chi tiết ở [Admin panel](mongchiton-runtime/README.md#admin-panel).

Bản client trong repo đã có đủ file đồ hoạ (khoảng 680 MB: bản đồ, nhân vật, hiệu ứng, nhạc, giao diện). Lần chạy đầu chỉ cần internet để tải Node.js và các gói npm; sau đó game chạy hoàn toàn offline. Thêm `-Offline` / `--offline` nếu muốn chắc chắn server không bao giờ gọi ra CDN gốc.

### Tuỳ chọn

Thêm vào sau lệnh chạy, ví dụ `.\run.bat -Port 3200 -OpenLogin` hoặc `./run.sh --port 3200 --open-login`.

| Windows | Linux / macOS | Tác dụng |
|---|---|---|
| `-Port 3200` | `--port 3200` | Chạy ở cổng khác (khi cổng 3100 đã bị dùng) |
| `-OpenLogin` | `--open-login` | Bỏ qua tài khoản: vào thẳng `/choi/`, gõ tên bất kỳ là chơi |
| `-NoBrowser` | `--no-browser` | Không tự mở trình duyệt |
| `-Reset` | `--reset` | Xoá dữ liệu game local rồi chạy lại từ đầu |
| `-Test` | `--test` | Chạy bộ test thay vì chạy server |
| `-PortableNode` | `--portable-node` | Dùng Node.js tải về kể cả khi máy đã có Node.js |
| `-Offline` | `--offline` | Không tải gì từ CDN gốc; file thiếu trả 404 (`OFFLINE=1`) |

### Gặp lỗi

- **`Cổng 3100 đang bị chiếm`:** cổng đang bị chương trình khác dùng, có thể là một server cũ chưa tắt. Tắt nó đi, hoặc chạy với `-Port 3200` / `--port 3200`.
- **`./run.sh: Permission denied`:** chạy `bash run.sh`, hoặc `chmod +x run.sh` một lần.
- **Linux báo `Cần curl hoặc wget để tải Node.js`:** máy chưa có Node.js và cũng không có công cụ để tải. Cài một trong hai, ví dụ `sudo apt install curl`.
- **Muốn làm lại từ đầu:** xoá thư mục `.local/` (dữ liệu game) và `.runtime/` (Node.js tải về). Cả hai đã nằm trong `.gitignore`.

## Gameplay đã có

- Di chuyển (server kiểm tra va chạm từng bước), nhiều người cùng thấy nhau, cổng dịch chuyển, chat.
- Đánh quái với kỹ năng và buff/debuff, AI quái, chết và hồi sinh, lên cấp tới 200, treo máy.
- **PK** theo chế độ Hòa bình / Tổ đội / Bang hội / Toàn thể, chỉ ở bản đồ cho phép PK; danh sách kẻ thù.
- **Quái rơi đồ** xuống đất: bảo vệ 30 giây cho người hạ quái và tổ đội, tự nhặt theo cấu hình treo máy.
- **Giao dịch** giữa người chơi, **thư** (Phi Cáp Truyền Thư), **quầy bày bán** và chợ.
- **PK nâng cao:** báo thù, ám sát, tỷ võ 1v1, bùa bang mở PK, chế độ PK khoá theo map; độc trừ máu theo thời gian cả trên người chơi.
- **16 phó bản** riêng cho từng người hoặc tổ đội: Thiên Quan 13 tầng, 12 phó bản boss, Doanh Trại 20 tầng, Mê Cung 16 tầng, Tàng Kinh Các 10 tầng. Tầng thiếu dữ liệu quái được lấp bằng quái thật mượn từ tầng trước (đánh dấu local); cổng chỉ mở khi diệt hết quái. Vào qua NPC Truyền Tống ở Tương Dương; có bảng boss thế giới.
- **Nhiệm vụ:** trọn bộ **507 nhiệm vụ gốc** của nhà phát hành (bảng chính thức) — 438 nhiệm vụ gắn quái sinh ngoài field, 69 nhiệm vụ còn lại nhắm quái elite/phó bản được sinh riêng khi nhận nhiệm vụ (model/HP thật, chỉ vị trí là local) nên **cả 507 đều hoàn thành được**. Kèm 28 nhiệm vụ chính + 6 nhiệm vụ hằng ngày tự viết (`source: "local"`).
- **Thành tựu & danh hiệu:** hệ Thành tựu 5 nhóm (đăng nhập/online, hướng dẫn, cấp & tu luyện, nâng cấp trang bị/thú, PvP) — cộng điểm thành tựu, trao danh hiệu và vật phẩm thưởng; dùng chung bảng với hệ danh hiệu trên đầu.
- **Công pháp** đủ 3 tab (Độc Cô Cửu Kiếm, Dịch Cân Kinh, Giáng Long Thập Bát Chưởng); **Binh khí** (Ám khí, Cung, Ống Tiêu); **Hộ Phù**, **Yến tiệc**, **Bùa May Mắn**.
- **Rèn trang bị:** cường hóa (+15), khảm ngọc, tẩy luyện dòng thuộc tính, thiên sinh, thăng cấp — chỉ số cộng thật vào chiến đấu; cấp càng cao càng khó.
- **Chơi một mình:** đấu trường có bot, kết hôn/sư đồ/kết bạn với nhân vật offline hoặc nhân vật thay thế.
- **Lời thoại quái** trên mọi map (`server/data/mobtalk-extra.json` chỉnh được).
- **Bản H5 mới `29ee050459b0`:** thêm 15 bản đồ và 7 chức năng (Hiệu ứng bay, Đổi phái, Hồn Hoàn, Lục Long, Thiên Phú, Bàn Quay, Vạn Bảo) — đều không đổi giao thức, client đang dùng vẫn là `7c1bebf98598`.
- Mọi chức năng từng khoá sau nhiệm vụ (Ám khí, Công pháp, ...) đều đã mở; chỉ còn giới hạn theo cấp.
- Túi đồ, trang bị (hiện cung/tiêu lên lưng), cửa hàng, mall, thú cưỡi, kinh mạch, bang hội, tổ đội, bạn bè, xếp hạng, danh hiệu, ngồi thiền, khinh công, liên trảm, Đan Điền, Cảnh giới, Hoa Sơn Luận Kiếm, kết hôn, danh vọng, Đồ Đằng.

Còn thiếu (cần bảng dữ liệu của server gốc, không có trong client): mã hình cho phần lớn trang bị và thú cưỡi, bảng rơi đồ và cân bằng kỹ năng gốc. Danh mục 4.526 vật phẩm/trang bị và trọn bộ 507 nhiệm vụ đã có (dữ liệu nhà phát hành). Phần tự đặt đều ghi rõ là local.

## Cấu trúc repo

Toàn bộ mã nằm trong [`mongchiton-runtime/`](mongchiton-runtime/):

| Đường dẫn | Nội dung |
|---|---|
| [`server/`](mongchiton-runtime/server/) | Backend Node.js (CommonJS, không cần build): HTTP + WebSocket, gameplay, đăng nhập, lưu trữ, test |
| [`client/`](mongchiton-runtime/client/) | Client web gốc và file CDN, phục vụ nguyên trạng (không sửa) |
| [`resolved-data/`](mongchiton-runtime/resolved-data/) | Dữ liệu thế giới lấy từ game gốc: bản đồ, địa hình, quái, điểm xuất hiện, nhiệm vụ, cửa hàng, thú cưỡi |
| [`deploy/`](mongchiton-runtime/deploy/) | Triển khai production: systemd unit, cấu hình MySQL / Redis / nginx, `setup-stack.sh` |
| [`docs/ARCHITECTURE.md`](mongchiton-runtime/docs/ARCHITECTURE.md) | Kiến trúc và vận hành |

`run.bat` / `run.sh` chỉ dùng để chạy trên máy cá nhân. Chúng **không** chạy `deploy/setup-stack.sh` và không cài MySQL, Redis hay nginx. Cách dựng server production có trong [`mongchiton-runtime/README.md`](mongchiton-runtime/README.md#production-stack).

## Chạy thủ công (không dùng script)

Cần Node.js 20 trở lên:

```bash
cd mongchiton-runtime
npm ci
OPEN_LOGIN=1 npm start        # http://127.0.0.1:3100/choi/  (vào bằng tên, không cần tài khoản)
npm test                      # 574 test (node:test)
```

Không có `OPEN_LOGIN=1` thì người chơi đăng ký ở `/dang-ky/` và đăng nhập bằng mật khẩu ở `/`. Khi chạy thủ công như trên, dữ liệu được ghi vào `server/storage/state.json` của repo. Muốn tách riêng thì đặt `STATE_FILE`, giống cách script làm.

## Tài liệu

- [`mongchiton-runtime/README.md`](mongchiton-runtime/README.md): cài đặt, hệ thống production, tài khoản và đăng nhập, trang admin, các script, lưu ý bảo mật, changelog (tiếng Việt).
- [`mongchiton-runtime/docs/ARCHITECTURE.md`](mongchiton-runtime/docs/ARCHITECTURE.md): tầng HTTP, giao thức, mã gói tin, gameplay, lưu trữ.
- [`mongchiton-runtime/server/README.md`](mongchiton-runtime/server/README.md): bố cục server và quy tắc dữ liệu quái.
- [`mongchiton-runtime/CLAUDE.md`](mongchiton-runtime/CLAUDE.md): quy ước khi sửa code (tiếng Anh).

## Ghi chú

- **Repo này công khai.** Repo có chứa khoá tài nguyên của client (`server/config/resources.json`), vì server cần nó lúc đăng nhập. Bản lưu nhân vật trong `server/storage/` không còn được đưa vào git từ 2026-12-04, nhưng các bản cũ vẫn nằm trong lịch sử git. Mật khẩu MySQL/Redis của production chỉ nằm trong `/etc/mongchiton.env` trên server, không có trong git.
- `node_modules/`, `.runtime/`, `.local/`, `mongchiton-runtime.zip`, mọi file trong `server/storage/` và `.claude/worktrees/` không được đưa vào git.
- Đã thử từ máy trắng trên Windows 11 (`run.bat`) và Ubuntu 24.04 chưa cài Node.js (`run.sh`). Trên cả hai: đăng ký → đăng nhập portal → vào game → tạo nhân vật đều chạy và được lưu vào `.local/state.json`.
