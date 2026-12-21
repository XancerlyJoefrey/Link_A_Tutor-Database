require('dotenv').config();
const express=require('express'),mysql=require('mysql2/promise'),crypto=require('crypto');
const db=mysql.createPool({host:process.env.DB_HOST||'localhost',port:+process.env.DB_PORT||3306,user:process.env.DB_USER||'root',password:process.env.DB_PASSWORD||'',database:process.env.DB_NAME||'link_a_tutor101',dateStrings:true,decimalNumbers:true,allowPublicKeyRetrieval:true});
const app=express();app.use(express.json());app.use(express.static(__dirname+'/public'));
const sessions=new Map(),FEE=0.10,BASE=process.env.BASE_URL||'http://localhost:'+(process.env.PORT||3000);
const q=async(s,p=[])=>(await db.query(s,p))[0];
const fail=(m,s=400)=>{throw Object.assign(new Error(m),{status:s})};
const tx=async f=>{const c=await db.getConnection();try{await c.beginTransaction();const r=await f(c);await c.commit();return r}catch(e){await c.rollback();throw e}finally{c.release()}};
const h=f=>(req,res)=>f(req,res).catch(e=>{const m=e.status?e.message:e.code==='ER_DUP_ENTRY'?'That record already exists.':e.code==='ER_ROW_IS_REFERENCED_2'?'Record is in use and cannot be removed.':e.code==='ECONNREFUSED'?'Cannot reach MySQL. Check .env.':e.message;res.status(e.status||500).json({error:m})});
const auth=(...roles)=>(req,res,next)=>{const t=(req.headers.cookie||'').match(/lat=([a-f0-9]+)/);const u=t&&sessions.get(t[1]);if(!u)return res.status(401).json({error:'Please log in.'});if(roles.length&&!roles.includes(u.role))return res.status(403).json({error:'Not allowed for your role.'});req.user=u;next()};
const SQL_SESSION=`SELECT s.*,u.Name AS Tutor,sub.SubjectName,t.HourlyRate,t.MaxStudents,IF(s.SessionType='One-on-One',1,COALESCE(s.MaxSeats,t.MaxStudents)) AS Cap,ROUND(t.HourlyRate*TIME_TO_SEC(TIMEDIFF(s.EndTime,s.StartTime))/3600,2) AS Price,(SELECT COUNT(*) FROM booking b WHERE b.SessionID=s.SessionID AND b.Status IN('Pending','Confirmed','Completed')) AS Taken FROM tutoring_session s JOIN tutor t ON t.UserID=s.TutorID JOIN \`user\` u ON u.UserID=t.UserID JOIN subject sub ON sub.SubjectID=s.SubjectID`;
const cap=s=>s.Cap;
async function refresh(c,id){const [[s]]=await c.query(SQL_SESSION+' WHERE s.SessionID=?',[id]);if(s&&['Open','Full'].includes(s.Status))await c.query('UPDATE tutoring_session SET Status=? WHERE SessionID=?',[s.Taken>=cap(s)?'Full':'Open',id])}
const today=()=>new Date().toISOString().slice(0,10);
const needV=async id=>{const[u]=await q('SELECT EmailVerified v FROM `user` WHERE UserID=?',[id]);if(!u||!u.v)fail('Please verify your email first.',403)};
app.use(['/api/sessions','/api/tutors','/api/rankings','/api/bookings'],auth(),(req,res,next)=>{if(req.user.role!=='Student'||(req.originalUrl.startsWith('/api/bookings')&&req.method!=='POST'))return next();needV(req.user.id).then(()=>next(),e=>res.status(e.status||500).json({error:e.message}))});

app.post('/api/login',h(async(req,res)=>{const{email,password}=req.body;const [u]=await q('SELECT UserID,Name,Role,EmailVerified FROM `user` WHERE Email=? AND Password=SHA2(?,256)',[email,password||'']);if(!u)fail('Wrong email or password.',401);
 if(u.Role==='Student'){const [s]=await q('SELECT Status FROM student WHERE UserID=?',[u.UserID]);if(!s||s.Status!=='Active')fail('This student account is inactive.',403)}
 const t=crypto.randomBytes(24).toString('hex');sessions.set(t,{id:u.UserID,name:u.Name,role:u.Role});res.setHeader('Set-Cookie',`lat=${t}; HttpOnly; SameSite=Lax; Path=/`);res.json({id:u.UserID,name:u.Name,role:u.Role,verified:!!u.EmailVerified})}));
