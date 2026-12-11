const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Writer } = require('../src/network/codec.cjs');
const createInventory = require('../src/gameplay/inventory.cjs');
const createGuild = require('../src/gameplay/guild.cjs');
const createTasks = require('../src/gameplay/tasks.cjs');
const { loadScenes } = require('../src/world/scene-layers.cjs');

const ROOT = path.join(__dirname, '../..');
const layer = path.join(ROOT, 'resolved-data/scene-29ee050459b0');
const { scenes } = loadScenes(path.join(ROOT, 'resolved-data/scene'), fs.existsSync(layer) ? [layer] : []);

function makeEnv(startTime) {
  let clock = startTime;
  const sent = [];
  const roles = [];
  const clients = new Set();
  const send = (ws, id, fn) => {
    const w = new Writer();
    fn(w);
    sent.push({ id, body: w.bytes() });
  };
  const inv = createInventory({
    send, save: () => {}, stats: () => ({ hp: 1000, mp: 500 }), mana: () => 500,
    self: () => {}, sheet: () => {}, resources: () => {},
    publisherShops: require('../src/data/publisher.cjs').shops,
  });
  const guild = createGuild({
    send, clients, roles: () => roles, save: () => {}, changed: () => {},
  });
  const tasks = createTasks({
    send, save: () => {}, scenes, reward: (r, exp, copper) => { r.exp = (r.exp || 0) + exp; r.copper = (r.copper || 0) + copper; },
    onChange: () => {}, inventory: inv, guild, now: () => clock,
  });
  return { sent, roles, clients, inv, guild, tasks, setClock: (t) => { clock = t; } };
}

test('daily-guild-tasks.json passes schema validation and loads into tasks catalog', () => {
  const dailyGuild = require('../data/daily-guild-tasks.json');
  assert.equal(dailyGuild.length, 10);
  assert.doesNotThrow(() => createTasks.validate(dailyGuild));
  const catalog = createTasks.loadCatalog();
  for (const q of dailyGuild) {
    assert.ok(catalog.some((d) => d.id === q.id), `quest ${q.id} should be loaded in catalog`);
  }
});

test('daily quests (91001..91005) complete and auto-reset after local midnight while online', () => {
  const day1 = new Date(2026, 11, 10, 23, 55, 0).getTime();
  const day2 = new Date(2026, 11, 11, 0, 5, 0).getTime();
  const env = makeEnv(day1);
  const ws = {
    ready: true,
    role: { id: 1, name: 'Test', level: 80, party: 1, scene: 20002, x: 92, y: 68, copper: 0, inventory: { pages: 2, slots: [] } },
  };
  env.roles.push(ws.role);
  env.clients.add(ws);
  env.tasks.login(ws);

  // Accept 91001 ([Hàng Ngày] Dẹp Loạn Đại Thắng Quan) at Trưởng Lão (1724)
  const bAcc = Buffer.alloc(8);
  bAcc.writeInt32BE(1724, 0);
  bAcc.writeInt32BE(91001, 4);
  env.tasks.handle(ws, 302, bAcc);
  assert.ok(ws.role.tasks.active[91001], 'daily quest 91001 accepted');

  // Kill 20 Cường Đạo (1060) on Đại Thắng Quan (20003)
  env.tasks.event(ws, 1, 1060, 20003, 20);
  env.tasks.handle(ws, 304, bAcc);
  assert.ok(ws.role.tasks.completed[91001], 'daily quest 91001 completed');
  assert.ok(ws.role.inventory.slots.some((it) => it.id === 722444 && it.count >= 5), 'granted Long Thần Thạch');

  // Same day: cannot re-accept
  env.tasks.handle(ws, 302, bAcc);
  assert.equal(ws.role.tasks.active[91001], undefined, 'cannot re-accept same day');

  // Cross midnight: refresh() auto-syncs and re-opens 91001
  env.setClock(day2);
  env.tasks.refresh(ws);
  env.tasks.handle(ws, 302, bAcc);
  assert.ok(ws.role.tasks.active[91001], 'daily quest 91001 re-accepted after midnight');
});

test('guild daily quests (92001..92005) require guild membership and award real guild gong & copper', () => {
  const env = makeEnv(new Date(2026, 11, 10, 12, 0, 0).getTime());
  const ws = {
    ready: true,
    role: { id: 2, name: 'BangVien', level: 60, party: 1, scene: 20002, x: 71, y: 71, copper: 0, inventory: { pages: 2, slots: [] } },
  };
  env.roles.push(ws.role);
  env.clients.add(ws);

  // Without guild: accepting 92001 at Sứ Giả Hoạt Động (1727) is refused
  const bAcc = Buffer.alloc(8);
  bAcc.writeInt32BE(1727, 0);
  bAcc.writeInt32BE(92001, 4);
  env.tasks.handle(ws, 302, bAcc);
  assert.equal(ws.role.tasks?.active?.[92001], undefined, 'non-guild player cannot accept guild quest');

  // Join/own a guild
  ws.role.guildData = {
    id: 2, name: 'Hùng Bá', notice: '', flagName: 'HB', flagImg: 1, at: Date.now(), autoJoin: true,
    copper: 0, applies: [], members: [{ id: 2, rank: 1, title: '', gong: 0, copper: 0, at: Date.now() }],
  };
  env.tasks.handle(ws, 302, bAcc);
  assert.ok(ws.role.tasks.active[92001], 'guild member can accept 92001');

  // Talk to Trưởng Lão (1724) at (92, 68)
  ws.role.x = 92; ws.role.y = 68;
  const bTalk = Buffer.alloc(8);
  bTalk.writeInt32BE(1724, 0);
  bTalk.writeInt32BE(92001, 4);
  env.tasks.handle(ws, 303, bTalk);

  // Turn in at Sứ Giả Hoạt Động (1727) at (71, 71)
  ws.role.x = 71; ws.role.y = 71;
  env.tasks.handle(ws, 304, bAcc);
  assert.ok(ws.role.tasks.completed[92001], 'guild quest 92001 completed');
  assert.equal(ws.role.guildData.members[0].gong, 200, 'awarded +200 guild gong');
  assert.equal(ws.role.guildData.copper, 50000, 'awarded +50,000 guild copper fund');
});
