# Kiến trúc và vận hành — Mộng Chí Tôn runtime

Tài liệu mô tả runtime local của Mộng Chí Tôn (H5, bản client `7c1bebf98598`). Nội dung đi từ tổng thể tới chi tiết, dựa trên mã nguồn hiện có trong `server/src`.

---

## 1. Tổng quan

Runtime gồm ba khối:

| Thư mục | Vai trò | Có sửa không |
|---|---|---|
| `client/` | Bản sao client web gốc: `h5.mongchiton.vn` (portal và trang `/choi/`) và `cdn-mct.tepaylink.vn/h5` (JS, ảnh, tài nguyên mã hóa) | Không. Đây là client gốc, server tự phục vụ và viết lại domain khi trả về |
| `resolved-data/` | Dữ liệu thế giới đã thu thập từ bản gốc: scene, địa hình, quái, bãi quái, nhiệm vụ, mall, thú cưỡi | Chỉ cập nhật bằng dữ liệu đã quan sát hoặc xác minh |
| `server/` | Backend Node.js viết lại: HTTP API, phục vụ tĩnh/CDN, giao thức WebSocket nhị phân, toàn bộ gameplay | Có. Đây là phần phát triển |

```mermaid
flowchart LR
  B[Trình duyệt<br/>client gốc] -- HTTP /api, /lapi --> H[HTTP server<br/>app.cjs]
  B -- HTTP tĩnh /choi, /cdn, /data --> H
  B -- WebSocket /ws<br/>gói nhị phân --> W[WS dispatcher<br/>app.cjs]
  H --> S[(Sessions<br/>memory / Redis)]
  W --> S
  W --> G[gameplay.cjs<br/>các subsystem]
  G --> WD[World / AOI]
  G --> C[CollisionMaps<br/>VMAP]
  G --> DB[(db.roles<br/>trong RAM)]
  DB --> CP[Checkpoint]
  CP --> J[(state.json)]
  CP --> M[(MySQL)]
  H -. thiếu file .-> UP[CDN gốc<br/>cdn-mct.tepaylink.vn]
```

Toàn bộ chạy trong **một tiến trình Node** (CommonJS `.cjs`, không có bước build). Server chỉ lắng nghe `127.0.0.1:PORT` (mặc định 3100); khi cần mở ra ngoài thì đặt Nginx phía trước làm reverse proxy cho HTTP và WebSocket.

Phụ thuộc (`package.json`): `ws` (WebSocket), `mysql2`, `redis`.

---

## 2. Vận hành

### 2.1 Chạy

```bash
npm ci
npm start                       # node server/index.cjs → http://127.0.0.1:3100/choi/
curl http://127.0.0.1:3100/healthz
```

Người chơi đăng ký ở `/dang-ky/` và đăng nhập bằng mật khẩu qua portal ở `/` (xem mục 3.0). Đặt `OPEN_LOGIN=1` để dùng lại kiểu đăng nhập chỉ cần tên (chỉ cho dev/test). Muốn chạy một instance riêng để thử nghiệm:

```bash
PORT=32180 STATE_FILE=/tmp/mct-staging.json node server/index.cjs
```

Khi chạy bằng systemd, service tên `mongchiton` dùng cổng 3100: `systemctl restart mongchiton` để khởi động lại, `journalctl -u mongchiton -f` để xem log.

### 2.2 Biến môi trường

