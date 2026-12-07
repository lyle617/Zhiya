(function(root){
  'use strict';
  const R=root.KnowledgeRender,E=R.escape;
  let options,host,epoch=0,bindingEpoch=0,selected=new Set(),topics=new Map(),session=null,origin=null,feedback=false,graph=null,helpInitial='',helpRecord=null,searchSequence=0,graphSequence=0,helpRows=new Map(),trainingEditInitial='',curriculumFilter;
  const $=id=>document.getElementById(id);
  const resultLabel={correct:'做对了',wrong:'需要再想想',skip:'暂时不会'};
  const labels={weak:'薄弱',shaky:'不稳',mastered:'掌握（含推断）',untested:'未测'};
  async function run(task){const token=epoch;try{const value=await task();return token===epoch?value:null;}catch(error){if(token===epoch)options.toast(error.message||'操作失败，请重试');return null;}}
  function math(element){if(root.renderMathInElement)root.renderMathInElement(element,{delimiters:[{left:'$$',right:'$$',display:true},{left:'$',right:'$',display:false}],throwOnError:false});}
  function name(id){return topics.get(typeof id==='string'?id:id.id)?.name||(typeof id==='string'?id:id.id);}
  function sourcePage(questionNo,pageCount){
    const page=Number(String(questionNo??'').match(/^(\d+)[-–—]/)?.[1]);
    return page>=1&&page<=pageCount?page:pageCount===1?1:0;
  }
  function sourceHtml(ref){
    if(!ref)return '';
    const source=ref.sourceSnapshot,page=sourcePage(ref.questionNo,source?.pageCount);
    return `<div class="knowledge-source"><h4>原错题 · 第 ${E(ref.questionNo)} 题</h4>`+
      (source?.title?`<p class="knowledge-note">${E(source.title)}</p>`:'')+
      (source?.questionText?`<p class="knowledge-stem">${E(source.questionText)}</p>`:'<p class="knowledge-note">这条记录未保存文字题干。</p>')+
      (ref.answerId&&options.previewAnswer?`<button type="button" class="btn small-btn" data-knowledge-source>查看作答原页${page?' · 第 '+page+' 页':''}</button>`:'')+'</div>';
  }
  async function previewSource(ref){
    if(!ref?.answerId)return;
    const answer=await run(()=>options.desktop.getAnswer(ref.answerId));
    if(!answer)return;
    if(!answer.pageOrder?.length){options.toast('这份作答没有可查看的页面');return;}
    options.previewAnswer(answer,Math.max(0,sourcePage(ref.questionNo,answer.pageOrder.length)-1));
  }
  function mount(config){
    options=config;host=$('knowledgeWorkspace');
    host.innerHTML=`<div class="knowledge-workspace">
      <div class="knowledge-grid"><section class="knowledge-panel knowledge-picker"><h3>选择知识点</h3><div class="knowledge-filters"><label>搜索知识点<input id="knowledgeSearch" type="search" placeholder="知识点、单元或编号"></label><label>年级 / 册次<select id="knowledgeGrade"><option value="primary" selected>小学（1–6 年级）</option><option value="">全部年级</option>${[1,2,3,4,5,6,7,8,9,10,11,12,13,14].map((grade,index)=>`<option value="${grade}">${index<9?grade+'年级':['高中必修一','高中必修二','选择性必修一','选择性必修二','选择性必修三'][index-9]}</option>`).join('')}</select></label><label>学期<select id="knowledgeSemester"><option value="">上下册</option><option>上</option><option>下</option></select></label></div><p id="knowledgeSearchCount" class="knowledge-note" role="status"></p><div id="knowledgeTopics" class="knowledge-topic-list"></div></section>
      <section class="knowledge-panel knowledge-targets">
        <h3>诊断目标</h3><div id="knowledgeSelection" class="knowledge-selection"></div><div id="knowledgeOrigin" hidden></div>
        <div class="knowledge-controls">
          <div class="knowledge-actions"><label>诊断题量<select id="knowledgeLimit">${[8,12,16,24,30].map(n=>`<option>${n}</option>`).join('')}</select></label><button id="knowledgeStart" class="btn primary" type="button">开始诊断</button><button id="knowledgeScreen" class="btn" type="button">按册次筛查</button></div>
          <div class="knowledge-actions" data-parent-only hidden><button id="knowledgePractice" class="btn primary" type="button" disabled>为选中知识点出练习</button></div>
        </div>
        <h3 class="knowledge-graph-heading">先修关系</h3><div id="knowledgeGraph" class="knowledge-graph" role="img" aria-label="所选知识点与两层先修关系图"><div class="knowledge-graph-empty">选择知识点后显示先修关系</div></div><details><summary class="knowledge-note">查看关系文字说明</summary><div id="knowledgeGraphText" class="knowledge-note"></div></details>
      </section></div>
      <section id="knowledgeSession" class="knowledge-panel" hidden></section>
      <section class="knowledge-panel"><h3>当前学生的诊断记录</h3><div id="knowledgeHistory" class="knowledge-history"></div></section><section class="knowledge-panel"><h3>求助与核验记录</h3><div id="knowledgeHelpHistory" class="knowledge-history"></div></section>
    </div>`;
    const dialog=document.createElement('dialog');dialog.id='knowledgeHelp';dialog.setAttribute('aria-label','AI 学习求助与核验');dialog.className='knowledge-dialog';document.body.append(dialog);
    const binding=document.createElement('dialog');binding.id='knowledgeBinding';binding.setAttribute('aria-label','标准知识点关联');binding.className='knowledge-dialog';document.body.append(binding);
    for(const id of ['knowledgeSearch','knowledgeGrade','knowledgeSemester'])$(id).addEventListener(id==='knowledgeSearch'?'input':'change',()=>void search());
    $('knowledgeTopics').addEventListener('click',event=>{const button=event.target.closest('[data-topic]');if(button){origin=null;selected.has(button.dataset.topic)?selected.delete(button.dataset.topic):selected.add(button.dataset.topic);void search();void selection();}});
    $('knowledgeSelection').addEventListener('click',event=>{const button=event.target.closest('[data-remove-topic]');if(button){selected.delete(button.dataset.removeTopic);origin=null;void selection();void search();}});
    $('knowledgeStart').onclick=()=>void start(false);$('knowledgeScreen').onclick=()=>void start(true);$('knowledgePractice').onclick=()=>void practice(false);
    $('knowledgeHistory').onclick=event=>{const remove=event.target.closest('[data-remove-learning]');if(remove){void removeRecord(remove.dataset.removeLearning);return;}const button=event.target.closest('[data-diagnosis]');if(button)void openSession(button.dataset.diagnosis);};
    $('knowledgeHelpHistory').onclick=event=>{const remove=event.target.closest('[data-remove-learning]');if(remove){void removeRecord(remove.dataset.removeLearning);return;}const button=event.target.closest('[data-open-help]');const item=button&&helpRows.get(button.dataset.openHelp);if(item)void openHelp({prompt:item.questionPrompt||item.questionKey},item.questionKey,{recordId:item.id,diagnosisId:item.diagnosisId,trainingId:item.trainingId});};
    $('knowledgeSession').addEventListener('click',event=>void sessionAction(event));
    host.addEventListener('click',event=>{
      const button=event.target.closest('[data-knowledge-source]');
      if(button)void previewSource(button.closest('#knowledgeSession')?session?.origin:origin);
    });
    return root.KnowledgeWorkspace;
  }
  async function load(){
    if(!options.desktop?.knowledgeCatalog)return;
    const {grade, term} = options.curriculum?.() || {};
    const scope = grade ? grade + term : 'primary';
    if (scope !== curriculumFilter) {
      $('knowledgeGrade').value = grade || 'primary';
      $('knowledgeSemester').value = term || '';
      curriculumFilter = scope;
    }
    const data=await run(()=>options.desktop.knowledgeCatalog({limit:1000}));if(!data)return;
    topics=new Map(data.topics.map(topic=>[topic.id,topic]));
    await search();await history();
  }
  async function search(){
    const sequence=++searchSequence;
    const query=$('knowledgeSearch').value,grade=$('knowledgeGrade').value,semester=$('knowledgeSemester').value;
    const primary=grade==='primary';
    const data=await run(()=>options.desktop.knowledgeCatalog({query,grade:primary?'':grade,semester,limit:1000}));if(!data||sequence!==searchSequence)return;
    const matches=primary?data.topics.filter(topic=>topic.grade>=1&&topic.grade<=6):data.topics;
    $('knowledgeSearchCount').textContent=matches.length+' 个知识点';
    $('knowledgeTopics').innerHTML=matches.map(topic=>`<button type="button" class="knowledge-topic" data-topic="${E(topic.id)}" aria-pressed="${selected.has(topic.id)}"><strong>${E(topic.name)}</strong><small>${E(topic.chapter)}</small></button>`).join('')||'<p class="knowledge-note">没有匹配项，请调整名称或册次。</p>';
  }
  function graphMessage(container,message){
    const placeholder=document.createElement('div');
    placeholder.className='knowledge-graph-empty';
    placeholder.textContent=message;
    container.replaceChildren(placeholder);
  }
  async function selection(){
    const sequence=++graphSequence;
    const container=$('knowledgeGraph'),text=$('knowledgeGraphText');
    $('knowledgePractice').disabled=selected.size!==1;
    $('knowledgeSelection').innerHTML=[...selected].map(id=>`<button type="button" data-remove-topic="${E(id)}" aria-label="取消选择${E(name(id))}">${E(name(id))} ×</button>`).join('')||'<p class="knowledge-note">尚未选择知识点</p>';
    $('knowledgeOrigin').hidden=!origin;$('knowledgeOrigin').innerHTML=sourceHtml(origin);math($('knowledgeOrigin'));
    if(graph){graph.destroy();graph=null;}
    text.textContent='';
    if(!selected.size){graphMessage(container,'选一个知识点，查看它需要的基础。');return;}
    graphMessage(container,'正在加载先修关系…');
    const data=await run(()=>options.desktop.knowledgeGraph([...selected]));
    if(sequence!==graphSequence)return;
    if(!data){graphMessage(container,'暂时无法读取先修关系。');return;}
    text.textContent=data.edges.length?data.edges.map(edge=>name(edge.prerequisiteId)+' → '+name(edge.topicId)+'（'+(edge.strength==='hard'?'硬先修':'相关先修')+'）').join('；'):'所选知识点没有更早的先修节点。';
    try{
      await root.loadKnowledgeGraph?.();
      if(sequence!==graphSequence)return;
      container.replaceChildren();
      graph=root.cytoscape({
        container,
        elements:[...data.nodes.map(node=>({data:{id:node.id,label:node.name,selected:selected.has(node.id)?1:0}})),...data.edges.map(edge=>({data:{source:edge.prerequisiteId,target:edge.topicId,strength:edge.strength}}))],
        style:[
          {selector:'node',style:{'background-color':'#edf6f1','border-color':'#78ad96','border-width':1,'label':'data(label)','text-wrap':'wrap','text-overflow-wrap':'anywhere','text-max-width':138,'font-size':12,'width':154,'height':52,'shape':'roundrectangle','color':'#183b32','text-valign':'center','text-halign':'center'}},
          {selector:'node[selected = 1]',style:{'background-color':'#236b57','color':'#fff'}},
          {selector:'edge',style:{'width':1.5,'line-color':'#8caa9c','target-arrow-color':'#8caa9c','target-arrow-shape':'triangle','curve-style':'bezier'}},
          {selector:'edge[strength = "soft"]',style:{'line-style':'dashed'}}
        ],
        layout:{name:'dagre',rankDir:'TB',rankSep:32,padding:18},minZoom:.3,maxZoom:1.5
      });
      let width=container.clientWidth,height=container.clientHeight;
      graph.on('resize',event=>{
        const nextWidth=container.clientWidth,nextHeight=container.clientHeight;
        if(!nextWidth||!nextHeight||(nextWidth===width&&nextHeight===height))return;
        width=nextWidth;height=nextHeight;
        event.target.fit(undefined,18);
      });
      graph.on('tap','node',event=>options.toast(name(event.target.id())));
    }catch{
      if(sequence!==graphSequence)return;
      if(graph){graph.destroy();graph=null;}
      graphMessage(container,'图谱暂时无法显示，可查看下方的文字关系。');
      text.closest('details').open=true;
    }
  }
  async function history(){
    const rows=await run(()=>options.desktop.listDiagnoses());if(!rows)return;
    $('knowledgeHistory').innerHTML=rows.map(record=>`<div class="knowledge-history-row"><button type="button" data-diagnosis="${E(record.id)}"><strong>${E(record.label)}</strong><small>${record.canResume?(record.status==='active'?(record.selfStudy?'继续自主练习':'继续诊断'):record.status==='abandoned'?'已放弃':'查看结果'):'旧版本记录，仅可查看'} · 已答 ${record.asked}/${record.limit} 题 · ${new Date(record.updatedAt).toLocaleDateString('zh-CN')}</small></button><button class="btn ghost" type="button" data-remove-learning="${E(record.id)}">删除记录</button></div>`).join('')||'<p class="knowledge-note">还没有诊断记录。从知识点或已确认错题开始，进度会自动保存在当前学生名下。</p>';
    const helps=await run(()=>options.desktop.listHelp());if(!helps)return;helpRows=new Map(helps.map(item=>[item.id,item]));
    $('knowledgeHelpHistory').innerHTML=helps.map(item=>`<div class="knowledge-history-row"><button type="button" data-open-help="${E(item.id)}"><strong>${E(item.problem||item.questionPrompt||'这道题的求助记录')}</strong><small>${new Date(item.updatedAt).toLocaleDateString('zh-CN')} · ${E(item.explanation?'已写下自己的解释':'核验记录待补充')}</small></button><button class="btn ghost" type="button" data-remove-learning="${E(item.id)}">删除记录</button></div>`).join('')||'<p class="knowledge-note">在诊断或练习题中记录怎样提问、核验和修改，记录按每次练习分别保存。</p>';
  }
  async function removeRecord(id){if(!await options.confirm('删除这条学习记录？','删除后不能直接撤销。删除诊断会保留已经写下的求助记录，可单独清理。','删除'))return;const value=await run(()=>options.desktop.removeLearningRecord(id));if(value){if(session?.id===id){session=null;renderSession();}await history();options.toast('学习记录已删除');}}
  async function open(input={}){
    selected=new Set(input.topicIds||[]);origin=input.origin||null;options.navigate();
    await load();await selection();
  }
  async function start(screen){
    let ids=[...selected];
    if(screen){
      const grade=$('knowledgeGrade').value;
      if(!grade||grade==='primary'){options.toast('先选择年级或册次，再开始整体筛查');return;}
      const catalog=await run(()=>options.desktop.knowledgeCatalog({grade,semester:$('knowledgeSemester').value,limit:1000}));
      if(!catalog)return;
      ids=catalog.topics.map(topic=>topic.id);origin=null;
    }
    if(!ids.length){options.toast('请先选择至少一个数学知识点');return;}
    const value=await run(()=>options.desktop.startDiagnosis({topicIds:ids,mode:screen?'screen':'target',limit:Number($('knowledgeLimit').value),origin}));
    if(!value)return;session=value;feedback=false;renderSession();await history();$('knowledgeSession').scrollIntoView({behavior:'smooth',block:'start'});
  }
  async function openSession(id){const value=await run(()=>options.desktop.getDiagnosis(id));if(!value)return;if(value.selfStudy){renderStudy(value);return;}session=value;selected=new Set(value.targets);origin=value.origin;feedback=false;renderSession();await selection();}
  let studyTicket=0;
  function studyDialog(){
    let dialog=$('knowledgeSelfStudy');
    if (!dialog) {
      dialog=document.createElement('dialog');
      dialog.id='knowledgeSelfStudy';
      dialog.className='knowledge-dialog self-study-dialog';
      dialog.setAttribute('aria-labelledby','selfStudyTitle');
      dialog.onclose=()=>{studyTicket++;void options.onSelfStudyChange?.();};
      document.body.append(dialog);
    }
    return dialog;
  }
  function studyHeading(dialog,title,close='返回'){
    dialog.innerHTML='<div class="knowledge-session-head"><h2 id="selfStudyTitle" tabindex="-1">'+E(title)+'</h2><button class="btn" type="button" data-study-close>'+E(close)+'</button></div><div data-study-body></div>';
    dialog.querySelector('[data-study-close]').onclick=()=>dialog.close();
    if (!dialog.open) dialog.showModal();
    $('selfStudyTitle').focus();
    return dialog.querySelector('[data-study-body]');
  }
  function showStudyError(body,error,goBack){
    body.innerHTML='<p class="knowledge-note" role="alert"></p><button class="btn" type="button">选别的知识点</button>';
    body.querySelector('p').textContent=error.message||'暂时打不开，请再试一次。';
    body.querySelector('button').onclick=goBack;
  }
  async function selfStudy(topicId,retryId,reviewDue=false){
    const dialog=studyDialog(), ticket=++studyTicket;
    const body=studyHeading(dialog,topicId?'练一道题':'想练什么？');
    body.textContent='正在准备…';
    try{
      if (topicId){
        const record=await options.desktop.startDiagnosis({selfStudy:true,topicIds:[topicId],reviewDue,...(retryId?{retryId}:{})});
        if (ticket===studyTicket && dialog.open) renderStudy(record);
        return;
      }
      const curriculum=options.curriculum?.();
      const grade=curriculum?.grade,term=curriculum?.term;
      const selectOptions=(values,selected,label)=>values.map(value=>'<option value="'+E(value)+'" '+(value===selected?'selected':'')+'>'+E(label(value))+'</option>').join('');
      body.innerHTML=(curriculum?'<p class="knowledge-note">'+E(grade)+'年级'+E(term)+'册 · 人教版题库'+(curriculum.edition!=='人教版'?'（你在学'+E(curriculum.edition)+'，可选学过的内容）':'')+'</p>':
        '<div class="knowledge-filters"><label>年级<select id="studyGrade"><option value="">选年级</option>'+selectOptions([1,2,3,4,5,6],grade,v=>v+'年级')+'</select></label><label>学期<select id="studyTerm"><option value="">选上册或下册</option>'+selectOptions(['上','下'],term,v=>v+'册')+'</select></label></div>')+
        '<div data-study-topics aria-live="polite"></div>';
      const picker=body.querySelector('[data-study-topics]');
      let searchId=0;
      const loadTopics=async()=>{
        const request=++searchId;
        const selectedGrade=grade||$('studyGrade')?.value,semester=term||$('studyTerm')?.value;
        if (!selectedGrade || !semester){picker.textContent='选好年级和学期，就能看到学过的单元。';return;}
        picker.textContent='正在找题…';
        try{
          const response=await options.desktop.knowledgeCatalog({selfStudy:true,grade:selectedGrade,semester,limit:1000});
          if (ticket!==studyTicket || request!==searchId || !dialog.open) return;
          const chapters=new Map();
          const available=response.topics.filter(topic=>topic.canSelfStudy);
          for (const topic of available) {
            const chapter=topic.chapter.replace(/^.+?册\s*/, '');
            if (!chapters.has(chapter)) chapters.set(chapter,[]);
            chapters.get(chapter).push(topic);
          }
          picker.innerHTML=[...chapters].map(([chapter,group],i)=>'<details class="study-unit" '+(!i?'open':'')+'><summary>'+E(chapter)+'</summary><div class="knowledge-topic-list">'+group.map(t=>'<button class="knowledge-topic" data-study-topic="'+E(t.id)+'" type="button">'+E(t.name)+'</button>').join('')+'</div></details>').join('')||'<p>这册暂时没有可自练的题。</p>';
          const missing=response.topics.filter(topic=>!topic.canSelfStudy);
          if(missing.length) picker.insertAdjacentHTML('beforeend','<details class="study-unit"><summary>还有 '+missing.length+' 个知识点在核题</summary><p class="knowledge-note">'+missing.map(t=>E(t.name)).join('、')+'。你可以先选上面学过的内容练一练。</p></details>');
        }catch(error){if(request===searchId && ticket===studyTicket)picker.textContent=error.message;}
      };
      picker.onclick=event=>{const topic=event.target.closest('[data-study-topic]');if(topic)void selfStudy(topic.dataset.studyTopic);};
      body.onchange=()=>void loadTopics();
      await loadTopics();
    }catch(error){if(ticket===studyTicket && dialog.open)showStudyError(body,error,()=>void selfStudy());}
  }
  async function resumeSelfStudy(id){
    const dialog=studyDialog(),ticket=++studyTicket,body=studyHeading(dialog,'继续练习');
    body.textContent='正在打开…';
    try{
      const record=await options.desktop.getDiagnosis(id);
      if(ticket!==studyTicket || !dialog.open)return;
      if(!record.selfStudy || !record.canResume)throw new Error('这次练习已更新，请重新选一道。');
      renderStudy(record);
    }catch(error){if(ticket===studyTicket && dialog.open)showStudyError(body,error,()=>void selfStudy());}
  }
  function renderStudy(record){
    const dialog=studyDialog(),ticket=++studyTicket,q=record.question;
    const body=studyHeading(dialog,q?record.label:'这题练完了',q?'下次继续':'完成');
    options.desktop.pinRecord?.('learning',record);
    if (!q){
      const feedback=record.feedback;
      if(!feedback){body.textContent='这次练习已结束。';return;}
      body.innerHTML='<div class="knowledge-feedback" role="status"><strong>'+E(feedback.result==='correct'?(feedback.assisted?'有帮助，做对了':'自己做对了'):'再想一想')+'</strong><p>'+E(feedback.prompt)+'</p>'+R.answerHtml(feedback)+'</div><div class="knowledge-actions">'+
        (feedback.result==='wrong'?'<button class="btn primary" type="button" data-study-retry>这题再试一次</button>':'')+
        '<button class="btn" type="button" data-study-another>同一个知识点再练一道</button><button class="btn" type="button" data-study-explain>说说我的想法</button></div>';
      const [topicId]=record.targets;
      body.querySelector('[data-study-retry]')?.addEventListener('click',()=>void selfStudy(topicId,record.id));
      body.querySelector('[data-study-another]').onclick=()=>void selfStudy(topicId);
      body.querySelector('[data-study-explain]').onclick=()=>void openHelp(feedback,feedback.questionId,{diagnosisId:record.id});
      math(body);
      void options.onSelfStudyChange?.();
      return;
    }
    body.innerHTML='<form><div class="knowledge-question">'+R.questionHtml({...q,choices:null})+
      (q.type==='choice'?diagnosisOptions(q):'<label>你的答案（只填数）<input name="studyAnswer" autocomplete="off" required></label>')+
      '</div><div class="knowledge-actions"><button type="submit" class="btn primary">提交答案</button><button type="button" class="btn" data-study-hint>请 AI 给个提示</button></div><p class="knowledge-note" role="status" aria-live="polite"></p></form>';
    math(body);
    const form=body.querySelector('form'),status=form.querySelector('[role=status]');
    if(q.assisted)status.textContent='这道题会记作有帮助的练习。';
    const busy=active=>{for(const button of form.querySelectorAll('button'))button.disabled=active;};
    form.onsubmit=async event=>{
      event.preventDefault();
      const value=new FormData(form).get(q.type==='choice'?'knowledgeChoice':'studyAnswer');
      if(!value?.trim()){status.textContent=q.type==='choice'?'先选一个答案。':'先写下你的答案。';return;}
      busy(true);
      try{
        const done=await options.desktop.answerDiagnosis(record.id,{questionId:q.questionId,text:value});
        if(ticket===studyTicket && dialog.open)renderStudy(done);
      }catch(error){if(ticket===studyTicket)status.textContent=error.message;}
      finally{busy(false);}
    };
    form.querySelector('[data-study-hint]').onclick=async()=>{
      busy(true);status.textContent='AI 正在看这道题…';
      try{
        const result=await options.desktop.askPiHelp({diagnosisId:record.id,questionKey:q.questionId,prompt:'我可以先试哪一步？'});
        if(ticket!==studyTicket || !dialog.open)return;
        if(result.diagnosis)options.desktop.pinRecord?.('learning',result.diagnosis);
        status.textContent=result.advice;
      }catch(error){if(ticket===studyTicket)status.textContent=error.message;}
      finally{busy(false);}
    };
  }
  function diagnosisOptions(question){
    return '<fieldset class="knowledge-options"><legend>选择你的答案</legend>'+question.choices.map((choice,index)=>{
      const accessibleLabel=question.hideChoiceText||!choice.text?` aria-label="选项 ${E(R.choiceLabel(question,index))}"`:'';
      return `<label class="knowledge-choice"><input type="radio" name="knowledgeChoice" value="${E(choice.key)}"${accessibleLabel}><span>${R.choiceHtml(choice,question,index)}</span></label>`;
    }).join('')+'</fieldset>';
  }
  function renderSession(){
    const panel=$('knowledgeSession');panel.hidden=!session;if(!session)return;
    const s=session,summary=s.summary||{},q=s.question;options.desktop.pinRecord?.("learning",s);
    const head=`<div class="knowledge-session-head"><div><span class="knowledge-eyebrow">${s.mode==='screen'?'册次筛查':'前置诊断'}</span><h3>${E(s.label)}</h3></div><span class="knowledge-progress">已答 ${s.asked} / ${s.limit} 题 · 自动保存</span></div>`+sourceHtml(s.origin);
    const actions=`<div class="knowledge-actions">${s.asked&&s.canResume?'<button type="button" class="btn" data-knowledge-action="undo">撤销 / 更正上一题</button>':''}<button type="button" class="btn" data-knowledge-action="pause">暂存返回</button>${s.status==='active'?'<button type="button" class="btn ghost" data-knowledge-action="abandon">放弃本次</button>':''}</div>`;
    if(!s.canResume){panel.innerHTML=head+'<p>这份记录使用的知识库版本已变化，以下为当时保存的结论与作答依据，不能继续作答。</p>'+R.summaryHtml(s,name)+'<h3>当时的答题依据</h3>'+R.historyHtml(s.history)+actions;math(panel);return;}
    if(feedback&&s.feedback){panel.innerHTML=head+`<div class="knowledge-feedback" role="status"><strong>${resultLabel[s.feedback.result]||'已记录'}</strong><p>${E(s.feedback.prompt)}</p>${R.answerHtml(s.feedback)}${s.feedback.assisted?`<p>本题在提示或参考答案的帮助下作答，已保存为练习记录。${q?.topicId===s.history.at(-1)?.topicId?'接下来用一道新题确认独立作答。':''}</p>`:''}${s.feedback.manual?'<p>本题采用人工核对结果。</p>':''}</div><div class="knowledge-actions"><button type="button" class="btn primary" data-knowledge-action="next">${s.finished?'查看诊断结果':'继续下一题'}</button><button type="button" class="btn" data-knowledge-action="help-last">向 AI 求助并核验</button></div>`+actions;math(panel);return;}
    if(q){panel.innerHTML=head+`<p class="knowledge-note">${E(q.topicName)} · ${q.attempt>1?'同一知识点的确认题':'检查当前目标或它的先修基础'}</p><p id="knowledgeAssistStatus" class="knowledge-note" ${q.assisted?'':'hidden'}>这道题记为有帮助的作答。</p><div class="knowledge-question">${R.questionHtml({...q,choices:null})}${q.type==='choice'?diagnosisOptions(q):'<label>你的答案<input id="knowledgeAnswer" autocomplete="off" placeholder="写下答案或思路"></label>'}</div><div class="knowledge-actions"><button type="button" class="btn primary" data-knowledge-action="answer">提交答案</button><button type="button" class="btn" data-knowledge-action="skip">暂时不会</button><button type="button" class="btn" data-knowledge-action="self">对照参考答案自评</button><button type="button" class="btn ghost" data-knowledge-action="help">向 AI 求助并核验</button></div><div id="knowledgeManual"></div>`+actions;math(panel);return;}
    panel.innerHTML=head+R.summaryHtml(s,name)+`<p class="knowledge-note">${summary.limitReached?'本次已达到题量上限，没有完成检查的部分保留为未测。':''}</p><h3>建议先检查的学习顺序</h3><p>${(summary.path||[]).map(name).map(E).join(' → ')||'当前没有需要补练的路径，可选择其他知识点继续。'}</p><div class="knowledge-actions"><button type="button" class="btn primary" data-knowledge-action="practice">根据这次结果生成短练</button></div><h3 style="margin-top:22px">答题依据</h3>`+R.historyHtml(s.history)+actions;math(panel);
  }
  async function submit(selfVerdict,revealReference=false){if(!session?.question)return;const q=session.question,text=q.type==='choice'?host.querySelector('[name=knowledgeChoice]:checked')?.value||'':$('knowledgeAnswer')?.value||'';const value=await run(()=>options.desktop.answerDiagnosis(session.id,{questionId:q.questionId,text,selfVerdict,revealReference}));if(!value)return;if(value.manualRequired){session=value;$('knowledgeAssistStatus').hidden=false;manual(value.reference);return;}session=value;feedback=true;renderSession();await history();}
  function manual(reference){$('knowledgeManual').innerHTML=`<div class="knowledge-feedback">${R.answerHtml(reference)}<p>请核对后选择，不确定时可以记录为不会。</p><div class="knowledge-actions"><button class="btn" data-knowledge-action="manual-correct" type="button">我做对了</button><button class="btn" data-knowledge-action="manual-wrong" type="button">我做错了</button></div></div>`;math($('knowledgeManual'));}
  async function sessionAction(event){const button=event.target.closest('[data-knowledge-action]');if(!button)return;const action=button.dataset.knowledgeAction;button.disabled=true;try{
    if(action==='answer')await submit();else if(action==='skip')await submit('skip');else if(action==='self')await submit(undefined,true);
    else if(action.startsWith('manual-'))await submit(action.slice(7));else if(action==='next'){feedback=false;renderSession();}
    else if(action==='undo'){const value=await run(()=>options.desktop.undoDiagnosis(session.id));if(value){session=value;feedback=false;renderSession();await history();}}
    else if(action==='pause'){session=null;renderSession();await history();}
    else if(action==='abandon'){if(await options.confirm('放弃本次诊断？','答题记录会保留，本次不再继续。','放弃')){const value=await run(()=>options.desktop.abandonDiagnosis(session.id));if(value){session=null;renderSession();await history();}}}
    else if(action==='practice')await practice(true);else if(action==='help')await openHelp(session.question,session.question.questionId,{diagnosisId:session.id});else if(action==='help-last')await openHelp(session.feedback,session.feedback.questionId,{diagnosisId:session.id});
  }finally{button.disabled=false;}}
  async function practice(fromSession){
    if(selected.size!==1){options.toast('每组短练请选择一个标准知识点');return;}
    if(document.documentElement.dataset.lanRole!=='parent')return;
    const [topicId]=selected;
    await options.onSelectPractice(topicId,{
      diagnosisId:fromSession?session?.id:null,
      presentation:topics.get(topicId)?.illustratedBank?'visual':'auto'
    });
  }
  async function bind(answerId,questionNo){
    const ticket=++bindingEpoch,studentEpoch=epoch;
    let record=await run(()=>options.desktop.getAnswer(answerId));if(!record||ticket!==bindingEpoch)return;
    const q=record.review.find(item=>item.questionNo===questionNo);if(!q)return;
    const ids=new Set((q.topicRefs||[]).filter(ref=>ref.status==='confirmed').map(ref=>ref.topicId)),dialog=$('knowledgeBinding');
    root.PiWorkspace.clear('mapping');
    dialog.innerHTML=`<h2>AI 自动关联知识点</h2><p class="knowledge-note">第 ${E(questionNo)} 题 · ${E(q.knowledgePoints.join('、')||'根据作答与解题说明匹配')}。AI 从标准数学知识图谱选择，可随时手动调整。</p><div class="knowledge-actions"><button id="knowledgeBindAuto" class="btn primary" type="button">${ids.size?'让 AI 重新识别':'AI 自动识别并关联'}</button><button id="knowledgeBindCancel" type="button" class="btn">关闭</button></div><div id="knowledgeMappingProgress" class="pi-progress" role="status" aria-live="polite" hidden></div><p id="knowledgeBindReason" class="knowledge-note"></p><div id="knowledgeBindSelected" class="knowledge-selection"></div><details id="knowledgeBindManual" style="margin-top:16px"><summary>手动调整知识点</summary><label>搜索知识点<input id="knowledgeBindSearch" type="search" placeholder="输入名称或编号"></label><div id="knowledgeBindOptions" class="knowledge-topic-list"></div><div class="knowledge-actions"><button id="knowledgeBindSave" type="button" class="btn">保存手动调整</button></div></details>`;
    const current=()=>ticket===bindingEpoch&&studentEpoch===epoch&&dialog.open;
    const selectedText=()=>$('knowledgeBindSelected').textContent=[...ids].map(name).join('、')||'尚未关联';
    const refresh=async()=>{const data=await run(()=>options.desktop.knowledgeCatalog({query:$('knowledgeBindSearch').value,limit:60}));if(!data||!current())return;data.topics.forEach(t=>topics.set(t.id,t));$('knowledgeBindOptions').innerHTML=data.topics.map(topic=>`<button type="button" class="knowledge-topic" data-bind-topic="${E(topic.id)}" aria-pressed="${ids.has(topic.id)}"><strong>${E(topic.name)}</strong><small>${E(topic.chapter)}</small></button>`).join('');selectedText();};
    const disable=value=>{for(const el of dialog.querySelectorAll('button:not(#knowledgeBindCancel),input'))el.disabled=value;};
    const automatic=async()=>{
      if(!current())return;disable(true);
      try{await root.PiWorkspace.run('mapping',async()=>{
        const result=await options.desktop.suggestKnowledge({answerId,questionNo,expectedRevision:record.reviewRevision});
        if(!current())throw Object.assign(new Error('关联窗口已关闭，未保存结果'),{code:'PI_STALE'});
        $('knowledgeBindReason').textContent=result.reason;
        if(!result.topicIds.length){$('knowledgeBindManual').open=true;return {matched:0};}
        const saved=await options.desktop.bindKnowledge({answerId,questionNo,expectedRevision:result.reviewRevision,topicIds:result.topicIds,method:'pi'});
        if(!current())return {matched:result.topicIds.length};
        record={...record,...saved};ids.clear();result.topics.forEach(t=>{topics.set(t.id,t);ids.add(t.id);});selectedText();$('knowledgeBindAuto').textContent='让 AI 重新识别';await options.refresh();await refresh();
        return {matched:result.topicIds.length};
      },{pending:'AI 正在匹配真实知识图谱，完成后自动保存关联',success:r=>r.matched?'已自动关联 '+r.matched+' 个知识点，可以开始诊断，也可手动调整。':'未找到足够可靠的匹配，原有关联保留。可手动选择或重试。'});}
      catch(error){if(current())$('knowledgeBindManual').open=true;}
      finally{if(current())disable(false);}
    };
    $('knowledgeBindSearch').oninput=()=>void refresh();$('knowledgeBindOptions').onclick=event=>{const button=event.target.closest('[data-bind-topic]');if(button&&!button.disabled){ids.has(button.dataset.bindTopic)?ids.delete(button.dataset.bindTopic):ids.add(button.dataset.bindTopic);void refresh();}};
    $('knowledgeBindCancel').onclick=()=>{root.PiWorkspace.clear('mapping');dialog.close();};dialog.oncancel=()=>root.PiWorkspace.clear('mapping');
    $('knowledgeBindSave').onclick=async()=>{disable(true);const saved=await run(()=>options.desktop.bindKnowledge({answerId,questionNo,expectedRevision:record.reviewRevision,topicIds:[...ids]}));if(saved&&current()){dialog.close();await options.refresh();options.toast('知识点关联已保存');}else if(current())disable(false);};
    $('knowledgeBindAuto').onclick=automatic;dialog.showModal();await refresh();if(!ids.size&&current())void automatic();
  }
  async function diagnoseMistake(answerId,questionNo){
    const record=await run(()=>options.desktop.getAnswer(answerId));if(!record)return;
    const q=record.review.find(q=>q.questionNo===questionNo);
    const ids=(q?.topicRefs||[]).filter(ref=>ref.status==='confirmed').map(ref=>ref.topicId);
    if(!ids.length){await bind(answerId,questionNo);return;}
    const sourceSnapshot={title:record.title,questionText:q.questionText,pageCount:record.pageOrder?.length};
    await open({topicIds:ids,origin:{answerId,questionNo,reviewRevision:record.reviewRevision,sourceSnapshot}});
  }
  function helpValues(){return Object.fromEntries(['problem','prompt','advice','verification','explanation'].map(key=>[key,$('knowledgeHelp-'+key)?.value||'']));}
  async function openHelp(question,key,context={}){
    const prior=await run(()=>options.desktop.listHelp(key));if(!prior)return;helpRecord=prior.find(item=>(!context.recordId||item.id===context.recordId)&&(item.diagnosisId||null)===(context.diagnosisId||null)&&(item.trainingId||null)===(context.trainingId||null))||null;const dialog=$('knowledgeHelp');
    root.PiWorkspace.clear('coach');
    if(helpRecord)options.desktop.pinRecord?.('learning',helpRecord);
    const field=(key,label)=>`<label>${label}<textarea id="knowledgeHelp-${key}" rows="2">${E(helpRecord?.[key]||'')}</textarea></label>`;
    const starters=['这题要我找什么？','我可以先试哪一步？','我怎么检查自己的想法？'];
    dialog.innerHTML=`<form method="dialog"><h2>和 AI 一起想一想</h2>${R.questionHtml(question)}
      ${field('problem','我试过什么，或卡在哪里（选填）')}
      <div id="knowledgeHelpStarters" class="knowledge-actions" role="group" aria-label="选一个想问的问题">${starters.map(s=>`<button type="button" class="btn">${s}</button>`).join('')}</div>
      ${field('prompt','我想问 AI')}<div class="knowledge-actions"><button id="knowledgeAskPi" class="btn primary" type="button">请 AI 给个提示</button></div>
      <div id="knowledgePiProgress" class="pi-progress" role="status" aria-live="polite" hidden></div>
      ${field('advice','AI 的提示')}${field('verification','我用什么办法检查了？')}${field('explanation','现在我能用自己的话说')}
      <div class="knowledge-actions"><button id="knowledgeSaveHelp" class="btn primary" type="button">保存我的记录</button><button class="btn" type="button" id="knowledgeCloseHelp">关闭</button></div><p id="knowledgeHelpStatus" class="knowledge-note" role="status"></p></form>`;
    const prompt=$('knowledgeHelp-prompt'),choices=$('knowledgeHelpStarters');
    const updateStarters=()=>{choices.hidden=Boolean(prompt.value.trim())&&!starters.includes(prompt.value);};
    prompt.oninput=updateStarters;
    choices.onclick=event=>{const button=event.target.closest('button');if(button){prompt.value=button.textContent;prompt.focus();}};
    updateStarters();
    helpInitial=JSON.stringify(helpValues());$('knowledgeCloseHelp').onclick=async()=>{if(!hasDraft()||await options.confirm('放弃未保存的求助修改？','已保存的内容会保留。','放弃修改'))dialog.close();};dialog.oncancel=event=>{if(hasDraft()){event.preventDefault();void options.confirm('放弃未保存的求助修改？','已保存的内容会保留。','放弃修改').then(yes=>{if(yes)dialog.close();});}};
    $('knowledgeAskPi').onclick=async()=>{
      const values=helpValues();if(!values.problem&&!values.prompt){$('knowledgeHelpStatus').textContent='先写下你卡在哪里，或想问什么。';return;}
      if(!await options.confirm('把这道题发给 AI 吗？','AI 会看到这道题、配图、知识点和你写的卡点、问题。','请 AI 给提示'))return;
      const button=$('knowledgeAskPi'),advice=$('knowledgeHelp-advice'),status=$('knowledgeHelpStatus');button.disabled=true;
      try{const value=await root.PiWorkspace.run('coach',()=>options.desktop.askPiHelp({questionKey:key,...context,problem:values.problem,prompt:values.prompt}),{pending:'AI 正在看这道题',success:()=> '提示到了。你来试一试。'});if(value.diagnosis&&value.diagnosis.id===session?.id&&value.diagnosis.question?.questionId===session.question?.questionId){session=value.diagnosis;const mark=$('knowledgeAssistStatus');if(mark)mark.hidden=false;}if(!advice.isConnected||!dialog.open)return;advice.value=value.advice;advice.focus();status.textContent='试过以后，可以记下自己的想法。';}
      catch(error){status.textContent='AI 求助未完成：'+error.message;}
      finally{button.disabled=false;}
    };

    $('knowledgeSaveHelp').onclick=async()=>{const saved=await run(()=>options.desktop.saveHelp({id:helpRecord?.id,questionKey:key,questionPrompt:question.prompt,...context,...helpValues()}));if(saved){helpRecord=saved;helpInitial=JSON.stringify(helpValues());$('knowledgeHelpStatus').textContent='已保存。记录求助不会自动标记掌握。';options.toast('求助与核验记录已保存');void history();}};dialog.showModal();
  }
  function editTraining(record,{itemId,onSaved}={}){
    let dialog=$('knowledgeTrainingEdit');if(!dialog){dialog=document.createElement('dialog');dialog.id='knowledgeTrainingEdit';dialog.setAttribute('aria-label','校对练习题目');dialog.className='knowledge-dialog';document.body.append(dialog);}
    let questions=record.questions.map((question,index)=>({question,index}));
    const render=()=>{dialog.innerHTML='<h2>'+ (itemId?'编辑本题':'核对与修改短练') +'</h2><form id="knowledgeTrainingFields">'+questions.filter(({question})=>!itemId||question.itemId===itemId).map(({question,index})=>{
      const spec=question.structuredEdit||question.mathSpec;
      const structure=spec&&(Array.isArray(spec.steps)||spec.kind==='neighbor');
      const fields=structure?`<label>${spec.steps?'起始数字':'原数'}<input type="number" name="initial" required value="${E(spec.initial??spec.value)}"></label>${(spec.steps||[]).map((step,i)=>`<label>第 ${i+1} 步<select name="operator"><option value="+" ${step.op==='+'?'selected':''}>加</option><option value="-" ${step.op==='-'?'selected':''}>减</option></select><input type="number" name="operand" required value="${E(step.value)}" aria-label="第 ${i+1} 步的数字"></label>`).join('')}<label>图示方式<select name="representation"><option value="symbolic" ${spec.representation!=='visual'?'selected':''}>文字或算式</option><option value="visual" ${spec.representation==='visual'?'selected':''}>配图</option></select></label>`:
        spec?.kind==='count'?`<label>图中物体数量<input name="objects" type="number" min="1" max="10" required value="${spec.objects.length}"></label>`:
        spec?.kind==='ordinal'?`<label>涂色物体从左边数的位置<input name="target" type="number" min="1" max="${spec.objects.length}" required value="${spec.objects.indexOf(spec.target)+1}"></label>`:
        `<label>题干<textarea name="prompt" required>${E(question.prompt)}</textarea></label><label>答案<textarea name="answer" required>${E(question.answer)}</textarea></label><label>解析<textarea name="explanation">${E(question.explanation||'')}</textarea></label>${question.figure&&!question.mathSpec?`<label><input type="checkbox" name="removeFigure" ${question.removeFigure?'checked':''}>移除原配图</label>`:''}`;
      return `<fieldset class="knowledge-evidence" data-edit-training-index="${index}"><legend>第 ${index+1} 题</legend>${fields}${!itemId?`<button type="button" class="btn ghost" data-delete-training-question="${index}" ${questions.length===1?'disabled':''}>删除这道题</button>`:''}</fieldset>`;
    }).join('')+'<p id="knowledgeTrainingEditStatus" class="notice-error" role="status" hidden></p><div class="knowledge-actions"><button type="submit" class="btn primary" id="knowledgeSaveTrainingEdit">'+(onSaved?'保存并重新检查':'保存修改')+'</button><button type="button" class="btn" id="knowledgeCancelTrainingEdit">取消</button></div></form>';
      const collect=()=>{
        for(const field of dialog.querySelectorAll('[data-edit-training-index]')){
          const entry=questions.find(row=>row.index===Number(field.dataset.editTrainingIndex));
          const input=name=>field.querySelector('[name="'+name+'"]');
          if(input('initial')){
            const spec=entry.question.structuredEdit||entry.question.mathSpec, initial=input('initial').valueAsNumber;
            const next={...spec,representation:input('representation').value,...(spec.steps?{initial,steps:Array.from(field.querySelectorAll('[name="operand"]'),(step,i)=>({op:field.querySelectorAll('[name="operator"]')[i].value,value:step.valueAsNumber}))}:{value:initial})};
            if(JSON.stringify({...spec,representation:spec.representation||'symbolic'})!==JSON.stringify(next))entry.question={...entry.question,structuredEdit:next};
          }else if(input('objects')){
            const spec=entry.question.structuredEdit||entry.question.mathSpec;
            const count=input('objects').valueAsNumber;
            if(count!==spec.objects.length)entry.question={...entry.question,structuredEdit:{...spec,objects:Array.from({length:count},(_,i)=>'obj'+i)}};
          }else if(input('target')){
            const spec=entry.question.structuredEdit||entry.question.mathSpec;
            const target=spec.objects[input('target').valueAsNumber-1];
            if(target!==spec.target)entry.question={...entry.question,structuredEdit:{...spec,target}};
          }else entry.question={...entry.question,prompt:input('prompt').value,answer:input('answer').value,explanation:input('explanation').value,removeFigure:Boolean(input('removeFigure')?.checked)};
        }
      };
      dialog.querySelectorAll('[data-delete-training-question]').forEach(button=>button.onclick=()=>{collect();questions=questions.filter(row=>row.index!==Number(button.dataset.deleteTrainingQuestion));render();});
      $('knowledgeCancelTrainingEdit').onclick=()=>dialog.close();
      $('knowledgeTrainingFields').onsubmit=async event=>{
        event.preventDefault();collect();const button=$('knowledgeSaveTrainingEdit'),status=$('knowledgeTrainingEditStatus');button.disabled=true;
        try{const saved=await options.desktop.updateTraining(record.id,questions.map(row=>row.question));dialog.close();await options.onTraining(saved);if(onSaved)await onSaved(saved);else options.toast('修改已保存，请重新检查并审核。');}
        catch(error){if(dialog.open){status.textContent=error.message;status.hidden=false;}else options.toast(error.message);}
        finally{button.disabled=false;}
      };
    };render();trainingEditInitial=trainingEditValues();dialog.oncancel=event=>{if(trainingEditValues()!==trainingEditInitial){event.preventDefault();void options.confirm('放弃未保存的练习修改？','已保存的练习保持原样。','放弃修改').then(yes=>{if(yes)dialog.close();});}};dialog.showModal();
  }
  function trainingEditValues(){return JSON.stringify([...($('knowledgeTrainingEdit')?.querySelectorAll('textarea,input,select')||[])].map(input=>input.type==='checkbox'?input.checked:input.value));}
  function hasDraft(){return Boolean(($('knowledgeHelp')?.open&&JSON.stringify(helpValues())!==helpInitial)||($('knowledgeTrainingEdit')?.open&&trainingEditValues()!==trainingEditInitial));}
  function reset(){studyTicket++;$('knowledgeSelfStudy')?.close();epoch++;searchSequence++;graphSequence++;selected=new Set();session=null;origin=null;feedback=false;helpInitial='';helpRecord=null;if(graph){graph.destroy();graph=null;}$('knowledgeSession').hidden=true;$('knowledgeHistory').innerHTML='';$('knowledgeHelpHistory').innerHTML='';helpRows.clear();$('knowledgeBinding').close();$('knowledgeHelp').close();$('knowledgeTrainingEdit')?.close();void load();void selection();}
  root.KnowledgeWorkspace={mount,load,open,selfStudy:topicId=>selfStudy(topicId,null,Boolean(topicId)),resumeSelfStudy,bind,diagnoseMistake,openHelp,editTraining,reset,hasDraft};
})(window);
