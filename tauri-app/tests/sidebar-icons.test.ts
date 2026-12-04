import {expect,it} from 'vitest'
import {BadgeCheck,CalendarDays,CirclePlay,Film,ListVideo,TvMinimal,FolderHeart,GalleryVerticalEnd,History,House,MicVocal,RadioTower,Server,SkipForward,Sparkles,Star,Tags} from 'lucide-vue-next'
import {sidebarRootIcons,sidebarCategoryIcon,sidebarHomeIcon,sidebarSourceIcon} from '@/features/files/sidebarIcons'
it('uses consistent semantic icons for the same categories in Home and Library',()=>{
 expect(sidebarRootIcons.home).toBe(House)
 for(const [id,route,icon] of [['local:daily','daily',Sparkles],['local:ratings','movies/ratings',Star],['local:years','movies/years',CalendarDays],['local:genres','movies/genres',Tags],['custom-series','series',GalleryVerticalEnd]] as const){
  expect(sidebarHomeIcon(id)).toBe(icon)
  expect(sidebarCategoryIcon(route)).toBe(icon)
 }
 expect(sidebarHomeIcon('local:ratings:group:rating:top30')).toBe(Star)
})
it('distinguishes server activity, metadata and source entries',()=>{
 expect(sidebarHomeIcon('server:a:recent')).toBe(History)
 expect(sidebarHomeIcon('account-id:latest')).toBe(History)
 expect(sidebarHomeIcon('account-id:movies')).toBe(Film)
 expect(sidebarHomeIcon('account-id:shows')).toBe(TvMinimal)
 expect(sidebarHomeIcon('account-id:collections')).toBe(GalleryVerticalEnd)
 expect(sidebarHomeIcon('account-id:playlists')).toBe(ListVideo)
 expect(sidebarHomeIcon('server:a:next')).toBe(SkipForward)
 expect(sidebarHomeIcon('server:a:resume')).toBe(CirclePlay)
 expect(sidebarCategoryIcon('movies/certification')).toBe(BadgeCheck)
 expect(sidebarCategoryIcon('tv/networks')).toBe(RadioTower)
 expect(sidebarCategoryIcon('movies/concerts')).toBe(MicVocal)
 expect(sidebarSourceIcon('mediaServer')).toBe(Server)
 expect(sidebarSourceIcon('favorite')).toBe(FolderHeart)
})
