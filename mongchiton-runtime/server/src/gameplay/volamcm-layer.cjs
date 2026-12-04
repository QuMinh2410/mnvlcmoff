// Optional data layer built from play.volamcm.com with the operator's permission (docs/VOLAMCM-SOURCE.md).
// It lives in the git-ignored resolved-data/volamcm-licensed/ (VOLAMCM_LICENSED_DIR overrides it) and is
// absent on a fresh clone; every reader must work without it. Precedence everywhere: original data >
// newer Mộng Chí Tôn build > this layer.
const fs = require('node:fs');
const path = require('node:path');
const dir = () => path.resolve(process.env.VOLAMCM_LICENSED_DIR || path.join(__dirname, '../../../resolved-data/volamcm-licensed'));
// Parsed file, or null when the layer or the file is absent. A file that exists but does not parse
// is an error, so a broken extraction is noticed instead of silently ignored.
function read(name) {
  const file = path.join(dir(), name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}
module.exports = { dir, read };
