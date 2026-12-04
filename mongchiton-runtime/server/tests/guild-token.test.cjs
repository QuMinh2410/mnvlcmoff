// Bang Chủ Lệnh (1209): guild.cjs needs it in the bag to found a guild, so the catalog must define it
// and a shop must sell it, or a fresh character can never found one.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { Writer } = require('../src/network/codec.cjs');
const inventoryFactory = require('../src/gameplay/inventory.cjs');
const createGuild = require('../src/gameplay/guild.cjs');

const body = fn => { const w = new Writer(); fn?.(w); return w.bytes(); };

test('Bang Chủ Lệnh is a catalog item sold in the general store', () => {
  const def = inventoryFactory.itemDefinitions.find(d => d.id === 1209);
  assert.ok(def, '1209 has a catalog definition');
  assert.equal(def.name, 'Bang Chủ Lệnh');
  assert.ok(def.buyPrice > 0, 'it has a shop price');
  assert.equal(def.shopType, undefined, 'no shopType, so it lands in the general store');
});

test('a fresh character buys Bang Chủ Lệnh from the general store and founds a guild with it', () => {
  // Lưu Thủ Nghĩa (NPC 1030) in Chung Nam Sơn 2 is the general store (it sells Kim Sang Dược).
  const role = { id: 1, name: 'P1', level: 30, scene: 20001, x: 65, y: 57, copper: 1100000 };
  const ws = { ready: true, role };
  const inv = inventoryFactory({ send: () => {}, save: () => {}, self: () => {}, sheet: () => {} });
  const call = (id, fn) => inv.handle(ws, id, body(fn));
  inv.init(role);
  call(300, w => w.i32(1030));                    // talk to the merchant
  call(266, w => w.i32(1030));                    // open the shop
  call(267, w => w.i32(1030).i32(1209).i32(1));   // buy one Bang Chủ Lệnh
  const def = inventoryFactory.itemDefinitions.find(d => d.id === 1209);
  assert.equal(role.copper, 1100000 - def.buyPrice, 'the token was paid for');
  assert.ok(role.inventory.slots.some(s => s.id === 1209 && s.count === 1), 'the token is in the bag');

  const clients = new Set([ws]);
  const guild = createGuild({ send: () => {}, clients, roles: () => [role], save: () => {} });
  // Same names as guild.test.cjs; the name rules themselves are covered there.
  guild.handle(ws, 1801, body(w => w.str('Bang A').str('Thông báo').str('Cờ A').u8(1)));
  assert.ok(role.guildData, 'the guild was founded');
  assert.equal(role.guildData.members[0].id, 1);
  assert.ok(!role.inventory.slots.some(s => s.id === 1209 && s.count > 0), 'founding consumed the token');
});
