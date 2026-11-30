const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Checkpoint } = require('../src/persistence/checkpoint.cjs');
test('serialized checkpoint catches concurrent dirty revisions and shutdown flush', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mct-save-'));
  let state={value:1}; const file=path.join(dir,'state.json');
  const save=new Checkpoint(file,()=>state,{intervalMs:60000});
  try {
    save.dirty();const first=save.flush();state={value:2};save.dirty();const second=save.flush();
    await Promise.all([first,second]);
    assert.deepEqual(JSON.parse(await fs.readFile(file)),{value:2});
    assert.equal(save.saved,save.revision);
    state={value:3};save.dirty();await save.close();
    assert.deepEqual(JSON.parse(await fs.readFile(file)),{value:3});
  } finally {clearInterval(save.timer);await fs.rm(dir,{recursive:true,force:true});}
});
test('failed saves retain dirty revision for recovery', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mct-failure-'));
  const file=path.join(dir,'blocked');await fs.mkdir(file);
  const save=new Checkpoint(file,()=>({a:1}),{intervalMs:60000});
  try {
    save.dirty();await assert.rejects(save.flush());assert.equal(save.saved,0);assert.ok(save.lastError);
    await fs.rm(file,{recursive:true});await save.flush();assert.equal(save.saved,1);assert.equal(save.lastError,null);
  } finally {clearInterval(save.timer);await fs.rm(dir,{recursive:true,force:true});}
});
