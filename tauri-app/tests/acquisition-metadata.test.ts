import {expect,it} from 'vitest'
import {acquisitionDescriptor} from '@/features/library/acquisitionMetadata'
it('binds bare episode numbers only to the exact acquired season folder',()=>{
 const hint={tmdbId:114501,mediaType:'tv' as const,seasonNumber:1}
 expect(acquisitionDescriptor('01.mkv','opaque','opaque',hint)).toMatchObject({hint,normalized:{seasonNumber:1,episodeNumber:1}})
 for(const [name,parent] of [['S02E01.mkv','opaque'],['unknown.mkv','opaque'],['01.mkv','nested']])expect(acquisitionDescriptor(name!,parent!,'opaque',hint).hint).toBeUndefined()
})
