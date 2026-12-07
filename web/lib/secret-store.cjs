const {createCipheriv,createDecipheriv,randomBytes}=require('node:crypto');
const {AiSettingsStore}=require('../core/ai-settings-store.cjs');const {validateEndpoint}=require('./public-fetch.cjs');
class SecretStore extends AiSettingsStore{
 constructor(file,key,tenantId,{validate=validateEndpoint,defaults=null}={}){super(file,{encryptString:value=>{const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from(tenantId));const data=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),data]);},decryptString:bytes=>{const decipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));decipher.setAAD(Buffer.from(tenantId));decipher.setAuthTag(bytes.subarray(12,28));return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8');}});this.validate=validate;this.defaults=defaults?.apiKey?{provider:defaults.provider||'openai-compatible',model:defaults.model,baseUrl:defaults.baseUrl,apiKey:defaults.apiKey,allowInsecureHttp:Boolean(defaults.allowInsecureHttp),...(defaults.reasoningEffort&&{reasoningEffort:defaults.reasoningEffort})}:null;}
 async getStatus(){if(this.defaults)return {provider:this.defaults.provider,model:this.defaults.model,reasoningEffort:this.defaults.reasoningEffort,baseUrl:this.defaults.baseUrl,providers:require('../core/ai-providers.cjs').AI_PROVIDERS,engine:'pi-ai',hasKey:true,managed:true};return super.getStatus();}
 async getCredentials(){if(this.defaults)return {...this.defaults};return super.getCredentials();}
 async save(input){if(this.defaults)throw Object.assign(new Error('AI 由服务端统一管理，无需在浏览器修改配置'),{status:403});await this.validate(input.baseUrl);return super.save(input);}
}
module.exports={SecretStore};
