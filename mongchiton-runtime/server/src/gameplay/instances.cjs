// Private dungeon copies (phó bản). Protocol read out of the client's `instance` module (main.js,
// build 7c1bebf98598): opcode tables `qo` (C→S) and `bo` (S→C), readers CU/EU/SU/LU.
//   C650 List    i32 npcId                                  → S670 List
//   C651 Enter   i32 npcId, i32 mapId, u8 mode (1 thường, 3 Phó Bản Lệnh), u8 muc
//   C652 Reply   i32 askId, u8 1 đồng ý / 2 từ chối
//   C654 Portal  i16 x, i16 y   (sent by the client next to a port announced in S678 without flag 2)
//   S670 List    i32 npcId, u8 n × {i32 id, i32 mapId, str name, str tag, u32 tagColor, u16 levelMin,
//                u16 levelMax, u8 team, u8 rewardGrade, u16 entered, u16 max, u8 lenh, u8 flags
//                (1 vào được, 2 đã mở), str openTime, str des, u8 n × {i32 id, i32 count, str name}}
//   S671 Ask     i32 id, str name, u16 levelMin, u8 rewardGrade, u8 seconds, i32 leader, u8 head,
//                str guild, u16 max, u8 n × {i32 id, str name, u16 level, u8 party, u8 status}
//   S672 Status  i32 roleId, u8 status (1 đồng ý, 2 từ chối, 3 chưa trả lời)
//   S673 Countdown i32 askId, u8 seconds      S674 Fail str
//   S675 State   i32 id (0 = rời phó bản), str name, i32 elapsedMs, i32 lifeMs, u8 flags (1 dừng giờ,
//                4 đếm BOSS), u16 round, u16 rounds, i32 killed, i32 total, str goal, str hint
//   S678 Ports   i32 sceneId, u8 n × {i32 id, i16 x, i16 y, str name, u8 flags (1 mở, 2 không tự vào)}
// The NPC menu (S320, chunk-2VQ6R7QO `pe`) carries function 16 (`vU`), which opens the list panel.
// The protocol scene id never changes; each copy is a world place key `<scene>#<run>` (world.cjs).
// Catalog and every number in it: server/data/instances.json (local rules are marked there).
const catalog = require('../../data/instances.json');
const OP = { list: 650, enter: 651, reply: 652, portal: 654, talk: 300, portalCore: 10051, travel: 2041 };
const S = { menu: 320, list: 670, ask: 671, status: 672, countdown: 673, fail: 674, state: 675, ports: 678, notice: 112 };
const MODE_LENH = 3, GUARDS = new Set([2456, 2457]);

