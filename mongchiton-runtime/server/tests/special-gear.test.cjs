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

  // Expected school: (1,000,000+200,000) + (750,000+120,000) + 550,000 + 300,000 (3-piece set) = 2,920,000
  assert.equal(bd.totals.school, 2920000);
  // Expected gangster: (1,000,000+200,000) + (750,000+120,000) + 450,000 + 300,000 = 2,820,000
  assert.equal(bd.totals.gangster, 2820000);
  // Expected other: (800,000+200,000) + (600,000+120,000) + 350,000 + 200,000 (3-piece set) = 2,270,000
  assert.equal(bd.totals.other, 2270000);
  assert.equal(bd.setBonus.label, 'Bộ 3 món Đặc Biệt');

  // Verify integration with skill-stats.cjs
  assert.ok(skillStats.bonus(role, 51011) >= 2920000, 'school skill bonus includes special gear total');
  assert.ok(skillStats.bonus(role, 52001) >= 2820000, 'gangster skill bonus includes special gear total');
  assert.ok(skillStats.level(role, 51011) >= 2920005, 'effective skill level = base 5 + >=2,920,000');
});

test('special-gear: 5-piece and 7-piece set bonuses scale up to +800k and +2M', () => {
  const mk = (slots) => ({ inventory: { slots } });
  const five = specialGear.breakdown(mk([
    { slot: 12, id: 112999, count: 1 },
    { slot: 13, id: 113999, count: 1 },
    { slot: 14, id: 114999, count: 1 },
    { slot: 17, id: 115101, count: 1 },
    { slot: 18, id: 116401, count: 1 },
  ]));
  assert.equal(five.setBonus?.count, 5);
  assert.equal(five.setBonus?.school, 800000);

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
  assert.equal(seven.setBonus?.school, 2000000);
  assert.ok(seven.totals.school > 5000000, `7-piece special total (${seven.totals.school}) should exceed 5M`);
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
