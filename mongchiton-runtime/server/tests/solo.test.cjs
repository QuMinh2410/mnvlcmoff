// Solo play (server/data/solo-rules.json, LOCAL): every activity that needs a second person can be
// started and finished by one, and the multi-player path still behaves the same when others are there.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {World}=require('../src/world/world.cjs');
const {Writer}=require('../src/network/codec.cjs');
const {CollisionMaps}=require('../src/map/collision.cjs');
const rules=require('../data/solo-rules.json');
const ROOT=path.resolve(__dirname,'../..');
const scenes=new Map(fs.readdirSync(path.join(ROOT,'resolved-data/scene')).map(f=>{const s=JSON.parse(fs.readFileSync(path.join(ROOT,'resolved-data/scene',f)));return [s.id,s];}));
const collision=new CollisionMaps(scenes,path.join(ROOT,'resolved-data/map'));
const body=fn=>{const w=new Writer();fn?.(w);return w.bytes();};
const soloFactory=require('../src/gameplay/solo.cjs');
const JADE=require('../../resolved-data/client-data/wedding.json').jades[0];

// In-process server like instances.test.cjs: real gameplay, world, scenes and terrain.
function harness({stand=false}={}){
 const packets=[],clients=new Set(),roleList=[];let next=300001;
 const send=(ws,id,fn)=>{const w=new Writer();fn(w);packets.push({ws,id,b:w.bytes()});};
 const world=new World({enter:(ws,e)=>{const w=new Writer();w.u16(1);e.write(w);packets.push({ws,id:103,b:w.bytes(),e});},leave:(ws,e)=>send(ws,104,w=>w.u16(1).u32(e.id))});
 const landing=id=>{const s=scenes.get(id),g=collision.maps.get(id);const o=s.npcs?.[0]||{x:Math.floor(s.w/2),y:Math.floor(s.h/2)};
  for(let r=0;r<=30;r++)for(let dx=-r;dx<=r;dx++)for(let dy=-r;dy<=r;dy++){const x=o.x+dx,y=o.y+dy;if(x>=0&&y>=0&&x<s.w&&y<s.h&&!g.solid(x,y))return {x,y};}};
  // transferScene() from app.cjs: leave the AOI, move, wait for C2.
 const transfer=(ws,scene)=>{if(ws.entity)world.remove(ws.entity);ws.entity=null;Object.assign(ws.role,{scene,...landing(scene)});ws.ready=false;return true;};
 const createRole=({account,name,party,head,sex})=>{const r={id:next++,name,party:party||1,head:head||10,sex:sex||0,body:158,level:1,scene:20001,x:85,y:92,account};roleList.push(r);return r;};
 const game=require('../src/gameplay/gameplay.cjs')({send,clients,world,collision,scenes,save:()=>{},roles:()=>roleList,transfer,createRole:stand?createRole:null});
 function ready(ws){const r=ws.role;ws.ready=true;game.dummy(ws);ws.entity={id:r.id,scene:r.scene,x:r.x,y:r.y,peer:ws,write:w=>w.u32(r.id)};world.add(ws.entity);}
 function player(name,{level=100,account=name,online=true}={}){
  const role={id:next++,name,account,level,party:1,head:10,sex:0,body:158,scene:20002,x:59,y:69,copper:10_000_000};
  game.init(role);roleList.push(role);
  if(!online)return {role};
  const ws={readyState:1,ready:false,role};clients.add(ws);ready(ws);return ws;
 }
 const settle=()=>{for(const ws of clients)if(!ws.ready&&ws.readyState===1)ready(ws);for(const ws of clients)game.tick(ws);};
 const of=(ws,id)=>packets.filter(p=>p.ws===ws&&p.id===id);
 const last=(ws,id)=>of(ws,id).at(-1);
 const text=(ws)=>of(ws,112).map(p=>p.b.toString('utf8')).join('\n');
 return {game,world,packets,clients,player,settle,of,last,text,roles:roleList,close(){game.effects.close();game.jump.close();}};
}
// S928 ResultPk, the client's Wi(reader,false).
function result(b){let o=0;const rows=[];for(let n=b[o++];n>0;n--){const l=b.readUInt16BE(o);const name=b.toString('utf8',o+2,o+2+l);o+=2+l;rows.push({name,team:b[o]});o+=1+4+4+4+1;}
 return {rows,yellow:b.readInt32BE(o),blue:b.readInt32BE(o+4),winner:b[o+8],mine:b[o+9]};}
