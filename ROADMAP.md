# ROADMAP — Nghiên cứu, Tối ưu & Phát triển Server VLCM-Offline (`mongchiton-runtime/`)

> **Trạng thái:** Hoàn tất Giai đoạn 1 (Khảo sát & Lập kế hoạch). **Chưa chỉnh sửa bất kỳ mã nguồn nào.**  
> **Mục tiêu:** Đưa server `mongchiton-runtime/` tiến sát bản gốc H5 **Mộng Chí Tôn** (client build `7c1bebf98598`), đảm bảo tính trung thực dữ liệu (Data Fidelity) và vượt qua toàn bộ `npm test` sau mỗi bước triển khai.

---

## 0. Tóm tắt Kiến trúc & Quy ước Kỹ thuật

Dựa trên `mongchiton-runtime/CLAUDE.md`, `mongchiton-runtime/docs/ARCHITECTURE.md` và `mongchiton-runtime/server/README.md`:

- **Runtime:** Đơn tiến trình Node.js ≥ 20, CommonJS (`.cjs`), không có bước build.
- **HTTP & Static/CDN (`server/src/app.cjs`):**
  - API JSON (`POST /api/*`, `/lapi/*`), bản đồ tĩnh `/data/scene/<id>.json` từ `resolved-data/scene/`.
  - Phục vụ client gốc tại `client/` (**tuyệt đối không sửa trực tiếp file trong `client/`**; mọi chỉnh sửa phía client nếu cần phải thực hiện qua `server/src/client-patches.cjs` theo cơ chế exact-string serve-time patch, tắt được bằng `CLIENT_PATCHES=0`).
- **Giao thức WebSocket nhị phân (`server/src/network/codec.cjs`):**
  - Khung gói: `u16 length | i32 packetId | body` (big-endian, `length` bao gồm 6 byte header).
  - Mọi gói vào có kích thước cố định phải khai báo tại `validate()` — sai kích thước sẽ đóng socket (`1002`).
  - Xử lý tuần tự theo chuỗi promise cho từng socket: `titles.handle` → `ranking` → `gameplay.handle` → lõi `app.cjs`.
- **Mô hình Gameplay & Persistence:**
  - Mọi subsystem mới viết dạng factory nhận dependencies và trả về `{ handle, login, tick }`, đăng ký trong `server/src/gameplay/gameplay.cjs`.
  - AOI phân vùng theo `world.key(entity) = entity.place ?? entity.scene` (phân biệt bản sao phó bản).
  - State nằm trong RAM (`db.roles`), thay đổi xong gọi `save()` để `persistence/checkpoint.cjs` tự flush xuống JSON (`STATE_FILE`) hoặc MySQL (`MYSQL_URL`). Không đưa I/O DB/Redis vào đường di chuyển hoặc chiến đấu.
- **Nguyên tắc dữ liệu (Data Fidelity):**
  - Không bịa tên/model/chỉ số quái hay ghi đè dữ liệu gốc trong `resolved-data/`.
  - Các công thức cân bằng chưa có trong bảng client gốc phải đặt trong file cấu hình `server/data/*.json` và ghi rõ nhãn `LOCAL`.
  - Mọi chuỗi hiển thị cho người chơi giữ bằng **tiếng Việt**.
  - Các module của bản client mới hơn (`29ee050459b0`) phải giữ ở trạng thái ngủ đông (dormant) cho client `7c1bebf98598`.

---

## 1. Đối chiếu Tổng thể `resolved-data/` vs `server/data/` & `server/src/gameplay/`

| Nguồn dữ liệu trong `resolved-data/` | Quy mô dữ liệu gốc | Hiện trạng trong `server/data/` & `server/src/gameplay/` | Độ phủ logic |
|---|---|---|---|
| `client-data/skilltip.json` | 150 kỹ năng (build `7c1bebf98598`) | `server/data/skills.json` (71) + `mount-skills.json` (34) + `skill-timing.json` (150) | **37/150** đầy đủ, **43/150** một phần/lỗi, **4/150** bị chặn/stub, **66/150** chưa nối |
| `client-data/weapon.json` | 28 tầng Ám Khí (`2001–2028`), 6 debuff (`5001–5006`), 7 Cung (`57001–57007`), 7 Động Tiêu (`7001–7007`) | `weapon.cjs` đã có UI/nâng cấp & export `fire()` / `bowFire()`, nhưng **0 lời gọi trong `gameplay.cjs`** | UI xong, **combat 0%** |
| `client-data/kungfu.json` | Độc Cô (`59001–59010`), Dịch Cân Kinh (`90001`), Giáng Long (`88001–88003`, `88005`) | `dugu.cjs`, `dck.cjs`, `gl18.cjs` đã cộng chỉ số tĩnh; Độc Cô chưa nối 9 hiệu ứng khắc chế combat | UI/stat xong, **combat Độc Cô 0%** |
| `client-data/mountfight.json` | 27 kỹ năng bị động (`54001–54027`) + 7 chủ động (`55001–55007`) | `mounts.cjs` loại bỏ `54010–54027`; `mount-growth.cjs` không đọc `m.skills`; `mount-combat.cjs` chỉ đánh PvE | Chủ động PvE xong, **bị động 0%** |
| `client-data/wedding.json`, `feast.json` | `6001–6004`, Song Phi `6101–6107`, Liên Chi `6201–6207` | `6101–6107` đã nối (`wedding.cjs`); `6003`/`6004` bị chặn cứng ở `gameplay.cjs` & stub ở `feast.cjs`; `6001`/`6002`/`6201–6207` chưa nối | **~25%** |
| `client-data/dazuo.json` | 4 trạng thái thiền/song tu/điều trị (`100001–100004`) | `meditation.cjs` chỉ bật/tắt `S116 LOOK_SIT`, chưa hồi HP/MP/chân khí hay Song Tu | **~15%** |
| `client-data/tuteng.json`, `amulet.json`, `jingjie.json`, `dantian.json` | Đồ Đằng, Hộ Phù, Cảnh Giới, Đan Điền | Đã có UI/chỉ số tĩnh, nhưng `tuteng.bonuses()`, `jingjie.special()`, `dantian.tiers()`, `jingjie.tiers()`, `amulet.skillLevels()`, `amulet.use()` **chưa nối vào combat/túi** | UI xong, **combat hook 0%** |
| `original-mall.json` & `publisher/goods.json` | 70 vật phẩm Mall + 4.492 vật phẩm publisher → **4.526** định nghĩa hợp nhất (`item-assets.json`: 397 mục đã khớp 100%) | `C260` chỉ xử lý 8 buff (`item-buffs.cjs`), 4 đạo cụ đặc biệt (`1013/9249/1018/1019`), 2 thuốc local (`900001/900002`), và 5 hook panel (`mounts/tuteng/weapon/dck/luckycard`) | **~2% vật phẩm tiêu hao có hiệu ứng sử dụng** |
| `client-data/shouji.json`, `twitchgift.json` | Bộ sưu tập (45 KB), Sóc Báu / Thiên Chùy Bách Luyện (11 KB) | Chưa có module server | **0%** |
| `client-data-29ee050459b0/` | 156 ID Hồn Hoàn, Lục Long, Kim Phụng Điêu, Thiên Phú | Giữ **dormant** cho build `7c1bebf98598` theo `CLAUDE.md` | Có chủ đích (dormant) |