app.post('/api/logout',(req,res)=>{const t=(req.headers.cookie||'').match(/lat=([a-f0-9]+)/);if(t)sessions.delete(t[1]);res.json({ok:1})});
app.get('/api/me',auth(),h(async(req,res)=>{const[u]=await q('SELECT EmailVerified v FROM `user` WHERE UserID=?',[req.user.id]);res.json({...req.user,verified:!!u.v})}));
app.post('/api/register',h(async(req,res)=>{const{name,email,password,role,qualification,rate,max}=req.body;
 if(!name||!email||!password||password.length<8)fail('Name, email and a password of 8+ characters are required.');
 if(!['Student','Tutor'].includes(role))fail('Choose Student or Tutor.');
 await tx(async c=>{const [r]=await c.query('INSERT INTO `user`(Name,Email,Password,Role) VALUES(?,?,SHA2(?,256),?)',[name,email,password,role]);
  if(role==='Student'){await c.query("INSERT INTO student VALUES(?, 'Active')",[r.insertId]);const tok=crypto.randomBytes(20).toString('hex');await c.query('UPDATE `user` SET VerifyToken=? WHERE UserID=?',[tok,r.insertId]);console.log('VERIFY LINK for '+email+': '+BASE+'/api/verify?token='+tok)}
  else{if(!qualification||!(rate>0)||!(max>=1))fail('Tutors need qualification, hourly rate and max students.');await c.query("INSERT INTO tutor VALUES(?,?,?,?,'Inactive')",[r.insertId,qualification,rate,max])}});
 res.json({ok:1,message:role==='Tutor'?'Registered. An administrator must activate your tutor account.':'Registered. Log in, then verify your email to browse sessions.'})}));

app.get('/api/subjects',auth(),h(async(req,res)=>res.json(await q('SELECT * FROM subject ORDER BY SubjectName'))));
app.post('/api/subjects',auth('Administrator'),h(async(req,res)=>{if(!req.body.name?.trim())fail('Subject name required.');await q('INSERT INTO subject(SubjectName) VALUES(?)',[req.body.name.trim()]);res.json({ok:1})}));

app.get('/api/sessions',auth(),h(async(req,res)=>{const u=req.user;let w='',p=[];
 if(u.role==='Student')w="WHERE s.Status IN('Open','Full')";if(u.role==='Tutor'){w='WHERE s.TutorID=?';p=[u.id]}
 res.json(await q(SQL_SESSION+` ${w} ORDER BY s.SessionDate,s.StartTime`,p))}));
app.post('/api/sessions',auth('Tutor'),h(async(req,res)=>{const{subjectId,date,start,end,type,description,objectives,requirements}=req.body;
 const [t]=await q('SELECT Status,MaxStudents FROM tutor WHERE UserID=?',[req.user.id]);if(t.Status!=='Active')fail('Your tutor account is not active yet.',403);
 if(!subjectId||!date||!start||!end)fail('Fill in all fields.');if(!description||description.trim().length<20)fail('Add a description of at least 20 characters.');if(end<=start)fail('End time must be after start time.');
 let mn=+req.body.minSeats||1,mx=+req.body.maxSeats||t.MaxStudents;if(type==='One-on-One'){mn=1;mx=1}if(mn<1||mx<mn)fail('Max students must be at least the minimum.');if(mx>t.MaxStudents)fail('Max students cannot exceed your profile limit ('+t.MaxStudents+').');
 await tx(async c=>{await c.query('INSERT IGNORE INTO tutoring_subject(TutorID,SubjectID) VALUES(?,?)',[req.user.id,subjectId]);
  await c.query("INSERT INTO tutoring_session(TutorID,SubjectID,SessionDate,StartTime,EndTime,SessionType,Status,MinSeats,MaxSeats,Description,Objectives,Requirements) VALUES(?,?,?,?,?,?, 'Open',?,?,?,?,?)",[req.user.id,subjectId,date,start,end,type,mn,mx,description.trim().slice(0,3000),(objectives||'').trim().slice(0,1500)||null,(requirements||'').trim().slice(0,1500)||null])});res.json({ok:1})}));