const OPEN=new Date(2026,0,5,10,0,0);           // Liên Đấu is open 09:00-12:00

test('offline consent: own characters always, others only while alone, stand-ins always, and never someone online',()=>{
 const roleList=[{id:1,account:'x',name:'A'},{id:2,account:'x',name:'Alt'},{id:3,account:'y',name:'B'},{id:4,account:rules.standIns.account,name:'S'}];
 const a={ready:true,role:roleList[0]},clients=new Set([a]);
 const make=mode=>soloFactory({clients,roles:()=>roleList,save:()=>{},rules:{...rules,offlineConsent:mode}});
 let s=make('alone');
 assert.equal(s.consent(a,roleList[1]),true,'own other character');
 assert.equal(s.consent(a,roleList[2]),true,'someone else while alone');
 assert.equal(s.consent(a,roleList[3]),true,'stand-in');
 const b={ready:true,role:{id:9,account:'z',name:'Z'}};clients.add(b);
 assert.equal(s.consent(a,roleList[2]),false,'not while another human plays');
 assert.equal(s.consent(a,roleList[1]),true,'own character still answers');
 assert.equal(s.consent(a,b.role),false,'an online character answers for itself');
 assert.equal(make('same-account').consent(a,roleList[2]),false);
 assert.equal(make('always').consent(a,roleList[2]),true);
 assert.equal(make('off').consent(a,roleList[1]),false);
 assert.equal(make('off').consent(a,roleList[3]),true,'a stand-in has nobody else to ask');
});

