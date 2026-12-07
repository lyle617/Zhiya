const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createHash, createHmac, randomBytes, randomUUID} = require('node:crypto');
const {createReviewTextbooks} = require('../lib/review-textbooks.cjs');
const {createAiReview} = require('../core/ai-review-service.cjs');
const {TenantRegistry} = require('../lib/tenant.cjs');
const catalog = require('../lib/textbook-library.cjs');
const {chatStream} = require('./pi-sse.cjs');

const page = {bookId:'a'.repeat(64), pdfPage:2, kind:'workbook', subject:'英语', title:'Read together', edition:'第二版'};
const key = {...page, bookId:'b'.repeat(64), kind:'answer', title:'配套答案', pdfPage:31};
const stem = 'Birds build their nests in tall trees.';
const sample = {mime:'image/png',bytes:Buffer.from('student page')};
const sampleHash = createHash('sha256').update(sample.bytes).digest('hex');
const answerBytes = Buffer.from('private answer key');

const original = {...page, text:stem, answerRef:{bookId:key.bookId, pdfPage:key.pdfPage}};
const photo = {...sample,bytes:Buffer.from('reencoded photograph with handwriting')};
const sourceBytes = Buffer.from('unmarked edition');
const question = {questionNo:'1-1',questionText:stem,result:'错误',studentAnswer:'two',correctAnswer:'three',errorType:'其他'};

function fixture(options = {}) {
  const calls = [];
  let originalHashes = [sampleHash];
  const books = createReviewTextbooks('', {
    getPageByImageHash:(_,hash) => hash === sampleHash ? original : null,
    getPage:(_,id,number) => id===original.bookId && number===original.pdfPage ? original :
      id===key.bookId && number===key.pdfPage ? (options.key === undefined ? key : options.key) : null,
    searchPages:(_,filters) => filters.subject === page.subject && (!filters.kind || filters.kind === page.kind) &&
      stem.includes(filters.q) ? [original] : [],
    renderPage:async (_,id) => {
      if (id !== key.bookId) return sourceBytes;
      if (options.busy) throw Object.assign(new Error('busy'),{status:429});
      return answerBytes;
    }
  }, async () => originalHashes);
  const review = async (images=[photo],linkedPostId='linked-original') =>
    (await createAiReview({baseUrl:'https://example.test/v1',model:'primary',apiKey:'test-key',images,
      subject:page.subject,textbooks:books,linkedPostId,reviewVerifier:options.noVerifier?null:{model:'verifier'},fetchImpl:async (_,request) => {
        const {model,messages} = JSON.parse(request.body);
        const content = messages[0].content;
        const prompt = content[0].text;
        const bytes = content.filter(p=>p.type==='image_url').map(p=>Buffer.from(p.image_url.url.split(',')[1],'base64'));
        const phase = model==='verifier' ? 'blind' : prompt.includes('核对原题出处') ? 'align' :
          prompt.includes('教材逐题核对') ? 'grade' : 'first';
        calls.push({phase,bytes,prompt});
        const replies = {
          first:{questions:[{...question,...options.first}]},
          blind:{checks:[options.first?.result==='待核对' || options.uncertain ?
            {...question,result:'待核对',evidence:'笔迹遮挡'} : {...question,questionText:options.blindStem||question.questionText,result:'正确',correctAnswer:'two',evidence:'独立验算正确'}]},
          align:{questionNo:question.questionNo,sameEdition:!options.otherEdition,sameQuestion:!options.changedItem&&
            !(options.rejectNewStem&&calls.filter(c=>c.phase==='align').length>1),evidence:'同页版次和题图'},
          grade:{aligned:true,question:{...question,result:'正确',correctAnswer:'two',solutionSummary:'同版第 1 题接受此等价回答',calculation:options.calculation,...options.grade,
            ...(calls.filter(c=>c.phase==='grade').length>1?options.recheckGrade:{})}}
        };
        return chatStream(JSON.stringify(replies[phase]));
      }})).review[0];
  return {books,calls,review,unlink:()=>{originalHashes=[];}};
}

