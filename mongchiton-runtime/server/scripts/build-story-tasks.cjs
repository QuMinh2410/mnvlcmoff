#!/usr/bin/env node
// Builds server/data/tasks.json: the original intro quest 4010 (kept verbatim) followed by an
// authored main-story chain (ids 5001+) and a set of daily quests (ids 6001+). Everything below is
// LOCAL authored content, marked "source":"local". Nothing here is captured game data: only the
// quest structure, Vietnamese text and reward numbers are written by this script. Every NPC,
// monster, scene and reward item it references is a REAL entity looked up from the captured data
// files at build time, so a typo in an id fails the build instead of shipping a broken quest.
//
//   node server/scripts/build-story-tasks.cjs            # rewrite server/data/tasks.json
//   node server/scripts/build-story-tasks.cjs --check     # build in memory, validate, print a summary
//
// The committed tasks.json is the source of truth the server loads; this script just regenerates it.
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const sceneDir = path.join(ROOT, 'resolved-data', 'scene');
const tasksFile = path.join(__dirname, '..', 'data', 'tasks.json');

// ---- real data ------------------------------------------------------------------------------
const sceneCache = new Map();
function scene(id) {
  if (!sceneCache.has(id)) sceneCache.set(id, JSON.parse(fs.readFileSync(path.join(sceneDir, id + '.json'))));
  return sceneCache.get(id);
}
function npc(sceneId, id) {
  const s = scene(sceneId), n = (s.npcs || []).find(v => v.id === id);
  if (!n) throw new Error(`NPC ${id} is not in scene ${sceneId}`);
  return { id: n.id, name: (n.name || '').trim(), sceneId, sceneName: s.name, x: n.x, y: n.y, icon: n.icon || 0 };
}
const monsterScenes = require(path.join(ROOT, 'resolved-data', 'original-monsters.json')).scenes;
function monster(sceneId, cfgId) {
  const arr = monsterScenes[String(sceneId)] || [];
  const m = arr.find(v => v.cfgId === cfgId);
  if (!m) throw new Error(`monster cfgId ${cfgId} is not in scene ${sceneId}`);
  return { cfgId: m.cfgId, name: (m.name || '').trim(), level: m.level, sceneId, sceneName: scene(sceneId).name, x: m.x, y: m.y };
}

// Rebuild the inventory catalog exactly as src/gameplay/inventory.cjs does, so a reward/collect id
// that would not resolve at runtime fails the build here.
function itemCatalog() {
  const g = path.join(__dirname, '..', 'src', 'gameplay'), d = path.join(__dirname, '..', 'data');
  const originalMall = require(path.join(ROOT, 'resolved-data', 'original-mall.json'));
  const gear = [{ id: 900101 }, { id: 900102 }, { id: 900103 }, { id: 2011 }, { id: 2012 }];
  const vipGear = require(path.join(d, 'vip-gear.json')).items;
  const localDefs = [...gear, ...vipGear,
    ...[[900021], [900022], [900023], [900024]].map(([id]) => ({ id })), { id: 900025 }, { id: 900020 },
    ...require(path.join(d, 'meridian.json')).items, { id: 900013 }, { id: 900001 }, { id: 900002 }];
  const originalIds = new Set(originalMall.items.map(v => v.id));
  const mountItems = require(path.join(ROOT, 'resolved-data', 'mount-items.json'));
  const systemItems = [...require(path.join(d, 'original-items.json')).items, ...require(path.join(g, 'dugu.cjs')).items,
    ...require(path.join(d, 'dantian.json')).items, ...require(path.join(d, 'jingjie.json')).items];
  const base = [...localDefs.filter(v => !originalIds.has(v.id)), ...originalMall.items,
    ...mountItems.filter(v => !originalIds.has(v.id) && !localDefs.some(x => x.id === v.id))];
  const taken = new Set(base.map(v => v.id));
  const assets = require(path.join(__dirname, '..', 'src', 'data', 'items.cjs'));
  return assets.merge([...base, ...systemItems.filter(v => !taken.has(v.id) && (taken.add(v.id), true))]);
}
const CATALOG = itemCatalog();
const itemById = new Map(CATALOG.map(d => [d.id, d]));
function item(id) {
  const d = itemById.get(id);
  if (!d) throw new Error(`reward/collect item ${id} does not resolve in the inventory catalog`);
  return d;
}

