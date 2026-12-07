const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {PostStore}=require('../core/post-store.cjs');

test('an upload replay returns its original record and rejects changed content',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'sun-upload-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const input={recordType:'answer',title:'合成作答',studentId:randomUUID(),uploadActor:randomUUID(),uploadId:randomUUID(),
  images:[{mime:'image/png',base64:'cGFnZQ=='}]};
 const store=new PostStore(directory);
 await store.initialize();
 const [first,second]=await Promise.all([store.createPost(input),store.createPost(input)]);
 assert.equal(second.post.id,first.post.id);
 assert.equal(second.duplicate,true);
 const reopened=new PostStore(directory);
 assert.equal((await reopened.uploadedPost('answer',input.studentId,input.uploadActor,input.uploadId)).id,first.post.id);
 assert.equal(await reopened.uploadedPost('answer',randomUUID(),input.uploadActor,input.uploadId),null);
 assert.equal(await reopened.uploadedPost('answer',input.studentId,randomUUID(),input.uploadId),null);
 assert.equal((await reopened.createPost(input)).post.id,first.post.id);
 assert.equal((await reopened.listPosts()).length,1);
 await assert.rejects(reopened.createPost({...input,title:'不同输入'}),{status:409});
 assert.notEqual((await reopened.createPost({...input,uploadId:randomUUID()})).post.id,first.post.id);
});
