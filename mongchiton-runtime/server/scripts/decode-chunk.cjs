// Decodes one obfuscated client chunk's string table. See docs/CLIENT-CHUNKS.md.
// Usage: node decode-chunk.cjs <path-to-chunk.js> [count]
const fs = require('node:fs'), vm = require('node:vm');

const file = process.argv[2];
const count = Number(process.argv[3] || 1200);
const t = fs.readFileSync(file, 'utf8');

function grab(start) {
  if (start < 0) throw Error('function not found');
  let depth = 0;
  for (let j = t.indexOf('{', start); j < t.length; j++) {
    if (t[j] === '{') depth++;
    else if (t[j] === '}' && --depth === 0) return t.slice(start, j + 1);
  }
  throw Error('unbalanced');
}

// The decoder is `function <name>(c, d) { c = c - 0x<base>; ... }`; the table is its sibling.
const decoder = /function\s+([A-Za-z_$][\w$]*)\s*\(\s*(\w+)\s*,\s*(\w+)\s*\)\s*\{\s*\2\s*=\s*\2\s*-\s*(0x[0-9a-f]+)\s*;/.exec(t);
if (!decoder) { console.error('no decoder found in', file); process.exit(1); }
const [, decName, , , baseHex] = decoder;
const base = parseInt(baseHex, 16);

// The table function is the one the decoder calls to get its array (const or var, per chunk).
const tableName = (/(?:const|var|let)\s+\w+\s*=\s*([A-Za-z_$][\w$]*)\(\)/.exec(grab(t.indexOf('function ' + decName + '('))) || [])[1];
if (!tableName) { console.error('no table function found'); process.exit(1); }

const pieces = [grab(t.indexOf('function ' + tableName + '(')), grab(t.indexOf('function ' + decName + '('))];
// Optional rotation IIFE: `(function(x, y){ ... }(<table>, 0x<checksum>))`.
const rotate = new RegExp('\\(function\\([^)]*\\)\\{[\\s\\S]*?\\}\\(' + tableName + ',\\s*0x[0-9a-f]+\\)\\)').exec(t);

const ctx = vm.createContext({});
vm.runInContext(pieces.join('\n'), ctx);
if (rotate) { try { vm.runInContext(rotate[0], ctx); } catch { /* table already in order */ } }

const out = {};
for (let i = base; i < base + count; i++) {
  try { const s = ctx[decName](i); if (typeof s === 'string') out[i] = s; } catch { /* past the end */ }
}
console.error(`decoder=${decName} table=${tableName} base=${baseHex} rotate=${!!rotate} decoded=${Object.keys(out).length}`);
process.stdout.write(JSON.stringify(out, null, 1));
