const fs=require('node:fs/promises');
const {MysqlStore}=require('../src/database/mysql.cjs');
(async()=>{
  if(!process.env.MYSQL_URL || !process.env.BACKUP_STATE_FILE)throw Error('MYSQL_URL and BACKUP_STATE_FILE required');
  const store=MysqlStore.connect(process.env.MYSQL_URL);
  try {
    const snapshot=await store.load();
    const file=await fs.open(process.env.BACKUP_STATE_FILE,'wx',0o600);
    try{await file.writeFile(JSON.stringify(snapshot));await file.sync();}finally{await file.close();}
    console.log('Consistent MySQL state backup written; roles:',snapshot.roles.length);
  }finally{await store.close();}
})().catch(()=>{console.error('Backup failed; check database access and a new output path');process.exitCode=1;});
