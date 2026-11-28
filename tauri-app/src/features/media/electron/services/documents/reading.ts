import {nativeCall} from '@/platform/native'
import type {CreateDocumentReadingJobInput,DocumentReadingJobStatus,DocumentReadingJobView} from '@shared/types/documentReading'
const invoke=<T>(channel:string,...args:unknown[])=>nativeCall<T>('intelligence_reedy',{channel,args:args.map(value=>value??null)})
export const createDocumentReadingJob=(input:CreateDocumentReadingJobInput)=>invoke<DocumentReadingJobView>('documentReading:create',input)
export const listDocumentReadingJobs=(sourceId:string)=>invoke<DocumentReadingJobView[]>('documentReading:listForSource',sourceId)
export const getDocumentReadingJob=(id:string)=>invoke<DocumentReadingJobView|null>('documentReading:get',id)
export const setDocumentReadingJobStatus=(id:string,status:DocumentReadingJobStatus,errorMessage?:string)=>invoke<DocumentReadingJobView>('documentReading:setStatus',id,status,errorMessage)
export const completeDocumentReadingUnit=(input:{jobId:string;index:number;summary:string;keyPoints:string[];citationLocations:string[]})=>invoke<DocumentReadingJobView>('documentReading:completeUnit',input)
export const failDocumentReadingUnit=(jobId:string,index:number,message:string)=>invoke<DocumentReadingJobView>('documentReading:failUnit',jobId,index,message)
