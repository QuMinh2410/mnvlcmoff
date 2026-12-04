// server/data/original-items.json is generated from the captured client tables and is meant
// to be concatenated into inventory.cjs's `defs`. These tests guard the three things a splice
// can get wrong: duplicate ids, an accidental collision with the existing catalog, and a row
// that claims to cover a captured id but does not.
const { test } = require("node:test"),
  assert = require("node:assert/strict");
const file = require("../data/original-items.json");
const catalog = require("../src/gameplay/inventory.cjs").itemDefinitions;
const weapon = require("../../resolved-data/client-data/weapon.json");
const wedding = require("../../resolved-data/client-data/wedding.json");
const prestige = require("../../resolved-data/client-data/prestige.json");
const mentor = require("../../resolved-data/client-data/mentor.json");
const { Writer } = require("../src/network/codec.cjs");

const items = file.items;
// mentor.json#shop sells 2001-2005; inventory.cjs's local starter gear squats on the first
// three. The originals win, so these three ids collide on purpose — see PROTOCOL-SU-DO.md.
const REPLACES = [2001, 2002, 2003];
// Already catalogued from original-mall.json / mount-items.json, so deliberately not repeated.
const ALREADY = [1201, 1227, 9104, 9105, 9141, 9142, 2007];
const ids = new Set(items.map((d) => d.id));
const unique = (list) => [...new Set(list)];

test("the file documents its own provenance and is shaped for a flat concat", () => {
  assert.equal(typeof file.source, "string");
  assert.ok(file.source.length > 500, "field-by-field provenance, not a one-liner");
  for (const table of ["weapon.json", "wedding.json", "prestige.json", "mentor.json"])
    assert.ok(file.source.includes(table), table + " is credited");
  assert.ok(/sampled|SAMPLED/.test(file.source), "the local balance is called out");
  assert.ok(Array.isArray(items) && items.length > 0);
  for (const d of items) {
    assert.equal(typeof d.id, "number", JSON.stringify(d));
    assert.ok(Number.isInteger(d.id) && d.id > 0);
    assert.equal(typeof d.name, "string");
    assert.ok(d.name.length > 0 && d.name.trim() === d.name, d.name);
    assert.ok(Number.isInteger(d.icon) && d.icon > 0, "icon " + d.id);
    assert.ok(Number.isInteger(d.iconBig ?? d.icon));
  }
});

test("every id is unique", () => {
  assert.equal(ids.size, items.length);
});

test("the 2001-2003 replacement is resolved: the originals own those ids", () => {
  // inventory.cjs splices this file in, so the catalog read here is the resolved one. The local
  // starter gear has moved to 900101-900103 and the mentor pills hold 2001-2003.
  for (const id of REPLACES) {
    const row = catalog.find((d) => d.id === id);
    assert.ok(row, id + " missing from the catalog");
    assert.doesNotMatch(row.name, /\(local\)$/, id + " is still the local starter gear");
    assert.ok(mentor.shop.some((r) => r.item === id), id + " is a captured mentor row");
    assert.equal(row.name, items.find((d) => d.id === id).name);
  }
  for (const [moved, to] of [[2001, 900101], [2002, 900102], [2003, 900103]]) {
    const starter = catalog.find((d) => d.id === to);
    assert.ok(starter, to + " missing: the starter piece displaced from " + moved);
    assert.match(starter.name, /\(local\)$/);
    assert.equal(starter.kind, 2, to + " should still be wearable gear");
  }
  // Every id is now defined exactly once across the whole catalog.
  const all = catalog.map((d) => d.id);
  assert.equal(new Set(all).size, all.length, "duplicate id in the spliced catalog");
  // Nothing the catalog already covers is duplicated here.
  const existing = new Set(catalog.map((d) => d.id));
  for (const id of ALREADY) {
    assert.ok(existing.has(id), id + " should already be catalogued");
    assert.equal(items.filter((d) => d.id === id).length, 0, id + " must not be repeated");
  }
});

test("every gear row carries a valid equip position", () => {
  const gear = items.filter((d) => d.kind === 2);
  assert.ok(gear.length >= 24 + 12);
  for (const d of gear) {
    assert.ok(
      Number.isInteger(d.position) && d.position > 0 && d.position <= 24,
      "position " + d.id + " = " + d.position,
    );
    assert.equal(d.stack, 1, "equipment does not stack: " + d.id);
  }
  // Non-equipment must not claim a position, or inventory.cjs's equip path would bite.
  for (const d of items.filter((d) => d.kind !== 2))
    assert.ok(!d.position, "non-gear " + d.id + " must have no position");
  // The two weapon grant families are use items, not body slots.
  for (const row of [...weapon.bow.map((r) => r.itemId), ...weapon.dongxiao.map((r) => r.itemId)])
    assert.notEqual(items.find((d) => d.id === row).kind, 2);
});

