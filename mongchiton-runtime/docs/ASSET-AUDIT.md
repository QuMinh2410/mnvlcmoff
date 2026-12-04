# Asset audit: every art and animation URL the client can build

Build `7c1bebf98598`. This audit asks which CDN files the client can request, and how the offline
mirror (`client/cdn-mct.tepaylink.vn/h5`) learns about each of them. It was prompted by a play
session that logged 408 misses for one Độc Cô animation while `fetch-assets.cjs --verify` reported
0 missing (fixed in 68b7acce: `@t<tick>` files of sprites that also have `@<frame>` files).

Tools:

- `server/scripts/fetch-assets.cjs`: the enumerator and downloader (generic rules).
- `server/scripts/asset-sources.cjs`: what this audit found the generic rules miss (art tick rules,
  templated families, probe ranges, runtime misses).
- `server/src/assets/miss-log.cjs`: the running server's record of misses (see "Runtime capture").
- `server/scripts/decode-chunk.cjs`: string tables. For this audit every chunk was rewritten with its
  decoder calls replaced by the decoded literals (same method, applied to the whole file), so the
  code that builds a path can be read, not only its strings.

## How the client turns a name into a URL

Four resolvers, all in shared chunks:

| Resolver | Where | Input → URL |
|---|---|---|
| Art image | chunk-ZJQM76WU `it(file, name, {frame, state, tick})` | `/art/<file>/<name>.png?frame=&state=&tick=` |
| URL rewriter | chunk-DUIZS5LM `bt` (and the parser `Ht`) | query → suffix: `@<frame>` if frame > 1, then `@<state>` if state ≠ `up` (URL-encoded), then `@t<tick>` if tick ≥ 0. A path segment ending in `.swf`/`.tse` is the file; everything after it is the leaf, which may contain `/` (nested sprites). |
| resenc | chunk-XLVHUKE3 | types in `resources.json t` (avatar, map, bgm, data) → `rese/<g>/<sha256 name>.vres`; `@data/` under `v/<build>/`. Prefixes per type: avatar `data/avatar/`, map `data/map1/` and `smallmap/`, bgm `data/sound/bgsound`. Never encrypted: `bgsound3319.`, `@data/boot.json`, `ui/login/`, `ui/xingxiang_`, `ui/wenzi_`. |
| Avatar parts | chunk-MJOOGOQ6 composer, chunk-VQU7IAVJ character | `clothes/mid<N>` body, `clothes/midm<N>` body while riding (`Ot`: `mid<N>` → `midm<N>`), `clothes/midf<N>` and `mid<N+1>`/`midf<N+1>` (Hoa Sơn sword, jump), `effect/eid<N>` (weapon aura, sitting aura, skills `e0/e1/e2`, drops `eid<avatar>`, task marks). |

Who asks for which art variant:

| Player | Frames | Ticks |
|---|---|---|
| chunk-MBGQJ7I7 `Co` (generic movie, mode `auto`/`frame`/`tick`) | `@2..@frames` | `@t0..@t<ticks-1>` only when `2 ≤ ticks ≤ 120` (`Vs = 0x78`); `Zs` overrides `skin.tse` `cycle_stage` to 24 ticks (index: 300) |
| chunk-TT4VHDC7 (18 chưởng), chunk-X7RXBXQZ (ám khí, cung, động tiêu) | image 0, every `hold`-th frame | image 0, every tick, **no cap** |
| main.js Đan Điền `paintMovie` | `res/data/mc/dantian/<lv>.swf` and `<a>/<b>.swf`, frame = tick % frames + 1 | none |
| chunk-NIOVY62M escort cart | `0.png?frame=1..30` (30 unless the index says otherwise) | none |
| chunk-G4EIPCZQ / m-phao | `paodan<n>.swf/0.png?frame=1..21` | none |
| chunk-DIDV7LM4 login | `denglu2/<sect>.swf` image `2k+1`, `login/stand.swf` image `2k+1` | none |

Measured on the CDN: a named image exists only under its name (`ui.tse/2162.png` is 404, its name is
200); tick files exist only within the rules above (`ui.char.menu.btn.mc@t5`, a 600-tick sprite: 404;
`cycle_stage@t30`: 404).

## Rule errors found in the enumerator

