const config = require("../../data/skill-timing.json");
const skills = new Map(config.skills.map((d) => [d.id, d]));
let itemDefMap = null;
function gearAttackSpeed(r) {
  if (!r?.inventory?.slots) return 0;
  if (!itemDefMap) {
    const defs = require("../gameplay/inventory.cjs").itemDefinitions;
    itemDefMap = new Map(defs.map((d) => [d.id, d]));
  }
  let bonus = 0;
  for (const it of r.inventory.slots) {
    if (it.slot >= 100) continue;
    const d = itemDefMap.get(it.id);
    if (d?.position === it.slot && d.attackSpeed) bonus += d.attackSpeed;
  }
  return bonus;
}
function attackSpeed(r) {
  let speed =
    100 +
    Math.max(
      0,
      Number.isSafeInteger(r.attackSpeedBonus) ? r.attackSpeedBonus : 0,
    );
  if (r.mounts) speed += require("../gameplay/mounts.cjs").bonuses(r)[7];
  if (r.weapon) speed += require("../gameplay/weapon.cjs").bonuses(r).attackSpeed || 0;
  if (r.inventory) speed += gearAttackSpeed(r);
  if ((r.combat?.effects?.[53019]?.until || 0) > Date.now()) speed /= 1.3;
  return Math.max(1, Math.min(65535, Math.floor(speed)));
}
function cooldown(r, def) {
  const d = skills.get(def.id);
  const factor = 1 + attackSpeed(r) / 1000;
  if (config.overrides[def.id]) return Math.max(40, Math.trunc(config.overrides[def.id] / factor));
  if (!d) return Math.max(40, Math.trunc((def.cdOwn || 800) / factor));
  if (config.fixedTypes.includes(d.type) || config.fixedIds.includes(d.id))
    return Math.max(40, Math.trunc(d.baseMs / factor));
  return Math.max(40, Math.trunc(d.baseMs / factor / 3));
}
// Shared action pacing scales alongside the client cooldown formula.
function actionDelay(r) {
  return Math.max(40, Math.trunc((800 * 1.1) / (1 + attackSpeed(r) / 1000)));
}
// Dynamic S214 hitMs synced with actionDelay so client VFX/landAt tracks high attack speed.
function hitDelay(r) {
  return Math.max(40, Math.min(200, Math.floor(actionDelay(r) * 0.45)));
}
const CAST_BUFFER_MS = 80;
module.exports = { attackSpeed, cooldown, actionDelay, hitDelay, CAST_BUFFER_MS };