test('Liên Đấu alone: a bot fills the seat, no ready check, the bot fights, and the match ends with a result and rewards',t=>{
 t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:OPEN});
 const h=harness();
 try{
  const a=h.player('Mot');
  h.game.handle(a,900,Buffer.from([1]));h.settle();
  assert.equal(h.last(a,921).b[0],1,'queued');
  t.mock.timers.tick(rules.arena.botWaitMs);h.settle();
  assert.equal(h.of(a,920).length,0,'a lone player gets no confirmation panel');
  assert.equal(h.last(a,937).b[0],5,'S937 warm-up');
  t.mock.timers.tick(5000);h.settle();h.settle();
  assert.equal(a.role.scene,20215);
  assert.equal(h.last(a,929).b[0],1,'yellow');
  // PK fixed on Tổ đội: C800 to Hòa bình is ignored and S810 answers (1, locked).
  h.game.handle(a,0x320,Buffer.from([0]));
  assert.equal(a.role.pkMode,1);assert.deepEqual([...h.last(a,0x32a).b],[1,1]);
  const bot=h.game.arena.bots()[0];
  assert.ok(bot&&bot.d,'one bot on the floor');
  assert.equal(bot.template,a.role,'nobody else saved: the bot mirrors the player');
  assert.equal(bot.role.name,'Mot (Bóng)');
  const seen=h.of(a,103).find(p=>p.e?.id===bot.d.id);
  assert.ok(seen,'the bot enters the AOI');assert.equal(seen.b[6],1,'drawn as a player (kind 1)');
  // S927 lists both sides; the bot shows as present.
  const pk=h.last(a,927).b;assert.equal(pk.readInt32BE(0),0);
  // The bot walks up and hits.
  a.role.combat.hp=300;const hp=a.role.combat.hp;
  for(let i=0;i<40&&a.role.combat.hp===hp;i++){t.mock.timers.tick(250);h.settle();}
  assert.ok(a.role.combat.hp<hp,'the bot lands blows');
  assert.ok(h.of(a,214).some(p=>p.b.readUInt32BE(0)===bot.d.id),'with the S214 attack animation');
  // The player knocks it down through the normal cast path.
  const d=bot.d;d.hp=1;a.role.combat.castUntil=0;a.role.combat.cooldowns={};
  a.role.x=d.x;a.role.y=d.y;h.world.move(a.entity,d.x,d.y);
  h.game.handle(a,6,body(w=>w.u32(d.id)));
  assert.equal(d.hp,0);
  assert.equal(h.game.arena.state(a.role).pending.prestige,2,'kill DV');
  // It stands up again after reviveSecs instead of the 5 s monster respawn.
  t.mock.timers.tick(rules.arena.reviveSecs*1000);h.settle();
  assert.equal(d.hp,d.maxHp);
  // Whistle.
  const before=h.game.arena.state(a.role).pending.prestige;
  t.mock.timers.tick(rules.arena.matchMs);h.settle();
  const res=result(h.last(a,928).b);
  assert.deepEqual(res.rows.map(r=>r.name).sort(),['Mot','Mot (Bóng)']);
  assert.equal(res.yellow,1);assert.equal(res.mine,1,'win');
  const st=h.game.arena.state(a.role);
  assert.equal(st.wins,1);assert.equal(st.runs,1);
  assert.ok(st.pending.prestige>=before+20,'win DV in the package');assert.ok(st.pending.exp>0,'arena minutes paid');
  assert.equal(h.world.instances.get(20215)?.entities.has(d.id)??false,false,'bot removed');
  // The ranking board counts it.
  h.game.arena.handle(a,905,Buffer.from([1]));assert.equal(h.last(a,932).b[1],1,'ranked first');
  // Claim and go home with PK unlocked.
  const exp=a.role.exp||0,lv=a.role.level;h.game.arena.handle(a,909,Buffer.alloc(0));
  assert.ok((a.role.exp||0)>exp||a.role.level>lv,'C909 pays out');
  h.game.arena.handle(a,904,Buffer.alloc(0));h.settle();
  assert.equal(a.role.scene,20002);assert.equal(a.role.pkMode,0);
  assert.equal(st.lockedUntil,0,'no lockout once decided');
 }finally{h.close();}
});

test('Liên Đấu: a bot that downs the player scores, and the player stands up in the arena',t=>{
 t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:OPEN});
 const h=harness();
 try{
  const a=h.player('Hai',{level:25});
  h.game.handle(a,900,Buffer.from([1]));h.settle();
  t.mock.timers.tick(rules.arena.botWaitMs);h.settle();t.mock.timers.tick(5000);h.settle();h.settle();
  a.role.combat.hp=1;
  for(let i=0;i<60&&a.role.combat.hp>0;i++){t.mock.timers.tick(250);h.settle();}
  assert.equal(a.role.combat.hp,0,'downed');
  assert.equal(h.last(a,0x32d)?.b.readUInt32BE(1),h.game.arena.bots()[0].d.id,'death notice names the bot');
  t.mock.timers.tick(rules.arena.reviveSecs*1000+250);h.settle();
  assert.ok(a.role.combat.hp>0,'revived');assert.equal(a.role.scene,20215,'in place, not in town');
  const info=h.last(a,927).b;let o=0;o+=4+1;const n=info[o++];for(let i=0;i<n;i++){o+=2+info.readUInt16BE(o)+4+4+1;}
  assert.equal(info.readInt32BE(o),1,'blue scored');
  // "Về thành" on the death prompt during a live match stands the player up in the arena, for free.
  a.role.combat.hp=1;
  for(let i=0;i<60&&a.role.combat.hp>0;i++){t.mock.timers.tick(250);h.settle();}
  h.game.handle(a,0x321,Buffer.from([1]));h.settle();
  assert.ok(a.role.combat.hp>0);assert.equal(a.role.scene,20215,'not sent to town mid-match');
  // Downed at the whistle: revived under the result panel instead of left behind a death prompt.
  a.role.combat.hp=1;
  for(let i=0;i<60&&a.role.combat.hp>0;i++){t.mock.timers.tick(250);h.settle();}
  t.mock.timers.tick(rules.arena.matchMs);h.settle();
  assert.ok(h.last(a,928),'result');assert.ok(a.role.combat.hp>0,'standing');
  h.game.handle(a,0x321,Buffer.from([1]));h.game.arena.handle(a,904,Buffer.alloc(0));h.settle();
  assert.equal(a.role.scene,20002);
 }finally{h.close();}
});

