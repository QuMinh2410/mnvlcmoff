// Entities are grouped by a place key: the scene ID for shared scenes, or a private dungeon copy's
// key (entity.place, see gameplay/instances.cjs). Wire scene IDs stay unchanged; copies never mix.
class World {
  constructor({ cellSize = 32, radius = 2, enter, leave }) {
    this.cellSize = cellSize; this.radius = radius;
    this.enter = enter; this.leave = leave; this.instances = new Map();
  }
  instance(scene) {
    if (!this.instances.has(scene)) this.instances.set(scene, { entities: new Map(), cells: new Map() });
    return this.instances.get(scene);
  }
  key(entity) { return entity.place ?? entity.scene; }
  cell(x, y) { return [Math.floor(x / this.cellSize), Math.floor(y / this.cellSize)]; }
  nearby(scene, x, y) {
    const instance = this.instances.get(scene), result = new Set();
    if (!instance) return result;
    const [cx, cy] = this.cell(x,y);
    for (let dx = -this.radius; dx <= this.radius; dx++)
      for (let dy = -this.radius; dy <= this.radius; dy++)
        for (const entity of instance.cells.get(`${cx+dx}:${cy+dy}`) || []) result.add(entity);
    return result;
  }
  add(entity) {
    // A player's entity joins its socket's dungeon copy while it stands in that copy's scene.
    if (entity.place === undefined && entity.peer?.place && entity.peer.place.scene === entity.scene) entity.place = entity.peer.place.key;
    const instance = this.instance(this.key(entity));
    if (instance.entities.has(entity.id)) throw Error('Duplicate entity');
    const [x,y] = this.cell(entity.x,entity.y);
    entity.cell = `${x}:${y}`; entity.visible = new Set();
    instance.entities.set(entity.id,entity);
    if (!instance.cells.has(entity.cell)) instance.cells.set(entity.cell,new Set());
    instance.cells.get(entity.cell).add(entity);
    this.reconcile(entity);
  }
  show(observer, entity) {
    if (!observer.peer || observer === entity || observer.visible.has(entity)) return;
    // A private entity (quest-spawns.cjs) is shown to its one owner observer only; it is never added
    // to anyone else's visible set, so it stays out of their AOI, combat targets and observers().
    if (entity.private !== undefined && entity.private !== observer) return;
    observer.visible.add(entity);
    // Entities with their own packets (ground items: S250/S251) bring their own show/hide.
    if (entity.show) entity.show(observer.peer); else this.enter(observer.peer,entity);
  }
  hide(observer, entity) {
    if (!observer.peer || !observer.visible.delete(entity)) return;
    if (entity.hide) entity.hide(observer.peer); else this.leave(observer.peer,entity);
  }
  reconcile(entity) {
    const neighbors = this.nearby(this.key(entity),entity.x,entity.y);
    for (const old of [...entity.visible]) if (!neighbors.has(old)) this.hide(entity,old);
    // Visibility is symmetric in this grid; only former/new neighbors need touching.
    for (const old of entity.previousNeighbors || []) if (!neighbors.has(old)) this.hide(old,entity);
    for (const other of neighbors) { this.show(entity,other); this.show(other,entity); }
    entity.previousNeighbors = neighbors;
  }
  move(entity, x, y) {
    const instance = this.instance(this.key(entity)), [cx,cy] = this.cell(x,y), key = `${cx}:${cy}`;
    entity.x = x; entity.y = y;
    if (entity.cell !== key) {
      const old = instance.cells.get(entity.cell); old.delete(entity);
      if (!old.size) instance.cells.delete(entity.cell);
      if (!instance.cells.has(key)) instance.cells.set(key,new Set());
      instance.cells.get(key).add(entity); entity.cell = key;
    }
    this.reconcile(entity);
  }
  remove(entity) {
    const place = this.key(entity), instance = this.instances.get(place);
    if (!instance || instance.entities.get(entity.id) !== entity) return;
    // Current neighbors plus the cached set cover all viewers without a map scan.
    for (const other of this.nearby(place,entity.x,entity.y)) { this.hide(other,entity); this.hide(entity,other); }
    for (const other of entity.previousNeighbors || []) { this.hide(other,entity); this.hide(entity,other); }
    const cell = instance.cells.get(entity.cell); cell?.delete(entity);
    if (!cell?.size) instance.cells.delete(entity.cell);
    instance.entities.delete(entity.id);
    entity.visible.clear(); entity.previousNeighbors = new Set();
    if (!instance.entities.size) this.instances.delete(place);
  }
  observers(entity) {
    return [...this.nearby(this.key(entity),entity.x,entity.y)].filter(e => e.peer && (e === entity || e.visible.has(entity))).map(e => e.peer);
  }
}
module.exports = { World };