test('photographed linked and unique catalog originals are identified before the answer page is used to grade',async () => {
  for (const [link,via] of [['linked-original','linked'],[null,'catalog']]) {
    const {review,calls,books,unlink} = fixture();
    const row = await review([photo],link);
    assert.deepEqual(calls.map(c=>c.phase),['first','align','grade','blind']);
    assert.deepEqual(calls.map(c=>c.bytes),[[photo.bytes],[photo.bytes,sourceBytes],[photo.bytes,sourceBytes,answerBytes],[photo.bytes]]);
    assert.deepEqual(row.textbookRefs.map(r=>[r.relation,r.via,r.grading]),[['source',via,undefined],['answer',via,'used']]);
    assert.equal(row.result,'正确');
    const hash = createHash('sha256').update(photo.bytes).digest('hex');
    const validate = async (q=row,hashes=[hash]) => (await books.forSave([q],page.subject,hashes,link,[row.textbookRefs]))[0].textbookRefs;
    assert.deepEqual(await validate(),row.textbookRefs);
    assert.ok((await validate({...row,questionText:'different question'})).every(r=>r.relation==='related'));
    assert.ok((await validate(row,['new photo'])).every(r=>r.relation==='related'));
    if (link) {
      unlink();
      assert.ok((await validate()).every(r=>r.relation==='related'));
    }
  }
});

test('different editions, changed options or diagrams stay related; missing and busy answer pages keep the original finding',async () => {
  for (const options of [{otherEdition:true},{changedItem:true},{key:{...key,edition:'第一版'}},{key:null},{busy:true}]) {
    const {review,calls} = fixture(options);
    const row = await review();
    assert.equal(row.result,'错误');
    assert.deepEqual(calls.map(c=>c.phase),['first','align']);
    if (options.otherEdition || options.changedItem) assert.deepEqual(row.textbookRefs.map(r=>r.relation),['related']);
    else assert.ok(row.textbookRefs.some(r=>r.grading==='unused'));
  }
});

test('the independent reader sees only the submitted page and an unresolved finding remains pending',async () => {
  const {review,calls} = fixture({first:{result:'待核对'}});
  const row = await review([sample]);
  const blind = calls.find(c=>c.phase==='blind');
  assert.deepEqual(blind.bytes,[sample.bytes]);
  assert.doesNotMatch(blind.prompt,/配套答案|Read together|Birds build/);
  assert.equal(row.result,'待核对');
  assert.equal(row.correctAnswer,'');
  assert.deepEqual(row.textbookRefs.map(r=>[r.relation,r.grading]),[['source',undefined],['answer','unused']]);
  const disputed = await fixture({uncertain:true}).review();
  assert.equal(disputed.result,'待核对');
  assert.equal(disputed.textbookRefs.find(ref=>ref.relation==='answer').grading,'unused');
  const contradictory = fixture({first:{result:'正确'},calculation:'2+3=7'});
  const checked = await contradictory.review();
  assert.deepEqual(contradictory.calls.map(c=>c.phase),['first','align','grade','blind']);
  assert.equal(checked.textbookRefs.find(ref=>ref.relation==='answer').grading,'unused');
});

test('blind transcription spacing survives save, while changing a token boundary invalidates the source',async () => {
  const {review,books}=fixture({blindStem:stem.replace('their nests','their  nests')});
  const row=await review();
  assert.deepEqual(row.textbookRefs.map(r=>[r.relation,r.grading]),[['source',undefined],['answer','used']]);
  const hashes=[createHash('sha256').update(photo.bytes).digest('hex')];
  const changed={...row,questionText:row.questionText.replace('their  nests','theirnests')};
  const [unverified]=await books.forSave([changed],page.subject,hashes,'linked-original',[row.textbookRefs]);
  assert.ok(unverified.textbookRefs.every(r=>r.relation==='related'));
});