| # | Rule in fetch-assets | What the client does | Effect | Fix |
|---|---|---|---|---|
| R1 | `@t<tick>` only for sprites without `@<frame>` files | `Co` mode `tick` asks ticks whatever the frames | 408 misses in one Độc Cô session | 68b7acce |
| R2 | ticks only when `2 ≤ ticks ≤ 120` | `cycle_stage` plays 24 ticks (override); 18zhang/anqi/gongjian/dongxiao image 0 plays every tick, uncapped | the 24 `cycle_stage@t*` files were only on disk because a session fetched them; a fresh mirror missed them | `asset-sources.tickCount` |
| R3 | escort carts swept as `res/data/mc/biaoche/<0..12>/<0..12>.swf` | `res/data/mc/biaoche/<kind>/<cart>.swf`, kind `yunbiao` or `shengji` | 169 index probes that could never hit; every cart movie absent | `CART_KINDS`, numeric sweep removed |
| R4 | a movie without `index.json` gets `0.png` only | id-addressed images (`denglu2/<sect>.swf/<2k+1>.png`) and frame-addressed image 0 (`biaoche` 30, `paodan` 21) | login sect art and carts drawn from a CDN miss | `asset-sources.artLeaves` |
| R5 | leaves come from the parent index | nested sprites are addressed by path (`TGameLoader.swf/LoadingUi_LoadingUI_dataClass/10.png`), the index does not list them | loading screen background was runtime-only | `ART_LEAVES` |
| R6 | art files only from full literal paths | many are directory + name (`JingGaoJieMie/<name>.tse`, `res/ui/huodong/` + `selected`/`huore`/`weikaiqi`/`xinzeng`, `monthSignIn/` + `bg1`/`bg_yqd`/`bg_null`/`today`, `paodan<n>`) | those movies were never listed | `artFiles()` |
| R7 | probes only for ids some table names | dense id families (`eid`, `mid`, icons) have many ids no table or server file names | see "Probes" | bounded, self-extending probe ranges |

Rules checked and found right: frame suffix for frames ≥ 2, state suffix (URL-encoded, `up` omitted),
suffix order frame → state → tick, image key = name when the index has one else id, no player
combines frame and tick, `smallMap` lowercased before hashing.

## Classification of path templates

(a) literal path, (b) template whose ids come from a client table or a constant in the chunk,
(c) template whose ids come from server packets. "Source" is how the mirror now learns the ids.

| Feature | Template | Class | Source |
|---|---|---|---|
| Skills, buffs | `effect/eid<e0/e1/e2>` | c | `server/data/skills.json`, `mountfight`/`mount-skills`, eid probe |
| Drops | `effect/eid<item avatar>` | c | item tables (`avatar`), eid probe |
| Weapon aura (Binh khí) | `effect/eid<fx>`, `clothes/mid<avatar>` | b | `weapon.json` |
| Binh khí panels | `mc/anqi/<n>`, `mc/gongjian/gongjian<n>`, `mc/dongxiao/<n>`, `ui/jianhu/(you|wu)jian<n>` | b | sweep 0..40 |
| Công pháp | `mc/gugu9jian/<mcId+1>`, `mc/18zhang/long<view>`, `ui/yijinjing/<id>` | b | sweep 0..40 |
| Đan Điền | `mc/dantian/<lv>`, `mc/dantian/<a>/<b>` | b | sweep |
| Cảnh giới | `ui/jingjie/<n>.png`, `sceneRes.tse ui.jingjie.j<n>` | b | sweep, index |
| Đồ Đằng, Chiến hồn | `mc/zhanhun/<id>`, `ui/zhanwen/<n>` | c | sweep 0..40 |
| Mounts | `clothes/mid<model>`, rider `clothes/midm<body>` | c | `mount-models.json`, mid/midm probe |
| Hoa Sơn | `clothes/midf<look>`, `mid<look+1>` | b | `huashan.json`, midf probe |
| Escort | `mc/biaoche/<kind>/<cart>`, `h5/biaoche/longlan/<n>.webp` | b+c | `CART_KINDS` × 0..15 |
| Guild flags | `mc/flag/lv<lv>flag.swf/ui.party.flag.lv<lv>.<n>` | b | sweep, index |
| Activities | `ui/huodong/<art>`, `huodong/jiangli/<n>`, `ynHuodong/<n>`, `huodong/<name>` | c / a | sweep 0..40, `PREFIXED_ART` |
| Titles | `UIditu/gerenchenghao/*`, `JingGaoJieMie/<name>.tse` | a | literal, `JINGGAO` |
| Formations | `res/ui/<id>.jpg`, `res/data/uiRes/<n>.jpg` | b | 1..12, 1..8 |
| Login, loading | `mc/denglu2/<sect>`, `mc/login/stand`, `ui/xingxiang_<sect>`, `ui/wenzi_<sect>`, TGameLoader | b | `LOGIN_SECTS`, `ART_LEAVES` |
| Maps | `data/map1/<p>/<x>_<y>`, `smallMap/<p>`, `smallMap/hd/<p>` | b | scenes, `m-bando.json`, `SMALLMAP_HD` (chunk-YGQD45YV `Mi`) |
| NPC/monster models | `clothes/mid<model>` | c | monster tables, mid probe |
| Item icons | `ico_jpg/icon_<icon>`, `ico_big/ico<iconBig>` | c | item tables, icon probes |
| Fire cannon | `mc/paodan<n>`, `ui/huopao/img<n>`, `imgpaodan<n>` | c | 0..10, sweep |
| UI skins | `program526/skin/*.tse` named images | a | indexes |