---

## 2. Hạng mục 1 — Hệ thống Kỹ năng mới (Skills & Combat Hooks)

Tổng cộng trong `resolved-data/client-data/skilltip.json` có **150 kỹ năng** (cộng thêm **28** kỹ năng Ám Khí `2001–2028` trong `weapon.json` và **4** buff `dazuo.json`). Dưới đây là danh mục chi tiết các kỹ năng đã có dữ liệu nhưng chưa nối hoặc nối dở dang trên server:

### 1.1. Kỹ năng Môn Phái, Giang Hồ, Bang Hội & Đan Điền (`server/data/skills.json` & `server/src/gameplay/`)
1. **Lỗ hổng động cơ chiến đấu dùng chung (ảnh hưởng toàn bộ kỹ năng):**
   - **Thiếu cộng dồn `+N tầng` kỹ năng:** `server/src/combat/skill-stats.cjs:4` mới chỉ đọc `dck.skillBonus` và `gl18.skillBonus`, bỏ sót 4 nguồn đã có sẵn hàm xuất: `dantian.tiers(r)`, `jingjie.tiers(r)`, `amulet.skillLevels(r)` và bonus kinh mạch đầy `+3`. Server cũng chưa gửi gói `S1406` (`Ct.Append`) để client hiển thị `lv+N`.
   - **Lỗi đọc cấp kỹ năng trong `effects.cjs`:** `server/src/combat/effects.cjs:76,78` đọc thẳng `caster.known?.[53010]?.level` và `target.peer?.role.known?.[53011]?.level` thay vì gọi `skillLevel()`, khiến bị động Điểm Huyệt/Kháng Điểm Huyệt không nhận `+N tầng`.
   - **Thiếu Crit / Dodge và % Damage Scaling:** `gameplay.cjs:751` và `pvp.cjs:165` tính sát thương phẳng `atk + skillLevel * 10`, **không tung xúc xắc Bạo Kích (`crit`) hay Né Tránh (`dodge`)**, đồng thời bỏ qua `damage_increment_per_level` (`0.013 / 0.01 / 0.007`) đã được duyệt trong `server/config/skill-effects.json:164-296`. Hệ quả: bị động `53006`/`53007`, debuff `53023`/`53025`/`58002`, và chỉ số crit/dodge từ trang bị/thú cưỡi chưa có tác động thực tế.
   - **MP tiêu hao hardcode:** `gameplay.cjs:524,728` đang cố định `10 MP` (trừ `50000` = 0, `58001` = 1000), chưa theo công thức client `Math.round(10 + depValue * level / 10)` (`chunk-YK442HTZ.js ut()`).
   - **Không xóa hiệu ứng khi tử vong:** `death.cjs:27-32` chưa xóa debuff/buff tạm thời khi nhân vật chết (trái với `skill-effects.json:9`).
   - **Quái không phản ứng với debuff mềm:** `monster-ai.cjs:23-37` chỉ kiểm tra `effects.blocked()`, chưa áp dụng làm chậm/giảm công/giảm thủ lên AI quái.
2. **Kỹ năng Đan Điền & Giang Hồ chưa nối hoàn chỉnh:**
   - **`58005` Càn Khôn Đại Nã Di (Chuyển sát thương):** Đã cài `runtime.redirect()` ở `skill-runtime.cjs:57-63` và có unit test, nhưng **chưa được gọi** trong `gameplay.cjs` hay `pvp.cjs`.
   - **`52006–52009` (Hỗ trợ đồng đội — Cách Không Độ Khí, Phổ Độ Từ Hàng, Chiến Ý Kích Ngang, Võ Thần Lâm Thể):** `gameplay.cjs:364` đang khóa cứng `supportCast` chỉ cho bản thân (`target !== r.id && target !== 0`), chưa hỗ trợ hồi máu đồng đội mục tiêu đơn (`52006`), hồi máu nhóm AoE (`52007`, `maxTargets: 7`), và buff nhóm (`52008`/`52009`, `maxTargets: 5`).
   - **`88005` (Giáng Long thứ 4 trong `skilltip.json`):** Có trong `skilltip.json` (`w=13`) nhưng vắng mặt trong `skills.json` và `kungfu.json` (cần kiểm chứng có dùng trên build `7c1bebf98598` không).
   - **55 Sách kỹ năng (`skills.json[].book`):** `inventory.cjs` chưa có handler học kỹ năng khi người chơi dùng bí kíp trong túi.

