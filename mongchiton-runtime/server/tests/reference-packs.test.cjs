const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {CollisionMaps}=require('../src/map/collision.cjs'),{spawns,allSpawns}=require('../src/gameplay/monsters.cjs');
const points=require('../../resolved-data/volamcm/monster-points.json'),models=require('../../resolved-data/volamcm/monster-models.json');
const scenes=new Map(fs.readdirSync('resolved-data/scene').map(f=>{const s=JSON.parse(fs.readFileSync('resolved-data/scene/'+f));return[s.id,s]}));
const collision=new CollisionMaps(scenes,'resolved-data/map');
test('every local map marker has a living monster or capturable horse pack with verified model, HP and walkable ground',()=>{
 let covered=0;
 for(const [id,markers]of Object.entries(points)){
  if(!scenes.has(+id))continue;covered++;
  const grid=collision.maps.get(+id),rows=allSpawns(+id,grid);
  for(const row of rows)if(require('../src/gameplay/wild-horses.cjs').horseId(+id,row.cfgId))assert.equal(spawns(+id,grid).some(r=>r.id===row.id),false,'wild horses are excluded from combat');
  assert.equal(new Set(rows.map(r=>r.id)).size,rows.length);
  for(const marker of markers){
   const pack=rows.filter(r=>r.cfgId===marker.monsterId);assert.ok(pack.length,`missing ${id}/${marker.monsterId}`);
   for(const row of pack){assert.equal(row.model,models[marker.monsterId].avatarId);assert.equal(grid.solid(row.x,row.y),false);}
  }
  for(const row of rows.filter(r=>r.placement==='reference-pack')){
   assert.equal(row.maxHp,models[row.cfgId].hp);
   assert.ok(Number.isInteger(row.level)&&row.level>=0&&row.level<=65535);
   assert.ok(Math.max(Math.abs(row.x-row.anchorX),Math.abs(row.y-row.anchorY))<=14,'pack stays near its original marker');
  }
 }
 assert.equal(covered,82);
});
test('Hoa Sơn uses the four original types and its known 92–98 level range',()=>{
 const rows=spawns(20015,collision.maps.get(20015));
 for(const [cfgId,level]of [[1810,92],[1820,94],[1830,96],[1840,98]]){
  const pack=rows.filter(r=>r.cfgId===cfgId);assert.equal(pack.length,4);assert.ok(pack.every(r=>r.level===level));
 }
 assert.equal(spawns(20028,collision.maps.get(20028)).length,0,'safe interiors do not receive generic packs');
});
