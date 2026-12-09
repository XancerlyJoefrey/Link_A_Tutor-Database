require('dotenv').config();
const fs=require('fs'),path=require('path'),mysql=require('mysql2/promise');
(async()=>{
 const c=await mysql.createConnection({host:process.env.DB_HOST||'localhost',port:+process.env.DB_PORT||3306,user:process.env.DB_USER||'root',password:process.env.DB_PASSWORD||'',multipleStatements:true,allowPublicKeyRetrieval:true});
 for(const f of ['schema.sql','seed.sql']){await c.query(fs.readFileSync(path.join(__dirname,'../database',f),'utf8'));console.log('Ran',f);}
 await c.end();console.log('Database ready.');
})().catch(e=>{console.error('Setup failed:',e.message);process.exit(1)});