### 1.2. Kỹ năng Binh Khí (`resolved-data/client-data/weapon.json` & `server/src/gameplay/weapon.cjs`)
- **Ám Khí — 28 kỹ năng theo tầng (`2001–2028`) + 6 debuff/DoT (`5001–5006`):**
  - `weapon.cjs:659-688` đã viết và export `fire()` (phát gói `S792`), nhưng **chưa có nơi nào gọi trong `gameplay.cjs`**.
  - 6 hiệu ứng `5001–5006` (Trúng độc, Chảy máu, Định thân, Giảm tốc, v.v.) đã có trong `skilltip.json` và `skill-timing.json` (`baseMs: 1300`) nhưng chưa có bảng quy tắc hiệu ứng & xử lý áp dụng khi Ám Khí kích hoạt.
- **Cung Tiễn — 7 kỹ năng (`57001–57007`):**
  - `57001` Liên Châu Tiễn, `57002` Xuyên Thích Tiễn, `57003` Dụ Đạo Tiễn, `57004` Âm Phong Tiễn, `57005` Liệt Hỏa Tiễn, `57006` Trầm Thụy Tiễn, `57007` Cung Hậu Nghệ.
  - `weapon.cjs` đã export `bowFire()` (phát gói `S793`), nhưng **chưa gọi trong `gameplay.cjs`**, chưa trừ mũi tên (`31101–31306`), và chưa áp dụng hiệu ứng từng loại tên (Thường / Bạc / Vàng).
- **Động Tiêu — 7 kỹ năng bị động khắc chế Cung (`7001–7007`):**
  - Dữ liệu `dongxiao[].counters` (`57001–57006`) và `percentCounter` (`8/14/21/30%`) đã có sẵn trong `weapon.json:1289-2261` nhưng chưa có dòng code combat nào kiểm tra khi mục tiêu bị bắn tên.
- **Thiếu chỉ số Binh Khí trong `stats()` và `timing.cjs`:**
  - `weapon.bonuses(r)` trả về `{ atk, def, hp, mp, sp, crit, attackSpeed, atkScale, defScale }`, nhưng `gameplay.cjs:302-304` **bỏ rơi `attackSpeed`, `atkScale`, `defScale`**.

### 1.3. Kỹ năng Công Pháp, Đồ Đằng & Cảnh Giới
- **Độc Cô Cửu Kiếm (`59001–59010`):** `dugu.cjs` mới chỉ cộng chỉ số phẳng, chưa nối 9 kỹ năng khắc chế trong `kungfu.json:413-654` (giảm bạo kích đối phương, phá chiêu, v.v.) và chiêu tổng `59010`.
- **Đồ Đằng (`tuteng.cjs:100-109`):** Hàm `tuteng.bonuses()` (`attackPct`, `reflectPct`, `ignoreDefPct`, `reducePct`) đã viết sẵn nhưng **0 lời gọi** trong `gameplay.cjs` / `pvp.cjs`.
- **Vị Liệt Tiên Ban (`jingjie.cjs:76-78`):** Hàm `jingjie.special()` (10% miễn nhiễm sát thương 3s, +20% DEF, +50% HP) đã viết sẵn nhưng **0 lời gọi** trong `gameplay.cjs` / `pvp.cjs`.

### 1.4. Kỹ năng Thú Cưỡi (`resolved-data/client-data/mountfight.json` & `server/data/mount-skills.json`)
- **27 kỹ năng bị động (`54001–54027`):**
  - `mounts.cjs:72` chỉ đưa `54001–54009` (9 kỹ năng thú cưỡi) vào `supportedSkills`, **loại bỏ hoàn toàn 18 kỹ năng thú chiến (`54010–54027`)**.
  - Quan trọng hơn, `mount-growth.cjs:21-29` và `mounts.cjs:127` **không hề đọc `m.skills`**, nên hiện tại **cả 27/27 kỹ năng bị động thú cưỡi đều cộng 0 chỉ số**. (Lưu ý: `mountfight.json` chỉ có ID/tên/icon, không có hệ số số học → cần định nghĩa bảng công thức `LOCAL` rõ ràng).
- **7 kỹ năng chủ động (`55001–55007`):**
  - `mount-combat.cjs:4` mới chỉ lấy mục tiêu là quái (`dummies`), chưa hỗ trợ PvP.
  - `55001` (Mã Nãi) tặng vật phẩm `900025` (Sữa Ngựa) vào túi (`gameplay.cjs:165`), nhưng `inventory.cjs:412` không cho uống `900025` (xem Hạng mục 2).

