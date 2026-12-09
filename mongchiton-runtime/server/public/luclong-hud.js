(function () {
  'use strict';
  if (window.__vlcmLucLongHud) return;
  window.__vlcmLucLongHud = true;

  let sessionToken = '';
  let activeTab = 'long';
  let selectedIdx = 0;
  let data = null;
  let busy = false;
  let statusMsg = '';
  let pageEl = null;

  // Passively capture the game session token from /api/* calls without altering client behavior.
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('/api/') && init && typeof init.body === 'string') {
        try {
          const parsed = JSON.parse(init.body);
          if (parsed && typeof parsed.token === 'string' && parsed.token.length >= 8) {
            sessionToken = parsed.token;
          }
        } catch {}
      }
      const p = origFetch.apply(this, arguments);
      if (url.includes('/api/login') || url.includes('/api/session/resume') || url.includes('/api/channel/select')) {
        p.then((res) => {
          try {
            res.clone().json().then((j) => {
              if (j && typeof j.token === 'string' && j.token.length >= 8) sessionToken = j.token;
            }).catch(() => {});
          } catch {}
        }).catch(() => {});
      }
      return p;
    };
  }

  function findToken() {
    if (sessionToken) return sessionToken;
    for (const store of [window.sessionStorage, window.localStorage]) {
      try {
        for (let i = 0; i < store.length; i++) {
          const k = store.key(i);
          if (!k) continue;
          const v = store.getItem(k) || '';
          if (/token|session/i.test(k) && v.length >= 16 && v.length <= 128 && !v.includes('{')) return v;
        }
      } catch {}
    }
    return '';
  }

  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'text') el.textContent = v;
      else if (k === 'style' && typeof v === 'string') el.setAttribute('style', v);
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of children.flat()) {
      if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
    }
    return el;
  }

  const fmt = (n) => Number(n || 0).toLocaleString('vi-VN');

  const style = h('style', {
    text: `
      .ll-page{box-sizing:border-box;padding:8px 10px;background:linear-gradient(180deg,#1b2829 0%,#121a1b 100%);color:#e8dfc8;font:11px/1.35 system-ui,sans-serif;display:flex;flex-direction:column;gap:6px;overflow:hidden}
      .ll-page.hidden{display:none!important}
      .ll-banner{position:relative;border:1px solid #5c4928;border-radius:5px;padding:6px 8px;background:radial-gradient(circle at 50% 35%,rgba(196,86,18,.48),rgba(24,14,8,.92));display:flex;flex-direction:column;gap:4px}
      .ll-top{display:flex;justify-content:space-between;align-items:center;gap:6px}
      .ll-tabs{display:flex;gap:4px}
      .ll-tab{background:#231b14;color:#d6c7ad;border:1px solid #59452c;border-radius:4px;padding:2px 9px;cursor:pointer;font-weight:700;font-size:11px}
      .ll-tab.active{background:#8b5a14;color:#fff;border-color:#ffd76a}
      .ll-mats{font-size:10px;color:#ffd76a;font-weight:600}
      .ll-totals{display:flex;flex-wrap:wrap;gap:6px;font-size:10px;color:#ffe6a3}
      .ll-columns{display:grid;grid-template-columns:repeat(6,1fr);gap:6px;background:rgba(12,18,19,.72);border:1px solid #3c5354;border-radius:5px;padding:7px 6px}
      .ll-col{display:flex;flex-direction:column;align-items:center;gap:3px}
      .ll-icon-btn{position:relative;width:40px;height:40px;padding:0;border:2px solid #5e4b2c;border-radius:4px;background:#0e1214;cursor:pointer;overflow:hidden}
      .ll-icon-btn.sel{border-color:#ffd76a;box-shadow:0 0 8px rgba(255,215,106,.7)}
      .ll-icon-btn.locked{filter:grayscale(1) brightness(.55)}
      .ll-icon-btn img{width:100%;height:100%;object-fit:cover;display:block}
      .ll-star-badge{position:absolute;right:1px;bottom:1px;background:rgba(0,0,0,.78);color:#ffb703;font-size:9px;font-weight:700;padding:0 2px;border-radius:2px;line-height:1.1}
      .ll-slot-badge{position:absolute;left:1px;top:1px;background:#1b5e3a;color:#fff;font-size:9px;font-weight:700;padding:0 3px;border-radius:2px;line-height:1.1}
      .ll-arrow{color:#4ec981;font-size:13px;font-weight:900;line-height:1;user-select:none}
      .ll-detail{flex:1;background:rgba(14,21,22,.85);border:1px solid #3c5354;border-radius:5px;padding:6px 8px;display:flex;flex-direction:column;gap:4px;min-height:0}
      .ll-detail-head{display:flex;justify-content:space-between;align-items:center;gap:6px}
      .ll-name{font-weight:700;color:#ffd76a;font-size:12px}
      .ll-stats{font-size:10px;color:#dbe4e4}
      .ll-special{font-size:10px;color:#7ee081}
      .ll-row{display:flex;flex-wrap:wrap;align-items:center;gap:4px}
      .ll-act{background:#6b4212;color:#fff;border:1px solid #c89b3c;border-radius:4px;padding:3px 7px;font-size:10px;cursor:pointer;font-weight:700}
      .ll-act.safe{background:#1b5e3a;border-color:#4ec981}
      .ll-act:disabled{opacity:.42;cursor:not-allowed}
      .ll-bind{background:#1d2e30;color:#bfe6e6;border:1px solid #486b6e;border-radius:3px;padding:2px 5px;font-size:10px;cursor:pointer;font-weight:700}
      .ll-bind.on{background:#8b5a14;color:#fff;border-color:#ffd76a}
      .ll-bind:disabled{opacity:.35;cursor:not-allowed}
      .ll-msg{font-size:10px;color:#ffd76a;min-height:13px;font-weight:600}
    `,
  });

  async function api(route, payload) {
    const token = findToken();
    const res = await origFetch('/api/luclong/' + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, ...(payload || {}) }),
    });
    return res.json();
  }

  async function load() {
    statusMsg = 'Đang tải…';
    renderPage();
    try {
      const r = await api('state');
      if (!r.ok) {
        statusMsg = r.error || 'Chưa tải được dữ liệu.';
        renderPage();
        return;
      }
      data = r.breakdown;
      statusMsg = '';
      renderPage();
    } catch {
      statusMsg = 'Lỗi kết nối máy chủ.';
      renderPage();
    }
  }

  async function doAction(route, payload) {
    if (busy) return;
    busy = true;
    renderPage();
    try {
      const r = await api(route, payload);
      if (r.breakdown) data = r.breakdown;
      statusMsg = r.message || r.error || (r.ok ? 'Thành công!' : 'Thất bại.');
    } catch {
      statusMsg = 'Lỗi kết nối máy chủ.';
    } finally {
      busy = false;
      renderPage();
    }
  }

  function renderPage() {
    if (!pageEl) return;
    if (!data) {
      pageEl.replaceChildren(h('div', { class: 'll-msg', text: statusMsg || 'Đang tải Lục Long…' }));
      return;
    }
    const t = data.totals;
    const mat = data.materials;
    const kindObj = data.kinds[activeTab];
    const forms = kindObj.forms || [];
    const cur = forms[selectedIdx] || forms[0];

    const banner = h('div', { class: 'll-banner' },
      h('div', { class: 'll-top' },
        h('div', { class: 'll-tabs' },
          ['long', 'dieu'].map((k) => h('button', {
            type: 'button',
            class: 'll-tab' + (activeTab === k ? ' active' : ''),
            text: data.kinds[k].label,
            onclick: () => { activeTab = k; selectedIdx = 0; renderPage(); },
          }))),
        h('div', { class: 'll-mats', text: `Đá: ${fmt(mat.stones)} · Bùa: ${fmt(mat.charms)}` })),
      h('div', { class: 'll-totals' },
        h('span', { text: `Công +${fmt(t.atk)}` }),
        h('span', { text: `Thủ +${fmt(t.def)}` }),
        h('span', { text: `SL +${fmt(t.hp)}` }),
        h('span', { text: `Võ Công +${fmt(t.voCong)} tầng` })));

    const cols = h('div', { class: 'll-columns' }, forms.map((f) => {
      const isSel = f.index === selectedIdx;
      const itemBtn = h('button', {
        type: 'button',
        class: 'll-icon-btn' + (isSel ? ' sel' : '') + (f.unlocked ? '' : ' locked'),
        title: `${f.name} (${f.unlocked ? '★' + f.star : 'Chưa kích hoạt'})`,
        onclick: () => { selectedIdx = f.index; renderPage(); },
      },
        f.iconUrl ? h('img', { src: f.iconUrl, alt: f.name }) : null,
        h('span', { class: 'll-star-badge', text: f.unlocked ? `★${f.star}` : 'Khóa' }));
      const skillBtn = h('button', {
        type: 'button',
        class: 'll-icon-btn' + (isSel ? ' sel' : '') + (f.unlocked ? '' : ' locked'),
        title: f.unlocked
          ? `Kỹ năng: ${f.name} (${f.boundSlot ? 'Đang ở ô phím ' + f.boundSlot : 'Chọn ô 1–9 bên dưới để đưa lên thanh kỹ năng'})`
          : `Kích hoạt ${f.name} để mở khóa kỹ năng`,
        onclick: () => { selectedIdx = f.index; renderPage(); },
      },
        f.skillIconUrl ? h('img', { src: f.skillIconUrl, alt: f.name }) : null,
        f.boundSlot ? h('span', { class: 'll-slot-badge', text: `Ô ${f.boundSlot}` }) : null);
      return h('div', { class: 'll-col' },
        itemBtn,
        h('span', { class: 'll-arrow', text: '↓' }),
        skillBtn);
    }));

    const upActions = [];
    if (!cur.unlocked) {
      upActions.push(h('button', {
        type: 'button',
        class: 'll-act',
        disabled: busy || mat.stones < cur.unlockStones,
        text: `Kích hoạt (${cur.unlockStones} Long Thần Thạch)`,
        onclick: () => doAction('unlock', { kind: activeTab, index: cur.index }),
      }));
    } else if (cur.star < cur.maxStar) {
      upActions.push(h('button', {
        type: 'button',
        class: 'll-act',
        disabled: busy || mat.stones < cur.upgradeStones,
        text: `Đập sao (${cur.upgradeStones} Đá · ${cur.successRate}%)`,
        onclick: () => doAction('upgrade', { kind: activeTab, index: cur.index, safe: false }),
      }));
      upActions.push(h('button', {
        type: 'button',
        class: 'll-act safe',
        disabled: busy || mat.stones < cur.upgradeStones || mat.charms < cur.upgradeCharms,
        text: `An toàn (+${cur.upgradeCharms} Bùa)`,
        onclick: () => doAction('upgrade', { kind: activeTab, index: cur.index, safe: true }),
      }));
    } else {
      upActions.push(h('span', { class: 'll-mats', text: '★ ĐÃ ĐẠT TỐI ĐA 10 SAO ★' }));
    }

    const bindRow = h('div', { class: 'll-row' },
      h('span', { class: 'll-stats', text: 'Đưa kỹ năng vào phím:' }),
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((slot) => h('button', {
        type: 'button',
        class: 'll-bind' + (cur.boundSlot === slot ? ' on' : ''),
        disabled: busy || !cur.unlocked,
        text: String(slot),
        onclick: () => doAction('bind', { kind: activeTab, index: cur.index, slot }),
      })),
      cur.boundSlot ? h('button', {
        type: 'button',
        class: 'll-bind',
        disabled: busy,
        text: 'Gỡ',
        onclick: () => doAction('bind', { kind: activeTab, index: cur.index, slot: 0 }),
      }) : null);

    const detail = h('div', { class: 'll-detail' },
      h('div', { class: 'll-detail-head' },
        h('span', { class: 'll-name', text: `${cur.index + 1}. ${cur.name} (${cur.unlocked ? '★' + cur.star + '/10' : 'Chưa mở'})` }),
        h('div', { class: 'll-row' }, upActions)),
      h('div', {
        class: 'll-stats',
        text: cur.unlocked
          ? `Công +${fmt(cur.stats.atk)} · Thủ +${fmt(cur.stats.def)} · SL +${fmt(cur.stats.hp)} · Bạo/Né +${fmt(cur.stats.crit)} · Võ +${fmt(cur.stats.voCong)} tầng`
          : 'Kích hoạt để nhận chỉ số cực đại & mở kỹ năng đưa vào ô phím 1–9.',
      }),
      cur.special ? h('div', { class: 'll-special', text: cur.special }) : null,
      bindRow,
      h('div', { class: 'll-msg', text: statusMsg }));

    pageEl.replaceChildren(banner, cols, detail);
  }

  // Attach native "Lục Long" tab into .cp-char's .cp-menu and native .cp-page into .cp-body.
  function attachToCharPanel() {
    const win = document.querySelector('#ui .cp-char');
    if (!win) return;
    const menu = win.querySelector('.cp-menu');
    const body = win.querySelector('.cp-body');
    if (!menu || !body) return;
    if (menu.querySelector('.cp-menu-btn[data-key="luclong"]')) return;

    const btn = h('button', {
      type: 'button',
      class: 'cp-menu-btn',
      'data-key': 'luclong',
      text: 'Lục Long',
    });
    const page = h('div', { class: 'cp-page ll-page hidden', 'data-ll-page': '1' });
    pageEl = page;

    function showLucLong(show) {
      if (show) {
        for (const p of body.querySelectorAll(':scope > .cp-page, :scope > [class*="-page"]')) {
          if (p !== page) p.classList.add('hidden');
        }
        for (const b of menu.querySelectorAll('.cp-menu-btn')) {
          if (b !== btn) b.classList.remove('is-down');
        }
        page.classList.remove('hidden');
        btn.classList.add('is-down');
        load();
      } else {
        page.classList.add('hidden');
        btn.classList.remove('is-down');
      }
    }

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showLucLong(true);
    });

    // Whenever any other sidebar button or top tab in .cp-char is clicked, hide our Lục Long page.
    win.addEventListener('click', (e) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('[data-key="luclong"]') || target.closest('[data-ll-page="1"]')) return;
      if (target.closest('.cp-menu-btn') || target.closest('.cp-tab-btn') || target.closest('[data-tab]')) {
        showLucLong(false);
      }
    }, true);

    menu.appendChild(btn);
    body.appendChild(page);
  }

  function mount() {
    if (!document.body) return;
    document.head.append(style);
    attachToCharPanel();
    let scheduled = false;
    const obs = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        attachToCharPanel();
      });
    });
    obs.observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
