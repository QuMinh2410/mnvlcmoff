const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Writer } = require('../src/network/codec.cjs');
const createInventory = require('../src/gameplay/inventory.cjs');
const createTasks = require('../src/gameplay/tasks.cjs');
const { loadScenes } = require('../src/world/scene-layers.cjs');

const ROOT = path.join(__dirname, '../..');
const layer = path.join(ROOT, 'resolved-data/scene-29ee050459b0');
const { scenes } = loadScenes(path.join(ROOT, 'resolved-data/scene'), fs.existsSync(layer) ? [layer] : []);

function makeEnv() {
  const sent = [];
  const send = (ws, id, fn) => {
    const w = new Writer();
    fn(w);
    sent.push({ id, body: w.bytes() });
  };
  const inv = createInventory({
    send,
    save: () => {},
    stats: () => ({ hp: 1000, mp: 500 }),
    mana: () => 500,
    self: () => {},
    sheet: () => {},
    resources: () => {},
    publisherShops: require('../src/data/publisher.cjs').shops,
  });
  const tasks = createTasks({
    send,
    save: () => {},
    scenes,
    reward: () => 0,
    onChange: () => {},
    inventory: inv,
    random: () => 0.1,
  });
  return { sent, inv, tasks };
}

test('merchant NPCs keep "Mua bán vật phẩm" button even when quests are active at that NPC', () => {
  const { sent, inv, tasks } = makeEnv();
  // Lưu Thủ Nghĩa (1030, Thuốc) in Chung Nam Sơn 2 (20001) at (65, 57)
  const npc1030 = scenes.get(20001).npcs.find((n) => n.id === 1030);
  const ws = {
    ready: true,
    role: {
      id: 1, level: 20, party: 1, scene: 20001, x: npc1030.x, y: npc1030.y,
      copper: 10000,
      inventory: { pages: 1, slots: [] },
      tasks: { active: { 4061: { counts: [0] } }, completed: {} },
    },
  };
  const b = Buffer.alloc(4);
  b.writeInt32BE(1030, 0);
  assert.equal(tasks.handle(ws, 300, b), true);
  const s320 = sent.find((p) => p.id === 320);
  assert.ok(s320, 'S 320 menu should be sent');
  const buf = s320.body;
  const npcId = buf.readInt32BE(0);
  const shopType = buf.readInt32BE(8);
  const funcCount = buf[12];
  assert.equal(npcId, 1030);
  assert.equal(shopType, 4, 'Thuốc merchant shopType=4 must be preserved alongside quest 4061');
  assert.equal(funcCount, 1, 'Mua bán vật phẩm func row must be present');

  // Verify Vũ Khí (1638), Bí Kíp (1650), Danh Vọng (1725), Chủ Tiệm Tạp Hóa (1739), and Giả Ý Bính (1090) are all recognized as merchants
  for (const id of [1090, 1638, 1650, 1725, 1739]) {
    const npc = scenes.get(20002).npcs.find((n) => n.id === id);
    assert.ok(npc, `NPC ${id} exists in Tương Dương`);
    assert.ok(inv.merchantShopType(npc) > 0, `NPC ${id} (${npc.name}) should have a valid shopType`);
  }
});

test('Giả Ý Bính (1090) sells Đùi Gà Thơm Phức (20005) for quest 5400 Mua Đùi Gà', () => {
  const { sent, inv } = makeEnv();
  const npc1090 = scenes.get(20002).npcs.find((n) => n.id === 1090);
  const ws = {
    ready: true,
    role: {
      id: 2, level: 20, party: 1, scene: 20002, x: npc1090.x, y: npc1090.y,
      copper: 5000,
      inventory: { pages: 1, slots: [] },
    },
  };
  const bOpen = Buffer.alloc(4);
  bOpen.writeInt32BE(1090, 0);
  assert.equal(inv.handle(ws, 266, bOpen), true);
  assert.ok(sent.some((p) => p.id === 246), 'S 246 shop list sent for Giả Ý Bính');

  const bBuy = Buffer.alloc(12);
  bBuy.writeInt32BE(1090, 0);
  bBuy.writeInt32BE(20005, 4);
  bBuy.writeInt32BE(1, 8);
  assert.equal(inv.handle(ws, 267, bBuy), true);
  assert.ok(ws.role.inventory.slots.some((it) => it.id === 20005 && it.count === 1), 'Đùi Gà Thơm Phức bought into bag');
});

test('collect (kind 3) objectives without explicit drop table still drop from monsters on the objective scene', () => {
  const { tasks } = makeEnv();
  // Quest 1006 Đoạt Lại Túi Tiền: kind 3 item 20001 on scene 20004 (Ngưu Gia Thôn)
  const ws = {
    ready: true,
    role: {
      id: 3, level: 25, party: 1, scene: 20004, x: 50, y: 50,
      inventory: { pages: 1, slots: [] },
      tasks: { active: { 1006: { counts: [0] } }, completed: {} },
    },
  };
  tasks.event(ws, 1, 1060, 20004, 1);
  assert.ok(ws.role.inventory.slots.some((it) => it.id === 20001), 'fallback scene drop granted quest item 20001');
});

test('C266 sends S240 definitions before S246 for publisher-only shop goods (30301 Linh Lộ at Lưu Thủ Nghĩa 1030) and quest 4061 completes', () => {
  const { sent, inv, tasks } = makeEnv();
  const npc1030 = scenes.get(20001).npcs.find((n) => n.id === 1030);
  const ws = {
    ready: true,
    role: {
      id: 4, level: 20, party: 1, scene: 20001, x: npc1030.x, y: npc1030.y,
      copper: 5000,
      inventory: { pages: 1, slots: [] },
      tasks: { active: { 4061: { counts: [0] } }, completed: {} },
    },
  };
  const bOpen = Buffer.alloc(4);
  bOpen.writeInt32BE(1030, 0);
  assert.equal(inv.handle(ws, 266, bOpen), true);

  const idx240 = sent.findIndex((p) => p.id === 240);
  const idx246 = sent.findIndex((p) => p.id === 246);
  assert.ok(idx240 >= 0, 'S 240 definitions must be sent for publisher-only shop items');
  assert.ok(idx246 > idx240, 'S 240 definitions must arrive BEFORE S 246 ShopList');

  // Parse S 246 items and confirm 30301 Linh Lộ is listed
  const buf246 = sent[idx246].body;
  const count = buf246.readUInt16BE(5);
  const itemIds = [];
  for (let i = 0; i < count; i++) itemIds.push(buf246.readInt32BE(7 + i * 8));
  assert.ok(itemIds.includes(30301), 'S 246 at Lưu Thủ Nghĩa must include 30301 Linh Lộ');

  // Buy 30301 Linh Lộ and complete quest 4061 Mua Thuốc
  const bBuy = Buffer.alloc(12);
  bBuy.writeInt32BE(1030, 0);
  bBuy.writeInt32BE(30301, 4);
  bBuy.writeInt32BE(1, 8);
  assert.equal(inv.handle(ws, 267, bBuy), true);
  assert.ok(ws.role.inventory.slots.some((it) => it.id === 30301 && it.count === 1), '30301 Linh Lộ bought into bag');

  const bDone = Buffer.alloc(8);
  bDone.writeInt32BE(1030, 0);
  bDone.writeInt32BE(4061, 4);
  assert.equal(tasks.handle(ws, 304, bDone), true);
  assert.ok(ws.role.tasks.completed[4061], 'quest 4061 Mua Thuốc completed after buying Linh Lộ');
});

