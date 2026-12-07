const http=require('node:http');const {Readable}=require('node:stream');
const {chatStream}=require('../test/pi-sse.cjs');
const {PdfService}=require('../lib/pdf.cjs');

async function bankAnswer(question, source, message, pdf) {
 if (!source.choices?.length) return source.answer;
 const correct = source.choices.find(choice => choice.key === source.answer);
 if (!correct) return '';
 if (!source.hideChoiceText) return question.choices.find(choice => choice.text === correct.text)?.key || '';
 if (!Array.isArray(message) || !correct.figure) return '';
 const png = await pdf.rasterizeFigure(correct.figure);
 for (const choice of question.choices) {
  const label = '题目' + question.itemId + '的选项' + choice.key + '配图';
  const index = message.findIndex(part => part.type === 'text' && part.text === label);
  if (index >= 0 && message[index + 1]?.image_url?.url.endsWith(',' + png.base64)) return choice.key;
 }
 return '';
}

async function ordinalAnswer(message, question, pdf) {
 const label=message.findIndex(part=>part.type==='text'&&part.text===`题目${question.itemId}的题干配图`);
 const source=message[label+1]?.image_url?.url;
 if(label<0||!source)return '';
 return pdf.page('<!doctype html><meta charset="utf-8">',page=>page.evaluate(async source=>{
  const image=new Image();image.src=source;await image.decode();
  const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=1;
  const context=canvas.getContext('2d');context.drawImage(image,0,Math.floor(image.height/2),image.width,1,0,0,image.width,1);
  const pixels=context.getImageData(0,0,canvas.width,1).data;
  const runs=[];
  for(let x=0,start=null;x<=image.width;x++){
   const offset=x*4;
   const black=x<image.width&&pixels[offset]<40&&pixels[offset+1]<40&&pixels[offset+2]<40&&pixels[offset+3]>200;
   if(black&&start===null)start=x;
   else if(!black&&start!==null){runs.push(x-start);start=null;}
  }
  const target=runs.findIndex(width=>width>8);
  return target>=0&&target%2===0?String(target/2+1):'';
 },source));
}

