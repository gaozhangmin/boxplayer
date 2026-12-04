import {BadgeCheck, BookOpen, CalendarDays, CirclePlay, Clapperboard, Cloud, EyeOff, Film, Folder, FolderHeart, GalleryVerticalEnd, History, House, LayoutGrid, LibraryBig, Link, ListVideo, MicVocal, Music2, Network, RadioTower, ScanLine, Server, SkipForward, Sparkles, Star, Tags, TvMinimal} from 'lucide-vue-next'
import {categoryRouteForHomeId} from '@/features/library/categoryPlacement'
import type {FileSidebarEntry} from './sidebar'

export const sidebarRootIcons = {home:House, library:LibraryBig, files:Folder, cloud:Cloud}

export function sidebarCategoryIcon(route:string) {
  const [root,category]=route.split('/')
  if(root==='home')return House
  if(root==='library')return LibraryBig
  if(root==='favorites')return FolderHeart
  if(root==='daily')return Sparkles
  if(root==='recent'||category==='recent')return History
  if(root==='unwatched'||category==='unwatched')return EyeOff
  if(root==='playlist')return ListVideo
  if(root==='series'||root==='custom-series')return GalleryVerticalEnd
  if(root==='music')return Music2
  if(root==='books')return BookOpen
  if(root==='other')return Clapperboard
  if(category==='genres')return Tags
  if(category==='ratings')return Star
  if(category==='years')return CalendarDays
  if(category==='certification')return BadgeCheck
  if(category==='networks')return RadioTower
  if(category==='resolution')return ScanLine
  if(category==='concerts')return MicVocal
  if(category==='shorts')return CirclePlay
  if(root==='movies')return Film
  if(root==='tv')return TvMinimal
  return LayoutGrid
}

export function sidebarHomeIcon(id:string) {
  if(id==='sources'||id==='local:favorites')return FolderHeart
  if(id.includes(':next'))return SkipForward
  if(id.includes(':resume')||id.includes(':continue'))return CirclePlay
  if(id.includes(':recent')||id.endsWith(':latest'))return History
  if(id.endsWith(':movies'))return Film
  if(id.endsWith(':shows'))return TvMinimal
  if(id.endsWith(':collections'))return GalleryVerticalEnd
  if(id.endsWith(':playlists'))return ListVideo
  if(id==='local:top-rated')return Star
  if(['local:animation','local:documentary'].includes(id))return Film
  return sidebarCategoryIcon(categoryRouteForHomeId(id))
}

export function sidebarSourceIcon(kind:FileSidebarEntry['kind']) {
  if(kind==='directURL')return Link
  if(kind==='drive')return Network
  if(kind==='mediaServer')return Server
  if(kind==='favorite'||kind==='serverFavorite')return FolderHeart
  return Folder
}
