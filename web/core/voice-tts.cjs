'use strict';
// 云端朗读：调用 MiniMax T2A 接口合成 MP3，不在本地部署语音模型。
// 密钥只在服务端读取；未配置时由浏览器改用设备自带朗读。
const {createHash}=require('node:crypto');

const MAX_TEXT_LENGTH=600;
const CACHE_LIMIT=200;

function readMiniMaxConfig(environment=process.env){
 const apiKey=String(environment.MINIMAX_API_KEY||'').trim();
 if(!apiKey)return null;
 const timeout=Number(environment.MINIMAX_TIMEOUT_MS);
 return {
  apiKey,
  baseUrl:String(environment.MINIMAX_BASE_URL||'https://api.minimax.cn/v1').trim().replace(/\/+$/,''),
  model:String(environment.MINIMAX_TTS_MODEL||'speech-2.8-turbo').trim(),
  voiceId:String(environment.MINIMAX_VOICE_ID||'Chinese (Mandarin)_Gentle_Senior').trim(),
  timeoutMs:Number.isFinite(timeout)&&timeout>=1000&&timeout<=60000?timeout:15000
 };
}

function endpointOf(baseUrl){
 if(baseUrl.endsWith('/t2a_v2'))return baseUrl;
 return baseUrl+(baseUrl.endsWith('/v1')?'':'/v1')+'/t2a_v2';
}

function normalizeText(value){
 const text=String(value??'').replace(/\s+/g,' ').trim();
 if(!text)throw Object.assign(new Error('没有可朗读的内容'),{status:400});
 if(text.length>MAX_TEXT_LENGTH)throw Object.assign(new Error('朗读内容过长，请分段朗读'),{status:413});
 return text;
}

function audioFromPayload(payload){
 const status=payload?.base_resp?.status_code;
 if(status===undefined)throw Object.assign(new Error('朗读服务返回格式无效'),{status:502});
 if(Number(status)!==0)throw Object.assign(new Error('朗读服务暂时不可用'),{status:502});
 const hex=payload?.data?.audio??payload?.audio;
 if(typeof hex!=='string'||!hex||hex.length%2!==0||!/^[0-9a-f]+$/i.test(hex))throw Object.assign(new Error('朗读服务返回的音频无效'),{status:502});
 return Buffer.from(hex,'hex');
}

function createVoiceService({environment=process.env,fetchImpl=globalThis.fetch}={}){
 const cache=new Map();
 const config=()=>readMiniMaxConfig(environment);
 function status(){
  const current=config();
  return {output:current?{provider:'cloud',available:true}:{provider:'device',available:true},storesAudio:false};
 }
 async function synthesize(input,{signal}={}){
  const current=config();
  if(!current)throw Object.assign(new Error('云端朗读未配置，请使用设备朗读'),{status:503});
  const text=normalizeText(input);
  const key=createHash('sha256').update(current.model+'\n'+current.voiceId+'\n'+text).digest('hex');
  if(cache.has(key)){const hit=cache.get(key);cache.delete(key);cache.set(key,hit);return hit;}
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),current.timeoutMs);
  const abort=()=>controller.abort();
  signal?.addEventListener?.('abort',abort,{once:true});
  try{
   let response;
   try{
    response=await fetchImpl(endpointOf(current.baseUrl),{
     method:'POST',
     headers:{authorization:'Bearer '+current.apiKey,'content-type':'application/json'},
     body:JSON.stringify({
      model:current.model,text,stream:false,
      voice_setting:{voice_id:current.voiceId,speed:0.9,vol:1,pitch:0},
      audio_setting:{format:'mp3',bitrate:128000,sample_rate:32000,channel:1},
      output_format:'hex'
     }),
     signal:controller.signal
    });
   }catch{throw Object.assign(new Error('朗读服务连接失败'),{status:502});}
   if(!response.ok)throw Object.assign(new Error('朗读服务暂时不可用'),{status:502});
   let payload;
   try{payload=await response.json();}catch{throw Object.assign(new Error('朗读服务返回格式无效'),{status:502});}
   const audio=audioFromPayload(payload);
   cache.set(key,audio);
   if(cache.size>CACHE_LIMIT)cache.delete(cache.keys().next().value);
   return audio;
  }finally{clearTimeout(timer);signal?.removeEventListener?.('abort',abort);}
 }
 return {status,synthesize};
}

module.exports={createVoiceService,readMiniMaxConfig,audioFromPayload,normalizeText,MAX_TEXT_LENGTH};