test("every captured id the file claims to cover is present", () => {
  const expect = {
    "weapon.json#items": weapon.items.map((r) => r.id).filter((id) => !ALREADY.includes(id)),
    "weapon.json#arrows": weapon.arrows.map((r) => r.id),
    "weapon.json#bowSkills": weapon.bowSkills.map((r) => r.id),
    "weapon.json#bow": weapon.bow.map((r) => r.itemId),
    "weapon.json#dongxiao": unique(weapon.dongxiao.map((r) => r.itemId)),
    "wedding.json#items": wedding.items.map((r) => r.id),
    "prestige.json#shop": unique(prestige.shop.map((r) => r.item)),
    "mentor.json#shop": mentor.shop.map((r) => r.item),
  };
  for (const [table, list] of Object.entries(expect))
    for (const id of list) assert.ok(ids.has(id), table + " id " + id + " is missing");
  assert.equal(expect["weapon.json#dongxiao"].length, 7, "28 grade rows, 7 item ids");
  assert.equal(expect["prestige.json#shop"].length, 18, "30 shop rows, 18 item ids");
  // Plus exactly one fully local row: the Cường Thân Dược the sư đồ ops hand out.
  const counted = new Set(Object.values(expect).flat());
  const extra = items.filter((d) => !counted.has(d.id)).map((d) => d.id);
  assert.deepEqual(extra, [900003]);
  assert.match(items.find((d) => d.id === 900003).name, /\(local\)/);
});

test("captured values are copied verbatim, not re-derived", () => {
  const find = (id) => items.find((d) => d.id === id);
  // Names and icons straight out of the tables.
  for (const row of weapon.arrows) {
    assert.equal(find(row.id).name, row.name);
    assert.equal(find(row.id).icon, row.icon);
  }
  for (const row of weapon.bowSkills) {
    assert.equal(find(row.id).name, row.bookName);
    assert.equal(find(row.id).icon, row.bookIcon);
  }
  for (const row of wedding.items) {
    const d = find(row.id);
    for (const key of ["name", "position", "attack", "hp", "mp", "sp", "icon", "iconBig"])
      assert.equal(d[key], row[key], row.id + "." + key);
  }
  for (const row of prestige.shop) {
    const d = find(row.item);
    assert.equal(d.name, row.name);
    assert.equal(d.icon, row.icon);
    assert.equal(d.iconBig, row.iconBig);
    // "(Trang bị cấp 40)" is in every equipment row's captured desc.
    if (d.kind === 2) assert.equal(d.limitGrade, 40);
  }
  for (const row of mentor.shop) {
    const d = find(row.item);
    assert.equal(d.name, row.name);
    assert.equal(d.icon, row.icon);
    assert.equal(d.iconBig, row.iconBig);
    // The shape mirrors the one captured sibling, original-mall 2007 "Lệnh Ân Sư". Read it from the
    // project catalog before the optional publisher layer, which overrides captured economy fields.
    const ansu = require("../src/gameplay/inventory.cjs").coreDefinitions.find((v) => v.id === 2007);
    assert.equal(d.kind, ansu.kind);
    assert.equal(d.drugType, ansu.drugType, "drugType 12 = grant exp");
    assert.ok(d.drugValue > 0);
  }
  // Bow and flute stats, model id and the captured client level gates.
  for (const row of weapon.bow) {
    const d = find(row.itemId);
    assert.equal(d.name, row.name);
    assert.equal(d.model, row.avatar);
    assert.equal(d.attack, row.atk);
    assert.equal(d.defence, row.def);
    assert.equal(d.hp, row.hp);
    assert.equal(d.limitGrade, 60, "se.bow in chunk-X7RXBXQZ");
  }
  const seen = new Set();
  for (const row of weapon.dongxiao) {
    if (seen.has(row.itemId)) continue;
    seen.add(row.itemId);
    const d = find(row.itemId);
    assert.equal(d.name, row.name);
    assert.equal(d.model, row.avatar);
    assert.equal(d.attack, row.atk);
    assert.equal(d.mp, row.mp);
    assert.equal(d.limitGrade, weapon.props.xiaoLevel, "props.xiaoLevel");
  }
});

test("every row survives the packet 240 definition writer", () => {
  // Mirrors `definitions()` in inventory.cjs field for field; an undefined required field
  // throws here instead of killing a live socket.
  for (const d of items) {
    const w = new Writer();
    w.i32(d.id).u8(d.kind ?? 1).u16(d.limitGrade ?? 1).str(d.name).u8(d.party || 0).i32(d.position || 0);
    for (const key of ["attack", "defence", "crit", "dodge"]) w.f64(d[key] || 0);
    w.i32(d.attackSpeed || 0).i32(d.moveSpeed || 0).f64(d.hp || 0).f64(d.mp || 0).i32(d.sp || 0)
      .i32(d.icon).i32(d.iconBig ?? d.icon).i32(d.model || 0).i32(d.coolingTime ?? 1000)
      .u8(d.publicType ?? 1).i32(d.publicTime ?? 1000).i32(d.stack || 99).i32(d.buyPrice || 0)
      .i32(d.salePrice || 0).u8(d.flags ?? (d.salePrice ? 3 : 0)).i32(d.durability || 0)
      .u16(d.drugType || 0).i32(d.drugValue ?? d.value ?? 0);
    for (let i = 0; i < 7; i++) w.i32(d.optMax?.[i] || 0);
    assert.ok(w.bytes().length > 0);
  }
});

test("nothing here leaks into the NPC merchant shops", () => {
  // inventory.cjs's `shop()` offers any non-original def with a buyPrice, so a stray price
  // would put a wedding jade or a bow in the Tạp Hóa window.
  for (const d of items) {
    assert.ok(!d.buyPrice, d.id + " must not be NPC-purchasable");
    assert.ok(!d.shopType, d.id + " must not claim a merchant tab");
  }
});
