import {expect,it} from 'vitest'
import {parseLrc,findActiveLineIndex} from '@/features/media/electron/utils/musicMetadata'

it('removes enhanced LRC word timestamps while preserving line timing, offset and readable text',()=>{
 const raw='[offset:-100]\n[00:01.200]<00:01.200>灯<00:01.500>火<00:02.000>\n[00:03.000]<00:03.000>Wind <00:03.500>& rain<00:04.000>'
 const lines=parseLrc(raw)
 expect(lines.map(line=>line.text)).toEqual(['灯火','Wind & rain'])
 expect(lines[0].time).toBeCloseTo(1.1);expect(lines[1].time).toBeCloseTo(2.9)
 expect(findActiveLineIndex(lines,2)).toBe(0)
 expect(findActiveLineIndex(lines,3)).toBe(1)
 expect(raw).toContain('<00:01.200>')
})
it('preserves repeated line stamps and KRC/QRC cleanup without stripping literal angle text',()=>{
 expect(parseLrc('[00:01][00:03]<00:01.000>Hello <world> <3')).toEqual([{time:1,text:'Hello <world> <3'},{time:3,text:'Hello <world> <3'}])
 expect(parseLrc('[1200,800]<0,400>灯(400,400,0)火')).toEqual([{time:1.2,text:'灯火'}])
})
