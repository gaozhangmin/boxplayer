import {mediaFileNormalizer} from './mediaFileNormalizer'

/** A hint from a completed native acquisition snapshot, scoped to its landing folder. */
export interface AcquisitionMetadata {tmdbId:number;mediaType:'movie'|'tv';seasonNumber?:number}
export function acquisitionDescriptor(name:string,parent:string,root:string,hint?:AcquisitionMetadata,displayParent?:string){
 const ordinary=mediaFileNormalizer.normalize(name,displayParent??parent)
 if(!hint||parent!==root||!Number.isSafeInteger(hint.tmdbId)||hint.tmdbId<=0)return {normalized:ordinary,hint:undefined}
 if(hint.mediaType==='movie')return {normalized:ordinary,hint:ordinary.episodeNumber===undefined?hint:undefined}
 if(!Number.isInteger(hint.seasonNumber)||hint.seasonNumber!<0||hint.seasonNumber!>99)return {normalized:ordinary,hint:undefined}
 const normalized=mediaFileNormalizer.normalize(name,`Season ${hint.seasonNumber}`)
 return normalized.episodeNumber!==undefined&&normalized.episodeNumber>0&&normalized.seasonNumber===hint.seasonNumber?{normalized,hint}:{normalized:ordinary,hint:undefined}
}
