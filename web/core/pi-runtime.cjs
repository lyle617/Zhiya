const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
let sdk;
function loadPi() {
  sdk ||= Promise.all([
    import('@earendil-works/pi-ai/models'),
    import('@earendil-works/pi-ai/api/openai-completions.lazy')
  ]);
  return sdk;
}
function completionUrl(baseUrl,{allowInsecureHttp=false}={}) {
  let url;
  try { url = new URL(String(baseUrl || '')); } catch { throw new Error('AI 接口地址无效'); }
  if((url.protocol!=='https:'&&!(allowInsecureHttp&&url.protocol==='http:'))||url.username||url.password||url.search||url.hash)throw new Error(allowInsecureHttp?'AI 接口地址无效':'AI 接口必须使用不带账号信息的 HTTPS 地址');
  const pathname=url.pathname.replace(/\/+$/,'');
  url.pathname=pathname.endsWith('/chat/completions')?pathname:pathname+'/chat/completions';
  return url.href;
}

// A connection dropped mid-response surfaces from Node as a bare "aborted" / ECONNRESET.
// Normalize it to a retryable 502 so callers can retry once instead of failing the whole job.
function interruptedError(error){
  const message=String(error?.message||'');
  if(error?.code==='ECONNRESET'||/^aborted$|socket hang up|ECONNRESET|other side closed|response stream was interrupted|terminated/i.test(message)){
    return Object.assign(new Error('AI 服务连接中断，请重试'),{status:502,code:'ECONNRESET',interrupted:true,cause:error});
  }
  return null;
}

async function completeWithPi({baseUrl,model,apiKey,content,reasoningEffort,maxTokens=5000,temperature=0.2,timeoutMs=120000,idleTimeoutMs,onProgress,fetchImpl=globalThis.fetch,allowTruncated=false,allowInsecureHttp=false,signal}) {
  if(signal?.aborted)throw new Error('AI 请求已取消');
  const endpoint=completionUrl(baseUrl,{allowInsecureHttp});
  if(!String(model||'').trim()||!String(apiKey||'').trim())throw new Error('请检查 AI 模型和 API Key 配置');
  if(typeof fetchImpl!=='function')throw new Error('当前运行环境不支持 AI 网络请求');
  const [{createModels,createProvider},{openAICompletionsApi}]=await loadPi();
  const providerId='family-configured';
  const specification={id:model,name:model,provider:providerId,api:'openai-completions',baseUrl:endpoint.replace(/\/chat\/completions$/,''),
    input:['text','image'],reasoning:Boolean(reasoningEffort),contextWindow:128000,maxTokens,
    cost:{input:0,output:0,cacheRead:0,cacheWrite:0},
    compat:{supportsStore:false,supportsDeveloperRole:false,supportsReasoningEffort:Boolean(reasoningEffort),supportsUsageInStreaming:false,maxTokensField:'max_tokens'}};
  const models=createModels();
  models.setProvider(createProvider({id:providerId,name:'家庭配置的 AI 服务',baseUrl:specification.baseUrl,models:[specification],
    auth:{apiKey:{name:'应用配置',resolve:async()=>({auth:{apiKey}})}},api:openAICompletionsApi()}));
  const controller=new AbortController();let timedOut=false,status=0,transportError;
  const cancel=()=>controller.abort();
  signal?.addEventListener('abort',cancel,{once:true});
  if(signal?.aborted)cancel();
  let timeout;
  const resetTimer=()=>{
    clearTimeout(timeout);
    timeout=setTimeout(()=>{timedOut=true;controller.abort();},idleTimeoutMs??timeoutMs);
  };
  resetTimer();
  const guardedFetch=async(url,options={})=>{
    try{
      if(new URL(String(url)).origin!==new URL(endpoint).origin)throw new Error('AI 请求目标发生变化');
      const response=await fetchImpl(url,{...options,redirect:'error',signal:AbortSignal.any([controller.signal,...(options.signal?[options.signal]:[])])});
      status=response.status;
      const advertised=Number(response.headers.get('content-length')||0);
      if(advertised>MAX_RESPONSE_BYTES){await response.body?.cancel();throw new Error('AI 返回内容过大');}
      if(!response.body)return response;
      const reader=response.body.getReader();let received=0,cancelled=false;
      const body=new ReadableStream({async pull(stream){
        try{
          const {value,done}=await reader.read();
          if(cancelled)return;
          if(done){stream.close();return;}
          received+=value.byteLength;
          if(received>MAX_RESPONSE_BYTES){transportError=new Error('AI 返回内容过大');await reader.cancel();stream.error(transportError);return;}
          stream.enqueue(value);
        }catch(error){if(cancelled)return;transportError=error;stream.error(error);}
      },cancel:reason=>{cancelled=true;return reader.cancel(reason);}});
      return new Response(body,{status:response.status,statusText:response.statusText,headers:response.headers});
    }catch(error){transportError=error;throw error;}
  };
  try{
    const stream=models.stream(specification,{messages:[{role:'user',content,timestamp:Date.now()}]},
      {apiKey,maxTokens,temperature,reasoningEffort,signal:controller.signal,fetch:guardedFetch,...(idleTimeoutMs==null?{timeoutMs}:{}),maxRetries:0});
    for await(const event of stream){
      if((event.type==='text_delta'||event.type==='thinking_delta')&&event.delta.length){
        if(idleTimeoutMs!=null)resetTimer();
        onProgress?.(event.delta.length);
      }
    }
    const response=await stream.result();
    if(timedOut||signal?.aborted)throw new Error(timedOut&&idleTimeoutMs!=null?'长时间未收到 AI 模型进度，请重试':'AI 请求超时或已取消');
    if(transportError)throw interruptedError(transportError)||transportError;
    if(response.stopReason==='length'&&!allowTruncated)throw new Error('AI 输出达到长度上限并被截断，请减少内容后重试');
    if(response.stopReason==='error'||response.stopReason==='aborted'){
      const detail=String(transportError?.message||response.errorMessage||'AI 未返回有效结果').slice(0,300);
      if(status<400){const interrupted=interruptedError(transportError||{message:response.errorMessage});if(interrupted)throw interrupted;}
      const error=new Error(status>=400?'AI 服务请求失败（HTTP '+status+'）：'+detail:'连接 AI 服务失败：'+detail);
      if(status>=400)error.status=status;
      throw error;
    }
    if(!response.content?.length)throw new Error('AI 服务已响应，但没有返回可识别的内容');
    const text=response.content.filter(part=>part.type==='text').map(part=>part.text).join('\n').trim();
    return {text,engine:'pi-ai',model};
  }catch(error){
    if(signal?.aborted)throw new Error('AI 请求已取消');
    if(!timedOut&&!error?.interrupted){const interrupted=interruptedError(error);if(interrupted)throw interrupted;}
    const raw=String(error?.message||'AI 请求失败'),secret=String(apiKey);
    const escaped=secret.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const message=secret.length<8?raw.replace(new RegExp('(^|[^A-Za-z0-9_])'+escaped+'(?=$|[^A-Za-z0-9_])','g'),(_,prefix)=>prefix+'[已隐藏密钥]'):raw.split(secret).join('[已隐藏密钥]');
    if(message!==error.message){const safe=new Error(message);safe.name=error.name||'Error';if(error.status)safe.status=error.status;throw safe;}
    throw error;
  }finally{clearTimeout(timeout);signal?.removeEventListener('abort',cancel);controller.abort();}
}
module.exports={completeWithPi,completionUrl,MAX_RESPONSE_BYTES};