const ownSession=async(req)=>{const [s]=await q('SELECT * FROM tutoring_session WHERE SessionID=?',[req.params.id]);if(!s)fail('Session not found.',404);if(req.user.role==='Tutor'&&s.TutorID!==req.user.id)fail('Not your session.',403);return s};
app.post('/api/sessions/:id/complete',auth('Tutor','Administrator'),h(async(req,res)=>{const s=await ownSession(req);if(!['Open','Full'].includes(s.Status))fail('Session is already '+s.Status+'.');
 await tx(async c=>{const [[cn]]=await c.query("SELECT COUNT(*) n FROM booking WHERE SessionID=? AND Status='Confirmed'",[s.SessionID]);if(cn.n<(s.MinSeats||1))fail('Needs at least '+s.MinSeats+' confirmed student(s) to complete. Cancel the session instead.');await c.query("UPDATE booking SET Status='Completed' WHERE SessionID=? AND Status='Confirmed'",[s.SessionID]);await c.query("UPDATE tutoring_session SET Status='Completed' WHERE SessionID=?",[s.SessionID])});res.json({ok:1})}));
app.post('/api/sessions/:id/cancel',auth('Tutor','Administrator'),h(async(req,res)=>{const s=await ownSession(req);if(!['Open','Full'].includes(s.Status))fail('Session is already '+s.Status+'.');
 await tx(async c=>{await c.query("UPDATE payment p JOIN booking b ON b.BookingID=p.BookingID SET p.Status='Refunded' WHERE b.SessionID=? AND p.Status='Paid' AND b.Status IN('Pending','Confirmed')",[s.SessionID]);
  await c.query("UPDATE booking SET Status='Cancelled' WHERE SessionID=? AND Status IN('Pending','Confirmed')",[s.SessionID]);await c.query("UPDATE tutoring_session SET Status='Cancelled' WHERE SessionID=?",[s.SessionID])});res.json({ok:1})}));

app.get('/api/bookings',auth(),h(async(req,res)=>{const u=req.user;let w='',p=[];if(u.role==='Student'){w='WHERE b.StudentID=?';p=[u.id]}if(u.role==='Tutor'){w='WHERE s.TutorID=?';p=[u.id]}
 res.json(await q(`SELECT b.BookingID,b.BookingDate,b.Status,b.AdminID,su.Name AS Student,tu.Name AS Tutor,sub.SubjectName,s.SessionDate,s.StartTime,s.EndTime,p.Amount,p.ServiceFee,p.Status AS PayStatus,r.Rating,r.Comment FROM booking b JOIN tutoring_session s ON s.SessionID=b.SessionID JOIN \`user\` su ON su.UserID=b.StudentID JOIN \`user\` tu ON tu.UserID=s.TutorID JOIN subject sub ON sub.SubjectID=s.SubjectID LEFT JOIN payment p ON p.BookingID=b.BookingID LEFT JOIN review r ON r.BookingID=b.BookingID ${w} ORDER BY b.BookingID DESC`,p))}));
app.post('/api/bookings',auth('Student'),h(async(req,res)=>{await tx(async c=>{const [[s]]=await c.query(SQL_SESSION+' WHERE s.SessionID=? FOR UPDATE',[req.body.sessionId]);
 if(!s)fail('Session not found.',404);if(s.Status!=='Open')fail('This session is not open for booking.');
 if(process.env.ENFORCE_FUTURE==='true'&&s.SessionDate<today())fail('This session date has passed.');
 const [[d]]=await c.query("SELECT COUNT(*) n FROM booking WHERE SessionID=? AND StudentID=? AND Status IN('Pending','Confirmed','Completed')",[s.SessionID,req.user.id]);if(d.n)fail('You already booked this session.');
 const [[x]]=await c.query("SELECT COUNT(*) n FROM booking b JOIN tutoring_session o ON o.SessionID=b.SessionID WHERE b.StudentID=? AND b.Status IN('Pending','Confirmed') AND o.SessionDate=? AND o.StartTime<? AND o.EndTime>?",[req.user.id,s.SessionDate,s.EndTime,s.StartTime]);if(x.n)fail('You have another booking that overlaps this time.');
 const [r]=await c.query("INSERT INTO booking(StudentID,SessionID,BookingDate,Status) VALUES(?,?,CURDATE(),'Pending')",[req.user.id,s.SessionID]);
 await c.query("INSERT INTO payment(BookingID,Amount,ServiceFee,Status) VALUES(?,?,?,'Pending')",[r.insertId,s.Price,+(s.Price*FEE).toFixed(2)]);await refresh(c,s.SessionID)});res.json({ok:1})}));
