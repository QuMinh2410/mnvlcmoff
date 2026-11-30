const MAX_LEVEL = 200;
const requiredExp = level => Math.floor(100 * Math.max(1, level) ** 1.6);
function reward(role, exp, copper) {
  role.exp = Math.max(0, role.exp || 0) + exp;
  role.copper = (role.copper || 0) + copper;
  const before = role.level;
  while (role.level < MAX_LEVEL && role.exp >= requiredExp(role.level)) {
    role.exp -= requiredExp(role.level);
    role.level++;
    role.free = (role.free || 0) + 5;
  }
  if (role.level >= MAX_LEVEL) role.exp = Math.min(role.exp, requiredExp(MAX_LEVEL));
  return role.level - before;
}
module.exports = { MAX_LEVEL, requiredExp, reward };