test('Liên Đấu with three humans: 2 vs 2 with one bot, the humans still confirm; six humans get no bots',t=>{
 t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:OPEN});
 const h=harness();
 try{
  const ps=['A','B','C'].map(n=>h.player(n));
  for(const p of ps)h.game.handle(p,900,Buffer.from([1]));h.settle();
  t.mock.timers.tick(rules.arena.botWaitMs);h.settle();
  const c=h.last(ps[0],920).b;assert.ok(c,'S920 to the humans');
  let o=1;o+=2+c.readUInt16BE(o);o+=4;o+=2+c.readUInt16BE(o);o+=2;assert.equal(c[o],4,'roster of four');
  for(const p of ps)h.game.arena.handle(p,901,Buffer.from([1,1]));
  t.mock.timers.tick(5000);h.settle();h.settle();
  assert.equal(h.game.arena.bots().length,1);
  for(const p of ps)assert.equal(p.role.scene,20215);
 }finally{h.close();}
 t.mock.timers.reset();t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:OPEN});
 const g=harness();
 try{
  const ps=['A','B','C','D','E','F'].map(n=>g.player(n));
  for(const p of ps)g.game.handle(p,900,Buffer.from([1]));g.settle();
  t.mock.timers.tick(rules.arena.botWaitMs);g.settle();
  for(const p of ps)g.game.arena.handle(p,901,Buffer.from([1,1]));
  t.mock.timers.tick(5000);g.settle();g.settle();
  assert.equal(g.game.arena.bots().length,0,'a full queue is a human 3 vs 3');
 }finally{g.close();}
});

test('the bot copies a saved character of similar level before mirroring the player',t=>{
 t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:OPEN});
 const h=harness();
 try{
  h.player('Xa',{level:30,online:false});const near=h.player('Gan',{level:98,online:false});
  const a=h.player('Ba');
  h.game.handle(a,900,Buffer.from([1]));h.settle();t.mock.timers.tick(rules.arena.botWaitMs);h.settle();
  t.mock.timers.tick(5000);h.settle();h.settle();
  assert.equal(h.game.arena.bots()[0].template,near.role);
  assert.equal(h.game.arena.bots()[0].role.name,'Gan (Bóng)');
 }finally{h.close();}
});

