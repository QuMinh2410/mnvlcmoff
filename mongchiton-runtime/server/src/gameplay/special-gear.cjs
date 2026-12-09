// Special High-Tier Equipment (Trang bị Cao Cấp Đặc Biệt, slots 12-19):
// Separated from standard worn gear (slots 1-11) and grants massive bonus skill tiers
// by equipment type, item tier, enhancement stars, and equipped set count.
const RULES = require('../../data/special-gear-skills.json');

const SPECIAL_SET = new Set(RULES.specialSlots);
const isSpecialSlot = (slot) => SPECIAL_SET.has(Number(slot));

let defsById = null;
function getDef(id) {
  if (!defsById) {
    defsById = new Map(require('./inventory.cjs').itemDefinitions.map((d) => [d.id, d]));
  }
  return defsById.get(id);
}

function starCountOf(stars) {
  if (Array.isArray(stars)) return stars.length;
  return Math.max(0, Number(stars) || 0);
}

function bonusForItem(slot, itemId, stars = 0) {
  if (!isSpecialSlot(slot)) return { school: 0, gangster: 0, other: 0 };
  const base =
    RULES.itemOverrides[String(itemId)] ||
    RULES.slotDefaults[String(slot)] || { school: 0, gangster: 0, other: 0 };
  const starAdd = starCountOf(stars) * (RULES.starBonusPerLevel || 0);
  return {
    school: (base.school || 0) + starAdd,
    gangster: (base.gangster || 0) + starAdd,
    other: (base.other || 0) + starAdd,
  };
}

function breakdown(role) {
  const slots = role?.inventory?.slots || [];
  const items = [];
  let school = 0;
  let gangster = 0;
  let other = 0;

  for (const it of slots) {
    if (!isSpecialSlot(it.slot)) continue;
    const def = getDef(it.id);
    const stars = starCountOf(it.stars);
    const b = bonusForItem(it.slot, it.id, stars);
    school += b.school;
    gangster += b.gangster;
    other += b.other;
    items.push({
      slot: it.slot,
      slotName: RULES.slotNames[String(it.slot)] || `Ô ${it.slot}`,
      id: it.id,
      name: def?.name || `#${it.id}`,
      stars,
      bonus: b,
    });
  }

  let activeSet = null;
  for (const tier of RULES.setBonuses || []) {
    if (items.length >= tier.count) activeSet = tier;
  }
  if (activeSet) {
    school += activeSet.school || 0;
    gangster += activeSet.gangster || 0;
    other += activeSet.other || 0;
  }

  return {
    count: items.length,
    items: items.sort((a, b) => a.slot - b.slot),
    setBonus: activeSet,
    totals: { school, gangster, other },
  };
}

function skillBonus(role, _skillId, tab) {
  if (!role?.inventory?.slots?.length) return 0;
  const { totals } = breakdown(role);
  if (tab === 1) return totals.school;
  if (tab === 2) return totals.gangster;
  return totals.other;
}

module.exports = {
  rules: RULES,
  SPECIAL_SLOTS: RULES.specialSlots,
  SLOT_NAMES: RULES.slotNames,
  isSpecialSlot,
  bonusForItem,
  breakdown,
  skillBonus,
};
