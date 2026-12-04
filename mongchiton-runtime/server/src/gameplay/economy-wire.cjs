// Shared wire helpers for trade.cjs, mail.cjs and stall.cjs.

// Strict body reader: running past the end or leaving bytes over closes the socket (1002), the
// same as a validate() size mismatch.
function reader(b, start = 0, label = 'packet') {
  let p = start;
  const take = n => { if (p + n > b.length) throw Error(label + ' length'); const at = p; p += n; return at; };
  return {
    u8: () => b.readUInt8(take(1)), u16: () => b.readUInt16BE(take(2)), i16: () => b.readInt16BE(take(2)),
    i32: () => b.readInt32BE(take(4)), u32: () => b.readUInt32BE(take(4)), f64: () => b.readDoubleBE(take(8)),
    str: () => { const n = b.readUInt16BE(take(2)), at = take(n); return b.toString('utf8', at, at + n).normalize('NFC'); },
    end: () => { if (p !== b.length) throw Error(label + ' length'); },
  };
}

// One item record as the ItemStore reader `I` in src/chunk-LTSCT4IL.js parses it:
// i16 slot, i32 id, i32 count, u8 quality, u8 flags (bit 0 = khoá/bound), i32 dur, u8 innate,
// u8 stars[], u8 opts[], i32 durMax, u8 gems[], u8 cv, u8 cvVal, u8 ascend. inventory.writeItem
// writes the same layout but always sets the bound bit; trade and stall windows show the
// instance's real `bind` so a tradeable item does not wear a lock icon there.
function writeRecord(w, it, slot = it.slot) {
  return w.i16(slot).i32(it.id).i32(it.count || 1).u8(0).u8(it.bind ? 1 : 0).i32(it.dur || 0)
    .u8(0).u8(0).u8(0).i32(it.durMax || 0).u8(0).u8((it.cvType || 0) & 0x3f).u8(it.cvVal || 0).u8(0);
}

const itemName = id => require('./inventory.cjs').itemDefinitions.find(d => d.id === id)?.name || `Vật phẩm ${id}`;
const fold = s => String(s).normalize('NFC').toLocaleLowerCase('vi');

module.exports = { reader, writeRecord, itemName, fold };