// ---- builders -------------------------------------------------------------------------------
const link = (ref, text) => `{link#scene:${ref.sceneId},x:${ref.x},y:${ref.y},dis:0,npc:${ref.id || 0}}${text}{/link}`;
const kill = (sceneId, cfgId, need) => { const m = monster(sceneId, cfgId); return { kind: 1, id: m.cfgId, need, name: m.name, sceneId: m.sceneId, sceneName: m.sceneName, x: m.x, y: m.y, _m: m }; };
const talk = (sceneId, id) => { const n = npc(sceneId, id); return { kind: 2, id: n.id, need: 1, name: n.name, sceneId: n.sceneId, sceneName: n.sceneName, x: n.x, y: n.y, _n: n }; };
const collect = (sceneId, itemId, need, monsters, chance, label) => {
  const it = item(itemId); for (const c of monsters) monster(sceneId, c);
  return { kind: 3, id: it.id, need, name: label || it.name, sceneId, sceneName: scene(sceneId).name, drop: { monsters, chance } };
};
const reach = (kind, sceneId, x, y, radius, label) => ({ kind, id: 1, need: 1, name: label, sceneId, sceneName: scene(sceneId).name, x, y, reach: { sceneId, x, y, radius } });
const reward = (id, count, party = 0) => { const it = item(id); return { id: it.id, count, party, name: it.name, icon: it.icon || 0 }; };

// A quest's standard four descriptions, composed so every link points at a real coordinate.
function descs({ story, acceptRef, endRef, objLine, progress, handLine }) {
  return {
    publishDes: `${story} Hãy đến gặp ${link(acceptRef, acceptRef.name)} để nhận nhiệm vụ.`,
    unEndDes: progress || `${objLine} Hãy hoàn thành mục tiêu rồi quay lại tìm ${link(endRef, endRef.name)}.`,
    endDes: handLine || `Mục tiêu đã xong. Hãy đến ${link(endRef, endRef.name)} để phục mệnh.`,
    targetDes: objLine,
  };
}
function dialog(type, ref, pages) { return { type, npcId: ref.id, pages: pages.map(p => ({ speakerId: ref.id, speakerName: ref.name, speakerIcon: ref.icon || 0, text: p[0], reply: p[1] })) }; }

// ---- the main-story chain -------------------------------------------------------------------
// Each entry is one quest; `premise` is wired into a single line afterwards (4010 -> 5001 -> ...).
const S1 = 20001, S3 = 20003, S4 = 20004, S5 = 20005, S6 = 20006, S7 = 20007;
const main = [];
function M(spec) { main.push(spec); }

// --- Chung Nam Sơn 2 (Cấp 2-8) ---
M({ id: 5001, scene: S1, level: 2, end: 3, accept: [S1, 1000], endNpc: [S1, 1070],
  title: 'Bái Kiến Trưởng Thôn', story: 'Khúc Linh Lung nói rằng người lạ mới đến như ngươi nên ra mắt trưởng thôn để có chỗ nương thân.',
  objs: () => [talk(S1, 1070)], exp: 120, copper: 50, rw: () => [reward(2001, 1)],
  accept: [S1, 1000], ad: [['Ngươi đã tỉnh hẳn rồi thì nên đi gặp Lý trưởng thôn một chuyến.', 'Được, ta đi ngay đây.']],
  hd: [['Ngươi là người Khúc cô nương nhắc tới? Cứ ở lại Chung Nam Sơn, có gì khó khăn ta sẽ giúp.', 'Đa tạ trưởng thôn.']] });
M({ id: 5002, scene: S1, level: 3, end: 4, accept: [S1, 1070], endNpc: [S1, 1070],
  title: 'Trừ Hồ Ly Trộm Gà', story: 'Bầy Cáo Trắng dưới chân núi đêm nào cũng vào thôn bắt gà, dân làng khổ sở đã lâu.',
  objs: () => [kill(S1, 1000, 6)], exp: 180, copper: 90, rw: () => [reward(2016, 3)],
  ad: [['Lũ cáo trắng lại phá chuồng gà rồi, phiền tráng sĩ ra tay giúp.', 'Cứ để ta lo.']],
  hd: [['Trừ được sáu con cáo, đêm nay thôn ta ngủ yên rồi. Chút thuốc này cầm lấy dùng.', 'Không có gì.']] });
M({ id: 5003, scene: S1, level: 4, end: 5, accept: [S1, 1070], endNpc: [S1, 1060],
  title: 'Heo Rừng Phá Ruộng', story: 'Heo Rừng kéo xuống giày xéo ruộng mạ, Ôn Song Song đang lo vụ mùa năm nay mất trắng.',
  objs: () => [kill(S1, 1010, 8)], exp: 240, copper: 120, rw: () => [reward(2001, 2)],
  ad: [['Đàn heo rừng hung lắm, nhờ tráng sĩ đuổi chúng khỏi ruộng giúp dân thôn.', 'Ta đi ngay.']],
  hd: [['Ruộng mạ giữ được rồi, Song Song thay cả thôn cảm tạ tráng sĩ.', 'Cô bé khách sáo quá.']] });
