const { test } = require('node:test');
const assert = require('node:assert/strict');
const { World } = require('../src/world/world.cjs');
test('AOI enter/leave, late join, shared monster, scene isolation and removal', () => {
  const events = [];
  const world = new World({cellSize:10,radius:1,enter:(p,e)=>events.push(['enter',p,e.id]),leave:(p,e)=>events.push(['leave',p,e.id])});
  const monster={id:500001,scene:1,x:10,y:10};
  const a={id:1,scene:1,x:10,y:10,peer:'a'}, b={id:2,scene:1,x:12,y:10,peer:'b'};
  world.add(monster);world.add(a);world.add(b);
  assert.deepEqual(new Set(world.observers(monster)),new Set(['a','b']));
  assert.equal(world.instance(1).entities.get(500001),monster);
  world.move(b,100,100);
  assert.deepEqual(world.observers(monster),['a']);
  assert.ok(events.some(e=>e.join()==='leave,a,2'));
  assert.ok(events.some(e=>e.join()==='leave,b,500001'));
  const c={id:3,scene:2,x:10,y:10,peer:'c'};world.add(c);
  assert.equal(world.observers(monster).includes('c'),false);
  world.move(b,12,10); assert.deepEqual(new Set(world.observers(monster)),new Set(['a','b']));
  events.length=0;world.remove(b);world.remove(b);
  assert.equal(events.filter(e=>e.join()==='leave,a,2').length,1);
  assert.throws(()=>world.add(monster));
  world.remove(c);assert.equal(world.instances.has(2),false);
});
test('a private entity is shown to its one owner observer only (quest-spawns.cjs)', () => {
  const events = [];
  const world = new World({cellSize:10,radius:1,enter:(p,e)=>events.push(['enter',p,e.id]),leave:(p,e)=>events.push(['leave',p,e.id])});
  const a={id:1,scene:1,x:10,y:10,peer:'a'}, b={id:2,scene:1,x:11,y:10,peer:'b'};
  world.add(a);world.add(b);
  const secret={id:9001,scene:1,x:10,y:10,private:a};  // private to observer a
  world.add(secret);
  // Only a sees the private entity; b never gets it in its visible set.
  assert.deepEqual(world.observers(secret),['a']);
  assert.equal(a.visible.has(secret),true);
  assert.equal(b.visible.has(secret),false);
  assert.ok(events.some(e=>e.join()==='enter,a,9001'));
  assert.ok(!events.some(e=>e.join()==='enter,b,9001'));
});