test('existing exact HMACs upgrade only with the authenticated, equivalently spaced original stem',async () => {
  const keyBytes=randomBytes(32);
  const books=createReviewTextbooks('',{getPage:(_,id)=>id===key.bookId?key:original,searchPages:()=>[]},async()=>[],keyBytes);
  const oldStem='小 明有 24 个 A B', hashes=[sampleHash];
  const legacy=(status,answer)=>createHmac('sha256',keyBytes).update(JSON.stringify([page.subject,hashes,null,[],'1-1',oldStem,
    'catalog',page.bookId,page.pdfPage,page.edition,answer?.bookId,answer?.pdfPage,answer?.edition,status,
    ...(status==='used'?[question.result,question.studentAnswer,question.correctAnswer]:[])])).digest('hex');
  const claims=[{...page,relation:'source',via:'catalog',receipt:legacy('source')},
    {...key,relation:'answer',via:'catalog',grading:'used',receipt:legacy('used',key)}];
  for (const s of [oldStem,'小明有   24 个 A B']) {
    const [saved]=await books.forSave([{...question,questionText:s}],page.subject,hashes,null,[claims],[{...question,questionText:oldStem}]);
    assert.deepEqual(saved.textbookRefs.map(r=>[r.relation,r.grading]),[['source',undefined],['answer','used']]);
  assert.ok(saved.textbookRefs.every(r=>r.receipt.startsWith('v3.')));
  }
  for(const s of ['小明有 2 4 个 A B','小明有 24 个 AB','小明有 25 个 A B']) {
    const [changed]=await books.forSave([{...question,questionText:s}],page.subject,hashes,null,[claims],[{...question,questionText:oldStem}]);
    assert.deepEqual(changed.textbookRefs,[]);
  }
});

test('changed blind transcription requires another visual match and its independent verdict survives conflicting key or rejection',async () => {
  const blindStem=stem+' Which animal builds a nest?';
  for (const [options,relations] of [[{},['source','used']],[{rejectNewStem:true},['related']],
    [{recheckGrade:{result:'错误',studentAnswer:'ten'}},['source','unused']]]) {
    const source=fixture({blindStem,...options}), result=await source.review();
    assert.equal(result.result,'正确');
    assert.equal(result.studentAnswer,'two');
    assert.equal(result.questionText,blindStem);
    assert.equal(source.calls.filter(c=>c.phase==='align').length,2);
    assert.deepEqual(result.textbookRefs.map(r=>r.grading||r.relation),relations);
  }
});

test('catalog search preserves math operators and does not assign a shared fragment to one of several editions',async () => {
  const printed = '选一选：今天剩下的课本数量是 27 + 12。';
  const questions = [{...question,questionText:printed.replace('+','-')},{...question,questionText:printed}];
  const books = createReviewTextbooks('',{
    getPageByImageHash:()=>null,searchPages:()=>[{...original,text:printed},{...original,bookId:'c'.repeat(64),edition:'第一版',text:printed}]
  });
  const results = await books.review(questions,page.subject,[photo],null,{align:()=>assert.fail('ambiguous or operator mismatch')});
  assert.ok(results.every(row=>row.textbookRefs.every(ref=>ref.relation==='related')));
  const linked = createReviewTextbooks('',{getPageByImageHash:(_,hash)=>hash===sampleHash?{...original,text:printed}:null,
    searchPages:()=>[],renderPage:()=>assert.fail('conflicting linked original must be rejected before AI alignment')},async()=>[sampleHash]);
  const conflicts = await linked.review([questions[0],{...question,questionText:printed.replace('12','13')}],
    page.subject,[photo],'linked',{align:()=>true});
  assert.ok(conflicts.every(q=>!q.textbookRefs.length));
});

test('unchanged wrong verdict with altered handwriting or key requires blind verification',async () => {
  const first = {result:'错误',studentAnswer:'38',correctAnswer:'39'};
  for (const grade of [{...first,studentAnswer:'36'},{...first,correctAnswer:'40'}]) {
    const {review,calls} = fixture({first,grade,uncertain:true});
    const row = await review();
    assert.deepEqual(calls.map(c=>c.phase),['first','align','grade','blind']);
    assert.deepEqual(calls.at(-1).bytes,[photo.bytes]);
    assert.doesNotMatch(calls.at(-1).prompt,/38|36|39|40/);
    assert.equal(row.result,'待核对');
    assert.equal(row.correctAnswer,'');
    assert.equal(row.studentAnswer,grade.studentAnswer===first.studentAnswer?'38':'');
    assert.equal(row.textbookRefs.find(r=>r.relation==='answer').grading,'unused');
    const noVerifier = await fixture({first,grade,noVerifier:true}).review();
    assert.equal(noVerifier.result,'待核对');
  }
  for (const [calculation,changed] of [['40-1=39',true],['20+19=39',true],['9+30=39',false]]) {
    const probe=fixture({first:{...first,calculation:'30+9=39'},grade:{...first,calculation},uncertain:true});
    const row=await probe.review();
    assert.equal(probe.calls.some(c=>c.phase==='blind'),changed);
    assert.equal(row.result,changed?'待核对':'错误');
  }
});

