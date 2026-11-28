import {expect,it} from 'bun:test'
import {assrtDiagnostic,subtitleDiagnostic,observeSubtitlePoll} from '../subtitleDiagnostic'
const input={workflowRunId:'e1b3d5b0-1892-46d7-92d7-af3b6740e595',url:'https://secret.invalid/token',filename:'private'}
it('keeps only bounded enum and numeric diagnostics, never raw provider text',()=>{
 const result=subtitleDiagnostic(input,{status:'failed',providerMessage:'GUANGYA_API_FAILED: /private status=403 code=1004 msg=secret-token https://secret.invalid',materializedFileIds:[]})
 expect(result).toEqual({runId:input.workflowRunId,status:'failed',landedCount:0,httpStatus:403,providerCode:1004,reason:'provider_error'})
 expect(JSON.stringify(result)).not.toContain('secret')
 expect(subtitleDiagnostic({...input,workflowRunId:'private'},{})).toBeNull()
})
it('preserves late landing and thrown failure distinctions',()=>{
 expect(subtitleDiagnostic(input,{status:'no_target_change',providerMessage:'SUBTITLE_NOT_LANDED: late'})).toMatchObject({status:'no_target_change',reason:'not_landed',landedCount:0})
 expect(subtitleDiagnostic(input,new Error('secret'),true)).toMatchObject({status:'thrown',reason:'unknown',httpStatus:null,providerCode:null})
 expect(subtitleDiagnostic(input,{status:'succeeded',materializedFileIds:['private-id']})).toMatchObject({status:'succeeded',reason:'landed',landedCount:1})
})

it('records only the matching offline task numeric status and file presence',()=>{
 const probe={polls:0,taskStatus:null as number|null,fileSeen:false}
 const url='https://api.guangyapan.com/cloudcollection/v1/list_task'
 const body=JSON.stringify({taskIds:['private-task']})
 observeSubtitlePoll(probe,url,body,{status:200,body:JSON.stringify({msg:'success',data:{list:[{taskId:'other',status:2,fileId:'private'},{taskId:'private-task',status:3,fileId:'0',url:'secret'}]}})})
 expect(probe).toEqual({polls:1,taskStatus:3,fileSeen:false})
 observeSubtitlePoll(probe,url,body,{status:200,body:JSON.stringify({msg:'success',data:{list:[{taskId:'private-task',status:2,fileId:'landed'}]}})})
 expect(probe).toEqual({polls:2,taskStatus:2,fileSeen:true})
 observeSubtitlePoll(probe,url,body,{status:200,body:JSON.stringify({msg:'denied',data:{list:[]}})})
 expect(probe.polls).toBe(2)
 expect(JSON.stringify(subtitleDiagnostic(input,{status:'no_target_change'},false,probe))).not.toMatch(/private|secret|landed"/)
})

it('bounds managed assrt diagnostics to safe enums and integer ranges',()=>{
  expect(assrtDiagnostic({kind:'detail',status:'http_error',httpStatus:429,totalCount:999,eligibleCount:-3,checkedCount:2.7,failureCount:1})).toEqual({
    kind:'detail',status:'http_error',httpStatus:429,totalCount:100,eligibleCount:0,checkedCount:2,failureCount:1,
  })
  expect(assrtDiagnostic({kind:'search',status:'empty',httpStatus:999})).toEqual({
    kind:'search',status:'empty',httpStatus:null,totalCount:0,eligibleCount:0,checkedCount:0,failureCount:0,
  })
})
