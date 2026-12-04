# Reading the client chunks

The client under `client/cdn-mct.tepaylink.vn/h5/v/<build>/src/` is minified and string-obfuscated.
Packet ids, field names and wire layouts have to be read out of it rather than guessed — the data
fidelity rule in the README applies to the protocol too.

## Decoding a chunk's string table

Every chunk carries its own table. Identifiers appear as `b(0x327)`, where `b` is a decoder over an
array returned by `a()`, offset by a per-chunk base (`c = c - 0x1e7` in the example below). Both
functions are self-contained, so they can be lifted out and run:

```js
const fs = require('node:fs'), vm = require('node:vm');
const t = fs.readFileSync('src/m-binh-khi-OSM3ITLS.js', 'utf8');
// Takes one whole `function name(...) { ... }` by matching braces.
function grab(start) {
  let depth = 0;
  for (let j = t.indexOf('{', start); j < t.length; j++) {
    if (t[j] === '{') depth++;
    else if (t[j] === '}' && --depth === 0) return t.slice(start, j + 1);
  }
  throw Error('unbalanced');
}
const ctx = vm.createContext({});
vm.runInContext([grab(t.indexOf('function a(')), grab(t.indexOf('function b('))].join('\n'), ctx);
// Base is the subtraction in b(): `c = c - 0x1e7`.
for (let i = 0x1e7; i < 0x1e7 + 700; i++) {
  try { console.log('0x' + i.toString(16), JSON.stringify(ctx.b(i))); } catch {}
}
```

Some chunks also rotate the table with an IIFE ending in `}(a, 0x<checksum>))`. When present, run it
after the two functions; when the decode already yields readable strings, it is not needed.

## Where a system's pieces live

Chunks split by role, so a feature spans several:

- `m-<feature>-<hash>.js` is the panel. Decoding it yields the model's field names (`grade`,
  `mastery`, `upGoodsId`, `hiddenById`, ...) and the UI's own class names, but no packet ids.
- The shared `chunk-*.js` it imports holds the store and the message plumbing. Packet ids and body
  layouts are there.
- `art/program526/skin/ui.tse/` holds the matching art, and its names are a good index of which
  systems a build actually ships (`ui.anqi.*`, `ui.dongxiao.*`, `ui.zhanhun.*`).

Worked example, Binh khí: `m-binh-khi-OSM3ITLS.js` decodes to 412 strings naming the three
subsystems (`anqi`, `bow`, `xiao`) and their upgrade fields, which line up one-to-one with
`resolved-data/client-data/weapon.json`. Its packet layer is in `chunk-X7RXBXQZ.js`, which is the
next thing to decode before a server module can be written.

## Decrypted data tables

`server/scripts/client-data.cjs` decrypts the `.vres` tables into `resolved-data/client-data/`, with
`_index.json` recording which source file each came from. 27 tables are decoded today, including
`weapon.json` (Binh khí), `tuteng.json` (Đồ Đằng), `prestige.json` (Danh vọng), `mentor.json`
(Sư đồ), `wedding.json` (Kết hôn) and `arena.json` (Đấu trường). A table being decoded means the
balance data exists; it does not mean the protocol is known.
