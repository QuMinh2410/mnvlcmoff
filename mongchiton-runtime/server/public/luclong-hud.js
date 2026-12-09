(function () {
  'use strict';
  if (window.__vlcmLucLongHud) return;
  window.__vlcmLucLongHud = true;

  let sessionToken = '';
  let activeTab = 'long';
  let data = null;
  let open = false;
  let busy = false;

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
      [data-ll-tab="1"]{cursor:pointer}
      [data-ll-tab="1"]:hover{filter:brightness(1.15)}
      #ll-modal{position:fixed;inset:0;z-index:99995;background:rgba(0,0,0,.68);display:none;align-items:center;justify-content:center;font:13px/1.45 system-ui,sans-serif;color:#f3e8d2}
      #ll-modal.open{display:flex}
      #ll-box{width:min(820px,95vw);max-height:90vh;overflow:auto;background:#1a1410;border:1px solid #c89b3c;border-radius:10px;padding:16px;box-shadow:0 12px 40px rgba(0,0,0,.8)}
      .ll-head{display:flex;justify-content:space-between;align-items:center;gap:10px;border-bottom:1px solid #3a2d20;padding-bottom:10px;margin-bottom:12px}
      .ll-title{font-size:17px;font-weight:700;color:#ffd76a;margin:0}
      .ll-tabs{display:flex;gap:8px;margin-bottom:10px}
      .ll-tab{background:#2a2118;color:#d6c7ad;border:1px solid #4a3a28;border-radius:6px;padding:6px 14px;cursor:pointer;font-weight:600}
      .ll-tab.active{background:#8b5a14;color:#fff;border-color:#ffd76a}
      .ll-summary{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}
      .ll-tag{background:#271e16;border:1px solid #59452c;border-radius:6px;padding:4px 9px;font-size:12px;color:#ffe6a3}
      .ll-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}
      .ll-card{background:#231b14;border:1px solid #4a3927;border-radius:8px;padding:10px;display:flex;flex-direction:column;gap:6px}
      .ll-card.max{border-color:#ffd76a;box-shadow:0 0 8px rgba(255,215,106,.25)}
      .ll-name{font-weight:700;color:#ffd76a;font-size:14px}
      .ll-stars{color:#ffb703;font-weight:700;font-size:12px}
      .ll-stats{font-size:12px;color:#e4d8c3}
      .ll-special{font-size:11px;color:#7ee081;background:#162617;border:1px solid #2b4f2d;border-radius:4px;padding:4px 6px}
      .ll-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:auto;padding-top:6px}
      .ll-act{background:#6b4212;color:#fff;border:1px solid #c89b3c;border-radius:5px;padding:5px 9px;font-size:12px;cursor:pointer;font-weight:600}
      .ll-act.safe{background:#1b5e3a;border-color:#4ec981}
      .ll-act:disabled{opacity:.45;cursor:not-allowed}
      .ll-msg{min-height:20px;margin-bottom:8px;font-weight:600;color:#ffd76a}
      .ll-close{background:#3a2420;color:#ffd2cc;border:1px solid #7a3e36;border-radius:6px;padding:5px 10px;cursor:pointer}
    `,
  });

  const msgEl = h('div', { class: 'll-msg' });
  const bodyEl = h('div');
  const modal = h('div', { id: 'll-modal', onclick: (e) => { if (e.target === modal) setOpen(false); } },
    h('div', { id: 'll-box' },
      h('div', { class: 'll-head' },
        h('h2', { class: 'll-title', text: 'Lục Long & Kim Phụng Điêu' }),
        h('div', { style: 'display:flex;gap:8px' },
          h('button', { type: 'button', class: 'll-tab', text: 'Làm mới', onclick: () => load() }),
          h('button', { type: 'button', class: 'll-close', text: 'Đóng', onclick: () => setOpen(false) }))),
      msgEl,
      bodyEl));

  // Locate the Character Panel left sidebar (contains "Cơ bản" + "Mạch" / "Đan điền")
  // and place a native-styled "Lục Long" tab button right below "Đan điền".
  function replaceLeafText(root, fromRegex, toText) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    let replaced = false;
    while ((node = walker.nextNode())) {
      if (fromRegex.test(node.nodeValue || '')) {
        node.nodeValue = toText;
        replaced = true;
      }
    }
    if (!replaced) root.textContent = toText;
  }

  function injectIntoCharPanel() {
    if (document.querySelector('[data-ll-tab="1"]')) return;
    const all = document.querySelectorAll('button, [role="tab"], div, li, a');
    let sidebar = null;
    let anchor = null;
    for (const el of all) {
      if (el.id === 'll-modal' || el.closest('#ll-modal')) continue;
      if (el.children.length < 2 || el.children.length > 12) continue;
      const kids = Array.from(el.children);
      const texts = kids.map((c) => (c.textContent || '').replace(/\s+/g, ' ').trim());
      if (texts.includes('Cơ bản') && texts.includes('Mạch')) {
        sidebar = el;
        anchor = kids.find((c) => /đan điền/i.test((c.textContent || '').trim()))
          || kids[kids.length - 1];
        break;
      }
    }
    if (!sidebar || !anchor) return;
    if (sidebar.querySelector('[data-ll-tab="1"]')) return;

    const tabBtn = anchor.cloneNode(true);
    tabBtn.className = (tabBtn.className || '').replace(/\b(active|selected|is-active|on)\b/gi, '').trim();
    tabBtn.setAttribute('data-ll-tab', '1');
    tabBtn.removeAttribute('id');
    replaceLeafText(tabBtn, /đan điền|cảnh giới|chiến hồn|rèn luyện|mạch|cơ bản/i, 'Lục Long');
    tabBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      setOpen(true);
    });
    if (anchor.nextSibling) sidebar.insertBefore(tabBtn, anchor.nextSibling);
    else sidebar.appendChild(tabBtn);
  }

  window.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === 'l' || e.key === 'L')) {
      e.preventDefault();
      setOpen(!open);
    }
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
    msgEl.textContent = 'Đang tải dữ liệu Lục Long…';
    try {
      const r = await api('state');
      if (!r.ok) {
        msgEl.textContent = r.error === 'session' ? 'Vui lòng vào game trước khi mở bảng Lục Long.' : (r.error || 'Không thể tải dữ liệu.');
        return;
      }
      data = r.breakdown;
      msgEl.textContent = '';
      render();
    } catch {
      msgEl.textContent = 'Lỗi kết nối máy chủ.';
    }
  }

  async function doAction(route, payload) {
    if (busy) return;
    busy = true;
    render();
    try {
      const r = await api(route, payload);
      if (r.breakdown) data = r.breakdown;
      msgEl.textContent = r.message || r.error || (r.ok ? 'Thành công!' : 'Thất bại.');
    } catch {
      msgEl.textContent = 'Lỗi kết nối máy chủ.';
    } finally {
      busy = false;
      render();
    }
  }

  function render() {
    if (!data) {
      bodyEl.replaceChildren(h('p', { text: 'Chưa có dữ liệu nhân vật.' }));
      return;
    }
    const t = data.totals;
    const mat = data.materials;
    const kindObj = data.kinds[activeTab];
    const tabs = h('div', { class: 'll-tabs' },
      ['long', 'dieu'].map((k) => h('button', {
        type: 'button',
        class: 'll-tab' + (activeTab === k ? ' active' : ''),
        text: data.kinds[k].label,
        onclick: () => { activeTab = k; render(); },
      })));
    const summary = h('div', { class: 'll-summary' },
      h('span', { class: 'll-tag', text: `Công +${fmt(t.atk)}` }),
      h('span', { class: 'll-tag', text: `Thủ +${fmt(t.def)}` }),
      h('span', { class: 'll-tag', text: `SL +${fmt(t.hp)}` }),
      h('span', { class: 'll-tag', text: `Bạo +${fmt(t.crit)}` }),
      h('span', { class: 'll-tag', text: `Né +${fmt(t.dodge)}` }),
      h('span', { class: 'll-tag', text: `Võ Công +${fmt(t.voCong)} tầng` }),
      h('span', { class: 'll-tag', text: `${mat.stoneName}: ${fmt(mat.stones)}` }),
      h('span', { class: 'll-tag', text: `${mat.charmName}: ${fmt(mat.charms)}` }));
    const grid = h('div', { class: 'll-grid' }, kindObj.forms.map((f) => {
      const starTxt = !f.unlocked ? 'Chưa kích hoạt' : `★ ${f.star} / ${f.maxStar}`;
      const statLine = f.unlocked
        ? `Công +${fmt(f.stats.atk)} · Thủ +${fmt(f.stats.def)} · SL +${fmt(f.stats.hp)} · Bạo/Né +${fmt(f.stats.crit)} · Võ Công +${f.stats.voCong} tầng`
        : 'Kích hoạt để nhận thuộc tính cực đại & cộng tầng võ công.';
      const actions = [];
      if (!f.unlocked) {
        actions.push(h('button', {
          type: 'button',
          class: 'll-act',
          disabled: busy || mat.stones < f.unlockStones,
          text: `Kích hoạt (${f.unlockStones} Đá)`,
          onclick: () => doAction('unlock', { kind: activeTab, index: f.index }),
        }));
      } else if (f.star < f.maxStar) {
        actions.push(h('button', {
          type: 'button',
          class: 'll-act',
          disabled: busy || mat.stones < f.upgradeStones,
          text: `Đập sao (${f.upgradeStones} Đá · ${f.successRate}%)`,
          onclick: () => doAction('upgrade', { kind: activeTab, index: f.index, safe: false }),
        }));
        actions.push(h('button', {
          type: 'button',
          class: 'll-act safe',
          disabled: busy || mat.stones < f.upgradeStones || mat.charms < f.upgradeCharms,
          text: `An toàn (+${f.upgradeCharms} Bùa)`,
          onclick: () => doAction('upgrade', { kind: activeTab, index: f.index, safe: true }),
        }));
      } else {
        actions.push(h('span', { class: 'll-stars', text: 'ĐÃ ĐẠT TỐI ĐA 10★' }));
      }
      return h('div', { class: 'll-card' + (f.star >= f.maxStar ? ' max' : '') },
        h('div', { class: 'll-name', text: `${f.index + 1}. ${f.name}` }),
        h('div', { class: 'll-stars', text: starTxt }),
        h('div', { class: 'll-stats', text: statLine }),
        f.special ? h('div', { class: 'll-special', text: f.special }) : null,
        h('div', { class: 'll-actions' }, actions));
    }));
    bodyEl.replaceChildren(tabs, summary, grid);
  }

  function setOpen(next) {
    open = next;
    modal.classList.toggle('open', open);
    if (open) load();
  }

  function mount() {
    if (!document.body) return;
    document.head.append(style);
    document.body.append(modal);
    injectIntoCharPanel();
    let scheduled = false;
    const obs = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        injectIntoCharPanel();
      });
    });
    obs.observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
