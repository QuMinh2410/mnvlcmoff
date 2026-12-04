const fs=require('node:fs'),path=require('node:path');
class Grid {
  constructor(bytes) {
    if(bytes.length<10||bytes.toString('ascii',0,4)!=='VMAP'||bytes[4]!==1)throw Error('Invalid VMAP header');
    this.w=bytes.readUInt16BE(6);this.h=bytes.readUInt16BE(8);
    if(!this.w||!this.h||bytes.length<10+this.w*this.h)throw Error('Invalid VMAP dimensions');
    this.cells=bytes.subarray(10,10+this.w*this.h);
  }
  solid(x,y){return !Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=this.w||y>=this.h||(this.cells[y*this.w+x]&1)!==0;}
  canStep(x,y,nx,ny){return Math.abs(nx-x)<=1&&Math.abs(ny-y)<=1&&(nx!==x||ny!==y)&&!this.solid(x,y)&&!this.solid(nx,ny)&&(nx===x||ny===y||(!this.solid(x,ny)&&!this.solid(nx,y)));}
}
class CollisionMaps {
  // directory is the base terrain dir (resolved-data/map). extraDirs are optional additive layers
  // (e.g. resolved-data/map-29ee050459b0); a scene's vmap is taken from the first dir that has it,
  // base first, so existing maps are never shadowed. With no extraDirs the behaviour is unchanged.
  constructor(scenes,directory,extraDirs=[]) {
    this.maps=new Map();const roots=[path.resolve(directory),...extraDirs.map(d=>path.resolve(d))];
    for(const [id,scene] of scenes){let grid=null;for(const root of roots){const file=path.resolve(root,scene.pathName+'.vmap');if(!file.startsWith(root+path.sep))throw Error('Invalid map path');if(!fs.existsSync(file))continue;grid=new Grid(fs.readFileSync(file));break;}if(!grid)continue;if(grid.w!==scene.w||grid.h!==scene.h)throw Error('Map dimensions mismatch: '+id);this.maps.set(id,grid);}
  }
  canStep(scene,x,y,nx,ny){return this.maps.get(scene)?.canStep(x,y,nx,ny)??false;}
}
module.exports={Grid,CollisionMaps};
