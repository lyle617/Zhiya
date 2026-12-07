const {readFile}=require('node:fs/promises');
const {parseEnv}=require('node:util');
const {randomUUID}=require('node:crypto');
const taxonomy=require('../core/taxonomy.cjs');
const {buildPracticeContext}=require('../core/practice-context.cjs');
const {prepareCheckedPractice}=require('../core/ai-practice-service.cjs');
const {renderPracticeCandidate}=require('../core/practice-checks.cjs');
const {bankFigure}=require('../core/practice-bank-figures.cjs');
const {completeWithPi}=require('../core/pi-runtime.cjs');
const {PdfService}=require('../lib/pdf.cjs');
const {sub2apiModelSettings}=require('../lib/sub2api-model.cjs');

module.exports=class PracticeQualityProvider {
  id(){return 'sun-practice-quality';}

  async callApi(_prompt,{vars}){
    const envFile=process.env.SUN_PRACTICE_EVAL_ENV;
    if(!envFile)return {error:'Set SUN_PRACTICE_EVAL_ENV to an explicit service config file.'};
    const env=parseEnv(await readFile(envFile,'utf8'));
    if(!env.SUB2API_API_KEY||!env.SUB2API_BASE_URL)return {error:'The service config requires a Sub2API URL and key.'};
    const context=await buildPracticeContext({
      topicId:vars.topicId,mode:vars.mode||'ai',presentation:vars.presentation||'auto',count:4
    },{taxonomy,studentId:'synthetic-practice-eval'});
    const pdf=new PdfService();
    try{
      let questions;
      if(vars.prompt){
        questions=[renderPracticeCandidate({criterionIndexes:[vars.criterionIndex??0],prompt:vars.prompt,answer:vars.expectedAnswer,explanation:vars.explanation},context)];
      }else if(vars.oldQuestionId){
        const original=taxonomy.selectPractice([vars.topicId],{count:4}).find(q=>q.questionId===vars.oldQuestionId);
        questions=[{...original,figure:bankFigure(original.questionId)||original.figure,itemId:randomUUID(),origin:{kind:'adapted',questionId:original.questionId},criterionIndexes:[],answerFormat:original.type==='choice'?'choice':original.type==='numeric'?'number':'text'}];
      }else if(vars.fixture==='count-only-layout'){
        questions=[3,5,4].map(n=>renderPracticeCandidate({criterionIndexes:[0],answer:String(n),mathSpec:{kind:'count',objects:Array.from({length:n},(_,i)=>'circle'+i)}},context));
      }
      const result=await prepareCheckedPractice({context,questions},{
        complete:input=>completeWithPi({
          ...input,baseUrl:env.SUB2API_BASE_URL,apiKey:env.SUB2API_API_KEY,
          ...sub2apiModelSettings(process.env.SUN_PRACTICE_EVAL_MODEL,env.SUB2API_MODEL),allowInsecureHttp:env.SUB2API_BASE_URL.startsWith('http:')
        }),
        rasterizeFigure:svg=>pdf.rasterizeFigure(svg)
      });
      return {output:JSON.stringify({
        state:result.quality.state,calls:result.calls,repairs:result.repairRounds,
        group:result.quality.group,rejected:result.quality.rejected,
        questions:result.questions.map((q,i)=>({
          prompt:q.prompt,answer:q.answer,explanation:q.explanation,choices:q.choices,figure:q.figure,
          sourceId:q.origin.questionId,checks:result.quality.items[i].checks
        }))
      })};
    }finally{await pdf.close();}
  }
};
