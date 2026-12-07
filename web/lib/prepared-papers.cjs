const fs = require('node:fs/promises');
const path = require('node:path');
const {createReadStream} = require('node:fs');
const {createHash,randomUUID} = require('node:crypto');
const {safePdfFileName} = require('../core/print-document.cjs');
const {UUID_PATTERN} = require('../core/training-store.cjs');

async function paperFile(directory, store, record, order) {
  if (!UUID_PATTERN.test(record.id)) throw new Error('无效的试卷编号');
  const hash = createHash('sha256');
  hash.update(JSON.stringify([record.title,record.studentId,order]));
  for (const file of order) {
    const image = await store.resolveImage(record.id,file);
    const meta = record.images.find(item=>item.file===file);
    const content = createHash('sha256');
    for await (const part of createReadStream(image.path)) content.update(part);
    hash.update(JSON.stringify([meta.width,meta.height,meta.rotation,image.mime,content.digest('hex')]));
  }
  return path.join(directory,record.id,hash.digest('hex')+'.pdf');
}

async function readPreparedPaper(directory,store,record,order=record.pageOrder) {
  // Only the original, saved page order has a local print edition.
  if (JSON.stringify(order)!==JSON.stringify(record.pageOrder)) return null;
  try {
    await fs.access(path.join(directory,record.id));
    const bytes=await fs.readFile(await paperFile(directory,store,record,order));
    return {bytes,mime:'application/pdf',name:safePdfFileName(record.title)};
  } catch(error) { if(error.code==='ENOENT')return null; throw error; }
}

async function preparePaper(directory,store,record,pdf) {
  const file=await paperFile(directory,store,record,record.pageOrder);
  const output=await pdf.render({kind:'posts',record},{posts:store});
  if(file!==await paperFile(directory,store,record,record.pageOrder))throw new Error('原卷在生成时发生变化，请重试');
  await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700});
  const temp=file+'.'+randomUUID()+'.part';
  try {
    await fs.writeFile(temp,output.bytes,{mode:0o600,flag:'wx'});
    await fs.rename(temp,file);
  } finally {await fs.rm(temp,{force:true});}
}

module.exports={readPreparedPaper,preparePaper};