test('an unusable key calculation cannot mask disputed handwriting',async () => {
  const first={result:'错误',studentAnswer:'38',correctAnswer:'39'};
  const grade={...first,studentAnswer:'36',calculation:'30+9=40'};
  for(const verification of [{uncertain:true},{noVerifier:true}]){
    const row=await fixture({first,grade,...verification}).review();
    assert.equal(row.result,'待核对');
    assert.equal(row.studentAnswer,'');
    assert.equal(row.correctAnswer,'');
    assert.equal(row.textbookRefs.find(r=>r.relation==='answer').grading,'unused');
  }
  const resolved=await fixture({first,grade}).review();
  assert.equal(resolved.result,'正确');
  assert.equal(resolved.studentAnswer,question.studentAnswer);
});

test('character width alone preserves the first reading and mathematical distinctions still trigger verification',async () => {
  const first={result:'错误',studentAnswer:'３８',correctAnswer:'39'};
  const grade={...first,studentAnswer:'38',correctAnswer:'３９'};
  const consistent=fixture({first,grade,uncertain:true});
  const row=await consistent.review();
  assert.equal(consistent.calls.some(c=>c.phase==='blind'),false);
  assert.equal(row.studentAnswer,first.studentAnswer);
  assert.equal(row.correctAnswer,first.correctAnswer);
  assert.equal(row.result,'错误');
  assert.equal(row.textbookRefs.find(r=>r.relation==='answer').grading,'used');
  const invalid=await fixture({first,grade:{...grade,calculation:'30+9=40'},noVerifier:true}).review();
  assert.equal(invalid.result,'待核对');
  assert.equal(invalid.studentAnswer,first.studentAnswer);
  const different=await fixture({first:{...first,studentAnswer:'3²'},grade:{...grade,studentAnswer:'32'},noVerifier:true}).review();
  assert.equal(different.result,'待核对');
  assert.equal(different.studentAnswer,'');
});

test('20 same-page questions use three batches in each phase, correlate unordered IDs and isolate malformed rows',async () => {
  const {books} = fixture(), phases = [],progress=[];
  const qs = Array.from({length:20},(_,i)=>({...question,questionNo:'1-'+(i+1)}));
  const out = await createAiReview({baseUrl:'https://example.test/v1',model:'primary',apiKey:'test',images:[photo],
    subject:page.subject,textbooks:books,linkedPostId:'linked-original',onProgress:event=>progress.push(event),
    fetchImpl:async (_,request)=>{
      const parts=JSON.parse(request.body).messages[0].content, prompt=parts[0].text;
      if (!prompt.includes('目标题目：')) return chatStream(JSON.stringify({questions:qs}));
      const batch=JSON.parse(prompt.split('目标题目：')[1]).reverse(), grade=prompt.includes('教材逐题核对');
      phases.push([grade?'grade':'align',batch.length]);
      assert.equal(parts.filter(p=>p.type==='image_url').length,grade?3:2);
      const checks=batch.flatMap(({questionNo})=>{
        const alignment={questionNo,sameEdition:true,sameQuestion:true,evidence:stem};
        if (!grade) return questionNo==='1-3'?[alignment,alignment]:[alignment];
        const q={aligned:true,question:{...question,questionNo,solutionSummary:'独立解法'}};
        if(questionNo==='1-4')return [q,q];
        if(questionNo==='1-5')return [];
        if(questionNo==='1-6')return [{...q,question:{...q.question,solutionSummary:42}}];
        return [q];
      });
      return chatStream(JSON.stringify({checks:[...checks,{questionNo:'unknown',sameQuestion:true}]}));
    }});
  assert.deepEqual(phases,[['align',8],['grade',7],['align',8],['grade',8],['align',4],['grade',4]]);
  assert.deepEqual(out.review.map(q=>q.questionNo),qs.map(q=>q.questionNo));
  assert.deepEqual(out.review.slice(0,7).map(q=>q.textbookRefs.find(r=>r.relation==='answer')?.grading),
    ['used','used',undefined,'unused','unused','unused','used']);
  const updates=progress.filter(e=>e.phase==='textbooks');
  assert.deepEqual(updates.map(e=>e.completed),[0,8,16,20]);
  assert.ok(updates.every(e=>e.requested===20));
});

