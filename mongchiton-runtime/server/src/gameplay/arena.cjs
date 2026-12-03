// Original client arena protocol — "Đấu trường" / Liên Đấu 3vs3 (client build 7c1bebf98598).
// Opcodes come from the `arena` store in main.js; body layouts from the reader functions it
// imports out of chunk-YGQD45YV.js (Xi/Ui/Wi/Gi/Ki/Ji/Zi/Ot). Panel text and the open hours
// are resolved-data/client-data/arena.json. Full table: docs/PROTOCOL-DAU-TRUONG.md.
const {reward} = require('./progression.cjs');
const C = {register:900,reply:901,capture:902,charm:903,exit:904,rank:905,myRank:906,top10:907,bag:908,claim:909,bagMove:910};
const S = {confirm:920,status:921,captureBar:922,captureResult:923,infoFlag:924,resultFlag:925,flags:926,
           infoPk:927,resultPk:928,team:929,charm:930,charmGone:931,rank:932,myRank:933,bag:934,prestige:936,countdown:937};
const SIZES = {900:1,901:2,902:4,903:4,904:0,905:1,906:0,908:0,909:0,910:5};
const KIND = 1;                                   // the activity id the client puts in C900/C901 (`wq`)
const YELLOW = 1, BLUE = 2;                       // client M / j
const LOSE = 0, WIN = 1, DRAW = 2;                // client Ht / jt / Ft, the `mine` field of S928
const PENDING = 0, AGREED = 1, REFUSED = 2;       // Confirm roster `state`, client 0 / Pt / Ft
const SLOT_FIRST = 400, SLOT_LAST = 429;          // cross-server bag slots, client `ut()`
const TO_BAG = 2, TO_CROSS = 6;                   // C910 destinations, client $t / ct
const ARENA_SCENE = 20215;                        // the 3v3 floor (client Yt); 20222 (Dt) is the flag battlefield
const MIN_LEVEL = 20;                             // client Nf.arena
const CONFIRM_MS = 15000;                         // the ConfirmPanel's own 15 s countdown
const ZHENQI_MAX = 32767;                         // S934 writes chân khí as i16
// Daily open hours as minutes of day, from arena.json `#LienDauGio`
// ("01:00-02:00, 09:00-12:00, 14:00-17:00 và 22:30-23:30").
const HOURS = [[60,120],[540,720],[840,1020],[1350,1410]];

// --- Local balance -----------------------------------------------------------------
// The original reward tables and matchmaking rules live on the cross-server backend and
// are not in the client, so these are local formulas, like EXP and coin drops elsewhere.
const balance = {
  perSide: 3,              // 3v3; lower it for a small server
  matchMs: 600000,         // 10 minutes a match
  warmup: 5,               // seconds of S937 countdown before the teleport
  expPerLevel: 50,         // EXP per minute = level × this
  qiPerLevel: 5,           // chân khí per minute = level × this
  killScore: 1,            // team points per kill
  killPrestige: 2,         // DV Luận Kiếm per kill
  winPrestige: 20,         // DV Luận Kiếm for the winning side
  consolePrestige: 8,      // "phần thưởng an ủi" for a loss or a draw
  dailyMatches: 6,         // how many matches' worth a day's caps allow
  lockoutMs: 3600000,      // "#分出胜负前强制退出者未来1小时内将无法再次进场" — 1 h ban on a forced exit
  pageSize: 10,            // rank rows per page
  topRank: 10, topReward: 2, // "Top 10 nhận 2 Thông Tím mỗi ngày" (mailed; not implemented here)
  matchEvery: 10000,       // how often matchmaking looks at the queue
  resultMs: 60000,         // how long the result panel is left up before a forced return
};
// -----------------------------------------------------------------------------------

// Monday 00:00, when DV Luận Kiếm clears ("#胜率每周一0:00准时清空").
const weekKey = t => {const d = new Date(t);d.setHours(0,0,0,0);d.setDate(d.getDate()-((d.getDay()+6)%7));return d.getTime();};
// Daily counters roll at 06:00 ("#Reset6h").
const dayKey = t => {const d = new Date(t-6*3600000);return d.getFullYear()*10000+(d.getMonth()+1)*100+d.getDate();};
const openAt = t => {const d = new Date(t),m = d.getHours()*60+d.getMinutes();return HOURS.some(([a,b])=>m>=a&&m<b);};

