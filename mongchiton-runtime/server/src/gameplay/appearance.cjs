// Original client: LOOK_REALM=52, thresholds from chunk-YK442HTZ; EntityLook=116.
const thresholds=[100,250,450,700,1000,1400,1900];
function realm(role){const total=Object.values(role.known||{}).reduce((sum,k)=>sum+(Number.isSafeInteger(k.level)&&k.level>0?k.level:0),0);return thresholds.filter(n=>total>=n).length}
function entries(role){const look=(role.look||[]).filter(e=>e.kind!==52&&e.kind!==7);const level=realm(role);if(level)look.push({kind:52,avatar:level});
// Local full-meridian aura uses the existing looping eid2882 effect asset.
if(role.meridian?.tier===1&&role.meridian?.hoThe&&role.meridian.process?.every((id,i)=>id===(i+1)*100+1)){const i=look.findIndex(e=>e.kind===6);if(i>=0)look.splice(i,1);look.push({kind:6,avatar:2882})}
const mount=require('./mounts.cjs').ridden(role);const mi=look.findIndex(e=>e.kind===2);if(mi>=0)look.splice(mi,1);if(mount)look.push({kind:2,avatar:require('./mounts.cjs').model({...mount,horseId:role.mounts.rideSkin||mount.horseId}).avatar});
// Reuse the shipped ground aura; a full-meridian aura already occupies this slot.
if(role.pveComboUntil>Date.now()&&!look.some(e=>e.kind===6))look.push({kind:6,avatar:2882});
const fighting=role.mounts?.list.find(m=>m.id===role.mounts.fightId);const fi=look.findIndex(e=>e.kind===30);if(fi>=0)look.splice(fi,1);if(fighting)look.push({kind:30,avatar:fighting.horseId});
const skinIndex=look.findIndex(e=>e.kind===56);if(skinIndex>=0)look.splice(skinIndex,1);if(fighting&&role.mounts.fightSkin)look.push({kind:56,avatar:role.mounts.fightSkin});
const langba=require('../movement/jump-appearance.cjs').flags(role);const li=look.findIndex(e=>e.kind===53);if(li>=0)look.splice(li,1);if(langba)look.push({kind:53,avatar:langba});
// Hoa Sơn Luận Kiếm: the client marks a sword carrier by looking for one of the four avatars in
// look kind 1 (chunk-IHQ6HGSG `_` = 1, read by main.js's carrier check `wC`). role.huashan.sword
// holds the sword type, 0 when empty.
const carried=role.huashan?.sword&&require('../../data/huashan.json').swords.find(s=>s.type===role.huashan.sword);
const wi=look.findIndex(e=>e.kind===1);if(wi>=0)look.splice(wi,1);if(carried)look.push({kind:1,avatar:carried.look});
// Worn gear whose model the client tables name (server/data/item-assets.json `look`, merged into
// the catalog by src/data/items.cjs) fills the look kind it draws in, unless something above already
// holds that kind. Gear without a known model leaves the look unchanged.
for(const e of gearLooks(role))if(!look.some(v=>v.kind===e.kind))look.push(e);
if(role.meditating)look.push({kind:7,avatar:1});
return look}
function gearLooks(role){const defs=gearDefs();return (role.inventory?.slots||[]).filter(it=>it.slot<100).map(it=>defs.get(it.id)).filter(d=>d?.look?.kind>0&&d.look.avatar>0).map(d=>({kind:d.look.kind,avatar:d.look.avatar}))}
let defsById=null;const gearDefs=()=>defsById??=new Map(require('./inventory.cjs').itemDefinitions.map(d=>[d.id,d]));
function write(w,role){const look=entries(role);w.u8(look.length);for(const e of look)w.u8(e.kind).i32(e.avatar);return w}
module.exports={realm,entries,write,gearLooks};
