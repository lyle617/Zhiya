const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {createHash,createHmac,randomUUID} = require('node:crypto');
const {PDFDocument,createCanvas,loadImage} = require('@napi-rs/canvas');
const catalog = require('../lib/textbook-library.cjs');
const {syncQuestions} = require('../lib/textbook-questions.cjs');
const {createReviewTextbooks} = require('../lib/review-textbooks.cjs');
const {startWebServer} = require('../server.cjs');
const {chatStream} = require('./pi-sse.cjs');

const stem='把下面的图形按形状分类。三角形有多少个？';
const changed='把下面的图形按形状分类。正方形有多少个？';
const sourceBox=[.055,.26,.9,.64],answerBox=[.055,.25,.9,.28];
const topicIds=['cnm_p037'];
function draw(ctx,edition,answer=false,modified=false) {
  ctx.fillStyle='white';ctx.fillRect(0,0,680,420);
  ctx.fillStyle=edition==='B2'?'#245586':'#953e35';ctx.fillRect(0,0,680,85);
  ctx.fillStyle='white';ctx.font='bold 27px sans-serif';
  ctx.fillText('二年级数学  |  '+edition+' 版  |  '+(answer?'参考答案':'分类与整理'),30,52);
  ctx.fillStyle='#191919';ctx.font='24px sans-serif';
  if (answer) {ctx.fillText('第7题   三角形有3个。',44,169);return;}
  ctx.fillText('7. '+(modified?changed:stem),42,152);
  const n=edition==='B2'?3:4;
  ctx.strokeStyle='#191919';ctx.lineWidth=3;
  for(let i=0;i<n;i++) {
    const x=45+i*70;
    ctx.beginPath();ctx.moveTo(x,244);ctx.lineTo(x+23,197);ctx.lineTo(x+46,244);ctx.closePath();ctx.stroke();
  }
  ctx.strokeRect(400,198,46,46);ctx.strokeRect(490,198,46,46);
  ctx.fillText('我的答案：________ 个',45,334);
}
async function fixtureBook(root,edition,kind) {
  const doc=new PDFDocument();
  draw(doc.beginPage(680,420),edition,kind==='answer');doc.endPage();
  const bytes=doc.close(),bookId=createHash('sha256').update(bytes).digest('hex');
  const dir=path.join(catalog.directoryFor(root),'books');
  await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,bookId+'.pdf'),bytes);
  const db=catalog.openIndex(root,true);
  try {
    db.prepare('INSERT INTO books VALUES(?,?,?,?,?,?,?,?)').run(bookId,'合成分类练习 '+edition,'数学',2,'上',edition,kind,1);
    const text=kind==='answer'?'第7题 三角形有3个':stem;
    db.prepare('INSERT INTO pages VALUES(?,1,?,?,?,0)').run(bookId,text,catalog.normalize(text),'pdf');
  } finally {db.close();}
  return {bookId,pdfPage:1,printedPage:'1',itemNo:'7',edition,box:kind==='answer'?answerBox:sourceBox};
}
async function photograph(root,book,modified) {
  const canvas=createCanvas(680,420),ctx=canvas.getContext('2d');
  if (modified) draw(ctx,book.edition,false,true);
  else ctx.drawImage(await loadImage(await catalog.renderPage(root,book.bookId,1)),0,0,680,420);
  ctx.fillStyle='#144bb2';ctx.font='italic 32px serif';ctx.fillText(modified?'2':'3',183,328);
  return canvas.toBuffer('image/jpeg');
}