### 1.5. Kỹ năng Phu Thê & Ngồi Thiền (`wedding.json`, `feast.json`, `dazuo.json`)
- **`6001` Phong Vũ Đồng Chu:** Chưa nhân thêm EXP khi vợ/chồng đánh quái cùng bản đồ (`gameplay.cjs:75` chỉ nhân `itemBuffRules.expMultiplier`).
- **`6002` Hòa Hợp Song Tu & `100001–100004` (`dazuo.json`):** `meditation.cjs` chưa có vòng tick hồi HP/MP/chân khí và chưa hỗ trợ trạng thái Song Tu với phối ngẫu.
- **`6003` Thủ Hộ & `6004` Hợp Bích:** Đang bị chặn cứng ở `gameplay.cjs:365,699` (thông báo cũ từ trước khi có `wedding.cjs`), trong khi `feast.cjs:170-180` (`C1167`) chỉ xử lý như no-op tính cooldown phát `S1179`.
- **`6201–6207` Liên Chi (chia sẻ hiệu quả uống thuốc giữa phu thê):** Chưa nối vào `inventory.cjs:412-420` và `item-buffs.cjs:45-53`.
- *(Đã hoàn tất)*: `6101–6107` Song Phi (dịch chuyển tới phối ngẫu) đã hoạt động qua `wedding.cjs:328-337` (`C897`).

---

## 3. Hạng mục 2 — Hệ thống Vật phẩm mới (Items, `drugType: 0`, Gear & Treasures)

### 3.1. Thống kê đối chiếu dữ liệu vật phẩm

| Tập dữ liệu | Tổng số mục | `drugType === 0` | `drugType > 0` | Ghi chú |
|---|---:|---:|---:|---|
| `server/data/original-items.json` | 92 | **87** | 5 (`2001–2005`: `drugType: 12`) | Gồm cung/tiêu, mũi tên, bí kíp cung, ngọc bội phu thê, trang bị mẫu, nguyên liệu |
| `resolved-data/original-mall.json` | 70 | **65** | 5 (`2007`: `12`; `2018–2021`: `53–56`) | Đa số đạo cụ Mall đang rơi vào thông báo *"chưa được triển khai"* ở `inventory.cjs:411` |
| `server/data/item-assets.json` | 397 | — | — | Chứa metadata hiển thị (`icon`, `iconBig`, `quality`, `look`, `ground`); **397/397 đã khớp** vào catalog |
| `resolved-data/publisher/goods.json` | 4.492 | ~4.489 | 3 (`30101`: `16`, `30201`: `17`, `30301`: `18`) | Hợp nhất thành **4.526** định nghĩa trong `inventory.itemDefinitions` |
| **Tổng hợp `itemDefinitions`** | **4.526** | **4.509** | **17** | Chỉ có ~20 ID tiêu hao có hiệu ứng thực tế khi bấm dùng (`C260`) |

### 3.2. Nhóm 1 — Thuốc hồi phục & Thuốc Buff đang bị chặn hoặc `drugType: 0`
1. **Thuốc đã có `drugType > 0` nhưng bị `inventory.cjs:412` chặn cứng:**
   - `inventory.cjs:412` đang viết: `if (![900001, 900002].includes(d.id) || !d.drugType ...)` — vô tình **chặn toàn bộ 4 thuốc hồi phục hợp lệ khác**:
     - `30101` **Quy Đơn** (`drugType: 16`, hồi 250 HP — thuốc gốc từ `goods.json`).
     - `30201` **Ninh Hoàn** (`drugType: 17`, hồi 100 MP — thuốc gốc từ `goods.json`).
     - `30301` **Linh Lộ** (`drugType: 18`, hồi 50 SP/thể lực — thuốc gốc, `inventory.cjs:414` cũng chưa xử lý nhánh `drugType === 18` cho `pp`!).
     - `900025` **Sữa Ngựa (local)** (`drugType: 16`, hồi 300 HP — nhận từ kỹ năng `55001` Mã Nãi).
   - Đồng thời, `supply()` của `auto.cjs` (`gameplay.cjs:342-344`) chỉ quét cứng `[900001, 2014]`, `[900002, 2015]`, `[2016]`, không tự uống được các thuốc gốc `30101/30201/30301/900025`.
2. **Thuốc/Buff trong `original-mall.json`, `original-items.json` và `goods.json` đang để `drugType: 0` chưa có hiệu ứng:**
   - **Buff tăng tốc độ tu luyện / EXP / Chân khí / Liên trảm:**
     - `1102` **Chân Khí x2** (`kind: 3`, `drugType: 0`, 1 giờ ngồi thiền x2 chân khí) — chưa có rule trong `item-buffs.cjs`.
     - `1103` **Exp Thú Cưỡi x2** (`kind: 3`, `drugType: 0`, 1 giờ x2 EXP thú cưỡi & thú chiến) — chưa có rule.
     - `1111` **Liên Trảm Đơn** (`kind: 3`, `drugType: 0`, +30 phút thời gian buff liên trảm) — chưa nối vào `pve-combo.cjs`.
     - `1216` **Kinh Nghiệm Đơn x5** & `1217` **Kinh Nghiệm Đơn x10** (`kind: 3`, `drugType: 0`) — `item-buffs.cjs` mới chỉ có `1101` (x2).
     - `1015` **Bùa Bế Quan** (`kind: 9`, `drugType: 0`, hiệu quả bế quan x2) — cần kiểm tra/nối `biguan.cjs`.
     - `80000` **Võ Lâm Lệnh (Tuần)** (`kind: 3`, `drugType: 0`, 7 ngày đặc quyền VIP/thẻ tuần).
     - `900003` **Cường Thân Dược (local)** (`original-items.json`, `drugType: 0`) & `30403` **Hắc Ngọc Đoạn Tục Cao**.
   - **Đơn dược tăng EXP/Tu vi trực tiếp (`drugType: 12` hoặc `kind: 3`):**
     - `2001–2005` **Sơ/Trung/Cao/Đặc/Tôn Tu Đơn** (`drugType: 12`, giá trị `10k–500k`) và `2007` **Lệnh Ân Sư** (`drugType: 12`, `50M`): cần kiểm tra rõ việc dùng trực tiếp từ túi (`C260`) hay chỉ dùng qua `mentor.cjs`, tránh để người chơi bấm dùng trong túi không có phản hồi.

