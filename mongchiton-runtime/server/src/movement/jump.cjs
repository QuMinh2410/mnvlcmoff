// Evidence: main.js jump plugin. C819; S820 flight, 821 flags/PP, 822 PP, 823 refusal.
const {level}=require('../combat/skill-stats.cjs');
function duration(distancePixels,speed,second){const jf=(450*320*350-450*450*320)/350;const velocity=Math.max(450+jf/(speed-jf/450),1)*(second?1.5:1);return Math.round(Math.max(500,distancePixels/velocity*1000));}
class Jump {
  constructor({send,world,collision,stats,effects,save,now=Date.now,schedule=setTimeout,cancel=clearTimeout,speed=()=>150}){Object.assign(this,{send,world,collision,stats,effects,save,now,schedule,cancel,speed});this.flights=new Map();this.groundCommands=new Map();}
  pp(ws){const max=this.stats(ws.role).pp;ws.role.combat.pp=Math.max(0,Math.min(max,ws.role.combat.pp??max));return ws.role.combat.pp;}
  allowed(ws){return ws.ready&&!!this.collision?.maps?.has(ws.role.scene)&&this.effects.permits(ws.entity,'jump')&&(ws.role.combat.hp??this.stats(ws.role).hp)>0;}
  state(ws){this.send(ws,821,w=>w.u8((this.allowed(ws)?1:0)|(level(ws.role,58007)?2:0)).i32(this.pp(ws)).i32(this.stats(ws.role).pp));this.send(ws,2760,w=>require("./jump-appearance.cjs").writeState(w,ws.role,this.now()));}
  refuse(ws,reason){this.send(ws,823,w=>w.u8(reason));this.send(ws,107,w=>w.u32(ws.role.id).i16(ws.role.x).i16(ws.role.y).u8(0));}
  settle(ws){const f=this.flights.get(ws);if(f&&f.end<=this.now())this.land(ws,f);}
  flying(ws){this.settle(ws);return this.flights.has(ws);}
  land(ws,f){if(this.flights.get(ws)!==f)return;this.cancel(f.timer);this.flights.delete(ws);if(!ws.ready||!ws.entity||ws.role.scene!==f.scene){this.groundCommands.delete(ws);return;}ws.role.x=f.x;ws.role.y=f.y;this.world.move(ws.entity,f.x,f.y);this.save();
    const command=this.groundCommands.get(ws);this.groundCommands.delete(ws);
    if(command&&ws.emit){const frame=Buffer.alloc(6+command.body.length);frame.writeUInt16BE(frame.length);frame.writeInt32BE(command.id,2);command.body.copy(frame,6);ws.emit('message',frame,true);}
  }
  queueGround(ws,id,body){
    const f=this.flights.get(ws);
    // A client can finish prediction slightly before the server deadline. Keep
    // only its latest command rooted at the validated landing cell, never an
    // arbitrary origin or a transition sent while still high in the air.
    if(!f || f.end-this.now()>200 || ![3,10061].includes(id) || body.length<4)return false;
    if(body.readInt16BE(0)!==f.x || body.readInt16BE(2)!==f.y)return false;
    this.groundCommands.set(ws,{id,body:Buffer.from(body)});return true;
  }
  snapshot(peer,entity){const f=entity.peer&&this.flights.get(entity.peer);if(f&&f.end>this.now())this.flightPacket(peer,entity.id,f,Math.max(1,f.end-this.now()));}
  flightPacket(peer,id,f,ms=f.duration){this.send(peer,820,w=>w.u32(id).i16(f.sx).i16(f.sy).i16(f.x).i16(f.y).u8(f.second?2:1).u16(Math.min(65535,ms)));}
  handle(ws,b){
    if(b.length!==10)throw Error('jump length');this.settle(ws);
    if(!this.allowed(ws)){this.refuse(ws,1);return;}
    const r=ws.role,sx=b.readInt16BE(0),sy=b.readInt16BE(2),x=b.readInt16BE(4),y=b.readInt16BE(6),kind=b[8],old=this.flights.get(ws),second=kind===2;
    const progress=old?Math.max(0,Math.min(1,(this.now()-old.start)/old.duration)):0;
    const px=old?old.sx+(old.x-old.sx)*progress:r.x,py=old?old.sy+(old.y-old.sy)*progress:r.y;
    // Second jumps start at the client's current airborne tile, not the first
    // jump's origin. Allow two tiles for network latency and tile rounding.
    const validStart=old?Math.max(Math.abs(sx-px),Math.abs(sy-py))<=2:sx===r.x&&sy===r.y;
    if((kind!==1&&kind!==2)||b[9]!==0||!validStart||(!old&&second)||(old&&(!second||old.second||!level(r,58007)))){this.refuse(ws,1);return;}
    const grid=this.collision.maps.get(r.scene),distance=Math.hypot(x-sx,y-sy);
    if((distance<Math.SQRT2 && (distance!==0||second))||distance>(second?18:20)||grid.solid(x,y)){this.refuse(ws,2);return;}
    if(this.pp(ws)<20){this.refuse(ws,3);return;}
    if(old)this.cancel(old.timer);
    this.groundCommands.delete(ws);
    const ms=duration(Math.hypot(x-px,y-py)*25,this.speed(ws),second),f={sx,sy,x,y,scene:r.scene,second,start:this.now(),duration:ms,end:this.now()+ms};
    r.combat.pp-=20;this.flights.set(ws,f);f.timer=this.schedule(()=>this.land(ws,f),ms);f.timer?.unref?.();
    for(const peer of this.world.observers(ws.entity))this.flightPacket(peer,r.id,f);
    this.send(ws,822,w=>w.i32(this.pp(ws)).i32(this.stats(r).pp));this.save();
  }
  stop(ws){this.groundCommands.delete(ws);const f=this.flights.get(ws);if(f){this.cancel(f.timer);this.flights.delete(ws);}}
  close(){for(const ws of this.flights.keys())this.stop(ws);}
}
module.exports={Jump,duration};
