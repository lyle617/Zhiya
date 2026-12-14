const el=id=>document.getElementById(id)
const text=(tag,value,cls='')=>{
  const node=document.createElement(tag)
  node.textContent=value
  node.className=cls
  return node
}
const profile=el('profile'),subject=el('subject'),book=el('book'),unit=el('unit'),section=el('section')
const scene=el('scene'),count=el('count'),setup=el('setup'),work=el('work')
let catalog=[],scenes={},ai=false,historyData={wrong:[],sheets:[]},active=null
let pendingKey=null,pendingBody=null
const selected=()=>catalog.find(u=>u.id===unit.value)
const mode=()=>setup.elements.mode.value
const once=values=>[...new Set(values)]
const bookName=u=>String(u.grade)+u.term
function choose(list,items,value){
  list.replaceChildren(...items.map(([id,label])=>new Option(label,id)))
  if(items.some(([id])=>id===value))list.value=value
}
async function api(path,body){
  const url=new URL('/api/'+path,location.href)
  url.searchParams.set('profile',profile.value)
  const response=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
  const data=await response.json()
  if(!response.ok)throw new Error(data.error||'练习已变化，请刷新后再试。')
  return data
}
function notice(message=''){
  el('notice').textContent=message
  el('notice').hidden=!message
  if(message)el('notice').scrollIntoView({block:'nearest'})
}
const fail=e=>notice(e.message)
function close(){
  active=null
  el('sheet').hidden=true
  el('intro').hidden=false
  el('items').replaceChildren()
  notice()
}
function changeTopic(){
  const current=selected()
  el('coverage').textContent=current.total+' 道备选题 · '+(current.extension?'拓展目标':current.page?'单元起始页 '+current.page:'示例题包')
  el('topic').textContent=current.title
  el('objective').textContent=current.goal
  el('method').textContent=current.method
  el('pitfall').textContent=current.pitfall
  el('types').replaceChildren()
  const types=mode()==='ai'?(current.subject==='语文'?['选择','课文填空','阅读理解','选拼音','选字词','形近字']:['填空','选择','判断']):current.types
  if(types.length>1)for(const t of types){
    const label=text('label',t)
    const box=document.createElement('input')
    box.type='checkbox'
    box.value=t
    label.prepend(box)
    el('types').append(label)
  }
  if(current.extension&&scene.value==='sync')scene.value='weak'
  el('aiNotice').hidden=mode()!=='ai'
  el('aiNotice').textContent=ai?'生成后会独立核对题面和答案。':'本机尚未配置 AI 服务，可切换到原始题库。'
  el('create').disabled=mode()==='ai'&&!ai
  el('create').textContent=mode()==='ai'?'AI 出题并核验':'生成练习'
  const relevant=historyData.wrong.filter(h=>h.unit===unit.value)
  choose(el('mistakes'),[['','手动填写'],...relevant.map((h,i)=>[String(i),h.stem])])
  el('mistakes').onchange=()=>{
    el('original').value=relevant[el('mistakes').value]?.stem||''
    el('cause').value=''
  }
}
function changeScene(){
  el('reference').hidden=!['mistake','transfer','weak'].includes(scene.value)
  el('original').required=scene.value==='mistake'
}
function selectTopic(target){
  if(target){subject.value=target.subject;book.value=bookName(target)}
  const available=catalog.filter(u=>bookName(u)===book.value&&u.subject===subject.value)
  choose(section,once(available.map(u=>u.section)).map(v=>[v,v]),target?.section||section.value)
  choose(unit,available.filter(u=>u.section===section.value).map(u=>[u.id,u.title]),target?.id)
  el('original').value=el('cause').value=''
  changeTopic()
  changeScene()
}
function follow(q){
  close()
  scene.value='mistake'
  selectTopic(catalog.find(u=>u.id===q.unit))
  el('original').value=q.stem
  el('cause').focus()
}
function draftsKey(){return 'draft-'+profile.value+'-'+active.id}
function show(row){
  active=row
  notice()
  el('sheet').hidden=false
  el('intro').hidden=true
  const current=catalog.find(u=>u.id===row.request.unit)
  el('subtitle').textContent=bookName(current)+' · '+current.subject+' · '+scenes[row.request.scene]+' · '+(row.request.sourceMode==='ai'?'AI 出题':'原始题库')
  el('heading').textContent=row.request.scene==='print'?'周末巩固卷':row.request.scene==='unit'?current.section:current.title
  const items=el('items')
  items.replaceChildren()
  const drafts=JSON.parse(localStorage.getItem(draftsKey())||'{}')
  row.items.forEach((q,i)=>{
    const div=text('section','','question')
    const feedback=row.receipt?.[i]
    div.append(text('small',q.source+' · '+q.level+(q.repeated?' · 复做':'')),text('p',(i+1)+'．'+q.stem))
    const answer=feedback?.response||drafts['a'+i]||''
    const group=text('div','','options')
    for(const option of q.options||['']){
      const input=document.createElement('input')
      input.name='a'+i
      input.required=true
      input.disabled=!!feedback
      if(q.options){
        input.type='radio'
        input.value=option
        input.checked=option===answer
        const label=text('label',option)
        label.prepend(input)
        group.append(label)
      }else{
        input.type='text'
        input.maxLength=80
        input.setAttribute('aria-label','第 '+(i+1)+' 题答案')
        input.value=answer
        div.append(input)
      }
    }
    if(q.options)div.append(group)
    if(feedback){
      const result=text('p',feedback.correct?'正确':'再想一想','feedback '+(feedback.correct?'correct':'wrong'))
      const explain=text('button','查看解析')
      explain.type='button'
      explain.onclick=async()=>{
        try{
          const info=await api('explain',{id:row.id,index:i})
          result.textContent='参考答案：'+info.answer+'。'+info.explanation
          explain.remove()
        }catch(e){fail(e)}
      }
      div.append(result,explain)
      if(!feedback.correct){
        const again=text('button','再练同类题')
        again.type='button'
        again.onclick=()=>follow(q)
        div.append(again)
      }
    }
    items.append(div)
  })
  el('submit').hidden=!!row.receipt
  el('score').textContent=row.receipt?'答对 '+row.receipt.filter(r=>r.correct).length+' / '+row.items.length:''
  if(row.receipt)localStorage.removeItem(draftsKey())
  window.scrollTo(0,0)
}
function lock(value){
  for(const id of ['profile','filters','submit','close'])el(id).disabled=value
  el('recent').hidden=value
}
async function recent(){
  const who=profile.value
  const data=await api('history')
  if(who!==profile.value)return
  historyData=data
  const list=el('history')
  list.replaceChildren()
  for(const s of historyData.sheets){
    const current=catalog.find(u=>u.id===s.request.unit)
    const open=text('button',current.title+' · '+scenes[s.request.scene])
    open.append(text('span',s.score===null?'继续作答':s.score+' / '+s.request.count))
    open.onclick=async()=>{
      const who=profile.value
      try{
        const row=await api('sheet?id='+s.id)
        if(profile.value===who){
          selectTopic(catalog.find(u=>u.id===row.request.unit))
          show(row)
        }
      }catch(e){fail(e)}
    }
    list.append(open)
  }
  if(!list.childElementCount)list.append(text('p','还没有练习记录'))
}
setup.onsubmit=async event=>{
  event.preventDefault()
  const request={unit:unit.value,scene:scene.value,count:+count.value,sourceMode:mode(),
    types:Array.from(el('types').querySelectorAll('input:checked'),node=>node.value),
    original:el('reference').hidden?'':el('original').value.trim(),
    cause:el('reference').hidden?'':el('cause').value.trim()}
  if(pendingBody!==JSON.stringify(request))pendingKey=crypto.randomUUID()
  pendingBody=JSON.stringify(request)
  lock(true)
  notice(mode()==='ai'?'正在出题和复核…':'正在选题…')
  try{
    const row=await api('create',{...request,requestKey:pendingKey})
    pendingBody=null
    show(row)
    await recent()
  }catch(e){fail(e)}finally{lock(false)}
}
work.oninput=()=>localStorage.setItem(draftsKey(),JSON.stringify(Object.fromEntries(new FormData(work))))
work.onsubmit=async event=>{
  event.preventDefault()
  const form=new FormData(work)
  const answers=active.items.map((q,i)=>form.get('a'+i))
  lock(true)
  try{
    const receipt=await api('submit',{id:active.id,answers})
    show({...active,receipt})
    await recent()
    changeTopic()
  }catch(e){fail(e)}finally{lock(false)}
}
el('print').onclick=()=>window.print()
el('close').onclick=close
profile.onchange=async()=>{
  close()
  sessionStorage.setItem('zhiya-profile',profile.value)
  pendingBody=null
  el('history').replaceChildren()
  historyData={wrong:[],sheets:[]}
  selectTopic(selected())
  try{await recent();changeTopic()}catch(e){fail(e)}
}
for(const field of [subject,book,section])field.onchange=()=>{close();selectTopic()}
unit.onchange=()=>{close();el('cause').value=el('original').value='';changeTopic();changeScene()}
scene.onchange=changeScene
for(const radio of setup.elements.mode)radio.onchange=changeTopic
try{
  const lastProfile=sessionStorage.getItem('zhiya-profile')
  if(['1','2','3'].includes(lastProfile))profile.value=lastProfile
  const data=await api('catalog')
  catalog=data.catalog
  ai=data.ai
  scenes=data.scenes
  choose(scene,Object.entries(scenes))
  await recent()
  selectTopic(catalog.find(u=>u.id==='cnm_p039'))
}catch(e){fail(e)}
