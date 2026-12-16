// Player Bot AI (Bot AI Người Chơi) with full Farm, PK, and contextual Chat behaviors.
// Bots join the live world as virtual peers (ws.isBot = true) with real entities so human players
// see them walk (S105), cast sect skills (S214/S109), fight monsters & World Bosses, engage in PK
// through pvp.cjs, and converse over S108 chat — without polluting persistent db.roles / state.json.
const CONFIG = require('../../data/player-bots.json');

const DIRS = [
  [-1, 0], [0, -1], [1, 0], [0, 1],
  [-1, -1], [1, -1], [1, 1], [-1, 1],
];
const DIR_WIRE = [7, 1, 3, 5, 0, 2, 4, 6];
const GUARDS = new Set([2456, 2457]);
const distance = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

module.exports = function createPlayerBots({
  send,
  clients,
  world,
  collision,
  scenes,
  gameplay,
  writeEntity,
  landing,
  worldBoss,
  now = Date.now,
  random = Math.random,
  config = CONFIG,
}) {
  const bots = new Map(); // botId -> botState
  let enabled = false;
  let nextId = config.idStart || 900001;
  let lastTickAt = 0;
  const pendingReplies = []; // { at, botId, channel, text }

  const pick = (arr) => arr[Math.floor(random() * arr.length)];
  const fmt = (tpl, vars) =>
    String(tpl || '').replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : ''));

  const itemDefs = require('./inventory.cjs').itemDefinitions;
  const mountModels = require('../../data/mount-models.json');

  function inferTier(opts) {
    if (opts.gearTier && config.tierDefaults?.[opts.gearTier]) return opts.gearTier;
    const lv = Number(opts.level) || 80;
    if (lv >= 100) return 'top';
    if (lv >= 80) return 'high';
    return 'mid';
  }

  function pickGearForSlot(pos, party, maxLv, tier) {
    const candidates = itemDefs.filter(
      (d) =>
        d.position === pos &&
        (!d.party || d.party === party) &&
        (d.limitGrade || 1) <= maxLv &&
        (tier === 'top' || !String(d.name || '').includes('(VIP)')),
    );
    if (!candidates.length) return null;
    candidates.sort((a, b) => {
      const aScore = (a.limitGrade || 1) * 100 + (a.attack || 0) + (a.defence || 0) + (a.hp || 0) / 10;
      const bScore = (b.limitGrade || 1) * 100 + (b.attack || 0) + (b.defence || 0) + (b.hp || 0) / 10;
      return bScore - aScore;
    });
    return candidates[0];
  }

  function equipBotLoadout(role, opts, tier) {
    const td = config.tierDefaults?.[tier] || { stars: 8, quality: 3, mounts: [12341], bowRange: [4, 5], realmSkills: 400 };
    const maxGearLv = tier === 'top' ? 120 : tier === 'high' ? 100 : 80;

    // 1. Equip full 14-slot gear (Vũ khí .. Thần khí) with enhancement stars & high quality
    role.inventory ||= { slots: [], bagSize: 40 };
    role.inventory.slots = (role.inventory.slots || []).filter((it) => it.slot >= 100);
    for (let pos = 1; pos <= 14; pos++) {
      const def = pickGearForSlot(pos, role.party, maxGearLv, tier);
      if (!def) continue;
      role.inventory.slots.push({
        slot: pos,
        id: def.id,
        count: 1,
        quality: td.quality || 4,
        stars: td.stars || 8,
      });
    }

    // 2. High-tier mount (ridden -> appearance.cjs kind 2)
    const mountId = opts.mountId && mountModels[opts.mountId] ? opts.mountId : pick(td.mounts || [20069]);
    role.mounts ||= { list: [], rideId: 0, fightId: 0, rideSkin: 0, fightSkin: 0, slotCount: 4 };
    role.mounts.list = [{ id: 1, horseId: mountId, grade: tier === 'top' ? 10 : tier === 'high' ? 8 : 6, level: role.level, exp: 0, skills: [] }];
    role.mounts.rideId = 1;
    role.mounts.rideSkin = mountId;

    // 3. Visible Binh Khí on back (Cung or Ống Tiêu -> appearance.cjs kind 5)
    role.weapon ||= {
      hidden: { id: 0, progress: 0, luck: 0, use: false, attr: false, unsealed: false },
      bow: { id: 0, use: false, visible: true, lucky: 0, books: [], slots: [] },
      xiao: { id: 0, progress: 0, luck: 0, use: false, visible: true },
    };
    if (opts.xiaoId) {
      role.weapon.xiao.id = opts.xiaoId;
      role.weapon.xiao.use = true;
      role.weapon.xiao.visible = true;
    } else {
      const [lo, hi] = td.bowRange || [5, 7];
      role.weapon.bow.id = opts.bowId || (lo + Math.floor(random() * (hi - lo + 1)));
      role.weapon.bow.use = true;
      role.weapon.bow.visible = true;
    }
    role.weapon.hidden.id = tier === 'top' ? 24 : tier === 'high' ? 16 : 8;
    role.weapon.hidden.use = true;

    // 4. Sect skills + high total skill levels for Cảnh Giới aura (appearance.cjs kind 52)
    const skillIds = config.partySkills?.[String(role.party)] || [51011];
    const perSkill = Math.max(10, Math.ceil((td.realmSkills || 400) / Math.max(1, skillIds.length)));
    for (const sid of skillIds) {
      role.known[sid] = { level: perSkill };
    }

    // 5. Top-tier bots carry the looping meridian ground halo (eid2882, kind 6)
    role.look = (role.look || []).filter((e) => e.kind !== 6);
    if (td.aura) role.look.push({ kind: 6, avatar: 2882 });
  }

  function makeRole(opts) {
    const id = opts.id || nextId++;
    const party = [1, 2, 3, 4].includes(opts.party) ? opts.party : 1 + Math.floor(random() * 4);
    const tier = inferTier(opts);
    const td = config.tierDefaults?.[tier];
    const defaultLv = td ? td.minLevel + Math.floor(random() * (td.maxLevel - td.minLevel + 1)) : 80;
    const level = Math.max(1, Math.min(200, Number(opts.level) || defaultLv));
    const scene = scenes.has(opts.scene) ? opts.scene : 20001;
    const pt = landing(scene) || { x: 40, y: 40 };
    const role = {
      id,
      name: String(opts.name || `Hiệp Khách ${id - (config.idStart || 900001) + 1}`).slice(0, 24),
      party,
      head: opts.head ?? (10 + (party % 5)),
      sex: opts.sex ?? 0,
      body: 158,
      level,
      scene,
      x: opts.x ?? pt.x,
      y: opts.y ?? pt.y,
      account: '__bot__',
      pkMode: opts.personality === 'pk_hunter' ? 3 : 0,
      gearTier: tier,
      isBot: true,
    };
    gameplay.init(role);
    equipBotLoadout(role, opts, tier);
    const st = gameplay.stats(role);
    role.combat.hp = st.hp;
    role.combat.mp = st.mp;
    return role;
  }

  function createBotWs(role) {
    const ws = {
      ready: true,
      readyState: 1,
      isBot: true,
      role,
      entity: null,
      send: () => {},
      close: () => {},
      terminate: () => {},
    };
    ws.entity = {
      id: role.id,
      scene: role.scene,
      x: role.x,
      y: role.y,
      peer: ws,
      write: (w) => writeEntity(w, role),
    };
    return ws;
  }

  const itemDefMap = new Map(itemDefs.map((d) => [d.id, d]));

  function say(bot, channel, text, allowBanter = true) {
    if (!bot || !text) return false;
    const r = bot.ws.role;
    const ch = channel === 1 ? 1 : 0;
    let heard = 0;
    for (const peer of clients) {
      if (!peer.ready || peer.isBot || !peer.role) continue;
      if (ch === 0 && (peer.role.scene !== r.scene || (peer.entity?.place ?? peer.role.scene) !== (bot.ws.entity?.place ?? r.scene))) {
        continue;
      }
      send(peer, 108, (w) => w.u8(ch).u32(r.id).str(r.name).str(text));
      heard++;
    }
    bot.lastChatAt = now();
    const minMs = config.chatMinMs || 7000;
    const maxMs = Math.max(minMs + 1000, config.chatMaxMs || 18000);
    bot.nextChatAt = now() + minMs + Math.floor(random() * (maxMs - minMs));

    // Bot-to-bot banter on World channel so the chat board feels lively and fun!
    if (allowBanter && heard > 0 && ch === 1 && bots.size > 1 && config.chat.banterReplies?.length && random() < (config.banterChance ?? 0.55)) {
      const others = [...bots.values()].filter((b) => b.id !== bot.id);
      if (others.length) {
        const responder = pick(others);
        const replyLine = fmt(pick(config.chat.banterReplies), { speaker: r.name });
        const delay = 1800 + Math.floor(random() * 3200);
        pendingReplies.push({ at: now() + delay, botId: responder.id, channel: 1, text: replyLine, banter: false });
      }
    }
    return true;
  }

  function ensureBotStall(role) {
    role.stall ||= {
      name: `Tiệm ${role.name}`.slice(0, 18),
      open: 10,
      rows: [],
      next: 1,
      log: [],
    };
    return role.stall;
  }

  function priceForItem(def, count, quality) {
    const base = def?.position > 0
      ? 25000 + (def.limitGrade || 1) * 800 + (quality || 1) * 15000
      : 12000 + (quality || 1) * 8000;
    return Math.max(5000, Math.floor(base * Math.max(1, count)));
  }

  function listLootOnStall(bot, itemId, count = 1, quality = 3, customPrice = 0, announce = true) {
    const def = itemDefMap.get(itemId);
    if (!def) return null;
    const r = bot.ws.role;
    const s = ensureBotStall(r);
    // Rotate out the oldest listing if the 10-slot stall is full.
    if (s.rows.length >= s.open) s.rows.shift();
    const used = new Set(s.rows.map((row) => row.slot));
    let slot = 1;
    while (used.has(slot)) slot++;
    const qty = Math.max(1, Math.min(def.stack || 99, count));
    const copper = customPrice > 0 ? customPrice : priceForItem(def, qty, quality);
    const item = { id: itemId, count: qty, quality: quality || def.quality || 2 };
    if (def.position > 0 && quality >= 3) item.stars = 3 + Math.floor(random() * 5);
    const entry = { lot: s.next++, slot, item, copper, gold: 0, at: now() };
    s.rows.push(entry);

    if (announce && config.chat.stallSell?.length) {
      const hasHumans = [...clients].some((p) => p.ready && !p.isBot);
      if (hasHumans) {
        say(bot, 1, fmt(pick(config.chat.stallSell), {
          item: def.name,
          count: qty,
          copper: copper.toLocaleString('en-US'),
        }), true);
      }
    }
    return entry;
  }

  function seedBotStall(bot) {
    const pool = config.stallFallbackPool || [];
    const n = Math.min(config.stallSeedCount || 2, pool.length);
    for (let i = 0; i < n; i++) {
      const p = pick(pool);
      const [lo, hi] = p.count || [1, 1];
      const qty = lo + Math.floor(random() * (hi - lo + 1));
      listLootOnStall(bot, p.id, qty, 3, (p.price || 15000) * qty, false);
    }
  }

  function harvestMobLoot(bot, target) {
    const r = bot.ws.role;
    let picked = null;
    if (gameplay.drops?.roll) {
      const rolled = gameplay.drops.roll(target, r).filter((it) => it.itemId > 0 && itemDefMap.has(it.itemId));
      if (rolled.length) {
        const drop = pick(rolled);
        picked = { id: drop.itemId, count: drop.count || 1, quality: drop.quality || 2, price: 0 };
      }
    }
    if (!picked && config.stallFallbackPool?.length && random() < 0.35) {
      const fb = pick(config.stallFallbackPool);
      const [lo, hi] = fb.count || [1, 1];
      const qty = lo + Math.floor(random() * (hi - lo + 1));
      picked = { id: fb.id, count: qty, quality: 3, price: (fb.price || 15000) * qty };
    }
    if (picked) {
      listLootOnStall(bot, picked.id, picked.count, picked.quality, picked.price, true);
    }
  }

  function onBotSold(owner, buyer, entry) {
    if (!owner?.isBot) return;
    const bot = bots.get(owner.id);
    if (!bot || !config.chat.stallSold?.length) return;
    say(bot, 1, fmt(pick(config.chat.stallSold), {
      buyer: buyer?.name || 'huynh đệ',
      item: entry?.item || 'vật phẩm',
    }), false);
  }

  function stepToward(bot, goal) {
    const ws = bot.ws;
    const r = ws.role;
    const options = DIRS.map(([dx, dy], idx) => ({ x: r.x + dx, y: r.y + dy, idx }))
      .filter((p) => collision.canStep(r.scene, r.x, r.y, p.x, p.y));
    if (!options.length) return false;
    options.sort((a, b) => distance(a, goal) - distance(b, goal));
    const best = options[0];
    if (distance(best, goal) >= distance(r, goal)) return false;
    const dir = DIR_WIRE[best.idx];
    for (const peer of world.observers(ws.entity)) {
      if (!peer.isBot) {
        send(peer, 105, (w) => w.u32(r.id).u16(100).i16(r.x).i16(r.y).u8(1).u8(dir << 4));
      }
    }
    r.x = best.x;
    r.y = best.y;
    world.move(ws.entity, r.x, r.y);
    return true;
  }

  function transferBot(bot, targetScene) {
    if (!scenes.has(targetScene)) return false;
    const pt = landing(targetScene);
    if (!pt) return false;
    const ws = bot.ws;
    const r = ws.role;
    if (ws.entity) world.remove(ws.entity);
    r.scene = targetScene;
    r.x = pt.x;
    r.y = pt.y;
    ws.entity.scene = targetScene;
    ws.entity.place = undefined;
    ws.entity.x = pt.x;
    ws.entity.y = pt.y;
    gameplay.dummy(ws);
    world.add(ws.entity);
    bot.goal = null;
    return true;
  }

  function castSkillOnMonster(bot, target, ts) {
    const ws = bot.ws;
    const r = ws.role;
    const skills = config.partySkills?.[String(r.party)] || [51011];
    const skillId = pick(skills);
    const atk = gameplay.stats(r).atk;
    const dmg = Math.max(1, Math.floor(atk * (0.9 + random() * 0.35)));

    bot.nextAttackAt = ts + (config.attackCdMs || 1200);
    for (const peer of world.observers(ws.entity)) {
      if (!peer.isBot) send(peer, 214, (w) => w.u32(r.id).i32(skillId).u8(1).u32(target.id).u16(200));
    }

    const effDmg = worldBoss?.mitigateDamage ? worldBoss.mitigateDamage(target, dmg) : dmg;
    const dealt = Math.min(target.hp, effDmg);
    target.hp = Math.max(0, target.hp - dealt);
    if (worldBoss) worldBoss.recordDamage(target, r.id, r.name, dealt, true);

    for (const peer of world.observers(target.entity)) {
      if (!peer.isBot) {
        send(peer, 109, (w) => w.u32(r.id).u32(target.id).i32(target.hp).i32(dealt).u8(0).i32(skillId));
        send(peer, 110, (w) => w.u32(target.id).i32(target.hp).i32(target.maxHp));
      }
    }
    if (target.hp === 0) {
      gameplay.killMonster(target, r.id);
      harvestMobLoot(bot, target);
    } else if (gameplay.engageMonster) {
      gameplay.engageMonster(target, ws);
    }
  }

  function castSkillOnPlayer(bot, victimWs, ts) {
    const ws = bot.ws;
    const r = ws.role;
    const skills = config.partySkills?.[String(r.party)] || [51011];
    const skillId = pick(skills);
    const atk = gameplay.stats(r).atk;
    const dmg = Math.max(1, Math.floor(atk * (0.85 + random() * 0.3)));

    bot.nextAttackAt = ts + (config.attackCdMs || 1200);
    for (const peer of world.observers(ws.entity)) {
      if (!peer.isBot) send(peer, 214, (w) => w.u32(r.id).i32(skillId).u8(1).u32(victimWs.role.id).u16(200));
    }
    const res = gameplay.pvp.hit(ws, victimWs, dmg, skillId);
    if (res && victimWs.isBot) {
      onBotHurt(victimWs.role.id, r.id);
    }
    if (res && res.hp === 0 && random() < 0.6) {
      say(bot, 0, pick(config.chat.pkKill));
    }
  }

  function onBotHurt(botId, attackerId) {
    const bot = bots.get(botId);
    if (!bot || !attackerId || attackerId === botId) return;
    const ts = now();
    const wasRetaliating = bot.retaliateId === attackerId && bot.retaliateUntil > ts;
    bot.retaliateId = attackerId;
    bot.retaliateUntil = ts + (config.retaliateMs || 20000);
    if (bot.personality === 'farmer') bot.ws.role.pkMode = 3;
    if (!wasRetaliating && ts - bot.lastChatAt > 5000 && random() < 0.75) {
      say(bot, 0, pick(config.chat.pkHurt));
    }
  }

  function findPkTarget(bot, ts) {
    const ws = bot.ws;
    const r = ws.role;
    const sceneInfo = scenes.get(r.scene);
    if (sceneInfo?.permitPvp === false) return null;

    // 1. Retaliate against whoever attacked this bot recently
    if (bot.retaliateId && ts < bot.retaliateUntil) {
      const attacker = [...clients].find((p) => p.ready && p.role?.id === bot.retaliateId);
      if (attacker && gameplay.pvp.reason(ws, attacker) === '' && distance(r, attacker.role) <= 14) {
        return attacker;
      }
    } else if (bot.personality === 'farmer' && r.pkMode !== 0) {
      r.pkMode = 0;
      bot.retaliateId = 0;
    }

    // 2. pk_hunter actively hunts valid targets; boss_raider contests PK in boss maps
    const isBossMap = worldBoss?.rows?.some((b) => b.sceneId === r.scene);
    if (bot.personality !== 'pk_hunter' && !(bot.personality === 'boss_raider' && isBossMap)) return null;
    if (r.pkMode === 0) r.pkMode = 3;

    let best = null;
    let bestDist = Infinity;
    for (const peer of world.observers(ws.entity)) {
      if (peer === ws || !peer.ready || !peer.role) continue;
      if (gameplay.pvp.reason(ws, peer) !== '') continue;
      const d = distance(r, peer.role);
      if (d <= 12 && d < bestDist) {
        best = peer;
        bestDist = d;
      }
    }
    return best;
  }

  function findMonsterTarget(bot) {
    const ws = bot.ws;
    const r = ws.role;
    const actors = gameplay.actorsInScene?.(r.scene);
    if (!actors) return null;
    let bossTarget = null;
    let best = null;
    let bestDist = Infinity;
    for (const d of actors.values()) {
      if (!d.cfgId || GUARDS.has(d.cfgId) || d.hp <= 0 || d.respawning) continue;
      if (worldBoss?.isWorldBoss(d)) {
        bossTarget = d;
        break;
      }
      const dist = distance(r, d);
      if (dist < bestDist) {
        best = d;
        bestDist = dist;
      }
    }
    return bossTarget || best;
  }

  function tickOne(bot, ts) {
    const ws = bot.ws;
    const r = ws.role;
    const st = gameplay.stats(r);

    // 1. Dead -> wait for respawn timer
    if ((r.combat?.hp ?? 0) <= 0) {
      if (!bot.respawnAt) {
        bot.respawnAt = ts + (config.respawnMs || 6000);
        return;
      }
      if (ts >= bot.respawnAt) {
        bot.respawnAt = 0;
        const pt = landing(r.scene) || { x: r.x, y: r.y };
        r.x = pt.x;
        r.y = pt.y;
        r.combat.hp = st.hp;
        r.combat.mp = st.mp;
        world.move(ws.entity, r.x, r.y);
        for (const peer of world.observers(ws.entity)) {
          if (!peer.isBot) {
            send(peer, 115, (w) => w.u32(r.id).i16(r.x).i16(r.y).i32(r.combat.hp).i32(st.hp));
            send(peer, 110, (w) => w.u32(r.id).i32(r.combat.hp).i32(st.hp));
          }
        }
      }
      return;
    }

    // 2. Auto-heal when below threshold
    if (r.combat.hp < (st.hp * (config.healThresholdPct || 50)) / 100 && ts >= bot.nextHealAt) {
      bot.nextHealAt = ts + (config.healCdMs || 8000);
      r.combat.hp = Math.min(st.hp, r.combat.hp + Math.floor(st.hp * 0.45));
      for (const peer of world.observers(ws.entity)) {
        if (!peer.isBot) send(peer, 110, (w) => w.u32(r.id).i32(r.combat.hp).i32(st.hp));
      }
    }

    // 3. Ambient periodic chat (only if at least one human player is online)
    const hasHumans = [...clients].some((p) => p.ready && !p.isBot);
    if (hasHumans && ts >= bot.nextChatAt) {
      const pool = bot.inCombat ? config.chat.farming : config.chat.idle;
      say(bot, random() < 0.75 ? 1 : 0, pick(pool), true);
    }

    // 4. PK behavior (retaliate / pk_hunter / boss_raider)
    const pkTarget = findPkTarget(bot, ts);
    if (pkTarget) {
      bot.inCombat = true;
      const dist = distance(r, pkTarget.role);
      if (dist <= 3) {
        if (ts >= bot.nextAttackAt) {
          if (bot.lastPkTarget !== pkTarget.role.id && random() < 0.35) {
            bot.lastPkTarget = pkTarget.role.id;
            say(bot, 0, pick(config.chat.pkAttack));
          }
          castSkillOnPlayer(bot, pkTarget, ts);
        }
      } else if (ts >= bot.nextMoveAt) {
        bot.nextMoveAt = ts + (config.moveStepMs || 450);
        stepToward(bot, pkTarget.role);
      }
      return;
    }

    // 5. Farm / World Boss hunting
    const mob = findMonsterTarget(bot);
    if (mob) {
      bot.inCombat = true;
      const dist = distance(r, mob);
      if (dist <= 3) {
        if (ts >= bot.nextAttackAt) castSkillOnMonster(bot, mob, ts);
      } else if (ts >= bot.nextMoveAt) {
        bot.nextMoveAt = ts + (config.moveStepMs || 450);
        stepToward(bot, mob);
      }
      return;
    }

    // 6. Wander gently if no monsters/targets
    bot.inCombat = false;
    if (ts >= bot.nextMoveAt) {
      bot.nextMoveAt = ts + (config.moveStepMs || 450) * 2;
      if (!bot.goal || distance(r, bot.goal) === 0 || !stepToward(bot, bot.goal)) {
        bot.goal = {
          x: Math.max(2, r.x + Math.floor(random() * 9) - 4),
          y: Math.max(2, r.y + Math.floor(random() * 9) - 4),
        };
      }
    }
  }

  function spawnBot(opts = {}) {
    const role = makeRole(opts);
    const ws = createBotWs(role);
    const ts = now();
    const bot = {
      id: role.id,
      ws,
      personality: ['farmer', 'pk_hunter', 'boss_raider'].includes(opts.personality) ? opts.personality : 'farmer',
      homeScene: role.scene,
      nextMoveAt: ts + Math.floor(random() * 800),
      nextAttackAt: ts + Math.floor(random() * 1000),
      nextHealAt: 0,
      respawnAt: 0,
      retaliateId: 0,
      retaliateUntil: 0,
      lastPkTarget: 0,
      lastChatAt: 0,
      nextChatAt: ts + 3000 + Math.floor(random() * (config.chatMaxMs || 18000)),
      inCombat: false,
      goal: null,
    };
    seedBotStall(bot);
    bots.set(bot.id, bot);
    clients.add(ws);
    gameplay.dummy(ws);
    world.add(ws.entity);
    return bot;
  }

  function removeBot(id) {
    const bot = bots.get(Number(id));
    if (!bot) return false;
    if (bot.ws.entity) world.remove(bot.ws.entity);
    clients.delete(bot.ws);
    bots.delete(bot.id);
    return true;
  }

  function start(count) {
    enabled = true;
    if (bots.size === 0) {
      const list = (config.roster || []).slice(0, count || config.roster.length);
      for (const profile of list) spawnBot(profile);
    }
    return bots.size;
  }

  function stop() {
    enabled = false;
    for (const id of [...bots.keys()]) removeBot(id);
    pendingReplies.length = 0;
  }

  function setEnabled(on) {
    if (on) return { enabled: true, count: start() };
    stop();
    return { enabled: false, count: 0 };
  }

  // Called when a human player sends C4 chat — schedules a natural reply from a nearby/matching bot.
  function onPlayerChat(senderWs, channel, text) {
    if (!enabled || !bots.size || !senderWs || senderWs.isBot || !text) return;
    if (random() > (config.replyChance ?? 0.75)) return;
    const candidates = [...bots.values()].filter((b) =>
      channel === 1 ? true : b.ws.role.scene === senderWs.role?.scene,
    );
    if (!candidates.length) return;
    const bot = pick(candidates);
    const lower = String(text).toLowerCase();
    let pool = config.chat.fallbackReplies;
    for (const rule of config.chat.replies || []) {
      if (rule.keywords.some((kw) => lower.includes(kw))) {
        pool = rule.lines;
        break;
      }
    }
    const line = fmt(pick(pool), { sender: senderWs.role?.name || 'huynh đệ' });
    const delay =
      (config.replyDelayMinMs || 1500) +
      Math.floor(random() * ((config.replyDelayMaxMs || 3500) - (config.replyDelayMinMs || 1500)));
    pendingReplies.push({ at: now() + delay, botId: bot.id, channel, text: line, banter: false });
  }

  // Called when a World Boss spawns — rally boss_raider bots to the boss map & announce in chat.
  function onBossSpawn(bossRow) {
    if (!enabled || !bots.size || !bossRow) return;
    const raiders = [...bots.values()].filter((b) => b.personality === 'boss_raider');
    for (const b of raiders.slice(0, 3)) {
      if (b.ws.role.scene !== bossRow.sceneId) transferBot(b, bossRow.sceneId);
    }
    const speaker = raiders[0] || pick([...bots.values()]);
    if (speaker) {
      say(speaker, 1, fmt(pick(config.chat.bossSpawn), { boss: bossRow.name, map: bossRow.map }), true);
    }
  }

  function onBossKilled(bossRow, killer) {
    if (!enabled || !bots.size || !bossRow) return;
    const speaker = pick([...bots.values()]);
    if (speaker) {
      say(speaker, 1, fmt(pick(config.chat.bossKill), { boss: bossRow.name, killer: killer?.name || 'Cao Thủ' }), true);
    }
  }

  function tick(ts = now()) {
    if (!enabled) return;
    // Flush due chat replies & bot-to-bot banter
    for (let i = pendingReplies.length - 1; i >= 0; i--) {
      if (ts >= pendingReplies[i].at) {
        const job = pendingReplies.splice(i, 1)[0];
        const bot = bots.get(job.botId);
        if (bot) say(bot, job.channel, job.text, !!job.banter);
      }
    }
    if (ts - lastTickAt < (config.tickMs || 500)) return;
    lastTickAt = ts;
    for (const bot of bots.values()) {
      try {
        tickOne(bot, ts);
      } catch (e) {
        console.error('player-bot tick', bot.id, e.message);
      }
    }
  }

  function list() {
    return [...bots.values()].map((b) => {
      const r = b.ws.role;
      const st = gameplay.stats(r);
      const mountId = r.mounts?.rideSkin || r.mounts?.list?.[0]?.horseId || 0;
      const worn = (r.inventory?.slots || []).filter((it) => it.slot < 100);
      return {
        id: b.id,
        name: r.name,
        party: r.party,
        level: r.level,
        scene: r.scene,
        map: scenes.get(r.scene)?.name || String(r.scene),
        x: r.x,
        y: r.y,
        hp: r.combat?.hp ?? 0,
        maxHp: st.hp,
        pkMode: r.pkMode,
        personality: b.personality,
        gearTier: r.gearTier || 'mid',
        gearCount: worn.length,
        stars: worn[0]?.stars || 0,
        mountName: mountModels[mountId]?.[0] || '—',
        stallCount: r.stall?.rows?.length || 0,
        inCombat: b.inCombat,
      };
    });
  }

  function roles() {
    return [...bots.values()].map((b) => b.ws.role);
  }

  function triggerChat(id, text, channel = 1) {
    const bot = bots.get(Number(id)) || [...bots.values()][0];
    if (!bot) return false;
    return say(bot, channel, String(text || pick(config.chat.idle)).slice(0, 200), true);
  }

  return {
    get enabled() { return enabled; },
    start,
    stop,
    setEnabled,
    spawnBot,
    removeBot,
    transferBot,
    triggerChat,
    listLootOnStall,
    onBotHurt,
    onBotSold,
    onPlayerChat,
    onBossSpawn,
    onBossKilled,
    tick,
    list,
    roles,
    get: (id) => bots.get(Number(id)),
  };
};
module.exports.config = CONFIG;