Không có dotenv; phải `export` trước khi chạy. Có thể xem mẫu ở `.env.example`.

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` | 3100 | Cổng HTTP/WS (chỉ bind 127.0.0.1) |
| `STATE_FILE` | `server/storage/state.json` | File trạng thái khi chạy chế độ JSON |
| `SAVE_INTERVAL_MS` | 1000 | Chu kỳ ghi checkpoint |
| `SESSION_TTL_MS` | 3600000 | Thời hạn token phiên |
| `MAX_CONNECTIONS` | 500 | Số WebSocket tối đa |
| `PACKET_RATE` / `PACKET_BURST` | 200 / 400 | Token bucket: số gói mỗi giây và dung lượng burst |
| `MAX_BUFFERED_BYTES` | 1 MiB | Vượt ngưỡng thì đóng client chậm (mã 1013) |
| `MYSQL_URL` | — | Bật MySQL. MySQL thành nguồn dữ liệu chính, bỏ qua `STATE_FILE` |
| `REDIS_URL` | — | Lưu phiên trên Redis thay vì RAM |
| `TRAINING_DUMMY=1` | — | Sinh Mộc Nhân Luyện Công (id 500001) ở scene 20001, phục vụ kiểm thử |

`config/index.cjs` dừng khởi động nếu một giá trị số không phải số nguyên dương.

### 2.3 Health check

`GET /healthz` trả về JSON gồm: uptime, số kết nối, bộ nhớ, CPU, `eventLoopP95Ms`, các bộ đếm gói (`packetsIn`, `packetsOut`, `packetErrors`, `rateLimited`, `backpressure`), loại lưu trữ (`json`/`mysql`, `memory`/`redis`), số instance map đang hoạt động và trạng thái persistence (`dirtyRevision`, `savedRevision`, `error`).

Endpoint trả **503** khi server đang tắt (draining) hoặc lần ghi checkpoint gần nhất bị lỗi. Nên dùng mã này để giám sát.

### 2.4 MySQL

```bash
MYSQL_URL=mysql://... npm run db:migrate                                          # áp dụng migrations/*.sql theo thứ tự
MYSQL_URL=... IMPORT_STATE_FILE=state.json npm run db:import                      # chạy thử (dry run)
MYSQL_URL=... IMPORT_STATE_FILE=state.json node server/scripts/import-state.cjs --apply
MYSQL_URL=... BACKUP_STATE_FILE=/path/new.json node server/scripts/backup-state.cjs
```

- Lệnh import chỉ chạy khi database còn rỗng. Trước khi import phải dừng game server và sao lưu file state.
- Lệnh backup đọc một snapshot nhất quán (REPEATABLE READ) rồi ghi ra một file **mới** (cờ `wx`, quyền 0600).

### 2.5 Tắt máy an toàn

Khi nhận SIGTERM hoặc SIGINT, server làm lần lượt:

1. Bật cờ `draining`. Mọi HTTP trả 503 và không nhận gói WS mới.
2. Dừng các timer: ping, tick, effects, jump.
3. Đóng các socket với mã 1001. Socket nào chưa đóng sau 5 giây thì bị terminate.
4. Khi `server.close` xong: `save()`, chờ `checkpoint.close()` (flush lần cuối), rồi đóng MySQL và Redis.

Nếu lần ghi cuối thất bại, tiến trình thoát với `exitCode=1`.

### 2.6 Kiểm thử

```bash
npm test                                          # node --test server/tests/*.test.cjs
node --test server/tests/jump.test.cjs            # chạy một file
node --test --test-name-pattern="respawn" server/tests/*.test.cjs
MYSQL_TEST_URL=... node --test server/tests/mysql.integration.cjs   # chỉ dùng DB riêng cho test
```

Có hai loại test:
- **Test hộp đen** (multiplayer, protocol, monsters, jump-network, ...): spawn `server/index.cjs` trên một cổng cao cố định với `STATE_FILE` tạm, `MYSQL_URL=''` và `REDIS_URL=''`, rồi trao đổi gói nhị phân qua `ws`.
- **Test đơn vị**: gọi trực tiếp factory của module với `send` và `world` giả.

---

## 3. Tầng HTTP (`server/src/app.cjs`)

### 3.0 Cổng đăng nhập (`/lapi/*`) và trang đăng ký

Cập nhật 2026-11-30: người chơi đăng ký tài khoản ở `/dang-ky/` và đăng nhập bằng mật khẩu qua portal gốc. Luồng ticket gồm `/lapi/login`, `/lapi/servers`, `/lapi/ticket`, `/lapi/resolve`, rồi `/api/login {ticket}`. Mã nằm ở `server/src/auth/`; chi tiết bằng tiếng Anh ở mục "Accounts and login" của `README.md`. Trong bảng dưới, `/login` theo `account` chỉ còn hoạt động khi đặt `OPEN_LOGIN=1`.

### 3.1 API JSON (`/api/*`, `/lapi/*`)

Mọi request phải là POST, body JSON dạng object, tối đa 64 KiB. Token lấy từ `body.token` hoặc header `Authorization: Bearer`.

| Route (hậu tố) | Cần phiên | Chức năng |
|---|---|---|
| `/login` | không | Nhận `account` (≤128 ký tự) hoặc `ticket`. Tạo token 48 ký tự hex, trả `res` (khóa tài nguyên từ `config/resources.json`), danh sách server/kênh và danh sách nhân vật |
| `/servers` | không | Một server duy nhất, "Local S1" (id 1000) |
| `/random-name` | không | `Thiếu Hiệp<next>` |
| `/ticket` | có | Cấp một token mới làm ticket |
| `/role/list` | có | Nhân vật của tài khoản |
| `/role/create` | có | Tạo nhân vật ở scene 20001 (85,92), cấp 1, body 158. Flush checkpoint ngay |
| `/channel/select`, `/session/resume` | có | Trả lại token, kênh và danh sách nhân vật |

### 3.2 Phục vụ tĩnh và CDN

- `/vlcm.client.json`: cấu hình client được sinh ra, trỏ `assets` về `/cdn` và `ws` về `/ws`.
- `/data/scene/<id>.json`: lấy từ `resolved-data/scene` (đã nạp vào RAM).
- `/cdn/<rel>`: phục vụ từ `client/cdn-mct.tepaylink.vn/h5`. Nếu không thấy, thử `v/7c1bebf98598/<rel>` (với `rese/`). Nếu vẫn không có, **tải từ CDN gốc** (timeout 15 giây) và lưu lại vào đĩa, trừ khi đặt `OFFLINE=1`: khi đó trả 404 và log `MISS`, không gọi ra ngoài. Mirror đã đủ cho build này (`server/scripts/fetch-assets.cjs --verify`).
- Đường dẫn còn lại phục vụ từ `client/h5.mongchiton.vn`; đường dẫn kết thúc bằng `/` thì trả `index.html`.
- Có chặn path traversal: file nằm ngoài thư mục gốc thì trả 403.
- Với file `.html`, `.js`, `.css`, `.json`: thay `https://cdn-mct.tepaylink.vn/h5` bằng `/cdn` và bỏ `https://h5.mongchiton.vn`, nhờ đó client gốc gọi về server local.

---

## 4. Giao thức WebSocket

### 4.1 Khung gói (`network/codec.cjs`)

```
u16 length   — tổng độ dài, tính cả header 6 byte
i32 packetId
body...      — big-endian; chuỗi = u16 độ dài + UTF-8
```

- Một message WS có thể chứa nhiều frame liên tiếp; `frames()` tách chúng ra.
- Gói gửi đi dựng bằng `Writer` (`u8`, `u16`, `i16`, `u32`, `i32`, `f64`, `str`). Hàm `send(ws, id, fn)` điền độ dài và từ chối frame lớn hơn 65535 byte.
- `validate(id, body)` kiểm tra kích thước cố định cho từng packet ID: hello (1), ready (2), move (3), chat (4), walk (10061), cast (200), điểm tiềm năng (371/372), ranking (500–507, 570–578), dịch chuyển (2040/2041), ... **Sai kích thước thì socket bị đóng (1002 Malformed packet).** Khi thêm gói vào có kích thước cố định, phải cập nhật `validate()`.
- Gói chỉ chấp nhận dạng binary; ID gói giữ nguyên theo client gốc.

### 4.2 Bảo vệ kết nối

| Cơ chế | Hành vi khi vi phạm |
|---|---|
| `MAX_CONNECTIONS` hoặc server đang draining | đóng ngay, mã 1013 |
| `maxPayload` 64 KiB cho mỗi message | do thư viện `ws` từ chối |
| Hàng đợi lệnh: tối đa 64 message hoặc 128 KiB đang chờ | 1008 "Command queue full" |
| Token bucket (`network/budget.cjs`) tính theo số frame | 1008 "Rate limit" |
| `bufferedAmount` > `MAX_BUFFERED_BYTES` | 1013 "Slow consumer" |
| Gói hỏng hoặc handler ném lỗi | 1002 |
| Chưa đăng nhập, phiên hết hạn, nhân vật đã kết nối ở nơi khác | 1008 |

Message của mỗi socket xử lý **tuần tự** qua một chuỗi promise (`processing = processing.then(...)`), nên các handler không bị chạy đan xen trong cùng một kết nối.

### 4.3 Luồng đăng nhập và vào map

```mermaid
sequenceDiagram
  participant C as Client
  participant H as HTTP
  participant W as WS
  C->>H: POST /api/login {account}
  H-->>C: token, res key, roles
  C->>H: POST /api/role/create (nếu chưa có nhân vật)
  C->>W: C1 hello {token, roleId}
  W-->>C: S101 thông tin nhân vật, self/sheet/catalog, inventory
  W-->>C: S102 enter scene {scene, x, y}
  C->>W: C2 ready {scene}
  Note over W: tạo entity, world.add → S103 cho người xung quanh<br/>khôi phục effects, combo, auto, jump, meridian,<br/>mounts, tasks, titles, social, guild, S116 ngoại hình
  loop 5s
    W-->>C: S10002 ping (thời gian server)
  end
```

Một vài điểm cần lưu ý:
- C1 phải có token khớp với `role.account`. Mỗi role chỉ có một socket (map `owners`).
- Đổi map (qua portal 10051, dịch chuyển 2041 hoặc `transferScene`) đều theo cùng một trình tự: `world.remove`, đặt lại scene/x/y, gửi S102, rồi chờ client gửi C2 ready lần nữa.

### 4.4 Thứ tự dispatch gói

Sau khi qua `validate`, mỗi gói được xử lý như sau:

1. Nếu là gói di chuyển hoặc portal (3, 10061, 10051) **khi đang bay**, gói được đưa vào hàng đợi `jump.queueGround` và bỏ qua. Lý do: S107 sẽ cắt ngang animation bay của client.
2. Nếu là gói di chuyển khi đang bị khống chế (`effects.blocked`), server gửi S107 để kéo nhân vật về vị trí server.
3. Lần lượt gọi `titles.handle`, `ranking`, rồi `gameplay.handle`. Handler nào trả `true` là đã nhận gói.
4. Các gói lõi xử lý ngay trong app.cjs: 2040/2041 (báo giá và dịch chuyển, tốn 1 tpoint), 2 (ready), 4 (chat trong scene, ≤300 ký tự, gửi S108), 3 (di chuyển tới tọa độ, gửi S106), 10061 (đi theo chuỗi tối đa 120 hướng 3-bit, gửi S105 kèm tốc độ), 10051 (portal: chỉ hợp lệ khi đứng cách điểm `trans` ≤1 ô).

Bên trong `gameplay.handle`, thứ tự là: guild, social, meditation (mọi gói di chuyển, cast hoặc nhảy đều làm dừng ngồi thiền), jump (819), chặn cast khi đang bay hoặc bị khống chế, tasks, mounts, meridian, inventory, auto. Sau đó là các gói nhân vật trong chính gameplay.cjs: 370 (bảng thuộc tính), 371/372 (cộng/trừ tiềm năng), 1200 (đổi đầu), 201 (gán phím kỹ năng), 1201 (nâng kỹ năng), 200/6 (cast/đánh).

### 4.5 Bảng packet ID theo module

| Module | Gói vào (C→S) |
|---|---|
| app.cjs (lõi) | 1, 2, 3, 4, 2040, 2041, 10051, 10061 |
| gameplay.cjs | 6, 200, 201, 351, 370, 371, 372, 819, 1200, 1201 |
| `auto.cjs` | 1120, 1122 |
| `guild.cjs` | 450–474, 1209, 1800–1806 |
| `social.cjs` (tổ đội, bạn bè) | 392–394, 407, 420–433 |
| `inventory.cjs` | 260–269, 300, 840–844, 1013, 1018, 1663, 9249 |
| `mounts.cjs` | 351–357, 1340–1347, 1760–1765, 2080, 2520 |
| `meridian.cjs` (kinh mạch) | 740 |
| `tasks.cjs` | 300, 302–307 → S320–S326 |
| `pvp.cjs` (PK) | 800, 802–804 → S805, S810–S812, S816–S818 |
| `movement/walk-guard.cjs` | kiểm tra 3, 10061 → S107 khi sai |
| `drops.cjs` (đồ rơi) | 270 → S244, S250–S253 |
| `trade.cjs` | 870 (op 1–10) → S871–S877 |
| `mail.cjs` | 2400–2409 → S2420–S2424 |
| `stall.cjs` (bày bán) | 2120–2125 → S2140–S2143 |
| `instances.cjs` (phó bản) | 650–658 → S670–S679 |
| `activity.cjs` | 950, 951 → S970, S971 |
| `ranking.cjs` | 500–506 |
| `titles.cjs` | 570–578 (S587 HeadTitles) |
| `movement/jump.cjs` | 819 → S820 bay, 821 cờ/PP, 822 PP, 823 từ chối |

Một số gói ra (S→C) thường gặp:

| Gói | Ý nghĩa |
|---|---|
| 101 | Nhân vật |
| 102 | Vào scene |
| 103 / 104 | Entity xuất hiện / biến mất (AOI) |
| 105 | Đi bộ |
| 106 / 107 | Đặt vị trí / kéo về vị trí server |
| 108 | Chat |
| 109 | Sát thương |
| 110 | HP |
| 111 | Chết |
| 112 | Thông báo |
| 116 | Ngoại hình |
| 212 | MP |
| 214 | Quái tấn công |
| 217 | Đẩy lùi |
| 381 | Kết quả cộng tiềm năng |
| 610–613 | Buff/hiệu ứng |
| 614 | Tốc độ di chuyển |
| 850 | Ví |
| 2060 | Báo giá dịch chuyển |
| 0x94c (2380) | Liên trảm PVE |
| 10002 | Ping |

Bố cục từng trường trong gói lấy theo chunk JS của client gốc; chú thích ở đầu mỗi module ghi rõ nguồn (ví dụ `chunk-HX3BBBZL.js`).

---

## 5. Lõi gameplay

### 5.1 Cấu trúc `gameplay/gameplay.cjs`

`gameplay.cjs` là một factory. Nó nhận `{ send, clients, save, world, collision, scenes, roles, trainingDummy, transfer }`, khởi tạo mọi subsystem, truyền callback giữa chúng rồi trả về một API (`handle`, `tick`, `init`, `self`, `sheet`, `catalog`, `dummy`, `resources`, `movementSpeed`, cùng các subsystem `effects`, `jump`, `auto`, `inventory`, `mounts`, ...).

Các module tính năng đều theo một mẫu chung: factory nhận dependency, trả về `handle(ws,id,b)`, `login(ws)` và khi cần thêm `tick`. Khi thêm tính năng mới, viết module theo mẫu này rồi đăng ký trong gameplay.cjs.

Các hàm trung tâm:
- `init(r)`: chuẩn hóa role, bù các trường còn thiếu.
- `stats(r)`: tính chỉ số từ điểm tiềm năng, trang bị, kinh mạch, thú cưỡi và buff.
- `currentHp` / `mana`: HP và MP hiện tại.
- `sheet`, `self`, `info`, `state`: gửi bảng thuộc tính, thông tin bản thân và trạng thái kỹ năng cho client.
- `killed(d, killer)`: xử lý khi quái chết (xem 5.4).

### 5.2 Vòng lặp thời gian

Mọi timer đều `unref()` và bị dừng khi shutdown.

| Timer | Chu kỳ | Việc |
|---|---|---|
| tick/auto (app.cjs) | 50 ms | Gọi `gameplay.tick(ws)` và `auto.tick(ws)` cho từng client. Lỗi trong auto chỉ tắt auto của client đó |
| monster AI | ≥200 ms mỗi scene | Chỉ chạy khi scene có người chơi đang sống |
| titles.sync | 2 s | Đồng bộ danh hiệu |
| ping | 5 s | Gửi S10002 |
| effects | theo từng hiệu ứng | `setTimeout` riêng, theo `tickMs` hoặc thời điểm hết hạn |
| checkpoint | `SAVE_INTERVAL_MS` | Ghi trạng thái nếu có thay đổi |

### 5.3 World và AOI (`world/world.cjs`)

- Entity được nhóm theo khoá `world.key(entity) = entity.place ?? entity.scene`. Scene thường dùng scene ID; bản sao phó bản dùng `<scene>#<run>` (`instances.cjs`). Scene ID gửi cho client không đổi. Mỗi khoá tương ứng một instance `{ entities, cells }`, được tạo khi có entity đầu tiên và bị xóa khi trống.
- Code nào cần biết hai người có "ở cùng chỗ" không (PK, giao dịch, đồ rơi, chat bản đồ) phải so khoá này, không chỉ so `role.scene`.
- Lưới AOI có ô 32×32 tile, bán kính 2 ô (tức vùng 5×5 ô quanh entity).
- Entity có dạng `{ id, scene, x, y, peer?, actor?, write(w) }`. `peer` là socket của người chơi; `actor` là dữ liệu của quái.
- `add`, `move` và `remove` gọi `reconcile`, so sánh tập hàng xóm cũ và mới để gọi `enter` hoặc `leave`. Hai callback này gửi S103/S104 và kèm snapshot hiệu ứng/jump của entity mới xuất hiện. Quan hệ nhìn thấy là đối xứng.
- `observers(entity)` trả về các peer đang thấy entity, tức tập nhận broadcast.

### 5.4 Quái

**Sinh quái** (`monsters.cjs`, `reference-packs.cjs`): `gameplay.dummy(ws)` sinh quái lười, khi người chơi đầu tiên vào scene. Có ba nguồn, xét theo thứ tự ưu tiên:

1. **observed**: dữ liệu quan sát trực tiếp trong `original-monsters.json` (cfgId, tên, model, cấp, HP, tọa độ). Bỏ những con nằm trên ô đặc hoặc trùng tọa độ, và giới hạn số lượng theo `original-monster-spots.json`.
2. **local-walkable**: bãi có trong danh mục gốc nhưng thiếu tọa độ. Template lấy đúng cfgId, tên và cấp, có model/HP đã xác minh (hoặc từ `volamcm/monster-models.json`). Vị trí chọn bằng BFS từ lối vào trên vùng đi được nối liền, cách NPC/cổng ít nhất 5 ô và cách nhau ít nhất 3 ô.
3. **reference-pack**: điểm bãi lấy từ `play.volamcm.com` (`volamcm/monster-points.json`). Quái thường sinh 4 con, boss (type 2) sinh 1 con, đặt bằng BFS trong bán kính 6 ô. Cấp quái ưu tiên dữ liệu đã ghi nhận, sau đó tới dải cấp của map, cuối cùng là `levelLimit` hoặc 0 (không bịa cấp).

Thêm vào đó:
- ID entity quái: `10000000 + sceneId*1000 + index`.
- Ngựa hoang (`wild-horses.cjs`) bị loại khỏi danh sách quái thường và do `mounts` quản lý.
- Vệ binh (cfgId 2456, 2457) không cho EXP hay đồng và không có AI.

**AI** (`monster-ai.cjs`): server sở hữu toàn bộ chuyển động của quái.
- Khi rảnh, quái lang thang ±4 ô quanh điểm sinh.
- Khi bị đánh (`engage`), quái đuổi theo mục tiêu. Nếu mục tiêu cách quái hoặc điểm sinh quá 12 ô, quái bỏ đuổi và quay về.
- Mỗi bước đi phải qua `collision.canStep` và được gửi bằng S105 (thứ tự hướng của client: NW, N, NE, E, SE, S, SW, W).
- Tấn công khi kề bên, mỗi 1,6 giây, gửi S214 rồi gọi `hurt`. Sát thương bằng `max(1, 12 + level*3 − def*0.2)`.

**Chết và hồi sinh** (`killed`):
1. Gửi S111.
2. Người kết liễu được cộng liên trảm, sự kiện nhiệm vụ, EXP thú cưỡi, EXP (nhân hệ số buff) và đồng, có thể lên cấp.
3. Sau 5 giây, quái được `world.remove` rồi `world.add` lại ở điểm sinh với HP đầy. Không dùng gói Revive, vì client xóa xác sau 3 giây và bỏ qua Revive khi entity đã mất.

### 5.5 Chiến đấu

| Thành phần | Nội dung |
|---|---|
| `data/skills.json` | Định nghĩa kỹ năng: mode, scope, range, maxTargets, party, cdOwn, ... |
| `combat/timing.cjs` | Cooldown theo `skill-timing.json`, tính từ tốc độ đánh (100 + bonus + thú cưỡi, giảm khi dính 53019). `actionDelay` là nhịp chung cho các hành động |
| `combat/targets.cjs` | Kỹ năng vùng (mode 0, scope 2, maxTargets > 1) lấy tâm ở người cast, ưu tiên mục tiêu chính rồi đến con gần nhất |
| `combat/skill-runtime.cjs` | Hiệu ứng kỹ năng đã được duyệt trong `config/skill-effects.json` (`skill-effects.proposed.json` là bản đề xuất, chưa dùng). Gồm khống chế trực tiếp, đẩy lùi 53008, độc 53012 trừ HP theo % mỗi giây, các proc 58003/58004/58006 và chuyển sát thương 58005 |
| `combat/effects.cjs` | Kho buff/debuff của mỗi entity. Với người chơi lưu ở `role.combat.effects` nên vẫn còn sau khi đăng nhập lại; với quái lưu ở `entity.effects`. Gói 610 (snapshot), 611 (áp dụng), 612 (gỡ), 613 (tên và mô tả). Status 1 hoặc 4 nghĩa là bị khống chế (`blocked`) |
| `gameplay/pve-combo.cjs` | Liên trảm PVE (S 0x94c), cửa sổ nối chuỗi 10 giây. Bị xóa khi hết giờ, đổi map, tử vong hoặc đăng nhập lại. Kỷ lục lưu ở `pveBestCombo` |
| `gameplay/progression.cjs` | Cấp tối đa 200. EXP cần để lên cấp: `100 × level^1.6`. Mỗi cấp được 5 điểm tiềm năng |

Các luật tính thưởng là **công thức local**, chưa phải bảng gốc: EXP quái `35 + level*15`, đồng `10 + level*5`, hồi sinh 5 giây.

### 5.6 Các subsystem khác

- **`auto.cjs`**: treo máy. Cấu hình theo đúng thứ tự trường của client (tự dùng HP/MP/SP, tự nhặt đồ, kỹ năng hỗ trợ, ...). Mỗi tick chọn mục tiêu trong tập entity mà người chơi đang thấy và gọi lại `handle` để cast.
- **`inventory.cjs`**: túi đồ, trang bị, cửa hàng, dùng vật phẩm. Bố cục theo ItemStore gốc. Vật phẩm có thể kích hoạt thú cưỡi, buff (`item-buffs.cjs`, dữ liệu từ `original-mall.json`), ngoại hình khi nhảy hoặc dịch chuyển.
- **`mounts.cjs`, `mount-combat.cjs`, `mount-growth.cjs`**: thú cưỡi, chỉ số, kỹ năng, phát triển, ngựa hoang ở scene 20030. Dữ liệu ở `data/mount-*.json` và `resolved-data/original-mount-*.json`.
- **`meridian.cjs`**: kinh mạch, dùng `data/meridian.json`.
- **`tasks.cjs`**: nhiệm vụ, dùng `data/tasks.json` và `resolved-data/original-tasks.json`; sự kiện giết quái đi qua `tasks.event`.
- **`guild.cjs`**: bang hội. Dữ liệu lưu trên role của người lập bang, thành viên tham chiếu theo role id.
- **`social.cjs`**: tổ đội và bạn bè. **`ranking.cjs`**: bảng xếp hạng. **`titles.cjs`**: danh hiệu (phần tiêu đề của bảng "Thành tựu và danh hiệu"). **`achievements.cjs`**: thành tựu — sở hữu hai gói dùng chung Catalog(570/580)/Info(571/581) cùng Claim/Search/Compare/Done; xem docs/PROTOCOL-THANH-TUU.md.
- **`meditation.cjs`**: ngồi thiền (C355, gửi S116 LOOK_SIT). Không được ngồi khi đang cưỡi, bay, bị khống chế hoặc đứng trên ô có cờ 8.
- **`movement/jump.cjs`**: khinh công. Gói C819 kích hoạt bay, tiêu PP; gói đất gửi lên trong lúc bay được xếp hàng chờ.
- **`appearance.cjs`**: dựng phần ngoại hình (S116) gồm cảnh giới, ngồi, cưỡi, nhảy.
- **`pvp.cjs`**: chế độ PK lưu ở `role.pkMode`, kiểm tra theo bản đồ, tổ đội, bang, cấp 30 và treo máy; đòn đánh đi qua đúng đường cast của PvE; chết đi qua `death.cjs`; thù hận lưu ở `role.pkEnemies`.
- **`drops.cjs`**: đồ rơi là entity AOI có `show`/`hide` riêng (S250/S251). Luật rơi ở `data/drop-rules.json` (local). Tự nhặt trong `auto.cjs` đi bằng gói S1135.
- **`economy.cjs`** nối `trade.cjs`, `mail.cjs` và `stall.cjs`. Thư lưu ở `role.mail`, quầy ở `role.stall`, nên chạy được cả ở chế độ JSON lẫn MySQL mà không cần migration. Gửi thư từ server: `mail.sendTo(name, {...})`.
- **`instances.cjs`**: bản sao phó bản, hỏi ý tổ đội, đếm ngược, mở cổng tầng sau khi diệt hết quái, hết giờ hoặc trống thì xoá. Quái trong phó bản không hồi sinh. **`activity.cjs`**: bảng boss thế giới từ `world.json`.

### 5.7 Va chạm (`map/collision.cjs`)

- Với mỗi scene, server nạp `resolved-data/map/<pathName>.vmap`. Header gồm `VMAP`, version 1, `u16 w`, `u16 h`, sau đó là w×h byte.
- Bit 1 của mỗi byte là ô đặc; bit 8 là ô cấm ngồi thiền.
- Kích thước VMAP phải trùng với scene, nếu không server dừng khởi động.
- `canStep` chỉ cho đi 1 ô mỗi bước và không cho đi chéo cắt góc ô đặc.
- Di chuyển của **người chơi** (gói 3/10061) được `movement/walk-guard.cjs` kiểm tra từng bước theo đúng `canStep` của client. Đường đi phải bắt đầu ở ô của server hoặc một ô trên đường đã được chấp nhận; sai thì gửi S107. Scene không có VMAP chỉ kiểm tra biên. Trước 2026-12-04, server chỉ kiểm tra biên map; va chạm chỉ áp dụng cho quái, đẩy lùi, nhảy và chọn điểm sinh hoặc dịch chuyển.

---

## 6. Trạng thái và lưu trữ

### 6.1 Mô hình dữ liệu

Toàn bộ trạng thái nằm trong RAM ở biến `db = { roles: [], next }`. Mỗi **role** vừa là bản ghi được lưu, vừa là `ws.role` đang được thao tác. Các trường chính:

- `id`, `account`, `name`, `party` (môn phái), `head`, `sex`, `body`, `level`, `exp`
- `scene`, `x`, `y`
- `points` (4 chỉ số), `free` (điểm chưa phân), `copper`, `wallet`
- `known` (kỹ năng đã học, gồm level và slot)
- `combat` (hp, mp, pp, effects, procs)
- `autoConfig`, các trường thú cưỡi, túi đồ, nhiệm vụ, bang hội, ...

Quy ước khi sửa dữ liệu: thay đổi role, rồi gọi `save()`. `save()` chỉ tăng `revision`; việc ghi xuống đĩa hoặc DB do checkpoint làm, nên có thể gọi `save()` thường xuyên.

### 6.2 Checkpoint (`persistence/checkpoint.cjs`)

- Chỉ có một writer. Snapshot được JSON hóa tại thời điểm flush, và các revision ghi tuần tự nên không revision nào ghi đè revision mới hơn.
- **Chế độ JSON**: ghi `state.json.tmp` (quyền 0600), `fsync`, `rename`, rồi `fsync` thư mục. Cách này đảm bảo ghi nguyên tử.
- **Chế độ MySQL**: thay `checkpoint.write` bằng `MysqlStore.write`.
- Server flush ngay sau khi tạo nhân vật, khi người chơi ngắt kết nối và khi shutdown.
- Thư mục `storage/backups/` chứa các bản sao thủ công được tạo trước những lần chỉnh dữ liệu lớn.

### 6.3 MySQL (`database/mysql.cjs`, `migrations/001_state.sql`)

- Bảng `game_state_meta(id=1, next_role_id, revision)`.
- Bảng `characters(id, account, name, scene_id, state_json JSON, revision, updated_at)`, có index `idx_character_account`.
- `load()` đọc trong một transaction REPEATABLE READ và ghi nhớ `revision`.
- `write()` trong một transaction:
  1. `SELECT ... FOR UPDATE` dòng meta. Nếu revision khác giá trị đã nhớ thì báo lỗi `Stale writer revision`, ngăn hai server cùng ghi.
  2. Upsert theo lô 100 role.
  3. Tăng revision. Nếu có lỗi, rollback toàn bộ.
- Pool có 4 kết nối, hàng đợi 32.

### 6.4 Phiên

- `session/sessions.cjs`: Map trong RAM, có TTL, tối đa 10.000 phiên, dọn phiên hết hạn mỗi khi `set`.
- `cache/redis-sessions.cjs`: key là `mct:session:<sha256(token)>` với TTL tính bằng PX. Token lưu dạng băm. Client Redis đặt `disableOfflineQueue`.
- Gameplay không đọc hay ghi Redis/DB trong đường xử lý di chuyển hoặc chiến đấu. Phiên chỉ được kiểm tra lúc đăng nhập WS; sau đó server so với `ws.sessionExpires` trong RAM.

---

## 7. Dữ liệu tĩnh

| Đường dẫn | Nội dung |
|---|---|
| `resolved-data/scene/*.json` | 144 scene: `id`, `name`, `w`, `h`, `pathName`, `npcs`, `trans` (portal: x, y, target), `permitPvp`, `bgSound` |
| `resolved-data/map/*.vmap` | 67 file địa hình. Nhiều scene dùng chung một `pathName` |
| `resolved-data/world.json` | Danh mục map: dải cấp quái (`info.monst`), `levelLimit`, portal |
| `resolved-data/original-monsters.json`, `original-monster-spots.json` | Quái quan sát được và danh mục bãi gốc |
| `resolved-data/volamcm/` | Dữ liệu tham chiếu từ `play.volamcm.com` (bản e40fe908): 1.327 model, bãi quái của 84 map. Không chứa tài khoản hay token |
| `resolved-data/original-tasks.json`, `original-mall.json`, `original-mount-*.json` | Nhiệm vụ, mall, thú cưỡi gốc |
| `resolved-data/world-coverage.json` | Báo cáo độ phủ địa hình và quái theo map |
| `server/data/*.json` | Kỹ năng, timing, kinh mạch, thú cưỡi, nhiệm vụ local |
| `server/config/resources.json` | Khóa giải mã tài nguyên client, trả về lúc login. Tài liệu ghi rằng không nên đưa file này lên Git |
| `server/config/skill-effects.json` | Tham số hiệu ứng kỹ năng đã được duyệt |

**Nguyên tắc dữ liệu:**
- Tên, cfgId, model, cấp, HP và bãi quái phải lấy từ bản gốc hoặc nguồn tham chiếu đã xác minh.
- Không tự đặt quái hay model NPC cho map chưa có dữ liệu, không thay model chưa xác minh bằng model khác, và không mặc định có quái ở thành hoặc nội thất.
- Các test `reference-packs.test.cjs` (187 điểm bãi trên 82 map) và `monsters.test.cjs` giữ cho các nguyên tắc này được tuân thủ.

---

## 8. Những điểm cần biết

- **Một tiến trình.** Chưa có sharding. Phó bản có bản sao riêng (khoá `place`), còn scene thường dùng chung một instance.
- **Mọi dữ liệu nằm trong RAM.** Bộ nhớ tăng theo số role, và mỗi lần checkpoint JSON đều serialize toàn bộ `db`.
- **Fallback CDN gọi ra Internet** (trừ khi `OFFLINE=1`). Nếu thiếu tài nguyên, server tự tải từ `cdn-mct.tepaylink.vn` và lưu vào `client/`. Môi trường offline sẽ trả 404 và log `MISS`.
- **Khoá tài nguyên nằm trong Git.** `server/config/resources.json` được track vì server cần nó lúc đăng nhập. `server/storage/` không còn được track (các bản cũ vẫn ở trong lịch sử git).
- **Một số script cũ không có trong repo.** `capture-*.cjs`, `download-missing-terrain.cjs`, `report-world-coverage.cjs` và `smoke-*.cjs` không có. Phần tải địa hình và tài nguyên nay do `fetch-assets.cjs` đảm nhận.
