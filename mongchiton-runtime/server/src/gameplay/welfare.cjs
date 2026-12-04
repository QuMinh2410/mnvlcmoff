// Phúc lợi: điểm danh (daily/monthly check-in), quà online (online-time + login-day rewards) and
// giftcode. Protocol decoded from the shipped client, build 7c1bebf98598:
//   chunk-ZRPDO3P5  the shared message registry: C→S request ids `L` (0x212..0x21f) and
//                   S→C response ids `D` (0x226..0x230).
//   chunk-MN4IK5S6  the "daily" store/HUD: builds the sign/online/login widgets and wires
//                   `socket.on(responseId, packet => store.apply(id, packet, now))`.
//   chunk-ZLY6HURM  store `apply(id, reader, now)`: the exact body parsers (see writers below).
//   m-phuc-loi-T5MWNJ36  the "Phúc lợi / 限时大奖兑换" panel (điểm danh + giftcode tabs).
//   main.js  the giftcode connector: redeem(code,id) → C CodeRedeem str(code) i32(eventId).
// The full packet table and field order is in docs/PROTOCOL-WELFARE.md.
//
// C→S requests (fixed sizes in `packets.sizes`; CodeRedeem/CodeCheck are variable, checked here):
//   530 SignInfo ()          531 SignCheck ()        532 SignClaim (i32 tierDay)
//   533 OnlineInfo ()        534 LoginClaim (i32 day) 535 BoxClaim ()
//   536 ActiveInfo ()        537 ActiveCheck ()       538 ChestClaim (u8 index)
//   539 BenefitInfo ()       540 CodeCheck (*)        541 CodeRedeem (str code, i32 eventId)
//   542 PendingTake (i32 id) 543 Affiche ()
// S→C responses:
//   550 Sign   551 Online  552 Box    553 Active   554 Benefit  555 Code
//   556 CodeDone 557 Pending 558 Hint 559 Affiche   560 Open
//
// Reset, thresholds, reward lists and giftcode contents are LOCAL rules in server/data/welfare.json
// and server/data/giftcodes.json (both carry a `source` string saying so). Điểm danh and quà online
// persist on `role.welfare`; giftcode redemptions are once per account (scanned across the account's
// roles). Box / Active / Benefit / Pending / Affiche are decoded but out of this task's scope, so
// their requests are answered with a well-formed empty/closed response (the panel shows an empty tab
// instead of hanging) — see the report.
const fs = require('fs'), path = require('path');
const C = { SignInfo: 530, SignCheck: 531, SignClaim: 532, OnlineInfo: 533, LoginClaim: 534, BoxClaim: 535,
  ActiveInfo: 536, ActiveCheck: 537, ChestClaim: 538, BenefitInfo: 539, CodeCheck: 540, CodeRedeem: 541,
  PendingTake: 542, Affiche: 543 };
const S = { Sign: 550, Online: 551, Box: 552, Active: 553, Benefit: 554, Code: 555, CodeDone: 556,
  Pending: 557, Hint: 558, Affiche: 559, Open: 560 };
// Hint bit flags (chunk-MN4IK5S6: sign/active/login/pending/box).
const HINT = { sign: 0x1, active: 0x2, login: 0x4, pending: 0x8, box: 0x10 };
const configFile = path.join(__dirname, '../../data/welfare.json');
const codesFile = path.join(__dirname, '../../data/giftcodes.json');

