const {authorize}=require('./workspace-policy.cjs');
const RESOURCE={posts:new Set('rename delete reorder reset-order remove-page rotate-page set-subject append-images'.split(' ')),answers:new Set('rename delete reorder reset-order remove-page set-subject link-post save-review'.split(' ')),training:new Set(['update','set-status','confirm-manual']),learning:new Set(['answer','undo','abandon','remove'])};
function mutationResource(channel,args){const [kind,action]=channel.split(':');if(RESOURCE[kind]?.has(action))return kind+':'+args[0];if(channel==='learning:bind'||channel==='learning:confirm-cause')return 'answers:'+args[0]?.answerId;if(channel==='learning:help-save'&&args[0]?.id)return 'learning:'+args[0].id;if(channel==='students:rename'||channel==='students:remove')return 'students:'+args[0];return null;}
const WRITES=new Set('posts:create posts:append-images posts:rename posts:delete posts:reorder posts:reset-order posts:remove-page posts:rotate-page posts:set-subject answers:create answers:save-review answers:rename answers:delete answers:reorder answers:reset-order answers:remove-page answers:set-subject answers:link-post training:prepare-checked training:recheck training:generate training:generate-ai training:confirm-manual learning:confirm-cause training:save training:set-status training:update learning:bind learning:start learning:answer learning:undo learning:abandon learning:remove learning:practice learning:help-save students:create students:rename students:remove ai:save-settings backup:restore'.split(' '));
// Long read-only jobs return drafts/files, never stored record snapshots. They may
// run after the current queue barrier without blocking other sessions.
const CONCURRENT=new Set('practice:skip practice:check practice:hint practice:explain mastery:set report:draft report:confirm learning:suggest-topics learning:coach learning:practice answers:ai-review training:prepare-checked training:recheck training:generate training:generate-ai ai:test-connection answers:import-pdf posts:pdf posts:prepare-print answers:export-pdf training:export-pdf training:print workspace:export-pdf mistakes:export-pdf backup:create'.split(' '));
WRITES.add('training:recover-draft');
CONCURRENT.add('training:recover-draft');
class FamilyService{
 constructor({version,onChange=()=>{},annotate=async value=>value}){this.version=version;this.onChange=onChange;this.annotate=annotate;this.tail=Promise.resolve();}
 run(channel,args,context,task){const current=this.tail.then(async()=>{
  await context.guard?.();authorize(context,channel,args);
  const key=mutationResource(channel,args);if(key){const wanted=context.expected?.[key];if(wanted===undefined)throw Object.assign(new Error('请先打开并读取最新记录，再执行修改'),{status:428});const actual=await this.version(key,context);if(wanted!==actual)throw Object.assign(new Error('其他会话已修改这份记录。请刷新核对后重试。'),{status:409});}
  const result=await task();if(WRITES.has(channel))this.onChange(channel);return this.annotate(result,context);
 });if(!CONCURRENT.has(channel)&&!(channel==='answers:correct-question'&&args[1]?.action==='prepare-followup'))this.tail=current.catch(()=>{});return current;}
}
WRITES.add('answers:correct-question');
WRITES.add('answers:feedback-question');
CONCURRENT.add('answers:reread-question');
module.exports={FamilyService,mutationResource,WRITES};