async function startPiFixture(){
 const requests=[];let failReview=true;
 const ordinalImages=new PdfService();
 const server=http.createServer(async(req,res)=>{
  if(req.url!=='/v1/chat/completions'||req.headers.authorization!=='Bearer pi-fixture-key'){res.writeHead(403);res.end();return;}
  let raw='';for await(const part of req)raw+=part;const body=JSON.parse(raw),prompt=JSON.stringify(body.messages);
  const kind=prompt.includes('验收即将给学生使用')?'audit':prompt.includes('独立解答以下题目')?'independent':prompt.includes('题目资料：')?'mapping':prompt.includes('逐题批阅')?'review':(/恰好 \d+ 道/.test(prompt))?'practice':prompt.includes('连接测试')||prompt.includes('图片输入测试')?'connection':prompt.includes('孩子本周数学学习的周报')?'report':'coach';
  requests.push({kind,images:Array.isArray(body.messages[0].content)&&body.messages[0].content.some(p=>p.type==='image_url'),model:body.model,reasoningEffort:body.reasoning_effort});
  if(kind==='review'&&failReview){failReview=false;res.writeHead(503,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:'Temporary gateway unavailable'}}));return;}
  let text=kind==='mapping'?JSON.stringify({topicIds:['cnm_p002'],reason:'考查5以内数的大小比较'}):kind==='review'?JSON.stringify({questions:[{questionNo:'1',result:'错误',errorType:'概念',knowledgePoints:['数的大小'],topicIds:['cnm_p002'],studentAnswer:'3大于4',correctAnswer:'3小于4',solutionSummary:'一一对应比较数量'}]}):kind==='practice'?JSON.stringify({questions:Array.from({length:5},(_,i)=>({prompt:'计算 '+i+' + 2',answer:String(i+2)}))}):kind==='connection'?'OK':'先摆两排积木，再比较哪一排更多，并自己检查。';
  const message=body.messages[0].content,plain=typeof message==='string'?message:message.find(p=>p.type==='text')?.text||'';
  if(kind==='practice'&&plain.includes('学习上下文：')){
    const context=JSON.parse(plain.split('学习上下文：')[1].split('\n')[0]);const count=Number(plain.match(/恰好 (\d+) 道/)[1]);
    const questions=Array.from({length:count},(_,i)=>{
      if(context.topic.id==='cnm_p014'&&context.questionTypes?.includes('judgment')){
        const prompt=['判断：圆柱的底面是圆。','判断：球可以向多个方向滚动。','判断：正方体有六个面。'][i%3];
        return {criterionIndexes:[0],questionType:'judgment',prompt,answer:'正确'};
      }
      if(context.topic.id==='cnm_p001'){const n=i%5+1;return i<5?{criterionIndexes:[0],answer:String(n),mathSpec:{kind:'count',objects:Array.from({length:n},(_,j)=>'obj'+j)}}:{criterionIndexes:[1],answer:'4',mathSpec:{kind:'neighbor',value:3,direction:'after'}};}
      if(context.topic.id==='cnm_p003')return {criterionIndexes:[1],answer:String(i%5+1),mathSpec:{kind:'ordinal',objects:['a','b','c','d','e'],target:['a','b','c','d','e'][i%5],direction:'left'}};
      if(context.topic.id==='cnm_p013')return {criterionIndexes:[0],answer:String(i+3),mathSpec:{kind:'add_sub',initial:i+2,steps:[{op:'+',value:3},{op:'-',value:2}]}};
      if(context.topic.id==='cnm_p010')return {criterionIndexes:[0],answer:String(i+2),mathSpec:{kind:'add',initial:i+1,steps:[{op:'+',value:1}]}};
      if(context.topic.id==='cnm_p006'){const a=i%3+1,b=Math.floor(i/3)+1;return {criterionIndexes:[0],answer:String(a+b),mathSpec:{kind:'add',initial:a,steps:[{op:'+',value:b}]}};}
      return {criterionIndexes:[0],prompt:'合成练习 '+(i+1),answer:String(i+1)};
    });text=JSON.stringify({questions});
  }
  if(kind==='independent'){
    // Later text parts label their following images; only the first carries the JSON task.
    const task=typeof message==='string'?message:message.find(p=>p.type==='text').text;
    const views=JSON.parse(task.split('题目：')[1]),taxonomy=require('../core/taxonomy.cjs');
    const solutions=await Promise.all(views.map(async(q,index)=>{
      let answer;const canonical=taxonomy.questions.find(x=>x.prompt===q.prompt&&
        JSON.stringify((x.choices||[]).map(c=>x.hideChoiceText?'':c.text).sort())===JSON.stringify((q.choices||[]).map(c=>c.text||'').sort()));
      if(canonical)answer=await bankAnswer(q,canonical,message,ordinalImages);
      else if(q.prompt.startsWith('判断：'))answer='正确';
      else if(q.hasFigure&&q.prompt.includes('一共有几个圆'))answer=String(index+1);
      else if(q.hasFigure&&q.prompt.includes('涂黑的圆排第几'))answer=await ordinalAnswer(message,q,ordinalImages);
      else if(q.prompt.includes('的后面一个数'))answer=String(Number(q.prompt.match(/\d+/)[0])+1);
      else if(q.prompt.includes('的前面一个数'))answer=String(Number(q.prompt.match(/\d+/)[0])-1);
      else if(q.prompt.includes('计算：')){const expression=q.prompt.split('计算：')[1].split('=')[0],terms=expression.match(/\d+|[+-]/g);let n=Number(terms[0]);for(let i=1;i<terms.length;i+=2)n+=terms[i]==='+'?Number(terms[i+1]):-Number(terms[i+1]);answer=String(n);}
      else answer=q.prompt.match(/合成练习 (\d+)/)?.[1]||'0';
      return {itemId:q.itemId,answer,ambiguous:false,summary:'合成金标准独立解答'};
    }));
    text=JSON.stringify({...practiceAudit(views,readPracticeCauses(task)),solutions});
  }
  if(kind==='report'){
    const evidence=JSON.parse(plain.split('证据：')[1].split('\n')[0]);
    const item=evidence.find(e=>e.result!=='待核对'&&e.topicIds?.length);
    const refs=[...new Set([evidence[0]?.ref,item?.ref].filter(Boolean))];
    text=JSON.stringify({observations:refs.map(ref=>({refs:[ref]})),
      childMessage:'下次也可以把思路讲一讲。',suggestion:item?{topicId:item.topicIds[0],ref:item.ref}:null});
  }
  if(kind==='audit'){
    const task=typeof message==='string'?message:message.find(p=>p.type==='text').text;
    text=JSON.stringify(practiceAudit(JSON.parse(task.split('验收题目：')[1]),readPracticeCauses(task)));
  }
  const response=chatStream(text);res.writeHead(200,{'content-type':'text/event-stream'});Readable.fromWeb(response.body).pipe(res);
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 return {baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',requests,failNextReview:()=>{failReview=true;},close:async()=>{
  await new Promise(resolve=>server.close(resolve));await ordinalImages.close();
 }};
}
function readPracticeCauses(task){
 const line=task.split('\n').find(value=>value.startsWith('课程：'));
 return line?JSON.parse(line.slice('课程：'.length)).confirmedCauses||[]:[];
}
function practiceAudit(items,causes=[]){
 const {identifyQuestionType}=require('../core/practice-question-types.cjs');
 const pass={status:'pass',reason:'合成用例已逐题验收。'};
 const pedagogy={...pass,studentAction:'根据题目中的数量或图形完成指定操作',shortcut:{status:'none',reason:'题干没有给出所求结果'}};
 const causeCoverage=causes.map(({causeIndex})=>({causeIndex,...pass,itemIds:items.slice(0,1).map(q=>q.itemId)}));
 return {items:items.map(q=>({itemId:q.itemId,accuracy:pass,pedagogy,
  ...(q.choices?.length?{questionType:'choice'}:q.prompt?.startsWith('判断：')?{questionType:'judgment'}:q.prompt?.includes('计算：')?{questionType:'calculation'}:identifyQuestionType(q)?{questionType:identifyQuestionType(q)}:{})})),group:{...pass,reviseItemIds:[],causeCoverage}};
}
module.exports={startPiFixture,practiceAudit};
