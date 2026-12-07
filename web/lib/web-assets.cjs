const fs=require('node:fs/promises');
const {createHash}=require('node:crypto');
const {promisify}=require('node:util');
const zlib=require('node:zlib');
const brotli=promisify(zlib.brotliCompress),gzip=promisify(zlib.gzip);
const etag=bytes=>'"'+createHash('sha256').update(bytes).digest('hex')+'"';

// Only called after route allowlisting/authentication. Never serves tenant files.
class WebAssets{
 constructor({maxEntries=64}={}){this.entries=new Map();this.maxEntries=maxEntries;}
 async load(file,mime){
  const stat=await fs.stat(file),old=this.entries.get(file);
  if(old&&old.mtime===stat.mtimeMs&&old.size===stat.size)return old;
  const bytes=await fs.readFile(file),row={mtime:stat.mtimeMs,size:stat.size,variants:{identity:{bytes,etag:etag(bytes)}}};
  if(bytes.length>1024&&/javascript|text\//.test(mime)){
   const compressed=await Promise.all([brotli(bytes,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:4}}),gzip(bytes,{level:6})]);
   row.variants.br={bytes:compressed[0],etag:etag(compressed[0])};row.variants.gzip={bytes:compressed[1],etag:etag(compressed[1])};
  }
  this.entries.delete(file);this.entries.set(file,row);
  while(this.entries.size>this.maxEntries)this.entries.delete(this.entries.keys().next().value);
  return row;
 }
 async send(request,response,file,mime,{cache=true}={}){
  const row=await this.load(file,mime),accept=String(request.headers['accept-encoding']||'');
  const allowed=name=>accept.split(',').some(p=>{const [coding,...params]=p.trim().split(';');return coding===name&&!params.some(v=>/^q=0(?:\.0*)?$/.test(v.trim()));});
  const encoding=row.variants.br&&allowed('br')?'br':row.variants.gzip&&allowed('gzip')?'gzip':'identity',variant=row.variants[encoding];
  response.setHeader('content-type',mime);response.setHeader('vary','Accept-Encoding');
  response.setHeader('cache-control',cache?'private, no-cache':'no-store');
  if(cache){response.setHeader('etag',variant.etag);const tags=String(request.headers['if-none-match']||'').split(',').map(t=>t.trim().replace(/^W\//,''));if(tags.includes(variant.etag)||tags.includes('*')){response.writeHead(304);response.end();return;}}
  if(encoding!=='identity')response.setHeader('content-encoding',encoding);
  response.setHeader('content-length',variant.bytes.length);response.end(variant.bytes);
 }
}
module.exports={WebAssets};