### 3.3. Nhóm 2 — Trang bị (`kind: 2`, 2.063 mục)
1. **1.745 / 2.063 trang bị có `position: 0`:** Phần lớn trang bị nhập từ `publisher/goods.json` (ví dụ cờ/kỳ/vũ khí/phòng cụ cấp cao như `118940`, `118941`...) đang có `position: 0`, khiến `C261` (`inventory.cjs:355`: `d.position < 21`, gắn vào `item.slot = d.position`) **không thể mặc** hoặc ghi đè slot 0. Cần rà soát phân loại `position` (slot 1–20 cho nhân vật, 21–31 cho thú cưỡi) hoặc lọc rõ trang bị ngoại hình/không mặc được.
2. **`inventory.bonuses(r)` bỏ sót 6 dòng chỉ số trang bị:** `inventory.cjs:166-173` chỉ cộng `attack`, `defence`, `hp`; **bỏ qua hoàn toàn `mp`, `sp`, `crit`, `dodge`, `attackSpeed`, `moveSpeed`** của trang bị nhân vật (trong khi `mountBonuses` ở dòng 435 lại cộng đủ cả 9 dòng!).
3. **Chưa kiểm tra điều kiện cấp & môn phái khi mặc:** `inventory.cjs:355` đang viết `(r.level || 1) >= 1` (luôn đúng), chưa kiểm tra `d.limitGrade` và `d.party` khi mặc trang bị nhân vật.

### 3.4. Nhóm 3 — Vật phẩm Nâng cấp, Đạo cụ Hệ thống & Bí Kíp (`drugType: 0`)
- **Hook bị bỏ sót trong chuỗi `useMount` (`gameplay.cjs:142`):**
  - `amulet.cjs:322` đã có hàm `use()`, nhưng `gameplay.cjs:142` chỉ gọi `mounts.use || tuteng.use || weapon.use || dck.use || luckycard.use` → **thiếu `amulet.use`**, khiến `9106` Tụ Linh Châu và 10 loại Xá Lợi (`10001–10010`, `kind: 23`) không kích hoạt được khi bấm dùng từ túi.
- **Đạo cụ Mall phổ biến chưa có handler `C260` (đang rơi vào thông báo lỗi ở `inventory.cjs:411`):**
  - `1012` **Loa Nhỏ** (`kind: 7`): phát thông báo kênh thế giới.
  - `1014` **Thưởng Phạt Lệnh** (`kind: 9`): giảm độ khó / tăng thưởng nhiệm vụ.
  - `1017` **Tẩy Tủy Đơn** (`kind: 9`): tẩy điểm tiềm năng (đã có `C372` trừ điểm nhưng chưa nối đạo cụ tẩy toàn bộ).
  - `1201` **Hoa Hồng Đỏ** (`kind: 9`): hồi sinh tại chỗ khi tử vong / tặng hảo hữu tăng độ thân mật.
  - `2031–2034` **Thanh Long / Bạch Hổ / Chu Tước / Huyền Vũ Lệnh** (`kind: 1`): nộp cống hiến bang hội.
  - `9101` / `9102` **Búp Bê Chân Khí (Trống / Đầy)** (`kind: 16/1`): nạp/rút chân khí để giao dịch.
  - `722151` **Thẻ Đổi Tên** (`kind: 13`): đổi tên nhân vật.
  - `9164` **Bùa Mở Rộng Bang** (`kind: 35`), `1219` **Thẻ Mua Hàng** (`kind: 25`), `9214` **Thú Cưỡi Thần Đơn** (`kind: 36`), `9546/9547/9561` **Đan Điền / Cung Tiễn / Nhục Thân Thần Đơn (Cao)** (`kind: 45`).
- **55 Bí Kíp / Sách kỹ năng (`kind: 5`, `skills.json[].book`):** Tất cả đang có `drugType: 0`, chưa có handler học kỹ năng tương ứng khi sử dụng qua `C260`.

### 3.5. Nhóm 4 — Bảo vật, Rương quà, Tầm bảo & Bàn Quay (`drugType: 0`)
Trong 4.526 định nghĩa có lượng lớn vật phẩm mở thưởng/bảo vật chưa có logic mở rương hoặc bảng rơi:
- **Tầm bảo (`kind: 20` & `kind: 26`):** `3100` Thông Lam, `3200` Thông Lục, `3300` Thông Tím; `3011–3015` Thông Vàng (Kinh Nghiệm, Chân Khí, Bí Kíp, Đá Quý, Đầy Sao).
- **Rương báu & Kho báu (`kind: 15`, `kind: 17`, `kind: 37`):** `3001` Rương Tứ Linh, `3002` Thiên Cơ Tỏa, `7004` Túi Phúc, `9180` Kho Báu Vô Tận + `9181` Đá Thiên Nhãn, `9221` Rương Tử Kim, `9001/9002` Tàng Bảo Đồ (Thường/Hiếm), `9149` Hộp Tân Xuân.
- **Lễ bao / Hộp quà / Hồng bao (`kind: 11`: 223 mục; `kind: 22`: 7 mục; `kind: 3` hộp EXP):** `7003` Bó Hoa Hồng (mở ra 6 loại hoa hồng), `7006–7009` Hồng Bao/Túi Event, `1325` / `2035–2038` Hộp Kinh Nghiệm, `3401/7033/7043/7483/7504` Túi/Hộp quà.
- **Bàn Quay (`kind: 51`: 5 mục):** `9953` Bàn Quay Tinh Thạch, `41431`/`42155` Chìa Bàn Quay, `722245` Bàn Quay Hoàng Đạo, `723561` Vương Giả Tinh Thạch.

