// Original achieve/title packets, including S.HeadTitles (587).
const definitions=[
  {id:1,name:'Top 10 Đẳng Cấp',value:r=>r.level||1},
  {id:2,name:'Top 10 Tài Phú',value:r=>r.copper||0},
  // Admin-granted (server/scripts/make-vip.cjs sets role.vipTitle); not a ranking.
  {id:3,name:'Võ Lâm Chí Tôn',holders:r=>r.vipTitle===true},
];
// Who holds one title right now: flag-based ones read the role, rankings read the whole roster.
// `role.titlesGranted` is the admin override, so a ranking title can also be handed out by hand.
const holders=(d,all)=>{
  const own=d.holders
    ? [...all].filter(d.holders)
    : [...all].sort((a,b)=>d.value(b)-d.value(a)||a.id-b.id).slice(0,10);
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
    if(![570,571,572,576,577,578].includes(id))return false;
    refresh();const s=state(ws.role);
    if(id===570)send(ws,580,w=>{w.u32(20261123).u8(2).u16(0).u16(definitions.length);for(const d of definitions){w.i32(d.id).str(d.name).i32(0);for(let i=0;i<6;i++)w.i32(0);}});
    if(id===571||id===572)send(ws,581,w=>w.i32(0).i32(0).i32(0).f64(0).u16(0).u16(0));
    if(id===577){const title=b.readInt32BE(0);if(!owned(ws.role).some(d=>d.id===title)){send(ws,112,w=>w.u8(1).str('Bạn chưa sở hữu danh hiệu này.'));return true;}s.hidden=s.hidden.filter(id=>id!==title);if(!b[4])s.hidden.push(title);save();}
    if(id===578){s.showAll=b[0]===1;save();}
    if(id>=576){list(ws);for(const peer of clients)if(peer.role&&peer.ready&&peer.role.scene===ws.role.scene)heads(peer);}
    return true;
  }};
};
module.exports.definitions=definitions;
module.exports.holders=holders;
