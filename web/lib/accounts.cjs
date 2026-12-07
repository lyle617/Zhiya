const {DatabaseSync}=require('node:sqlite');const fs=require('node:fs'),path=require('node:path');
const {scrypt,randomBytes,randomUUID,createHash,timingSafeEqual}=require('node:crypto');const {promisify}=require('node:util');const derive=promisify(scrypt);
const fail=(message,status=400)=>Object.assign(new Error(message),{status}),digest=value=>createHash('sha256').update(value).digest('hex');
function username(value){const v=String(value||'').trim().toLowerCase();if(!/^[a-z0-9][a-z0-9_.@-]{2,79}$/.test(v))throw fail('用户名需为3–80位字母、数字或 . _ @ -');return v;}
const COMMON_PASSWORDS=new Set([
 'passwordpassword','correcthorsebatterystaple','letmeinletmein','iloveyouiloveyou',
 '123456789012345','123456789123456789','qwertyqwertyqwerty','qwertyuiopasdfgh',
]);
async function passwordHash(password){
 if(typeof password!=='string'||[...password].length<15||Buffer.byteLength(password)>1024){
  throw fail('密码至少15个字符，最多1024字节');
 }
 const comparison=password.normalize('NFKC').toLowerCase().replace(/[\s!_.@-]/gu,'');
 if(!comparison||COMMON_PASSWORDS.has(comparison)||/^(.)\1{5,}$/su.test(comparison)
   ||/^(?:password|qwerty|admin|letmein|iloveyou)[0-9]+$/.test(comparison)
   ||/^(?:0123456789|1234567890|9876543210){1,}[0-9]{0,9}$/.test(comparison)){
  throw fail('密码过于常见，请使用独立的长密码');
 }
 const salt=randomBytes(16).toString('hex');
 return salt+':'+(await derive(password,salt,64)).toString('hex');
}
async function matches(password,hash){if(typeof password!=='string'||Buffer.byteLength(password)>1024)return false;const [salt,want]=hash.split(':');return timingSafeEqual(Buffer.from(want,'hex'),await derive(password,salt,64));}
class Accounts{
 constructor(file){fs.mkdirSync(path.dirname(file),{recursive:true});this.db=new DatabaseSync(file);this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS tenants(id TEXT PRIMARY KEY,name TEXT NOT NULL,created_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS child_photo_review_settings(tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE, enabled INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS family_automation(tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, name TEXT NOT NULL, PRIMARY KEY(tenant_id,name));
 CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL REFERENCES tenants(id),username TEXT NOT NULL UNIQUE,name TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('parent','child')),student_id TEXT,password_hash TEXT NOT NULL,disabled INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,token_hash TEXT NOT NULL UNIQUE,user_id TEXT NOT NULL REFERENCES users(id),student_id TEXT,csrf TEXT NOT NULL,generation INTEGER NOT NULL DEFAULT 0,expires_at INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
 CREATE TABLE IF NOT EXISTS admins(id TEXT PRIMARY KEY,username TEXT NOT NULL UNIQUE,name TEXT NOT NULL,password_hash TEXT NOT NULL,disabled INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS admin_sessions(id TEXT PRIMARY KEY,token_hash TEXT NOT NULL UNIQUE,admin_id TEXT NOT NULL REFERENCES admins(id),csrf TEXT NOT NULL,expires_at INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS admin_sessions_admin ON admin_sessions(admin_id);
 CREATE TABLE IF NOT EXISTS admin_operation_receipts(admin_id TEXT NOT NULL REFERENCES admins(id),operation_id TEXT NOT NULL,action TEXT NOT NULL,target TEXT NOT NULL,fingerprint TEXT NOT NULL,result TEXT NOT NULL,finished_at INTEGER NOT NULL,PRIMARY KEY(admin_id,operation_id));`);this.dummy=null;}
 close(){this.db.close();}
 automationSettings(tenantId){
  const settings={feedback:false,practice:false,weekly:false};
  for(const {name} of this.db.prepare('SELECT name FROM family_automation WHERE tenant_id=?').all(tenantId)){
   if(Object.hasOwn(settings,name))settings[name]=true;
  }
  return settings;
 }
 setAutomation(session,name,enabled){
  this.parent(session);
  if(!['feedback','practice','weekly'].includes(name)||typeof enabled!=='boolean')throw fail('请选择有效的自动处理选项');
  if(enabled)this.db.prepare('INSERT OR IGNORE INTO family_automation VALUES(?,?)').run(session.tenantId,name);
  else this.db.prepare('DELETE FROM family_automation WHERE tenant_id=? AND name=?').run(session.tenantId,name);
  return this.automationSettings(session.tenantId);
 }
 childPhotoAutoReview(tenantId){
  return this.db.prepare('SELECT enabled FROM child_photo_review_settings WHERE tenant_id=?').get(tenantId)?.enabled===1;
 }
 setChildPhotoAutoReview(session,enabled){
  this.parent(session);
  if(typeof enabled!=='boolean')throw fail('请选择是否自动批阅孩子提交的照片');
  this.db.prepare('INSERT INTO child_photo_review_settings(tenant_id,enabled) VALUES(?,?) ON CONFLICT(tenant_id) DO UPDATE SET enabled=excluded.enabled')
   .run(session.tenantId,Number(enabled));
  return enabled;
 }
 transaction(fn){this.db.exec('BEGIN IMMEDIATE');try{const r=fn();this.db.exec('COMMIT');return r;}catch(e){this.db.exec('ROLLBACK');throw e;}}
 async register(input){const login=username(input.username),hash=await passwordHash(input.password),family=String(input.familyName||'').trim().slice(0,80);if(!family)throw fail('请填写家庭名称');const tenantId=randomUUID(),id=randomUUID();return this.transaction(()=>{if(this.nameInUse(login))throw fail('这个用户名已使用');this.db.prepare('insert into tenants values(?,?,?)').run(tenantId,family,Date.now());this.db.prepare('insert into users(id,tenant_id,username,name,role,password_hash,created_at) values(?,?,?,?,?,?,?)').run(id,tenantId,login,String(input.name||login).trim().slice(0,80)||login,'parent',hash,Date.now());return {id,tenantId};});}
 nameInUse(login){return !!this.db.prepare('select 1 from users where username=? union all select 1 from admins where username=?').get(login,login);}
 async bootstrapAdmin(input){
  if(!input?.username||!input?.password)return null;
  const login=username(input.username);
  const existing=this.db.prepare('select id from admins where username=?').get(login);
  if(existing)return {id:existing.id,username:login,created:false};
  const hash=await passwordHash(input.password);
  return this.transaction(()=>{
   const current=this.db.prepare('select id from admins where username=?').get(login);
   if(current)return {id:current.id,username:login,created:false};
   if(this.nameInUse(login))throw fail('管理员用户名已被家庭账号占用');
   const id=randomUUID();this.db.prepare('insert into admins values(?,?,?,?,?,?)').run(id,login,String(input.name||login).slice(0,80),hash,0,Date.now());
   return {id,username:login,created:true};
  });
 }
 async login(login,password){let normalized;try{normalized=username(login);}catch{normalized='invalid';}const user=this.db.prepare('select * from users where username=?').get(normalized),admin=this.db.prepare('select * from admins where username=?').get(normalized);this.dummy ||= passwordHash('dummy-not-a-user-123');const ok=await matches(password,user?.password_hash||admin?.password_hash||await this.dummy);if(!ok||(!user&&!admin)||(user?.disabled||admin?.disabled))throw fail('用户名或密码错误',401);return this.transaction(()=>{if(admin&&!user){const current=this.db.prepare('select * from admins where id=?').get(admin.id);if(!current||current.disabled||current.password_hash!==admin.password_hash)throw fail('用户名或密码错误',401);const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex'),id=randomUUID();this.db.prepare('delete from admin_sessions where expires_at<?').run(Date.now());this.db.prepare('insert into admin_sessions(id,token_hash,admin_id,csrf,expires_at) values(?,?,?,?,?)').run(id,digest(token),current.id,csrf,Date.now()+7*86400000);return {token,session:this.session(token)};}const current=this.db.prepare('select * from users where id=?').get(user.id);if(!current||current.disabled||current.password_hash!==user.password_hash)throw fail('用户名或密码错误',401);const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex'),id=randomUUID();this.db.prepare('delete from sessions where expires_at<?').run(Date.now());this.db.prepare('insert into sessions(id,token_hash,user_id,student_id,csrf,expires_at) values(?,?,?,?,?,?)').run(id,digest(token),current.id,current.student_id,csrf,Date.now()+7*86400000);return {token,session:this.session(token)};});}
 session(token){if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw fail('请登录后使用工作台',401);const row=this.db.prepare(`select s.*,u.tenant_id,u.username,u.name,u.role,u.student_id as assigned_student_id,t.name as tenant_name from sessions s join users u on u.id=s.user_id join tenants t on t.id=u.tenant_id where s.token_hash=? and s.expires_at>? and u.disabled=0`).get(digest(token),Date.now());if(row)return {id:row.id,userId:row.user_id,tenantId:row.tenant_id,tenantName:row.tenant_name,username:row.username,name:row.name,role:row.role,assignedStudentId:row.assigned_student_id,studentId:row.role==='child'?row.assigned_student_id:row.student_id,csrf:row.csrf,generation:row.generation};const admin=this.db.prepare(`select s.*,a.username,a.name from admin_sessions s join admins a on a.id=s.admin_id where s.token_hash=? and s.expires_at>? and a.disabled=0`).get(digest(token),Date.now());if(!admin)throw fail('登录已失效，请重新登录',401);return {id:admin.id,userId:admin.admin_id,tenantId:null,tenantName:'系统管理',username:admin.username,name:admin.name,role:'admin',assignedStudentId:null,studentId:null,csrf:admin.csrf,generation:0};}
 logout(token){if(typeof token==='string'){this.db.prepare('delete from sessions where token_hash=?').run(digest(token));this.db.prepare('delete from admin_sessions where token_hash=?').run(digest(token));}}
 admin(s){
  if(s?.role!=='admin')throw fail('这项操作需要超级管理员登录',403);
  const row=this.db.prepare('select a.id from admins a join admin_sessions s on s.admin_id=a.id where a.id=? and s.id=? and s.expires_at>? and a.disabled=0').get(s.userId,s.id,Date.now());
  if(!row)throw fail('超级管理员登录已失效，请重新登录',403);
 }
 listTenants(s){this.admin(s);return this.db.prepare(`select t.id,t.name,t.created_at as createdAt,count(u.id) as userCount,coalesce(sum(case when u.role='child' then 1 else 0 end),0) as childCount,coalesce(sum(case when u.disabled=0 then 1 else 0 end),0) as enabledCount from tenants t left join users u on u.tenant_id=t.id group by t.id order by t.created_at desc`).all();}
 listUsers(s){this.admin(s);return this.db.prepare(`select u.id,u.tenant_id as tenantId,t.name as tenantName,u.username,u.name,u.role,u.student_id as studentId,u.disabled,u.created_at as createdAt from users u join tenants t on t.id=u.tenant_id order by u.created_at desc`).all();}
 listAdmins(s){this.admin(s);return this.db.prepare('select id,username,name,disabled,created_at as createdAt from admins order by created_at').all();}
 adminReceipt(s,id){
  this.admin(s);
  const row=this.db.prepare('select action,target,result,finished_at as finishedAt from admin_operation_receipts where admin_id=? and operation_id=?').get(s.userId,id);
  return row?{...row,result:JSON.parse(row.result)}:null;
 }
 adminMutation(s,receipt,task){
  return this.transaction(()=>{
   this.admin(s);
   if(receipt){
    const previous=this.db.prepare('select fingerprint,result from admin_operation_receipts where admin_id=? and operation_id=?').get(s.userId,receipt.id);
    if(previous){
     if(previous.fingerprint!==receipt.fingerprint)throw fail('该操作编号已用于其他请求',409);
     return JSON.parse(previous.result);
    }
   }
   const result=task();
   if(receipt)this.db.prepare('insert into admin_operation_receipts values(?,?,?,?,?,?,?)').run(s.userId,receipt.id,receipt.action,receipt.target,receipt.fingerprint,JSON.stringify(result),Date.now());
   return result;
  });
 }
 async createAdmin(s,input,receipt){
  this.admin(s);const login=username(input.username),hash=await passwordHash(input.password);
  return this.adminMutation(s,receipt,()=>{
   if(this.nameInUse(login))throw fail('这个管理员用户名已使用');
   const id=randomUUID();this.db.prepare('insert into admins values(?,?,?,?,?,?)').run(id,login,String(input.name||login).slice(0,80),hash,0,Date.now());return {id,username:login,name:String(input.name||login).slice(0,80),role:'admin'};
  });
 }
 setUserDisabledByAdmin(s,id,disabled,receipt){
  return this.adminMutation(s,receipt,()=>{
   const row=this.db.prepare('select id from users where id=?').get(id);if(!row)throw fail('账号不存在',404);
   this.db.prepare('update users set disabled=? where id=?').run(disabled?1:0,id);if(disabled)this.db.prepare('delete from sessions where user_id=?').run(id);return {ok:true};
  });
 }
 async resetUserPasswordByAdmin(s,id,password,receipt){
  this.admin(s);const hash=await passwordHash(password);
  return this.adminMutation(s,receipt,()=>{const row=this.db.prepare('select id from users where id=?').get(id);if(!row)throw fail('账号不存在',404);this.db.prepare('update users set password_hash=? where id=?').run(hash,id);this.db.prepare('delete from sessions where user_id=?').run(id);return {ok:true};});
 }
 setAdminDisabled(s,id,disabled,receipt){
  return this.adminMutation(s,receipt,()=>{
   const target=this.db.prepare('select id,disabled from admins where id=?').get(id);if(!target)throw fail('管理员不存在',404);
   if(disabled&&!target.disabled&&this.db.prepare('select count(*) n from admins where disabled=0').get().n<=1)throw fail('至少保留一个启用的超级管理员');
   this.db.prepare('update admins set disabled=? where id=?').run(disabled?1:0,id);if(disabled)this.db.prepare('delete from admin_sessions where admin_id=?').run(id);return {ok:true};
  });
 }
 async changeAdminPassword(s,currentPassword,newPassword,receipt){
  this.admin(s);const admin=this.db.prepare('select password_hash from admins where id=?').get(s.userId);
  if(!await matches(currentPassword,admin.password_hash))throw fail('当前密码错误',401);
  const hash=await passwordHash(newPassword);
  return this.adminMutation(s,receipt,()=>{if(this.db.prepare('select password_hash from admins where id=?').get(s.userId).password_hash!==admin.password_hash)throw fail('管理员密码已变化，请重新登录',409);this.db.prepare('update admins set password_hash=? where id=?').run(hash,s.userId);this.db.prepare('delete from admin_sessions where admin_id=?').run(s.userId);return {ok:true};});
 }
 parent(s){
  if(s?.role!=='parent')throw fail('这项操作需要有效的家长登录',403);
  const actor=this.db.prepare("select 1 from users u join sessions s on s.user_id=u.id where u.id=? and u.tenant_id=? and u.role='parent' and u.disabled=0 and s.id=? and s.expires_at>?").get(s.userId,s.tenantId,s.id,Date.now());
  if(!actor)throw fail('这项操作需要有效的家长登录',403);
 }
 members(s){this.parent(s);return this.db.prepare('select id,username,name,role,student_id as studentId,disabled,created_at as createdAt from users where tenant_id=? order by created_at').all(s.tenantId);}
 async createMember(s,input){this.parent(s);const login=username(input.username);if(!['parent','child'].includes(input.role))throw fail('账号角色无效');if(input.role==='child'&&!input.studentId)throw fail('孩子账号必须关联学生');const hash=await passwordHash(input.password);return this.transaction(()=>{this.parent(s);if(this.nameInUse(login))throw fail('这个用户名已使用');if(this.db.prepare('select count(*) as n from users where tenant_id=?').get(s.tenantId).n>=100)throw fail('家庭账号数量已达上限');const id=randomUUID();this.db.prepare('insert into users(id,tenant_id,username,name,role,student_id,password_hash,created_at) values(?,?,?,?,?,?,?,?)').run(id,s.tenantId,login,String(input.name||login).slice(0,80),input.role,input.role==='child'?input.studentId:null,hash,Date.now());return this.members(s).find(u=>u.id===id);});}
 owned(s,id){this.parent(s);const user=this.db.prepare('select * from users where id=? and tenant_id=?').get(id,s.tenantId);if(!user)throw fail('账号不存在',404);return user;}
 rebindStudent(session,{id,studentId,expectedStudentId}){
  return this.transaction(()=>{
   const child=this.owned(session,id);
   if(child.role!=='child')throw fail('只有孩子账号可以关联学生');
   if(child.student_id===studentId)return {ok:true,changed:false};
   if(child.student_id!==expectedStudentId)throw fail('学生关联已被修改，请重新打开家庭账号后再试',409);
   this.db.prepare('UPDATE users SET student_id=? WHERE id=? AND tenant_id=?').run(studentId,child.id,session.tenantId);
   this.db.prepare('DELETE FROM sessions WHERE user_id=?').run(child.id);
   return {ok:true,changed:true};
  });
 }
 async resetPassword(s,id,password){this.owned(s,id);const hash=await passwordHash(password);this.owned(s,id);this.db.prepare('update users set password_hash=? where id=? and tenant_id=?').run(hash,id,s.tenantId);this.db.prepare('delete from sessions where user_id=?').run(id);return {ok:true};}
 setDisabled(s,id,disabled){const u=this.owned(s,id);if(disabled&&u.role==='parent'&&!u.disabled&&this.db.prepare("select count(*) n from users where tenant_id=? and role='parent' and disabled=0").get(s.tenantId).n<=1)throw fail('至少保留一个启用的家长账号');this.db.prepare('update users set disabled=? where id=? and tenant_id=?').run(disabled?1:0,id,s.tenantId);if(disabled)this.db.prepare('delete from sessions where user_id=?').run(id);return {ok:true};}
 select(s,id){
  if(s.role==='child'&&s.assignedStudentId!==id)throw fail('孩子只能访问自己的学生资料',403);
  const selected=this.db.prepare('update sessions set student_id=?,generation=generation+1 where id=? and generation=? returning generation').get(id,s.id,s.generation);
  if(!selected)throw fail('当前学生已变化，请刷新',409);
  return {studentId:id,generation:selected.generation};
 }
 invalidateTenant(id){this.db.prepare('update sessions set generation=generation+1 where user_id in (select id from users where tenant_id=?)').run(id);}
 hasChild(s,id){return !!this.db.prepare("select 1 from users where tenant_id=? and student_id=? and role='child' and disabled=0").get(s.tenantId,id);}
}
module.exports={Accounts,fail,passwordHash};
