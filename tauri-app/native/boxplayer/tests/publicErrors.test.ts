import {expect,it} from 'bun:test'
import {AlreadyTrackedError,knownAcquisitionError} from '../publicErrors'
it('distinguishes duplicate tracking from storage failure without exposing arbitrary messages',()=>{
 expect(knownAcquisitionError(new AlreadyTrackedError())).toBe('该媒体已加入追更，不能重复创建；请使用立即巡检或换源')
 expect(knownAcquisitionError(new Error('provider credential must stay private'))).toBeUndefined()
 const error=new AlreadyTrackedError();error.message='modified private message';expect(knownAcquisitionError(error)).not.toContain('private')
})