test('auxiliary calls and elapsed time are bounded; explicit cancellation propagates',async () => {
  const {books} = fixture();
  const qs = Array.from({length:150},(_,i)=>({...question,questionNo:'1-'+(i+1)}));
  let calls = 0;
  const callbacks = {
    align:async rows=>{calls++;return new Set(rows.map(q=>q.questionNo));},
    grade:async rows=>{calls++;return new Map(rows.map(q=>[q.questionNo,q]));}
  };
  const rows = await books.review(qs,page.subject,[photo],'linked-original',callbacks);
  assert.equal(calls,16);
  assert.equal(rows.filter(q=>q.textbookRefs.some(r=>r.grading==='used')).length,64);
  const hold = setTimeout(()=>{},2000);
  try {
    const hang = ()=>new Promise(()=>{});
    const [late] = await books.review([question],page.subject,[photo],'linked-original',{align:hang,timeoutMs:10});
    assert.ok(late.textbookRefs.every(r=>r.relation==='related'));
    const ac = new AbortController();
    const job = books.review([question],page.subject,[photo],'linked-original',{align:()=>{ac.abort();return hang();},signal:ac.signal});
    await assert.rejects(job,{name:'AbortError'});
  } finally { clearTimeout(hold); }
});

test('a signed catalog source and used answer survive a later import of the same question in a different edition',async () => {
  const pages = [original,key];
  const books = createReviewTextbooks('', {
    getPageByImageHash:()=>null,
    getPage:(_,id,number)=>pages.find(p=>p.bookId===id && p.pdfPage===number),
    searchPages:(_,filters)=>pages.filter(p=>p.text===stem && (!filters.kind || p.kind===filters.kind)),
    renderPage:async (_,id)=>id===key.bookId ? answerBytes : sourceBytes
  });
  const [row] = await books.review([question],page.subject,[photo],null,{
    align:async()=>new Set([question.questionNo]),grade:async()=>new Map([[question.questionNo,question]])});
  const evidences = refs => refs.filter(ref=>ref.relation!=='related');
  const claims = row.textbookRefs;
  assert.deepEqual(evidences(claims).map(ref=>[ref.relation,ref.grading]),[['source',undefined],['answer','used']]);
  const photoHash = createHash('sha256').update(photo.bytes).digest('hex');
  const save = async (refs=claims,edited=row) => evidences((await books.forSave([edited],page.subject,[photoHash],null,[refs]))[0].textbookRefs);
  const secondEdition = {...original,bookId:'c'.repeat(64),edition:'第三版'};
  pages.push(secondEdition);
  assert.deepEqual(await save(),evidences(claims));
  assert.deepEqual(await save(claims.map(ref=>ref.relation==='source' ? {...ref,bookId:secondEdition.bookId} : ref)),[]);
  assert.deepEqual(await save(claims,{...row,questionText:'A different item'}),[]);
  assert.equal((await save(claims,{...row,studentAnswer:'edited'})).find(ref=>ref.relation==='answer').grading,'unused');
  pages[0] = {...original,edition:'changed'};
  assert.deepEqual(await save(),[]);
  pages.shift();
  assert.deepEqual(await save(),[]);
});