module.exports = ({send,clients,roles,save,writeItem,snapshot=()=>{},resources=()=>{},self=()=>{},sheet=()=>{},
                   transfer=()=>false,now=()=>Date.now(),options={}}) => {
  const cfg = {...balance,...options};
  const notice = (ws,text,kind=1) => send(ws,112,w=>w.u8(kind).str(text));
  let queue = [], offer = null, match = null, stepped = 0, matched = 0;

  function st(r) {
    const a = r.arena ||= {line:1,prestige:0,week:0,day:0,wins:0,runs:0,lockedUntil:0,
      bag:[],pending:{exp:0,prestige:0,copper:0,zhenqi:0},today:{exp:0,qi:0,sw:0}};
    const week = weekKey(now()), day = dayKey(now());
    if (a.week !== week) {a.week = week;a.prestige = 0;a.wins = 0;a.runs = 0;}
    if (a.day !== day) {a.day = day;a.today = {exp:0,qi:0,sw:0};}
    return a;
  }
  const level = r => Math.max(1,r.level||1);
  const perMin = r => ({exp:cfg.expPerLevel*level(r),qi:cfg.qiPerLevel*level(r)});
  function caps(r) {
    const minutes = cfg.matchMs/60000*cfg.dailyMatches, rate = perMin(r);
    return {exp:rate.exp*minutes,qi:rate.qi*minutes,
      sw:(cfg.winPrestige+cfg.killPrestige*cfg.perSide)*cfg.dailyMatches};
  }
  // Everything earned goes into the cross-server package first; C909 pays it out.
  function earn(ws,gain) {
    const a = st(ws.role), lim = caps(ws.role), add = {};
    for (const key of ['exp','qi','sw']) {
      const want = Math.max(0,Math.floor(gain[key]||0));
      add[key] = Math.min(want,Math.max(0,lim[key]-a.today[key]));
      a.today[key] += add[key];
    }
    a.pending.exp += add.exp;a.pending.zhenqi += add.qi;a.pending.prestige += add.sw;
    return add;
  }

  const reader = b => {let p = 0;const take = n => {if(p+n>b.length)throw Error('arena length');const a = p;p += n;return a;};
    return {u8:()=>b.readUInt8(take(1)),i16:()=>b.readInt16BE(take(2)),u32:()=>b.readUInt32BE(take(4))};};
  const online = ws => clients.has ? clients.has(ws) : [...clients].includes(ws);
  const seats = m => [...m.team.keys()];
  const sideOf = (m,team) => seats(m).filter(ws=>m.team.get(ws)===team);

  // --- outbound ---------------------------------------------------------------------
  const prestige = ws => send(ws,S.prestige,w=>w.i32(st(ws.role).prestige));
  const status = (ws,on,seconds=0) => send(ws,S.status,w=>{w.u8(on?1:0);if(on)w.i16(Math.max(0,Math.min(32767,seconds)));});
  const team = (ws,t) => send(ws,S.team,w=>w.u8(t));
  const countdown = (ws,seconds) => send(ws,S.countdown,w=>w.u8(Math.max(0,Math.min(255,seconds))));
  function bag(ws) {
    const a = st(ws.role);
    send(ws,S.bag,w=>{
      w.u8(a.line||1).f64(a.pending.exp).i32(a.pending.prestige).i32(a.pending.copper)
        .i16(Math.min(ZHENQI_MAX,a.pending.zhenqi)).u16(a.bag.length);
      for (const it of a.bag) writeItem(w,it);
    });
  }
  const board = () => roles().map(r=>({r,score:st(r).prestige}))
    .sort((a,b)=>b.score-a.score||a.r.id-b.r.id).map((row,i)=>({...row,rank:i+1}));
  function rank(ws,page) {
    const all = board(),pages = Math.max(1,Math.ceil(all.length/cfg.pageSize));
    const at = Math.max(1,Math.min(page||1,pages)),rows = all.slice((at-1)*cfg.pageSize,at*cfg.pageSize);
    const mine = all.find(row=>row.r.id===ws.role.id)?.rank||0;
    send(ws,S.rank,w=>{w.u8(Math.min(255,pages)).u8(Math.min(255,mine)).u8(rows.length);
      for (const row of rows) w.i32(row.r.id).str(row.r.name).i32(row.score).i16(Math.min(32767,row.rank));});
  }
  function myRank(ws) {
    const mine = board().find(row=>row.r.id===ws.role.id);
    const on = !!mine && mine.score>0 && mine.rank<=cfg.topRank;
    send(ws,S.myRank,w=>w.u8(on?1:0).u8(on?cfg.topReward:0));
  }
  function confirm(ws,o) {
    const leader = o.seats[0].ws.role;
    // The guild slot stays empty: guild.cjs keeps membership outside the role object.
    send(ws,S.confirm,w=>{
      w.u8(KIND).str(leader.name).i32(level(leader)).str('').u8(leader.party||0).u8(leader.head||0).u8(o.seats.length);
      for (const seat of o.seats) w.str(seat.ws.role.name).i32(level(seat.ws.role))
        .u8(seat.ws.role.party||0).u8(o.replies.get(seat.ws)??PENDING);
    });
  }
  // S927 InfoPk: no flag map, so the client renders the kill-count variant of the HUD.
  function info(m) {
    const remain = Math.max(0,Math.round((m.until-now())/1000));
    for (const ws of seats(m)) {
      const rate = perMin(ws.role);
      send(ws,S.infoPk,w=>{
        for (const t of [YELLOW,BLUE]) {
          const side = sideOf(m,t),kills = side.reduce((n,p)=>n+m.stats.get(p).kills,0);
          w.i32(m.score[t]).u8(Math.min(255,kills)).u8(side.length);
          for (const p of side) {const s = m.stats.get(p);
            w.str(p.role.name).i32(s.kills).i32(s.deaths).u8(online(p)?1:0);}
        }
        w.i16(Math.min(32767,remain)).i32(rate.exp).i32(rate.qi);
      });
    }
  }
  // S928 ResultPk: rows, both sides' points, the winner, then this player's own outcome.
  function result(m,ws,mine,gain) {
    const a = st(ws.role),lim = caps(ws.role),rows = seats(m)
      .sort((x,y)=>m.stats.get(y).kills-m.stats.get(x).kills||x.role.id-y.role.id);
    send(ws,S.resultPk,w=>{
      w.u8(rows.length);
      for (const p of rows) {const s = m.stats.get(p),b = st(p.role);
        w.str(p.role.name).u8(m.team.get(p))
          .i32(b.runs?Math.floor(b.wins/b.runs*10000):0)   // the client prints rate/100 as a percent
          .i32(s.kills).i32(s.deaths).u8(0);}
      w.i32(m.score[YELLOW]).i32(m.score[BLUE]).u8(m.winner).u8(mine);
      w.f64(gain.exp).f64(a.today.exp).f64(lim.exp)
        .i32(gain.qi).i32(a.today.qi).i32(lim.qi)
        .i32(gain.sw).i32(a.today.sw).i32(lim.sw);
    });
  }

  // --- matchmaking ------------------------------------------------------------------
  // Single-process server, no instancing (docs/ARCHITECTURE.md §8): one match at a time,
  // fought in the real scene 20215 rather than in a private copy.
  const queued = ws => queue.includes(ws);
  const offered = ws => !!offer && offer.seats.some(s=>s.ws===ws);
  const playing = ws => !!match && match.team.has(ws);
  function dequeue(ws,tell=true) {
    if (!queued(ws)) return;
    queue = queue.filter(p=>p!==ws);
    ws.arenaWait = undefined;
    if (tell && online(ws)) status(ws,false);
  }
  // Standing conditions: level, the forced-exit lockout and the open hours.
  function gate(ws) {
    const a = st(ws.role);
    if (level(ws.role) < MIN_LEVEL) return `Cần đạt cấp ${MIN_LEVEL} mới tham gia Liên Đấu 3vs3.`;
    if (a.lockedUntil > now()) return `Bạn đã tự ý thoát trận, hãy chờ ${Math.ceil((a.lockedUntil-now())/60000)} phút.`;
    if (!openAt(now())) return 'Chưa tới giờ Liên Đấu: 01:00-02:00, 09:00-12:00, 14:00-17:00 và 22:30-23:30.';
    return null;
  }
  function why(ws) {
    if (playing(ws)) return 'Bạn đang ở trong đấu trường.';
    if (offered(ws)) return 'Đang chờ bạn trả lời lời mời thi đấu.';
    return gate(ws);
  }
  function cancelOffer(refusers) {
    if (!offer) return;
    const seats = offer.seats;offer = null;
    for (const seat of seats) {
      if (!online(seat.ws)) {dequeue(seat.ws,false);continue;}
      if (refusers.includes(seat.ws)) {dequeue(seat.ws);notice(seat.ws,'Bạn đã huỷ báo danh Liên Đấu.',0);}
      else notice(seat.ws,'Ghép đối thủ thất bại, bạn vẫn đang trong hàng chờ.');
    }
  }
  function makeOffer() {
    const take = queue.filter(ws=>online(ws)&&!gate(ws)&&!playing(ws)).slice(0,cfg.perSide*2);
    if (take.length < cfg.perSide*2) return;
    offer = {seats:take.map((ws,i)=>({ws,team:i%2?BLUE:YELLOW})),replies:new Map(),until:now()+CONFIRM_MS};
    for (const seat of offer.seats) confirm(seat.ws,offer);
  }
  function start() {
    const seats = offer.seats;offer = null;
    match = {team:new Map(),score:{[YELLOW]:0,[BLUE]:0},stats:new Map(),gain:new Map(),
      home:new Map(),until:now()+cfg.matchMs,minute:now(),winner:0,over:0};
    for (const {ws,team:t} of seats) {
      match.team.set(ws,t);
      match.stats.set(ws,{kills:0,deaths:0});
      match.gain.set(ws,{exp:0,qi:0,sw:0});
      match.home.set(ws,{scene:ws.role.scene,x:ws.role.x,y:ws.role.y});
      dequeue(ws,false);status(ws,false);
      countdown(ws,cfg.warmup);
    }
    match.enterAt = now()+cfg.warmup*1000;
  }
  function enter() {
    for (const ws of seats(match)) {
      if (!match || match.over) return;
      if (!online(ws)) {drop(ws,false);continue;}
      transfer(ws,ARENA_SCENE);
      team(ws,match.team.get(ws));
      notice(ws,'Vào Liên Đấu 3vs3 — hạ đối thủ nhiều hơn để thắng!',0);
    }
    if (!match || match.over) return;
    match.live = true;
    info(match);
  }
  // Leaving before the match is decided costs the 1 h lockout the client warns about.
  function drop(ws,forced=true) {
    if (!playing(ws)) return;
    const a = st(ws.role);
    if (forced && !match.over) {a.lockedUntil = now()+cfg.lockoutMs;save();}
    goHome(ws);
    match.team.delete(ws);match.stats.delete(ws);match.gain.delete(ws);match.home.delete(ws);
    if (match.over) {if (!seats(match).length) match = null;return;}
    if (!sideOf(match,YELLOW).length || !sideOf(match,BLUE).length) finish();
  }
  function goHome(ws) {
    const back = match?.home.get(ws);
    if (online(ws)) {
      if (back && back.scene !== ws.role.scene) transfer(ws,back.scene);
      team(ws,0);
    }
  }
  function finish() {
    const m = match;
    m.over = now();m.live = false;
    m.winner = m.score[YELLOW] === m.score[BLUE] ? 0 : (m.score[YELLOW]>m.score[BLUE]?YELLOW:BLUE);
    for (const ws of seats(m)) {
      const a = st(ws.role),mine = !m.winner ? DRAW : (m.team.get(ws)===m.winner?WIN:LOSE);
      a.runs++;if (mine === WIN) a.wins++;
      const extra = earn(ws,{sw:mine===WIN?cfg.winPrestige:cfg.consolePrestige});
      const gain = m.gain.get(ws);gain.sw += extra.sw;
      if (online(ws)) {result(m,ws,mine,gain);bag(ws);prestige(ws);}
    }
    save();
  }
  // One global step, not per socket: gameplay's tick calls this for every client.
  function step() {
    const t = now();
    if (t-stepped < 250) return;
    stepped = t;
    if (offer && offer.until <= t) cancelOffer(offer.seats.filter(s=>(offer.replies.get(s.ws)??PENDING)!==AGREED).map(s=>s.ws));
    queue = queue.filter(ws=>online(ws));
    for (const ws of [...queue]) {
      const bad = offered(ws) ? null : gate(ws);
      if (bad) {dequeue(ws);notice(ws,bad);}
    }
    if (!match && !offer && t-matched >= cfg.matchEvery) {matched = t;makeOffer();}
    const left = Math.max(0,Math.ceil((matched+cfg.matchEvery-t)/1000));
    for (const ws of queue) if (ws.arenaWait !== left) {ws.arenaWait = left;status(ws,true,left);}
    if (!match) return;
    if (!match.live) {if (!match.over && match.enterAt <= t) enter();}
    else {
      // Pay whole arena minutes only, and never past the final whistle.
      const paid = Math.min(t,match.until);
      while (paid-match.minute >= 60000) {
        match.minute += 60000;
        for (const ws of seats(match)) {
          const rate = perMin(ws.role),add = earn(ws,{exp:rate.exp,qi:rate.qi}),gain = match.gain.get(ws);
          gain.exp += add.exp;gain.qi += add.qi;
        }
        save();
      }
      if (match.until <= t) finish();
      else if (t-(match.shown||0) >= 2000) {match.shown = t;info(match);}
    }
    if (match?.over && now()-match.over >= cfg.resultMs) for (const ws of seats(match)) drop(ws,false);
  }

  // --- cross-server bag -------------------------------------------------------------
  const free = list => {for (let s = SLOT_FIRST;s <= SLOT_LAST;s++) if (!list.some(it=>it.slot===s)) return s;return 0;};
  function move(ws,from,where,to) {
    const r = ws.role,a = st(r),inv = r.inventory;
    if (!inv) return;
    const cross = s => s >= SLOT_FIRST && s <= SLOT_LAST;
    const pages = (s) => s >= 100 && s < 100+(inv.pages||1)*30;
    if (where === TO_CROSS) {
      const slot = cross(to) ? to : free(a.bag);
      if (!slot || a.bag.some(it=>it.slot===slot)) {notice(ws,'Túi Liên Đấu đã đầy.');return;}
      if (cross(from)) {const it = a.bag.find(v=>v.slot===from);if (it) it.slot = slot;}
      else {
        if (!pages(from)) return;
        const it = inv.slots.find(v=>v.slot===from);
        if (!it) return;
        inv.slots = inv.slots.filter(v=>v!==it);
        a.bag.push({...it,slot});
        snapshot(ws);
      }
    } else if (where === TO_BAG) {
      if (!cross(from)) return;
      const it = a.bag.find(v=>v.slot===from);
      if (!it) return;
      let slot = pages(to) ? to : 0;
      if (!slot || inv.slots.some(v=>v.slot===slot))
        for (let s = 100;s < 100+(inv.pages||1)*30;s++) if (!inv.slots.some(v=>v.slot===s)) {slot = s;break;}
      if (!slot || inv.slots.some(v=>v.slot===slot)) {notice(ws,'Hành trang đã đầy.');return;}
      a.bag = a.bag.filter(v=>v!==it);
      inv.slots.push({...it,slot});
      snapshot(ws);
    } else return;
    save();bag(ws);
  }
  function claim(ws) {
    const a = st(ws.role),p = a.pending;
    if (!(p.exp>0||p.prestige>0||p.copper>0||p.zhenqi>0)) {notice(ws,'Chưa có lợi ích nào để nhận.');return;}
    const levels = reward(ws.role,p.exp,p.copper);
    ws.role.zhenqi ||= {now:1000,max:1000000};
    ws.role.zhenqi.now = Math.min(ws.role.zhenqi.max,(ws.role.zhenqi.now||0)+p.zhenqi);
    a.prestige += p.prestige;
    notice(ws,`Đã nhận: ${p.exp} EXP, ${p.prestige} DV Luận Kiếm, ${p.copper} đồng, ${p.zhenqi} chân khí.`
      +(levels?` Đạt cấp ${ws.role.level}!`:''),0);
    a.pending = {exp:0,prestige:0,copper:0,zhenqi:0};
    save();self(ws);sheet(ws);resources(ws);bag(ws);prestige(ws);
  }

  // --- inbound ----------------------------------------------------------------------
  function handle(ws,id,b) {
    if (id === C.top10) return true;                       // declared by the client, never sent by this build
    if (SIZES[id] === undefined) return false;
    if (!ws.ready || !ws.role) return true;
    if (b.length !== SIZES[id]) throw Error('arena packet length');
    const q = reader(b);
    if (id === C.rank) {rank(ws,q.u8());return true;}
    if (id === C.myRank) {myRank(ws);return true;}
    if (id === C.bag) {bag(ws);prestige(ws);return true;}
    if (id === C.claim) {claim(ws);return true;}
    if (id === C.bagMove) {const from = q.i16(),where = q.u8(),to = q.i16();move(ws,from,where,to);return true;}
    if (id === C.register) {
      if (q.u8() !== KIND) return true;
      if (queued(ws)) {dequeue(ws);notice(ws,'Đã huỷ báo danh Liên Đấu.',0);return true;}
      const bad = why(ws);
      if (bad) {notice(ws,bad);return true;}
      queue.push(ws);
      ws.arenaWait = Math.max(0,Math.ceil((matched+cfg.matchEvery-now())/1000));
      status(ws,true,ws.arenaWait);
      notice(ws,'Đã báo danh Liên Đấu 3vs3, đang tìm đối thủ…',0);
      return true;
    }
    if (id === C.reply) {
      const kind = q.u8(),agree = q.u8();
      if (kind !== KIND || !offer || !offered(ws)) return true;
      offer.replies.set(ws,agree?AGREED:REFUSED);
      if (!agree) {cancelOffer([ws]);return true;}
      for (const seat of offer.seats) if (online(seat.ws)) confirm(seat.ws,offer);
      if (offer.seats.every(s=>offer.replies.get(s.ws)===AGREED)) start();
      return true;
    }
    if (id === C.exit) {
      if (playing(ws)) drop(ws,!match.over);
      else if (offered(ws)) cancelOffer([ws]);
      else dequeue(ws);
      return true;
    }
    // Flags and charms only exist on the cross-server flag battlefield (S924/S926, scene 20222),
    // which this server does not host; answer the client's progress bar with a refusal.
    if (id === C.capture || id === C.charm) {
      q.u32();
      send(ws,S.captureResult,w=>w.u8(0).str('Chiến trường chiếm cờ liên server chưa có trên server local.'));
      return true;
    }
    return false;
  }

  return {
    handle,
    login(ws) {st(ws.role);prestige(ws);},
    tick: step,
    logout(ws) {dequeue(ws,false);if (offered(ws)) cancelOffer([ws]);if (playing(ws)) drop(ws);},
    // The coordinator calls this from gameplay's PvP death path.
    kill(killer,victim) {
      if (!match?.live || !playing(killer) || !playing(victim)) return false;
      const a = match.team.get(killer),d = match.team.get(victim);
      if (a === d) return false;
      match.stats.get(killer).kills++;match.stats.get(victim).deaths++;
      match.score[a] += cfg.killScore;
      const add = earn(killer,{sw:cfg.killPrestige}),gain = match.gain.get(killer);
      gain.sw += add.sw;
      info(match);save();
      return true;
    },
    state: st,
    inArena: ws => !!match?.live && match.team.has(ws),
    opcodes: {C,S,SIZES},
  };
};
module.exports.SIZES = SIZES;
module.exports.HOURS = HOURS;
module.exports.balance = balance;
