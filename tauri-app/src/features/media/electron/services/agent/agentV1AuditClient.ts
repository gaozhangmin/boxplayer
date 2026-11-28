import {reedyClient} from '../reedy/ReedyClient'
export interface DocumentAgentV1Source{sourceId:string;fileName:string;userId:string;driveId:string;fileId:string;parentFileId?:string;platform:string}
/** Read-only document audit; no user prompt, model answer, signed URL or secret. */
export async function beginDocumentV1Audit(input:{sessionId:string;runId:string;goal:string;sources:DocumentAgentV1Source[]}):Promise<string>{
 await reedyClient.recordMetric({session_id:input.sessionId,event:'document_agent_begin',payload:JSON.stringify({runId:input.runId,sources:input.sources.map(({sourceId,userId,driveId,fileId,platform})=>({sourceId,userId,driveId,fileId,platform}))})});return input.runId
}
export async function recordDocumentV1Citation(runId:string,input:{sourceId:string;location:string}){await reedyClient.recordMetric({session_id:runId,event:'document_agent_citation',payload:JSON.stringify(input)})}
export async function finishDocumentV1Audit(runId:string,status:'completed'|'failed'|'cancelled',_message:string){await reedyClient.recordMetric({session_id:runId,event:'document_agent_'+status,payload:JSON.stringify({runId})})}