test('rendered workbook, JPEG submission and paired answer survive save and lose provenance after the original changes',async t => {
  const stages=[],liveEnv=process.env.REVIEW_TEXTBOOK_LIVE_ENV,traceFile=process.env.REVIEW_TEXTBOOK_LIVE_TRACE;
  let scenario='linked-jpeg',passed=false;
  const trace=event=>stages.push({scenario,...event});
  if (liveEnv && traceFile) t.after(async()=>{
    await fs.mkdir(path.dirname(traceFile),{recursive:true});
    await fs.writeFile(traceFile,JSON.stringify({run:new Date().toISOString(),fixture:'Synthetic English workbook and marked JPEG in a temporary family',passed,stages},null,2)+'\n');
  });
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'review-original-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const {PDFDocument,createCanvas,loadImage} = require('@napi-rs/canvas');
  const title = 'Practice Book - Edition 2026 X7';
  const item = '1. Which word means the opposite of cold?';
  const choices = 'A. hot       B. wet       C. blue';
  const db = catalog.openIndex(root,true);
  const ids = {};
  const directory = path.join(catalog.directoryFor(root),'books');
  await fs.mkdir(directory);
  try {
    for (const kind of ['workbook','answer']) {
      const doc = new PDFDocument(), ctx = doc.beginPage(620,400);
      ctx.fillStyle='white';ctx.fillRect(0,0,620,400);ctx.fillStyle='black';ctx.font='22px sans-serif';
      const lines = [title,'Unit 3 | Page 7',...(kind==='workbook'?[item,choices,'Answer: __________']:['Answer key','1. A. hot'])];
      lines.forEach((line,i)=>ctx.fillText(line,30,50+i*55));doc.endPage();
      const bytes = doc.close(),id = createHash('sha256').update(bytes).digest('hex');
      ids[kind]=id;
      await fs.writeFile(path.join(directory,id+'.pdf'),bytes);
      db.prepare('INSERT INTO books VALUES(?,?,?,?,?,?,?,?)').run(id,title,page.subject,2,'上','Edition 2026 X7',kind,1);
      db.prepare('INSERT INTO pages(bookId,pdfPage,text,compact,textSource) VALUES(?,1,?,?,?)')
        .run(id,lines.join(' '),catalog.normalize(lines.join(' ')),'pdf');
    }
    db.prepare('INSERT INTO annotations VALUES(?,1,?,?,?,?,?)').run(ids.workbook,'Unit 3','7','synthetic',ids.answer,1);
  } finally { db.close(); }
  const png = await catalog.renderPage(root,ids.workbook,1);
  const originalImage = await loadImage(png), canvas = createCanvas(620,400),ctx = canvas.getContext('2d');
  ctx.drawImage(originalImage,0,0,620,400);ctx.fillStyle='#154599';ctx.font='italic 32px serif';ctx.fillText('A',140,265);
  const jpeg = canvas.toBuffer('image/jpeg');
  const {startWebServer} = require('../server.cjs');
  const server = await startWebServer({dataDir:root,host:'127.0.0.1',port:0,envFile:process.env.REVIEW_TEXTBOOK_LIVE_ENV});
  t.after(()=>server.close());
  const tenant = await server.registry.get(randomUUID());
  const actor = {id:randomUUID(),tenantId:tenant.id,studentId:tenant.initialStudentId,role:'parent',generation:0};
  if (!process.env.REVIEW_TEXTBOOK_LIVE_ENV) {
    tenant.credentials = async()=>({baseUrl:'https://example.test/v1',model:'primary',apiKey:'test-key',fetchImpl:async (_,request)=>{
      const prompt = JSON.parse(request.body).messages[0].content[0].text;
      const q = {...question,questionText:item+' '+choices,result:'正确',studentAnswer:'A',correctAnswer:'A',solutionSummary:'A. hot'};
      const data = prompt.includes('核对原题出处') ? {questionNo:q.questionNo,sameEdition:true,sameQuestion:true,evidence:title} :
        prompt.includes('教材逐题核对') ? {aligned:true,question:q} : {questions:[q]};
      return chatStream(JSON.stringify(data));
    }});
  }
  const credentials=tenant.credentials.bind(tenant);
  tenant.credentials=async()=>({...await credentials(),onTrace:trace});
  const create = async (channel,mime,bytes,extra) => (await tenant.execute(channel,[{
    subject:page.subject,title,images:[{mime,base64:bytes.toString('base64')}],...extra}],actor)).post;
  const originalPost = await create('posts:create','image/png',png);
  const post = await create('answers:create','image/jpeg',jpeg,{linkedPostId:originalPost.id});
  const draft = await tenant.execute('answers:ai-review',[post.id],actor);
  trace({stage:'draft',model:draft.model,questions:draft.review.length,result:draft.review[0]?.result});
  assert.equal(draft.review.length,1);
  assert.equal(draft.review[0].result,'正确');
  assert.deepEqual(draft.review[0].textbookRefs.filter(r=>r.relation!=='related').map(r=>[r.bookId,r.via,r.grading]),
    [[ids.workbook,'linked',undefined],[ids.answer,'linked','used']]);
  if (process.env.REVIEW_TEXTBOOK_LIVE_ENV) t.diagnostic('Live model '+draft.model+' confirmed the source, read the rendered key and graded the marked JPEG.');
  const save = (record,rows)=>tenant.execute('answers:save-review',[post.id,rows,true],
    {...actor,expected:{['answers:'+post.id]:record._snapshot}});
  const archived = await save(post,draft.review);
  const bibliography=rows=>rows.flatMap(q=>(q.textbookRefs||[]).map(r=>({relation:r.relation,pdfPage:r.pdfPage,grading:r.grading})));
  trace({stage:'archive',references:bibliography(archived.review)});
  assert.deepEqual(archived.review[0].textbookRefs,draft.review[0].textbookRefs);
  assert.deepEqual((await tenant.execute('answers:get',[post.id],actor)).review[0].textbookRefs,archived.review[0].textbookRefs);
  const growth=await tenant.execute('growth:get',[],actor);
  const paper=growth.weekly.evidence.find(e=>e.answerId===post.id && e.questionNo===archived.review[0].questionNo);
  trace({stage:'weekly-paper',references:bibliography(paper?[paper]:[])});
  assert.deepEqual(paper.textbookRefs.map(r=>[r.bookId,r.pdfPage,r.relation]),
    archived.review[0].textbookRefs.map(r=>[r.bookId,r.pdfPage,r.relation]));
  if (liveEnv) {
    scenario='explicitly-pending-synthetic-audit';
    const verifier=tenant.config.reviewVerifier;
    assert.ok(verifier?.model);
    trace({stage:'audit-input',reason:'Replay the preceding real first reading with a deliberately contradictory calculation. All subsequent model requests use the managed providers.',model:verifier.model,
      submittedImages:1,referenceImages:0});
    const traced=tenant.credentials.bind(tenant);
    let replayed=false;
    tenant.credentials=async()=>{
      const config=await traced();
      return {...config,fetchImpl:(url,init)=>{
        if (!replayed) {
          replayed=true;
          const {textbookRefs,...reading}=archived.review[0];
          return chatStream(JSON.stringify({questions:[{...reading,calculation:'2+2=5'}]}));
        }
        return config.fetchImpl(url,init);
      }};
    };
    let audited;
    try { audited=await tenant.execute('answers:ai-review',[post.id],actor); }
    finally { tenant.credentials=traced; }
    assert.ok(stages.some(s=>s.scenario===scenario && s.stage==='blind' && s.outcome==='confirmed'));
    assert.equal(audited.review[0].result,'正确');
    const auditArchive=await save(archived,audited.review);
    trace({stage:'archive',references:bibliography(auditArchive.review)});
    assert.ok(auditArchive.review[0].textbookRefs.some(r=>r.relation==='source'));
    scenario='different-question-same-linked-workbook';
    ctx.fillStyle='white';ctx.fillRect(16,131,590,65);ctx.fillStyle='black';ctx.font='22px sans-serif';
    ctx.fillText('1. Which word means the color of a clear sky?',30,160);
    const different=await create('answers:create','image/jpeg',canvas.toBuffer('image/jpeg'),{linkedPostId:originalPost.id});
    const rejected=await tenant.execute('answers:ai-review',[different.id],actor);
    const fallback=await tenant.execute('answers:save-review',[different.id,rejected.review,true],
      {...actor,expected:{['answers:'+different.id]:different._snapshot}});
    trace({stage:'archive',model:rejected.model,references:bibliography(fallback.review)});
    assert.ok(fallback.review.length && fallback.review.every(q=>q.textbookRefs.every(r=>r.relation==='related')));
  }
  scenario='changed-linked-subject';
  await tenant.execute('posts:set-subject',[originalPost.id,'科学'],{...actor,expected:{['posts:'+originalPost.id]:originalPost._snapshot}});
  const reopened = await tenant.execute('answers:get',[post.id],actor);
  assert.ok(reopened.review[0].textbookRefs.every(r=>r.relation==='related'));
  assert.ok((await save(reopened,draft.review)).review[0].textbookRefs.every(r=>r.relation==='related'));
  trace({stage:'reopen-after-change',references:bibliography(reopened.review)});
  passed=true;
});