---

## 4. Hạng mục 3 — Tối ưu Chiến đấu & Hiệu ứng (`timing.cjs` & Hoạt ảnh Client)

### 4.1. Phân tích cơ chế hiện tại trên Server (`server/src/combat/timing.cjs`, `gameplay.cjs`, `auto.cjs`, `app.cjs`)

1. **Công thức trong `timing.cjs`:**
   - `attackSpeed(r)`:
     ```js
     speed = 100 + (r.attackSpeedBonus || 0) + mounts.bonuses(r)[7];
     if (active(53019)) speed /= 1.3;
     return clamp(Math.floor(speed), 1, 65535);
     ```
     *(Thiếu `weapon.bonuses(r).attackSpeed` và tốc độ đánh từ trang bị/ngọc Phỉ Thúy trong `inventory.bonuses(r)`.)*
   - `cooldown(r, def)` (khớp với `Bt()` trong `client/.../chunk-YK442HTZ.js`):
     $$\text{cooldown} = \max\!\left(1,\ \left\lfloor \frac{\text{baseMs}}{(1 + \text{attackSpeed}/1000) \cdot 3} \right\rfloor\right)$$
   - `actionDelay(r)` (GCD khóa `r.combat.castUntil`):
     $$\text{actionDelay} = \max\!\left(40,\ \left\lfloor \frac{880}{1 + \text{attackSpeed}/1000} \right\rfloor\right)$$

2. **Luồng tung chiêu & Tick:**
   - `gameplay.cjs:724-744`: Kiểm tra `now < castUntil || now < cooldowns[skill]` → nếu sớm hơn dù chỉ 1 ms sẽ **lặng lẽ bỏ qua gói `C200`** (không trả lỗi, không xếp hàng chờ). Khi hợp lệ: đặt `castUntil = now + actionDelay(r)`, gửi `S213` (CD), gửi `S214` (Cast) với **`hitMs = 200` hardcode** cho mọi mục tiêu, và **ngay lập tức** gửi `S109` (Damage) + `S110` (HP) trong cùng tick.
   - `app.cjs:420`: Vòng lặp `autoTimer` chạy bằng `setInterval(..., 50)` (chu kỳ 50 ms) gọi `gameplay.tick(ws)` và `auto.tick(ws)`.

### 4.2. Phân tích cách Client xử lý Hoạt ảnh Tung Chiêu (`client/.../main.js` & `chunk-YK442HTZ.js`)

Kiểm tra trực tiếp mã client build `7c1bebf98598` (`main.js` quanh offset `42800–47800` và `103589–104500`):
- **Khi nhận `S214` (`Ct.Cast`):**
  1. Đọc `attackerId`, `skillId`, danh sách `{ targetId, hitMs }` → phát sự kiện `{ attackerId, targetId, skill, landAt: now + max(hitMs) }`.
  2. Đẩy vào ring-buffer pool `Pg` (`Nc = 32` slot) và gọi ngay:
     - `caster.faceTo(target.tx, target.ty)`
     - `if (!caster.jumping) caster.playAction(ado, now, true)` — **tham số `true` ép reset hoạt ảnh tấn công (`ado`) về frame 0 ngay lập tức!**
     - Đặt thời điểm bắn VFX + âm thanh: `launchAt = now + Og(caster)`.
- **Hàm `Og(caster)` (`main.js:42882`):**
  ```js
  // kz = 3, yz = 360 (0x168)
  function Og(entity) {
    if (entity.jumping) return 0;
    const act = entity.sprite?.loaded ? entity.sprite.getAction(ado) : null;
    if (act) return Math.max(act.frames - 3, 0) * Math.max(act.frameMs, 16);
    return 360;
  }
  ```
  **Phát hiện then chốt:** Client **không hề scale `act.frameMs` hay `Og(caster)` theo `attackSpeed`!** Thời gian chờ vung chiêu (`launchAt`) luôn cố định khoảng **250–360 ms** và toàn bộ chu kỳ vung vũ khí (`act.frames * act.frameMs`) cố định khoảng **420–600 ms**.

### 4.3. Bảng đối chiếu lệch pha theo mốc `attackSpeed`

| `attackSpeed` | CD chiêu thường (`baseMs=1000`) | CD chiêu phái (`baseMs=1800`) | `actionDelay(r)` (GCD) | `Og(caster)` client (~360ms) | Hiện tượng thực tế người chơi thấy |
|---:|---:|---:|---:|---:|---|
| **100** (mặc định) | 303 ms | 545 ms | **800 ms** | ~360 ms | Icon chiêu hết CD sau 303 ms nhưng bấm tay bị server **nuốt lệnh suốt 497 ms** vì `actionDelay = 800 ms` quá lớn so với CD |
| **500** | 222 ms | 400 ms | **586 ms** | ~360 ms | Vẫn bị nuốt lệnh 186–364 ms giữa lúc icon sáng lại và `castUntil` |
| **1.000** | 166 ms | 300 ms | **440 ms** | ~360 ms | Tạm khớp animation, nhưng auto bị lượng tử hóa 50 ms thành 450 ms |
| **2.000** | 111 ms | 200 ms | **293 ms** | ~360 ms | `S214` đến sớm hơn `Og` → **cắt ngang animation về frame 0** trước khi tay vung tới điểm đánh; số dame `S109` hiện sớm hơn VFX 293–360 ms |
| **5.000** | 55 ms | 100 ms | **146 ms** | ~360 ms | **Giật/khựng tay liên tục (twitching)** ở 2 frame đầu; `autoTimer` 50 ms biến 146 ms thành 150 ms; pool `Pg` (32 slot) dồn ứ khi đánh AoE đông người |
| **10.000+** | 30 ms | 54 ms | **80 ms → 40 ms** | ~360 ms | Animation hỏng hoàn toàn; spam `S214` + `S109` dồn dập; `autoTimer` 50 ms làm nhịp auto nhảy cóc 50/100 ms |

