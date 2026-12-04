# Mộng Chí Tôn — runtime local

Server tự dựng cho client H5 Mộng Chí Tôn (bản build `7c1bebf98598`). Gồm ba phần:

| Thư mục | Nội dung |
|---|---|
| `server/` | Backend Node.js: HTTP API, phục vụ file tĩnh/CDN, giao thức WebSocket nhị phân, gameplay |
| `client/` | Bản sao client web gốc, phục vụ nguyên trạng (không sửa) |
| `resolved-data/` | Dữ liệu thế giới mà server cần: scene, địa hình, quái, bãi quái, nhiệm vụ, mall, thú cưỡi |

Kiến trúc và chi tiết bên trong: xem [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (tiếng Việt) và [`server/README.md`](server/README.md) (tiếng Việt).

## Yêu cầu

- **Linux, macOS hoặc Windows.** `deploy/setup-stack.sh` viết cho Ubuntu 22.04. Muốn chạy trên máy cá nhân với hệ nào cũng được thì ở gốc repo có `run.sh` và `run.bat`, lo từ con số không tới lúc server lên (xem `README.md` ở gốc repo). Trên Windows, một test (`multiplayer.test.cjs`) bị bỏ qua vì cần `SIGTERM` của POSIX.
- **Node.js 20 trở lên.** `redis` và `@redis/*` khai báo `engines: >=20`. Gói `nodejs` sẵn có của Ubuntu 22.04 (v12) quá cũ. Một cách lấy Node 24 LTS là dùng apt repository của NodeSource:

  ```bash
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
    | sudo gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main" \
    | sudo tee /etc/apt/sources.list.d/nodesource.list
  sudo apt-get update && sudo apt-get install -y nodejs
  ```

- **MySQL 8, Redis 6, nginx** (gói của Ubuntu). Không cái nào là bắt buộc hẳn: thiếu MySQL và Redis thì server lùi về dùng một file state JSON và session trong bộ nhớ. Với production, `deploy/setup-stack.sh` dựng cả ba (xem bên dưới).

## Cài đặt và chạy trên máy

```bash
npm ci
npm start                                   # http://127.0.0.1:3100/choi/
```

Bản client trong `client/` đã có đủ tài nguyên để chơi offline. `OFFLINE=1` tắt hẳn việc tải file thiếu từ CDN gốc (file thiếu trả 404 và log `MISS`). `node server/scripts/fetch-assets.cjs --verify` liệt kê những gì còn thiếu so với danh sách client có thể yêu cầu.

Người chơi đăng ký ở `/dang-ky/` rồi đăng nhập bằng mật khẩu qua portal ở `/` (xem [Tài khoản và đăng nhập](#accounts-and-login)). Để thử nghiệm trên máy, `OPEN_LOGIN=1` trả lại kiểu đăng nhập chỉ cần tên trong dev lobby của game.

Không có `MYSQL_URL` thì dữ liệu game được lưu vào `server/storage/state.json`. Muốn chạy một instance riêng không đụng tới file đó:

```bash
PORT=32180 STATE_FILE=/tmp/mct-staging.json node server/index.cjs
```

Danh sách biến môi trường nằm trong `.env.example`. Không có gì tự nạp chúng, nên phải tự export, hoặc đặt vào `/etc/mongchiton.env` cho service đọc.

<a id="production-stack"></a>

## Hệ thống production

```
Internet ──:80──▶ nginx ──▶ 127.0.0.1:3100 game server (systemd: mongchiton)
                                   ├──▶ 127.0.0.1:3306 MySQL  (nhân vật, nguồn chuẩn)
                                   └──▶ 127.0.0.1:6379 Redis  (session đăng nhập, db 1)
```

- **Cổng vào công khai:** nginx ở cổng 80 phục vụ portal đăng nhập ở `/`, trang đăng ký ở `/dang-ky/` và game ở `/choi/`. MySQL, Redis và game server chỉ bind vào loopback, nên từ bên ngoài chỉ cần với tới được SSH (22) và nginx (80).
- **`/healthz`** bị nginx giới hạn chỉ cho localhost. Kiểm tra bằng `curl http://127.0.0.1/healthz`.
- **Nhân vật nằm trong MySQL** (`mongchiton.characters`, mỗi role một tài liệu JSON). `server/storage/state.json` không còn được ghi nữa; file đó chỉ giữ lại như bản chụp trước khi chuyển sang MySQL, sửa nó không có tác dụng gì. Sao lưu bằng `MYSQL_URL=... BACKUP_STATE_FILE=/path/new.json node server/scripts/backup-state.cjs`.
- **Khoá bí mật không nằm trong git.** Mật khẩu MySQL và Redis sinh tự động nằm ở `/etc/mongchiton.env` (quyền 0600, do service đọc) và `/etc/redis/mongchiton-secret.conf` (`requirepass`). `deploy/mongchiton.env.example` là file mẫu.

### Dựng hệ thống (`deploy/`)

| File | Cài vào | Mục đích |
|---|---|---|
| `setup-stack.sh` | — | Dựng hệ thống theo kiểu idempotent: cài các gói, sinh khoá bí mật một lần, áp các cấu hình, tạo DB và user, chạy migration, nạp state JSON một lần (chỉ khi DB còn trống, có sao lưu vào `server/storage/backups/`), cài service và site nginx, rồi làm mới `mysql/schema.sql` |
| `mongchiton.service` | `/etc/systemd/system/` | Unit của game server (chạy trong sandbox; khởi động sau MySQL và Redis) |
| `mongchiton.env.example` | `/etc/mongchiton.env` | File mẫu biến môi trường (`PORT`, `MYSQL_URL`, `REDIS_URL`, ...) |
| `mysql/mongchiton.cnf` | `/etc/mysql/mysql.conf.d/zz-mongchiton.cnf` | Bind loopback, tắt X Protocol, utf8mb4, kích thước bộ đệm |
| `mysql/create-database.sql` | — | Database `mongchiton` và user `mongchiton@localhost` với quyền tối thiểu (mật khẩu được thay vào lúc chạy) |
| `mysql/schema.sql` | — | Bản dump tham chiếu của schema đang chạy. Nguồn chuẩn là `server/migrations/*.sql` |
| `redis/mongchiton.conf` | `/etc/redis/mongchiton.conf` (được include từ `redis.conf`) | Bind loopback, giới hạn 128 MB với chính sách xoá `volatile-ttl`, mật khẩu nạp qua một include |
| `nginx/mongchiton.conf` | `/etc/nginx/sites-available/mongchiton` (site mặc định) | Reverse proxy cho HTTP và WebSocket `/ws`, giới hạn body 64 KiB, gzip, `/healthz` chỉ cho localhost |

```bash
sudo deploy/setup-stack.sh   # chạy lại bao nhiêu lần cũng được sau khi sửa bất kỳ file nào trong deploy/
```

Mỗi thay đổi schema mới đi vào một file `server/migrations/NNN_*.sql` mới. Sau đó chạy `set -a; . /etc/mongchiton.env; set +a; npm run db:migrate`, hoặc đơn giản là chạy lại `setup-stack.sh`.

<a id="accounts-and-login"></a>

## Tài khoản và đăng nhập

Client đi kèm đã có sẵn trọn bộ luồng portal của nhà phát hành. Nó chỉ thiếu một server trả lời, và `server/src/auth/` giờ làm việc đó:

```
/dang-ky/ ──POST /lapi/register──▶ tài khoản (MySQL `accounts`, hash scrypt)
/  (portal) ─POST /lapi/login {account,password}──▶ session portal (32 hex)
            ─GET /lapi/servers ─POST /lapi/ticket──▶ ticket dùng một lần v1.… (2 phút)
/choi/#t=… ─POST /lapi/resolve─POST /api/login {ticket}──▶ token game (48 hex) ─▶ WebSocket
```

- **Các endpoint:** `/lapi/register`, `/lapi/login` (bằng mật khẩu, hoặc bằng token ghi nhớ 64 hex có hiệu lực 30 ngày), `/lapi/forget`, `/lapi/servers`, `/lapi/ticket`, `/lapi/resolve`, `/lapi/wallet` (đã tắt), `/lapi/logout`. Tên field và định dạng token lấy theo client đã bị làm rối (`chunk-NP2TEURA` / `chunk-7L5GGQ6D`); các comment trong `server/src/auth/portal.cjs` dẫn lại chúng.
- **`/api/login` chỉ nhận ticket.** Đăng nhập chỉ bằng tên bị từ chối, trừ khi đặt `OPEN_LOGIN=1` — cờ mà các test có spawn server dùng.
- **Tên tài khoản** dài 4–32 ký tự `[a-z0-9_]`, được chuẩn hoá về chữ thường. Mật khẩu dài 6–128 ký tự và không được chứa tên tài khoản.
- **Tên đã có nhân vật thì không đăng ký được**, ví dụ những tài khoản có nhân vật được tạo từ trước khi chức năng đăng ký ra đời. Hãy đặt mật khẩu cho tài khoản đó bằng `set-password.cjs` (hoặc từ trang admin):

  ```bash
  set -a; . /etc/mongchiton.env; set +a
  read -rs PW && printf %s "$PW" | node server/scripts/set-password.cjs <account>   # --allow-weak bỏ qua luật 6 ký tự
  ```

- **Giới hạn tần suất** (trong bộ nhớ, theo từng process): 10 lần đăng nhập sai cho mỗi cặp tài khoản+IP và 60 lần cho mỗi IP trong 15 phút, sau đó trả HTTP 429 kèm `Retry-After`. Đăng ký bị giới hạn 5 lần mỗi IP mỗi giờ. IP của client lấy từ `X-Real-IP` của nginx, và chỉ được tin khi request đến từ loopback.
- **Token nằm ở đâu:** session portal, đăng nhập được ghi nhớ và ticket được lưu trong Redis dưới tiền tố `mct:portal:`, `mct:remember:` và `mct:ticket:` (key là SHA-256 của token), hoặc lưu trong bộ nhớ khi không cấu hình Redis.
- **URL tuyệt đối:** client chỉ đi theo URL tuyệt đối của portal và của game, nên `vlcm.client.json` (`portal`) và các mục server trong portal (`page`, `http`) được dựng từ header `Host` và `X-Forwarded-Proto` của request.
- **Nút đăng ký:** nút "Đăng ký" có sẵn trong portal trỏ về trang của nhà phát hành. Server thay đúng chuỗi đó trong bảng chuỗi đã bị làm rối (`server/src/auth/client-strings.cjs`) thành `/dang-ky/` ngay khi phục vụ file JS. Các file trong `client/` không bị sửa.

## Script

Mọi script đều nằm trong `server/scripts/`. `migrate`, `import-state` và `backup-state` cần `MYSQL_URL`. `set-password` và `make-vip` dùng MySQL khi có `MYSQL_URL`, còn không thì dùng file state JSON (`STATE_FILE`). Trên máy production, export `/etc/mongchiton.env` trước đã.

| Script | Mục đích |
|---|---|
| `migrate.cjs` (`npm run db:migrate`) | Áp dụng `server/migrations/*.sql` theo thứ tự, ghi lại trong `schema_migrations` |
| `import-state.cjs` (`npm run db:import`) | Sao một file state JSON vào MySQL (chạy thử nếu không có `--apply`) |
| `backup-state.cjs` | Xuất nhân vật ra một file JSON (`BACKUP_STATE_FILE`) |
| `set-password.cjs <account>` | Đặt mật khẩu cho một tài khoản, đọc từ stdin (`--allow-weak` bỏ qua các luật) |
| `make-vip.cjs <account-or-name>` | Cấp cho một nhân vật gói VIP của admin (xem bên dưới) |
| `client-data.cjs [table.json]` | Giải mã các bảng dữ liệu `.vres` của client ra `resolved-data/client-data/` |
| `fetch-assets.cjs [--dry-run\|--verify\|--only=<loại>]` | Liệt kê mọi tài nguyên bản client này có thể yêu cầu (bản đồ, avatar, nhạc, art, icon, UI, bảng dữ liệu) và tải phần còn thiếu từ CDN gốc về `client/`. Tối đa 6 kết nối, tải tiếp được. File CDN không có ghi ở `resolved-data/cdn-absent.json` |
| `decode-chunk.cjs <chunk.js> [n]` | Giải mã bảng chuỗi của một chunk client đã bị làm rối, in ra JSON chỉ số → chuỗi (xem [`docs/CLIENT-CHUNKS.md`](docs/CLIENT-CHUNKS.md)) |

<a id="admin-panel"></a>

## Trang admin

`/admin/` là trình sửa nhân vật dành cho người vận hành (`server/src/admin/`, trang `server/public/admin.html`). Với bất kỳ nhân vật nào, nó có thể:

- đặt tên, cấp (điểm tiềm năng được tính lại: 10 điểm ở cấp 1, mỗi cấp thêm 5), kinh nghiệm, điểm tiềm năng chưa dùng, Đồng, TPoint, TPoint bị khoá, Chân khí và số trang túi; hoàn lại toàn bộ điểm đã cộng;
- thêm vật phẩm vào túi hoặc mặc trang bị trực tiếp (món đang mặc chuyển vào túi), xoá vật phẩm hoặc một phần của chồng; mặc liền cả bộ Chí Tôn 14 ô cho nhân vật, hoặc tháo toàn bộ trang bị đang mặc vào túi. Bảng chọn liệt kê toàn bộ danh mục vật phẩm của server, lọc theo trang bị nhân vật, trang bị thú cưỡi, nguyên liệu nâng cấp hoặc tất cả phần còn lại;
- nhồi vào túi mọi nguyên liệu nâng cấp mà server thực sự tiêu thụ, dành cho người chơi muốn tự tay nâng cấp. Danh sách này suy ra từ chính các config đang chạy (`meridian.json`, `mount-rules.json` và các id mà `inventory.cjs`, `guild.cjs` và `jump-appearance.cjs` đọc), nên không thể lệch khỏi những gì gameplay chấp nhận;
- học kỹ năng ở một cấp chọn trước, học hết một lượt hoặc học theo từng nhóm. Các nhóm lấy đúng theo cửa sổ kỹ năng của game: phái (tab 1, 门派绝学), Giang Hồ (tab 2, 江湖绝学) và khác (tab 3, 4, 9, 13, 14, 其他绝学). Phu thê (tab 5) là nhóm thứ tư được để riêng, vì các kỹ năng đó cần có bạn đời mà server local không có dữ liệu, nên vẫn không dùng được; "học tất cả" chỉ gồm ba nhóm đầu. Cũng có thể đặt hoặc xoá từng kỹ năng lẻ;
- thêm thú cưỡi (có thể cho trưởng thành hẳn) hoặc xoá đi (trang bị của thú trở về túi); nuôi một thú hoặc cả chuồng lên mức trần của luật trưởng thành local; nới chuồng tối đa 10 ô; gắn hoặc tháo trang bị thú từng món, hoặc cả bộ thú cưỡi Chí Tôn 4 ô, không cần qua cửa sổ thú cưỡi trong game;
- khai mở toàn bộ kinh mạch (cả hai tầng, đủ tám Khí Hải, Long Châu và Hộ Thể) hoặc xoá hết; đặt thức rèn luyện Dịch Cân Kinh — trường rèn luyện duy nhất mà gameplay đọc (kỹ năng 90001 Dịch Cân Hoạt Huyết: thức 6 → miễn thương 1 giây, thức 12 → 8 giây). Thức nhận vào bị chặn trong khoảng 6–12, đúng dải đã quan sát được thời lượng;
- quản lý danh hiệu: cấp bất kỳ danh hiệu nào cho nhân vật hoặc thu lại, ẩn hoặc hiện từng danh hiệu đang có trên đầu, và tắt hẳn phần hiển thị trên đầu. "Võ Lâm Chí Tôn" dùng `role.vipTitle`, đúng cờ mà `make-vip.cjs` vẫn đặt; hai danh hiệu Top 10 được tính lại từ bảng xếp hạng đang chạy mỗi hai giây, nên khi cấp tay thì ghi vào `role.titlesGranted` — `titles.cjs` coi đó là nhân vật nắm hẳn danh hiệu;
- cộng trực tiếp bốn loại điểm tiềm năng (tên của chúng đặt theo đúng thứ mà `stats()` dùng điểm đó cho, vì tên thuộc tính gốc không có trong dữ liệu đã thu thập) và đặt kiểu đầu (10–39, đúng khoảng mà gói tin 1200 nhận) cùng giới tính;
- giao nhiệm vụ, đánh dấu hoàn thành các mục tiêu do server đếm, đánh dấu nhiệm vụ đã xong (không trả thưởng) hoặc xoá đi. Những mục tiêu được đếm từ túi hoặc từ chuồng thú vẫn là giá trị suy ra, vì `tasks.cjs` tính lại chúng;
- lập bang hội cho nhân vật (không cần cấp, không cần Đồng, không cần Bang Chủ Lệnh), cho vào một bang có sẵn, đặt chức vụ, hiệu bang và bang cống, đặt quỹ bang, thông báo bang và chế độ tự gia nhập, cho rời bang, hoặc giải tán bang. Bang hội nằm trên role của người lập bang, nên mọi thay đổi đều đi qua role đang giữ bang đó;
- chọn thú nào để cưỡi và thú nào trợ chiến, mở hết các skin ảo hóa và chọn skin khi cưỡi / khi trợ chiến;
- bật và tắt buff vật phẩm với đúng thời lượng gốc lấy từ `resolved-data/original-mall.json`, gia hạn hoặc bỏ hai Ấn Lăng Ba, và reset giới hạn mua Kỳ Trân Các trong ngày;
- cấp gói VIP (giống `make-vip.cjs`);
- dịch chuyển nhân vật, đuổi khỏi game, đặt mật khẩu cho tài khoản, khoá hoặc mở khoá tài khoản, tạo thêm một nhân vật trên tài khoản đó, hoặc xoá vĩnh viễn nhân vật này (phải gõ lại đúng tên; xoá bang chủ sáng lập thì bang hội bị giải tán).

**Tài khoản bị khoá.** Khoá sẽ ghi `locked_at` (MySQL, migration `003_account_lock.sql`) hoặc `lockedAt` (state JSON), rồi `portal.cjs` từ chối đăng nhập bằng mật khẩu, đăng nhập bằng token ghi nhớ và mọi request trên một session đang mở — đồng thời xoá session đó. Nhân vật đang online vào lúc khoá bị ngắt kết nối để không vào lại được. Tài khoản không có bản ghi mật khẩu thì vốn đã không đăng nhập được, nên khoá nó sẽ bị từ chối.

Binh khí và Chiến hồn không có thao tác admin nào, vì server không chạy cả hai hệ thống này, nên sửa gì cũng sẽ không thấy trong game. Trang admin nói rõ như vậy thay vì đưa ra một cái nút vô tác dụng. Thứ mỗi hệ còn thiếu lại khác nhau: Binh khí (Ám khí, Cung và mũi tên, Ống Tiêu) đã có dữ liệu gốc thu thập được trong `resolved-data/client-data/weapon.json` — 28 bậc Ám khí, 8 bậc Cung, 18 loại mũi tên, 28 bậc Ống Tiêu kèm kỹ năng và nguyên liệu — và chỉ còn thiếu một module server (state trên role cùng các handler gói tin). Chiến hồn có module client (`m-chien-hon-*.js`) và phần đồ hoạ riêng, nhưng chưa có bảng dữ liệu nào trong `resolved-data/`, nên phải quan sát dữ liệu của nó từ server gốc trước đã.

Các thay đổi chạy ngay trong game server, trên chính nhân vật đang sống, được lưu lại tức thì và ghi vào log dưới dạng `[admin] <ip> <action> role=<id> ...`. Nếu người chơi đang **online, mọi thay đổi vào thẳng game, không phải đăng nhập lại**: `refresh()` trong `app.cjs` gửi lại toàn bộ gói trạng thái mà client đang giữ — chỉ số, túi đồ, trang bị, kỹ năng (211/1212), kiểu đầu (1211), kinh mạch, thú cưỡi, nhiệm vụ, bang hội, Ấn Lăng Ba, ngoại hình (116) và trạng thái của mười hệ đọc từ client — bằng đúng các hàm đẩy trạng thái mà từng hệ vẫn dùng khi chính người chơi thay đổi thứ đó. Ngoại lệ duy nhất là **đổi tên**: client lưu sẵn tên nhân vật của mình và của người khác trong bộ nhớ, nên thao tác đó vẫn đưa người chơi ra (mã đóng 4000) để vào lại.

**Truy cập.** Trang admin bị tắt nếu không đặt `ADMIN_TOKEN` (từ 16 ký tự trở lên) hoặc `ADMIN_LOCAL=1`. Nó chỉ trả lời client ở loopback, vì site chạy HTTP thuần và nếu không thì token sẽ đi qua mạng dưới dạng rõ; nginx cũng chặn `/admin` và `/admin-api` từ bên ngoài. Mọi request API đều phải mang header `X-VLCM-Admin: 1` — header mà một trang ở site khác không thể tự thêm vào (CSRF). Mười lần sai token từ cùng một IP sẽ khoá IP đó 15 phút.

- **Chạy trên máy (`run.sh` / `run.bat`):** hai script này đặt `ADMIN_LOCAL=1`, nên `http://localhost:3100/admin/` mở được mà không cần token. Ở chế độ này, `Host` của request còn phải là `localhost`, `127.0.0.1` hoặc `[::1]`, điều này chặn các trang tấn công kiểu DNS rebinding. `ADMIN_LOCAL` bị bỏ qua khi có `ADMIN_REMOTE=1`; đừng bao giờ đặt nó trên server dùng chung.
- **Production:** `setup-stack.sh` thêm một `ADMIN_TOKEN` sinh tự động vào `/etc/mongchiton.env` (restart service sau lần chạy đầu). Đọc nó bằng `sudo grep ADMIN_TOKEN /etc/mongchiton.env`, mở một SSH tunnel rồi truy cập từ máy mình:

  ```bash
  ssh -L 3100:127.0.0.1:3100 <user>@<server>   # rồi mở http://localhost:3100/admin/
  ```

`ADMIN_REMOTE=1` bỏ luật chỉ-cho-loopback. Chỉ dùng khi đã có HTTPS phía trước.

## Nhân vật VIP (admin)

`server/scripts/make-vip.cjs <account-or-name>` cấp cho một nhân vật gói VIP của admin: cấp 200, toàn bộ kỹ năng của phái ở cấp 200, cả hai tầng kinh mạch và đủ Khí Hải, bộ trang bị VIP local (`server/data/vip-gear.json`, 14 ô mặc trên người cộng 4 ô trang bị thú cưỡi), năm thú cưỡi hàng đầu ở bậc 100 kèm trang bị thú VIP, danh hiệu độc quyền "Võ Lâm Chí Tôn" (`titles.cjs` id 3, cờ `role.vipTitle`), tiền và vật phẩm tiêu hao. Chỉ số VIP là cân bằng tự làm, không phải dữ liệu gốc. Khi server đang chạy, hãy dùng nút "Gói VIP" trên trang admin thay cho script. Script sửa trực tiếp vào bộ lưu trữ, mà server thì ghi lại mọi nhân vật ở mỗi lần checkpoint, nên phải tắt server trước:

```bash
systemctl stop mongchiton && (set -a; . /etc/mongchiton.env; node server/scripts/make-vip.cjs <account>); systemctl start mongchiton
```

## File dữ liệu client

Client tải 27 bảng dữ liệu (`data/*.json`) từ CDN dưới dạng file `.vres` đã mã hoá. `server/scripts/client-data.cjs` giải mã chúng ra `resolved-data/client-data/`, dùng khoá trong `server/config/resources.json` và chính cơ chế `resenc` của client (ChaCha, tên file dẫn ra từ SHA-256; chi tiết ở phần đầu script). File nào thiếu trong bản sao thì được tải từ CDN gốc rồi lưu lại.

```bash
node server/scripts/client-data.cjs              # tất cả các bảng đã biết
node server/scripts/client-data.cjs kungfu.json  # một bảng
```

Các bảng này chỉ chứa dữ liệu phía client: bảng của các hệ thống (võ công, ám khí, cung, hộ phù, kết hôn, bộ sưu tập), danh sách cửa hàng kèm mô tả vật phẩm, tooltip kỹ năng và thú cưỡi, phần hướng dẫn cho người mới, và các chuỗi hiển thị trên giao diện. Chúng **không có định nghĩa nhiệm vụ và không có danh mục vật phẩm đầy đủ**; trong game gốc, server gửi cả hai thứ đó qua socket. `world.json`, `mobs.json`, `audio.json` và `target.json` giống y bản đã có trong `resolved-data/`.

## Chạy như một service (systemd)

File unit và script cài đặt nằm trong `deploy/`:

```bash
sudo deploy/install-service.sh --start    # copy unit, daemon-reload, enable, rồi (re)start
sudo systemctl status mongchiton
sudo systemctl restart mongchiton
journalctl -u mongchiton -f
```

`deploy/mongchiton.service`:
- Chạy `node server/index.cjs` từ `/root/vlcm/mongchiton-runtime` ở cổng 3100. Nó đọc các giá trị ghi đè tuỳ chọn từ `/etc/mongchiton.env`.
- Cho 30 giây để dừng (`TimeoutStopSec=30`). Khi nhận SIGTERM, server rút dần kết nối trong tối đa 5 giây rồi ghi lần lưu cuối.
- Tự khởi động lại khi lỗi.
- Chạy bằng root, vì bản checkout nằm trong `/root` (quyền 0700). Service chạy trong sandbox (`ProtectSystem=strict`, `ProtectHome=read-only`, `NoNewPrivileges`, ...). Chỉ hai đường dẫn được phép ghi: `server/storage/` (state) và `client/cdn-mct.tepaylink.vn/h5/` (server cache vào đó những file CDN còn thiếu trên máy).
- Nếu chuyển bản checkout sang chỗ khác, ví dụ `/opt/mongchiton` với một user riêng, nhớ sửa `WorkingDirectory` và `ReadWritePaths` trong file unit.

Nếu dùng nginx, hãy proxy cả HTTP và đường dẫn WebSocket `/ws` về `127.0.0.1:3100`.

## Kiểm tra

```bash
curl http://127.0.0.1:3100/healthz     # 200 khi khoẻ; 503 khi đang rút kết nối hoặc sau một lần lưu thất bại
npm test                               # 574 test trong 92 file (node:test); các test có spawn server tự đặt OPEN_LOGIN=1
node --test server/tests/jump.test.cjs # chạy một file test
```

Các test tích hợp MySQL và Redis (`server/tests/*.integration.cjs`) không nằm trong `npm test`. Chỉ chạy chúng trên database dùng xong bỏ, tuyệt đối không chạy trên DB `mongchiton` hay Redis db 1:

```bash
MYSQL_TEST_URL=mysql://USER:PASS@127.0.0.1:3306/scratch_db REDIS_TEST_URL=redis://:PASS@127.0.0.1:6379/15 \
  node --test server/tests/mysql.integration.cjs server/tests/redis.integration.cjs
```

## MySQL (cài thủ công ở nơi khác)

`setup-stack.sh` đã làm sẵn các bước này. Đặt `MYSQL_URL` là MySQL trở thành nơi lưu trữ chuẩn, nên hãy chạy migration và nạp state JSON vào trước:

```bash
MYSQL_URL=mysql://USER:PASS@127.0.0.1:3306/mct npm run db:migrate
MYSQL_URL=... IMPORT_STATE_FILE=server/storage/state.json npm run db:import            # chạy thử
MYSQL_URL=... IMPORT_STATE_FILE=server/storage/state.json node server/scripts/import-state.cjs --apply
```

Tắt game server và sao lưu file state trước khi nạp.

## Lưu ý bảo mật

- **Đăng nhập cần mật khẩu** (từ 2026-11-30). Trước đó, ai cũng có thể đăng nhập bằng bất kỳ tên tài khoản nào. Form đăng ký không có CAPTCHA và không xác minh email, nên giới hạn tần suất theo IP là lớp phòng vệ duy nhất trước việc đăng ký hàng loạt.
- **Lưu lượng không được mã hoá.** Site chạy HTTP thuần và không có TLS, vì muốn có chứng chỉ thì phải có tên miền. Vì vậy mật khẩu đi qua mạng dưới dạng rõ cho tới khi dựng được HTTPS.
- **Firewall.** `setup-stack.sh` không cấu hình firewall. Mọi service trừ SSH và nginx đều bind vào loopback; một firewall trên máy chỉ mở cổng 22 và 80 sẽ thêm một lớp phòng vệ nữa.
- **Trang admin** chỉ vào được từ localhost (ứng dụng tự kiểm tra, cộng với luật của nginx). Token là một bearer secret: giữ nó trong `/etc/mongchiton.env`, không đặt `ADMIN_REMOTE=1` khi chưa có HTTPS, và chỉ dùng `ADMIN_LOCAL=1` trên máy của người phát triển.
- **Repo GitHub này công khai.** `server/config/resources.json` (khoá tài nguyên của client) được commit vì server cần nó. `server/storage/` không còn được track từ 2026-12-04, nhưng các bản lưu cũ vẫn còn trong lịch sử git.

## Changelog

**2026-12-04 (đợt 2): mở khoá, Công pháp, rèn trang bị, chơi một mình, bản mới, nội dung**
- **Mở khoá theo nhiệm vụ** (`gameplay/unlocks.cjs`, `src/client-patches.cjs`): server gửi danh sách chức năng S1190 với mọi chức năng từng khoá sau nhiệm vụ đã mở; Ám khí cấp ở cấp 14, cung ở cấp 60. Lớp sửa client lúc phục vụ file (đổi chữ "hoàn thành nhiệm vụ" thành yêu cầu cấp), tắt bằng `CLIENT_PATCHES=0`.
- **Công pháp:** thêm Dịch Cân Kinh (`dck.cjs`) và Giáng Long Thập Bát Chưởng (`gl18.cjs`, có ghép chiêu); sửa Độc Cô đếm nhầm ô trang bị.
- **Rèn trang bị** (`equip-upgrade.cjs`, `data/equip-upgrade.json`, luật local): cường hóa +15, khảm ngọc 5 ô, tẩy luyện (2–5 dòng), thiên sinh, thăng cấp; chỉ số cộng vào chiến đấu. `inventory.writeInstanceTail` ghi phần đuôi vật phẩm; giao dịch/thư/quầy dùng chung nên đồ đã nâng cấp hiện đúng ở đó.
- **Hộ Phù, Yến tiệc, Bùa May Mắn** (`amulet.cjs`, `feast.cjs`, `luckycard.cjs`). Bùa May Mắn đập 5 dòng cùng loại thành 6, là vật phẩm local 900031.
- **PK nâng cao** (`pvp.cjs`, `duel.cjs`, `data/pk-rules.json`): báo thù, ám sát, tỷ võ 1v1, bùa bang mở PK, map khoá chế độ PK. Sửa: độc trừ máu theo thời gian trên người chơi; đấu trường bỏ bảo vệ dưới cấp 30.
- **Chơi một mình** (`solo.cjs`, `data/solo-rules.json`): Liên Đấu lấp bot, kết hôn/sư đồ/kết bạn với nhân vật offline hoặc nhân vật thay thế.
- **Phó bản:** thêm Doanh Trại, Mê Cung, Tàng Kinh Các (16 phó bản). Tầng thiếu dữ liệu mượn quái thật từ tầng trước với mức tăng độ khó local (`borrowRamp`).
- **Nhiệm vụ:** 28 nhiệm vụ chính và 6 hằng ngày tự viết (`source: "local"`, `scripts/build-story-tasks.cjs`); sửa giao thức nhiệm vụ theo client.
- **Vật phẩm và hình:** danh mục gộp `data/item-assets.json` (`src/data/items.cjs`); bảng rơi đồ theo mốc cấp và loại quái (`data/drop-tables.json`); cung/tiêu hiện lên lưng; Bang Chủ Lệnh (1209) bán ở tiệm tạp hóa.
- **Tài nguyên:** rà toàn bộ hoạt ảnh (`scripts/asset-sources.cjs`), mirror ~1,2 GB, `--verify` 0 file thiếu; nhật ký file thiếu khi chạy (`CDN_MISS_LOG`, `fetch-assets --from-misses`).
- **Bản mới `29ee050459b0`:** khảo sát giao thức (lõi giống hệt, 23/23 module chỉ thêm); 15 bản đồ mới dạng lớp tuỳ chọn (`SCENE_LAYER_DIR`); port Hiệu ứng bay, Đổi phái, Hồn Hoàn, Lục Long, Thiên Phú, Bàn Quay, Vạn Bảo. Chưa port: m-forge.
- **Lời thoại quái** (`src/mobtalk.cjs`, `gameplay/mob-speech.cjs`): server gửi S825 MonsterSay; bảng thoại gộp mã hoá lại đúng kiểu client; lời trong `data/mobtalk-extra.json`, tỉ lệ `shareA`. Tắt bằng `MOBTALK_EXTRA=0`.
- Sửa: tạo nhân vật giữ đúng giới tính; gói đánh thường 6 byte; chat bản đồ và danh hiệu không lọt giữa các bản sao phó bản.
- Đã kiểm chứng: `npm test` 574 test, 573 đạt và 1 bỏ qua trên Windows.

**2026-12-04: chơi offline, PK, rơi đồ, giao dịch/thư/bày bán, phó bản**
- **Offline:** thêm `server/scripts/fetch-assets.cjs`, script tính đúng tên file mã hoá `rese/` của client (khớp 1.845/1.855 file đã có). Đã tải thêm 25.695 file (~494 MB): bản đồ, art, avatar, nhạc, icon, UI. Mirror giờ ~680 MB và `--verify` báo 0 file thiếu. 65 `pathName` của 144 scene đều có `.vmap` trùng khớp với bản trong client. `OFFLINE=1` (và `run.bat -Offline` / `run.sh --offline`) tắt việc tải từ CDN gốc. Bản live hiện là build `29ee050459b0` (thêm 15 scene và khoảng 23 module); client trong repo vẫn giữ `7c1bebf98598` vì giao thức server dựa vào build này.
- **PK** (`gameplay/pvp.cjs`): C800/S810 chế độ PK, S811/S812, danh sách kẻ thù C802–C804/S805/S816–S818. Chỉ chế độ của người tấn công được tính; bản đồ có `permitPvp === false` cấm PK; dưới cấp 30 được bảo vệ; không PK khi đang treo máy. Sát thương = sát thương kỹ năng − 20% phòng thủ (luật local).
- **Va chạm khi đi** (`movement/walk-guard.cjs`): gói 3/10061 được kiểm tra từng bước theo `canStep` của client trên VMAP; bước sai bị từ chối và gửi S107 để kéo người chơi về ô đúng.
- **Rơi đồ** (`gameplay/drops.cjs`, `data/drop-rules.json`, luật local): đồ trên đất qua S250/S251/S252, nhặt C270, nhận S244. Chỉ dùng id vật phẩm có trong dữ liệu client. Bảo vệ 30 giây cho người hạ quái và tổ đội, biến mất sau 120 giây, tự nhặt theo cấu hình treo máy.
- **Giao dịch, thư, bày bán** (`gameplay/trade.cjs`, `mail.cjs`, `stall.cjs`): giao dịch C870/S871–S877 hoán đổi nguyên khối, không nhân bản đồ được; hộp thư C2400–C2409/S2420–S2424 (client chỉ có hộp nhận, không có soạn thư); quầy bày bán và chợ C2120–C2125/S2140–S2143. Chưa giao dịch được thú cưỡi.
- **Phó bản** (`gameplay/instances.cjs`, `data/instances.json`, luật local): mỗi người hoặc tổ đội có bản sao riêng của scene. `world.cjs` giờ nhóm entity theo `entity.place ?? entity.scene`; scene ID trên giao thức không đổi. Có Thiên Quan 13 tầng và 12 phó bản boss, vào qua NPC 1656 ở Tương Dương (C650–C658/S670–S679). Bảng boss thế giới C950/S970 (`gameplay/activity.cjs`). Đồ rơi, PK, giao dịch, chat bản đồ và danh hiệu đều giữ trong đúng bản sao.
- **Nhiệm vụ** (`gameplay/tasks.cjs`): theo giao thức client (C300–C307, S320–S326), đủ 8 loại mục tiêu, nhiệm vụ nối tiếp (`premise`), giới hạn cấp, phần thưởng, nhiệm vụ hằng ngày. Sửa mã kết quả hoàn thành/huỷ, trạng thái "nói chuyện" và cách hiểu `endLevel`. Không tìm thấy dữ liệu nhiệm vụ gốc nào ngoài `4010`: client không chứa định nghĩa nhiệm vụ, server gốc gửi chúng qua S321.
- **Liên trảm:** client không định nghĩa thưởng theo mốc, nên không có gì để thêm.
- Sửa `codec.validate`: gói đánh thường 6 được dài 4 hoặc 6 byte (client gửi 6).
- `server/storage/` không còn được track; `setup-stack.sh` tự tạo thư mục backups. Bỏ `playwright` và `acorn` khỏi `package.json`.
- Đã kiểm chứng: `npm test` 360 test, 359 đạt và 1 bỏ qua trên Windows. Chạy server với `OFFLINE=1`: Chrome headless đi hết đăng nhập portal → chọn server → vào scene 20001 mà không có lần `MISS` nào ở `/cdn`.

**2026-12-02: admin không cần token khi chạy local; bỏ thông tin về máy chủ khỏi tài liệu**
- `ADMIN_LOCAL=1` mở trang admin mà không cần token, vẫn chỉ cho client ở loopback, và chỉ khi `Host` là `localhost`/`127.0.0.1`/`[::1]`. Cờ này bị bỏ qua khi đi cùng `ADMIN_REMOTE=1`. `run.sh`/`run.bat` đặt nó thay vì sinh `.local/admin-token`.
- Mọi request API admin giờ cần header `X-VLCM-Admin: 1` (chống CSRF).
- Đã bỏ địa chỉ server production, tên tài khoản, phiên bản đã cài và các chi tiết riêng của máy chủ khỏi tài liệu và các ví dụ.
- Đã kiểm chứng: `npm test` 133 test, 132 đạt và 1 bỏ qua trên Windows (test mới cho `ADMIN_LOCAL`: không cần token, các kiểm tra header/Host/remote vẫn từ chối).

**2026-12-02: trang admin**
- Thêm `/admin/` cùng API `/admin-api/*` (`server/src/admin/`, `server/public/admin.html`): sửa cấp, kinh nghiệm, điểm, tiền, số trang túi, tên; thêm/xoá vật phẩm và mặc trang bị; kỹ năng; thú cưỡi; kinh mạch; gói VIP và danh hiệu; dịch chuyển; đuổi khỏi game; mật khẩu tài khoản.
- Truy cập: `ADMIN_TOKEN` (không đặt thì tắt), chỉ client ở loopback (`ADMIN_REMOTE=1` để bỏ luật này), 10 lần sai mỗi IP trong 15 phút. nginx chặn `/admin*` từ bên ngoài; `setup-stack.sh` sinh token.
- `make-vip.cjs` giờ dùng chung `server/src/admin/vip.cjs`, và không còn tự chạy khi được require như một module.
- Đã kiểm chứng: `npm test` 132 test, 131 đạt và 1 bỏ qua trên Windows (8 test admin mới, trong đó có một người chơi đang online nhận cập nhật cấp ngay tức thì và bị buộc đăng nhập lại sau khi đổi kỹ năng). Trang đã được kiểm tra trên Chrome: đăng nhập, danh sách nhân vật, tab thông tin, tab vật phẩm và tab thú cưỡi, thêm vật phẩm.

**2026-12-02: làm mới tài liệu**
- Viết lại `README.md` ở gốc repo (trước đó chỉ có một dòng tiêu đề).
- Thêm `run.sh` (Linux/macOS) và `run.bat` + `run.ps1` (Windows) ở gốc repo: chúng tìm hoặc tải Node.js dạng portable, chạy `npm ci`, rồi khởi động server với `.local/state.json`.
- Hỗ trợ Windows: `persistence/checkpoint.cjs` không còn fsync thư mục state trên Windows (ở đó việc này lỗi `EPERM`) và thử lại việc đổi tên file trong thời gian ngắn khi phần mềm diệt virus hoặc OneDrive đang giữ file. `multiplayer.test.cjs` bị bỏ qua trên Windows vì cần `SIGTERM` của POSIX.
- Cập nhật README này: số lượng test (124), bảng các script, các nền tảng được hỗ trợ, và hai dependency không dùng là `playwright`/`acorn`.
- Sửa các dòng đã lỗi thời trong `CLAUDE.md`, `server/README.md`, `docs/ARCHITECTURE.md` và `.env.example` (đăng nhập chỉ bằng tên, các script không còn tồn tại, các file bị mô tả là "không có trong git").
- Đã kiểm chứng: Windows 11 (Node 22 và một bản Node 24 tải về) đạt 123 test với 1 bỏ qua. Trước khi sửa, 6 test ở đó bị lỗi. Ubuntu 24.04 chưa cài Node.js (`run.sh` tải Node 24) đạt 124/124. Trên cả hai: đăng ký → đăng nhập portal → ticket → đăng nhập game → tạo nhân vật đều chạy và được lưu lại.

**2026-11-30: đăng ký tài khoản và đăng nhập bằng mật khẩu**
- Thêm trang đăng ký `/dang-ky/` (`server/public/dang-ky.html`), theo đúng phong cách của portal và dùng được trên điện thoại.
- Thêm API portal `/lapi/*` và bảng `accounts` (`server/migrations/002_accounts.sql`, đã áp dụng). Mật khẩu được hash bằng scrypt.
- Đóng kiểu đăng nhập chỉ bằng tên: `/api/login` giờ nhận một ticket dùng một lần. `OPEN_LOGIN=1` chỉ dành cho test và phát triển.
- `vlcm.client.json` giờ đặt `api: "/lapi"` và một `portal` tuyệt đối, chuyển client đi kèm từ màn hình "dev login" của nó sang luồng portal thật.
- Thêm `server/scripts/set-password.cjs` cho các tài khoản cũ. Thêm `X-Forwarded-Proto` vào cấu hình nginx.
- Đã kiểm chứng: `npm test` đạt 119/119 (7 test auth mới). Một lượt chạy Chromium headless qua nginx đã đi hết: đăng ký → đăng nhập portal → danh sách server → ticket → chọn kênh trong game → màn hình tạo nhân vật.

**2026-11-30: MySQL, Redis và nginx**
- Thêm `deploy/setup-stack.sh` cùng các cấu hình MySQL, Redis và nginx, file mẫu biến môi trường và một bản dump schema tham chiếu (`deploy/mysql/schema.sql`).
- Nơi lưu nhân vật chuyển từ `server/storage/state.json` sang MySQL: `setup-stack.sh` nạp state JSON một lần, khi database còn trống, sau khi đã sao lưu vào `server/storage/backups/`. Session chuyển sang Redis.
- nginx phục vụ game ở cổng 80.
- `mongchiton.service` giờ khởi động sau MySQL và Redis.
- Đã kiểm chứng: `npm test` đạt 112/112; các test tích hợp MySQL và Redis đạt trên một DB dùng xong bỏ; một lượt chạy đầu-cuối qua nginx (đăng nhập HTTP, tạo role, WebSocket hello, vào scene) ghi vào MySQL và Redis đúng như mong đợi. Chạy lại `setup-stack.sh` không nạp lại dữ liệu.

**2026-11-30: dựng môi trường chạy**
- Thêm `deploy/mongchiton.service` và `deploy/install-service.sh`. Service `mongchiton` — thứ mà README này đã nhắc tới nhưng trước đó chưa tồn tại — chạy server ở cổng 3100.
- Thêm `node_modules/` vào `.gitignore` của repo.
- Thêm `docs/ARCHITECTURE.md`, một bản mô tả đầy đủ về kiến trúc và vận hành.
- Đã kiểm chứng: `npm test` đạt 112/112; `/healthz` trả về 200; `/choi/`, các bundle CSS/JS và dữ liệu scene đều được phục vụ, domain gốc đã được viết lại; `/api/login` chạy được.