app.post('/api/bookings/:id/status',auth(),h(async(req,res)=>{const st=req.body.status,u=req.user;
 await tx(async c=>{const [[b]]=await c.query('SELECT b.*,s.TutorID FROM booking b JOIN tutoring_session s ON s.SessionID=b.SessionID WHERE b.BookingID=? FOR UPDATE',[req.params.id]);if(!b)fail('Booking not found.',404);
  if(u.role==='Student'){if(b.StudentID!==u.id||st!=='Cancelled')fail('Not allowed.',403)}else if(u.role==='Tutor'&&b.TutorID!==u.id)fail('Not your session.',403);
  if(st==='Cancelled'){if(!['Pending','Confirmed'].includes(b.Status))fail('Booking cannot be cancelled now.')}
  else if(['Confirmed','Rejected'].includes(st)){if(b.Status!=='Pending')fail('Only pending bookings can be '+st.toLowerCase()+'.')}else fail('Invalid status.');
  await c.query('UPDATE booking SET Status=?,AdminID=? WHERE BookingID=?',[st,u.role==='Administrator'?u.id:b.AdminID,b.BookingID]);
  if(st!=='Confirmed'){await c.query("UPDATE payment SET Status='Refunded' WHERE BookingID=? AND Status='Paid'",[b.BookingID]);await refresh(c,b.SessionID)}});res.json({ok:1})}));
app.post('/api/bookings/:id/pay',auth('Student'),h(async(req,res)=>{const [b]=await q('SELECT b.Status FROM booking b WHERE b.BookingID=? AND b.StudentID=?',[req.params.id,req.user.id]);if(!b)fail('Booking not found.',404);if(!['Pending','Confirmed'].includes(b.Status))fail('This booking cannot be paid.');
 const r=await q("UPDATE payment SET Status='Paid',PaymentDate=CURDATE() WHERE BookingID=? AND Status='Pending'",[req.params.id]);if(!r.affectedRows)fail('Nothing to pay.');res.json({ok:1})}));
app.post('/api/bookings/:id/review',auth('Student'),h(async(req,res)=>{const{rating,comment}=req.body;const [b]=await q('SELECT Status FROM booking WHERE BookingID=? AND StudentID=?',[req.params.id,req.user.id]);
 if(!b||b.Status!=='Completed')fail('You can only review completed sessions.');if(!(rating>=1&&rating<=5))fail('Rating must be 1 to 5.');
 if((await q('SELECT 1 FROM review WHERE BookingID=?',[req.params.id])).length)fail('Already reviewed.');
 await q('INSERT INTO review(BookingID,Rating,Comment,ReviewDate) VALUES(?,?,?,CURDATE())',[req.params.id,rating,comment||null]);res.json({ok:1})}));

app.get('/api/admin/stats',auth('Administrator'),h(async(req,res)=>{const [r]=await q(`SELECT (SELECT COUNT(*) FROM student) students,(SELECT COUNT(*) FROM tutor) tutors,(SELECT COUNT(*) FROM tutoring_session WHERE Status='Open') openSessions,(SELECT COUNT(*) FROM booking WHERE Status='Pending') pending,(SELECT COALESCE(SUM(Amount),0) FROM payment WHERE Status='Paid') revenue,(SELECT COALESCE(SUM(ServiceFee),0) FROM payment WHERE Status='Paid') commission,(SELECT ROUND(AVG(Rating),2) FROM review) avgRating`);res.json(r)}));
app.get('/api/admin/users',auth('Administrator'),h(async(req,res)=>res.json(await q("SELECT u.UserID,u.Name,u.Email,u.Role,COALESCE(s.Status,t.Status,'Active') AS Status FROM `user` u LEFT JOIN student s ON s.UserID=u.UserID LEFT JOIN tutor t ON t.UserID=u.UserID ORDER BY u.UserID"))));
app.post('/api/admin/users/:id/toggle',auth('Administrator'),h(async(req,res)=>{const [u]=await q('SELECT Role FROM `user` WHERE UserID=?',[req.params.id]);if(!u)fail('User not found.',404);if(u.Role==='Administrator')fail('Administrators cannot be deactivated here.');
 const tb=u.Role==='Tutor'?'tutor':'student';await q(`UPDATE ${tb} SET Status=IF(Status='Active','Inactive','Active') WHERE UserID=?`,[req.params.id]);res.json({ok:1})}));

require('./extra')(app,{q,auth,h,fail,tx,BASE});
const port=process.env.PORT||3000;app.listen(port,()=>console.log(`Link-A-Tutor running at http://localhost:${port}`));
