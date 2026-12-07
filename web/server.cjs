const {RETAKE_FILE}=require('./core/question-feedback.cjs');
const http=require('node:http'),fs=require('node:fs/promises'),nativeFs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createHmac,randomBytes,randomUUID}=require('node:crypto');const {Accounts,fail}=require('./lib/accounts.cjs');const {TenantRegistry}=require('./lib/tenant.cjs');const {PdfService}=require('./lib/pdf.cjs');const {snapshotOf}=require('./core/record-snapshot.cjs');
const here=__dirname;
const legacyWorkspacePath='/docs/原型图.html';
const {WebAssets}=require('./lib/web-assets.cjs');
const {PracticeItemJobs}=require('./lib/practice-item-jobs.cjs');
const {AnswerReviewJobs}=require('./lib/answer-review-jobs.cjs');
const {Readable}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const {MAX_UNPACKED_BYTES}=require('./core/backup-service.cjs');
const MAX_BACKUP_UPLOAD_BYTES=MAX_UNPACKED_BYTES+16*1024*1024;
const {UUID_PATTERN}=require('./core/training-store.cjs');
const {createVoiceService}=require('./core/voice-tts.cjs');
const {readPublicMaterialPage}=require('./lib/practice-materials.cjs');
const textbooks=require('./lib/textbook-library.cjs');
const {sub2apiModelSettings,DEFAULT_REVIEW_VERIFIER_MODEL}=require('./lib/sub2api-model.cjs');
function loadEnvFile(file){try{const text=nativeFs.readFileSync(file,'utf8');for(const line of text.split(/\r?\n/)){const match=line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);if(match&&!process.env[match[1]])process.env[match[1]]=match[2].replace(/^['"]|['"]$/g,'');}}catch(error){if(error.code!=='ENOENT')throw error;}}
function sub2apiDefaults(options){
 const baseUrl=String(options.sub2apiBaseUrl||process.env.SUB2API_BASE_URL||'http://127.0.0.1:8080/v1').replace(/\/+$/,'');
 const apiKey=String(options.sub2apiApiKey||process.env.SUB2API_API_KEY||'').trim();
 if(!apiKey)return null;
 return {provider:'openai-compatible',...sub2apiModelSettings(options.sub2apiModel,process.env.SUB2API_MODEL),baseUrl,apiKey,allowInsecureHttp:baseUrl.startsWith('http://')};
}
const MIME={'.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.html':'text/html; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.woff2':'font/woff2'};
async function body(request,max=112*1024*1024){if(!String(request.headers['content-type']||'').startsWith('application/json'))throw fail('请求格式不支持',415);if(Number(request.headers['content-length']||0)>max)throw fail('请求过大，请拆分文件',413);let size=0,parts=[];for await(const part of request){size+=part.length;if(size>max)throw fail('请求过大，请拆分文件',413);parts.push(part);}try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw fail('请求内容无效');}}
const json=(response,status,value)=>{response.writeHead(status,{'content-type':'application/json; charset=utf-8'});response.end(JSON.stringify(value));};
function sharedAsset(name){return /^\/public\/shared\/(?:knowledge-[\w-]+\.(?:js|css)|student-focus\.js|read-aloud\.js|pi-workspace\.js|practice-workbench\.js|coaching-workbench\.js|page-reorder\.js|assets\/avatars\/student-(?:boy|girl)\.jpg)$/.test(name)||/^\/vendor\/cn-math-taxonomy\/assets\/vendor\/(?:cytoscape\.min|dagre\.min|cytoscape-dagre)\.js$/.test(name);}
async function masterKey(dataDir,value){if(value){const key=Buffer.from(value,'base64');if(key.length!==32)throw new Error('WEB_MASTER_KEY 必须是32字节base64密钥');return key;}const file=path.join(dataDir,'master.key');try{const key=await fs.readFile(file);if(key.length!==32)throw new Error('主密钥文件无效');return key;}catch(error){if(error.code!=='ENOENT')throw error;const key=randomBytes(32);await fs.writeFile(file,key,{flag:'wx',mode:0o600});return key;}}
function sanitize(error){if(error.code==='ENOENT')return '记录不存在或不属于当前家庭';return String(error.message||'操作失败').replace(/(?:file:\/\/)?\/(?:Users|Volumes|private|var|tmp|app)\/[^\s"'）]+/g,'[服务端路径]').slice(0,500);}
async function startWebServer(options={}){
 if(options.envFile)loadEnvFile(options.envFile);
 const dataDir=path.resolve(options.dataDir||process.env.WEB_DATA_DIR||path.join(here,'data'));await fs.mkdir(dataDir,{recursive:true,mode:0o700});const key=await masterKey(dataDir,options.masterKey||process.env.WEB_MASTER_KEY);
 const defaultAi=sub2apiDefaults(options),allowLocalBaseUrl=defaultAi?.baseUrl;const validateModelEndpoint=options.validateEndpoint||((value)=>require('./lib/public-fetch.cjs').validateEndpoint(value,{allowLocalBaseUrl}));
 const configuredVerifier=String(options.sub2apiReviewVerifierModel??process.env.SUB2API_REVIEW_VERIFIER_MODEL??'').trim();
 const verifierKey=String(options.sub2apiReviewVerifierApiKey??process.env.SUB2API_REVIEW_VERIFIER_API_KEY??'').trim();
 const verifierModel=configuredVerifier||(verifierKey?DEFAULT_REVIEW_VERIFIER_MODEL:'');
 if((defaultAi&&verifierModel&&!verifierKey)||(verifierKey&&!defaultAi))throw Error('批阅复核需要托管 AI 和专用密钥');
 const reviewVerifier=verifierModel?{reasoningEffort:undefined,...sub2apiModelSettings(verifierModel),apiKey:verifierKey}:null;
 const accounts=new Accounts(path.join(dataDir,'accounts.sqlite'));await accounts.bootstrapAdmin({username:options.adminUsername||process.env.WEB_ADMIN_USERNAME,password:options.adminPassword||process.env.WEB_ADMIN_PASSWORD,name:options.adminName||process.env.WEB_ADMIN_NAME||'超级管理员'});
 const practiceJobs=new PracticeItemJobs(path.join(dataDir,'practice-item-jobs.sqlite'),sanitize);
 const answerReviewJobs=new AnswerReviewJobs(path.join(dataDir,'answer-review-jobs.sqlite'),sanitize);
 const pdf=options.pdf||new PdfService(),pdfQueue=pdf.run ? pdf : new PdfService(),registry=new TenantRegistry({root:dataDir,key,accounts,pdf,pdfQueue,fetchImpl:options.fetchImpl,validateEndpoint:validateModelEndpoint,defaultAi,allowLocalBaseUrl,reviewVerifier,practiceJobs});
 const assets=new WebAssets();
 const voice=options.voiceService||createVoiceService({environment:options.voiceEnvironment||process.env});
 const downloads=new Map(),temp=await fs.mkdtemp(path.join(os.tmpdir(),'sun-web-files-')),rates=new Map(),backupUploads=new Set();let closed=false,origin=options.publicOrigin||process.env.PUBLIC_ORIGIN||null;
 const registration=options.registration??process.env.WEB_REGISTRATION!=='closed';
 function limit(key,max,windowMs){const now=Date.now();for(const [k,row]of rates)if(row.until<now)rates.delete(k);const row=rates.get(key)||{count:0,until:now+windowMs};row.count++;rates.set(key,row);if(row.count>max)throw fail('尝试过于频繁，请稍后再试',429);}
 async function sessionContext(token,tenant){
  return tenant.manage(async()=>{
   const roster=await tenant.rawStudents.list();
   const session=accounts.session(token);
   if(!roster.some(student=>student.id===session.studentId)){
    if(session.role!=='parent')throw fail('孩子账号关联学生已不存在，请联系家长',403);
    const initial=session.studentId===null?roster.find(student=>student.id===tenant.initialStudentId):null;
    const fallback=initial||roster[0];
    if(!fallback)throw fail('未找到家庭学生，请刷新后重试',409);
    Object.assign(session,accounts.select(session,fallback.id));
   }
   return {session,roster};
  });
 }
 const timer=setInterval(()=>{for(const [id,file]of downloads)if(file.expiresAt<Date.now()){downloads.delete(id);void fs.rm(file.path,{force:true});}},30000);timer.unref();
 const server=http.createServer(async(request,response)=>{
  const requestAbort=new AbortController();response.once('close',()=>{if(!response.writableEnded)requestAbort.abort();});
  response.setHeader('cache-control','no-store');response.setHeader('x-content-type-options','nosniff');response.setHeader('x-frame-options','DENY');response.setHeader('referrer-policy','same-origin');
  try{
   const configured=new URL(origin);if(String(request.headers.host)!==configured.host)throw fail('请使用配置的工作台访问地址',403);
   const url=new URL(request.url,origin),name=decodeURIComponent(url.pathname);if(request.method==='POST'&&request.headers.origin!==origin)throw fail('请求来源无效',403);
   const ip=request.socket.remoteAddress||'unknown';
   if(request.method==='GET'&&name==='/health'){json(response,200,{ok:true,version:require('./package.json').version,ai:defaultAi?{managed:true,provider:'sub2api',model:defaultAi.model,reasoningEffort:defaultAi.reasoningEffort,...(reviewVerifier?{reviewVerifier:reviewVerifier.model}:{})}:{managed:false}});return;}
   if(request.method==='GET'&&(name==='/'||name==='/login')){response.setHeader('content-type',MIME['.html']);const html=(await fs.readFile(path.join(here,'public/login.html'),'utf8')).replace('data-registration="true"','data-registration="'+registration+'"');response.end(html);return;}
   if(request.method==='GET'&&['/public/login.js','/public/login.css','/public/theme.css','/public/confirm-dialog.js'].includes(name)){await assets.send(request,response,path.join(here,name),MIME[path.extname(name)]);return;}
   if(request.method==='POST'&&['/api/register','/api/login'].includes(name)){
    const input=await body(request,8192);limit('auth:'+ip,60,60000);
    if(name==='/api/register'){if(!registration)throw fail('新家庭注册已关闭，请联系服务管理员',403);limit('register:'+ip,5,3600000);const record=await accounts.register(input);await registry.get(record.tenantId);json(response,201,{ok:true});return;}
    limit('login:'+ip+':'+String(input.username).toLowerCase(),8,60000);
    const login=await accounts.login(input.username,input.password);
    if(login.session.role!=='admin'){
     const tenant=await registry.get(login.session.tenantId);
     if(login.session.role==='parent')login.session=(await sessionContext(login.token,tenant)).session;
    }
    response.setHeader('set-cookie','sun_web='+login.token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800'+(configured.protocol==='https:'?'; Secure':''));json(response,200,{csrf:login.session.csrf,role:login.session.role,generation:login.session.generation});return;
   }
   if(name.startsWith('/api/pair')){json(response,404,{error:'本站使用账号登录，没有设备配对入口'});return;}
   const token=String(request.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith('sun_web='))?.slice(8);
   let session;
   try{session=accounts.session(token);}catch(error){if(request.method==='GET'&&['/admin','/app',legacyWorkspacePath].includes(name)){response.writeHead(302,{location:'/login'});response.end();return;}throw error;}
   if(request.method==='POST'&&request.headers['x-csrf-token']!==session.csrf)throw fail('会话校验失败，请刷新后重试',403);
   if(request.method==='POST'&&name==='/api/logout'){accounts.logout(token);response.setHeader('set-cookie','sun_web=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'+(configured.protocol==='https:'?'; Secure':''));json(response,200,{ok:true});return;}
   if(request.method==='GET'&&name===legacyWorkspacePath){response.writeHead(302,{location:'/app'});response.end();return;}
   if(request.method==='GET'&&name==='/app'&&session.role==='admin'){response.writeHead(302,{location:'/admin'});response.end();return;}
   if(request.method==='GET'&&['/public/admin.js','/public/admin.css'].includes(name)){accounts.admin(session);await assets.send(request,response,path.join(here,name),MIME[path.extname(name)]);return;}
   if(name==='/admin'||name.startsWith('/api/admin/')){
    accounts.admin(session);
    if(request.method==='GET'&&name==='/admin'){response.setHeader('content-type',MIME['.html']);response.end(await fs.readFile(path.join(here,'public/admin.html')));return;}
    if(request.method==='GET'&&name==='/api/admin/overview'){
     const tenants=await Promise.all(accounts.listTenants(session).map(async tenant=>{
      const library=path.join(dataDir,'tenants',tenant.id,'library');
      const count=async directory=>{try{return (await fs.readdir(path.join(library,directory),{withFileTypes:true})).filter(e=>e.isDirectory()&&/^[a-f0-9-]{36}$/.test(e.name)).length;}catch(e){if(e.code==='ENOENT')return 0;throw e;}};
      let studentCount=0;try{const students=JSON.parse(await fs.readFile(path.join(library,'students.json'),'utf8'));if(Array.isArray(students))studentCount=students.length;}catch(e){if(e.code!=='ENOENT')throw e;}
      const [paperCount,answerCount]=await Promise.all([count('posts'),count('answers')]);return {...tenant,studentCount,paperCount,answerCount};
     }));
     const current=accounts.session(token);accounts.admin(current);json(response,200,{admin:{id:session.userId,username:session.username,name:session.name},tenants,users:accounts.listUsers(current),admins:accounts.listAdmins(current)});return;
    }
    if(name==='/api/admin/textbooks'&&request.method==='GET'){
     json(response,200,textbooks.libraryStats(dataDir));return;
    }
    if(name==='/api/admin/textbooks'&&request.method==='POST'){
     const filename=url.searchParams.get('filename')||'';
     if(!filename||filename.length>180||path.basename(filename)!==filename||/[\\\x00-\x1f]/.test(filename)||!filename.toLowerCase().endsWith('.pdf'))throw fail('请选择 PDF 文件',400);
     if(request.headers['content-type']!=='application/pdf')throw fail('请上传 PDF',415);
     const folder=await fs.mkdtemp(path.join(temp,'book-'));
     try {
      const file=await fs.open(path.join(folder,filename),'wx',0o600);
      try {
       let size=0;
       for await(const chunk of request){
        size+=chunk.length;
        if(size>200*1024*1024)throw fail('单个教材须小于 200 MB',413);
        await file.writeFile(chunk);
       }
      } finally {await file.close();}
      accounts.admin(accounts.session(token));
      const {execFile}=require('node:child_process');
      const run=require('node:util').promisify(execFile);
      try {
       await pdfQueue.run(()=>run(process.execPath,[path.join(here,'scripts/import-textbook-library.cjs'),'--data-dir',dataDir,'--archive-root',folder,'--source-name','管理员补书'],{timeout:300000,maxBuffer:1000000}));
      } catch (error) {if(error.status)throw error;throw fail('教材导入失败，请核对 PDF 是否完整且可打开。',422);}
      accounts.admin(accounts.session(token));
      json(response,200,textbooks.libraryStats(dataDir));return;
     } finally {await fs.rm(folder,{recursive:true,force:true});}
    }
    if(request.method==='GET'&&name==='/api/admin/users'){
     const id=url.searchParams.get('operationId');if(!UUID_PATTERN.test(id||''))throw fail('管理操作编号无效');
     json(response,200,accounts.adminReceipt(session,id));return;
    }
    if(request.method==='POST'&&name==='/api/admin/users'){
     const input=await body(request,8192);limit('admin:'+session.id,30,60000);const current=accounts.session(token);accounts.admin(current);let result;
     let receipt;
     if(input.operationId!==undefined){
      if(typeof input.operationId!=='string'||!UUID_PATTERN.test(input.operationId))throw fail('管理操作编号无效');
      const target=input.action==='create-admin'?String(input.username||'').trim().toLowerCase():input.action==='change-password'?current.userId:String(input.id||'');
      const fingerprint=createHmac('sha256',key).update(JSON.stringify(['admin-operation',current.userId,input.action,target,input.name,input.disabled,input.password,input.currentPassword])).digest('hex');
      receipt={id:input.operationId,action:input.action,target,fingerprint};
     }
     if(input.action==='create-admin')result=await accounts.createAdmin(current,input,receipt);
     else if(input.action==='disabled'||input.action==='admin-disabled'){if(typeof input.disabled!=='boolean')throw fail('账号状态必须为布尔值');result=input.action==='disabled'?accounts.setUserDisabledByAdmin(current,input.id,input.disabled,receipt):accounts.setAdminDisabled(current,input.id,input.disabled,receipt);}
     else if(input.action==='password')result=await accounts.resetUserPasswordByAdmin(current,input.id,input.password,receipt);
     else if(input.action==='change-password')result=await accounts.changeAdminPassword(current,input.currentPassword,input.password,receipt);
     else throw fail('管理员操作无效');
     json(response,input.action==='create-admin'?201:200,result);return;
    }
    throw fail('管理员入口不存在',404);
   }
   if(session.role==='admin'){
    if(request.method==='GET'&&name==='/api/session'){json(response,200,{csrf:session.csrf,deviceId:session.id,userId:session.userId,role:'admin',studentId:null,generation:0,tenantId:null,tenantName:'系统管理',name:session.name,username:session.username,students:[]});return;}
    throw fail('超级管理员请使用 /admin 管理台',403);
   }
   if(request.method==='GET'&&name==='/api/voice/status'){json(response,200,voice.status());return;}
   if(request.method==='POST'&&name==='/api/voice/speak'){
    const input=await body(request,8192);limit('voice:'+session.id,90,60000);
    const audio=await voice.synthesize(input.text,{signal:requestAbort.signal});
    response.writeHead(200,{'content-type':'audio/mpeg','content-length':audio.length});response.end(audio);return;
   }
   const tenant=await registry.get(session.tenantId);
   const authenticated=await sessionContext(token,tenant);session=authenticated.session;const {roster}=authenticated;
   if(request.method==='GET'&&name==='/api/session'){json(response,200,{csrf:session.csrf,deviceId:session.id,userId:session.userId,role:session.role,studentId:session.studentId,generation:session.generation,tenantId:session.tenantId,tenantName:session.tenantName,childPhotoAutoReview:accounts.childPhotoAutoReview(session.tenantId),automationSettings:accounts.automationSettings(session.tenantId),name:session.name,username:session.username,students:roster.filter(s=>session.role==='parent'||s.id===session.studentId).map(s=>({...s,_snapshot:snapshotOf(s)})),change:tenant.change});return;}
   if(request.method==='GET'&&(name==='/api/textbooks'||name.startsWith('/api/textbooks/'))){
    accounts.parent(session);
    if(name==='/api/textbooks'){
     const q=(url.searchParams.get('q')||'').trim().slice(0,120);
     const subject=url.searchParams.get('subject')||undefined;
     const grade=url.searchParams.get('grade')||undefined;
     const pageOffset=Number(url.searchParams.get('pageOffset')||0);
     if(!Number.isSafeInteger(pageOffset)||pageOffset<0)throw fail('匹配页起点无效',400);
     const books=textbooks.listBooks(dataDir,{q,grade,subject,limit:500});
     const matches=q?textbooks.searchPages(dataDir,{q,grade,subject,offset:pageOffset,limit:31}):[];
     const pages=matches.slice(0,30).map(({bookId,pdfPage,title,pageCount,edition})=>({bookId,pdfPage,title,pageCount,edition}));
     json(response,200,{books,pages,pageOffset,nextPageOffset:matches.length>30?pageOffset+30:null,stats:textbooks.libraryStats(dataDir)});return;
    }
    const original=name.match(/^\/api\/textbooks\/([a-f0-9]{64})\/original\.pdf$/);
    if(original){
     const [book]=textbooks.listBooks(dataDir,{bookId:original[1],limit:1});
     if(!book)throw fail('教材原件不存在',404);
     const file=path.join(textbooks.directoryFor(dataDir),'books',book.bookId+'.pdf');
     await textbooks.verifiedPdf(file,book.bookId);
     accounts.parent(accounts.session(token));
     response.writeHead(200,{'content-type':'application/pdf','content-disposition':"inline; filename*=UTF-8''"+encodeURIComponent(book.title+'.pdf')});
     await require('node:stream/promises').pipeline(nativeFs.createReadStream(file),response);
     return;
    }
    const ref=name.match(/^\/api\/textbooks\/([a-f0-9]{64})\/pages\/([1-9]\d{0,5})$/);
    if(!ref)throw fail('教材页不存在',404);
    const bytes=await textbooks.renderPage(dataDir,ref[1],Number(ref[2]),pdfQueue);
    if(!bytes)throw fail('教材页不存在',404);
    accounts.parent(accounts.session(token));
    response.setHeader('content-type','image/png');response.end(bytes);return;
   }
   if(name==='/api/members'){
    if(request.method==='GET'){json(response,200,{members:accounts.members(session)});return;}
    if(request.method==='POST'){
     accounts.parent(session);
     const input=await body(request,8192);
     limit('members:'+session.id,30,60000);
     const result=await tenant.manage(async()=>{
      const current=accounts.session(token);
      accounts.parent(current);
      if(input.action==='create'){
       if(input.role==='child'&&!(await tenant.rawStudents.list()).some(s=>s.id===input.studentId))throw fail('请选择本家庭的学生');
       return accounts.createMember(current,input);
      }
      if(input.action==='rebind-student'){
       const validId=value=>typeof value==='string'&&UUID_PATTERN.test(value);
       if(!validId(input.id)||!validId(input.studentId)||
          !(input.expectedStudentId===null||validId(input.expectedStudentId)))throw fail('学生关联参数无效');
       if(!(await tenant.rawStudents.list()).some(student=>student.id===input.studentId))throw fail('请选择本家庭的学生');
       return accounts.rebindStudent(current,input);
      }
      if(input.action==='password')return accounts.resetPassword(current,input.id,input.password);
      if(input.action==='disabled')return accounts.setDisabled(current,input.id,Boolean(input.disabled));
      throw fail('账号操作无效');
     });
     json(response,input.action==='create'?201:200,result);return;
    }
   }
   const guard=()=>{if(closed)throw fail('服务已关闭',503);const current=accounts.session(token);if(current.studentId!==session.studentId||current.generation!==session.generation)throw fail('登录或当前学生已变化，请刷新',409);};
   const reviewSource=async(answerId)=>{
    const {record,source}=await tenant.rawAnswers.getAiReviewSource(answerId);
    if(record.studentId!==session.studentId)throw fail('当前学生的作答不存在',404);
    let linkedRevision=null;
    if(record.linkedPostId){
     const linked=await tenant.rawPosts.readPost(record.linkedPostId).catch(error=>{if(error.code!=='ENOENT')throw error;return null;});
     if(linked?.studentId===session.studentId)linkedRevision=linked._revision;
    }
    return {record,answerSnapshot:snapshotOf(record),sourceSnapshot:snapshotOf({answerSnapshot:snapshotOf(source),linkedRevision})};
   };
   function submitReview(answerId,requestId,sourceSnapshot,authorizeReview){
    const epoch=tenant.epoch;
    const reviewGuard=()=>{
     if(closed)throw fail('服务已关闭',503);
     if(tenant.epoch!==epoch)throw fail('当前家庭资料已更新，请重新批阅',409);
     authorizeReview();
    };
    return answerReviewJobs.submit(session,{answerId,requestId},sourceSnapshot,async(signal,onReviewProgress,job)=>{
     const checkSource=async()=>{
      reviewGuard();
      const source=await reviewSource(answerId);
      if(source.sourceSnapshot!==sourceSnapshot)throw fail('作答或关联原卷已变化，请重新打开后批阅',409);
      reviewGuard();
      return source.record;
     };
     try{
      const automaticFeedback=await tenant.manage(async()=>{
       const record=await checkSource();
       return record.reviewStatus==='pending' && record.childPhotoFeedback===true && accounts.automationSettings(session.tenantId).feedback;
      });
      // The family may authorize this single background operation on a submitted photo.
      // Client RPCs still run exclusively with the authenticated role.
      const draft=await tenant.execute('answers:ai-review',[answerId],{...session,role:'parent',guard:reviewGuard,signal,onReviewProgress,automaticFeedback});
      await tenant.manage(async()=>{
       await checkSource();
       await tenant.rawAnswers.saveAiReviewDraft(answerId,{sourceSnapshot,draft,job:{...job,state:'complete',finishedAt:Date.now()}});
       if(automaticFeedback && accounts.automationSettings(session.tenantId).feedback){
        await tenant.rawAnswers.publishAutomaticFeedback(answerId,sourceSnapshot,draft);
       }
      });
      return draft;
     }finally{tenant.change++;}
    });
   }
   async function childAnswerState(answer,schedule=false){
    if(answer.reviewStatus==='confirmed')return 'confirmed';
    if(answer.reviewStatus==='draft')return 'awaiting_parent';
    const {sourceSnapshot}=await reviewSource(answer.id);
    let status=answerReviewJobs.status(session,answer.id,sourceSnapshot);
    if(!status&&await tenant.rawAnswers.readAiReviewDraft(answer.id,sourceSnapshot))status='complete';
    const feedbackEnabled=answer.childPhotoFeedback && accounts.automationSettings(session.tenantId).feedback;
    if(!status&&schedule&&(feedbackEnabled || (answer.childPhotoAutoReview&&accounts.childPhotoAutoReview(session.tenantId)))){
     const requestId='child-photo:'+answer.id;
     if(!answerReviewJobs.hasRequest(session,requestId)){
      const requireManagedAi=()=>{if(!defaultAi)throw fail('托管 AI 服务尚未就绪，请联系服务管理员',503);};
      status=submitReview(answer.id,requestId,sourceSnapshot,requireManagedAi).state;
     }
    }
    return ({pending:'processing',complete:'awaiting_parent',failed:'needs_parent'})[status]||'submitted';
   }
   if(name==='/api/answer-review-statuses'&&request.method==='GET'){
    accounts.parent(session);
    if(url.searchParams.get('generation')!==String(session.generation))throw fail('当前学生已变化，请刷新',409);
    const ids=(url.searchParams.get('ids')||'').split(',');
    if(ids.length>10||ids.some(id=>!UUID_PATTERN.test(id)))throw fail('作答编号无效');
    const statuses=await tenant.manage(async()=>{
     guard();
     const rows=await Promise.all([...new Set(ids)].map(async id=>{
      const source=await reviewSource(id).catch(error=>{if(error.code==='ENOENT'||error.status===404)return null;throw error;});
      if(!source)return null;
      const status=answerReviewJobs.status(session,id,source.sourceSnapshot);
      const restored=status?null:await tenant.rawAnswers.readAiReviewDraft(id,source.sourceSnapshot);
      return restored||status?[id,status||'complete']:null;
     }));
     guard();
     return Object.fromEntries(rows.filter(Boolean));
    });
    json(response,200,statuses);return;
   }
   if(name==='/api/backup/restore'&&request.method==='POST'){
    accounts.parent(session);
    if(url.searchParams.get('generation')!==String(session.generation))throw fail('当前学生已变化，请刷新',409);
    if(request.headers['x-backup-confirmed']!=='true')throw fail('请确认恢复家庭备份');
    if(request.headers['content-type']!=='application/gzip')throw fail('请上传 tar.gz 家庭备份',415);
    if(Number(request.headers['content-length'])>MAX_BACKUP_UPLOAD_BYTES)throw fail('备份压缩文件太大',413);
    if(backupUploads.has(session.tenantId))throw fail('此家庭已有备份正在恢复',409);
    backupUploads.add(session.tenantId);
    let directory;
    try{
     directory=await fs.mkdtemp(path.join(temp,'restore-'));
     const file=path.join(directory,'backup.tar.gz');
     let received=0;
     async function* archive(){
      for await(const chunk of request.iterator({destroyOnReturn:false})){
       received+=chunk.length;
       if(received>MAX_BACKUP_UPLOAD_BYTES)throw fail('备份压缩文件太大',413);
       yield chunk;
      }
     }
     await pipeline(Readable.from(archive()),nativeFs.createWriteStream(file,{flags:'wx',mode:0o600}),{signal:requestAbort.signal});
     const result=await tenant.restoreUploadedBackup(file,()=>{
      guard();
      if(requestAbort.signal.aborted)throw fail('备份上传已取消',409);
     },()=>{
      practiceJobs.clearTenant(session.tenantId);
      answerReviewJobs.clearTenant(session.tenantId);
     });
     json(response,200,result);
    }finally{
     backupUploads.delete(session.tenantId);
     if(directory)await fs.rm(directory,{recursive:true,force:true});
    }
    return;
   }
   if(name==='/api/answer-review-jobs'&&['GET','POST'].includes(request.method)){
    accounts.parent(session);
    const input=request.method==='POST'?await body(request,4096):Object.fromEntries(url.searchParams);
    const {answerId,snapshot,requestId}=input;
    if(String(input.generation)!==String(session.generation))throw fail('当前学生已变化，请刷新',409);
    if(typeof answerId!=='string'||!UUID_PATTERN.test(answerId))throw fail('作答编号无效');
    const result=await tenant.manage(async()=>{
     guard();
     const {answerSnapshot,sourceSnapshot}=await reviewSource(answerId);
     guard();
     if(request.method==='GET'){
      if(requestId!==undefined&&!UUID_PATTERN.test(requestId))throw fail('批阅请求参数无效');
      const result=answerReviewJobs.get(session,answerId,sourceSnapshot,requestId);
      if(!result.draft){
       const saved=await tenant.rawAnswers.readAiReviewDraft(answerId,sourceSnapshot);
       if(saved){result.draft=saved.draft;if(!requestId&&!result.job)result.job=saved.job;}
       else if(!result.job&&!requestId){
        const post=await tenant.rawAnswers.readPost(answerId);
        if(post.autoFeedback && post.reviewRevision===1){
         const published=await tenant.rawAnswers.readAutomaticFeedbackDraft(answerId,post.autoFeedback.sourceSnapshot);
         if(published){result.draft=published.draft;result.job=published.job;}
        }
       }
      }
      return {answerSnapshot,...result};
     }
     if(typeof snapshot!=='string'||!/^[a-f0-9]{64}$/.test(snapshot)||typeof requestId!=='string'||!UUID_PATTERN.test(requestId))throw fail('批阅请求参数无效');
     if(snapshot!==answerSnapshot)throw fail('作答已变化，请重新打开后批阅',409);
     const parentReviewGuard=()=>{accounts.parent(accounts.session(token));};
     return {answerSnapshot,job:submitReview(answerId,requestId,sourceSnapshot,parentReviewGuard)};
    });
    guard();json(response,request.method==='POST'?202:200,result);return;
   }
   if(name==='/api/practice-item-jobs'){
    accounts.parent(session);
    const outcome=(record,resultSnapshot)=>{
     const message=record.quality?.repairIssue;
     return {state:message?'rejected':'complete',resultSnapshot,message:message?sanitize({message}):null};
    };
    const recover=record=>{
     const receipt=record.itemJobReceipt;
     if(receipt&&receipt.revision===record._revision)practiceJobs.recover(session,record.id,receipt.id,outcome(record,snapshotOf(record)));
    };
    if(request.method==='GET'){
     if(url.searchParams.get('generation')!==String(session.generation))throw fail('当前学生已变化，请刷新',409);
     let jobs=practiceJobs.list(session);
     if(jobs.some(job=>job.state==='failed')){
      const failedIds=new Set(jobs.filter(job=>job.state==='failed').map(job=>job.trainingId));
      for(const record of await tenant.rawTrainings.list())if(record.studentId===session.studentId&&failedIds.has(record.id))recover(record);
      jobs=practiceJobs.list(session);
     }
     guard();json(response,200,{jobs});return;
    }
    if(request.method==='POST'){
     const input=await body(request,4096);
     if(input.generation!==session.generation)throw fail('当前学生已变化，请刷新',409);
     const {trainingId,itemId,snapshot,action,retryId,note}=input;
     if(typeof trainingId!=='string'||!UUID_PATTERN.test(trainingId)||typeof itemId!=='string'||!itemId||itemId.length>80||
       typeof snapshot!=='string'||!/^[a-f0-9]{64}$/.test(snapshot)||!['recheck','revise','replace'].includes(action)||
       retryId!==undefined&&(typeof retryId!=='string'||!UUID_PATTERN.test(retryId))||note!==undefined&&(typeof note!=='string'||note.length>200||action!=='recheck'))throw fail('题目请求参数无效');
     const job=await tenant.manage(async()=>{
      guard();
      const record=await tenant.rawTrainings.get(trainingId);
      if(record.studentId!==session.studentId)throw fail('练习不存在',404);
      if(record.status!=='draft'||!record.context||!record.questions.some(question=>question.itemId===itemId))throw fail('请选择草稿中的原题',409);
      guard();
      recover(record);
      return practiceJobs.submit(session,{trainingId,itemId,snapshot,action,retryId},snapshotOf(record),async(signal,onPracticeProgress,practiceItemJobId)=>{
       const result=await tenant.execute('training:recheck',[trainingId,snapshot,{itemId,action,note:note?.trim()}],{...session,guard,signal,onPracticeProgress,practiceItemJobId});
       return outcome(result,result._snapshot);
      });
     });
     json(response,202,{job});return;
    }
   }
   if(request.method==='POST'&&name==='/api/rpc'){
    const input=await body(request),args=Array.isArray(input.args)?input.args:[];if(args.length>8||typeof input.channel!=='string')throw fail('请求参数无效');if(input.generation!==session.generation)throw fail('另一页面切换了学生，请刷新核对后重试',409);
    const context={...session,signal:requestAbort.signal,expected:input.expected||{},guard};
    if(['answers:ai-review','training:prepare-checked','training:recheck','training:recover-draft'].includes(input.channel)&&request.headers.accept==='application/x-ndjson'){
     accounts.parent(session);
     response.writeHead(200,{'content-type':'application/x-ndjson; charset=utf-8','x-accel-buffering':'no'});
     response.flushHeaders();
     let lastUpdate=0,lastPhase,lastCompleted;
     const send=event=>{if(!response.destroyed&&!response.writableNeedDrain)response.write(JSON.stringify(event)+'\n');};
     const heartbeat=setInterval(()=>send({type:'keepalive'}),15000);
     try{
      const onProgress=progress=>{
       if(progress.phase===lastPhase&&progress.completed===lastCompleted&&progress.checked==null&&Date.now()-lastUpdate<500)return;
       lastUpdate=Date.now();lastPhase=progress.phase;lastCompleted=progress.completed;send({type:'progress',...progress});
      };
      const result=await tenant.execute(input.channel,args,{...context,onReviewProgress:onProgress,onPracticeProgress:onProgress});
      response.end(JSON.stringify({type:'result',result,change:tenant.change})+'\n');
     }catch(error){
      if(!response.destroyed)response.end(JSON.stringify({type:'error',error:sanitize(error),status:error.status||400})+'\n');
     }finally{clearInterval(heartbeat);}
     return;
    }
    let result;
    if(input.channel==='students:context'||input.channel==='students:list'){const rows=roster.filter(s=>session.role==='parent'||s.id===session.studentId).map(s=>({...s,_snapshot:snapshotOf(s)}));result=input.channel==='students:list'?rows:{studentId:session.studentId,students:rows,role:session.role};}
    else if(input.channel==='students:set-active'){
     if(session.role!=='parent')throw fail('孩子不能切换其他学生',403);
     result=await tenant.manage(async()=>{
      const latestRoster=await tenant.rawStudents.list();
      context.guard();
      if(!latestRoster.some(student=>student.id===args[0]))throw fail('请选择本家庭学生');
      return {...accounts.select(session,args[0]),students:latestRoster.map(s=>({...s,_snapshot:snapshotOf(s)})),role:session.role};
     });
    }
    else if(input.channel==='family:set-automation'){
     result=await tenant.manage(()=>{
      context.guard();
      const settings=accounts.setAutomation(accounts.session(token),args[0],args[1]);
      tenant.change++;
      return settings;
     });
    }
    else if(input.channel==='family:set-child-photo-review'){
     result=await tenant.manage(()=>{
      context.guard();
      const enabled=accounts.setChildPhotoAutoReview(accounts.session(token),args[0]);
      tenant.change++;
      return enabled;
     });
    }else result=await tenant.execute(input.channel,args,context);
    if(session.role==='child'&&['answers:list','answers:get','answers:create','answers:upload-receipt'].includes(input.channel)){
     await tenant.manage(async()=>{
      guard();
      if(Array.isArray(result))await Promise.all(result.map(async answer=>{answer.childReviewState=await childAnswerState(answer);}));
      else if(result.post)result.post.childReviewState=await childAnswerState(result.post,true);
      else if(result.id)result.childReviewState=await childAnswerState(result);
      guard();
     });
    }
    if(input.channel==='backup:restore'){
     practiceJobs.clearTenant(session.tenantId);
     answerReviewJobs.clearTenant(session.tenantId);
    }
    if(input.channel==='answers:delete')answerReviewJobs.clearAnswer(session,args[0]);
    const current=accounts.session(token);if(!['students:set-active','backup:restore'].includes(input.channel)&&current.generation!==session.generation)throw fail('当前学生已变化，请刷新',409);
    if(result&&(Buffer.isBuffer(result.bytes)||result.filePath)){
     const exportEpoch=tenant.epoch;
     if(downloads.size>=100){const oldest=downloads.keys().next().value;await fs.rm(downloads.get(oldest).path,{force:true});downloads.delete(oldest);}
     const id=randomBytes(24).toString('hex'),file=path.join(temp,id);if(result.filePath){await fs.rename(result.filePath,file);if(result.cleanupDirectory)await fs.rm(result.cleanupDirectory,{recursive:true,force:true});}else await fs.writeFile(file,result.bytes);
     try{if(accounts.session(token).generation!==session.generation||tenant.epoch!==exportEpoch)throw fail('家庭或学生资料已变化，请重新导出',409);}catch(error){await fs.rm(file,{force:true});throw error;}
     const inline=input.channel==='training:print'
      || (['posts:pdf','answers:export-pdf'].includes(input.channel)&&args[3]?.print===true)
      || (['workspace:export-pdf','mistakes:export-pdf'].includes(input.channel)&&args[1]?.print===true);
     downloads.set(id,{path:file,name:result.name,mime:result.mime,inline,tenantId:session.tenantId,userId:session.userId,sessionId:session.id,studentId:session.studentId,epoch:exportEpoch,expiresAt:Date.now()+120000});result={canceled:false,download:'/api/files/'+id,name:result.name,...(inline?{inline:true}:{})};
    }
    json(response,200,{result,change:tenant.change});return;
   }
   if(request.method==='GET'&&name.startsWith('/api/materials/')){
    accounts.parent(session);
    const hash=name.slice('/api/materials/'.length);
    if(!/^[0-9a-f]{64}$/.test(hash))throw fail('教材页不存在',404);
    const bytes=await readPublicMaterialPage(dataDir,hash);
    if(!bytes)throw fail('教材页不存在',404);
    accounts.parent(accounts.session(token));
    response.setHeader('content-type','image/png');response.end(bytes);return;
   }
   if(request.method==='GET'&&name.startsWith('/api/media/')){const [id,file,...extra]=name.slice(11).split('/');if(extra.length||(!/^page-\d{3}\.(?:jpe?g|png|webp)$/i.test(file||'')&&!RETAKE_FILE.test(file||'')))throw fail('图片路径无效');const data=await tenant.media(id,file,{...session,guard:async()=>{if(accounts.session(token).generation!==session.generation)throw fail('学生或资料已变化，请刷新',409);}});if(accounts.session(token).generation!==session.generation)throw fail('学生或资料已变化，请刷新',409);response.setHeader('content-type',data.mime);response.end(data.data);return;}
   if(request.method==='GET'&&name.startsWith('/api/files/')){const file=downloads.get(name.slice(11));if(!file||file.tenantId!==session.tenantId||file.userId!==session.userId||file.sessionId!==session.id||file.studentId!==session.studentId||file.epoch!==tenant.epoch||file.expiresAt<Date.now())throw fail('下载链接不存在或已失效',404);response.writeHead(200,{'content-type':file.mime||'application/pdf','content-disposition':(file.inline?'inline':'attachment')+"; filename*=UTF-8''"+encodeURIComponent(file.name||'download.pdf')});const stream=nativeFs.createReadStream(file.path);stream.on('error',()=>response.destroy());response.once('close',()=>stream.destroy());stream.pipe(response);return;}
   if(request.method==='GET'&&name==='/app'){
    await assets.send(request,response,path.join(here,'public/workspace.html'),MIME['.html'],{cache:false});return;
   }
   if(request.method==='GET'&&['/public/web-bridge.js','/public/accounts-ui.js','/public/child-home.js','/public/question-feedback.js','/public/workspace.css','/public/workspace-base.css','/public/workspace.js'].includes(name)){await assets.send(request,response,path.join(here,name),MIME[path.extname(name)]);return;}
   if(request.method==='GET'&&sharedAsset(name)){await assets.send(request,response,path.join(here,name),MIME[path.extname(name)]||'application/octet-stream');return;}
   if(request.method==='GET'&&/^\/node_modules\/katex\/dist\/(?:katex\.min\.(?:js|css)|contrib\/auto-render\.min\.js|fonts\/[\w-]+\.woff2)$/.test(name)){await assets.send(request,response,path.join(here,name),MIME[path.extname(name)]);return;}
   json(response,404,{error:'入口不存在'});
  }catch(error){if(response.headersSent){response.destroy();return;}const status=error.status||(error.code==='ENOENT'?404:/不属于|权限/.test(error.message)?403:400);json(response,status,{error:sanitize(error)});}
 });server.requestTimeout=150000;server.headersTimeout=15000;
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(options.port??Number(process.env.PORT||3004),options.host||process.env.HOST||'0.0.0.0',()=>{server.removeListener('error',reject);resolve();});});
 origin ||= 'http://127.0.0.1:'+server.address().port;const configured=new URL(origin);if(!['http:','https:'].includes(configured.protocol)||configured.pathname!=='/'||configured.search||configured.hash||configured.username||configured.password)throw new Error('PUBLIC_ORIGIN 必须是完整站点源地址');origin=configured.origin;
 return {url:origin,dataDir,accounts,registry,pdf,async close(){closed=true;clearInterval(timer);await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});await Promise.all([practiceJobs.close(),answerReviewJobs.close()]);await pdf.close();if(pdfQueue!==pdf)await pdfQueue.close();accounts.close();await fs.rm(temp,{recursive:true,force:true});}};
}
if(require.main===module){loadEnvFile(process.env.WEB_ENV_FILE||path.join(here,'.env.local'));startWebServer().then(server=>{console.log('家庭工作台 Web 已启动：'+server.url);let closing=false;for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{if(closing)return;closing=true;void server.close().then(()=>process.exit(0));});}).catch(error=>{console.error(error.message);process.exitCode=1;});}
module.exports={startWebServer};