Not found anywhere in the client: an arena- or wedding-specific art family; both use named images of
`ui.tse`/`sceneRes.tse`, which the indexes list.

## Probes

The CDN bucket cannot be listed, so families whose ids no table names are probed: one GET per
candidate path, at most 6 at a time, with retries and backoff; every 404 goes to
`resolved-data/cdn-absent.json` and is never asked again.

Ranges start as clusters of the ids the client tables and `server/data` name (gap and pad per
family, `asset-sources.probeRanges`). A range whose outer `pad` ids still hold a file grows by `pad`
on the next run (`asset-sources.grow`), up to 3000 ids per side for avatars and 300 for icons. Runs
were repeated until one downloaded nothing (18 runs after the first full fetch).

| Family | Path | Ids probed (final ranges) | Found |
|---|---|---:|---:|
| `mid` | `data/avatar/clothes/mid<N>.tse` | 846 (1..392, 2862..2902, 4755..4798, 9980..10199, 12492..12532, 777758..777865) | 393 present |
| `midm` | `clothes/midm<N>.tse` | 766 | 29 present |
| `midf` | `clothes/midf<N>.tse` | 87 (10111..10197) | 9 present |
| `eid` | `effect/eid<N>.tse` | 2548 (1828..2952, 9936..11358) | 2218 present |
| `icon` | `res/data/ico_jpg/icon_<N>.jpg` | 11154 | 4900 present |
| `iconBig` | `res/data/ico_big/ico<N>.png` | 10596 | 4510 present |

About 26,000 ids in all, under the 50,000 budget. 14,714 new 404s were recorded (1,153 before,
15,867 now): icons 12,440, encrypted avatars 1,583, escort-cart frames 434, `paodan` frames 242,
`uiRes` 8, formations 9..12 4, `@data` vmaps 2, `eid1` 1.

Skipped: icon ranges stopped at the 300-per-side limit in a few clusters where hits were still
sparse at the edge; ids between clusters further apart than the gap (icons: 400, eid: 200, mid:
150) were not probed; `mid`/`midm` above 12532 except the 7777xx mount block.

## Before and after, per feature

Files in the mirror before this audit (git `HEAD` 68b7acce) and now, grouped by the logical name of
each file (encrypted names resolved through the enumerator).

| Feature | Files before | Files now | Added | Added size |
|---|---:|---:|---:|---:|
| Công pháp: Độc Cô (gugu9jian) | 1160 | 1160 | 0 | 0.0 MB |
| Công pháp: 18 chưởng (18zhang) | 648 | 648 | 0 | 0.0 MB |
| Binh khí (anqi/gongjian/dongxiao) | 1389 | 1389 | 0 | 0.0 MB |
| Đan Điền (dantian) | 3600 | 3600 | 0 | 0.0 MB |
| Escort carts (biaoche) | 25 | 757 | 732 | 26.8 MB |
| Guild flags (flag) | 783 | 783 | 0 | 0.0 MB |
| Login screen (denglu2, login, loginui) | 587 | 810 | 223 | 26.6 MB |
| Activities (huodong, ynHuodong, UIditu) | 217 | 570 | 353 | 5.9 MB |
| Danh hiệu (JingGaoJieMie) | 4 | 8 | 4 | 0.0 MB |
| Formations (res/ui/<n>.jpg, uiRes) | 1 | 8 | 7 | 0.1 MB |
| UI skins (skin/ui/sceneRes.tse) | 5062 | 5062 | 0 | 0.0 MB |
| Other art | 344 | 344 | 0 | 0.0 MB |
| Skill/buff/item effects (eid) | 169 | 2218 | 2049 | 154.7 MB |
| Mounted bodies (midm) | 16 | 29 | 13 | 2.5 MB |
| Hoa Sơn swords (midf) | 8 | 9 | 1 | 0.5 MB |
| Models/bodies/gear (mid) | 289 | 393 | 104 | 35.4 MB |
| Map tiles | 13222 | 13537 | 315 | 1.5 MB |
| Minimaps | 66 | 223 | 157 | 48.8 MB |
| Data tables/vmap | 234 | 234 | 0 | 0.0 MB |
| Item icons (ico_jpg) | 528 | 4900 | 4372 | 5.3 MB |
| Item icons (ico_big) | 279 | 4510 | 4231 | 41.2 MB |
| Other res/ui | 75 | 75 | 0 | 0.0 MB |
| Sound | 35 | 35 | 0 | 0.0 MB |
| Client code | 1596 | 1597 | 1 | 0.0 MB |
| Unnamed encrypted files (runtime) | 3 | 6 | 3 | 12.4 MB |
| **Total** | 30340 | 42905 | 12565 | 361.6 MB |

