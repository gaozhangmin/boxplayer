import {readFileSync,writeFileSync,mkdirSync,existsSync,readdirSync,statSync} from 'node:fs'
import {resolve,dirname,relative,extname} from 'node:path'
import {createHash} from 'node:crypto'
const source=resolve(process.env.BOXPLAYER_CC_SWITCH_SOURCE||'/Users/yunqi/Downloads/cc-switch')
const root=resolve(import.meta.dirname,'..'),dest=resolve(root,'src/vendor/cc-switch')
const files=[],seen=new Set()
function resolveImport(path){for(const suffix of ['', '.ts','.tsx','.json','/index.ts','/index.tsx'])if(existsSync(path+suffix)&&statSync(path+suffix).isFile())return path+suffix;throw Error('Unresolved source '+path)}
function copy(path){if(seen.has(path))return;seen.add(path)
 let body=readFileSync(path),target=resolve(dest,relative(source,path));mkdirSync(dirname(target),{recursive:true})
 const code=/\.[cm]?[jt]sx?$/.test(path)
 let output=code?body.toString().replaceAll('@/','@cc/'):body
 // The embedded selector has no CC Switch application shell or global titlebar.
 if(path.endsWith('/forms/presetGroups.ts'))output=String(output).replace('"./ProviderPresetSelector"','"@/features/intelligence/cc-switch/catalog"')
 if(code){for(const match of body.toString().matchAll(/(?:from\s*|import\s*)["']([^"']+)["']/g)){
  const spec=match[1].split('?')[0]
  if(spec==='@/lib/api'){copy(resolve(source,'src/lib/api/types.ts'));continue}
  if(spec==='@/components/shell/AppPageHeader'||spec==='./ProviderPresetSelector')continue
  if(spec.startsWith('@/'))copy(resolveImport(resolve(source,'src',spec.slice(2))))
  else if(spec.startsWith('.'))copy(resolveImport(resolve(dirname(path),spec)))
 }}
 if(code)output=String(output).replace(/(["'])@cc\/lib\/api\1/g,'$1@cc/lib/api/types$1')
 writeFileSync(target,output)
 files.push({source:relative(source,path),target:relative(root,target),sourceSha256:createHash('sha256').update(body).digest('hex'),targetSha256:createHash('sha256').update(output).digest('hex'),adaptations:code?'Import namespace and Vue-only preset types; no React renderer':'exact'})
}
for(const file of ['src/components/providers/forms/presetGroups.ts','src/icons/extracted/index.ts','src/config/claudeDesktopProviderPresets.ts','src/config/claudeProviderPresets.ts','src/config/codexProviderPresets.ts','src/config/geminiProviderPresets.ts','src/i18n/locales/zh.json','src/i18n/locales/en.json','LICENSE'])copy(resolve(source,file))
// Preserve the full native gateway source for integration/provenance; selected
// protocol modules are compiled separately, with their own dependency closure.
function native(directory){for(const entry of readdirSync(directory,{withFileTypes:true})){const path=resolve(directory,entry.name);if(entry.isDirectory())native(path);else{const body=readFileSync(path);const target=resolve(root,'native/cc-switch',relative(resolve(source,'src-tauri/src'),path));mkdirSync(dirname(target),{recursive:true});writeFileSync(target,body);files.push({source:relative(source,path),target:relative(root,target),sourceSha256:createHash('sha256').update(body).digest('hex'),targetSha256:createHash('sha256').update(body).digest('hex'),adaptations:'exact native gateway source'})}}}
native(resolve(source,'src-tauri/src/proxy'))
const modelSource=resolve(source,'src-tauri/src/services/model_fetch.rs')
const modelBody=readFileSync(modelSource,'utf8')
const modelTarget=resolve(root,'native/cc-switch/services/model_fetch.rs')
mkdirSync(dirname(modelTarget),{recursive:true})
const modelAdapted=modelBody.replaceAll('crate::url_for_log_with_secrets','crate::proxy::model_fetch_host::url_for_log').replaceAll('crate::proxy::http_client::get_for_url','crate::proxy::model_fetch_host::client').replaceAll('crate::redact_known_secrets_strict','crate::proxy::model_fetch_host::redact').replace('let resp: ModelsResponse = response\n                .json()\n                .await\n                .map_err(|e| format!("Failed to parse response: {e}"))?;','let resp: ModelsResponse = crate::proxy::model_fetch_host::bounded_json(response).await?;')
writeFileSync(modelTarget,modelAdapted);writeFileSync(modelTarget+'.source',modelBody)
files.push({source:relative(source,modelSource),target:relative(root,modelTarget),sourceSha256:createHash('sha256').update(modelBody).digest('hex'),targetSha256:createHash('sha256').update(modelAdapted).digest('hex'),adaptations:'BoxPlayer native HTTP/log-redaction ports and 2MiB bounded JSON response; original candidate URLs and model parsing retained'})
function integrate(file,target,adapt,description){
 const original=readFileSync(resolve(source,file),'utf8'),output=adapt(original),path=resolve(root,target)
 mkdirSync(dirname(path),{recursive:true});writeFileSync(path,output)
 files.push({source:file,target,sourceSha256:createHash('sha256').update(original).digest('hex'),targetSha256:createHash('sha256').update(output).digest('hex'),adaptations:description})
}
integrate('src-tauri/src/proxy/providers/xai_oauth_auth.rs','native/cc-switch/integrated/xai_oauth_auth.rs',original=>{
 let output=original.replaceAll('fs::read_to_string(&self.storage_path)','crate::proxy::auth_storage::read(&self.storage_path)').replaceAll('fs::remove_file(&self.storage_path)','crate::proxy::auth_storage::remove(&self.storage_path)')
 const start=output.indexOf('    fn write_store_atomic('),end=output.indexOf('\n}\n\nfn default_poll_interval',start)
 if(start<0||end<0)throw Error('xAI storage port changed upstream')
 output=output.slice(0,start)+'    fn write_store_atomic(&self, content: &str) -> Result<(), XaiOAuthError> {\n        crate::proxy::auth_storage::write(&self.storage_path,content)?;\n        Ok(())\n    }'+output.slice(end)
 const hook='    pub async fn start_device_flow('
 if(!output.includes(hook))throw Error('xAI lifecycle port changed upstream')
 return output.replace(hook,'    pub(crate) fn validate_store(content:&str)->Result<(),XaiOAuthError>{\n        let value:serde_json::Value=serde_json::from_str(content).map_err(|_|XaiOAuthError::ParseError("Invalid account store".into()))?;\n        if value["version"]!=serde_json::json!(1)||!value["accounts"].is_object(){return Err(XaiOAuthError::ParseError("Unsupported account store".into()))}\n        let _:XaiOAuthStore=serde_json::from_str(content).map_err(|_|XaiOAuthError::ParseError("Invalid account store".into()))?;\n        Ok(())\n    }\n\n    pub(crate) async fn cancel_device_flow(&self,device_code:&str)->bool{\n        let _guard=self.mutation_lock.lock().await;\n        self.pending_device_codes.write().await.remove(device_code).is_some()\n    }\n\n'+hook)
},'Native encrypted vault storage port, typed store preflight and cancel hook under original mutation lock; OAuth/device/refresh algorithms unchanged')
integrate('src-tauri/src/proxy/providers/copilot_auth.rs','native/cc-switch/integrated/copilot_auth.rs',original=>{
 let output=original.replaceAll('std::fs::read_to_string(&self.storage_path)','crate::proxy::auth_storage::read(&self.storage_path)').replaceAll('std::fs::remove_file(&self.storage_path)','crate::proxy::auth_storage::remove(&self.storage_path)')
 const start=output.indexOf('    fn write_store_atomic('),end=output.indexOf('    /// 使用指定 token 获取 GitHub 用户信息',start)
 if(start<0||end<0)throw Error('Copilot storage port changed upstream')
 output=output.slice(0,start)+'    fn write_store_atomic(&self, content:&str)->Result<(),CopilotAuthError>{\n        crate::proxy::auth_storage::write(&self.storage_path,content)?;\n        Ok(())\n    }\n\n'+output.slice(end)
 const poll='    pub async fn poll_for_token(\n        &self,\n        device_code: &str,\n        github_domain: Option<&str>,\n    ) -> Result<Option<GitHubAccount>, CopilotAuthError> {'
 if(!output.includes(poll))throw Error('Copilot device poll changed upstream')
 output=output.replace(poll,poll+'\n        self.poll_for_token_with_cancel(device_code,github_domain,None).await\n    }\n\n    pub(crate) async fn poll_for_token_with_cancel(&self,device_code:&str,github_domain:Option<&str>,control:Option<(&tokio_util::sync::CancellationToken,&Mutex<()>)>)->Result<Option<GitHubAccount>,CopilotAuthError>{')
 const commit='        // 添加账号\n        let account = self\n            .add_account_internal(access_token, user, domain)\n            .await?;\n\n        Ok(Some(account))'
 if(!output.includes(commit))throw Error('Copilot account commit changed upstream')
 output=output.replace(commit,'        self.commit_authorized_account(access_token,user,domain,control).await.map(Some)')
 // Upstream mutates memory before saving. Roll back that state on vault errors;
 // callers serialize account mutations and never abort during a commit.
 for(const [begin,end]of [['    pub async fn remove_account(','    /// 添加新账号'],['    async fn add_account_internal(','    /// 设置默认账号']]){
  const first=output.indexOf(begin),last=output.indexOf(end,first)
  if(first<0||last<0)throw Error('Copilot account transaction changed upstream')
  let method=output.slice(first,last),body=method.indexOf('{')+1
  method=method.slice(0,body)+'\n        let previous_accounts=self.accounts.read().await.clone();\n        let previous_default=self.default_account_id.read().await.clone();'+method.slice(body)
  method=method.replace('        self.save_to_disk().await?;','        if let Err(error)=self.save_to_disk().await{\n            *self.accounts.write().await=previous_accounts;\n            *self.default_account_id.write().await=previous_default;\n            return Err(error)\n        }')
  output=output.slice(0,first)+method+output.slice(last)
 }
 const hook='    // ==================== 多账号管理方法 ===================='
 if(!output.includes(hook))throw Error('Copilot lifecycle port changed upstream')
 return output.replace(hook,'    async fn commit_authorized_account(&self,token:String,user:GitHubUser,domain:String,control:Option<(&tokio_util::sync::CancellationToken,&Mutex<()>)>)->Result<GitHubAccount,CopilotAuthError>{\n        let _commit=if let Some((_,lock))=control{Some(lock.lock().await)}else{None};\n        if control.is_some_and(|(cancel,_)|cancel.is_cancelled()){return Err(CopilotAuthError::DeviceFlowNotStarted)}\n        self.add_account_internal(token,user,domain).await\n    }\n\n    pub(crate) fn validate_store(content:&str)->Result<(),CopilotAuthError>{\n        let value:serde_json::Value=serde_json::from_str(content).map_err(|_|CopilotAuthError::ParseError("Invalid account store".into()))?;\n        if value["version"]!=serde_json::json!(3)||!value["accounts"].is_object(){return Err(CopilotAuthError::ParseError("Unsupported account store".into()))}\n        let _:CopilotAuthStore=serde_json::from_str(content).map_err(|_|CopilotAuthError::ParseError("Invalid account store".into()))?;\n        Ok(())\n    }\n\n'+hook)+'\n#[cfg(test)]\n#[path="../../../src-tauri/src/cc_gateway/copilot_port_tests.rs"]\nmod boxplayer_port_tests;\n'
},'Native encrypted vault storage port, typed v3 store preflight, cancellable pre-commit hook and rollback on persistence failure; original device/token/model algorithms retained')
integrate('src-tauri/src/provider.rs','native/cc-switch/integrated/copilot_format.rs',original=>{
 const dto=original.match(/#\[derive\(Debug, Clone, Copy, Serialize, Deserialize, Default, PartialEq, Eq\)\]\n#\[serde\(rename_all = "snake_case"\)\]\npub enum CodexCopilotApiFormat \{[\s\S]*?\n\}/)?.[0]
 if(!dto)throw Error('Copilot format DTO changed upstream')
 return 'use serde::{Serialize,Deserialize};\n'+dto+'\n'
},'Copilot protocol enum extracted without CC Switch provider persistence')
integrate('tests/fixtures/copilot-endpoint-cases.json','tests/fixtures/copilot-endpoint-cases.json',original=>original,'Exact fixture for original Copilot endpoint-routing tests')
integrate('src-tauri/src/proxy/providers/codex_oauth_auth.rs','native/cc-switch/integrated/codex_oauth_auth.rs',original=>{
 let output=original.replaceAll('crate::codex_config::','crate::proxy::codex_auth_host::').replaceAll('crate::error::AppError','crate::settings::AppError').replaceAll('std::fs::read_to_string(&self.storage_path)','crate::proxy::auth_storage::read(&self.storage_path)').replaceAll('fs::read_to_string(&self.storage_path)','crate::proxy::auth_storage::read(&self.storage_path)').replaceAll('std::fs::remove_file(&self.storage_path)','crate::proxy::auth_storage::remove(&self.storage_path)').replace('mod browser;','#[path="codex_oauth_auth/browser.rs"]\nmod browser;')
 const start=output.indexOf('    fn write_store_atomic('),end=output.indexOf('    fn load_from_disk_sync(',start)
 if(start<0||end<0)throw Error('Codex storage port changed upstream')
 output=output.slice(0,start)+'    fn write_store_atomic(&self,content:&str)->Result<(),CodexOAuthError>{\n        crate::proxy::auth_storage::write(&self.storage_path,content)?;\n        Ok(())\n    }\n\n'+output.slice(end)
 const hook='    pub async fn start_device_flow('
 if(!output.includes(hook))throw Error('Codex lifecycle port changed upstream')
 return output.replace(hook,'    pub(crate) fn validate_store(content:&str)->Result<(),CodexOAuthError>{\n        let value:serde_json::Value=serde_json::from_str(content).map_err(|_|CodexOAuthError::ParseError("Invalid account store".into()))?;\n        if !matches!(value["version"].as_u64(),Some(1|2))||!value["accounts"].is_object(){return Err(CodexOAuthError::ParseError("Unsupported account store".into()))}\n        let store:CodexOAuthStore=serde_json::from_str(content).map_err(|_|CodexOAuthError::ParseError("Invalid account store".into()))?;\n        if store.accounts.iter().any(|(key,account)|key.trim().is_empty()||key!=&account.account_id){return Err(CodexOAuthError::ParseError("Invalid account index".into()))}\n        Ok(())\n    }\n\n'+hook)
},'Native encrypted vault storage and typed preflight; external Codex CLI live-auth ports isolated; original device/browser/token/account lifecycle retained')
integrate('src-tauri/src/proxy/providers/codex_oauth_auth/browser.rs','native/cc-switch/integrated/codex_oauth_auth/browser.rs',original=>original,'Exact original browser PKCE and loopback callback implementation')
integrate('src-tauri/src/codex_config.rs','native/cc-switch/integrated/codex_identity.rs',original=>{
 const first=original.indexOf('pub(crate) fn extract_codex_id_token_user_identity('),last=original.indexOf('/// 托管账号登录标记的内容',first)
 if(first<0||last<0)throw Error('Codex identity helpers changed upstream')
 return 'use base64::{engine::general_purpose::URL_SAFE_NO_PAD,Engine as _};\nuse serde_json::{json,Value};\n'+original.slice(first,last)
},'Pure ID-token subject/user identity and JSON bundle helpers only; no CLI filesystem functions')
integrate('src-tauri/src/services/codex_oauth_models.rs','native/cc-switch/services/codex_oauth_models.rs',original=>original.replaceAll('crate::services::model_fetch::','crate::proxy::model_fetch::').replace('let value: Value = response\n        .json()\n        .await\n        .map_err(|e| format!("Failed to parse response: {e}"))?;','let value: Value = crate::proxy::model_fetch_host::bounded_json(response).await?;'),'Native module namespace and bounded JSON response; original Codex model endpoint/identity/parser retained')
integrate('src-tauri/src/proxy/providers/transform_responses.rs','native/cc-switch/integrated/codex_request_compat.rs',original=>{
 const first=original.indexOf('    if is_codex_oauth {\n        result["store"] = json!(false);'),last=original.indexOf('\n    Ok(result)',first)
 if(first<0||last<0)throw Error('Codex backend request contract changed upstream')
 return 'use serde_json::{json,Value};\npub(crate) fn apply(body:Value)->Value{\n let mut result=body.clone();let is_codex_oauth=true;let codex_fast_mode=false;\n const WEB_SEARCH_SOURCES_MARKER:&str="web_search_call.action.sources";\n let hosted_web_search_names:Vec<&str>=body["tools"].as_array().into_iter().flatten().filter_map(|tool|tool["type"].as_str().filter(|kind|kind.starts_with("web_search"))).collect();\n'+original.slice(first,last)+'\n result\n}\n'
},'Exact Codex OAuth required-field/unsupported-parameter block extracted with native Responses body as input; fast mode remains off')
writeFileSync(resolve(dest,'upstream.json'),JSON.stringify({source:'Local cc-switch 4.0.31 (source archive without Git metadata)',license:'MIT',files},null,2)+'\n')
console.log(`Copied ${files.length} CC Switch source files`)