M({ id: 5004, scene: S1, level: 5, end: 6, accept: [S1, 1060], endNpc: [S1, 1060],
  title: 'Săn Hươu Lấy Nhung', story: 'Lưu đại phu cần nhung hươu làm thuốc bổ cho người già trong thôn, Song Song nhờ ngươi vào rừng.',
  objs: () => [kill(S1, 1030, 6), collect(S1, 9298, 3, [1030], 0.6, 'Nguyên liệu quý từ hươu')],
  exp: 300, copper: 150, rw: () => [reward(2002, 1)],
  ad: [['Săn giúp ta mấy con hươu và nhặt lấy phần quý của chúng nhé.', 'Được thôi.']],
  hd: [['Có mấy thứ này Lưu đại phu sẽ bào chế được thuốc tốt. Cảm ơn tráng sĩ.', 'Nên làm.']] });
M({ id: 5005, scene: S1, level: 6, end: 8, accept: [S1, 1060], endNpc: [S1, 1070],
  title: 'Sơn Tặc Hoành Hành', story: 'Một toán Sơn Tặc chiếm sườn tây, cướp cả sắt rèn của thôn khiến thợ rèn không có đồ làm việc.',
  objs: () => [kill(S1, 1020, 8), collect(S1, 9318, 4, [1020], 0.6, 'Đĩnh sắt bị cướp')],
  exp: 420, copper: 220, rw: () => [reward(2002, 1)],
  ad: [['Bọn sơn tặc cướp cả đĩnh sắt của lò rèn, nhờ tráng sĩ đòi lại giúp.', 'Ta sẽ lấy về.']],
  hd: [['Có số sắt này lò rèn lại đỏ lửa được rồi. Tráng sĩ quả là ân nhân của thôn.', 'Chuyện nhỏ thôi.']] });
M({ id: 5006, scene: S1, level: 8, end: 10, accept: [S1, 1070], endNpc: [S1, 1075],
  title: 'Dấu Vết Từ Mãnh', story: 'Tên đầu sỏ Từ Mãnh và đồng bọn lảng vảng quanh thôn, Thạch Đầu nói chỉ có diệt trừ chúng mới yên.',
  objs: () => [kill(S1, 1040, 2)], exp: 600, copper: 300, rw: () => [reward(2002, 2)],
  ad: [['Từ Mãnh là tên cầm đầu toán cướp, trừ được hắn thì tai họa mới dứt.', 'Ta nhận lời.']],
  hd: [['Ngươi diệt được Từ Mãnh rồi à? Lợi hại thật! Chuyện này ta phải báo cho Khúc cô nương.', 'Nhờ ngươi.']] });

// --- Đại Thắng Quan (Cấp 12-18) ---
M({ id: 5007, scene: S3, level: 10, end: 12, accept: [S1, 1075], endNpc: [S3, 1130],
  title: 'Đường Tới Đại Thắng Quan', story: 'Thạch Đầu khuyên ngươi xuống Đại Thắng Quan mở mang, nơi ải khẩu ấy có một lão ăn mày biết nhiều chuyện giang hồ.',
  objs: () => [talk(S3, 1130)], exp: 800, copper: 300, rw: () => [reward(2002, 2)],
  ad: [['Muốn tiến xa thì phải rời thôn. Tới Đại Thắng Quan tìm lão ăn mày ở cửa ải, lão biết nhiều lắm.', 'Ta lên đường.']],
  hd: [['Tiểu tử từ Chung Nam Sơn xuống hả? Ngồi đây, lão kể cho mà nghe chuyện vùng này.', 'Xin lão chỉ giáo.']] });
M({ id: 5008, scene: S3, level: 12, end: 13, accept: [S3, 1130], endNpc: [S3, 1523],
  title: 'Lưu Khấu Quấy Ải', story: 'Bọn Lưu Khấu chặn đường cướp khách thương ngay cửa ải, Vương Quần Sơn đang chiêu người dẹp loạn.',
  objs: () => [kill(S3, 1050, 10)], exp: 1000, copper: 420, rw: () => [reward(2002, 1)],
  ad: [['Khách thương không dám qua ải vì lũ lưu khấu. Giết bớt chúng đi cho ta.', 'Giao cho ta.']],
  hd: [['Dẹp được chúng, thương lộ lại thông. Vương mỗ cảm tạ.', 'Không dám.']] });
M({ id: 5009, scene: S3, level: 13, end: 14, accept: [S3, 1523], endNpc: [S3, 1523],
  title: 'Tinh Anh Lưu Khấu', story: 'Trong đám cướp có mấy tên Lưu Khấu Tinh Anh thủ lĩnh, chúng giữ số sắt vụn cướp được của ải.',
  objs: () => [kill(S3, 1081, 6), collect(S3, 9318, 5, [1081], 0.6, 'Đĩnh sắt tang vật')],
  exp: 1200, copper: 500, rw: () => [reward(2003, 1)],
  ad: [['Bọn tinh anh cứng đầu hơn, lại giữ tang vật. Lấy lại giúp ta.', 'Ta hiểu.']],
  hd: [['Tang vật đủ cả, có thể trả lại khách thương rồi. Tốt lắm.', 'Nên làm.']] });
