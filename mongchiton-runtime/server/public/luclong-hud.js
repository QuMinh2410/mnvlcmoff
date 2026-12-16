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
      .cp-char .cp-body{position:relative!important}
      .ll-page{position:absolute!important;inset:0!important;z-index:25!important;width:100%!important;height:100%!important;box-sizing:border-box;padding:8px 10px;background:linear-gradient(180deg,#1b2829 0%,#121a1b 100%)!important;color:#e8dfc8;font:11px/1.35 system-ui,sans-serif;display:flex;flex-direction:column;gap:6px;overflow:hidden}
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
      .ll-hero{display:flex;align-items:center;gap:8px}
      .ll-ico-big{width:54px;height:54px;flex:0 0 54px;border:2px solid #c89b3c;border-radius:6px;background:radial-gradient(circle,#2b2012,#0d1214);object-fit:contain;box-shadow:0 0 10px rgba(255,200,80,.35)}
      .ll-ico-sm{width:18px;height:18px;border-radius:3px;border:1px solid #6b542c;vertical-align:middle;margin-right:4px;object-fit:cover}
      .ll-hero-body{flex:1;display:flex;flex-direction:column;gap:3px;min-width:0}
    `,
  });

  function iconImg(bigId, smallId, cls = 'll-ico-big', fallbackBig = 6140) {
    const img = h('img', { class: cls, alt: '' });
    const urls = [];
    if (bigId) urls.push(`/cdn/res/data/ico_big/ico${bigId}.png`);
    if (smallId) urls.push(`/cdn/res/data/ico_jpg/icon_${smallId}.jpg`);
    if (fallbackBig) urls.push(`/cdn/res/data/ico_big/ico${fallbackBig}.png`);
    let idx = 0;
    const next = () => {
      if (idx < urls.length) img.src = urls[idx++];
      else img.style.display = 'none';
    };
    img.addEventListener('error', next);
    next();
    return img;
  }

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

  async function extraApi(sys, act, payload) {
    const token = findToken();
    const res = await origFetch(`/api/extra/${sys}/${act}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, ...(payload || {}) }),
    });
    return res.json();
  }

  function renderExtraPage(sys, page, state, msg, reload) {
    if (!state) {
      page.replaceChildren(h('div', { class: 'll-msg', text: msg || 'Đang tải…' }));
      return;
    }
    const call = async (act, body) => {
      const r = await extraApi(sys, act, body);
      reload(r.data || state, r.message || r.error || '');
    };

    if (sys === 'thienphu') {
      const s = state.stats || {};
      const header = h('div', { class: 'll-banner' },
        h('div', { class: 'll-top' },
          h('span', { class: 'll-name', text: `Thiên Phú · Hệ hiện tại: ${state.curHeName}` }),
          h('span', { class: 'll-mats', text: `Miễn phí: ${state.freeDoan} · Đồng: ${fmt(state.copper)}` })),
        h('div', { class: 'll-totals' },
          h('span', { text: `Công +${fmt(s.atk)}` }),
          h('span', { text: `Thủ +${fmt(s.def)}` }),
          h('span', { text: `SL +${fmt(s.hp)}` }),
          h('span', { text: `Bạo/Né +${fmt(s.crit)}` })));
      const controls = h('div', { class: 'll-row' },
        h('button', { type: 'button', class: 'll-act', text: 'Đổi hệ đoán', onclick: () => call('refresh') }),
        h('button', { type: 'button', class: 'll-act safe', text: state.freeDoan > 0 ? 'Đoán Mệnh (Miễn phí)' : 'Đoán Mệnh (20k đồng)', onclick: () => call('guess') }),
        h('button', { type: 'button', class: 'll-act', disabled: !state.pending, text: 'Nhận Thiên Phú', onclick: () => call('claim') }));
      const list = h('div', { class: 'll-detail', style: 'overflow:auto' },
        h('div', { class: 'll-name', text: `Thiên Phú đã sở hữu (${(state.talents || []).length})` }),
        h('div', { class: 'll-row' }, (state.talents || []).length
          ? state.talents.map((t) => h('span', { class: 'll-bind on', text: `${t.heName} B${t.loai}${t.perm ? '★' : ''}` }))
          : h('span', { class: 'll-stats', text: 'Chưa có Thiên Phú nào. Bấm Đoán Mệnh rồi Nhận để kích hoạt!' })),
        h('div', { class: 'll-msg', text: msg || '' }));
      page.replaceChildren(header, controls, list);
      return;
    }

    if (sys === 'honhoan') {
      const s = state.stats || {};
      const header = h('div', { class: 'll-banner' },
        h('div', { class: 'll-top' },
          h('span', { class: 'll-name', text: `Hồn Hoàn · Cấp ${state.lv} / ${state.maxLevel}` }),
          h('span', { class: 'll-mats', text: `Hồn Đơn: ${state.materials.upgrade} · Đột Phá: ${state.materials.break} · Đồng: ${fmt(state.copper)}` })),
        h('div', { class: 'll-totals' },
          h('span', { text: `Công +${fmt(s.atk)}` }),
          h('span', { text: `Thủ +${fmt(s.def)}` }),
          h('span', { text: `SL +${fmt(s.hp)}` }),
          h('span', { text: `Bạo +${fmt(s.crit)}` }),
          h('span', { text: `Né +${fmt(s.dodge)}` })));
      const actions = h('div', { class: 'll-row' },
        !state.atGate
          ? h('button', { type: 'button', class: 'll-act', disabled: state.lv >= state.maxLevel, text: 'Nâng cấp Hồn Hoàn (+1)', onclick: () => call('up') })
          : [
              h('button', { type: 'button', class: 'll-act', text: `Đột Phá mốc ${state.lv} (60%)`, onclick: () => call('break', { guard: false }) }),
              h('button', { type: 'button', class: 'll-act safe', text: 'Đột Phá An Toàn (Giữ cấp)', onclick: () => call('break', { guard: true }) }),
            ]);
      const skillsRow = h('div', { class: 'll-detail' },
        h('div', { class: 'll-name', text: `Kỹ năng Hồn Vực (Đang chọn: ${state.pickedSkill || 'Chưa chọn'})` }),
        h('div', { class: 'll-row' }, (state.skills || []).map((sk, idx) => h('button', {
          type: 'button',
          class: 'll-bind' + (state.pickedSkill === sk.id ? ' on' : ''),
          disabled: !sk.unlocked,
          text: `Hồn Vực ${idx + 1} (Cấp ${sk.milestone})`,
          onclick: () => call('pick', { skill: sk.id }),
        }))),
        h('div', { class: 'll-stats', text: `Ô Hồn Cốt mở: ${(state.cells || []).filter((c) => c.open).length} / ${(state.cells || []).length}` }),
        h('div', { class: 'll-msg', text: msg || '' }));
      page.replaceChildren(header, actions, skillsRow);
      return;
    }

    if (sys === 'yuanpan') {
      const header = h('div', { class: 'll-banner' },
        h('div', { class: 'll-top' },
          h('span', { class: 'll-name', text: 'Bàn Quay May Mắn' }),
          h('span', { class: 'll-mats', text: `Tinh Thạch: ${state.tinhThach} · Ma Thạch: ${state.maThach} · Đồng: ${fmt(state.copper)}` })));
      const controls = h('div', { class: 'll-row' },
        h('button', { type: 'button', class: 'll-act safe', text: state.tinhThach > 0 ? 'Quay (1 Tinh Thạch)' : 'Quay (100k đồng)', onclick: () => call('spin', { mode: 0 }) }),
        state.waiting ? h('button', { type: 'button', class: 'll-act', text: 'Quay lại', onclick: () => call('spin', { mode: 1 }) }) : null,
        state.waiting ? h('button', { type: 'button', class: 'll-act safe', text: `Nhận thưởng ô #${state.o + 1}`, onclick: () => call('claim') }) : null);
      const grid = h('div', { class: 'll-detail', style: 'overflow:auto' },
        h('div', { class: 'll-row' }, (state.wheel || []).map((w) => h('span', {
          class: 'll-bind' + (state.waiting && state.o === w.index ? ' on' : ''),
          text: `#${w.index + 1} ${w.name}${w.owned ? ' ✓' : ''}`,
        }))),
        h('div', { class: 'll-msg', text: msg || '' }));
      page.replaceChildren(header, controls, grid);
      return;
    }

    if (sys === 'doiphai') {
      const header = h('div', { class: 'll-banner' },
        h('div', { class: 'll-top' },
          h('span', { class: 'll-name', text: `Đổi Môn Phái · Hiện tại: ${state.currentName}` }),
          h('span', { class: 'll-mats', text: `Bùa Đổi Phái: ${state.tokens} · Đồng: ${fmt(state.copper)}` })),
        h('div', { class: 'll-totals', text: 'Tự động chuyển đổi toàn bộ kỹ năng môn phái, giữ nguyên cấp & ô phím tắt.' }));
      const box = h('div', { class: 'll-detail' },
        h('div', { class: 'll-row' }, (state.parties || []).map((pt) => h('button', {
          type: 'button',
          class: pt.party === state.current ? 'll-act safe' : 'll-act',
          disabled: pt.party === state.current,
          text: pt.party === state.current ? `${pt.name} (Đang theo)` : `Đổi sang ${pt.name}`,
          onclick: () => call('change', { party: pt.party }),
        }))),
        h('div', { class: 'll-msg', text: msg || '' }));
      page.replaceChildren(header, box);
      return;
    }

    if (sys === 'martial') {
      const subs = [
        { key: 'jiuyang', label: 'Cửu Dương' },
        { key: 'bagua', label: 'Bát Quái' },
        { key: 'qihai', label: 'Khí Hải' },
        { key: 'lianti', label: 'Luyện Thể' },
        { key: 'lingzhen', label: 'Tứ Linh Trận' },
      ];
      const activeSub = page.dataset.martialSub || 'jiuyang';
      const setSub = (k) => { page.dataset.martialSub = k; renderExtraPage(sys, page, state, '', reload); };
      const tot = state.total || {};
      const header = h('div', { class: 'll-banner' },
        h('div', { class: 'll-top' },
          h('span', { class: 'll-name', text: 'Võ Học & Nội Công Thượng Thừa' }),
          h('span', { class: 'll-mats', text: `Đồng: ${fmt(state.copper)}` })),
        h('div', { class: 'll-totals' },
          h('span', { text: `Công +${fmt(tot.atk)}` }),
          h('span', { text: `Thủ +${fmt(tot.def)}` }),
          h('span', { text: `SL +${fmt(tot.hp)}` }),
          h('span', { text: `Bạo +${fmt(tot.crit)}` }),
          h('span', { text: `Né +${fmt(tot.dodge)}` })));
      const subBar = h('div', { class: 'll-row' }, subs.map((sb) => h('button', {
        type: 'button',
        class: 'll-bind' + (activeSub === sb.key ? ' on' : ''),
        text: sb.label,
        onclick: () => setSub(sb.key),
      })));

      const bodyBox = h('div', { class: 'll-detail', style: 'overflow:auto' });
      const martialIcons = { jiuyang: [6140, 6147], bagua: [5616, 5620], qihai: [3951, 3929], lianti: [4409, 4399], lingzhen: [13679, 13706] };
      const beastIcons = { 1: [13679, 13706], 2: [13688, 13715], 3: [17223, 17265], 4: [17216, 17258] };
      if (activeSub === 'jiuyang' || activeSub === 'bagua' || activeSub === 'lianti') {
        const info = state[activeSub];
        const titleMap = { jiuyang: 'Cửu Dương Thần Công', bagua: 'Bát Quái Chưởng', lianti: 'Luyện Thể' };
        const ps = (state.per && state.per[activeSub]) || {};
        const [bigI, smI] = martialIcons[activeSub];
        bodyBox.append(
          h('div', { class: 'll-hero' },
            iconImg(bigI, smI, 'll-ico-big', bigI),
            h('div', { class: 'll-hero-body' },
              h('div', { class: 'll-detail-head' },
                h('span', { class: 'll-name', text: `${titleMap[activeSub]} · Tầng ${info.level}/${info.max}${info.current ? ' — ' + info.current.name : ''}` }),
                h('div', { class: 'll-row' },
                  h('button', {
                    type: 'button', class: 'll-act', disabled: !info.next,
                    text: info.next ? `Nâng tầng (${fmt(info.next.costCopper)} đồng)` : 'Đã đạt tối đa',
                    onclick: () => call('up', { sub: activeSub }),
                  }),
                  info.next ? h('button', {
                    type: 'button', class: 'll-act safe',
                    text: 'Nâng nhanh',
                    onclick: () => call('max', { sub: activeSub }),
                  }) : null)),
              h('div', { class: 'll-stats', text: `Cộng hiện tại: Công +${fmt(ps.atk)} · Thủ +${fmt(ps.def)} · SL +${fmt(ps.hp)} · NL +${fmt(ps.mp)} · Bạo +${fmt(ps.crit)} · Né +${fmt(ps.dodge)}` }))),
          info.next ? h('div', { class: 'll-special', text: `Tầng kế (${info.next.name}): ${info.next.desc || ''}` }) : null,
          h('div', { class: 'll-row' }, (info.tiers || []).map((t) => h('span', {
            class: 'll-bind' + (info.level >= t.id ? ' on' : ''),
            text: `${t.id}. ${t.name}`,
          }))),
          h('div', { class: 'll-msg', text: msg || '' }));
      } else if (activeSub === 'qihai') {
        const ps = (state.per && state.per.qihai) || {};
        bodyBox.append(
          h('div', { class: 'll-hero' },
            iconImg(3951, 3929, 'll-ico-big', 3951),
            h('div', { class: 'll-hero-body' },
              h('div', { class: 'll-detail-head' },
                h('span', { class: 'll-name', text: `Khí Hải (8 Huyệt · Công +${fmt(ps.atk)} · Thủ +${fmt(ps.def)} · SL +${fmt(ps.hp)})` }),
                h('button', { type: 'button', class: 'll-act safe', text: 'Nâng nhanh tất cả', onclick: () => call('max', { sub: 'qihai' }) })))),
          h('div', { class: 'll-row' }, (state.qihai || []).map((q) => h('button', {
            type: 'button',
            class: 'll-bind' + (q.level >= q.max ? ' on' : ''),
            disabled: q.level >= q.max,
            text: `${q.name} (${q.level}/${q.max})${q.nextCost ? ' · ' + fmt(q.nextCost) : ' ✓'}`,
            onclick: () => call('up', { sub: 'qihai', id: q.id }),
          }))),
          h('div', { class: 'll-msg', text: msg || '' }));
      } else if (activeSub === 'lingzhen') {
        const ps = (state.per && state.per.lingzhen) || {};
        bodyBox.append(
          h('div', { class: 'll-detail-head' },
            h('span', { class: 'll-name', text: `Tứ Linh Trận (Công +${fmt(ps.atk)} · Thủ +${fmt(ps.def)} · SL +${fmt(ps.hp)})` }),
            h('button', { type: 'button', class: 'll-act safe', text: 'Nâng nhanh 4 Linh Thú', onclick: () => call('max', { sub: 'lingzhen' }) })),
          h('div', { class: 'll-row' }, (state.lingzhen || []).map((b) => {
            const [bigI, smI] = beastIcons[b.type] || [13679, 13706];
            return h('button', {
              type: 'button',
              class: 'll-bind' + (b.grade >= b.max ? ' on' : ''),
              disabled: b.grade >= b.max,
              onclick: () => call('up', { sub: 'lingzhen', id: b.type }),
            }, iconImg(bigI, smI, 'll-ico-sm', bigI), `${b.name} Bậc ${b.grade}/${b.max} (+${fmt(b.atk)} Công)${b.nextCost ? ' · ' + fmt(b.nextCost) : ' ✓'}`);
          })),
          h('div', { class: 'll-msg', text: msg || '' }));
      }
      page.replaceChildren(header, subBar, bodyBox);
      return;
    }

    if (sys === 'meiren') {
      const tot = state.total || {};
      const selId = Number(page.dataset.meirenId || state.active || (state.meirens?.[0]?.id || 1001));
      const cur = (state.meirens || []).find((m) => m.id === selId) || (state.meirens || [])[0];
      const header = h('div', { class: 'll-banner' },
        h('div', { class: 'll-top' },
          h('span', { class: 'll-name', text: `Mỹ Nhân (${state.ownedCount}/${state.totalCount}) · Xuất chiến: ${state.activeName}` }),
          h('span', { class: 'll-mats', text: `Đồng: ${fmt(state.copper)}` })),
        h('div', { class: 'll-totals' },
          h('span', { text: `Công +${fmt(tot.atk)}` }),
          h('span', { text: `Thủ +${fmt(tot.def)}` }),
          h('span', { text: `SL +${fmt(tot.hp)}` }),
          h('span', { text: `Bạo +${fmt(tot.crit)}` }),
          h('span', { text: `Né +${fmt(tot.dodge)}` })));
      const detail = cur ? h('div', { class: 'll-detail' },
        h('div', { class: 'll-hero' },
          iconImg(cur.iconBig, cur.icon, 'll-ico-big', 20261),
          h('div', { class: 'll-hero-body' },
            h('div', { class: 'll-detail-head' },
              h('span', { class: 'll-name', text: `${cur.name} [${cur.colorLabel}] ${cur.star > 0 ? '★' + cur.star + '/' + state.maxStar : '(Chưa chiêu mộ)'}${cur.isActive ? ' · Đang xuất chiến' : ''}` }),
              h('div', { class: 'll-row' },
                cur.star === 0
                  ? h('button', { type: 'button', class: 'll-act safe', text: `Chiêu mộ (${fmt(cur.nextCost)} đồng)`, onclick: () => call('recruit', { id: cur.id }) })
                  : [
                      h('button', { type: 'button', class: 'll-act', disabled: cur.star >= state.maxStar, text: cur.star >= state.maxStar ? 'Tối đa 10★' : `Thăng sao (${fmt(cur.nextCost)})`, onclick: () => call('star', { id: cur.id }) }),
                      cur.isActive
                        ? h('button', { type: 'button', class: 'll-act', text: 'Thu hồi', onclick: () => call('recall') })
                        : h('button', { type: 'button', class: 'll-act safe', text: 'Xuất chiến (+50%)', onclick: () => call('deploy', { id: cur.id }) }),
                    ],
                h('button', { type: 'button', class: 'll-act', text: 'Chiêu mộ nhanh', onclick: () => call('recruitAll') }))),
            h('div', { class: 'll-stats', text: `Chỉ số: Công +${fmt(cur.stats.atk)} · Thủ +${fmt(cur.stats.def)} · SL +${fmt(cur.stats.hp)} · Bạo +${fmt(cur.stats.crit)} · Né +${fmt(cur.stats.dodge)}` }))),
        cur.desc ? h('div', { class: 'll-special', text: cur.desc }) : null,
        h('div', { class: 'll-msg', text: msg || '' })) : null;
      const list = h('div', { class: 'll-detail', style: 'overflow:auto;flex:1' },
        h('div', { class: 'll-row' }, (state.meirens || []).map((m) => h('button', {
          type: 'button',
          class: 'll-bind' + (m.id === cur?.id ? ' on' : ''),
          text: `${m.name}${m.star > 0 ? ' ★' + m.star : ''}${m.isActive ? '⚔' : ''}`,
          onclick: () => { page.dataset.meirenId = String(m.id); renderExtraPage(sys, page, state, '', reload); },
        }))));
      page.replaceChildren(header, detail, list);
      return;
    }

    if (sys === 'realdragon') {
      const tot = state.total || {};
      const header = h('div', { class: 'll-banner' },
        h('div', { class: 'll-hero' },
          iconImg(5026, 5030, 'll-ico-big', 5026),
          h('div', { class: 'll-hero-body' },
            h('div', { class: 'll-top' },
              h('span', { class: 'll-name', text: `Kinh Mạch Chân Long · ${state.openedTotal}/${state.totalNodes} huyệt (${state.completedMeridians}/${state.totalMeridians} mạch)` }),
              h('span', { class: 'll-mats', text: `Đồng: ${fmt(state.copper)}` })),
            h('div', { class: 'll-totals' },
              h('span', { text: `Công +${fmt(tot.atk)}` }),
              h('span', { text: `Thủ +${fmt(tot.def)}` }),
              h('span', { text: `SL +${fmt(tot.hp)}` }),
              h('span', { text: `Bạo +${fmt(tot.crit)}` }),
              h('span', { text: `Võ Công +${fmt(tot.voCong)} tầng` })))));
      const controls = h('div', { class: 'll-row' },
        h('button', { type: 'button', class: 'll-act safe', text: 'Thông nhanh cả 8 mạch Chân Long', onclick: () => call('openAll') }));
      const list = h('div', { class: 'll-detail', style: 'overflow:auto;flex:1' },
        (state.meridians || []).map((m) => h('div', { class: 'll-detail-head', style: 'margin-bottom:6px' },
          h('span', { class: 'll-name', text: `${m.name}: ${m.opened}/${m.total} huyệt${m.completed ? ' ✓ (+500 tầng võ)' : (m.nextName ? ' · Kế: ' + m.nextName : '')}` }),
          h('div', { class: 'll-row' },
            h('button', { type: 'button', class: 'll-act', disabled: m.completed, text: m.completed ? 'Đã thông' : `Đả thông (${fmt(m.nextCost)})`, onclick: () => call('open', { id: m.id }) }),
            !m.completed ? h('button', { type: 'button', class: 'll-act safe', text: 'Thông mạch', onclick: () => call('openMeridian', { id: m.id }) }) : null))),
        h('div', { class: 'll-msg', text: msg || '' }));
      page.replaceChildren(header, controls, list);
      return;
    }

    if (sys === 'collection') {
      const sj = state.shouji || {};
      const ra = state.rankAwards || {};
      const activeSub = page.dataset.colSub || 'shouji';
      const setSub = (k) => { page.dataset.colSub = k; renderExtraPage(sys, page, state, '', reload); };
      const tot = sj.total || {};
      const header = h('div', { class: 'll-banner' },
        h('div', { class: 'll-top' },
          h('span', { class: 'll-name', text: `Sưu Tầm Đồ Cổ (${sj.completedCount || 0}/${sj.totalCount || 40} bộ) & Thưởng BXH (${ra.day || ''})` }),
          h('span', { class: 'll-mats', text: `Đồng: ${fmt(sj.copper)}` })),
        h('div', { class: 'll-totals' },
          h('span', { text: `Tiềm Năng +${fmt(tot.points)}` }),
          h('span', { text: `Công +${fmt(tot.atk)}` }),
          h('span', { text: `Thủ +${fmt(tot.def)}` }),
          h('span', { text: `SL +${fmt(tot.hp)}` })));
      const subBar = h('div', { class: 'll-row' },
        h('button', { type: 'button', class: 'll-bind' + (activeSub === 'shouji' ? ' on' : ''), text: 'Sưu Tầm 40 Bộ', onclick: () => setSub('shouji') }),
        h('button', { type: 'button', class: 'll-bind' + (activeSub === 'rank' ? ' on' : ''), text: 'Thưởng BXH Hàng Ngày', onclick: () => setSub('rank') }),
        activeSub === 'shouji' ? h('button', { type: 'button', class: 'll-act safe', text: 'Sưu tầm nhanh tất cả', onclick: () => call('completeAll') }) : null);
      const bodyBox = h('div', { class: 'll-detail', style: 'overflow:auto;flex:1' });
      if (activeSub === 'shouji') {
        bodyBox.append(
          ...(sj.sets || []).map((s) => h('div', { class: 'll-detail-head', style: 'margin-bottom:5px' },
            h('span', { class: 'll-name', text: `#${s.id} ${s.name} (Cấp ${s.grade}) · +${s.points} Tiềm Năng, +${fmt(s.atk)} Công${s.completed ? ' ✓' : ''}` }),
            h('div', { class: 'll-row' },
              !s.completed ? h('button', {
                type: 'button',
                class: s.readyByBag ? 'll-act safe' : 'll-act',
                text: s.readyByBag ? 'Nộp đồ cổ' : `Hoàn thành nhanh (${fmt(s.quickCopper)})`,
                onclick: () => call('complete', { id: s.id, quick: !s.readyByBag }),
              }) : h('span', { class: 'll-bind on', text: 'Đã xong' })))),
          h('div', { class: 'll-msg', text: msg || '' }));
      } else {
        bodyBox.append(
          ...(ra.boards || []).map((b) => h('div', { class: 'll-detail-head', style: 'margin-bottom:8px' },
            h('span', { class: 'll-name', text: `${b.label} · Hạng #${b.rank} (${b.tierLabel}) — +${fmt(b.copper)} đồng, +${fmt(b.exp)} EXP` }),
            h('button', {
              type: 'button',
              class: b.claimed ? 'll-bind on' : 'll-act safe',
              disabled: b.claimed,
              text: b.claimed ? 'Đã nhận hôm nay ✓' : 'Nhận thưởng',
              onclick: () => call('claimRank', { board: b.key }),
            }))),
          h('div', { class: 'll-msg', text: msg || '' }));
      }
      page.replaceChildren(header, subBar, bodyBox);
      return;
    }

    if (sys === 'chibang') {
      const s = state.stats || {};
      const header = h('div', { class: 'll-banner' },
        h('div', { class: 'll-hero' },
          iconImg(state.iconBig, state.icon, 'll-ico-big', 14066),
          h('div', { class: 'll-hero-body' },
            h('div', { class: 'll-top' },
              h('span', { class: 'll-name', text: `Vũ Dực · Bậc ${state.tier}/${state.maxTier}: ${state.name} (${state.branchName})` }),
              h('span', { class: 'll-mats', text: `Đồng: ${fmt(state.copper)}` })),
            h('div', { class: 'll-totals' },
              h('span', { text: `Công +${fmt(s.atk)}` }),
              h('span', { text: `Thủ +${fmt(s.def)}` }),
              h('span', { text: `SL +${fmt(s.hp)}` }),
              h('span', { text: `Bạo +${fmt(s.crit)}` }),
              h('span', { text: `Né +${fmt(s.dodge)}` })))));
      const branchRow = h('div', { class: 'll-row' },
        h('button', { type: 'button', class: 'll-bind' + (state.branch === 'angel' ? ' on' : ''), onclick: () => call('branch', { branch: 'angel' }) }, iconImg(14066, 14091, 'll-ico-sm', 14066), 'Thiên Sứ Vũ (+20% SL/Thủ/Né)'),
        h('button', { type: 'button', class: 'll-bind' + (state.branch === 'demon' ? ' on' : ''), onclick: () => call('branch', { branch: 'demon' }) }, iconImg(14064, 14089, 'll-ico-sm', 14064), 'Ác Ma Vũ (+20% Công/Bạo)'),
        h('button', { type: 'button', class: state.flying ? 'll-act safe' : 'll-act', disabled: state.tier <= 0, text: state.flying ? 'Phi Hành: BẬT' : 'Bật Phi Hành', onclick: () => call('fly') }));
      const actions = h('div', { class: 'll-detail' },
        h('div', { class: 'll-detail-head' },
          h('span', { class: 'll-name', text: state.nextName ? `Kế tiếp: ${state.nextName} · Chúc phúc ${state.bless}/${state.needBless}` : 'Vũ Dực đã đạt cảnh giới tối thượng (Bậc 8/8)!' }),
          h('div', { class: 'll-row' },
            state.nextName ? [
              h('button', { type: 'button', class: 'll-act', text: `Nâng Cánh (${fmt(state.nextCost)} đồng)`, onclick: () => call('up') }),
              h('button', { type: 'button', class: 'll-act safe', text: 'Nâng nhanh', onclick: () => call('max') }),
            ] : null)),
        h('div', { class: 'll-row' }, (state.tiers || []).map((t) => h('span', {
          class: 'll-bind' + (t.unlocked ? ' on' : ''),
          text: `B${t.tier}. ${t.name}`,
        }))),
        ...(state.skills || []).map((sk) => h('div', { class: sk.unlocked ? 'll-special' : 'll-stats', text: `${sk.unlocked ? '★ ' : '🔒 '}${sk.name}: ${sk.desc}` })),
        h('div', { class: 'll-msg', text: msg || '' }));
      page.replaceChildren(header, branchRow, actions);
      return;
    }

    if (sys === 'fabao') {
      const tot = state.total || {};
      const selId = Number(page.dataset.fabaoId || state.active || (state.items?.[0]?.id || 1));
      const cur = (state.items || []).find((x) => x.id === selId) || (state.items || [])[0];
      const header = h('div', { class: 'll-banner' },
        h('div', { class: 'll-top' },
          h('span', { class: 'll-name', text: `Pháp Bảo (${state.ownedCount}/${state.totalCount}) · Xuất chiến: ${state.activeName}` }),
          h('span', { class: 'll-mats', text: `Linh Lực: ${fmt(state.lingli)}/${fmt(state.maxLingli)} · Đồng: ${fmt(state.copper)}` })),
        h('div', { class: 'll-totals' },
          h('span', { text: `Công +${fmt(tot.atk)}` }),
          h('span', { text: `Thủ +${fmt(tot.def)}` }),
          h('span', { text: `SL +${fmt(tot.hp)}` }),
          h('span', { text: `Bạo +${fmt(tot.crit)}` }),
          h('span', { text: `Né +${fmt(tot.dodge)}` })));
      const lingliBar = h('div', { class: 'll-row' },
        h('button', { type: 'button', class: 'll-act safe', text: 'Nạp +50.000 Linh Lực (100k đồng)', onclick: () => call('charge', { amount: 50000 }) }),
        h('button', { type: 'button', class: 'll-act', text: 'Nạp +200.000 Linh Lực (400k đồng)', onclick: () => call('charge', { amount: 200000 }) }));
      const listBar = h('div', { class: 'll-row' }, (state.items || []).map((it) => h('button', {
        type: 'button',
        class: 'll-bind' + (it.id === cur?.id ? ' on' : ''),
        onclick: () => { page.dataset.fabaoId = String(it.id); renderExtraPage(sys, page, state, '', reload); },
      }, iconImg(it.iconBig, it.icon, 'll-ico-sm', 18779), `${it.name}${it.level > 0 ? ' C' + it.level : ''}${it.isActive ? '⚔' : ''}`)));
      const detail = cur ? h('div', { class: 'll-detail' },
        h('div', { class: 'll-hero' },
          iconImg(cur.iconBig, cur.icon, 'll-ico-big', 18779),
          h('div', { class: 'll-hero-body' },
            h('div', { class: 'll-detail-head' },
              h('span', { class: 'll-name', text: `${cur.name} ${cur.level > 0 ? '(Cấp ' + cur.level + '/' + state.maxLevel + ')' : '(Chưa kích hoạt)'}${cur.isActive ? ' · Đang xuất chiến' : ''}` }),
              h('div', { class: 'll-row' },
                cur.level === 0
                  ? h('button', { type: 'button', class: 'll-act safe', text: `Kích hoạt (${fmt(cur.nextCopper)} đồng)`, onclick: () => call('unlock', { id: cur.id }) })
                  : [
                      h('button', { type: 'button', class: 'll-act', disabled: cur.level >= state.maxLevel, text: cur.level >= state.maxLevel ? 'Tối đa Cấp 10' : `Tu luyện (${fmt(cur.nextLingli)} LL)`, onclick: () => call('up', { id: cur.id }) }),
                      cur.level < state.maxLevel ? h('button', { type: 'button', class: 'll-act safe', text: 'Tu luyện nhanh', onclick: () => call('max', { id: cur.id }) }) : null,
                      h('button', { type: 'button', class: 'll-act safe', disabled: cur.isActive, text: cur.isActive ? 'Đang xuất chiến' : 'Xuất chiến (+50%)', onclick: () => call('equip', { id: cur.id }) }),
                    ])),
            h('div', { class: 'll-stats', text: `Linh Lực Công +${fmt(cur.stats.atk)} · Canh Khí Thủ +${fmt(cur.stats.def)} · Nội Tức SL +${fmt(cur.stats.hp)} · Bạo +${fmt(cur.stats.crit)} · Né +${fmt(cur.stats.dodge)}` }))),
        h('div', { class: 'll-special', text: `★ ${cur.skillName}: ${cur.desc}` }),
        h('div', { class: 'll-msg', text: msg || '' })) : null;
      page.replaceChildren(header, lingliBar, listBar, detail);
    }
  }

  // Attach native custom tabs into .cp-char.
  function attachToCharPanel() {
    const win = document.querySelector('#ui .cp-char');
    if (!win) return;
    const menu = win.querySelector('.cp-menu');
    const body = win.querySelector('.cp-body');
    if (!menu || !body) return;
    if (menu.querySelector('.cp-menu-btn[data-key="luclong"]')) return;

    const customTabs = [
      { key: 'thienphu', label: 'Thiên phú' },
      { key: 'honhoan', label: 'Hồn hoàn' },
      { key: 'yuanpan', label: 'Bàn Quay' },
      { key: 'doiphai', label: 'Đổi phái' },
      { key: 'martial', label: 'Võ Học+' },
      { key: 'meiren', label: 'Mỹ Nhân' },
      { key: 'realdragon', label: 'Chân Long' },
      { key: 'collection', label: 'Đồ Cổ & BXH' },
      { key: 'chibang', label: 'Vũ Dực' },
      { key: 'fabao', label: 'Pháp Bảo' },
      { key: 'luclong', label: 'Lục Long' },
    ];
    const customPages = new Map();
    const customBtns = new Map();

    function hideAllCustom() {
      for (const p of customPages.values()) p.classList.add('hidden');
      for (const b of customBtns.values()) b.classList.remove('is-down');
    }

    function openCustom(key) {
      for (const p of body.querySelectorAll(':scope > .cp-page, :scope > [class*="-page"]')) {
        p.classList.add('hidden');
      }
      for (const b of menu.querySelectorAll('.cp-menu-btn')) {
        b.classList.remove('is-down');
      }
      const page = customPages.get(key);
      const btn = customBtns.get(key);
      if (!page || !btn) return;
      page.classList.remove('hidden');
      btn.classList.add('is-down');
      if (key === 'luclong') {
        pageEl = page;
        load();
      } else {
        const reload = (st, msg) => renderExtraPage(key, page, st, msg, reload);
        reload(null, 'Đang tải…');
        extraApi(key, 'state').then((r) => reload(r.data, r.error || '')).catch(() => reload(null, 'Lỗi kết nối.'));
      }
    }

    for (const t of customTabs) {
      const btn = h('button', { type: 'button', class: 'cp-menu-btn', 'data-key': t.key, text: t.label });
      const page = h('div', { class: 'cp-page ll-page hidden', 'data-ll-page': t.key });
      customBtns.set(t.key, btn);
      customPages.set(t.key, page);
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openCustom(t.key);
      });
      menu.appendChild(btn);
      body.appendChild(page);
    }
    pageEl = customPages.get('luclong');

    // Whenever any native sidebar button or top tab in .cp-char is clicked, hide our custom pages.
    win.addEventListener('click', (e) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('[data-ll-page]')) return;
      const btn = target.closest('.cp-menu-btn');
      if (btn && customBtns.has(btn.getAttribute('data-key'))) return;
      if (btn || target.closest('.cp-tab-btn') || target.closest('[data-tab]')) {
        hideAllCustom();
      }
    }, true);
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
