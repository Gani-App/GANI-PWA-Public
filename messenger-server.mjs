import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));
const hash=x=>createHash('sha256').update(x).digest('hex');
const token=()=>randomBytes(32).toString('hex');
const fail=(status,message)=>Object.assign(new Error(message),{status});
export function createMessenger({dbPath=':memory:',secure=false,iceServers=[]}={}){
 const db=new DatabaseSync(dbPath);
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE NOT NULL, salt TEXT NOT NULL, pass TEXT NOT NULL, bio TEXT DEFAULT '', avatar INTEGER);
 CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user INTEGER REFERENCES users(id), expires INTEGER);
 CREATE TABLE IF NOT EXISTS rooms(id INTEGER PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS members(room INTEGER REFERENCES rooms(id), user INTEGER REFERENCES users(id), seen INTEGER DEFAULT 0, PRIMARY KEY(room,user));
 CREATE TABLE IF NOT EXISTS files(id INTEGER PRIMARY KEY, owner INTEGER REFERENCES users(id), room INTEGER, name TEXT, mime TEXT, data BLOB);
 CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, room INTEGER REFERENCES rooms(id), sender INTEGER REFERENCES users(id), body TEXT, file INTEGER REFERENCES files(id), time INTEGER);
 CREATE TABLE IF NOT EXISTS signals(id INTEGER PRIMARY KEY, sender INTEGER, recipient INTEGER, payload TEXT, time INTEGER);`);
 const attempts=new Map();
 const member=(room,user)=>!!db.prepare('SELECT 1 FROM members WHERE room=? AND user=?').get(room,user);
 const publicUser=id=>db.prepare('SELECT id,name,bio,avatar FROM users WHERE id=?').get(id);
 const session=req=>{const t=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('gani_session='))?.slice(13);return t&&db.prepare('SELECT user FROM sessions WHERE token=? AND expires>?').get(hash(t),Date.now())?.user};
 const cookie=(res,id)=>{const t=token();db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash(t),id,Date.now()+86400000);res.setHeader('Set-Cookie',`gani_session=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400${secure?'; Secure':''}`)};
 const json=(res,status,obj)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(obj))};
 async function body(req){let chunks=[],size=0;for await(const c of req){size+=c.length;if(size>7*1024*1024)throw fail(413,'File too large');chunks.push(c)}try{return JSON.parse(Buffer.concat(chunks).toString())}catch{throw fail(400,'Invalid JSON')}}
 function roomAccess(room,user){if(!member(room,user))throw fail(403,'Access denied')}
 async function handle(req,res){
  try{
   const url=new URL(req.url,'http://localhost');const p=url.pathname;const method=req.method;
   if(!p.startsWith('/api/messenger/')){
    if(method!=='GET'&&method!=='HEAD')throw fail(405,'Method not allowed');
    const rel=decodeURIComponent(p==='/'?'/index.html':p);
    if((!/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(?:html|js|css|png|jpg|webmanifest|ico)$/.test(rel)&&rel!=='/download/GANI-Android.apk')||rel.includes('..'))throw fail(404,'Not found');
    const data=await readFile(path.join(root,rel)).catch(()=>{throw fail(404,'Not found')});
    const ext=path.extname(rel);res.writeHead(200,{'Content-Type':({'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.webmanifest':'application/manifest+json'})[ext]||'application/octet-stream','X-Content-Type-Options':'nosniff'});res.end(method==='HEAD'?undefined:data);return;
   }
   if(method!=='GET'){
    if(req.headers['x-gani-request']!=='1')throw fail(403,'Request header required');
    if(req.headers.origin){let origin;try{origin=new URL(req.headers.origin)}catch{throw fail(403,'Invalid origin')}if(origin.host!==req.headers.host)throw fail(403,'Origin denied')}
    if(!req.headers['content-type']?.startsWith('application/json'))throw fail(415,'JSON required');
   }
   const route=p.slice('/api/messenger'.length);
   if(route==='/register'||route==='/login'){
    if(method!=='POST')throw fail(405,'Method not allowed');
    const ip=req.socket.remoteAddress;const now=Date.now();const a=attempts.get(ip)||{n:0,until:now+60000};if(a.until<now){a.n=0;a.until=now+60000}a.n++;attempts.set(ip,a);if(a.n>20)throw fail(429,'Try later');
    const b=await body(req);const name=String(b.name||'').trim();const password=String(b.password||'');
    if(!/^[a-zA-Z0-9_]{3,32}$/.test(name)||password.length<10||password.length>128)throw fail(400,'Invalid username or password (10+ characters)');
    let u=db.prepare('SELECT * FROM users WHERE name=?').get(name);
    if(route==='/register'){if(u)throw fail(409,'Username exists');const salt=token();const pass=scryptSync(password,salt,64).toString('hex');const id=Number(db.prepare('INSERT INTO users(name,salt,pass) VALUES(?,?,?)').run(name,salt,pass).lastInsertRowid);cookie(res,id);return json(res,201,publicUser(id))}
    if(!u||!timingSafeEqual(scryptSync(password,u.salt,64),Buffer.from(u.pass,'hex')))throw fail(401,'Invalid login');cookie(res,u.id);return json(res,200,publicUser(u.id));
   }
   const uid=session(req);if(!uid)throw fail(401,'Sign in required');
   if(route==='/ice'&&method==='GET')return json(res,200,{iceServers});
   if(route==='/me'&&method==='GET')return json(res,200,publicUser(uid));
   if(route==='/logout'&&method==='POST'){const t=(req.headers.cookie||'').match(/gani_session=([^;]+)/)?.[1];if(t)db.prepare('DELETE FROM sessions WHERE token=?').run(hash(t));res.setHeader('Set-Cookie','gani_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return json(res,200,{ok:true})}
   if(route==='/profile'&&method==='POST'){const b=await body(req);const bio=String(b.bio||'').slice(0,300);if(b.avatar&&!db.prepare("SELECT 1 FROM files WHERE id=? AND owner=? AND mime IN ('image/png','image/jpeg','image/webp')").get(b.avatar,uid))throw fail(400,'Invalid avatar');db.prepare('UPDATE users SET bio=?,avatar=? WHERE id=?').run(bio,b.avatar||null,uid);return json(res,200,publicUser(uid))}
   if(route==='/users'&&method==='GET')return json(res,200,db.prepare('SELECT id,name,bio,avatar FROM users WHERE id<>? AND name LIKE ? LIMIT 100').all(uid,'%'+(url.searchParams.get('q')||'').slice(0,32)+'%'));
   if(route==='/rooms'&&method==='GET')return json(res,200,db.prepare(`SELECT r.*,m.seen,(SELECT count(*) FROM messages x WHERE x.room=r.id AND x.id>m.seen AND x.sender<>?) unread FROM rooms r JOIN members m ON r.id=m.room WHERE m.user=? ORDER BY r.id DESC`).all(uid,uid).map(r=>({...r,people:db.prepare('SELECT u.id,u.name FROM users u JOIN members m ON u.id=m.user WHERE m.room=?').all(r.id)})));
   if(route==='/rooms'&&method==='POST'){
    const b=await body(req);const ids=[...new Set([uid,...(Array.isArray(b.users)?b.users:[]).map(Number)])];if(ids.length<2||ids.length>30||ids.some(i=>!publicUser(i)))throw fail(400,'Invalid members');
    const kind=b.kind==='group'?'group':'private';if(kind==='private'&&ids.length!==2)throw fail(400,'Private chat needs two users');
    if(kind==='private'){const existing=db.prepare("SELECT r.id FROM rooms r JOIN members a ON a.room=r.id JOIN members b ON b.room=r.id WHERE r.kind='private' AND a.user=? AND b.user=?").get(uid,ids[1]);if(existing)return json(res,200,existing)}
    const title=String(b.title||'').trim().slice(0,80);if(kind==='group'&&!title)throw fail(400,'Group name required');
    const id=Number(db.prepare('INSERT INTO rooms(title,kind) VALUES(?,?)').run(title,kind).lastInsertRowid);for(const i of ids)db.prepare('INSERT INTO members(room,user) VALUES(?,?)').run(id,i);return json(res,201,{id});
   }
   if(route==='/messages'&&method==='GET'){const room=Number(url.searchParams.get('room'));roomAccess(room,uid);return json(res,200,db.prepare('SELECT m.*,u.name FROM messages m JOIN users u ON u.id=m.sender WHERE room=? ORDER BY m.id DESC LIMIT 200').all(room).reverse())}
   if(route==='/messages'&&method==='POST'){
    const b=await body(req);roomAccess(b.room,uid);const text=String(b.body||'').trim().slice(0,4000);
    if(b.file&&!db.prepare('SELECT 1 FROM files WHERE id=? AND owner=? AND room=?').get(b.file,uid,b.room))throw fail(403,'Invalid attachment');if(!text&&!b.file)throw fail(400,'Empty message');
    const id=Number(db.prepare('INSERT INTO messages(room,sender,body,file,time) VALUES(?,?,?,?,?)').run(b.room,uid,text,b.file||null,Date.now()).lastInsertRowid);return json(res,201,{id});
   }
   if(route==='/seen'&&method==='POST'){const b=await body(req);roomAccess(b.room,uid);db.prepare('UPDATE members SET seen=(SELECT coalesce(max(id),0) FROM messages WHERE room=?) WHERE room=? AND user=?').run(b.room,b.room,uid);return json(res,200,{ok:true})}
   if(route==='/files'&&method==='POST'){
    const b=await body(req);if(b.room)roomAccess(b.room,uid);
    const mime=String(b.mime||'application/octet-stream');const allowed=['image/png','image/jpeg','image/webp','audio/webm','audio/ogg','audio/mp4','application/pdf','text/plain'];if(!allowed.includes(mime))throw fail(400,'Unsupported file type');
    const data=Buffer.from(String(b.data||''),'base64');if(!data.length||data.length>5*1024*1024)throw fail(400,'Invalid file size');
    const id=Number(db.prepare('INSERT INTO files(owner,room,name,mime,data) VALUES(?,?,?,?,?)').run(uid,b.room||null,String(b.name||'file').slice(0,120),mime,data).lastInsertRowid);return json(res,201,{id});
   }
   if(/^\/files\/\d+$/.test(route)&&['GET','HEAD'].includes(method)){
    const f=db.prepare('SELECT * FROM files WHERE id=?').get(Number(route.split('/').pop()));if(!f||!(f.owner===uid||(f.room&&member(f.room,uid))||db.prepare('SELECT 1 FROM users WHERE avatar=?').get(f.id)))throw fail(404,'File not found');
    res.writeHead(200,{'Content-Type':f.mime,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Disposition':`inline; filename*=UTF-8''${encodeURIComponent(f.name)}`});return res.end(method==='HEAD'?undefined:Buffer.from(f.data));
   }
   if(route==='/signals'&&method==='POST'){const b=await body(req);roomAccess(b.room,uid);roomAccess(b.room,b.to);if(!db.prepare("SELECT 1 FROM rooms WHERE id=? AND kind='private'").get(b.room)||b.to===uid||!['offer','answer','ice','end'].includes(b.payload?.type))throw fail(400,'Invalid call signal');const payload=JSON.stringify({...b.payload,room:b.room});if(payload.length>64000)throw fail(400,'Signal too large');db.prepare('INSERT INTO signals(sender,recipient,payload,time) VALUES(?,?,?,?)').run(uid,b.to,payload,Date.now());return json(res,200,{ok:true})}
   if(route==='/signals/poll'&&method==='POST'){const rows=db.prepare('SELECT * FROM signals WHERE recipient=? AND time>? ORDER BY id LIMIT 100').all(uid,Date.now()-60000);for(const r of rows)db.prepare('DELETE FROM signals WHERE id=?').run(r.id);return json(res,200,rows.map(r=>({from:r.sender,payload:JSON.parse(r.payload)})))}
   throw fail(404,'Not found');
  }catch(e){if(!res.headersSent)json(res,e.status||500,{error:e.status?e.message:'Server error'});else res.end()}
 }
 return {server:http.createServer(handle),db};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const dir=process.env.GANI_DATA_DIR||path.join(root,'.gani-data');await mkdir(dir,{recursive:true,mode:0o700});
 const {server}=createMessenger({dbPath:path.join(dir,'messenger.sqlite'),secure:process.env.GANI_HTTPS==='1',iceServers:JSON.parse(process.env.GANI_ICE_SERVERS||'[]')});server.listen(Number(process.env.PORT||8790),process.env.HOST||'127.0.0.1',()=>console.log('GANI Messenger listening'));
}
