const points=require('../../../resolved-data/volamcm/monster-points.json');
const models=require('../../../resolved-data/volamcm/monster-models.json');
const world=new Map(require('../../../resolved-data/world.json').scenes.map(s=>[s.id,s]));
const observed=Object.values(require('../../../resolved-data/original-monsters.json').scenes).flat();
const catalog=require('../../../resolved-data/original-monster-spots.json').spots;
function levelOf(sceneId,point,peers){
 const known=observed.find(r=>r.cfgId===point.monsterId)||catalog.find(r=>r.monsterID===point.monsterId);
 if(known)return {level:known.level,levelSource:'captured'};
 const range=(world.get(sceneId)?.info?.monst||'').match(/(\d+)\s*-\s*(\d+)/);
 if(range){
  const sorted=[...peers].sort((a,b)=>models[a.monsterId].hp-models[b.monsterId].hp),index=sorted.indexOf(point);
  return {level:Math.round(+range[1]+(+range[2]-range[1])*index/Math.max(1,sorted.length-1)),levelSource:'map-range'};
 }
 // The static point/model tables do not include grades for every instance.
 // Zero omits a fabricated grade; capture a live spawn to supply it later.
 return {level:world.get(sceneId)?.levelLimit||0,levelSource:'map-entry'};
}
function packs(sceneId,grid,existing){
 const rows=(points[sceneId]||[]).filter(p=>Number.isInteger(p.monsterId)&&models[p.monsterId]?.avatarId>0&&models[p.monsterId].hp>0);
 const result=[];
 for(const point of rows){
  if(existing.some(r=>r.cfgId===point.monsterId))continue;
  const model=models[point.monsterId],count=model.type===2?1:4;
  let center;
  for(let radius=0;radius<=8&&!center;radius++)for(let y=point.gridY-radius;y<=point.gridY+radius&&!center;y++)for(let x=point.gridX-radius;x<=point.gridX+radius;x++)if(!grid.solid(x,y)){center={x,y};break;}
  if(!center)continue;
  const queue=[center],seen=new Set([`${center.x}:${center.y}`]);
  let added=0;
  for(let i=0;i<queue.length&&added<count;i++){
   const p=queue[i];
   if(![...existing,...result].some(r=>r.x===p.x&&r.y===p.y)){
    result.push({cfgId:point.monsterId,name:model.name,model:model.avatarId,maxHp:model.hp,...levelOf(sceneId,point,rows),...p,
     direction:0,placement:'reference-pack',modelSource:'play.volamcm.com',anchorX:point.gridX,anchorY:point.gridY});added++;
   }
   for(const[dx,dy]of [[0,1],[1,0],[0,-1],[-1,0]]){const x=p.x+dx,y=p.y+dy,key=`${x}:${y}`;if(!seen.has(key)&&Math.max(Math.abs(x-center.x),Math.abs(y-center.y))<=6&&grid.canStep(p.x,p.y,x,y)){seen.add(key);queue.push({x,y});}}
  }
 }
 return result;
}
module.exports={packs};
