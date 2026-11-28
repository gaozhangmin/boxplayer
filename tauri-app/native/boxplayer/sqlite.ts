import {Database} from 'bun:sqlite'
import {SqliteWorkflowRepository} from './upstream/sqlite'
import {persistReservedExecutionMode} from './executionMode'
import type {PersistedWorkflowRunSnapshot} from './upstream/repository'
const databases=new WeakMap<SqliteWorkflowRepository,Database>()

/** Reservations deliberately stay outside the worker's active/claimable queue. */
export async function listReservedWorkflowSnapshots(repository:SqliteWorkflowRepository,limit:number):Promise<PersistedWorkflowRunSnapshot[]> {
 const db=databases.get(repository)
 if(!db)throw new Error('无法读取原生预定任务')
 const rows=db.prepare("SELECT id,account_id,connected_storage_id FROM workflow_runs WHERE json_extract(payload,'$.status')='reserved' ORDER BY json_extract(payload,'$.startedAt') DESC LIMIT ?").all(limit) as {id:string;account_id:string;connected_storage_id:string|null}[]
 const snapshots:PersistedWorkflowRunSnapshot[]=[]
 for(const row of rows){
  const snapshot=await repository.getWorkflowRunSnapshot(row.id,{accountId:row.account_id,connectedStorageId:row.connected_storage_id==='__unscoped__'?null:row.connected_storage_id})
  if(snapshot?.workflowRun.status==='reserved')snapshots.push(snapshot)
 }
 return snapshots
}

/** The original repository uses better-sqlite3's synchronous transaction API.
 * Bun's bundled SQLite supplies the same statements and transactions; only pragma
 * needs adapting. No Electron ABI addon, external database, or renderer SQL API. */
export function openWorkflowRepository(path:string):SqliteWorkflowRepository {
 const db=new Database(path,{create:true,strict:true})
 const compatible={
  pragma:(sql:string)=>db.exec(`PRAGMA ${sql}`),
  exec:(sql:string)=>db.exec(sql),
  prepare:(sql:string)=>db.prepare(sql),
  transaction:(body:()=>unknown)=>db.transaction(()=>{
   const result=body()
   persistReservedExecutionMode(db,result)
   return result
  }),
  // Finalize statements before closing so Windows can remove or reopen the database.
  close:()=>db.close(true)
 }
 try{const repository=new SqliteWorkflowRepository(compatible as unknown as ConstructorParameters<typeof SqliteWorkflowRepository>[0]);databases.set(repository,db);return repository}
 catch(error){db.close(true);throw error}
}
