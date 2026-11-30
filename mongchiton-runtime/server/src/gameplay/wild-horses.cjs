// Original map monster configuration IDs differ from owned horse IDs.
const types={4000:12101,4010:12111,4050:12211,4090:12311};
function horseId(scene,cfgId){return scene===20030?types[cfgId]:undefined;}
module.exports={horseId};