M({ id: 5010, scene: S3, level: 14, end: 15, accept: [S3, 1523], endNpc: [S3, 1524],
  title: 'Cường Đạo Chặn Đường', story: 'Toán Cường Đạo mai phục bên sườn núi, Thôi Minh nhờ ngươi quét sạch để mở đường tuần.',
  objs: () => [kill(S3, 1060, 10)], exp: 1400, copper: 560, rw: () => [reward(2003, 1)],
  ad: [['Cường đạo nấp bên sườn núi, tuần đinh của ta không qua được. Phiền tráng sĩ.', 'Để ta.']],
  hd: [['Đường tuần thông rồi. Đa tạ tráng sĩ ra tay.', 'Chuyện nhỏ.']] });
M({ id: 5011, scene: S3, level: 15, end: 16, accept: [S3, 1524], endNpc: [S3, 1524],
  title: 'Dò La Xích Mông Cổ', story: 'Quân Xích Mông Cổ do thám ải khẩu. Thôi Minh cần ngươi vừa diệt tốp thám báo, vừa ra tận cổng Nam quan sát động tĩnh.',
  objs: () => [kill(S3, 1070, 8), reach(52, S3, npc(S3, 1534).x, npc(S3, 1534).y, 3, 'Ra cổng Nam Đại Thắng Quan quan sát')],
  exp: 1700, copper: 640, rw: () => [reward(2003, 1)],
  ad: [['Diệt bọn thám báo Mông Cổ, rồi ra cổng Nam xem chúng đóng quân thế nào.', 'Rõ.']],
  hd: [['Ngươi xem tận nơi thì ta yên tâm. Tin này quan trọng lắm.', 'Mong có ích.']] });
M({ id: 5012, scene: S3, level: 16, end: 18, accept: [S3, 1524], endNpc: [S3, 1140],
  title: 'Cáo Đỏ Thành Tinh', story: 'Lũ Cáo Đỏ tu lâu năm thành tinh, Võ Tu Văn muốn lấy nội đan của chúng để nghiên cứu.',
  objs: () => [kill(S3, 1080, 10), collect(S3, 9298, 4, [1080], 0.6, 'Nội đan cáo đỏ')],
  exp: 2000, copper: 720, rw: () => [reward(2003, 2)],
  ad: [['Cáo đỏ thành tinh rất ranh ma. Lấy cho ta mấy viên nội đan của chúng.', 'Được.']],
  hd: [['Nội đan còn linh khí, hay lắm! Đây là chút tạ lễ của ta.', 'Đa tạ.']] });
M({ id: 5013, scene: S3, level: 18, end: 20, accept: [S3, 1140], endNpc: [S3, 1140],
  title: 'Ác Tặc Hoắc Đô', story: 'Tên phản đồ Hoắc Đô lẩn trốn quanh ải, gây bao tội ác. Võ Tu Văn nhờ ngươi thay trời hành đạo.',
  objs: () => [kill(S3, 1090, 1)], exp: 2600, copper: 900, rw: () => [reward(2003, 2)],
  ad: [['Hoắc Đô là mối họa lớn. Nếu ngươi trừ được hắn, ải khẩu sẽ bớt một hiểm họa.', 'Ta sẽ tìm hắn.']],
  hd: [['Ngươi diệt được Hoắc Đô? Thật đáng mặt hảo hán! Võ mỗ bội phục.', 'Quá khen.']] });

// --- Ngưu Gia Thôn (Cấp 22-28) ---
M({ id: 5014, scene: S4, level: 20, end: 22, accept: [S3, 1140], endNpc: [S4, 1180],
  title: 'Ghé Ngưu Gia Thôn', story: 'Nghe tin Ngưu Gia Thôn bị thú dữ và cường đạo quấy nhiễu, ngươi lên đường tới đó giúp dân.',
  objs: () => [talk(S4, 1180)], exp: 3000, copper: 1000, rw: () => [reward(2003, 1)],
  ad: [['Ngưu Gia Thôn đang khốn đốn lắm. Tráng sĩ qua đó một chuyến giúp họ đi.', 'Ta đi ngay.']],
  hd: [['Có người chịu giúp thì tốt quá. Thôn chúng tôi đội ơn tráng sĩ.', 'Đừng khách sáo.']] });
M({ id: 5015, scene: S4, level: 22, end: 23, accept: [S4, 1180], endNpc: [S4, 1190],
  title: 'Sói Hoang Vây Thôn', story: 'Bầy Sói đói từ rừng kéo về vây thôn, Lục Vô Song cầm kiếm giữ cổng suốt đêm.',
  objs: () => [kill(S4, 1110, 10)], exp: 3400, copper: 1100, rw: () => [reward(2003, 1)],
  ad: [['Bầy sói hung dữ lắm, một mình ta giữ không xuể. Cùng ta diệt chúng nhé.', 'Được.']],
  hd: [['Có ngươi đỡ đần, thôn mới qua được đêm nay. Cảm tạ.', 'Cô nương vất vả.']] });
