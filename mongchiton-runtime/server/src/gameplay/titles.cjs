// Original achieve/title packets, including S.HeadTitles (587).
//
// The client keeps no title list of its own: packet 580 sends every name as a string, so the title
// catalog is entirely server-side. There is nothing to recover from the capture, which is why
// "Võ Lâm Chí Tôn" was already a local title. Everything below is therefore local, like the EXP and
// respawn curves, and is grouped by how a character comes to hold it:
//
//   value   — a Top 10 ranking recomputed from the live roster every sync
//   earned  — derived from role state the server already tracks, so it unlocks by playing
//   (none)  — handed out by an operator only
//
// Any title can also be handed over by hand: `role.titlesGranted` is unioned in below, so the admin
// panel can grant a ranking or earned title outright without the character qualifying.
const meridianDone=r=>r.meridian?.tier===1&&r.meridian?.hoThe===true
  &&r.meridian.process?.every((id,i)=>id===(i+1)*100+1);
const definitions=[
  {id:1,name:'Top 10 Đẳng Cấp',value:r=>r.level||1},
  {id:2,name:'Top 10 Tài Phú',value:r=>r.copper||0},
  // `role.vipTitle` predates the rest and is what make-vip.cjs and the VIP package set.
  {id:3,name:'Võ Lâm Chí Tôn',flag:'vipTitle'},
  // Earned from state the server already keeps, so these unlock by playing.
  {id:4,name:'Kinh Mạch Đại Thành',earned:meridianDone},
  {id:5,name:'Võ Học Tông Sư',earned:r=>require('./appearance.cjs').realm(r)>=7},
  {id:6,name:'Thần Kỵ',earned:r=>(r.mounts?.list||[]).some(m=>m.grade>=100&&m.quality>=3)},
  {id:7,name:'Bang Chủ',earned:r=>r.guildData?.members?.some(m=>m.id===r.id&&m.rank===1)===true},
  {id:8,name:'Thần Tiên Quyến Lữ',earned:r=>!!r.wedding?.spouse},
  {id:9,name:'Độc Cô Cầu Bại',earned:r=>(r.dugu?.learned||[]).length>=9},
  // Operator-only.
  {id:10,name:'Nhất Đại Tông Sư'},
  {id:11,name:'Thiên Hạ Đệ Nhất'},
  {id:12,name:'Hiệp Khách Hành'},
  {id:13,name:'Lão Ngoan Đồng'},
  {id:14,name:'Minh Chủ Võ Lâm'},
];
// Who holds one title right now. A thrown error inside an `earned` predicate must not take the sync
// loop down, because those read optional role state written by modules that may not be wired yet.
const safe=(fn,r)=>{try{return fn(r)===true;}catch{return false;}};
const holders=(d,all)=>{
  const own=d.value
    ? [...all].sort((a,b)=>d.value(b)-d.value(a)||a.id-b.id).slice(0,10)
    : d.flag ? [...all].filter(r=>r[d.flag]===true)
    : d.earned ? [...all].filter(r=>safe(d.earned,r))
    : [];
  return new Set([...own,...[...all].filter(r=>r.titlesGranted?.includes(d.id))].map(r=>r.id));
};
module.exports=({send,roles,clients,save})=>{
  let winners=new Map();
  const snapshots=new WeakMap();
  function refresh(){
    winners=new Map(definitions.map(d=>[d.id,holders(d,roles())]));
  }
  function state(r){return r.titles ||= {showAll:true,hidden:[]};}
  function owned(r){return definitions.filter(d=>winners.get(d.id).has(r.id));}
  function visible(r){const s=state(r);return s.showAll?owned(r).filter(d=>!s.hidden.includes(d.id)).map(d=>d.id):[];}
  function list(ws){const s=state(ws.role);send(ws,586,w=>{w.u8(s.showAll?1:0).u16(definitions.length);for(const d of definitions)w.i32(d.id).u8(winners.get(d.id).has(ws.role.id)?1:0).u8(!s.hidden.includes(d.id)?1:0).i32(0);});}
  function heads(ws){const rows=roles().filter(r=>r.scene===ws.role.scene);send(ws,587,w=>{w.u16(rows.length);for(const r of rows){const ids=visible(r);w.u32(r.id).i32(0).str('').u8(ids.length);for(const id of ids)w.i32(id);}});}
  function sync(){
    refresh();
    for(const ws of clients)if(ws.role&&ws.ready){
      const fingerprint=JSON.stringify([definitions.map(d=>[...winners.get(d.id)]),state(ws.role),roles().filter(r=>r.scene===ws.role.scene).map(r=>[r.id,visible(r)])]);
      if(snapshots.get(ws)!==fingerprint){snapshots.set(ws,fingerprint);list(ws);heads(ws);}
    }
  }
  refresh();
  return {sync,ready(ws){refresh();heads(ws);},handle(ws,id,b){
    // 570 Catalog (S580) and 571 Info (S581) are the SHARED achievement+title packets of the unified
    // "Thành tựu và danh hiệu" panel; they are now owned by gameplay/achievements.cjs, which writes the
    // full catalog (its achievement rows PLUS the title rows from these definitions) and the real
    // per-player info. This module keeps the pure title opcodes: UseTitle 572, TitleList 576 (S586),
    // TitleToggle 577, TitleToggleAll 578, HeadTitles (S587).
    if(![572,576,577,578].includes(id))return false;
    refresh();const s=state(ws.role);
    if(id===577){const title=b.readInt32BE(0);if(!owned(ws.role).some(d=>d.id===title)){send(ws,112,w=>w.u8(1).str('Bạn chưa sở hữu danh hiệu này.'));return true;}s.hidden=s.hidden.filter(id=>id!==title);if(!b[4])s.hidden.push(title);save();}
    if(id===578){s.showAll=b[0]===1;save();}
    if(id>=576){list(ws);for(const peer of clients)if(peer.role&&peer.ready&&peer.role.scene===ws.role.scene&&(peer.entity?.place??peer.role.scene)===(ws.entity?.place??ws.role.scene))heads(peer);}
    return true;
  }};
};
module.exports.definitions=definitions;
module.exports.holders=holders;