test('real answer RPC archives subject-scoped references, replaces them on edit, ignores forged evidence and strips it in child views', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'textbook-review-'));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  const db = catalog.openIndex(root,true);
  try {
    const insertBook = db.prepare('INSERT INTO books(bookId,title,subject,grade,term,edition,kind,pageCount) VALUES(?,?,?,?,?,?,?,?)');
    for (const row of [page,key,{...page,bookId:'c'.repeat(64),subject:'语文'}]) {
      insertBook.run(row.bookId,row.title,row.subject,2,'上',row.edition,row.kind,31);
      db.prepare('INSERT INTO pages(bookId,pdfPage,text,compact,textSource) VALUES(?,?,?,?,?)')
        .run(row.bookId,row.pdfPage,stem,catalog.normalize(stem),'pdf');
    }
  } finally { db.close(); }
  const registry = new TenantRegistry({root,key:randomBytes(32),accounts:{hasChild:()=>false},pdf:{}});
  const tenant = await registry.get(randomUUID());
  const parent = {id:randomUUID(),tenantId:tenant.id,studentId:tenant.initialStudentId,role:'parent',generation:0};
  const child = {...parent,id:randomUUID(),role:'child'};
  const input = {subject:'英语',title:'合成作答',images:[{mime:sample.mime,base64:sample.bytes.toString('base64')}]};
  const {post} = await tenant.execute('answers:create',[input],parent);
  tenant.credentials = async () => ({baseUrl:'https://example.test/v1',model:'primary',apiKey:'test-key',fetchImpl:async () =>
    chatStream(JSON.stringify({questions:[{questionNo:'1-1',questionText:stem,result:'错误',errorType:'其他',textbookRefs:[{...key,relation:'answer'}]}]}))});
  const draft = await tenant.execute('answers:ai-review',[post.id],parent);
  assert.deepEqual(draft.review[0].textbookRefs.map(r => [r.bookId,r.relation]),[[page.bookId,'related']]);
  const save = (record,question) => tenant.execute('answers:save-review',[post.id,[question],true],
    {...parent,expected:{['answers:'+post.id]:record._snapshot}});
  const saved = await save(post,{...draft.review[0],textbookRefs:[{...key,relation:'answer'}]});
  assert.deepEqual(saved.review[0].textbookRefs,draft.review[0].textbookRefs);
  assert.deepEqual((await tenant.execute('answers:get',[post.id],parent)).review[0].textbookRefs,saved.review[0].textbookRefs);
  for (const channel of ['answers:get','answers:list','answers:learning-stats']) {
    const record = await tenant.execute(channel,channel === 'answers:get' ? [post.id] : [],child);
    assert.doesNotMatch(JSON.stringify(record),/textbookRefs|Read together|配套答案/);
  }
  const revisedIndex = catalog.openIndex(root, true);
  try { revisedIndex.prepare('DELETE FROM pages WHERE bookId=?').run(page.bookId); } finally { revisedIndex.close(); }
  const corrected = await save(saved,{...saved.review[0],result:'正确'});
  assert.deepEqual(corrected.review[0].textbookRefs, saved.review[0].textbookRefs);
  const revised = await save(corrected,{...corrected.review[0],questionText:'Unrelated question.'});
  assert.deepEqual(revised.review[0].textbookRefs,[]);
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  tenant.credentials = async () => ({baseUrl:'https://example.test/v1',model:'primary',apiKey:'test-key',fetchImpl:async ()=>{
    started.resolve();await finish.promise;
    return chatStream(JSON.stringify({questions:[question]}));
  }});
  const inProgress = tenant.execute('answers:ai-review',[post.id],parent);
  await started.promise;
  try {
    await tenant.execute('answers:set-subject',[post.id,'科学'],{...parent,expected:{['answers:'+post.id]:revised._snapshot}});
  } finally { finish.resolve(); }
  await assert.rejects(inProgress,error=>error.status===409);
});