M({ id: 5016, scene: S4, level: 23, end: 24, accept: [S4, 1190], endNpc: [S4, 1200],
  title: 'Thổ Phỉ Cướp Lương', story: 'Thổ Phỉ cướp xe lương của thôn, Phùng Mặc Phong cần đòi lại trước khi dân đói.',
  objs: () => [kill(S4, 1120, 10), collect(S4, 9318, 6, [1120], 0.6, 'Lương sắt bị thổ phỉ cướp')],
  exp: 3800, copper: 1250, rw: () => [reward(2003, 2)],
  ad: [['Thổ phỉ cướp cả xe lương. Giết chúng và đòi lại đồ cho thôn.', 'Ta lo được.']],
  hd: [['Đòi lại được thì dân khỏi đói. Đa tạ tráng sĩ.', 'Không có gì.']] });
M({ id: 5017, scene: S4, level: 24, end: 26, accept: [S4, 1200], endNpc: [S4, 1220],
  title: 'Bắt Kẻ Trộm', story: 'Mấy tên Kẻ Trộm chuyên lẻn vào nhà dân lấy của, Trình Anh muốn ngươi dạy cho chúng một bài học.',
  objs: () => [kill(S4, 1130, 10)], exp: 4200, copper: 1400, rw: () => [reward(2004, 1)],
  ad: [['Bọn trộm cắp làm dân mất ăn mất ngủ. Giúp ta dẹp chúng.', 'Để ta.']],
  hd: [['Trừ được lũ trộm, nhà nào cũng mừng. Cảm ơn tráng sĩ.', 'Nên làm.']] });
M({ id: 5018, scene: S4, level: 26, end: 28, accept: [S4, 1220], endNpc: [S4, 1685],
  title: 'Quét Sạch Thảo Khấu', story: 'Thảo Khấu tụ tập đông đảo ngoài thôn. Trịnh Quan Nhân nhờ ngươi vừa diệt chúng, vừa tuần tra khu bãi hoang phía tây.',
  objs: () => [kill(S4, 1140, 12), reach(53, S4, npc(S4, 1527).x, npc(S4, 1527).y, 3, 'Tuần tra bãi hoang phía tây thôn')],
  exp: 4800, copper: 1600, rw: () => [reward(2004, 1)],
  ad: [['Thảo khấu đông lắm, lại hay ẩn ở bãi hoang phía tây. Diệt chúng rồi tuần một vòng cho ta.', 'Rõ.']],
  hd: [['Ngươi tuần tra kỹ thế thì ta yên tâm. Giỏi lắm.', 'Mong giúp được thôn.']] });
M({ id: 5019, scene: S4, level: 28, end: 30, accept: [S4, 1685], endNpc: [S4, 1210],
  title: 'Ảo Ảnh Tình Hoa', story: 'Một ảo ảnh mang khuôn mặt Hồng Lăng Ba quấy nhiễu thôn, dân làng kinh sợ. Chính Hồng Lăng Ba nhờ ngươi phá tan nó.',
  objs: () => [kill(S4, 1150, 1)], exp: 5600, copper: 1900, rw: () => [reward(2004, 2)],
  ad: [['Có kẻ dùng thuật ảo ảnh mượn khuôn mặt ta để hại người. Phiền ngươi phá tan ảo ảnh đó.', 'Ta sẽ làm.']],
  hd: [['Ảo ảnh tan rồi, thôn dân không còn sợ hãi nữa. Đa tạ ân công.', 'Cô nương bảo trọng.']] });

// --- Ngư Thôn (Cấp 32-38) ---
M({ id: 5020, scene: S6, level: 30, end: 31, accept: [S4, 1210], endNpc: [S6, 1674],
  title: 'Ra Ngư Thôn', story: 'Nghe tin hải tặc hoành hành vùng Ngư Thôn ven biển, ngươi theo lời Hồng Lăng Ba tới đó giúp ngư dân.',
  objs: () => [talk(S6, 1674)], exp: 6200, copper: 2000, rw: () => [reward(2004, 1)],
  ad: [['Ngư dân ngoài biển đang khổ vì hải tặc. Ngươi tới Ngư Thôn tìm lão Hoàng Úy xem sao.', 'Ta đi.']],
  hd: [['Tráng sĩ chịu giúp ngư thôn chúng tôi sao? Mừng quá, mừng quá.', 'Lão trượng cứ nói.']] });
