// Client flags: 1 timer, 2 overhead icon, 4 personal buff bar.
const personalBuffs = new Set([52008,52009,58001,58002,6003,90001]);
function displayFlags(e) {
  return (e.itemBuff || personalBuffs.has(e.id)) ? ((e.flags??1)|5)&~2 : (e.flags??1)|7;
}
// Wire schemas: main.js buff handlers 610/611/612/613; chunk-FYVAJ226.js reader ct.
class Effects {
  constructor({send,world,now=Date.now,schedule=setTimeout,cancel=clearTimeout,onPulse=()=>{},onChange=()=>{}}) {
    Object.assign(this,{send,world,now,schedule,cancel,onPulse,onChange});this.timers=new Map();
  }
  state(entity) {
    if(entity.peer){entity.peer.role.combat ||= {};return entity.peer.role.combat.effects ||= {};}
    return entity.effects ||= {};
  }
  write(w,e) {
    return w.i32(e.id).i32(e.icon).i32(e.effect||0).u8(displayFlags(e)).u8(e.status).u8(0)
      .f64(Math.max(0,e.until-this.now())).f64(e.duration).f64(0);
  }
  text(peer,e) {this.send(peer,613,w=>w.u8(1).i32(e.id).i32(e.icon).str(e.name).str(e.desc));}
  snapshot(peer,entity) {
    const effects=Object.values(this.state(entity)).filter(e=>e.until>this.now());
    if(!effects.length)return;
    for(const e of effects)this.text(peer,e);
    this.send(peer,610,w=>{w.u16(1).u32(entity.id).u8(effects.length);for(const e of effects)this.write(w,e);});
  }
  permits(entity,action) {
    if(this.blocked(entity))return false;
    if(action==="cast"&&this.has(entity,52002))return false;
    if(action==="jump"&&this.has(entity,52003))return false;
    return true;
  }
  blocked(entity) {return entity && Object.values(this.state(entity)).some(e=>e.until>this.now()&&(e.status===1||e.status===4));}
  has(entity,id) { return !!entity && (this.state(entity)[id]?.until || 0)>this.now(); }
  remove(entity,id) {
    const e=this.state(entity)[id]; if(!e)return; this.clearTimer(e); delete this.state(entity)[id];
    for(const peer of this.world.observers(entity))this.send(peer,612,w=>w.u32(entity.id).i32(id).u8(0));
    this.onChange(entity);
  }
  pulse(entity,e) {
    if(!e.tickMs)return; const at=Math.min(this.now(),e.until), elapsed=at-e.pulsedAt;
    if(elapsed>0){e.pulsedAt=at;this.onPulse(entity,e,elapsed);}
  }
  apply(entity,{id,icon,name,desc,duration,status=1,...meta}) {
    if(!Number.isFinite(duration)||duration<=0)return;
    const effects=this.state(entity),previous=effects[id];
    if(previous){this.pulse(entity,previous);this.clearTimer(previous);}
    if(entity.actor && entity.actor.hp<=0)return;
    const e={...meta,id,icon,name,desc,duration,status,until:this.now()+duration,pulsedAt:this.now()};effects[id]=e;
    for(const peer of this.world.observers(entity)){
      this.text(peer,e);this.send(peer,611,w=>{w.u32(entity.id);this.write(w,e);});
      if(status===1||status===4)this.send(peer,106,w=>w.u32(entity.id).i16(entity.x).i16(entity.y).u8(0));
    }
    this.arm(entity,e);
    this.onChange(entity);
    return e;
  }
  arm(entity,e) {
    this.clearTimer(e);
    const timer=this.schedule(()=>{
      this.timers.delete(e);
      if(this.state(entity)[e.id]!==e)return;
      this.pulse(entity,e);
      if(this.state(entity)[e.id]!==e)return;
      if(e.until>this.now()){this.arm(entity,e);return;}
      this.remove(entity,e.id);
    },Math.max(1,Math.min(e.until-this.now(),e.tickMs || Infinity)));timer?.unref?.();this.timers.set(e,timer);
  }
  clearTimer(e){if(this.timers.has(e)){this.cancel(this.timers.get(e));this.timers.delete(e);}}
  restore(entity){for(const e of Object.values(this.state(entity)))if(e.until>this.now()){ e.pulsedAt=this.now();this.arm(entity,e); }else delete this.state(entity)[e.id];}
  clear(entity){for(const e of Object.values(this.state(entity))){this.clearTimer(e);delete this.state(entity)[e.id];for(const peer of this.world.observers(entity))this.send(peer,612,w=>w.u32(entity.id).i32(e.id).u8(0));}}
  close(){for(const timer of this.timers.values())this.cancel(timer);this.timers.clear();}
}
function acupoint({caster,target,skill,definitions,random=Math.random}) {
  // Owner-approved reconstruction: base 0%; +2 percentage points and +20ms per level.
  if(!skill||skill.party!==caster.party||skill.mode!==1||skill.showOrder!==2)return;
  const {level:skillLevel}=require('./skill-stats.cjs');
  const level=skillLevel(caster,53010);
  if(!Number.isSafeInteger(level)||level<=0)return;
  const resistance=skillLevel(target.peer?.role||{},53011);
  const chance=Math.min(1,Math.max(0,(level-resistance)*0.02));
  if(chance<=0||random()>=chance)return;
  const definition=definitions.get(53010);
  return {id:53010,icon:definition.icon,name:definition.name,desc:definition.desc,status:1,duration:Math.min(3000,level*20)};
}
module.exports={Effects,acupoint,displayFlags};
