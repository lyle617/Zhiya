const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {startWebServer}=require('../server.cjs');
let server,browser,dir,out;const checks=[],errors=[];
async function login(page,username,password){await page.goto(server.url+'/login');await page.locator('#username').fill(username);await page.locator('#password').fill(password);await page.locator('#submitButton').click();}
(async()=>{
 dir=await fs.mkdtemp(path.join(os.tmpdir(),'sun-admin-browser-'));await fs.mkdir(path.join(__dirname,'../artifacts'),{recursive:true});out=await fs.mkdtemp(path.join(__dirname,'../artifacts/admin-'));
 const configuration={dataDir:dir,host:'127.0.0.1',port:0,adminUsername:'admin',adminPassword:'admin-browser-123',adminName:'全局管理员'};
 server=await startWebServer(configuration);await server.accounts.register({username:'parent.alpha',password:'family-browser-123',familyName:'甲家庭',name:'甲家长'});await server.accounts.register({username:'parent.beta',password:'family-browser-123',familyName:'乙家庭',name:'乙家长'});
 const engine=process.env.WEB_BROWSER==='webkit'?webkit:chromium;browser=await engine.launch({headless:true});const p=await browser.newPage({viewport:{width:1180,height:900},colorScheme:'dark'});p.on('pageerror',e=>errors.push(e.message));
 await p.goto(server.url+'/admin');await p.waitForURL('**/login');checks.push('Administrator entry redirects unauthenticated visitors to the shared login');
 await login(p,'admin','admin-browser-123');await p.waitForURL('**/admin');assert.match(await p.evaluate(()=>getComputedStyle(document.documentElement).colorScheme),/^light(?: only)?$/);await p.waitForFunction(()=>document.querySelectorAll('#tenants .row').length===2);assert.equal(await p.locator('#users .row').count(),2);assert.equal(await p.locator('#tenantCount').innerText(),'2');checks.push('Admin login shows all tenants and global users in the independent management console');
 const parent=await browser.newPage();parent.on('pageerror',e=>errors.push(e.message));await login(parent,'parent.alpha','family-browser-123');await parent.waitForFunction(()=>window.__exam2pdfBootComplete&&state.studentReady);assert.equal((await parent.request.get(server.url+'/api/admin/overview')).status(),403);assert.equal((await parent.request.get(server.url+'/admin')).status(),403);checks.push('Family parents cannot enter the global administrator console or APIs');
 const user=(await server.accounts.db.prepare('select id from users where username=?').get('parent.alpha'));const row=p.locator('#users [data-user-id="'+user.id+'"]');
 await p.locator('[data-view=members]').click();assert.equal(await p.locator('#members').isVisible(),true);assert.equal(await p.locator('#households').isVisible(),false);
 await p.locator('#userSearch').fill('parent.beta');assert.equal(await p.locator('#users .row').count(),1);await p.locator('#userSearch').clear();
 await p.locator('#userStatus').selectOption('enabled');assert.equal(await p.locator('#users .row').count(),2);
 await p.locator('#userStatus').selectOption('disabled');assert.equal(await p.locator('#users .row').count(),0);await p.locator('#userStatus').selectOption('all');
 await row.locator('[data-toggle]').click();await p.locator('#confirmDialog[open] #confirmOk').click();await p.waitForFunction(id=>document.querySelector('[data-user-id="'+id+'"] [data-toggle]')?.textContent==='启用',user.id);assert.equal((await parent.request.get(server.url+'/api/session')).status(),401);
 await p.locator('#userStatus').selectOption('disabled');assert.equal(await p.locator('#users .row').count(),1);assert.equal(await row.isVisible(),true);
 await p.locator('#userStatus').selectOption('all');
 await row.locator('[data-toggle]').click();await p.locator('#confirmDialog[open] #confirmOk').click();await p.waitForFunction(id=>document.querySelector('[data-user-id="'+id+'"] [data-toggle]')?.textContent==='停用',user.id);
 let resetOperation;
 const loseResetReceipt=async route=>{
  if(route.request().method()!=='POST'||route.request().postDataJSON().action!=='password')return route.continue();
  resetOperation=route.request().postDataJSON().operationId;
  assert.equal((await route.fetch()).status(),200);
  await route.fulfill({status:502,json:{error:'Synthetic gateway timeout'}});
 };
 await p.route('**/api/admin/users',loseResetReceipt);
 await row.locator('[data-reset]').click();await p.locator('#resetPasswordValue').fill('family-replaced-123');await p.locator('#resetSubmit').click();await p.locator('#resetPasswordDialog').waitFor({state:'hidden',timeout:5000});
 await p.unroute('**/api/admin/users',loseResetReceipt);
 assert.ok(resetOperation);
 await login(parent,'parent.alpha','family-replaced-123');await parent.waitForFunction(()=>window.__exam2pdfBootComplete&&state.studentReady);checks.push('Global admin disables and re-enables a family account, revokes its session and reconciles a lost password reset response');
 assert.equal((await parent.request.get(server.url+'/api/admin/users?operationId='+resetOperation)).status(),403);
 await p.locator('[data-view=operators]').click();assert.equal(await p.locator('#members').isVisible(),false);
 await p.locator('#newAdmin').click();await p.locator('#createCancel').click();await p.locator('#createAdmin').waitFor({state:'hidden'});
 await p.locator('#newAdmin').click();await p.locator('#newUsername').fill('admin.second');await p.locator('#newName').fill('第二管理员');await p.locator('#newPassword').fill('second-admin-123');await p.locator('#createSubmit').click();await p.locator('#createAdmin').waitFor({state:'hidden'});await p.waitForFunction(()=>document.querySelectorAll('#admins .row').length===2);checks.push('Additional independent superadmins can be created and creation can be cancelled');
 await p.locator('#changePassword').click();await p.locator('#currentAdminPassword').fill('wrong-password');await p.locator('#newAdminPassword').fill('admin-replaced-123');await p.locator('#passwordSubmit').click();await p.locator('#passwordError').filter({hasText:'密码'}).waitFor();await p.locator('#currentAdminPassword').fill('admin-browser-123');await p.locator('#passwordSubmit').click();await p.waitForURL('**/login');await login(p,'admin','admin-replaced-123');await p.waitForURL('**/admin');await p.waitForFunction(()=>document.querySelectorAll('#tenants .row').length===2);checks.push('Admin password change validates the old password, revokes sessions and accepts the new password');
 const port=Number(new URL(server.url).port);await server.close();server=await startWebServer({...configuration,port});await p.reload();await p.waitForFunction(()=>document.querySelectorAll('#users .row').length===2);checks.push('Restart preserves administrator credentials and session instead of resetting from bootstrap environment');
 const receipt=await (await p.request.get(server.url+'/api/admin/users?operationId='+resetOperation)).json();
 assert.equal(receipt.action,'password');assert.equal(receipt.target,user.id);assert.deepEqual(receipt.result,{ok:true});
 const sent=[];
 await p.route('**/api/admin/textbooks?filename=*',route=>{
  const filename=new URL(route.request().url()).searchParams.get('filename');sent.push(filename);
  const failed=filename==='second.pdf'&&sent.filter(name=>name===filename).length===1;
  return route.fulfill({status:failed?422:200,json:failed?{error:'模拟导入失败'}:{books:sent.length,pages:sent.length,textPages:sent.length,ocrPages:0}});
 });
 await p.locator('[data-view=textbooks]').click();
 await p.locator('#textbookFiles').setInputFiles(['first.pdf','second.pdf'].map(name=>({name,mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7')})));
 await p.locator('#importTextbookFiles').click();await p.getByRole('button',{name:'续传未完成教材'}).waitFor();
 await p.reload();await p.locator('[data-view=textbooks]').click();
 await p.locator('#textbookImportResult').filter({hasText:'second.pdf（模拟导入失败）'}).waitFor({timeout:6000});
 await p.getByRole('button',{name:'续传未完成教材'}).click();
 await p.waitForFunction(()=>document.getElementById('textbookSelection').textContent.includes('second.pdf（已导入）'));
 assert.deepEqual(sent,['first.pdf','second.pdf','second.pdf']);checks.push('Partial textbook import resumes after reload and sends only unfinished files');
 for(const [label,width,height] of [['desktop',1440,900],['ipad-portrait',834,1194],['ipad-landscape',1194,834]]){
  await p.setViewportSize({width,height});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await p.screenshot({path:path.join(out,'admin-'+label+'.png'),fullPage:true});
 }
 checks.push('Global console is usable on PC and in iPad portrait and landscape');
 await p.locator('#logout').click();await p.waitForURL('**/login');assert.equal((await p.request.get(server.url+'/api/admin/overview')).status(),401);checks.push('Logout revokes the administrator session');assert.deepEqual(errors,[]);
 await fs.writeFile(path.join(out,'result.json'),JSON.stringify({status:'passed',engine:engine===webkit?'webkit':'chromium',checks,errors},null,2));console.log(JSON.stringify({status:'passed',checks,output:out}));
})().catch(async error=>{console.error(error.stack);if(out)await fs.writeFile(path.join(out,'result.json'),JSON.stringify({status:'failed',checks,errors,error:error.message},null,2));process.exitCode=1;}).finally(async()=>{await browser?.close();await server?.close();if(dir)await fs.rm(dir,{recursive:true,force:true});});