### 4.4. Phương án Tối ưu Đề xuất (2 lớp, đảm bảo mượt ở mọi tốc độ đánh)

#### Lớp 1 — Tối ưu phía Server (`timing.cjs`, `gameplay.cjs`, `auto.cjs`, `app.cjs`)
1. **Hợp nhất đầy đủ nguồn `attackSpeed`:** Cộng thêm `weapon.bonuses(r).attackSpeed` và `inventory.bonuses(r).attackSpeed` (trang bị + ngọc Phỉ Thúy) vào `timing.attackSpeed(r)`, đồng bộ qua `S101`/sheet.
2. **Cân chỉnh `actionDelay(r)` khớp với `cooldown`:**
   - Hiện tại `cooldown` chia `/ 3` còn `actionDelay` dùng `880` (gấp ~2.6× CD chiêu thường), gây cảm giác "bấm không ăn chiêu" ngay từ cấp 1.
   - Đề xuất: điều chỉnh đường cong `actionDelay(r)` (ví dụ công thức đồng bộ hệ số `/ 3` hoặc ngưỡng sàn `120–150 ms` có thể cấu hình trong `skill-timing.json`) sao cho `actionDelay <= minAttackCooldown` ở tốc độ thường, và không tụt quá thấp xuống 40 ms gây tràn gói/vỡ animation ở tốc độ siêu cao.
3. **Cast Input Buffer (Hàng đợi đệm 60–80 ms cho `C200`):**
   - Nếu gói `C200` từ người chơi đến khi `castUntil - now <= 80 ms`, thay vì lặng lẽ drop, server lưu `{ skill, target, expireAt }` vào `ws.pendingCast` và tự thực thi ngay trong `gameplay.tick(ws)` khi `now >= castUntil`. Triệt tiêu hoàn toàn cảm giác "hụt chiêu" do jitter mạng hoặc bấm sớm vài chục ms.
4. **Đồng bộ `hitMs` động trong `S214`:**
   - Thay `u16(200)` cố định ở `gameplay.cjs:744` bằng `hitMs` tính theo `actionDelay(r)` (ví dụ `clamp(Math.floor(actionDelay(r) * 0.45), 40, 200)`), giúp sự kiện `landAt` phía client bám sát nhịp đánh thực tế.
5. **Tăng độ phân giải vòng lặp combat/auto (`app.cjs:420`):**
   - Giảm chu kỳ `autoTimer` từ `50 ms` xuống `20 ms` (hoặc giữ `50 ms` cho tác vụ nhẹ và dùng tick `20 ms` cho `pendingCast` + `auto.tick`), giảm sai số lượng tử hóa từ ±50 ms xuống ±20 ms (cần kiểm tra lại `PACKET_RATE`/`PACKET_BURST` và CPU trong test).

#### Lớp 2 — Serve-time Client Patch tùy chọn (`server/src/client-patches.cjs`, tắt được bằng `CLIENT_PATCHES=0`)
Vì không sửa trực tiếp `client/`, mọi tối ưu hiển thị hoạt ảnh đều có thể áp dụng an toàn bằng exact-string patch trong `client-patches.cjs`:
1. **Scale tốc độ phát hoạt ảnh `ado` và `Og(entity)` theo `attackSpeed`:**
   - Tính hệ số tốc độ `animScale = clamp(1 + attackSpeed / 1000, 1, 3.5)` (hoặc tính theo tỉ lệ `actionDelay`).
   - Chia `act.frameMs` và giá trị trả về của `Og(entity)` cho `animScale` (giữ sàn `frameMs >= 16 ms` cho 60 FPS).
   - **Kết quả:** Khi tốc độ đánh tăng, nhân vật vung kiếm/đao nhanh và dứt khoát hơn thật sự, hiệu ứng VFX nổ đúng thời điểm vung tay, khớp với số sát thương `S109`!
2. **Chống giật/cắt ngang animation ở tốc độ đánh cực cao (`> 6–8 đòn/giây`):**
   - Khi `playAction(ado, now, true)` được gọi lại lúc hoạt ảnh `ado` hiện tại mới đi chưa quá 40% chu kỳ, cho phép tiếp tục chu kỳ vung mượt (hoặc xen kẽ vòng lặp không reset đột ngột về frame 0) trong khi vẫn phát đầy đủ VFX/sát thương của đòn mới.

---

## 5. Đề xuất Thứ tự Ưu tiên Triển khai (Chờ duyệt)

> Mọi giai đoạn đều giữ nguyên tương thích giao thức `7c1bebf98598` và **bắt buộc pass toàn bộ `npm test`** *(baseline chạy thử trên môi trường hiện tại trước khi sửa code: 576 test — 548 pass, 24 fail, 4 cancelled; cần kiểm tra nguyên nhân 24 fail môi trường trước khi bắt đầu code)*.

