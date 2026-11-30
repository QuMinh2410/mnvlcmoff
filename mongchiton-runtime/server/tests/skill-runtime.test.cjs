const {test}=require('node:test'),assert=require('node:assert/strict');
const {Effects}=require('../src/combat/effects.cjs');const {SkillRuntime,rules}=require('../src/combat/skill-runtime.cjs');
const definitions=new Map(require('../data/skills.json').map(d=>[d.id,d]));
function setup(){let now=1000;const callbacks=[],packets=[],pulses=[];const effects=new Effects({world:{observers:()=>['a','b']},send:(p,id)=>packets.push({p,id}),now:()=>now,schedule:fn=>{callbacks.push(fn);return callbacks.length;},cancel:()=>{},onPulse:(target,e,elapsed)=>pulses.push(elapsed)});const runtime=new SkillRuntime({effects,definitions,now:()=>now,random:()=>0});return {effects,runtime,callbacks,packets,pulses,time:n=>now=n};}
test('all eight utility states apply, resistance prevents them, and cleanse grants immunity',()=>{
 const s=setup(),target={id:2,x:0,y:0},caster={id:1,party:1,combat:{},known:{}};
 try{for(const id of [52002,52003,52004,52005,53019,53021,53023,53025]){caster.known[id]={level:100};assert.equal(s.runtime.direct(caster,target,id),true);assert.ok(s.effects.has(target,id));}
 const resistant={id:3,x:0,y:0,peer:{role:{combat:{},known:{53014:{level:100}}}}};s.runtime.direct(caster,resistant,52002);assert.equal(s.effects.has(resistant,52002),false);
 s.effects.remove(target,52003);s.runtime.emit(caster,target,90001,{duration:1000});s.runtime.direct(caster,target,52003);assert.equal(s.effects.has(target,52003),false);
 }finally{s.effects.close();}
});
test('poison is one stream, prorates short duration, refresh cannot duplicate or lose elapsed damage',()=>{
 const s=setup(),target={id:2,x:0,y:0},caster={id:1,party:1,combat:{},known:{53012:{level:50}}};
 try{s.runtime.onHit(caster,target,definitions.get(51013));assert.ok(s.effects.has(target,53012));s.time(1500);s.runtime.onHit(caster,target,definitions.get(51013));assert.deepEqual(s.pulses,[500]);assert.equal(s.effects.timers.size,1);s.time(2000);s.callbacks[0]();assert.deepEqual(s.pulses,[500]);s.callbacks.at(-1)();assert.deepEqual(s.pulses,[500,500]);
 const e=s.effects.state(target)[53012];e.until=2100;s.time(2100);s.callbacks.at(-1)();assert.deepEqual(s.pulses,[500,500,100]);assert.equal(s.effects.has(target,53012),false);
 }finally{s.effects.close();}
});
test('blind and meridian suppression have real durations/cooldowns; extra strike never recurses',()=>{
 const s=setup(),target={id:2,x:0,y:0},caster={id:1,party:1,combat:{},known:{58003:{level:1},58004:{level:1},58006:{level:1}}};
 try{assert.equal(s.runtime.onHit(caster,target,definitions.get(51011)),true);assert.equal(s.effects.state(target)[58006].status,5);assert.ok(s.effects.has(target,58004));const old=s.effects.state(target)[58006];s.time(2000);s.runtime.onHit(caster,target,definitions.get(51011));assert.equal(s.effects.state(target)[58006],old);assert.equal(caster.combat.procs[58006],61000);s.time(9000);s.callbacks[0]();s.callbacks[1]();assert.equal(s.effects.has(target,58006),false);
 }finally{s.effects.close();}
});
test('critical and transfer validate resistance and eligible targets; rule set covers all definitions',()=>{
 const s=setup(),caster={party:1,known:{53008:{level:50}}};
 assert.equal(s.runtime.beforeHit(caster,{},definitions.get(51011)),2);
 assert.equal(s.runtime.beforeHit(caster,{peer:{role:{known:{53009:{level:50}}}}},definitions.get(51011)),1);
 assert.equal(s.runtime.redirect({known:{58005:{level:1}}},[],100),null);
 assert.equal(s.runtime.redirect({known:{58005:{level:1}}},[{validEnemy:true,distance:11,alive:true}],100),null);
 assert.equal(s.runtime.redirect({known:{58005:{level:1}}},[{validEnemy:true,distance:10,alive:true}],100).damage,100);
 assert.equal(rules.size,definitions.size);
});
test('silence and stamina seal only block their own action and expire normally',()=>{
 const s=setup(),target={id:2,x:0,y:0},caster={};
 try{s.runtime.emit(caster,target,52002);assert.equal(s.effects.permits(target,'cast'),false);assert.equal(s.effects.permits(target,'walk'),true);assert.equal(s.effects.permits(target,'jump'),true);
 s.runtime.emit(caster,target,52003);assert.equal(s.effects.permits(target,'jump'),false);s.time(4000);assert.equal(s.effects.permits(target,'cast'),true);assert.equal(s.effects.permits(target,'jump'),true);
 }finally{s.effects.close();}
});
