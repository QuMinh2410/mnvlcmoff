const spots = require('../../../resolved-data/original-monster-spots.json').spots;
const guards = new Set([2456, 2457]);
const original = require('../../../resolved-data/original-monsters.json');
const scenes = new Map(require('../../../resolved-data/world.json').scenes.map(s=>[s.id,s]));
const templates = Object.values(original.scenes).flat();
const referenceModels = require('../../../resolved-data/volamcm/monster-models.json');
function rewards(row) {
  return { ...row, exp: guards.has(row.cfgId) ? 0 : 35 + row.level * 15,
    copper: guards.has(row.cfgId) ? 0 : 10 + row.level * 5 };
}
// Find reachable ground from an entrance, avoiding portals and existing packs.
function ground(sceneId, grid) {
  const portals = scenes.get(sceneId)?.trans || [];
  const anchors=[...portals,...require('../../../resolved-data/scene/'+sceneId+'.json').npcs||[]];
  const origin = portals[0] || {x:Math.floor(grid.w/2),y:Math.floor(grid.h/2)};
  let start;
  for(let radius=0;radius<8&&!start;radius++)for(let y=origin.y-radius;y<=origin.y+radius&&!start;y++)for(let x=origin.x-radius;x<=origin.x+radius;x++)if(!grid.solid(x,y)){start={x,y};break;}
  if(!start)return [];
  const queue=[start],seen=new Set([start.y*grid.w+start.x]),result=[];
  for(let i=0;i<queue.length;i++){
    const p=queue[i];
    if(p.x>2&&p.y>2&&p.x<grid.w-3&&p.y<grid.h-3&&!anchors.some(t=>Math.max(Math.abs(t.x-p.x),Math.abs(t.y-p.y))<5))result.push(p);
    for(const [dx,dy]of [[0,1],[1,0],[0,-1],[-1,0]]){const x=p.x+dx,y=p.y+dy,key=y*grid.w+x;if(!seen.has(key)&&grid.canStep(p.x,p.y,x,y)){seen.add(key);queue.push({x,y});}}
  }
  return result;
}
function allSpawns(sceneId, grid) {
  if (!grid) return [];
  const seen = new Set(), counts = new Map(), result=[];
  const observed=original.scenes[sceneId] || [];
  observed.forEach((row,index)=>{
    if (!row.cfgId || !row.model || row.maxHp <= 0 || grid.solid(row.x, row.y)) return;
    const key = `${row.cfgId}:${row.x}:${row.y}`, count = counts.get(row.cfgId) || 0;
    const limit = spots.find(s => s.sceneID === sceneId && s.monsterID === row.cfgId)?.count;
    if (seen.has(key) || (limit !== undefined && count >= limit)) return;
    seen.add(key); counts.set(row.cfgId, count + 1);
    result.push(rewards({...row,id:10000000+sceneId*1000+result.length,placement:'observed'}));
  });
  let positions, cursor=0;
  for(const spot of spots.filter(s=>s.sceneID===sceneId)){
    // Membership/name/level/count come from the original training catalog;
    // models and HP must have been observed for the same original monster.
    let template=templates.find(r=>r.cfgId===spot.monsterID&&r.name===spot.monsterName&&r.level===spot.level&&r.model>0&&r.maxHp>0);
    const config=referenceModels[spot.monsterID];
    if(!template&&config?.name===spot.monsterName&&Number.isInteger(config.avatarId)&&config.avatarId>0&&config.hp>0)
      template={cfgId:spot.monsterID,name:config.name,level:spot.level,model:config.avatarId,maxHp:config.hp,direction:0,modelSource:'play.volamcm.com'};
    if(!template)continue;
    let missing=spot.count-(counts.get(spot.monsterID)||0);
    if(missing<=0)continue;
    positions ||= ground(sceneId,grid);
    // Spread candidates across the reachable component, not a single corner.
    let step=Math.max(1,Math.floor(positions.length/Math.max(1,spot.count)));
    const gcd=(a,b)=>b?gcd(b,a%b):a;
    while(positions.length&&gcd(step,positions.length)!==1)step++;
    for(let attempts=0;missing>0&&attempts<positions.length;attempts++){
      const p=positions[(cursor++*step)%positions.length];
      if(!p||result.some(r=>Math.max(Math.abs(r.x-p.x),Math.abs(r.y-p.y))<3))continue;
      result.push(rewards({...template,...p,id:10000000+sceneId*1000+result.length,placement:'local-walkable'}));
      missing--;
    }
  }
  for(const row of require('./reference-packs.cjs').packs(sceneId,grid,result))
    result.push(rewards({...row,id:10000000+sceneId*1000+result.length}));
  for(const row of require('./secret-chamber.cjs').spawns(sceneId,grid))
    result.push({...row,id:10000000+sceneId*1000+result.length});
  return result;
}
function spawns(sceneId,grid){return allSpawns(sceneId,grid).filter(row=>!require('./wild-horses.cjs').horseId(sceneId,row.cfgId));}
module.exports = { spawns, allSpawns };
// The local EXP/coin formula, shared with the borrowed dungeon floors (instances.cjs).
module.exports.rewards = rewards;
