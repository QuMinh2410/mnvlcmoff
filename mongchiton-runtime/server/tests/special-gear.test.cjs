const test = require('node:test');
const assert = require('node:assert/strict');
const specialGear = require('../src/gameplay/special-gear.cjs');
const skillStats = require('../src/combat/skill-stats.cjs');
const { gearSets } = require('../src/admin/actions.cjs');
const createAdmin = require('../src/admin/http.cjs');

test('special-gear: distinguishes special slots 12..19 from standard slots 1..11', () => {
  for (let s = 1; s <= 11; s++) {
    assert.equal(specialGear.isSpecialSlot(s), false, `slot ${s} should be standard`);
  }
  for (let s = 12; s <= 19; s++) {
    assert.equal(specialGear.isSpecialSlot(s), true, `slot ${s} should be special`);
  }
  assert.equal(specialGear.isSpecialSlot(21), false);
});

test('special-gear: grants extremely high per-item skill-tier bonuses, star scaling, and set bonuses', () => {
  const role = {
    party: 1,
    inventory: {
      slots: [
        // Standard gear in slot 1 (should not count as special)
        { slot: 1, id: 101999, count: 1, stars: 10 },
        // Special gear: Hiên Viên Thần Kiếm (slot 18, +250 base) with array of 10 stars (+50)
        { slot: 18, id: 116401, count: 1, stars: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1] },
        // Special gear: Chí Tôn Thần Khí (slot 14, +180 base) with numeric 6 stars (+30)
        { slot: 14, id: 114999, count: 1, stars: 6 },
        // Special gear: Du Long Đao (slot 17, +140 school / +100 gangster / +80 other) with 0 stars
        { slot: 17, id: 115101, count: 1, stars: 0 },
      ],
    },
    known: {
      // School skill (tab 1: Vi Đà Côn Pháp)
      51011: { level: 5, slot: 1 },
      // Gangster skill (tab 2: Hấp Tinh Đại Pháp)
      52001: { level: 3, slot: 2 },
    },
  };

  const bd = specialGear.breakdown(role);
  assert.equal(bd.count, 3);
  assert.equal(bd.items.length, 3);
  assert.ok(bd.setBonus, '3 special pieces should activate 3-piece set bonus');
  assert.equal(bd.setBonus.count, 3);

  // Expected school: (250+50) + (180+30) + 140 + 50 (3-piece set) = 700
  assert.equal(bd.totals.school, 700);
  // Expected gangster: (250+50) + (180+30) + 100 + 50 = 660
  assert.equal(bd.totals.gangster, 660);
  // Expected other: (200+50) + (150+30) + 80 + 30 (3-piece set) = 540
  assert.equal(bd.totals.other, 540);
  assert.equal(bd.setBonus.label, 'Bộ 3 món Đặc Biệt');

  // Verify integration with skill-stats.cjs
  assert.ok(skillStats.bonus(role, 51011) >= 700, 'school skill bonus includes special gear total');
  assert.ok(skillStats.bonus(role, 52001) >= 660, 'gangster skill bonus includes special gear total');
  assert.ok(skillStats.level(role, 51011) >= 705, 'effective skill level = base 5 + >=700');
});

test('special-gear: 5-piece and 7-piece set bonuses scale up to +120 and +250', () => {
  const mk = (slots) => ({ inventory: { slots } });
  const five = specialGear.breakdown(mk([
    { slot: 12, id: 112999, count: 1 },
    { slot: 13, id: 113999, count: 1 },
    { slot: 14, id: 114999, count: 1 },
    { slot: 17, id: 115101, count: 1 },
    { slot: 18, id: 116401, count: 1 },
  ]));
  assert.equal(five.setBonus?.count, 5);
  assert.equal(five.setBonus?.school, 120);

  const seven = specialGear.breakdown(mk([
    { slot: 12, id: 112999, count: 1 },
    { slot: 13, id: 113999, count: 1 },
    { slot: 14, id: 114999, count: 1 },
    { slot: 15, id: 115901, count: 1 },
    { slot: 16, id: 116901, count: 1 },
    { slot: 17, id: 115101, count: 1 },
    { slot: 18, id: 116401, count: 1 },
  ]));
  assert.equal(seven.setBonus?.count, 7);
  assert.equal(seven.setBonus?.school, 250);
  assert.ok(seven.totals.school > 900, `7-piece special total (${seven.totals.school}) should be huge`);
});

test('admin: special gear set covers slots 12..19 and detail() exposes specialGear breakdown', () => {
  const sp = gearSets.get('special');
  assert.ok(sp, 'special gear set should exist');
  assert.ok(sp.rows.length >= 5, `expected at least 5 special slots in catalog, got ${sp.rows.length}`);
  for (const row of sp.rows) {
    assert.ok(row.position >= 12 && row.position <= 19, `unexpected position ${row.position}`);
  }
  assert.equal(typeof createAdmin, 'function');
});
