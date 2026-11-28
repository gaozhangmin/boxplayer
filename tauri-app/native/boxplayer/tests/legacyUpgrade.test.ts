import {expect,it} from 'bun:test'
import {Database} from 'bun:sqlite'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {openHost,closeHost,getBoxPlayerRepository,getDriveTarget} from '../host'
import {dispatch} from '../protocol'
it('upgrades the actual previous schema without losing queued work, target identity or its landing folder',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'boxplayer-engine-upgrade-'));const file=join(dir,'workflow.db')
 try{const db=new Database(file);db.exec(readFileSync(join(import.meta.dir,'fixtures/legacy-electron-workflow.sql'),'utf8'));db.close();await openHost(file)
  const run=await getBoxPlayerRepository().getWorkflowRunSnapshot('legacy-run');expect(run?.workflowRun.status).toBe('queued');expect(run?.title.title).toBe('Legacy fixture')
  const rows=await dispatch('listRuns',{}) as any[];expect(rows).toHaveLength(1);expect(rows[0].target.targetParentFileId).toBe('legacy-folder');expect(rows[0].target.targetUserId).toBe('legacy-fixture-account')
  const target=await getDriveTarget(run!.connectedStorageId!);expect(target).toMatchObject({accountIdentity:'synthetic-generation'})
  closeHost();await openHost(file);expect((await getBoxPlayerRepository().getWorkflowRunSnapshot('legacy-run'))?.workflowRun.status).toBe('queued')
 }finally{closeHost();rmSync(dir,{recursive:true,force:true})}
})
