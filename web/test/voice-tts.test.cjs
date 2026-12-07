'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createVoiceService,readMiniMaxConfig,audioFromPayload,normalizeText}=require('../core/voice-tts.cjs');

const env={MINIMAX_API_KEY:'test-key',MINIMAX_BASE_URL:'https://tts.example.test/v1',MINIMAX_TTS_MODEL:'speech-test',MINIMAX_VOICE_ID:'voice-test',MINIMAX_TIMEOUT_MS:'5000'};
const okPayload={base_resp:{status_code:0,status_msg:'success'},data:{audio:Buffer.from('ID3fake-mp3').toString('hex')}};

test('未配置密钥时回落到设备朗读，且状态里没有密钥', () => {
  assert.equal(readMiniMaxConfig({}), null);
  const service=createVoiceService({environment:{},fetchImpl:()=>{throw new Error('不应调用');}});
  assert.deepEqual(service.status().output,{provider:'device',available:true});
  const cloud=createVoiceService({environment:env,fetchImpl:async()=>({ok:true,json:async()=>okPayload})});
  assert.deepEqual(cloud.status().output,{provider:'cloud',available:true});
  assert.ok(!JSON.stringify(cloud.status()).includes('test-key'));
});

test('调用 t2a_v2 接口并缓存同一段文字', async () => {
  const calls=[];
  const service=createVoiceService({environment:env,fetchImpl:async(url,init)=>{calls.push({url,init});return {ok:true,json:async()=>okPayload};}});
  const first=await service.synthesize('  小明有 3 个苹果。 ');
  const second=await service.synthesize('小明有 3 个苹果。');
  assert.equal(first.toString(),'ID3fake-mp3');
  assert.equal(second,first);
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'https://tts.example.test/v1/t2a_v2');
  assert.equal(calls[0].init.headers.authorization,'Bearer '+env.MINIMAX_API_KEY);
  const body=JSON.parse(calls[0].init.body);
  assert.equal(body.model,'speech-test');
  assert.equal(body.voice_setting.voice_id,'voice-test');
  assert.equal(body.text,'小明有 3 个苹果。');
  assert.equal(body.audio_setting.format,'mp3');
});

test('接口错误不泄露上游信息', async () => {
  const failing=createVoiceService({environment:env,fetchImpl:async()=>({ok:true,json:async()=>({base_resp:{status_code:1004,status_msg:'auth failed test-key'}})})});
  await assert.rejects(failing.synthesize('读题'),error=>error.status===502&&!error.message.includes('test-key'));
  const http=createVoiceService({environment:env,fetchImpl:async()=>({ok:false,status:500})});
  await assert.rejects(http.synthesize('读题'),{status:502});
  const network=createVoiceService({environment:env,fetchImpl:async()=>{throw new Error('ECONNREFUSED test-key');}});
  await assert.rejects(network.synthesize('读题'),error=>error.status===502&&!error.message.includes('test-key'));
  const unconfigured=createVoiceService({environment:{},fetchImpl:async()=>({ok:true,json:async()=>okPayload})});
  await assert.rejects(unconfigured.synthesize('读题'),{status:503});
});

test('文字与音频校验', () => {
  assert.throws(()=>normalizeText('   '),{status:400});
  assert.throws(()=>normalizeText('字'.repeat(601)),{status:413});
  assert.throws(()=>audioFromPayload({}),{status:502});
  assert.throws(()=>audioFromPayload({base_resp:{status_code:0},data:{audio:'zz'}}),{status:502});
  assert.equal(audioFromPayload(okPayload).toString(),'ID3fake-mp3');
});
