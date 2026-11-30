// Original client ranking protocol (chunk-D2HUG73V).
const boards = [
  {id:6,name:'Đẳng cấp',column:'Cấp',value:r=>r.level||1},
  {id:7,name:'Tài phú',column:'Đồng',value:r=>r.copper||0},
];
module.exports = ({send,roles,clients,writeItem}) => {
  function ranked(type, self, scope=0) {
    const board=boards.find(b=>b.id===type);
    if(!board)return [];
    return roles().filter(r=>scope!==1||(r.level||1)===(self.level||1))
      .map(r=>({r,value:board.value(r)})).sort((a,b)=>b.value-a.value||a.r.id-b.r.id)
      .slice(0,65535).map((row,i)=>({...row,rank:i+1}));
  }
  return function handle(ws,id,b) {
    if(id<500||id>507)return false;
    const notice=text=>send(ws,112,w=>w.u8(1).str(text));
    if(id===500)send(ws,510,w=>{
      w.u32(1).u8(0).u32(1).u8(6).u8(boards.length);
      for(const board of boards)w.u8(board.id).u8(1).str(board.name).str(board.column)
        .str('Xếp theo '+board.column.toLowerCase()+', giảm dần.').str('Xếp hạng nhân vật cùng cấp.');
    });
    if(id===501){
      const type=b[0],scope=b[1],requested=b[2],seq=b[3],search=b.subarray(10).toString('utf8').toLocaleLowerCase('vi');
      const all=ranked(type,ws.role,scope),mine=all.find(row=>row.r.id===ws.role.id)?.rank||0;
      const filtered=all.filter(row=>row.r.name.toLocaleLowerCase('vi').includes(search));
      const pages=Math.max(1,Math.ceil(filtered.length/10));
      const page=Math.max(1,Math.min(requested,pages,255)),rows=filtered.slice((page-1)*10,page*10);
      send(ws,511,w=>{
        w.u8(type).u8(scope).i32(ws.role.level||1).u8(page).u8(seq).u32(1).u8(0).u8(Math.min(255,pages)).u16(mine).u8(rows.length);
        for(const row of rows)w.i32(row.r.id).str(row.r.name).f64(row.value).u16(row.rank).str('');
      });
    }
    if(id===502)send(ws,512,w=>{
      w.u8(boards.length);for(const board of boards){
        const rank=scope=>ranked(board.id,ws.role,scope).find(row=>row.r.id===ws.role.id)?.rank||0;
        w.u8(board.id).u16(rank(0)).u16(rank(1));
      }
    });
    if(id===503){
      const r=roles().find(r=>r.id===b.readInt32BE(0));
      if(!r){notice('Không tìm thấy nhân vật.');return true;}
      send(ws,513,w=>w.i32(r.id).u8([...clients].some(p=>p.role?.id===r.id)?1:0).i32(0).i32(0));
      const items=(r.inventory?.slots||[]).filter(it=>it.slot<100);
      send(ws,1780,w=>{w.i32(r.id).i32(r.body||158).u8(0).u8(items.length);for(const it of items)writeItem(w,it);w.u8(0);});
    }
    if(id===505)send(ws,515,w=>w.u32(1).u8(0).u16(0).u8(0));
    if(id===504||id===506)notice('Chức năng này chưa có trên server local.');
    return true;
  };
};
