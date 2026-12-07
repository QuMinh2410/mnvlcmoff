// Player economy: giao dịch (trade.cjs), Phi Cáp Truyền Thư (mail.cjs) and the stall market
// (stall.cjs). One entry point so gameplay.cjs registers the three with a handful of lines.
//
// login() runs from tick() the first time a socket is ready for a role, so app.cjs needs no
// change: the mailbox summary (unread indicator) and the stall state arrive right after login.
module.exports = function economy({ send, clients, roles, extraRoles = () => [], onSold = null, save, inventory, refresh, now = Date.now }) {
  const mail = require('./mail.cjs')({ send, clients, roles, save, inventory, refresh, now });
  const trade = require('./trade.cjs')({ send, clients, save, inventory, refresh, now });
  const stall = require('./stall.cjs')({ send, clients, roles, extraRoles, onSold, save, inventory, mail, refresh, now });
  const handle = (ws, id, b) => trade.handle(ws, id, b) || mail.handle(ws, id, b) || stall.handle(ws, id, b);
  function login(ws) { mail.login(ws); stall.login(ws); }
  function tick(ws) {
    if (ws.ready && ws.role && ws.economyLogin !== ws.role.id) { ws.economyLogin = ws.role.id; login(ws); }
    trade.tick(ws);
    stall.tick();
  }
  return { handle, login, tick, logout: trade.logout, mail, trade, stall };
};