M({ id: 5021, scene: S6, level: 31, end: 33, accept: [S6, 1674], endNpc: [S6, 1676],
  title: 'Hải Tặc Cướp Thuyền', story: 'Hải Tặc cướp thuyền đánh cá ngay cửa biển, Yến Cửu lão ngư muốn ngươi dạy chúng biết sợ.',
  objs: () => [kill(S6, 1160, 10)], exp: 6800, copper: 2200, rw: () => [reward(2004, 1)],
  ad: [['Hải tặc cướp thuyền của ngư dân, ngươi giết bớt chúng giúp lão.', 'Giao cho ta.']],
  hd: [['Bọn chúng hãi rồi, mấy ngày này không dám bén mảng. Cảm tạ.', 'Không có gì.']] });
M({ id: 5022, scene: S6, level: 33, end: 35, accept: [S6, 1676], endNpc: [S6, 1677],
  title: 'Hải Đạo Và Linh Dược', story: 'Bọn Hải Đạo giấu một loại linh dược quý ngoài đảo hoang, Ngư Nương cần nó để cứu người bệnh trong thôn.',
  objs: () => [kill(S6, 1170, 10), collect(S6, 9114, 5, [1170], 0.6, 'Tinh túy linh dược')],
  exp: 7400, copper: 2400, rw: () => [reward(2004, 2)],
  ad: [['Bọn hải đạo giữ linh dược cứu người. Đoạt lại giúp ta với.', 'Ta hiểu.']],
  hd: [['Có linh dược này ta cứu được người bệnh rồi. Ân đức này ghi lòng.', 'Mau đi cứu người đi.']] });

// --- Tuyệt Tình Cốc (Cấp 32-38) ---
M({ id: 5023, scene: S5, level: 35, end: 36, accept: [S6, 1677], endNpc: [S5, 1255],
  title: 'Tìm Dương Quá', story: 'Ngư Nương khuyên ngươi vào Tuyệt Tình Cốc tìm Dương đại hiệp, người đang điều tra chuyện yêu thú trong cốc.',
  objs: () => [talk(S5, 1255)], exp: 8200, copper: 2600, rw: () => [reward(2005, 1)],
  ad: [['Trong Tuyệt Tình Cốc có Dương đại hiệp, ngươi tới tìm chàng ấy ắt học được nhiều điều.', 'Ta đi tìm.']],
  hd: [['Ngươi từ ngoài ải vào à? Cốc này lắm yêu thú, có thêm người giúp thì tốt.', 'Dương đại hiệp cứ sai bảo.']] });
M({ id: 5024, scene: S5, level: 36, end: 37, accept: [S5, 1255], endNpc: [S5, 1260],
  title: 'Cá Sấu Đầm Lầy', story: 'Cá Sấu khổng lồ trong đầm lầy Tuyệt Tình nuốt cả người qua đường, Mã Quang Tá nhờ ngươi trừ hại.',
  objs: () => [kill(S5, 1260, 10)], exp: 9000, copper: 2800, rw: () => [reward(2005, 1)],
  ad: [['Đầm lầy đầy cá sấu, ai qua cũng mất mạng. Phiền ngươi dọn sạch.', 'Để ta.']],
  hd: [['Đường qua đầm an toàn rồi. Đa tạ tráng sĩ.', 'Chuyện nên làm.']] });
M({ id: 5025, scene: S5, level: 37, end: 39, accept: [S5, 1260], endNpc: [S5, 1270],
  title: 'Dã Nhân Hung Hãn', story: 'Bầy Dã Nhân trong cốc ngày càng hung tợn. Doãn Khắc Tây muốn ngươi diệt chúng và dò xét tận phòng kiếm sâu trong cốc.',
  objs: () => [kill(S5, 1270, 12), reach(52, S5, npc(S5, 1531).x, npc(S5, 1531).y, 3, 'Dò xét khu kiếm phòng trong cốc')],
  exp: 10000, copper: 3000, rw: () => [reward(2005, 1)],
  ad: [['Dã nhân càng lúc càng dữ. Diệt chúng rồi vào tận kiếm phòng xem có gì bất thường không.', 'Rõ.']],
  hd: [['Ngươi vào được tới kiếm phòng à? Giỏi lắm, tin này rất đáng giá.', 'Mong có ích.']] });

// --- Tuyệt Tình Thác (Cấp 42-48) ---
M({ id: 5026, scene: S7, level: 39, end: 42, accept: [S5, 1270], endNpc: [S7, 1320],
  title: 'Lên Tuyệt Tình Thác', story: 'Đầu nguồn Tuyệt Tình Thác có yêu vượn tác quái, Doãn Khắc Tây cử ngươi lên thác tìm thủ vệ nơi ấy.',
  objs: () => [talk(S7, 1320)], exp: 12000, copper: 3400, rw: () => [reward(2005, 1)],
  ad: [['Trên Tuyệt Tình Thác có thủ vệ giữ ải, ngươi lên đó hỏi hắn tình hình yêu vượn.', 'Ta lên đường.']],
  hd: [['Ngươi là người Doãn tiên sinh cử tới? Tốt, lũ bạch viên trên này đúng là nhức đầu.', 'Ta tới để giúp.']] });
