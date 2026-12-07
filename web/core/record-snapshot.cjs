const {createHash}=require('node:crypto');
function snapshotOf(record){const {_snapshot,...value}=record;return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
module.exports={snapshotOf};
