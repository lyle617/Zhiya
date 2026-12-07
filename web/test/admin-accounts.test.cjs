const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {Accounts}=require('../lib/accounts.cjs');
async function fixture(t){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sun-admin-auth-')),store=new Accounts(path.join(dir,'accounts.sqlite'));t.after(async()=>{store.close();await fs.rm(dir,{recursive:true,force:true});});await store.bootstrapAdmin({username:'admin',password:'initial-admin-123',name:'全局管理员'});const login=await store.login('admin','initial-admin-123');return {store,...login};}
test('admin bootstrap adds no family and preserves existing credentials and sessions on restart',async t=>{
 const {store,token}=await fixture(t);await store.bootstrapAdmin({username:'admin',password:'changed-bootstrap-123'});
 assert.equal(store.session(token).role,'admin');assert.equal((await store.login('admin','initial-admin-123')).session.tenantId,null);
 await assert.rejects(store.login('admin','changed-bootstrap-123'),{status:401});assert.equal(store.db.prepare('select count(*) n from tenants').get().n,0);
});
test('administrator and family usernames share a namespace without permitting public role escalation',async t=>{
 const {store}=await fixture(t);await assert.rejects(store.register({username:'admin',password:'parent-test-123',familyName:'家庭',role:'admin'}),/已使用/);
 await store.register({username:'family.parent',password:'parent-test-123',familyName:'家庭',role:'admin'});const parent=(await store.login('family.parent','parent-test-123')).session;assert.equal(parent.role,'parent');
 await assert.rejects(store.createMember(parent,{username:'admin',password:'parent-test-123',role:'parent'}),/已使用/);
 await assert.rejects(store.bootstrapAdmin({username:'family.parent',password:'new-bootstrap-123'}),/占用/);
});
test('global management spans tenants, preserves disabled state on reset and revokes family sessions',async t=>{
 const {store,session:admin}=await fixture(t);for(const username of ['family.a','family.b'])await store.register({username,password:'parent-test-123',familyName:username});
 const family=await store.login('family.b','parent-test-123'),id=family.session.userId;
 assert.equal(store.listTenants(admin).length,2);assert.equal(store.listUsers(admin).length,2);assert.equal(JSON.stringify(store.listUsers(admin)).includes('password_hash'),false);
 assert.throws(()=>store.listUsers(family.session),{status:403});store.setUserDisabledByAdmin(admin,id,true);assert.throws(()=>store.session(family.token),{status:401});
 await store.resetUserPasswordByAdmin(admin,id,'new-family-password-123');await assert.rejects(store.login('family.b','new-family-password-123'),{status:401});
 store.setUserDisabledByAdmin(admin,id,false);assert.equal((await store.login('family.b','new-family-password-123')).session.role,'parent');
});
test('revoked administrator sessions cannot perform global mutations',async t=>{
 const {store,token,session}=await fixture(t);store.logout(token);assert.throws(()=>store.listTenants(session),{status:403});
 await assert.rejects(store.createAdmin(session,{username:'evil.admin',password:'another-admin-123'}),{status:403});
});
test('administrator revocation during password hashing prevents the queued global write',async t=>{
 const {store,token,session}=await fixture(t);const creating=store.createAdmin(session,{username:'queued.admin',password:'queued-admin-123'});store.logout(token);await assert.rejects(creating,{status:403});
 assert.equal(store.db.prepare('select count(*) n from admins where username=?').get('queued.admin').n,0);
});
test('revoking a parent session during hashing prevents an in-flight family member creation',async t=>{
 const {store}=await fixture(t);await store.register({username:'family.parent',password:'family-password-123',familyName:'家庭'});const parent=await store.login('family.parent','family-password-123');
 const creating=store.createMember(parent.session,{username:'queued.parent',password:'queued-parent-123',role:'parent'});store.logout(parent.token);
 await assert.rejects(creating,{status:403});assert.equal(store.db.prepare('select count(*) n from users where username=?').get('queued.parent').n,0);
});
test('admin can change their own password and the last enabled admin is protected',async t=>{
 const {store,token,session}=await fixture(t);
 await assert.rejects(store.changeAdminPassword(session,'wrong-old-password','replacement-admin-123'),{status:401});
 assert.throws(()=>store.setAdminDisabled(session,session.userId,true),/至少保留/);
 const second=await store.createAdmin(session,{username:'second.admin',password:'second-admin-123',name:'第二管理员'});assert.equal(store.listAdmins(session).length,2);
 store.setAdminDisabled(session,second.id,true);await assert.rejects(store.login('second.admin','second-admin-123'),{status:401});
 await store.changeAdminPassword(session,'initial-admin-123','replacement-admin-123');assert.throws(()=>store.session(token),{status:401});assert.equal((await store.login('admin','replacement-admin-123')).session.role,'admin');
});
