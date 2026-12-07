const READ=new Set('posts:list posts:get answers:list answers:get answers:upload-receipt answers:learning-stats training:list learning:catalog learning:graph learning:list learning:get learning:help-list students:list students:context ai:get-settings app:runtime-info practice:state growth:get'.split(' '));
const CHILD=new Set([...READ,'answers:create','answers:import-pdf','learning:start','learning:answer','learning:undo','learning:abandon','learning:help-save','learning:coach','practice:skip','practice:check','practice:hint','practice:explain','training:export-pdf','training:print']);
const PARENT=new Set([...CHILD,...('students:set-active students:create students:rename students:remove posts:create posts:append-images posts:rename posts:delete posts:reorder posts:reset-order posts:remove-page posts:rotate-page posts:set-subject posts:pdf posts:prepare-print answers:rename answers:delete answers:reorder answers:reset-order answers:remove-page answers:set-subject answers:link-post answers:save-review answers:parse-external-review answers:ai-review answers:export-pdf training:prepare-checked training:recheck training:confirm-manual learning:confirm-cause training:generate training:generate-ai training:save training:set-status training:update training:export-pdf training:print learning:suggest-topics learning:bind learning:remove learning:practice ai:save-settings ai:test-connection backup:create backup:restore workspace:export-pdf mistakes:export-pdf mastery:set report:draft report:confirm'.split(' '))]);
PARENT.add('training:recover-draft');
CHILD.add('answers:correct-question');
PARENT.add('posts:upload-receipt');
CHILD.add('answers:feedback-question');
PARENT.add('answers:feedback-question');
PARENT.add('answers:feedback-detail');
PARENT.add('answers:reread-question');
function authorize(session,channel,args=[]){if(!(session.role==='parent'?PARENT:CHILD).has(channel))throw Object.assign(new Error('当前账号没有执行该操作的权限'),{status:403});if(session.role==='child'&&['training:export-pdf','training:print'].includes(channel)&&args[1])throw Object.assign(new Error('答案页需要家长权限'),{status:403});}
module.exports={authorize};
