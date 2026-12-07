const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');const {AsyncLocalStorage}=require('node:async_hooks');
const {PostStore}=require('../core/post-store.cjs'),{TrainingStore,UUID_PATTERN}=require('../core/training-store.cjs'),{StudentStore}=require('../core/student-store.cjs'),{LearningWorkspace}=require('../core/learning-workspace.cjs');
const {StudentWorkspace,scopedStore}=require('../core/student-workspace.cjs'),{FamilyService}=require('../core/family-service.cjs'),{snapshotOf}=require('../core/record-snapshot.cjs');
const {createWorkspaceOperations}=require('../core/workspace-operations.cjs'),{registerLearningHandlers}=require('../core/learning-handlers.cjs'),taxonomy=require('../core/taxonomy.cjs');
const {deriveLearningStats}=require('../core/learning-stats.cjs'),{deriveTrainingProgress}=require('../core/training-progress.cjs');
const {createAiReview,testAiConnection,MAX_INPUT_BYTES}=require('../core/ai-review-service.cjs');
const {createReviewTextbooks}=require('./review-textbooks.cjs');
const {createBackup,restoreBackup}=require('../core/backup-service.cjs'),{withStoreLocks}=require('../core/library-maintenance.cjs');
const {SecretStore}=require('./secret-store.cjs'),{publicFetch}=require('./public-fetch.cjs');
const {selectPracticeMaterials,practiceMaterialImages,verifyPracticeMaterials}=require('./practice-materials.cjs');
class Tenant{
 constructor(id,config){this.id=id;this.config=config;this.root=path.join(config.root,'tenants',id);this.library=path.join(this.root,'library');this.context=new AsyncLocalStorage();this.change=0;this.epoch=0;this.handlers=new Map();}
 async initialize(){
  const getId=()=>this.context.getStore()?.studentId;
  const curriculum=async()=> (await this.rawStudents.readAll()).find(student=>student.id===getId())?.curriculum;
  const textbooks=createReviewTextbooks(this.config.root,undefined,async (id,subject)=>{
   try {
    const original=await this.rawPosts.readPost(id);
    if (!getId() || original.studentId!==getId() || original.subject!==subject) return [];
    return await this.rawPosts.reviewPageHashes(original);
   } catch (error) { if (error.code==='ENOENT') return []; throw error; }
  },require('node:crypto').createHmac('sha256',this.config.key).update('review-textbooks:'+this.id).digest(),this.config.pdfQueue,curriculum);
  this.rawPosts=new PostStore(path.join(this.library,'posts'),{defaultSubject:'数学'});this.rawAnswers=new PostStore(path.join(this.library,'answers'),{defaultSubject:'数学',textbooks});this.rawTrainings=new TrainingStore(path.join(this.library,'trainings'));this.rawStudents=new StudentStore(this.library);this.learning=new LearningWorkspace(path.join(this.library,'learning'),taxonomy);
  await Promise.all([this.rawPosts.initialize(),this.rawAnswers.initialize(),this.rawTrainings.initialize(),this.rawStudents.initialize()]);
  this.workspace=new StudentWorkspace(this.library,this.rawStudents,this.rawPosts,this.rawAnswers,this.rawTrainings,this.learning);this.initialStudentId=(await this.workspace.initialize()).studentId;
  this.posts=scopedStore(this.rawPosts,getId);this.answers=scopedStore(this.rawAnswers,getId);this.trainings=scopedStore(this.rawTrainings,getId,'training');
  this.settings=new SecretStore(path.join(this.root,'config','ai.json'),this.config.key,this.id,{validate:this.config.validateEndpoint,defaults:this.config.defaultAi});
  const handle=(channel,fn)=>this.handlers.set(channel,fn),allAnswers=async()=>Promise.all((await this.answers.listPosts('answer')).map(r=>this.answers.getPost(r.id)));
  handle('posts:list',()=>this.posts.listPosts());handle('posts:get',id=>this.posts.getPost(id));
  const uploaded=async(store,recordType,uploadId)=>{
   const {studentId,userId}=this.context.getStore();
   return {post:await store.uploadedPost(recordType,studentId,userId,uploadId)};
  };
  handle('posts:upload-receipt',id=>uploaded(this.rawPosts,'post',id));
  handle('answers:upload-receipt',id=>uploaded(this.rawAnswers,'answer',id));
  handle('posts:create',input=>this.posts.createPost({...input,recordType:'post',source:'本地导入',noteId:null,sourceUrl:'',uploadActor:this.context.getStore().userId}));
  for(const [name,method]of Object.entries({'rename':'renamePost','delete':'deletePost','reorder':'reorderPost','reset-order':'resetPostOrder','remove-page':'removePostPage','rotate-page':'setPageRotation','set-subject':'setSubject','append-images':'appendPostImages'}))handle('posts:'+name,(...args)=>this.posts[method](...args));
  handle('answers:list',allAnswers);handle('answers:get',id=>this.answers.getPost(id));handle('answers:learning-stats',async()=>deriveLearningStats(await allAnswers()));
  handle('answers:create',async input=>{
   const replay=input.uploadId!==undefined&&(await uploaded(this.rawAnswers,'answer',input.uploadId)).post;
   if(!replay){
    if(input.linkedPostId)await this.posts.getPost(input.linkedPostId);
    if(input.trainingId&&(await this.trainings.get(input.trainingId)).status!=='approved')throw new Error('只能提交已发布短练的作答');
   }
   const {role,userId}=this.context.getStore();
   return this.answers.createPost({...input,recordType:'answer',source:'本地导入',noteId:null,sourceUrl:'',uploadActor:userId,
    childPhotoAutoReview:role==='child'&&this.config.accounts.childPhotoAutoReview?.(this.id)===true,
    childPhotoFeedback:role==='child'&&this.config.accounts.automationSettings?.(this.id)?.feedback===true});
  });
  for(const [name,method]of Object.entries({'rename':'renamePost','delete':'deletePost','reorder':'reorderPost','reset-order':'resetPostOrder','remove-page':'removePostPage','set-subject':'setSubject'}))handle('answers:'+name,(...args)=>this.answers[method](...args));
  handle('answers:link-post',async(id,postId)=>{if(postId)await this.posts.getPost(postId);return this.answers.setLinkedPost(id,postId);});
  handle('answers:import-pdf',input=>this.config.pdf.import(input));
  handle('answers:save-review',async(id,questions,confirmed,trainingId)=>{await this.answers.getPost(id);if(trainingId&&(await this.trainings.get(trainingId)).status!=='approved')throw new Error('只能关联已审核的练习');return this.answers.saveReview(id,questions,confirmed,trainingId);});
  handle('answers:ai-review',async id=>{
   const request=this.context.getStore(),images=[];
   const {record,source}=await this.rawAnswers.getAiReviewSource(id);
   if(record.studentId!==request.studentId)throw Object.assign(new Error('当前学生的作答不存在'),{status:404});
   let size=0;
   for(const file of record.pageOrder){
    const item=await this.answers.resolveImage(id,file),info=await fs.stat(item.path);
    size+=info.size;
    if(size>MAX_INPUT_BYTES)throw new Error('作答图片合计超过20 MB');
    images.push({mime:item.mime,bytes:await fs.readFile(item.path)});
   }
   const draft=await createAiReview({...await this.credentials(),images,subject:record.subject,signal:request.signal,curriculum:await curriculum(),
    automaticFeedback:request.automaticFeedback===true,onProgress:request.onReviewProgress,reviewVerifier:this.config.reviewVerifier,textbooks,linkedPostId:record.linkedPostId});
   const current=await this.rawAnswers.getAiReviewSource(id);
   if(current.record.studentId!==request.studentId||current.source._revision!==source._revision)throw Object.assign(new Error('批阅期间作答记录已变更，请刷新后重新批阅'),{status:409});
   return draft;
  });
  handle('training:list',async()=>{
   const [records,answers,practice]=await Promise.all([this.trainings.list(),this.answers.listPosts(),this.learning.ofKind(getId(),'practice')]);
   const trainings=records.map(r=>({...r,qualityIntegrity:r.schemaVersion>=3?this.rawTrainings.validSignature(r)&&this.rawTrainings.matchingChecks(r):null}));
   return deriveTrainingProgress(trainings,answers,practice).trainings;
  });
  handle('training:save',input=>this.trainings.create(input));
  handle('training:set-status',async(id,status)=>{
   await this.trainings.get(id);
   if(status==='approved'&&this.config.practiceJobs?.pending(this.context.getStore(),id))throw Object.assign(new Error('AI 正在核对这份草稿，请查看结果后发布。'),{status:409});
   if(status==='draft'&&(await this.answers.listPosts()).some(r=>r.trainingId===id))throw new Error('已有作答关联，不能撤回审核');
   return this.trainings.setStatus(id,status);
  });
  handle('students:create',(...args)=>this.rawStudents.create(...args));handle('students:rename',(...args)=>this.rawStudents.rename(...args));
  handle('students:remove',async id=>{if(id===getId())throw new Error('请先切换到其他学生');if(this.config.accounts.hasChild(this.context.getStore(),id))throw new Error('该学生仍关联启用的孩子账号，请先禁用账号');if((await this.rawStudents.list()).length<=1)throw new Error('至少保留一个学生');const rows=await this.workspace.records();if(Object.values(rows).flat().some(r=>r.studentId===id))throw new Error('该学生仍有学习资料');await this.rawStudents.remove(id);return {ok:true};});
  handle('ai:get-settings',()=>this.settings.getStatus());handle('ai:save-settings',input=>this.settings.save(input));handle('ai:test-connection',async()=>testAiConnection(await this.credentials()));
  const automaticPractice=()=>this.config.accounts.automationSettings?.(this.id)?.practice===true;
  const generateFollowUp=registerLearningHandlers({automaticPractice,handle,actor:()=>this.context.getStore(),guard:()=>this.context.getStore().guard(),commitChecked:task=>this.manage(task),rasterizeFigure:svg=>this.config.pdf.rasterizeFigure(svg),resolveMaterials:async(topic,refs)=>selectPracticeMaterials(this.root,topic,this.config.root,refs,await curriculum()),verifyMaterials:pages=>verifyPracticeMaterials(this.root,pages,this.config.root),loadGenerationImages:context=>this.practiceImages(context),taxonomy,credentials:()=>this.credentials(),learning:this.learning,answers:this.answers,trainings:this.trainings,studentId:getId,curriculum});
  const textbookLibrary=require('./textbook-library.cjs');
  this.operations=createWorkspaceOperations({generateFollowUp,handlers:this.handlers,posts:this.rawPosts,answers:this.rawAnswers,trainings:this.rawTrainings,learning:this.learning,students:this.rawStudents,studentId:getId,credentials:()=>this.credentials(),curriculum,automationSettings:()=>this.config.accounts.automationSettings?.(this.id)||{},findTextbookPages:filters=>textbookLibrary.searchPages(this.config.root,filters),findPreparedTextbookPages:(topicId,edition)=>textbookLibrary.preparedMaterialPages(this.config.root,topicId,edition),rasterizeFigure:svg=>this.config.pdf.rasterizeFigure(svg),renderPdf:input=>this.renderPdf(input),backup:()=>this.backup(),restore:input=>this.restore(input),commitAssistance:task=>this.manage(async()=>{const result=await task();this.change++;return result;})});
  this.service=new FamilyService({version:key=>this.version(key),annotate:value=>this.annotate(value),onChange:()=>this.change++});
  return this;
 }
 async renderPdf(input){
  if(input.kind==='posts'){
   const directory=path.join(this.root,'config','prepared-papers-v1');
   const result=await require('./prepared-papers.cjs').readPreparedPaper(directory,this.posts,input.record,input.order);
   if(result)return result;
  }
  return this.config.pdf.render(input,{posts:this.posts,answers:this.answers});
 }
 async practiceImages(context){
  const images=await practiceMaterialImages(this.root,context.materials,this.config.root,this.config.pdfQueue);
  const originals=new Map();
  for(const {sourceRef} of context.causes){
   const {answerId,questionNo}=sourceRef;
   const {record}=await this.answers.causeEvidence(answerId,questionNo);
   const indicated=Number(questionNo.match(/^(\d+)[-–—]/)?.[1]);
   const page=indicated<=record.pageOrder.length&&indicated>0?indicated:record.pageOrder.length===1?1:0;
   const selected=page?[page]:record.pageOrder.map((_,index)=>index+1);
   for(const number of selected){
    const key=answerId+':'+number;
    if(!originals.has(key))originals.set(key,{answerId,number,file:record.pageOrder[number-1],labels:[]});
    originals.get(key).labels.push(page?`第 ${questionNo} 题`:`待定位的第 ${questionNo} 题`);
   }
  }
  for(const {answerId,number,file,labels} of originals.values()){
   const {path:imagePath,mime}=await this.answers.resolveImage(answerId,file);
   const picture=await this.config.pdf.zoomReviewPage({mime,bytes:await fs.readFile(imagePath)},[0,0,1000,1000]);
   images.push({type:'text',text:`已确认错因的原作答，第 ${number} 页。请定位并参考 ${labels.join('、')}。`},
     {type:'image',mimeType:picture.mime,data:picture.base64});
  }
  return images;
 }
 async credentials(){let credentials;try{credentials=await this.settings.getCredentials();}catch(error){throw Object.assign(new Error('AI服务尚未就绪，请联系服务管理员'),{status:503,cause:error});}return {...credentials,fetchImpl:this.config.fetchImpl||((url,options)=>publicFetch(url,{...options,allowLocalBaseUrl:this.config.allowLocalBaseUrl})),allowInsecureHttp:Boolean(this.config.allowLocalBaseUrl)};}
 async manage(task){const result=this.service.tail.then(task);this.service.tail=result.catch(()=>{});return result;}
 async version(key){const [kind,id]=key.split(':');if(kind==='posts')return snapshotOf(await this.posts.getPost(id));if(kind==='answers')return snapshotOf(await this.answers.getPost(id));if(kind==='training')return snapshotOf(await this.trainings.get(id));if(kind==='learning')return snapshotOf(await this.learning.read(this.context.getStore().studentId,id));if(kind==='students'){const record=(await this.rawStudents.list()).find(s=>s.id===id);if(!record)throw new Error('学生不存在');return snapshotOf(record);}throw new Error('记录类型无效');}
 async annotate(value){if(!value||typeof value!=='object'||Buffer.isBuffer(value))return value;if(Array.isArray(value))return Promise.all(value.map(v=>this.annotate(v)));const result={...value};if(value.id){let kind;if(value.images||value.recordType)kind=value.recordType==='answer'?'answers':'posts';else if(value.kind||value.targets)kind='learning';else if(value.questions&&value.topic)kind='training';else if(value.name&&value.createdAt)kind='students';if(kind&&!(kind==='training'&&value._snapshot))result._snapshot=await this.version(kind+':'+value.id);}for(const key of ['post','students'])if(result[key])result[key]=await this.annotate(result[key]);return result;}
 async execute(channel,args,session){
  if(session.tenantId!==this.id)throw Object.assign(new Error('家庭身份不匹配'),{status:403});
  const epoch=this.epoch,context={...session,expected:session.expected||{},guard:async()=>{
   await session.guard?.();
   if(epoch!==this.epoch)throw Object.assign(new Error('家庭资料已恢复，请刷新后重试'),{status:409});
   if(!(await this.rawStudents.list()).some(s=>s.id===session.studentId))throw Object.assign(new Error('学生关联已失效，请让家长重新设置账号'),{status:403});
  }};
  return this.context.run(context,async()=>{const result=await this.service.run(channel,args,context,()=>this.operations.execute(channel,args,context));try{if(channel!=='backup:restore')await context.guard();return result;}catch(error){if(result?.cleanupDirectory)await fs.rm(result.cleanupDirectory,{recursive:true,force:true});throw error;}});
 }
 async media(id,file,session){
  if(session.tenantId!==this.id)throw Object.assign(new Error('家庭身份不匹配'),{status:403});
  const epoch=this.epoch;
  return this.manage(async()=>{await session.guard?.();if(epoch!==this.epoch||!(await this.rawStudents.list()).some(s=>s.id===session.studentId))throw Object.assign(new Error('家庭或学生资料已变化，请刷新'),{status:409});return this.operations.media(id,file,session);});
 }
 async locked(task){return withStoreLocks([this.rawPosts,this.rawAnswers,this.rawTrainings,this.rawStudents,this.learning],task);}
 async backup(){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sun-web-backup-'));try{const file=path.join(dir,'backup.tar.gz');await this.locked(()=>createBackup(this.library,file));return {filePath:file,cleanupDirectory:dir,mime:'application/gzip',name:'家庭学习备份.tar.gz'};}catch(error){await fs.rm(dir,{recursive:true,force:true});throw error;}}
 async restore(input){
  if(!input?.confirmed||typeof input.base64!=='string'||input.base64.length>112*1024*1024)throw new Error('请确认恢复并选择小于80 MB的备份');
  const bytes=Buffer.from(input.base64,'base64');
  if(bytes.toString('base64')!==input.base64||bytes[0]!==31||bytes[1]!==139)throw new Error('备份文件无效');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sun-web-restore-'));
  try{
   const file=path.join(dir,'backup.tar.gz');
   await fs.writeFile(file,bytes);
   return await this.restoreFile(file,this.context.getStore()?.guard);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
 }
 async restoreUploadedBackup(file,guard,onRestored){
  return this.manage(()=>this.restoreFile(file,guard,onRestored));
 }
 async restoreFile(file,guard,onRestored){
  return this.locked(async()=>{
   await guard?.();
   const result=await restoreBackup(file,this.library,{beforeReplace:guard});
   this.initialStudentId=(await this.workspace.initialize()).studentId;
   this.epoch++;
   this.config.accounts.invalidateTenant?.(this.id);
   this.change++;
   onRestored?.();
   return {canceled:false,restoredRecords:result.restoredRecords,settingsRestored:false};
  });
 }
}
class TenantRegistry{
 constructor(config){this.config=config;this.entries=new Map();}
 async get(id){if(!UUID_PATTERN.test(id))throw new Error('家庭编号无效');if(!this.entries.has(id)){const promise=new Tenant(id,this.config).initialize().catch(error=>{this.entries.delete(id);throw error;});this.entries.set(id,promise);}return this.entries.get(id);}
}
module.exports={TenantRegistry};
