const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {Accounts}=require('../lib/accounts.cjs');
const {execFile}=require('node:child_process'),{promisify}=require('node:util');
async function setup(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'sun-web-auth-'));const store=new Accounts(path.join(root,'auth.sqlite'));t.after(async()=>{store.close();await fs.rm(root,{recursive:true,force:true});});return {root,store};}
const register=(store,username)=>store.register({username,password:'strong-test-123',name:username,familyName:username+'的家庭'});
test('registration creates isolated families and hashed persistent sessions without device pairing',async t=>{const {store,root}=await setup(t);const a=await register(store,'parent.a'),b=await register(store,'parent.b');assert.notEqual(a.tenantId,b.tenantId);const logged=await store.login('parent.a','strong-test-123');assert.equal(store.session(logged.token).tenantId,a.tenantId);assert.equal(store.session(logged.token).role,'parent');assert.equal(store.members(store.session(logged.token)).length,1);await assert.rejects(store.login('parent.a','wrong-password'),/用户名或密码/);assert.equal(store.db.prepare('select password_hash from users where id=?').get(a.id).password_hash.includes('strong-test-123'),false);const second=new Accounts(path.join(root,'auth.sqlite'));assert.equal(second.session(logged.token).userId,a.id);second.close();store.logout(logged.token);assert.throws(()=>store.session(logged.token),/登录/);});
test('family membership, child assignment and password reset never cross a tenant',async t=>{const {store}=await setup(t);await register(store,'family.a');await register(store,'family.b');const a=store.session((await store.login('family.a','strong-test-123')).token),b=store.session((await store.login('family.b','strong-test-123')).token);const child=await store.createMember(a,{username:'child.a',password:'child-strong-123',name:'孩子甲',role:'child',studentId:'student-a'});const childLogin=await store.login('child.a','child-strong-123'),c=store.session(childLogin.token);assert.equal(c.studentId,'student-a');assert.equal(c.tenantId,a.tenantId);await assert.rejects(store.createMember(c,{username:'hacker',password:'hacker-strong-123',role:'parent'}),{status:403});await assert.rejects(store.resetPassword(b,child.id,'new-child-pass-123'),{status:404});await store.resetPassword(a,child.id,'new-child-pass-123');assert.throws(()=>store.session(childLogin.token),/登录/);await assert.rejects(store.login('child.a','child-strong-123'),/用户名或密码/);assert.equal((await store.login('child.a','new-child-pass-123')).session.role,'child');assert.throws(()=>store.setDisabled(a,a.userId,true),/至少保留/);store.setDisabled(a,child.id,true);await assert.rejects(store.login('child.a','new-child-pass-123'),/用户名或密码/);});
test('password and username validation, uniqueness and selected student generation',async t=>{const {store}=await setup(t);await assert.rejects(store.register({username:'x',password:'123',familyName:'test'}),/用户名|密码/);await register(store,'Unique.User');await assert.rejects(register(store,'unique.user'),/已使用/);const {token}=await store.login('unique.user','strong-test-123');const s=store.session(token);store.select(s,'student-b');assert.equal(store.session(token).studentId,'student-b');assert.equal(store.session(token).generation,1);});
test('an old password login in flight cannot issue a session after a password reset',async()=>{
 const script=`const {Accounts}=require(${JSON.stringify(require.resolve('../lib/accounts.cjs'))});const fs=require('node:fs'),os=require('node:os'),path=require('node:path');(async()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sun-auth-race-')),a=new Accounts(path.join(dir,'auth.sqlite'));try{await a.register({username:'race.parent',password:'old-password-123',familyName:'race'});const parent=(await a.login('race.parent','old-password-123')).session;const reset=a.resetPassword(parent,parent.userId,'new-password-123');const stale=a.login('race.parent','old-password-123').catch(()=>null);await reset;const result=await stale;if(result){try{a.session(result.token);}catch{return;}throw new Error('old-password session survived reset');}const fresh=await a.login('race.parent','new-password-123');if(!fresh.session)throw new Error('new password cannot login');}finally{a.close();fs.rmSync(dir,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});`;
 await promisify(execFile)(process.execPath,['-e',script],{env:{...process.env,UV_THREADPOOL_SIZE:'1'}});
});

test('new passwords require 15 characters and reject obvious weak patterns',async t=>{
 const {store}=await setup(t);
 for(const [password, error] of [
  ['short-pass-123',/至少15/],
  ['123456789012345',/过于常见/],
  ['passwordpassword',/过于常见/],
  ['aaaaaaaaaaaaaaa',/过于常见/],
 ]){
  await assert.rejects(store.register({username:'policy.parent',password,familyName:'测试家庭'}),error);
 }
 const password='blue forest walks quietly';
 await store.register({username:'policy.parent',password,familyName:'测试家庭'});
 assert.equal((await store.login('policy.parent',password)).session.role,'parent');
});
