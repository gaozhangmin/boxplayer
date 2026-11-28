import {expect,it} from 'bun:test'
import {publicWorkResults} from '../workMessageResults'
it('keeps replacement limitations while removing private links and unexpected fields',()=>{
 const rows=publicWorkResults({results:[{episode:'S01E01',outcome:'replaced',sizeBytes:290228589,note:'中文字幕未能核验 https://example.test/?token=private Bearer private cookie=private',fileIds:['private-capability']}]})
 expect(rows[0]).toMatchObject({episode:'S01E01',sizeBytes:290228589});expect(rows[0]?.note).toContain('中文字幕未能核验');expect(JSON.stringify(rows)).not.toContain('private');expect(rows[0]).not.toHaveProperty('fileIds')
})
it('bounds notes and refuses malformed reply rows',()=>{
 expect(publicWorkResults({results:[{episode:'S01E01',outcome:'replaced',note:'x'.repeat(3000)}]})[0]?.note.length).toBe(2000)
 expect(publicWorkResults({results:[{episode:'bad',outcome:'replaced'},{episode:'MOVIE',outcome:'unknown'}]})).toEqual([])
 expect(publicWorkResults(null)).toEqual([])
})
