/** Public Agent tool: opens an explicit user selection surface, no link/token arguments. */
import {createApp} from 'vue'
import {getActivePinia} from 'pinia'
import {useAgentStore} from '../state/useAgentStore'
import ShareImportSelection from '../components/ShareImportSelection.vue'
import type {AgentToolDefinition} from '../runtime/modelResolver'
import type {AgentToolRuntimeContext,AgentToolExecutionResult} from '../runtime/mediaScoutTools'
let closeCurrent:(()=>void)|undefined
export const shareImportTool:AgentToolDefinition={
 name:'share_import_open',
 description:'打开Quark分享文件选择卡，由用户私密输入分享链接和提取码、勾选文件；只生成L2待审批Diff，绝不直接转存。目标必须是当前已绑定夸克专用子目录。不要要求用户把提取码或token发给模型。',
 parameters:{type:'object',properties:{}},
}
export function openShareImport(ctx:AgentToolRuntimeContext):AgentToolExecutionResult {
 const {sourceId,folderId,providerId}=ctx.contextSnapshot||{}
 if(providerId!=='quark'||!sourceId||!folderId||['0','quark_root'].includes(folderId))throw Error('请先进入已登录夸克的专用目标子目录，再打开分享转存')
 closeCurrent?.()
 const element=document.createElement('div');document.body.append(element)
 const store=useAgentStore()
 const app=createApp(ShareImportSelection,{sessionId:store.activeSessionId,runId:ctx.runId,sourceId,parentId:folderId,onClose:()=>{app.unmount();element.remove();closeCurrent=undefined}})
 closeCurrent=()=>{app.unmount();element.remove();closeCurrent=undefined};const pinia=getActivePinia();if(pinia)app.use(pinia);app.mount(element)
 return {wrappedPayload:JSON.stringify({opened:true,targetSourceId:sourceId,targetFolderId:folderId}),summary:'已打开私密分享选择卡；等待用户选择文件生成L2审批Diff，尚未写入网盘。'}
}