function monthKey(t) { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth() + 1}`; }
function dayKey(t) { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; }
// Monday-first weekday (1..7) of day 1 of the month, matching the client's renderDays offset.
function firstWeekday(t) { const d = new Date(t); const j = new Date(d.getFullYear(), d.getMonth(), 1).getDay(); return ((j + 6) % 7) + 1; }
function daysInMonth(t) { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); }
function popcount(mask) { let n = 0; for (let i = 1; i <= 31; i++) if (mask & (1 << i)) n++; return n; }

module.exports = function welfare({ send, save, grant, onChange = () => {}, itemDefs = require('./inventory.cjs').itemDefinitions,
  roles = () => [], now = Date.now, config = JSON.parse(fs.readFileSync(configFile)), codes = JSON.parse(fs.readFileSync(codesFile)).codes }) {
  const defs = new Map(itemDefs.map(d => [d.id, d]));
  const signTiers = config.sign?.tiers || [], signDaily = config.sign?.daily || [];
  const onlineTiers = config.online?.tiers || [], loginTiers = config.online?.logins || [];
  const codeMap = new Map(Object.entries(codes || {}).map(([k, v]) => [k.toUpperCase(), v]));
  const notice = (ws, text) => send(ws, 112, w => w.u8(1).str(text));

  function init(r) {
    const w = (r.welfare ||= {});
    w.sign ||= { month: '', mask: 0, claimed: {} };
    w.online ||= { day: '', seconds: 0, tiers: {}, loginDate: '', loginTotal: 0, logins: {} };
    w.codes ||= {};
    return w;
  }
  // Server-local monthly reset for điểm danh.
  function refreshSign(w, t) {
    const key = monthKey(t);
    if (w.sign.month !== key) { w.sign.month = key; w.sign.mask = 0; w.sign.claimed = {}; }
  }
  // Server-local daily reset for the online-time accumulator; login-day count is lifetime.
  function refreshOnline(w, t) {
    const key = dayKey(t);
    if (w.online.day !== key) { w.online.day = key; w.online.seconds = 0; w.online.tiers = {}; }
  }
  function signCount(w) { return popcount(w.sign.mask >>> 0); }
  function reward(w, rw) { const d = defs.get(rw.id); w.i32(rw.id).i32(rw.count).str(d?.name || String(rw.id)).i32(d?.icon || 0); }

  // --- điểm danh ---------------------------------------------------------------------------------
  function signState(w, tier) {
    if (w.sign.claimed[tier.day]) return 2;            // đã nhận
    return signCount(w) >= tier.day ? 1 : 0;           // 1 có thể nhận, 0 chưa đủ
  }
  function sendSign(ws) {
    const w = init(ws.role), t = now(); refreshSign(w, t);
    const d = new Date(t), today = d.getDate();
    const focus = signTiers.find(x => signState(w, x) === 1)?.day || signTiers[0]?.day || 1;
    send(ws, S.Sign, wr => {
      wr.u8(1).u8(d.getMonth() + 1).u8(daysInMonth(t)).u8(today).u8(firstWeekday(t)).u32(w.sign.mask >>> 0).u8(focus).u8(signTiers.length);
      for (const tier of signTiers) { wr.u8(tier.day).u8(signState(w, tier)).u8(tier.rewards.length); for (const rw of tier.rewards) reward(wr, rw); }
    });
  }
  // Daily check-in: once per server-local day grants `daily`, sets today's bit (so the month count rises).
  function signCheck(ws) {
    const w = init(ws.role), t = now(); refreshSign(w, t);
    const today = new Date(t).getDate(), bit = 1 << today;
    if (!(w.sign.mask & bit)) {
      if (!grantAll(ws, signDaily)) { notice(ws, 'Túi đồ đã đầy, không thể điểm danh hôm nay.'); return; }
      w.sign.mask = (w.sign.mask | bit) >>> 0; save(); onChange(ws);
      notice(ws, 'Điểm danh thành công. Nhận quà điểm danh hằng ngày!');
    }
    sendSign(ws); sendHint(ws);
  }
  function signClaim(ws, day) {
    const w = init(ws.role), t = now(); refreshSign(w, t);
    const tier = signTiers.find(x => x.day === day);
    if (tier && !w.sign.claimed[day] && signCount(w) >= day) {
      if (!grantAll(ws, tier.rewards)) { notice(ws, 'Túi đồ đã đầy, không thể nhận mốc điểm danh.'); return; }
      w.sign.claimed[day] = now(); save(); onChange(ws);
      notice(ws, `Nhận thưởng mốc ${day} ngày điểm danh!`);
    } else if (tier && w.sign.claimed[day]) notice(ws, 'Mốc điểm danh này đã nhận.');
    else notice(ws, 'Chưa đủ số ngày điểm danh cho mốc này.');
    sendSign(ws); sendHint(ws);
  }

  // --- quà online + quà đăng nhập ----------------------------------------------------------------
  function loginState(w, tier) {
    if (w.online.logins[tier.day]) return 2;
    return w.online.loginTotal >= tier.day ? 1 : 0;
  }
  function sendOnline(ws) {
    const w = init(ws.role), t = now(); refreshOnline(w, t);
    send(ws, S.Online, wr => {
      wr.i32(Math.min(w.online.seconds, 2 ** 31 - 1)).u8(onlineTiers.length);
      for (const tier of onlineTiers) { wr.u16(tier.minutes).u8(tier.rewards.length); for (const rw of tier.rewards) reward(wr, rw); }
      wr.u8(Math.min(255, w.online.loginTotal)).u8(loginTiers.length);
      for (const tier of loginTiers) { wr.u8(tier.day).u8(loginState(w, tier)).u8(tier.rewards.length); for (const rw of tier.rewards) reward(wr, rw); }
    });
  }
  // Accumulate online seconds and auto-grant any online-time tier reached today. Returns true if it
  // granted something (so the caller can re-push Online). Driven from the per-player tick.
  function accrue(ws) {
    if (!ws.ready || !ws.role) return;
    const w = init(ws.role), t = now(); refreshOnline(w, t);
    const last = ws.welfareAt ?? t;
    const secs = Math.floor((t - last) / 1000);
    if (secs <= 0) return;
    ws.welfareAt = last + secs * 1000;
    w.online.seconds += secs;
    let granted = false;
    for (const tier of onlineTiers)
      if (!w.online.tiers[tier.minutes] && w.online.seconds >= tier.minutes * 60 && grantAll(ws, tier.rewards)) {
        w.online.tiers[tier.minutes] = true; granted = true;
        notice(ws, `Nhận quà online ${tier.minutes} phút!`);
      }
    if (granted) { save(); onChange(ws); sendOnline(ws); sendHint(ws); }
  }
  function loginClaim(ws, day) {
    const w = init(ws.role), t = now(); refreshOnline(w, t);
    const tier = loginTiers.find(x => x.day === day);
    if (tier && !w.online.logins[day] && w.online.loginTotal >= day) {
      if (!grantAll(ws, tier.rewards)) { notice(ws, 'Túi đồ đã đầy, không thể nhận quà đăng nhập.'); return; }
      w.online.logins[day] = now(); save(); onChange(ws);
      notice(ws, `Nhận quà đăng nhập ngày thứ ${day}!`);
    } else if (tier && w.online.logins[day]) notice(ws, 'Quà đăng nhập này đã nhận.');
    else notice(ws, 'Chưa đủ số ngày đăng nhập cho mốc này.');
    sendOnline(ws); sendHint(ws);
  }

  // --- giftcode ----------------------------------------------------------------------------------
  function redeemed(r, code) {
    // Once per account: a code counts as used if any role of the account holds it.
    if (r.welfare?.codes?.[code]) return true;
    return roles().some(x => x.account && x.account === r.account && x.welfare?.codes?.[code]);
  }
  function codeRedeem(ws, raw, eventId) {
    const r = ws.role, w = init(r), code = String(raw || '').trim().toUpperCase();
    if (!code) { notice(ws, 'Hãy nhập mã thẻ quà tặng.'); return; }
    const def = codeMap.get(code);
    if (!def) { notice(ws, 'Mã quà tặng không tồn tại hoặc đã hết hạn.'); return; }
    if (redeemed(r, code)) { notice(ws, 'Mã quà tặng này tài khoản của bạn đã nhận rồi.'); return; }
    const copper = def.copper || 0, gold = def.gold || 0, items = def.items || [];
    if (copper && !Number.isSafeInteger((r.copper || 0) + copper)) { notice(ws, 'Vượt giới hạn tiền đồng.'); return; }
    // Stage items so a full bag refuses atomically.
    const staged = JSON.parse(JSON.stringify(r));
    for (const it of items) if (!grant(staged, it.id, it.count)) { notice(ws, 'Túi đồ đã đầy, hãy dọn bớt rồi nhập lại mã.'); return; }
    if (staged.inventory) r.inventory = staged.inventory;
    if (copper) r.copper = (r.copper || 0) + copper;
    if (gold) { r.wallet ||= { gold: 0, locked: 0 }; r.wallet.gold = (r.wallet.gold || 0) + gold; }
    w.codes[code] = now(); save(); onChange(ws);
    // S.Code shows what was granted; S.CodeDone clears the client's code input.
    send(ws, S.Code, wr => { wr.i32(copper).i32(0).i32(gold).u8(items.length); for (const it of items) reward(wr, it); });
    send(ws, S.CodeDone, () => {});
    notice(ws, `Nhập mã "${code}" thành công!`);
    void eventId;
  }

  // --- empty/closed answers for the out-of-scope welfare tabs ------------------------------------
  const sendBox = ws => send(ws, S.Box, w => w.u8(0).i32(0));
  const sendActive = ws => send(ws, S.Active, w => w.i32(0).i32(0).u8(0).u8(0).u8(0).u16(0).u8(0));
  const sendBenefit = ws => send(ws, S.Benefit, w => w.f64(0).i32(0).i32(0).i32(0).i32(0).i32(0).u8(0));
  const sendPending = ws => send(ws, S.Pending, w => w.u16(0));
  const sendAffiche = ws => send(ws, S.Affiche, w => w.u8(0));

  function hintFlags(ws) {
    const w = init(ws.role), t = now(); refreshSign(w, t); refreshOnline(w, t);
    let flags = 0;
    const today = new Date(t).getDate();
    if (!(w.sign.mask & (1 << today)) || signTiers.some(x => signState(w, x) === 1)) flags |= HINT.sign;
    if (loginTiers.some(x => loginState(w, x) === 1)) flags |= HINT.login;
    return flags;
  }
  function sendHint(ws) { send(ws, S.Hint, w => w.u8(hintFlags(ws))); }

  function grantAll(ws, rewards) {
    const r = ws.role, staged = JSON.parse(JSON.stringify(r));
    for (const rw of rewards) if (!grant(staged, rw.id, rw.count)) return false;
    if (staged.inventory) r.inventory = staged.inventory;
    return true;
  }

  function login(ws) {
    const w = init(ws.role), t = now();
    refreshSign(w, t); refreshOnline(w, t);
    const today = dayKey(t);
    if (w.online.loginDate !== today) { w.online.loginDate = today; w.online.loginTotal++; save(); }
    ws.welfareAt = t;
    sendHint(ws);
  }
  function tick(ws) { accrue(ws); }

  function handle(ws, id, b) {
    if (!Object.values(C).includes(id)) return false;
    if (!ws.ready || !ws.role) return true;
    switch (id) {
      case C.SignInfo: sendSign(ws); break;
      case C.SignCheck: signCheck(ws); break;
      case C.SignClaim: if (b.length !== 4) throw Error('welfare length'); signClaim(ws, b.readInt32BE(0)); break;
      case C.OnlineInfo: sendOnline(ws); break;
      case C.LoginClaim: if (b.length !== 4) throw Error('welfare length'); loginClaim(ws, b.readInt32BE(0)); break;
      case C.CodeRedeem: {
        if (b.length < 2) throw Error('welfare length');
        const n = b.readUInt16BE(0);
        if (2 + n + 4 !== b.length) throw Error('welfare length');
        codeRedeem(ws, b.toString('utf8', 2, 2 + n), b.readInt32BE(2 + n)); break;
      }
      case C.CodeCheck: break;                            // query only; nothing to push for the local build
      case C.BoxClaim: sendBox(ws); break;
      case C.ActiveInfo: case C.ActiveCheck: sendActive(ws); sendHint(ws); break;
      case C.ChestClaim: sendActive(ws); break;
      case C.BenefitInfo: sendBenefit(ws); break;
      case C.PendingTake: sendPending(ws); break;
      case C.Affiche: sendAffiche(ws); break;
      default: return false;
    }
    return true;
  }

  return { init, handle, login, tick, accrue, sendSign, sendOnline, sendHint, definitions: { config, codes: codeMap }, C, S };
};
module.exports.packets = { sizes: { 530: 0, 531: 0, 532: 4, 533: 0, 534: 4, 535: 0, 536: 0, 537: 0, 538: 1, 539: 0, 542: 4, 543: 0 } };
module.exports.C = { SignInfo: 530, SignCheck: 531, SignClaim: 532, OnlineInfo: 533, LoginClaim: 534, BoxClaim: 535, ActiveInfo: 536, ActiveCheck: 537, ChestClaim: 538, BenefitInfo: 539, CodeCheck: 540, CodeRedeem: 541, PendingTake: 542, Affiche: 543 };
module.exports.S = { Sign: 550, Online: 551, Box: 552, Active: 553, Benefit: 554, Code: 555, CodeDone: 556, Pending: 557, Hint: 558, Affiche: 559, Open: 560 };
