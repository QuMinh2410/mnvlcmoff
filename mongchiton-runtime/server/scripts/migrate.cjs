const fs = require('node:fs/promises');
const path = require('node:path');
const mysql = require('mysql2/promise');
(async () => {
  if (!process.env.MYSQL_URL) throw Error('MYSQL_URL required: select a dedicated staging database');
  const connection=await mysql.createConnection(process.env.MYSQL_URL);
  try {
    await connection.execute('CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(191) NOT NULL PRIMARY KEY, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB');
    const dir=path.join(__dirname,'../migrations');
    for(const name of (await fs.readdir(dir)).filter(n=>n.endsWith('.sql')).sort()) {
      const [rows]=await connection.execute('SELECT name FROM schema_migrations WHERE name = ?',[name]);
      if(rows.length) continue;
      for(const statement of (await fs.readFile(path.join(dir,name),'utf8')).split(';').filter(s=>s.trim())) await connection.query(statement);
      await connection.execute('INSERT INTO schema_migrations (name) VALUES (?)',[name]);
      console.log('Applied',name);
    }
  } finally {await connection.end();}
})().catch(()=>{console.error('Migration failed; check database access and schema');process.exitCode=1;});
