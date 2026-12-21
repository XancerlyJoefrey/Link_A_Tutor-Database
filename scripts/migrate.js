require('dotenv').config();
const mysql=require('mysql2/promise');
(async()=>{const db=process.env.DB_NAME||'link_a_tutor101';
 const c=await mysql.createConnection({host:process.env.DB_HOST||'localhost',port:+process.env.DB_PORT||3306,user:process.env.DB_USER||'root',password:process.env.DB_PASSWORD||'',database:db,allowPublicKeyRetrieval:true});
 const has=async(t,col)=>(await c.query('SELECT 1 FROM information_schema.columns WHERE table_schema=? AND table_name=? AND column_name=?',[db,t,col]))[0].length>0;
 if(!await has('user','EmailVerified')){await c.query('ALTER TABLE `user` ADD COLUMN EmailVerified TINYINT(1) NOT NULL DEFAULT 0, ADD COLUMN VerifyToken VARCHAR(64) NULL');await c.query('UPDATE `user` SET EmailVerified=1');console.log('Added email verification (existing users marked verified).')}
 if(!await has('tutoring_session','MinSeats')){await c.query('ALTER TABLE tutoring_session ADD COLUMN MinSeats INT NOT NULL DEFAULT 1, ADD COLUMN MaxSeats INT NULL, ADD CONSTRAINT chk_session_seats CHECK (MinSeats>=1 AND (MaxSeats IS NULL OR MaxSeats>=MinSeats))');console.log('Added min/max students to sessions.')}
 if(!await has('tutoring_session','Description')){await c.query('ALTER TABLE tutoring_session ADD COLUMN Description TEXT NULL, ADD COLUMN Objectives TEXT NULL, ADD COLUMN Requirements TEXT NULL');await c.query("UPDATE tutoring_session SET Description=CONCAT('Join this ',LOWER(SessionType),' session for clear, practical help with the topic. Bring your questions and any materials you are working on.'),Objectives='Understand the key concepts\nPractice with guided examples\nGet answers to your specific questions'");console.log('Added session descriptions (sample text filled in for existing sessions).')}
 await c.end();console.log('Migration complete.');
})().catch(e=>{console.error('Migration failed:',e.message);process.exit(1)});
