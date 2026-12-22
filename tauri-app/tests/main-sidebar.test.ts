import { expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import MainSidebarNav from '@/features/files/MainSidebarNav.vue'
import {useLibraryNavigation} from '@/stores/libraryNavigation'
import useHome from '@/stores/unifiedHomePreferences'
it('keeps Home and Resource Library as two selectable sibling roots, and sources below Resource Library', async () => {
  const wrapper = mount(MainSidebarNav, { props: { collapsed: false, selectedKey: 'library', entries: [{ id: 'local-a', sourceId: 'a', kind: 'localFolder', title: 'testVideo' }] }, global: { plugins: [createPinia()] } })
  const roots = wrapper.get('nav').element.children
  expect(Array.from(roots).map(root => root.getAttribute('data-sidebar-root'))).toEqual(['home', 'files'])
  expect(wrapper.findAll('.group-header > .group-heading').map(item => item.text())).toEqual(['主屏幕', '资源库'])
  expect(wrapper.find('[data-sidebar-root="acquisition"]').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('获取任务')
  expect(wrapper.text()).not.toContain('追剧巡检')
  expect(wrapper.text()).not.toContain('获取通知')
  expect(wrapper.find('h2').exists()).toBe(false)
  expect(wrapper.get('[data-sidebar-root="files"] .nav-children').text()).toContain('testVideo')
  await wrapper.get('[data-sidebar-root="files"] .group-heading').trigger('click')
  expect(wrapper.emitted('select')?.[0]).toEqual(['files'])
  await wrapper.get('[data-sidebar-root="files"] [data-testid="sidebar-resource-media"]').trigger('click')
  expect(wrapper.emitted('select')?.at(-1)).toEqual(['library'])
  await wrapper.get('[data-sidebar-root="files"] [aria-expanded]').trigger('click')
  expect(wrapper.get('[data-sidebar-root="files"] .group-toggle').attributes('aria-expanded')).toBe('false')
  expect(wrapper.get('[data-sidebar-root="files"] .nav-children').attributes('style')).toContain('display: none')
  expect(wrapper.get('[data-sidebar-root="files"]').text()).toContain('testVideo')
  await wrapper.setProps({ collapsed: true })
  expect(wrapper.findAll('.group-header > .group-heading')).toHaveLength(2)
  expect(wrapper.get('.electron-library-sidebar').classes()).toContain('collapsed')
})

it('highlights active Home menu item cleanly', async () => {
 const wrapper=mount(MainSidebarNav,{props:{collapsed:false,selectedKey:'home',selectedRoute:'daily',entries:[]},global:{plugins:[createPinia()]}})
 const home=wrapper.get('[data-sidebar-root="home"] .nav-children')
 expect(home.findAll('.selected').map(row=>row.text())).toEqual(['每日精选'])
 wrapper.unmount()
})

it.each([
 ['所有电影','movies/all'],
 ['所有电视剧','tv/all'],
 ['按类型','movies/genres'],
 ['按评价','movies/ratings'],
 ['按发行日期','movies/years'],
 ['系列','series'],
 ['播放列表','playlist']
])('keeps Home ownership when opening %s and leaves Library unselected',async(title,route)=>{
 const wrapper=mount(MainSidebarNav,{props:{collapsed:false,selectedKey:'home',entries:[]},global:{plugins:[createPinia()]}})
 const home=wrapper.get('[data-sidebar-root="home"] .nav-children')
 await home.findAll('button').find(row=>row.text()===title)!.trigger('click')
 expect(wrapper.emitted('catalog')?.at(-1)).toEqual([route,'home'])
 await wrapper.setProps({selectedRoute:route})
 expect(home.findAll('.selected').map(row=>row.text())).toEqual([title])
 expect(wrapper.findAll('[data-sidebar-root="library"] .selected')).toHaveLength(0)
 wrapper.unmount()
})

it('keeps an independently placed child category in Home when its parent is hidden',async()=>{
 const pinia=createPinia()
 const navigation=useLibraryNavigation(pinia)
 navigation.setItems([{id:'local:genres',title:'按类型',sourceId:'local',available:true},{id:'local:genres:group:Drama',title:'剧情',sourceId:'local',available:true,child:true,optIn:true}])
 useHome(pinia).$patch({hidden:['local:genres'],order:['local:genres:group:Drama']})
 const wrapper=mount(MainSidebarNav,{props:{collapsed:false,selectedKey:'home',entries:[]},global:{plugins:[pinia]}})
 expect(wrapper.get('[data-sidebar-root="home"]').text()).not.toContain('按类型')
 await wrapper.findAll('[data-sidebar-root="home"] .nav-children button').find(row=>row.text()==='剧情')!.trigger('click')
 expect(wrapper.emitted('catalog')?.at(-1)).toEqual(['movies/genres/Drama','home'])
 await wrapper.setProps({selectedRoute:'movies/genres/Drama'})
 expect(wrapper.findAll('[data-sidebar-root="home"] .selected').map(row=>row.text())).toEqual(['剧情'])
 wrapper.unmount()
})

it('lists cloud drives under Resource Library and opens cloud management while hiding folder favorites when Media Library is enabled',async()=>{
 const drive={id:'drive-a',sourceId:'a',kind:'drive' as const,title:'My drive'}
 const favorite={id:'fav-a',sourceId:'a',kind:'favorite' as const,title:'Movies'}
 const wrapper=mount(MainSidebarNav,{props:{collapsed:false,selectedKey:'files',selectedRoute:'cloud-drives',selectedSourceId:drive.id,entries:[drive,favorite],cloudEntries:[drive]},global:{plugins:[createPinia()]}})
 await wrapper.get('[data-sidebar-root="files"] .nav-children button:not([data-testid])').trigger('click')
 expect(wrapper.emitted('openCloud')).toEqual([['a']])
 expect(wrapper.get('[data-sidebar-root="files"] .nav-children .selected').text()).toBe('My drive')
 expect(wrapper.get('[data-sidebar-root="files"]').text()).not.toContain('Movies')
 wrapper.unmount()
})