module.exports = function instances({ send, clients, save, world, scenes, collision, team = () => null,
  actors = () => null, drop = () => {}, reward = () => 0, stop = () => {}, alive = () => true,
  data = catalog, now = () => Date.now() }) {
  // Only offer dungeons whose every floor scene is actually loaded, so a chain that lives in an
  // optional scene layer (e.g. Tàng Kinh Các, build 29ee050459b0) is dropped cleanly when absent.
  const npc = data.npc, defs = data.dungeons.filter(d => d.floors.every(f => scenes.has(f)));
  const byMap = new Map(defs.map(d => [d.floors[0], d]));
  const floorScenes = new Set(defs.flatMap(d => d.floors));
  const runs = new Map(), asks = new Map();
  let nextRun = 1, nextAsk = 1, swept = 0;
  const notice = (ws, text) => send(ws, S.notice, w => w.u8(1).str(text));
  const fail = (ws, text) => send(ws, S.fail, w => w.str(text));
  const online = id => [...clients].find(p => p.readyState === 1 && p.role?.id === id);
  const near = (r, x, y, n) => Math.max(Math.abs(r.x - x), Math.abs(r.y - y)) <= n;
  const day = () => { const d = new Date(now()); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
  function daily(r) {
    // The client: "Số lượng tiêu hao sẽ bắt đầu tính lại vào 24:00" — counts reset at local midnight.
    if (r.instanceDaily?.day !== day()) r.instanceDaily = { day: day(), counts: {} };
    return r.instanceDaily.counts;
  }
  function walkable(sceneId, origin, avoid, min) {
    const grid = collision?.maps?.get(sceneId), scene = scenes.get(sceneId);
    if (!grid || !scene) return { x: origin.x, y: origin.y };
    for (let radius = 0; radius <= 30; radius++)
      for (let dx = -radius; dx <= radius; dx++) for (let dy = -radius; dy <= radius; dy++) {
        const x = origin.x + dx, y = origin.y + dy;
        if (x < 0 || y < 0 || x >= scene.w || y >= scene.h || grid.solid(x, y)) continue;
        if (avoid.some(p => near({ x, y }, p.x, p.y, min - 1))) continue;
        return { x, y };
      }
    return { x: origin.x, y: origin.y };
  }
  const exits = (def, sceneId) => (scenes.get(sceneId)?.trans || []).filter(t => !def.floors.includes(t.target));
  // The closed gate to the next floor for floor index `i`. `nexts` (one [x,y] per floor, null on the
  // last) wins over a single uniform `next`; both are the enable:false next-floor portals from
  // volamcm/scenes.json. Thiên Quan uses a uniform next; Doanh Trại/Tàng Kinh Các vary by floor.
  const nextAt = (def, i) => def.nexts ? (Array.isArray(def.nexts[i]) ? { x: def.nexts[i][0], y: def.nexts[i][1] } : null) : (def.next || null);
  // Players arrive two tiles clear of the floor's portals, next to the way out.
  function arrival(def, sceneId, nextPoint) {
    const portals = [...(scenes.get(sceneId)?.trans || []), ...(nextPoint ? [nextPoint] : [])];
    const scene = scenes.get(sceneId), origin = exits(def, sceneId)[0] || { x: Math.floor((scene?.w || 2) / 2), y: Math.floor((scene?.h || 2) / 2) };
    return walkable(sceneId, origin, portals, 2);
  }
  const npcHome = () => ({ scene: npc.scene, ...walkable(npc.scene, scenes.get(npc.scene)?.npcs?.find(n => n.id === npc.id) || { x: 0, y: 0 }, [], 0) });

  function warp(ws, scene, point, place) {
    stop(ws);
    if (ws.entity) world.remove(ws.entity);
    ws.entity = null; ws.itemShop = null; ws.place = place; ws.placeAnnounced = false;
    Object.assign(ws.role, { scene, x: point.x, y: point.y });
    ws.ready = false;
    send(ws, 102, w => w.i32(scene).i16(point.x).i16(point.y).u8(0));
    save();
  }
  function floor(run, index) {
    let f = run.floors[index];
    if (!f) {
      const scene = run.def.floors[index];
      f = run.floors[index] = { index, scene, place: { scene, key: `${scene}#${run.id}`, run: run.id, floor: index }, total: null, killed: 0, cleared: false };
    }
    return f;
  }
  function total(f) {
    if (f.total === null) {
      const list = actors(f.place.key);
      if (!list) return 0;
      f.total = [...list.values()].filter(d => d.cfgId && !GUARDS.has(d.cfgId)).length;
      if (!f.total) f.cleared = true;
    }
    return f.total;
  }
  function state(ws) {
    const run = runs.get(ws.place?.run);
    if (!run) { send(ws, S.state, w => w.i32(0)); return; }
    const f = floor(run, ws.place.floor), last = f.index === run.def.floors.length - 1;
    const goal = run.done ? 'Đã vượt ải! Ra cổng để rời phó bản.'
      : f.cleared ? (last ? 'Đã vượt ải!' : 'Tầng đã sạch quái, đi vào cổng để sang tầng sau.')
      : 'Tiêu diệt toàn bộ quái trong phó bản.';
    const multi = run.def.floors.length > 1;
    send(ws, S.state, w => w.i32(run.def.id).str(run.def.name).i32(Math.min(now() - run.start, run.life))
      .i32(run.life).u8(run.done ? 1 : 0).u16(multi ? f.index + 1 : 0).u16(multi ? run.def.floors.length : 0)
      .i32(f.killed).i32(total(f)).str(goal).str(''));
  }
  function ports(ws) {
    const run = runs.get(ws.place?.run);
    if (!run || ws.place.floor >= run.def.floors.length - 1) return;
    const f = floor(run, ws.place.floor), next = nextAt(run.def, f.index);
    if (!next) return;
    const to = scenes.get(run.def.floors[f.index + 1]);
    send(ws, S.ports, w => w.i32(f.scene).u8(1).i32(f.scene * 10 + 1).i16(next.x).i16(next.y)
      .str(to?.name || '').u8(f.cleared ? 1 : 0));
  }
  const inside = run => [...run.members].map(online).filter(ws => ws?.place?.run === run.id);
  const onFloor = (run, index) => inside(run).filter(ws => ws.place.floor === index);

  function leave(ws, home = true, text) {
    const r = ws.role, record = r.dungeon, run = runs.get(ws.place?.run);
    run?.members.delete(r.id);
    delete r.dungeon;
    send(ws, S.state, w => w.i32(0));
    if (text) notice(ws, text);
    if (home) { const to = record?.home || npcHome(); warp(ws, to.scene, to, null); }
    else ws.place = null;
    save();
  }
  function destroy(run) {
    runs.delete(run.id);
    for (const ws of inside(run)) leave(ws, true);
    for (const f of run.floors) if (f) drop(f.place.key);
  }
  function problem(ws, def) {
    const r = ws.role;
    if (ws.place || r.dungeon) return 'đang ở trong phó bản.';
    if (!alive(ws)) return 'đã tử vong.';
    if ((r.level || 1) < def.levelMin) return `cần đạt cấp ${def.levelMin}.`;
    if ((daily(r)[def.id] || 0) >= def.daily) return 'đã hết lượt vào hôm nay.';
    return null;
  }
  function join(run, ws, index = 0) {
    const r = ws.role, counts = daily(r);
    counts[run.def.id] = (counts[run.def.id] || 0) + 1;
    r.dungeon = { run: run.id, id: run.def.id, home: { scene: r.scene, x: r.x, y: r.y } };
    run.members.add(r.id);
    const f = floor(run, index);
    warp(ws, f.scene, arrival(run.def, f.scene, nextAt(run.def, index)), f.place);
  }
  function start(def, members, teamId) {
    const run = { id: nextRun++, def, team: teamId ?? null, start: now(), life: def.lifeMinutes * 60000, floors: [], members: new Set(), done: false, closeAt: 0 };
    runs.set(run.id, run);
    for (const ws of members) join(run, ws);
    return run;
  }

  function list(ws, npcId) {
    const counts = daily(ws.role);
    send(ws, S.list, w => {
      w.i32(npcId).u8(defs.length);
      for (const d of defs)
        w.i32(d.id).i32(d.floors[0]).str(d.name).str('').u32(0).u16(d.levelMin).u16(0).u8(0).u8(0)
          .u16(counts[d.id] || 0).u16(d.daily).u8(0).u8(3).str(d.openTime || 'Cả ngày').str(d.des || '').u8(0);
    });
  }
  function enter(ws, npcId, mapId, mode) {
    const r = ws.role, def = byMap.get(mapId), npcRow = scenes.get(npc.scene)?.npcs?.find(n => n.id === npc.id);
    if (!def || npcId !== npc.id || r.scene !== npc.scene || !npcRow || !near(r, npcRow.x, npcRow.y, 8)) return fail(ws, 'Hãy đến gặp Truyền Tống ở Tương Dương để vào phó bản.');
    if (mode === MODE_LENH) return fail(ws, 'Phó bản này không thể dùng Phó Bản Lệnh để vào');
    if ([...asks.values()].some(a => a.members.includes(r.id))) return fail(ws, 'Đang chờ đội xác nhận vào phó bản.');
    const t = team(ws);
    // A teammate already inside: join that copy on the floor the team has reached.
    const running = t && [...runs.values()].find(run => run.team === t.id && run.def === def && !run.done && run.members.size);
    if (running) {
      const issue = problem(ws, def);
      if (issue) return fail(ws, `${r.name} ${issue}`);
      return join(running, ws, Math.max(...inside(running).map(p => p.place.floor), 0));
    }
    const party = t ? t.members.map(online).filter(p => p?.ready && p.role.scene === r.scene) : [ws];
    if (t && t.leader !== r.id && party.length > 1) return fail(ws, 'Ngươi không phải đội trưởng, không thể truyền tống phó bản');
    const members = [ws, ...party.filter(p => p !== ws)];
    for (const p of members) { const issue = problem(p, def); if (issue) return fail(ws, `${p.role.name} ${issue}`); }
    if (members.length === 1) return start(def, members, t?.id);
    const ask = { id: nextAsk++, def, team: t.id, leader: r.id, members: members.map(p => p.role.id),
      status: new Map(members.map(p => [p.role.id, p === ws ? 1 : 3])), until: now() + data.askSecs * 1000, go: 0 };
    asks.set(ask.id, ask);
    for (const p of members) send(p, S.ask, w => {
      w.i32(ask.id).str(def.name).u16(def.levelMin).u8(0).u8(data.askSecs).i32(r.id).u8(r.head || 0).str('').u16(def.daily).u8(members.length);
      for (const m of members) w.i32(m.role.id).str(m.role.name).u16(m.role.level || 1).u8(m.role.party || 0).u8(ask.status.get(m.role.id));
    });
  }
  function cancelAsk(ask, text) {
    asks.delete(ask.id);
    for (const id of ask.members) { const p = online(id); if (p) fail(p, text); }
  }
  function reply(ws, askId, yes) {
    const ask = asks.get(askId), id = ws.role.id;
    if (!ask || !ask.members.includes(id) || ask.go || ask.status.get(id) !== 3) return;
    ask.status.set(id, yes ? 1 : 2);
    for (const m of ask.members) { const p = online(m); if (p) send(p, S.status, w => w.i32(id).u8(yes ? 1 : 2)); }
    if (!yes) return cancelAsk(ask, `${ws.role.name} từ chối vào phó bản.`);
    if ([...ask.status.values()].every(v => v === 1)) {
      ask.go = now() + data.countdownSecs * 1000;
      for (const m of ask.members) { const p = online(m); if (p) send(p, S.countdown, w => w.i32(ask.id).u8(data.countdownSecs)); }
    }
  }
  function launch(ask) {
    asks.delete(ask.id);
    const leader = online(ask.leader);
    if (!leader?.ready) return cancelAsk(ask, 'Đội trưởng đã rời đi, hủy vào phó bản.');
    const members = ask.members.map(online).filter(p => p?.ready && p.role.scene === leader.role.scene && !problem(p, ask.def));
    if (!members.includes(leader)) return cancelAsk(ask, 'Đội trưởng không thể vào phó bản lúc này.');
    for (const id of ask.members) if (!members.some(p => p.role.id === id)) { const p = online(id); if (p) fail(p, 'Không thể vào phó bản lúc này.'); }
    start(ask.def, members, ask.team);
  }

  function advance(ws, run) {
    const f = floor(run, ws.place.floor);
    if (!f.cleared) { notice(ws, 'Cổng chưa mở. Hãy tiêu diệt hết quái trên tầng này.'); return; }
    const next = floor(run, f.index + 1);
    warp(ws, next.scene, arrival(run.def, next.scene, nextAt(run.def, next.index)), next.place);
  }
  function portal(ws, x, y) {
    const run = runs.get(ws.place.run), r = ws.role;
    if (!run || !ws.ready) return;
    const last = ws.place.floor >= run.def.floors.length - 1, next = last ? null : nextAt(run.def, ws.place.floor);
    if (next && near({ x, y }, next.x, next.y, 1) && near(r, next.x, next.y, 1)) return advance(ws, run);
    const exit = exits(run.def, r.scene).find(t => near({ x, y }, t.x, t.y, 1) && near(r, t.x, t.y, 1));
    if (exit) leave(ws, true, 'Đã rời phó bản.');
  }
  function complete(run) {
    run.done = true; run.closeAt = now() + data.closeAfterClearSecs * 1000;
    for (const ws of inside(run)) {
      const levels = reward(ws.role, run.def.reward?.exp || 0, run.def.reward?.copper || 0);
      notice(ws, `Vượt phó bản ${run.def.name}: +${run.def.reward?.exp || 0} EXP, +${run.def.reward?.copper || 0} đồng.${levels ? ` Đạt cấp ${ws.role.level}!` : ''} Phó bản đóng sau ${data.closeAfterClearSecs} giây.`);
    }
    save();
  }
  function clear(run, f) {
    f.cleared = true;
    if (f.index === run.def.floors.length - 1) complete(run);
    for (const ws of run.done ? inside(run) : onFloor(run, f.index)) { state(ws); ports(ws); }
  }
  // gameplay calls this instead of scheduling a respawn: dungeon monsters stay dead.
  function killed(d) {
    const [, id] = String(d.dungeon).split('#'), run = runs.get(Number(id));
    const f = run?.floors.find(x => x?.place.key === d.dungeon);
    if (f && !f.cleared && d.cfgId && !GUARDS.has(d.cfgId)) {
      f.killed++;
      if (f.killed >= total(f)) clear(run, f);
      else for (const ws of onFloor(run, f.index)) state(ws);
    }
    // The client drops corpses after 3 s; leave the world the same way.
    const timer = setTimeout(() => world.remove(d.entity), 3000); timer.unref?.();
  }

  function sweep() {
    const t = now();
    for (const ask of [...asks.values()]) {
      if (ask.go && t >= ask.go) launch(ask);
      else if (!ask.go && t >= ask.until) cancelAsk(ask, 'Hết thời gian xác nhận vào phó bản.');
    }
    for (const run of [...runs.values()]) {
      for (const id of [...run.members]) {
        const ws = online(id);
        if (!ws) { run.members.delete(id); continue; }                       // logged out: login() relocates
        if (ws.place?.run !== run.id) { run.members.delete(id); continue; }
        // Left by another route (town revive, travel, admin): drop the membership, keep them where they are.
        if (ws.role.scene !== ws.place.scene) leave(ws, false);
      }
      if (!run.members.size) destroy(run);
      else if (t >= run.start + run.life) { for (const ws of inside(run)) leave(ws, true, 'Hết thời gian phó bản.'); destroy(run); }
      else if (run.done && t >= run.closeAt) { for (const ws of inside(run)) leave(ws, true, 'Phó bản đã đóng.'); destroy(run); }
    }
  }
  function tick(ws) {
    if (now() - swept >= 250) { swept = now(); sweep(); }
    if (ws?.ready && ws.place && !ws.placeAnnounced && runs.has(ws.place.run)) {
      ws.placeAnnounced = true;
      const run = runs.get(ws.place.run), f = floor(run, ws.place.floor);
      // A floor the verified data leaves empty is already clear on arrival: open its gate, and on the
      // final floor finish the run, so data-less chains (e.g. Tàng Kinh Các) still complete.
      total(f);
      if (!f.resolved && f.total === 0) { f.resolved = true; clear(run, f); }
      state(ws); ports(ws);
    }
  }
  // Before the first S102 of a login: nobody wakes up inside a dungeon copy.
  function login(r) {
    const home = r.dungeon?.home || (floorScenes.has(r.scene) ? npcHome() : null);
    delete r.dungeon;
    if (home) Object.assign(r, { scene: home.scene, x: home.x, y: home.y });
  }
  function handle(ws, id, b) {
    const r = ws.role;
    if (id === OP.talk) {
      if (b.length !== 4 || b.readInt32BE(0) !== npc.id || r.scene !== npc.scene) return false;
      const row = scenes.get(npc.scene)?.npcs?.find(n => n.id === npc.id);
      if (!ws.ready || !row || !near(r, row.x, row.y, 8)) return false;
      send(ws, S.menu, w => w.i32(npc.id).i32(row.icon || 0).i32(0).u8(1).i32(npc.func).str(npc.funcName).u8(0).u8(0).u8(0).u8(1).u8(0));
      return true;
    }
    if (id === OP.list) { if (ws.ready) list(ws, b.readInt32BE(0)); return true; }
    if (id === OP.enter) { if (ws.ready) enter(ws, b.readInt32BE(0), b.readInt32BE(4), b[8]); return true; }
    if (id === OP.reply) { reply(ws, b.readInt32BE(0), b[4] === 1); return true; }
    const here = ws.place && ws.place.scene === r.scene;
    if (id === OP.portal || (id === OP.portalCore && here)) { if (here) portal(ws, b.readInt16BE(0), b.readInt16BE(2)); return true; }
    if (id === OP.travel && floorScenes.has(b.readInt32BE(0))) { notice(ws, 'Hãy vào phó bản qua Truyền Tống ở Tương Dương.'); return true; }
    return false;
  }
  return { handle, tick, sweep, login, killed, runs, asks, floorScenes, catalog: data };
};
