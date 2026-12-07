const test=require('node:test'),assert=require('node:assert/strict'),https=require('node:https');
const {EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');
const {publicFetch}=require('../lib/public-fetch.cjs');
test('public fetch can call only the configured LAN Sub2API over HTTP',async t=>{const http=require('node:http'),server=http.createServer((req,res)=>{assert.equal(req.url,'/v1/chat/completions');assert.equal(req.headers.authorization,'Bearer local-key');res.writeHead(200,{'content-type':'application/json'});res.end('{"ok":true}');});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());const base='http://127.0.0.1:'+server.address().port+'/v1';const response=await publicFetch(base+'/chat/completions',{allowLocalBaseUrl:base,headers:{authorization:'Bearer local-key'}});assert.equal(response.status,200);assert.deepEqual(await response.json(),{ok:true});});
test('public model fetch accepts empty-body statuses and rejects malformed response conversion',async t=>{
 let status=204,headers={};
 t.mock.method(https,'request',(_url,_opts,callback)=>{const request=new EventEmitter();request.write=()=>{};request.end=()=>setImmediate(()=>{const stream=new PassThrough();Object.assign(stream,{statusCode:status,statusMessage:'Test',headers});callback(stream);stream.end();});return request;});
 for(status of [204,205,304]){const response=await publicFetch('https://example.com/v1');assert.equal(response.status,status);assert.equal(await response.text(),'');}
 status=200;headers={'invalid\nheader':'value'};await assert.rejects(publicFetch('https://example.com/v1'));
});