Công pháp, Binh khí, Đan Điền, guild flags and the UI skins were already complete: their files
come from indexes the enumerator reads, and the rule fixes above added nothing there (the
`cycle_stage` ticks were on disk from an earlier session). The `@t` fix of 68b7acce had already
filled Độc Cô.

`fetch-assets.cjs --verify` now lists 58,279 paths with 0 missing locally:

| Category | Listed | Present | CDN 404 | Present size |
|---|---:|---:|---:|---:|
| code | 1471 | 1471 | 0 | 35.1 MB |
| data | 236 | 234 | 2 | 0.2 MB |
| map | 13760 | 13760 | 0 | 192.2 MB |
| avatar | 4262 | 2652 | 1610 | 320.1 MB |
| bgm | 33 | 33 | 0 | 47.4 MB |
| sfx | 1 | 1 | 0 | 0.3 MB |
| ico | 21861 | 9410 | 12451 | 49.9 MB |
| ui | 431 | 120 | 311 | 6.7 MB |
| art | 16224 | 15092 | 1132 | 335.7 MB |

## Runtime capture

`server/src/assets/miss-log.cjs`, wired into `app.cjs` with four lines. Every `/cdn/*` request
the mirror cannot answer is recorded: kind `miss` when it is answered 404 (`OFFLINE=1`, or the CDN
does not have it either), kind `fetched` when the server fetched it from the CDN and cached it.
`record()` only updates an in-memory map (one row per path, with a count and first/last time); the
file `resolved-data/cdn-runtime-misses.json` is rewritten on a timer (`CDN_MISS_FLUSH_MS`, default
5 s; temp file then rename) and once more, synchronously, at shutdown. `CDN_MISS_LOG=<file>` moves
it, `CDN_MISS_LOG=0` turns it off. Tests point it at a temp file.

`node server/scripts/fetch-assets.cjs --from-misses` downloads the logged paths that are still
missing (it skips the normal enumeration); a normal run and `--verify` also include them.

Browser session (local server, `OPEN_LOGIN=1`, not `OFFLINE`, a level-200 VIP character with all
three Công pháp at grade 5): auto-fight with every support skill against the training dummy;
mounted, sat, jumped; character panel tabs (Mạch, Rèn luyện, Chiến hồn, Cảnh giới, Đan điền),
Công pháp (all three, every chapter), Binh khí (ám khí, cung tiễn, ống tiêu); mount panel (every
mount, three tabs); bag, skills, quests, team, friends, guild, mall, mail, rankings, achievements,
activities, Cẩm nang, Trợ chiến; world map; maps Chung Nam Sơn 2 → Trại Ngựa → Tương Dương →
dungeon Đào Hoa U Cảnh. Not reached: a separate Đồ Đằng screen (no HUD button opens one; its
art is covered by the Chiến hồn tab and the `zhanhun` sweep), escort, weddings and Hoa Sơn. Captured:

| Path | Kind | Note |
|---|---|---|
| `res/data/avatar/effect/eid1.tse` and its encrypted name | miss ×3 | the CDN has neither; the client asks for `eid1` (an effect id of 1) |
| `res/data/ico_big/ico2166.png` | miss | the CDN does not have it |
| 3 encrypted files | fetched | 12.4 MB; not an `avatar/clothes` or `effect` id below 1,000,000, so the logical name is unknown |
| `v/7c1bebf98598/img/brand/dh-ma-dau.webp` | fetched | client code tree |

So the session found 4 files the enumeration did not know, all fetched and now in the mirror, and
2 that the CDN does not have.

## What cannot be found

- Ids no client table and no server file names, outside the probed ranges. The CDN cannot be
  listed, so such a file is found only by a probe or by a client asking for it (runtime capture).
- The names of encrypted files fetched at runtime (3 here): the name is a keyed hash, so the
  logical path can only be recovered by guessing it. They are in the mirror either way.
- Files the client asks for that the CDN never had: `eid1`, `ico2166`, `res/data/uiRes/1..8.jpg`,
  `res/ui/9..12.jpg`, the `cangjingge`/`cangjinggeshangceng` vmaps of two world-map entries without
  a scene, `paodan0..10` frames, and the cart frames beyond each cart's real length. The client
  draws nothing in their place, the same as the original game.
- Wedding and arena art: no separate family exists in this build (see above), so there is nothing
  extra to fetch.