| Đợt | Ưu tiên | Phạm vi công việc chính | Tác động người chơi | Rủi ro hồi quy test |
|---|---|---|---|---|
| **Đợt 1** | **P0 — Nền tảng & Sửa lỗi chặn ngay** | • Sửa `inventory.cjs:412` cho uống `30101/30201/30301/900025` + hỗ trợ `drugType: 18` (SP) + cập nhật `auto.cjs` `supply()`<br>• Nối `amulet.use()` vào `gameplay.cjs:142`<br>• Hợp nhất `+N tầng` trong `skill-stats.cjs` (`dantian`, `jingjie`, `amulet`, `meridian`) & sửa `effects.cjs:76,78`<br>• Nối `58005` (`runtime.redirect()`) + mở khóa `6001`, `6003`, `6004` (Phu Thê)<br>• Cộng đủ `attackSpeed/atkScale/defScale` từ `weapon.bonuses` và đủ 9 chỉ số trang bị trong `inventory.bonuses` | Rất cao — mở khóa ngay hàng loạt tính năng đã có sẵn code/UI | Thấp (cần kiểm tra `skill-stats.test.cjs`, `inventory.test.cjs`, `wedding.test.cjs`) |
| **Đợt 2** | **P1 — Tối ưu Chiến đấu & Hiệu ứng (Hạng mục 3)** | • Cân chỉnh `timing.cjs` (`actionDelay` vs `cooldown`, cộng đủ `attackSpeed`)<br>• Thêm Cast Input Buffer (60–80 ms) + `hitMs` động trong `S214`<br>• Tối ưu độ phân giải `autoTimer` (50 ms → 20 ms)<br>• Thêm serve-time patch trong `client-patches.cjs` scale `Og()` và `frameMs` hoạt ảnh `ado` theo `attackSpeed` | Rất cao — cảm giác đánh mượt rõ rệt ở cả cấp thấp lẫn tốc độ đánh cao | Trung bình (cần rà soát test `timing`, `auto`, `multiplayer`, `client-patches`) |
| **Đợt 3** | **P1 — Hệ thống Kỹ năng Binh Khí, Thú Cưỡi & Combat Depth (Hạng mục 1)** | • Nối `weapon.fire()` (Ám Khí `2001–2028` + `5001–5006`), `weapon.bowFire()` (Cung `57001–57007` + trừ tên), Động Tiêu `7001–7007`<br>• Thêm Crit/Dodge roll & % skill damage scaling (có inject RNG để giữ ổn định test)<br>• Nối Độc Cô `59001–59009`, `tuteng.bonuses()`, `jingjie.special()`, xóa debuff khi chết (`death.cjs`)<br>• Hỗ trợ `52006–52009` cho đồng đội/nhóm<br>• Kích hoạt 27 kỹ năng bị động thú cưỡi (`54001–54027`) + PvP cho `55001–55007`<br>• Học 55 sách kỹ năng qua `C260` | Rất cao — hoàn thiện chiều sâu chiến đấu sát bản gốc | Cao (nhiều test combat assert số dame cố định → cần thiết kế test-safe) |
| **Đợt 4** | **P2 — Hệ thống Vật phẩm tiêu hao, Buff & Bảo vật (Hạng mục 2)** | • Thêm rule buff Mall (`1102`, `1103`, `1111`, `1216`, `1217`, `1015`, `80000`)<br>• Thêm handler đạo cụ Mall (`1012` Loa Nhỏ, `1017` Tẩy Tủy Đơn, `1201` Hoa Hồng Đỏ, `2031–2034` Lệnh Bang, `9101/9102` Búp Bê Chân Khí, `722151` Thẻ Đổi Tên)<br>• Hệ thống mở Rương/Hộp quà/Lễ bao/Tầm bảo (`kind: 11, 15, 17, 20, 22, 26, 51`) dùng bảng rơi `LOCAL` rõ ràng<br>• Chuẩn hóa `position` & kiểm tra `limitGrade`/`party` cho trang bị `kind: 2` | Cao — biến toàn bộ Mall & đồ rơi thành vật phẩm dùng được thật | Thấp–Trung bình |
| **Đợt 5** | **P3 — Hoàn thiện phụ trợ** | • Ngồi thiền hồi HP/MP/chân khí & Song Tu (`6002`, `100001–100004`), Liên Chi (`6201–6207`)<br>• Công thức MP gốc `ut()`, giải mã & gửi `S1406` (`Ct.Append`)<br>• AI quái phản ứng với debuff mềm; tùy chọn mở rộng `shouji.json` / `twitchgift.json` | Trung bình — tăng độ trau chuốt | Thấp |

---

## 6. Điểm cần bạn duyệt trước khi bắt tay vào code

1. **Thứ tự ưu tiên các Đợt (1 → 5):** Bạn muốn đi theo đúng thứ tự đề xuất (Đợt 1 → Đợt 2 → Đợt 3 → Đợt 4 → Đợt 5), hay muốn ưu tiên riêng một hạng mục nào trước (ví dụ làm **Hạng mục 3 — Tối ưu chiến đấu** ngay trước)?
2. **Serve-time Client Patch (`client-patches.cjs`) cho Hạng mục 3:** Bạn có đồng ý áp dụng patch nhẹ trên đường phục vụ `main.js` (scale tốc độ hoạt ảnh tấn công theo `attackSpeed`, tắt được qua `CLIENT_PATCHES=0`) hay chỉ muốn tối ưu thuần túy phía server?
3. **Các công thức `LOCAL` chưa có số gốc trong client** (tỉ lệ crit/dodge, hệ số bị động thú cưỡi `54001–54027`, bảng rơi rương/tầm bảo): Xác nhận cho phép đặt trong `server/data/*.json` với nhãn `LOCAL` rõ ràng theo đúng quy ước `CLAUDE.md`.
