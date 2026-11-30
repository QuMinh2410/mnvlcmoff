const {test}=require('node:test'),assert=require('node:assert/strict');const {Grid}=require('../src/map/collision.cjs');
function bytes(){const b=Buffer.alloc(19);b.write('VMAP');b[4]=1;b.writeUInt16BE(3,6);b.writeUInt16BE(3,8);return b;}
test('VMAP collision matches client bit flags and forbids diagonals through corners',()=>{const b=bytes();b[11]=1;const g=new Grid(b);assert.equal(g.canStep(0,0,0,1),true);assert.equal(g.canStep(0,0,1,0),false);assert.equal(g.canStep(0,0,1,1),false);assert.equal(g.canStep(1,1,2,2),true);assert.equal(g.canStep(2,2,3,2),false);assert.equal(g.canStep(0,0,2,2),false);assert.equal(g.canStep(0,0,0,0),false);b[14]=4;assert.equal(new Grid(b).solid(1,1),false);assert.throws(()=>new Grid(b.subarray(0,15)));});
test('every configured scene has original terrain with matching dimensions and a walkable tile',()=>{
 const fs=require('node:fs'),{CollisionMaps}=require('../src/map/collision.cjs');
 const scenes=new Map(fs.readdirSync('resolved-data/scene').map(file=>{const s=JSON.parse(fs.readFileSync('resolved-data/scene/'+file));return [s.id,s];}));
 const collision=new CollisionMaps(scenes,'resolved-data/map');
 assert.equal(collision.maps.size,scenes.size);
 for(const [id,scene]of scenes){const grid=collision.maps.get(id);assert.equal(grid.w,scene.w,`width ${id}`);assert.equal(grid.h,scene.h,`height ${id}`);assert.ok([...grid.cells].some(flags=>(flags&1)===0),`walkable terrain ${id}`);}
});