test('question index opens legacy catalogs read-only and clears unverifiable keys and sources on reindex',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'item-index-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await fs.mkdir(catalog.directoryFor(root),{recursive:true});
  const db=new (require('node:sqlite').DatabaseSync)(path.join(catalog.directoryFor(root),'catalog.sqlite'));
  db.exec('CREATE TABLE legacy(value TEXT)');db.close();
  assert.deepEqual(catalog.searchQuestions(root,{q:'月饼'}),[]);
  assert.equal(catalog.getQuestion(root,'x',1,'7'),null);
  const source=await fixtureBook(root,'B2','workbook'),key=await fixtureBook(root,'B2','answer');
  const items=Array.from({length:7},(_,i)=>({...source,itemNo:String(i+1),stem:'分类'+(i===4?'月饼':'文具'),topicIds,answerRef:key}));
  const seed={version:2,items};
  assert.deepEqual(await syncQuestions(root,seed),{version:2,items:7,answerLinks:7});
  assert.deepEqual(catalog.searchQuestions(root,{q:'月饼'}).map(q=>q.itemNo),['5']);
  const combined=catalog.searchQuestions(root,{q:'月饼',topicIds,limit:70});
  assert.equal(combined.length,5);
  assert.equal(combined[0].itemNo,'5');
  assert.equal(catalog.searchQuestions(root,{q:'分类',pdfPage:3}).length,0);
  assert.deepEqual(catalog.getQuestion(root,source.bookId,1,'7').answerRef,key);
  await fs.writeFile(path.join(catalog.directoryFor(root),'books',key.bookId+'.pdf'),'damaged');
  assert.deepEqual(await syncQuestions(root,seed),{version:2,items:7,answerLinks:0});
  assert.equal(catalog.getQuestion(root,source.bookId,1,'7').answerRef,undefined);
  await fs.rm(path.join(catalog.directoryFor(root),'books',source.bookId+'.pdf'));
  assert.deepEqual(await syncQuestions(root,seed),{version:2,items:0,answerLinks:0});
  assert.deepEqual(catalog.searchQuestions(root,{topicIds}),[]);
});

test('unlinked grade-two JPEG selects among indexed editions, grades with both item boxes and archives the verified item',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'item-review-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const source=await fixtureBook(root,'B2','workbook'),other=await fixtureBook(root,'R4','workbook'),key=await fixtureBook(root,'B2','answer');
  const seed={version:1,items:[{...source,stem,topicIds,answerRef:key},{...other,stem,topicIds}]};
  assert.deepEqual(await syncQuestions(root,seed),{version:1,items:2,answerLinks:1});
  assert.equal(catalog.searchQuestions(root,{q:'图形',grade:2}).length,2);
  assert.equal(catalog.searchQuestions(root,{topicIds}).length,2);
  assert.equal(catalog.searchQuestions(root,{q:'三',grade:3}).length,0);
  assert.equal(catalog.searchQuestions(root,{q:'三',bookId:source.bookId})[0].itemNo,'7');
  const live=process.env.TEXTBOOK_ITEM_LIVE_ENV;
  const server=await startWebServer({dataDir:root,host:'127.0.0.1',port:0,envFile:live});
  t.after(()=>server.close());
  const tenant=await server.registry.get(randomUUID());
  const actor={id:randomUUID(),studentId:tenant.initialStudentId,tenantId:tenant.id,role:'parent',generation:0};
  const trace={provider:live?'live':'mock',runs:[]};
  let run,modified=false;
  const credentials=tenant.credentials.bind(tenant);
  tenant.credentials=async()=>{
    const c=live ? await credentials() : {baseUrl:'https://example.test/v1',model:'fixture',apiKey:'synthetic'};
    return {...c,onTrace:event=>run.events.push(event),fetchImpl:async(url,request)=>{
      const body=JSON.parse(request.body),content=body.messages[0].content;
      const prompt=content[0].text;
      const phase=prompt.includes('核对题级候选')?'select':prompt.includes('教材逐题核对')?'grade':'read';
      const entry={phase,model:body.model,images:content.filter(c=>c.type==='image_url').length};
      run.requests.push(entry);
      const q={questionNo:'1-7',questionText:modified?changed:stem,result:'正确',studentAnswer:modified?'2':'3',correctAnswer:modified?'2':'3',topicIds};
      let response={questions:[q]};
      if (phase==='select') {
        const candidates=JSON.parse(prompt.split('候选位置：')[1].split('\n目标题目：')[0]);
        entry.candidates=candidates;
        assert.equal(candidates.length,2);assert.equal(entry.images,3);
        response={checks:[{questionNo:q.questionNo,candidate:modified?null:candidates.find(c=>c.edition==='B2').candidate,
          sameEdition:true,sameQuestion:!modified,evidence:modified?'印刷要求改为正方形':'B2版，第7题，三个三角形和两个正方形'}]};
      }
      if (phase==='grade') {
        entry.targets=JSON.parse(prompt.split('\n目标题目：')[1]);
        const [target]=entry.targets;
        assert.deepEqual(target.sourceBox,sourceBox);assert.deepEqual(target.answerBox,answerBox);
        assert.equal(target.printedItem,'7');assert.equal(target.answerItem,'7');assert.equal(entry.images,3);
        response={checks:[{aligned:true,question:{...q,solutionSummary:'第7题，按形状计数为3。'}}]};
      }
      return live ? c.fetchImpl(url,request) : chatStream(JSON.stringify(response));
    }};
  };
  try {
    for (modified of [false,true]) {
      run={modified,events:[],requests:[]};trace.runs.push(run);
      const bytes=await photograph(root,source,modified);
      const {post}=await tenant.execute('answers:create',[{subject:'数学',title:'合成作答',
        images:[{mime:'image/jpeg',base64:bytes.toString('base64')}]}],actor);
      const draft=await tenant.execute('answers:ai-review',[post.id],actor);
      const [q]=draft.review;
      const refs=q.textbookRefs.filter(r=>r.relation!=='related');
      run.outcome={result:q.result,questionText:q.questionText,refs:refs.map(({relation,itemNo,box,grading})=>({relation,itemNo,box,grading}))};
      assert.ok(run.requests.some(r=>r.phase==='select'));
      if (modified) {
        assert.deepEqual(refs,[]);assert.ok(run.requests.every(r=>r.phase!=='grade'));continue;
      }
      assert.deepEqual(refs.map(r=>[r.bookId,r.itemNo,r.box,r.grading]),[
        [source.bookId,'7',sourceBox,undefined],[key.bookId,'7',answerBox,'used']]);
      const save=(record,rows)=>tenant.execute('answers:save-review',[post.id,rows,true],
        {...actor,expected:{['answers:'+post.id]:record._snapshot}});
      const saved=await save(post,draft.review);
      const opened=await tenant.execute('answers:get',[post.id],actor);
      assert.deepEqual(opened.review[0].textbookRefs.filter(r=>r.relation!=='related'),refs);
      const edited=await save(saved,[{...q,questionText:changed}]);
      assert.ok(edited.review[0].textbookRefs.every(r=>r.relation==='related'));
      run.archived=true;run.editedClaimRejected=true;
    }
  } finally {
    if(process.env.TEXTBOOK_ITEM_TRACE) await fs.writeFile(process.env.TEXTBOOK_ITEM_TRACE,JSON.stringify(trace,null,2)+'\n');
  }
});

