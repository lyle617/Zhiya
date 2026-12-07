// Run explicitly against the two configured vision models, using generated worksheets only.
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const { createAiReview } = require('../core/ai-review-service.cjs');
const { feedbackReport } = require('../core/automatic-feedback.cjs');
const { sub2apiModelSettings } = require('../lib/sub2api-model.cjs');
const samples = [
  [['5 + 3','8'],['9 − 4','6']],
  [['24 + 16','40'],['32 − 7','26']],
  [['24 × 3','72'],['34 + 28','52']],
  [['84 ÷ 7','12'],['45 × 4','160']],
  [['1.25 + 2.5','3.75'],['6.5 − 1.2','5.1']],
  [['25% + 50%','75%'],['0.75 × 8','5']]
];
async function worksheet(browser, grade) {
  const page=await browser.newPage({viewport:{width:1000,height:700},deviceScaleFactor:1});
  try {
    const pairs=samples[grade-1];
    const html='<html lang="zh"><meta charset="utf-8"><style>body{font:32px sans-serif;padding:25px;color:#19232c}h1{font-size:36px}p{margin:45px 0}i{font:italic 45px serif;color:#29446f;margin-left:22px}</style>'+
      '<h1>'+grade+'年级数学</h1>'+pairs.map(([stem,answer],i)=>'<p>'+ (i+1)+'.　'+stem+' = <i>'+answer+'</i></p>').join('')+
      '<p>3.　画一个长方形，说一说它有什么特点。</p><p>我的想法：<i>有四条边。</i></p></html>';
    await page.setContent(html);
    return await page.screenshot({type:'png'});
  }finally{await page.close();}
}
async function main(){
  if(!process.argv.includes('--live')||!process.env.SUB2API_API_KEY||!process.env.SUB2API_REVIEW_VERIFIER_API_KEY)throw Error('请显式指定 --live 并配置首读与复核模型');
  const out=process.argv[process.argv.indexOf('--out')+1];
  if(!process.argv.includes('--out')||!out)throw Error('请指定 --out 验收输出目录');
  await fs.mkdir(out,{recursive:true});
  const browser=await chromium.launch({headless:true});
  let results=[];
  try{
    const grades=process.argv.includes('--grade') ? [Number(process.argv[process.argv.indexOf('--grade')+1])] : samples.map((_,i)=>i+1);
    const run=async()=>{
      for(const grade of gradesIterator){
        const bytes=await worksheet(browser,grade);
        await fs.writeFile(path.join(out,'grade-'+grade+'.png'),bytes);
        const start=Date.now();const expected=['正确','错误','待核对'];
        try{
          const draft=await createAiReview({baseUrl:process.env.SUB2API_BASE_URL,apiKey:process.env.SUB2API_API_KEY,...sub2apiModelSettings(process.env.SUB2API_MODEL),allowInsecureHttp:process.env.SUB2API_BASE_URL.startsWith('http://'),
            reviewVerifier:{...sub2apiModelSettings(process.env.SUB2API_REVIEW_VERIFIER_MODEL),apiKey:process.env.SUB2API_REVIEW_VERIFIER_API_KEY},automaticFeedback:true,subject:'数学',curriculum:{grade,term:'上',edition:'人教版'},images:[{mime:'image/png',bytes}]});
          const rows=feedbackReport(draft,['page-001.png']);
          const rowResults=rows.map((q,i)=>({no:q.questionNo,result:q.result,status:q.feedbackDecision.status,expected:expected[i],reason:q.feedbackDecision.reason}));
          const passed=rows.length===3&&rows.every((q,i)=>q.result===expected[i]);
          results.push({grade,passed,seconds:Math.round((Date.now()-start)/1000),rows:rowResults});
          await fs.writeFile(path.join(out,'grade-'+grade+'.json'),JSON.stringify({rows:rowResults,evidence:draft.feedbackEvidence},null,2));
          console.log(JSON.stringify(results.at(-1)));
        }catch(e){results.push({grade,passed:false,error:e.stack});console.log(JSON.stringify(results.at(-1)));}
      }
    };
    const gradesIterator=grades.values();
    await Promise.all([run(),run()]);
    results.sort((a,b)=>a.grade-b.grade);
    await fs.writeFile(path.join(out,'summary.json'),JSON.stringify(results,null,2));
    if(!results.every(r=>r.passed))process.exitCode=1;
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