M({ id: 5027, scene: S7, level: 42, end: 44, accept: [S7, 1320], endNpc: [S7, 1330],
  title: 'Bạch Viên Quấy Phá', story: 'Bầy Vượn Trắng chiếm cả sườn thác, cướp linh quả của người hái thuốc. Phàn Nhất Ông cần ngươi thu lại.',
  objs: () => [kill(S7, 1320, 12), collect(S7, 9114, 5, [1320], 0.6, 'Linh quả bạch viên cướp')],
  exp: 14000, copper: 3800, rw: () => [reward(2005, 2)],
  ad: [['Bầy bạch viên cướp hết linh quả. Trị chúng và lấy lại giúp lão.', 'Được.']],
  hd: [['Linh quả về đủ cả rồi. Đa tạ tráng sĩ ra tay.', 'Không có gì.']] });
M({ id: 5028, scene: S7, level: 44, end: 48, accept: [S7, 1330], endNpc: [S7, 1710],
  title: 'Trừ Vượn Chúa', story: 'Con Vượn Chúa thành tinh là đầu sỏ của bầy yêu vượn. Lý Tùy Phong tin rằng chỉ ngươi mới hạ nổi nó.',
  objs: () => [kill(S7, 1380, 1)], exp: 20000, copper: 5000, rw: () => [reward(2005, 2), reward(1004, 1)],
  ad: [['Vượn Chúa là mối họa lớn nhất ở đây. Trừ được nó, cả Tuyệt Tình Thác sẽ bình yên.', 'Ta quyết trừ nó.']],
  hd: [['Ngươi hạ được Vượn Chúa thật rồi! Tên tuổi ngươi từ nay sẽ vang khắp giang hồ. Nhận lấy phần thưởng xứng đáng này.', 'Đa tạ tiền bối.']] });

// ---- daily quests ---------------------------------------------------------------------------
const daily = [];
function D(spec) { daily.push(spec); }
D({ id: 6001, scene: S1, level: 2, end: 2, accept: [S1, 1000], endNpc: [S1, 1000],
  title: 'Nhật Khóa: Săn Cáo Trắng', story: 'Mỗi ngày Khúc Linh Lung lại nhờ ngươi dọn bớt bầy cáo trắng phá thôn.',
  objs: () => [kill(S1, 1000, 8)], exp: 200, copper: 120, rw: () => [reward(2001, 1)],
  ad: [['Hôm nay lũ cáo lại xuống rồi, phiền ngươi dọn bớt chúng nhé.', 'Để ta.']],
  hd: [['Đã bớt được một mẻ, mai lại phải nhờ ngươi. Chút quà nhỏ cầm lấy.', 'Cảm ơn.']] });
D({ id: 6002, scene: S3, level: 12, end: 12, accept: [S3, 1130], endNpc: [S3, 1130],
  title: 'Nhật Khóa: Trừ Lưu Khấu', story: 'Lão ăn mày mỗi ngày đều mong có người giảm bớt lũ lưu khấu quanh cửa ải.',
  objs: () => [kill(S3, 1050, 12)], exp: 1200, copper: 500, rw: () => [reward(2002, 1)],
  ad: [['Lưu khấu lại tụ về rồi, tiểu tử ra tay giúp lão một tay.', 'Vâng.']],
  hd: [['Khá lắm, thương lộ hôm nay dễ thở hơn rồi.', 'Mai gặp lại.']] });
D({ id: 6003, scene: S4, level: 22, end: 22, accept: [S4, 1180], endNpc: [S4, 1180],
  title: 'Nhật Khóa: Dẹp Sói Hoang', story: 'Thôn dân Ngưu Gia mỗi ngày đều cần người giữ cổng khỏi bầy sói đói.',
  objs: () => [kill(S4, 1110, 12)], exp: 2400, copper: 900, rw: () => [reward(2003, 1)],
  ad: [['Bầy sói ngày nào cũng mò tới. Phiền tráng sĩ dọn bớt giúp.', 'Được.']],
  hd: [['Nhờ tráng sĩ mà thôn yên ổn thêm một ngày.', 'Không có chi.']] });
D({ id: 6004, scene: S5, level: 32, end: 32, accept: [S5, 1255], endNpc: [S5, 1255],
  title: 'Nhật Khóa: Mật Gấu Xám', story: 'Dương Quá cần mật và nguyên liệu quý từ bầy Gấu Xám để cứu chữa người trúng độc tình hoa.',
  objs: () => [collect(S5, 9298, 5, [1240], 0.7, 'Nguyên liệu quý từ gấu xám')],
  exp: 4000, copper: 1400, rw: () => [reward(2004, 1)],
  ad: [['Săn gấu xám lấy cho ta ít nguyên liệu quý, mỗi ngày một ít là được.', 'Ta hiểu.']],
  hd: [['Có mấy thứ này ta chữa độc đỡ hơn nhiều. Cảm ơn.', 'Mai lại tới.']] });
