# Feature unlocks (quest gates removed)

The original server opened several systems only after a quest. This server has one captured quest
(`4010`), so any such gate can never be passed. Owner rule: every quest-gated feature is open for
every character; level gates stay. This file lists every gate found in client build
`7c1bebf98598`, what it reads, and how it was removed.

How the gates were found: every chunk was decoded with its string table inlined (the method in
`docs/CLIENT-CHUNKS.md`), then searched for "nhiệm vụ" / "chưa mở" / `未开启功能` copy, for every
reader of `game.features`, and for every per-system `have` / `open` / `unlocked` flag a panel checks
before opening. The client keeps no list of completed quests (the quest store only holds active
ones), so no gate compares task ids: **every quest gate is driven by server data**. The client
patches below only fix the copy that still told players to do a quest.

## Gates and how each was removed

| Feature | Mechanism | Where in the client | Removed by |
|---|---|---|---|
| Công pháp tab (whole tab in the character window) and its three pages: Dịch Cân Kinh, Độc Cô 9 Kiếm, GL 18 Chưởng | `game.features.get(id) === true` for `0x82a` (2090), `0x816` (2070), `0x81d` (2077). The map is filled only by **S 1190**; the local server never sent it, so the map was empty and the tab was hidden for everyone ("Tính năng hiện chưa mở"). | `main.js`, `kungfu` plugin: `Bi` table, `al7()` / `alf()` | `gameplay/unlocks.cjs` sends S 1190 at login with these ids open |
| Đan điền guide step, Chiến hồn guide step, Thích Khách guide step | same map: `Fc = {cisha: 0x7d2, chienhon: 0x810, dck: 0x82a, dantian: 0x82c}` checked by `Gc()` in the guide (`kx` steps `dan-dien`, `chien-hon`, `thich-khach`) | `main.js`, guide | same S 1190 (2002, 2064, 2092 open) |
| Ám khí (Binh khí tab) | **S 781** `have`. The tab's `block('anqi')` refuses with "Hoàn thành nhiệm vụ phụ tuyến cấp 14 có thể nhận được Ám khí" while `have` is 0, and the request op (C 780 op 1) is only sent once a tab is already open, so the old "grant on request" in `weapon.cjs` could never run: the panel was unreachable. | `chunk-X7RXBXQZ.js`, class `Mt` (`block`, `enter`), page `nt.setActive` | `weapon.unlock()` grants grade 1 at level ≥ 14, at login and (via `unlocks.tick`) the moment the level is reached; then S 781 is re-sent |
| Cung tiễn | **S 785** `id > 0`; tip "Hoàn thành nhiệm vụ phụ tuyến cấp 60 có thể nhận được Cung tên" | same class, `block('bow')` | `weapon.unlock()` grants bow 1 (Long Thiệt Cung) at level ≥ 60 the same way. Using a better bow item still upgrades it. |
| Binh khí sub-tabs | **S 795** `anqi/bow/xiao` flags (`features[tab] !== false`) | same class, `isOpen` | already sent as 1/1/1 by `weapon.cjs` |
| Đan điền page | **S 754** `open` ("Chức năng chưa mở") and `unlocked` ("Hoàn thành nhiệm vụ phụ tuyến cấp 65 có thể tu luyện cấp kế tiếp") | `main.js`, page `Bf.render` | already always 1 in `dantian.cjs` (see `PROTOCOL-DAN-DIEN.md`) |
| Cảnh giới page | state `open` (the original tied it to the Tàng Kinh Các dungeon) | `main.js`, meridian plugin `alv()` | already always 1 in `jingjie.cjs` (see `PROTOCOL-CANH-GIOI.md`) |
| Viewing another player's Ám khí | S 783; copy "Đối phương chưa hoàn thành nhiệm vụ phụ tuyến cấp 14, không thể xem" | `chunk-X7RXBXQZ.js`, `ie.viewNone` | follows from the Ám khí grant; copy patched |

Server side: no gameplay module checks a completed quest. The only uses of `role.tasks` outside
`tasks.cjs` are the admin editor. The quest-to-quest `premise` chain inside `tasks.cjs` is quest
logic and stays. Hoa Sơn, Đồ Đằng, Danh vọng, Sư đồ, Kết hôn, Đấu trường and Bang hội were written
without quest gates (their `PROTOCOL-*.md` files say so).

### S 1190 FeatureList

`u16 n × {i32 id, u8 open, i32 request}`, read by the `eventbar` plugin in `main.js`, which replaces
`game.features` with it on every packet and emits `game:features`. `request` is only read for ids
≤ 100 (the "Nhận quà" gift-event countdown). Ids the client checks:

| id | what it shows | state |
|---|---|---|
| 1..100 | "Nhận quà" gift-event button (`XIANSHI_MAX`), guide `nhan-qua` | closed: no gift-event system |
| 105 (`0x69`), 107 (`0x6b`) | mount upgrade "Thần" buttons | closed: operator/VIP switch, not a quest |
| 2002 | Thích Khách guide step | **open** |
| 2064 | Chiến hồn guide step | **open** |
| 2070 | Công pháp → Độc Cô 9 Kiếm | **open** |
| 2077 | Công pháp → GL 18 Chưởng | **open** |
| 2090 | Công pháp → Dịch Cân Kinh, guide `dan-dien` | **open** |
| 2092 | guide `dan-dien` | **open** |
| 2099 | event-bar "Bảng Xếp Hạng" button | closed: operator switch |
| 2221 | "Tiền Trang Chi Mộng" button | closed: system not implemented |
| 3004 | "Đoạn Chiến Thương" button | closed: system not implemented |
| 3005 | "Điểm danh" button | closed: system not implemented |

The closed ones are activity switches, not quest locks; opening them would show buttons for panels
nobody answers. Add an id to `FEATURE` in `unlocks.cjs` when its system exists.

## Client patches (`server/src/client-patches.cjs`)

The mirror under `client/` is never edited. The static handler in `app.cjs` passes every text file
served from the CDN mirror through `apply()` right after the domain rewrite. Each patch is an
exact-string replacement keyed by the file's path under `client/cdn-mct.tepaylink.vn/h5/` and must
match exactly once; if any patch of a file does not, the whole file is served unpatched and one
warning is logged (`[client-patches] <file>: <id> (khớp N lần, cần đúng 1) …`). `CLIENT_PATCHES=0`
disables the layer. Patched responses carry `Cache-Control: no-cache` and an `ETag` of the patched
bytes (304 on `If-None-Match`), so a browser never keeps an unpatched or older copy.

The chunks keep their strings in an encoded table, so each patch swaps the decoder call at the use
site for a string literal:

| id | file | replaces | with |
|---|---|---|---|
| `anqi-tip` | `chunk-X7RXBXQZ.js` | `'anqiTip':d(0x424)` (quest copy) | "Nhân vật đạt cấp 14 sẽ nhận được Ám khí" |
| `bow-tip` | `chunk-X7RXBXQZ.js` | `'bowTip':d(0x3b8)` | "Nhân vật đạt cấp 60 sẽ nhận được Cung tên" |
| `anqi-view-none` | `chunk-X7RXBXQZ.js` | `'viewNone':d(0x490)` | "Đối phương chưa có Ám khí, không thể xem" |
| `dantian-tip` | `chunk-3LTENEVM.js` | `,e=c(0x1f4),` (Đan điền tab tooltip) | "Nhân vật đạt cấp 65 có thể tu luyện Đan Điền" |
| `dantian-guide` | `main.js` | `'text':()=>b(0x2c83)` (guide step) | "Đan điền: mở khi đạt cấp 65; nâng cấp tầng để tăng thuộc tính." |

Not patched: the Ám khí page's "Cách nhận: Nhiệm vụ ở [Trưởng Lão] nhận được." comes from the
encrypted data table (`weapon.json` `hidden[].method`), not from code.

## Level gates left in place

All are checked by the client itself and, where the server has the system, again by the server.

| Feature | Level | Source |
|---|---|---|
| Ám khí | 14 | `se.anqi` in `chunk-X7RXBXQZ.js` |
| Cung tiễn | 60 | `se.bow` |
| Ống Tiêu | 68 | `props.xiaoLevel` |
| Dịch Cân Kinh / Độc Cô 9 Kiếm / GL 18 Chưởng | 61 / 62 / 70 | `Bi[].level` in `main.js` |
| Cảnh giới tab | 60 | `Mx` in `main.js` |
| Đan điền tab | 65 (server accepts 61, `dantian.cjs` `minLevel`) | `Nx` in `main.js` |
| Sư đồ | 15 | `PROTOCOL-SU-DO.md` |
| Hoa Sơn Luận Kiếm | 60 | `PROTOCOL-HOA-SON.md` |
| Danh vọng shop award | 60 | `PROTOCOL-DANH-VONG.md` |
| Guide steps | 15 (`Sd`); PK, Thích Khách, Đấu trường 20; Bang hội 30; Đan điền 61 (`Nf`) | `main.js` guide |