test('kết hôn alone: an offline character accepts the proposal, favour grows, divorce is agreed',t=>{
 t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:OPEN});
 const h=harness();
 try{
  const other=h.player('Nang',{online:false});other.role.sex=1;
  const a=h.player('Chang');
  // Friend by name (social C392): the offline character answers.
  h.game.handle(a,392,body(w=>w.u8(0).str('Nang')));
  assert.deepEqual(a.role.friends,[other.role.id]);assert.deepEqual(other.role.friends,[a.role.id]);
  // Cầu hôn from the friend menu: C880, then C885 with a carried jade.
  h.game.handle(a,880,body(w=>w.i32(other.role.id)));assert.ok(h.last(a,881),'S881 propose panel');
  h.game.inventory.grant(a.role,JADE.id,1);
  h.game.handle(a,885,body(w=>w.i32(other.role.id).i32(JADE.id)));
  assert.equal(h.game.wedding.state(a.role).spouse,other.role.id);
  assert.equal(h.game.wedding.state(other.role).spouse,a.role.id);
  assert.ok(h.last(a,888),'S888 success panel');
  assert.match(h.text(a),/đã nhận lời cầu hôn/);
  // Favour grows a minute at a time while you are online (LOCAL rate).
  t.mock.timers.tick(60000);h.settle();
  assert.equal(h.game.wedding.state(a.role).favor,rules.wedding.favorPerMinute);
  // Song Phi to where the spouse was saved.
  Object.assign(other.role,{scene:20001,x:85,y:92});
  h.game.handle(a,897,body(w=>w.i32(JADE.skill1)));
  assert.deepEqual([a.role.scene,a.role.x,a.role.y],[20001,85,92]);h.settle();
  // Divorce letter: the offline spouse agrees, no fee.
  const copper=a.role.copper;
  h.game.handle(a,895,body(w=>w.u8(0)));
  assert.equal(h.game.wedding.state(a.role).spouse,0);assert.equal(a.role.copper,copper);
  assert.equal(h.last(a,896).b[0],0,'S896 marriage ended');
 }finally{h.close();}
});

test('kết hôn with the other player online still goes through their own answer',t=>{
 t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:OPEN});
 const h=harness();
 try{
  const b=h.player('Nang');b.role.sex=1;const a=h.player('Chang');
  h.game.inventory.grant(a.role,JADE.id,1);
  h.game.handle(a,885,body(w=>w.i32(b.role.id).i32(JADE.id)));
  assert.equal(h.game.wedding.state(a.role).spouse,0,'not married yet');
  assert.ok(h.last(b,886),'S886 affirm to the other player');
  // Someone else's offline character cannot be married while another human plays.
  const c=h.player('Vang',{online:false});c.role.sex=1;h.game.inventory.grant(a.role,JADE.id,1);
  h.game.handle(a,885,body(w=>w.i32(c.role.id).i32(JADE.id)));
  assert.equal(h.game.wedding.state(a.role).spouse,0);assert.match(h.text(a),/không trực tuyến/);
 }finally{h.close();}
});

test('stand-ins: with no other character a partner joins the friend list and a master the Sư đồ candidates; both complete',t=>{
 t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:OPEN});
 const h=harness({stand:true});
 try{
  const a=h.player('Don',{level:40});
  h.game.wedding.login(a);h.game.mentor.login(a);
  const partner=h.roles.find(r=>r.name==='Tiểu Thanh'),master=h.roles.find(r=>r.name===rules.standIns.master.name);
  assert.ok(partner&&master,'created once');assert.equal(partner.sex,1,'opposite sex');
  assert.equal(partner.account,rules.standIns.account);
  assert.deepEqual(a.role.friends,[partner.id]);
  h.game.wedding.login(a);h.game.mentor.login(a);
  assert.equal(h.roles.filter(r=>r.account===rules.standIns.account).length,2,'not duplicated');
  // Marry the stand-in.
  h.game.inventory.grant(a.role,JADE.id,1);
  h.game.handle(a,885,body(w=>w.i32(partner.id).i32(JADE.id)));
  assert.equal(h.game.wedding.state(a.role).spouse,partner.id);
  // S890 Info renders the stand-in like any spouse.
  h.game.handle(a,889,Buffer.alloc(0));assert.equal(h.last(a,890).b[4],2);
  // Bái sư with the stand-in master: candidates (op 2 mode 0) list it, the request (op 3) binds.
  h.game.handle(a,878,body(w=>w.u8(2).u8(0).i32(1).u8(10)));
  const cand=h.last(a,879).b;assert.equal(cand[1],0);assert.ok(cand.includes(Buffer.from(master.name)),'listed');
  h.game.handle(a,878,body(w=>w.u8(3).u8(0).i32(master.id)));
  assert.equal(h.game.mentor.state(a.role).master,master.id);
  // The stand-in master hands out the daily tonic: the disciple can take it.
  h.game.handle(a,878,body(w=>w.u8(13)));
  assert.match(h.text(a),/Đã nhận Cường Thân Dược|Cường Thân Dược/);
  assert.equal(h.game.mentor.state(a.role).takeDay.length>0,true);
  // Stand-ins never become arena bots.
  h.game.handle(a,900,Buffer.from([1]));h.settle();t.mock.timers.tick(rules.arena.botWaitMs);h.settle();
  assert.equal(h.game.arena.bots()[0].template,a.role);
 }finally{h.close();}
});