function reviewFixture() {
  const subject='数学', edition='B2', link='linked-original';
  const photo={mime:'image/jpeg',bytes:Buffer.from('synthetic submission')};
  const hash=createHash('sha256').update(photo.bytes).digest('hex');
  const page={bookId:'a'.repeat(64),pdfPage:1,subject,edition,grade:2,term:'上',kind:'workbook',text:stem};
  const key={...page,bookId:'b'.repeat(64),pdfPage:2,kind:'answer'};
  page.answerRef={bookId:key.bookId,pdfPage:key.pdfPage};
  const item={...page,itemNo:'7',box:sourceBox,stem,answerRef:{...key,itemNo:'7',box:answerBox}};
  const question={questionNo:'1-7',questionText:stem,result:'正确',studentAnswer:'3',correctAnswer:'3'};
  const secret=Buffer.alloc(32,1);
  const state={search:()=>[item],stored:item};
  const textbooks=createReviewTextbooks('',{
    getPageByImageHash:(_,value)=>value==='linked-image'?page:null,
    getPage:(_,bookId)=>bookId===page.bookId?page:bookId===key.bookId?key:null,
    getQuestion:()=>state.stored,searchQuestions:(_,filters)=>state.search(filters),searchPages:()=>[],
    renderPage:async()=>Buffer.from('synthetic rendered page')
  },async()=>['linked-image'],secret);
  const accept=rows=>new Map(rows.map(row=>[row.questionNo,row]));
  return {subject,edition,link,photo,hash,page,key,item,question,secret,state,textbooks,accept};
}

test('item retrieval follows the configured elementary grade and term when the source is not pinned', async()=>{
  const {subject,photo,question,state,textbooks}=reviewFixture();
  let filters;
  state.search=input=>{filters=input;return [];};
  const curriculum={grade:6,term:'下',edition:'人教版'};
  await textbooks.review([question],subject,[photo],null,{curriculum,selectItems:async()=>new Map()});
  assert.equal(filters.grade,6);
  assert.equal(filters.term,'下');
  assert.equal(filters.edition,'人教版');
});

