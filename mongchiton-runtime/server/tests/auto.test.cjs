const { test } = require("node:test"),
  assert = require("node:assert/strict");
const { Writer } = require("../src/network/codec.cjs");
const {
  createAuto,
  defaults,
  writeConfig,
  readConfig,
  configSize,
} = require("../src/gameplay/auto.cjs");
function setup() {
  let time = 1000,
    saved = 0,
    packets = [],
    casts = [];
  const ws = {
    ready: true,
    readyState: 1,
    role: {
      scene: 20001,
      x: 85,
      y: 92,
      party: 1,
      known: { 51011: { slot: 1 }, 50000: { slot: 2 } },
    },
  };
  const target = { id: 500001, x: 91, y: 94, hp: 2000000000 };
  const a = createAuto({
    send: (ws, id, fn) => {
      let w = new Writer();
      fn(w);
      packets.push({ id, b: w.bytes() });
    },
    save: () => saved++,
    definitions: require("../data/skills.json"),
    targets: () => [target],
    cast: (...args) => casts.push(args),
    mana: () => 500,
    now: () => time,
  });
  return {
    a,
    ws,
    target,
    packets,
    casts,
    advance: (n) => (time += n),
    saved: () => saved,
  };
}
test("auto config matches client wire fields and persists settings/sliders", () => {
  let s = setup(),
    c = defaults();
  c.charSkill = 51011;
  let w = new Writer();
  writeConfig(w, c);
  assert.equal(w.bytes().length, configSize);
  assert.deepEqual(readConfig(w.bytes()), c);
  assert.throws(() => readConfig(Buffer.alloc(1)));
  s.a.handle(s.ws, 1120, w.bytes());
  assert.equal(s.saved(), 1);
  assert.equal(s.ws.role.autoConfig.charSkill, 51011);
  assert.equal(s.packets.at(-1).id, 1132);
  assert.equal(s.packets.at(-1).b[0], 0);
  s.a.handle(s.ws, 1122, Buffer.from([90, 70, 50]));
  assert.equal(s.ws.role.autoConfig.hpCount, 90);
  assert.equal(s.packets.at(-1).b[0], 1);
});
test("auto selects target, asks original client to walk, casts repeatedly and stops", () => {
  let s = setup();
  s.a.handle(s.ws, 1121, Buffer.from([1]));
  assert.equal(s.packets[0].id, 1131);
  s.a.tick(s.ws);
  assert.ok(
    s.packets.some((p) => p.id === 1134 && p.b.readUInt32BE() === s.target.id),
  );
  assert.ok(s.packets.some((p) => p.id === 1135));
  assert.equal(s.casts.length, 0);
  s.ws.role.x = 88;
  s.ws.role.y = 94;
  s.advance(2000);
  s.a.tick(s.ws);
  assert.equal(s.casts.length, 1);
  assert.equal(s.casts[0][2].readInt32BE(), 51011);
  s.advance(1000);
  s.a.tick(s.ws);
  assert.equal(s.casts.length, 2);
  s.a.handle(s.ws, 1121, Buffer.from([0]));
  s.advance(1000);
  s.a.tick(s.ws);
  assert.equal(s.casts.length, 2);
  assert.equal(s.ws.auto, null);
});
test("auto honors single skill, range, pause/resume, expiry and scene change", () => {
  let s = setup();
  s.ws.role.autoConfig = { ...defaults(), charSkill: 51011, afkRangeCount: 2 };
  s.a.handle(s.ws, 1121, Buffer.from([1]));
  s.a.tick(s.ws);
  assert.equal(s.casts.length, 0);
  assert.equal(s.packets.filter((p) => p.id === 1135).length, 0);
  s.ws.role.autoConfig.afkRangeCount = 20;
  s.a.handle(s.ws, 1121, Buffer.from([2]));
  s.a.tick(s.ws);
  assert.equal(s.packets.filter((p) => p.id === 1135).length, 0);
  s.a.handle(s.ws, 1121, Buffer.from([1]));
  s.ws.role.x = 89;
  s.ws.role.y = 94;
  s.a.tick(s.ws);
  assert.equal(s.casts[0][2].readInt32BE(), 51011);
  s.advance(3600001);
  s.a.tick(s.ws);
  assert.equal(s.ws.auto, null);
  s.a.handle(s.ws, 1121, Buffer.from([1]));
  s.ws.role.scene = 20002;
  s.a.tick(s.ws);
  assert.equal(s.ws.auto, null);
});
test("guild area skill is selectable; passive and foreign-faction skills are rejected", () => {
  const s = setup();
  s.ws.role.known[53021] = { level: 1, slot: 3 };
  let c = { ...defaults(), charSkill: 53021 };
  let w = new Writer();
  writeConfig(w, c);
  s.a.handle(s.ws, 1120, w.bytes());
  assert.equal(s.ws.role.autoConfig.charSkill, 53021);
  s.ws.role.x = 89;
  s.ws.role.y = 94;
  s.a.handle(s.ws, 1121, Buffer.from([1]));
  s.a.tick(s.ws);
  assert.equal(s.casts[0][2].readInt32BE(), 53021);
  for (const id of [53020, 51021]) {
    s.ws.role.known[id] = { level: 1, slot: 0 };
    w = new Writer();
    writeConfig(w, { ...c, charSkill: id });
    s.a.handle(s.ws, 1120, w.bytes());
    assert.equal(s.ws.role.autoConfig.charSkill, 53021);
  }
});
test("support checkbox casts on self, waits for buff expiry and skips healing at full HP", () => {
  const s = setup();
  s.ws.role.id = 100001;
  s.ws.role.x = 89;
  s.ws.role.y = 94;
  s.ws.role.known[52008] = { level: 1, slot: 0 };
  s.ws.role.known[52006] = { level: 1, slot: 0 };
  s.ws.role.autoConfig = {
    ...defaults(),
    isAutoUseZhanYiJiAng: 1,
    isAutoUseGeKongDuQi: 1,
  };
  s.a.handle(s.ws, 1121, Buffer.from([1]));
  s.a.tick(s.ws);
  assert.equal(s.casts[0][2].readInt32BE(), 52008);
  assert.equal(s.casts[0][2].readUInt32BE(4), 100001);
  s.ws.role.combat = { buffs: { 52008: { until: 10000 } } };
  s.advance(1000);
  s.a.tick(s.ws);
  assert.equal(s.casts[1][2].readInt32BE(), 51011);
  s.advance(10000);
  s.a.tick(s.ws);
  assert.equal(s.casts[2][2].readInt32BE(), 52008);
});
test("guild auto resumes exactly when cooldown ends, without 250ms polling delay", () => {
  const s=setup();
  s.ws.role.known[53021]={level:1,slot:3};
  s.ws.role.attackSpeedBonus=2000;
  s.ws.role.autoConfig={...defaults(),charSkill:53021};
  s.ws.role.x=89;s.ws.role.y=94;
  s.a.handle(s.ws,1121,Buffer.from([1]));s.a.tick(s.ws);
  assert.equal(s.casts.length,1);
  s.ws.role.combat={cooldowns:{53021:1860},castUntil:1283};
  s.advance(300);s.a.tick(s.ws);
  s.advance(559);s.a.tick(s.ws);assert.equal(s.casts.length,1);
  s.advance(1);s.a.tick(s.ws);assert.equal(s.casts.length,2);
});
test("auto casts as soon as it enters range, before estimated walking timeout", () => {
  const s=setup();
  s.ws.role.autoConfig={...defaults(),charSkill:51011};
  s.a.handle(s.ws,1121,Buffer.from([1]));s.a.tick(s.ws);
  assert.ok(s.ws.auto.moveUntil>1050);
  s.ws.role.x=89;s.ws.role.y=94;s.advance(50);s.a.tick(s.ws);
  assert.equal(s.casts.length,1);
  assert.equal(s.ws.auto.moveUntil,0);
});
test("auto waits for current action to finish without attempting a rejected cast",()=>{
  const s=setup();s.ws.role.x=89;s.ws.role.y=94;
  s.ws.role.combat={castUntil:1200};
  s.a.handle(s.ws,1121,Buffer.from([1]));s.a.tick(s.ws);assert.equal(s.casts.length,0);
  s.advance(200);s.a.tick(s.ws);assert.equal(s.casts.length,1);
});