D({ id: 6005, scene: S6, level: 32, end: 32, accept: [S6, 1674], endNpc: [S6, 1674],
  title: 'Nhật Khóa: Đuổi Hải Tặc', story: 'Hoàng Úy mỗi sáng ra khơi đều lo hải tặc, nhờ ngươi tuần biển dọn bớt chúng.',
  objs: () => [kill(S6, 1160, 12)], exp: 4000, copper: 1400, rw: () => [reward(2004, 1)],
  ad: [['Hải tặc nay đây mai đó, ngươi giúp lão dọn bớt một mẻ nhé.', 'Được thôi.']],
  hd: [['Hôm nay ra khơi yên tâm rồi. Đa tạ tráng sĩ.', 'Lão trượng giữ sức.']] });
D({ id: 6006, scene: S7, level: 42, end: 42, accept: [S7, 1710], endNpc: [S7, 1710],
  title: 'Nhật Khóa: Vấn An Lý Tùy Phong', story: 'Lý Tùy Phong luyện kiếm bên thác, mỗi ngày đều mong có người đến đàm đạo võ học.',
  objs: () => [talk(S7, 1710)], exp: 6000, copper: 1800, rw: () => [reward(2005, 1)],
  ad: [['Ngươi tới rồi à, ngồi xuống đây luận kiếm với ta một chút.', 'Xin rửa tai lắng nghe.']],
  hd: [['Luận kiếm với ngươi mỗi ngày quả là khoái chí. Mai lại tới nhé.', 'Nhất định.']] });

// ---- assemble -------------------------------------------------------------------------------
function buildOne(spec, type, premise, repeat) {
  const acceptRef = npc(spec.accept[0], spec.accept[1]);
  const endRef = npc(spec.endNpc[0], spec.endNpc[1]);
  const objectives = spec.objs().map(o => { const { _m, _n, ...rest } = o; return rest; });
  const objLine = spec.objs().map(o => objectiveLabel(o)).join(' ');
  const d = {
    id: spec.id, type, name: spec.title, level: spec.level, upLevel: 0, endLevel: spec.end,
    canAbandon: type !== 1, premise,
    acceptNpc: { id: acceptRef.id, name: acceptRef.name, sceneId: acceptRef.sceneId, sceneName: acceptRef.sceneName, x: acceptRef.x, y: acceptRef.y },
    endNpc: { id: endRef.id, name: endRef.name, sceneId: endRef.sceneId, sceneName: endRef.sceneName, x: endRef.x, y: endRef.y },
    exp: spec.exp, copper: spec.copper, rewards: spec.rw(),
    objectives,
    ...descs({ story: spec.story, acceptRef, endRef, objLine }),
    dialogs: [dialog(1, acceptRef, spec.ad), dialog(2, endRef, spec.hd)],
    source: 'local',
  };
  if (repeat) d.repeat = 'daily';
  return d;
}
function objectiveLabel(o) {
  if (o.kind === 1) return `Đánh bại ${o.name} (x${o.need}).`;
  if (o.kind === 2) return `Nói chuyện với ${o.name}.`;
  if (o.kind === 3) return `Thu thập ${o.name} (x${o.need}).`;
  return `${o.name}.`;
}

function build() {
  const existing = JSON.parse(fs.readFileSync(tasksFile));
  const intro = existing.find(d => d.id === 4010);
  if (!intro) throw new Error('intro quest 4010 not found in tasks.json');
  const out = [intro];
  let prev = 4010;
  for (const spec of main) { out.push(buildOne(spec, 1, prev, false)); prev = spec.id; }
  for (const spec of daily) out.push(buildOne(spec, 2, 0, true));
  return out;
}

const defs = build();
// Validate exactly as the server does at startup.
require('../src/gameplay/tasks.cjs').validate(defs);

if (process.argv.includes('--check')) {
  const mains = defs.filter(d => d.id >= 5000 && d.id < 6000), dailies = defs.filter(d => d.id >= 6000);
  const kinds = {};
  for (const d of defs) for (const o of d.objectives) kinds[o.kind] = (kinds[o.kind] || 0) + 1;
  console.log(`total=${defs.length} main=${mains.length} daily=${dailies.length}`);
  console.log('objective kinds:', kinds);
  console.log('level span main:', Math.min(...mains.map(d => d.level)), '->', Math.max(...mains.map(d => d.endLevel)));
} else {
  fs.writeFileSync(tasksFile, JSON.stringify(defs, null, 2) + '\n');
  console.log(`wrote ${defs.length} quests to ${path.relative(ROOT, tasksFile)}`);
}