test('no stand-ins when another character exists, and friend requests to an offline stranger wait while others play',()=>{
 const h=harness({stand:true});
 try{
  h.player('Khac',{online:false});const a=h.player('Don');
  h.game.wedding.login(a);h.game.mentor.login(a);
  assert.equal(h.roles.some(r=>r.account===rules.standIns.account),false);
  h.player('Ba');                                    // another human online
  h.game.handle(a,392,body(w=>w.u8(0).str('Khac')));
  assert.equal((a.role.friends||[]).length,0,'no answer on their behalf');
 }finally{h.close();}
});

test('sư đồ alone: an offline character accepts a bái sư request; an online one is asked',()=>{
 const h=harness();
 try{
  const m=h.player('Thay',{level:60,online:false});const a=h.player('Tro',{level:20});
  h.game.handle(a,878,body(w=>w.u8(3).u8(0).i32(m.role.id)));
  assert.equal(h.game.mentor.state(a.role).master,m.role.id);
  const b=h.player('Ban',{level:20});const online=h.player('Su',{level:60});
  h.game.handle(b,878,body(w=>w.u8(3).u8(0).i32(online.role.id)));
  assert.equal(h.game.mentor.state(b.role).master,0);
  assert.equal(h.of(online,879).at(-1).b[0],3,'S879 Ask to the online master');
 }finally{h.close();}
});

test('phó bản and Bang hội alone: entry needs no team, the run completes with rewards, a guild runs with one member',t=>{
 t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:OPEN});
 const h=harness();
 try{
  const a=h.player('Mot');const catalog=require('../data/instances.json');const def=catalog.dungeons.find(d=>d.floors[0]===20198);
  h.game.handle(a,651,body(w=>w.i32(catalog.npc.id).i32(def.floors[0]).u8(1).u8(0)));h.settle();
  assert.equal(a.role.scene,20198);assert.equal(h.of(a,671).length,0,'no ask panel');
  const exp=a.role.exp||0,level=a.role.level;
  for(const e of [...(h.world.instances.get(a.place.key)?.entities.values()||[])].filter(e=>e.actor)){
   const d=e.actor;a.role.combat.castUntil=0;a.role.combat.cooldowns={};d.hp=1;a.role.x=d.x;a.role.y=d.y;h.world.move(a.entity,d.x,d.y);h.game.handle(a,6,body(w=>w.u32(d.id)));
  }
  assert.equal(h.game.instances.runs.get(a.place.run).done,true);
  // Liên Đấu is not joined from inside a copy: the match would bring the player back to a scene with no copy.
  h.game.handle(a,900,Buffer.from([1]));assert.match(h.text(a),/rời phó bản/);
  assert.ok((a.role.exp||0)>exp||a.role.level>level,'reward');
  // Bang hội: found with one member, then the leader-only operations work alone.
  a.role.level=30;a.role.copper=2_000_000;a.role.inventory.slots.push({slot:129,id:1209,count:1});   // no catalog row for Bang Chủ Lệnh yet (see SOLO-PLAY.md)
  h.game.handle(a,1801,body(w=>w.str('MotBg').str('').str('Co').u8(1)));
  assert.equal(a.role.guildData?.members.length,1,h.text(a));
  h.game.handle(a,464,body(w=>w.str('Bang mot nguoi')));assert.equal(a.role.guildData.notice,'Bang mot nguoi');
  h.game.handle(a,467,body(w=>w.f64(10000)));assert.equal(a.role.guildData.copper,10000);
 }finally{h.close();}
});