test('an unindexed question still gets an independent check against its pinned original page',async()=>{
  const {subject,link,photo,question,textbooks,accept}=reviewFixture();
  const calls=[];
  const run=aligned=>textbooks.review([question],subject,[photo],link,{
    selectItems:async()=>{calls.push('item');return new Map();},
    align:async rows=>{calls.push('page');return new Set(aligned?rows.map(row=>row.questionNo):[]);},
    grade:async rows=>{calls.push('grade');return accept(rows);}
  });
  const [verified]=await run(true);
  assert.deepEqual(calls,['item','page','grade']);
  assert.deepEqual(verified.textbookRefs.map(ref=>[ref.relation,ref.via,ref.grading]),[
    ['source','linked',undefined],['answer','linked','used']]);
  calls.length=0;
  const [different]=await run(false);
  assert.deepEqual(calls,['item','page']);
  assert.deepEqual(different.textbookRefs,[]);
});

test('losing an answer pair keeps the signed source, including archived v2 records',async()=>{
  const {subject,edition,link,photo,hash,page,key,item,question,secret,state,textbooks,accept}=reviewFixture();
  const [original]=await textbooks.review([question],subject,[photo],link,{
    selectItems:async()=>new Map([[question.questionNo,item]]),grade:async rows=>accept(rows)
  });
  const [source,answer]=original.textbookRefs;
  assert.equal(answer.grading,'used');
  const priorFields=[subject,[hash],link,['linked-image'],question.questionNo,question.questionText,'item',
    page.bookId,page.pdfPage,edition,undefined,undefined,undefined,'source',
    item.itemNo,item.box,item.edition,item.stem,key.bookId,key.pdfPage,item.answerRef.itemNo,item.answerRef.box];
  const priorSource={...source,receipt:'v2.'+createHmac('sha256',secret).update(JSON.stringify(priorFields)).digest('hex')};
  state.stored={...item,answerRef:undefined};
  for (const signedSource of [source,priorSource]) {
    const [saved]=await textbooks.forSave([original],subject,[hash],link,[[signedSource,answer]]);
    assert.deepEqual(saved.textbookRefs.map(ref=>[ref.relation,ref.itemNo]),[['source','7']]);
    assert.match(saved.textbookRefs[0].receipt,/^v3\./);
  }
  const [altered]=await textbooks.forSave([original],subject,[hash],link,[[priorSource,{...answer,itemNo:'8'}]]);
  assert.deepEqual(altered.textbookRefs,[]);
});

test('paired grading progresses before different candidate groups exhaust the request allowance',async()=>{
  const {subject,link,photo,item,question,state,textbooks,accept}=reviewFixture();
  const candidates=Array.from({length:7},(_,index)=>({...item,itemNo:String(index+1)}));
  const permutations=[];
  for (const a of candidates) for (const b of candidates) for (const c of candidates) {
    if (a.itemNo<b.itemNo&&b.itemNo<c.itemNo) permutations.push([a,b,c]);
  }
  const rows=permutations.slice(0,16).map((_,i)=>({...question,questionNo:'1-'+(i+1),questionText:stem+' '+i}));
  state.search=filters=>permutations[Number(filters.q.split(' ').at(-1))];
  for(const linkedPostId of [null,link]) {
    const calls=[], progress=[];
    const results=await textbooks.review(rows,subject,[photo],linkedPostId,{
      onProgress:entry=>progress.push(entry.completed),
      selectItems:async (batch,_,items)=>{
        calls.push('select');
        return new Map(linkedPostId?[]:batch.map(row=>[row.questionNo,items[0]]));
      },
      align:async batch=>{calls.push('align');return new Set(batch.map(row=>row.questionNo));},
      grade:async batch=>{calls.push('grade');return accept(batch);}
    });
    assert.equal(calls.length,16);
    assert.deepEqual(calls.slice(0,linkedPostId?3:2),linkedPostId?['select','align','grade']:['select','grade']);
    assert.ok(results.some(row=>row.textbookRefs.some(ref=>ref.grading==='used')));
    assert.equal(progress.at(-1),rows.length);
  }
});
