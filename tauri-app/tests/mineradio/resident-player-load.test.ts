import {afterEach,expect,it,vi} from 'vitest'
import {shallowMount,flushPromises} from '@vue/test-utils'
import {createPinia,setActivePinia} from 'pinia'
import {useFileSourcesStore} from '@/stores/fileSources'
import * as mediaPorts from '@/features/media/mediaPorts'
import UserDAL from '@/features/media/electron/user/userdal'
import {DEFAULT_MINERADIO_HOTKEYS,HOTKEY_SETTINGS_KEY} from '@/features/media/electron/utils/radio/HotkeyConfig'
import Player from '@/features/media/electron/layout/PageMusic.vue'
import VisualConsole from '@/features/music/mineradio/MineradioVisualConsole.vue'
import Presets from '@/features/music/mineradio/MineradioPresets.vue'
import {DEFAULT_MUSIC_FX} from '@/features/media/electron/utils/radio/FxConfig'
import usePlayer from '@/features/media/electron/store/musicplayerstore'
import { t } from '@/features/media/electron/i18n'
import {getMineradioValue,setMineradioValue,setMineradioValues} from '@/features/media/electron/utils/radio/MineradioStorage'
import message from '@/features/media/electron/utils/message'
import { listeningSummary } from '@/features/music/mineradio/listening'
import {fetchMusicMetadata} from '@/features/media/electron/utils/musicMetadata'
import {analyzeAudioSourceBeat} from '@/features/media/electron/utils/radio/BeatAnalyzer'
vi.mock('@/features/media/electron/utils/radio/BeatAnalyzer',()=>({analyzeAudioSourceBeat:vi.fn()}))
vi.mock('@tauri-apps/api/window',()=>({getCurrentWindow:()=>({label:'main'})}))
vi.mock('@/features/media/electron/module/audioplayer/index',async()=>{const {reactive}=await import('vue');return {bindAudio:vi.fn(),ensureInit:vi.fn(),fadeTo:vi.fn(),freqs:[],effectSettings:reactive({eq:{},panner:{enabled:false,speed:0},pitchShifter:{playbackRate:1}})}})
vi.mock('@/features/media/electron/utils/musicMetadata',()=>({fetchMusicMetadata:vi.fn(async()=>null),findActiveLineIndex:()=>-1,parseLrc:()=>[]}))
vi.mock('@/features/media/electron/utils/radio/MineradioStorage',()=>({getMineradioValue:vi.fn(async()=>null),setMineradioValue:vi.fn(async()=>{}),setMineradioValues:vi.fn(async()=>{}),deleteMineradioValue:vi.fn(async()=>{})}))
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()})
function musicProgressMouseDown(x: number) {
 const bar = document.createElement('div')
 vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 4))
 const event = new MouseEvent('mousedown', {clientX: x})
 Object.defineProperty(event, 'currentTarget', {value: bar})
 return event
}
it('commits a music scrub only to the playback session that began it', async () => {
 vi.useFakeTimers()
 vi.stubGlobal('localStorage', {getItem: () => null, setItem: () => {}, removeItem: () => {}})
 vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
 window.WebMusicAudioCapability = async () => ({available: true})
 let session = ''
 window.WebMusicAudioLoad = vi.fn(async ({sessionId}) => { session = sessionId; return {ok: true} })
 window.WebMusicAudioStatus = async () => ({ok: true, sessionId: session, status: {paused: true, position: 7, duration: 100}})
 const control = vi.fn(async (_input: {action: string; sessionId: string; value?: number}) => ({ok: true}))
 window.WebMusicAudioControl = control
 const pinia = createPinia()
 setActivePinia(pinia)
 const store = usePlayer()
 const track = (id: string) => ({user_id:'local', drive_id:'local', file_id:id, file_name:`${id}.wav`,
  parent_file_id:'', parent_file_name:'', encType:'', password:'', local_url:`mediafile://localhost/${id}.wav`})
 const wrapper = shallowMount(Player, {props: {embedded: true, fullPage: true, active: false}, global: {plugins: [pinia]}})
 const console = wrapper.getComponent({name: 'MusicBottomConsole'})
 const mouseDown = (x: number) => console.vm.$emit('progress-down', musicProgressMouseDown(x))
 const mouseUp = (x: number) => window.dispatchEvent(new MouseEvent('mouseup', {clientX: x}))
 const seeks = () => control.mock.calls.map(([input]) => input).filter(input => input.action === 'seek')
 try {
  await flushPromises()
  const firstTrack = track('first')
  store.loadMusic({...firstTrack, playlist: [firstTrack]})
  await flushPromises()
  const first = session
  mouseDown(20)
  mouseUp(35)
  expect(seeks()).toEqual([{action: 'seek', sessionId: first, value: 35}])

  mouseDown(80)
  const secondTrack = track('second')
  store.loadMusic({...secondTrack, playlist: [secondTrack]})
  await flushPromises()
  await vi.advanceTimersByTimeAsync(350)
  const second = session
  expect(second).not.toBe(first)
  mouseUp(85)
  expect(seeks()).toHaveLength(1)

  mouseDown(65)
  window.dispatchEvent(new Event('blur'))
  mouseUp(70)
  expect(seeks()).toHaveLength(1)

  mouseDown(20)
  mouseUp(25)
  expect(seeks().at(-1)).toEqual({action: 'seek', sessionId: second, value: 25})
  mouseDown(70)
 } finally {
  wrapper.unmount()
  vi.useRealTimers()
 }
 mouseUp(80)
 expect(seeks()).toHaveLength(2)
})
it('preserves the current song when a legacy request selects a filtered track', async () => {
 vi.stubGlobal('localStorage', {getItem: () => null, setItem: () => {}, removeItem: () => {}})
 vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
 window.WebMusicAudioCapability = async () => ({available: false})
 const load = vi.fn(async () => ({ok: true}))
 window.WebMpvEmbeddedLoad = load
 window.WebMpvEmbeddedControl = vi.fn(async () => ({ok: true}))
 window.WebMpvEmbeddedStatus = async () => ({ok: true, status: {paused: true, position: 0, duration: 20}})
 const pinia = createPinia()
 setActivePinia(pinia)
 const store = usePlayer()
 const wrapper = shallowMount(Player, {props: {embedded: true, fullPage: true, active: false}, global: {plugins: [pinia]}})
 const makeTrack = (id: string) => ({
  user_id: 'local', drive_id: 'local', file_id: id, file_name: id + '.wav',
  parent_file_id: '', parent_file_name: '', encType: '', password: '',
  local_url: 'mediafile://localhost/' + id + '.wav',
 })
 const current = makeTrack('current')
 const other = makeTrack('other')
 const blocked = {...makeTrack('blocked'), source: 'netease'}
 const currentState = () => wrapper.emitted('state-change')?.at(-1)?.[0]
 try {
  store.loadMusic({...current, playlist: [current]})
  await flushPromises()
  expect(currentState()).toMatchObject({trackKey: 'local|local|current', queueCount: 1})
  expect(load).toHaveBeenCalledOnce()
  // Simulate a legacy caller that bypassed the store's loadMusic validation.
  store.pendingLoad = {...blocked, playlist: [other, blocked]}
  store.loadSeq++
  await flushPromises()
  expect(currentState()).toMatchObject({trackKey: 'local|local|current', queueCount: 1})
  expect(load).toHaveBeenCalledOnce()
 } finally {
  wrapper.unmount()
 }
})
it('records preset and clean-interface choices in the actual player console undo history without losing custom values',async()=>{
 const values=new Map([['pm.visualFx',JSON.stringify({...DEFAULT_MUSIC_FX,point:1.37,visualPreset:3})]])
 vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)||null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 window.WebMusicAudioCapability=async()=>({available:false})
 const pinia=createPinia();setActivePinia(pinia)
 const w=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia],stubs:{MineradioVisualConsole:false,MineradioPresets:false}}})
 try{
  await flushPromises();usePlayer().sendCommand('visual');await flushPromises()
  const console=w.getComponent(VisualConsole),before={...console.props('modelValue')}
  w.getComponent(Presets).vm.$emit('change',2);await flushPromises()
  expect(console.props('modelValue')).toMatchObject({visualPreset:2,point:1.37})
  expect(console.get('[title="撤销上一步设置"]').attributes('disabled')).toBeUndefined()
  await console.get('[title="撤销上一步设置"]').trigger('click');await flushPromises()
  expect(console.props('modelValue')).toEqual(before)
  w.getComponent(Presets).vm.$emit('fresh');await flushPromises()
  expect(console.props('modelValue').playerInterface).toBe('fresh')
  await console.get('[title="撤销上一步设置"]').trigger('click');await flushPromises()
  expect(console.props('modelValue')).toEqual(before)
 }finally{w.unmount()}
})
it('does not seek a restored server session until its native stream has opened',async()=>{
 vi.stubGlobal('localStorage',{getItem:()=>null,setItem:()=>{},removeItem:()=>{}})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 const pinia=createPinia();setActivePinia(pinia)
 useFileSourcesStore().accounts=[{id:'resume-server',providerId:'emby',name:'Emby',baseUrl:'http://127.0.0.1:8096'} as any]
 vi.spyOn(mediaPorts,'resolveMediaURL').mockResolvedValue('http://127.0.0.1/owned-stream')
 let opened=false,release!:(value:any)=>void,session=''
 window.WebMusicAudioCapability=async()=>({available:true})
 window.WebMusicAudioLoad=vi.fn(async input=>{session=input.sessionId;return {ok:true}})
 const control=vi.fn(async input=>({ok:input.action!=='seek'||opened}))
 window.WebMusicAudioControl=control
 window.WebMusicAudioStatus=vi.fn(()=>opened?Promise.resolve({ok:true,sessionId:session,status:{paused:true,position:27,duration:226}}):new Promise(resolve=>{release=resolve}))
 const w=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia]}})
 const track={user_id:'media-server:resume-server',drive_id:'media-server:resume-server',file_id:'song',file_name:'Song',media_server_id:'resume-server',media_server_item_id:'song'} as any
 try{
  usePlayer().loadMusic({...track,playlist:[track],resume:{playing:false,position:27,volume:.8,mode:'loop-list',speed:1}})
  await flushPromises()
  expect(control.mock.calls.some(([input])=>input.action==='seek')).toBe(false)
  opened=true;release({ok:true,sessionId:session,status:{paused:true,position:0,duration:226}});await flushPromises()
  expect(control.mock.calls.filter(([input])=>input.action==='seek').map(([input])=>input.value)).toEqual([27])
  expect(w.text()).not.toContain(t('music.playbackUnavailable'))
 }finally{w.unmount()}
})
it('preserves a selected local song identity when requesting supplementary playback metadata',async()=>{
 vi.stubGlobal('localStorage',{getItem:()=>null,setItem:()=>{},removeItem:()=>{}})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 window.WebMpvEmbeddedLoad=vi.fn(async()=>({ok:true}));window.WebMpvEmbeddedControl=vi.fn(async()=>({ok:true}))
 window.WebMusicAudioCapability=async()=>({available:false})
 window.WebMpvEmbeddedStatus=async()=>({ok:true,status:{paused:true,position:0,duration:238}})
 const pinia=createPinia();setActivePinia(pinia);const store=usePlayer()
 const w=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia]}})
 const track={user_id:'local',drive_id:'local',file_id:'identity',file_name:'想你就写信 (Live) - 甲&乙.flac',title:'想你就写信 (Live)',artist:'甲&乙',metadata_source:'filename',local_url:'mediafile://localhost/identity.flac'} as any
 try{
  store.loadMusic({...track,playlist:[track],resume:{playing:false,position:0,volume:.8,mode:'loop-list',speed:1}});await flushPromises()
  expect(fetchMusicMetadata).toHaveBeenLastCalledWith(expect.objectContaining({titleHint:track.title,artistHint:track.artist,preserveHints:true}))
 }finally{w.unmount()}
})
it('offers retry for a stalled window restore and keeps the paused checkpoint', async () => {
 vi.useFakeTimers()
 vi.stubGlobal('localStorage', {getItem: () => null, setItem: () => {}, removeItem: () => {}})
 vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
 const pinia = createPinia()
 setActivePinia(pinia)
 let session = ''
 window.WebMusicAudioCapability = async () => ({available: true})
 const load = vi.fn(async input => {
  session = input.sessionId
  return {ok: true}
 })
 window.WebMusicAudioLoad = load
 const control = vi.fn(async (_input: {action: string; value?: number}) => ({ok: true}))
 window.WebMusicAudioControl = control
 let report!: (value: any) => void
 let ended = false
 window.WebMusicAudioStatus = vi.fn()
  .mockImplementationOnce(() => new Promise(resolve => { report = resolve }))
  .mockImplementation(async () => ({ok: true, sessionId: session, status: {paused: true, position: 27, duration: 90, ended}}))
 const wrapper = shallowMount(Player, {props: {embedded: true, fullPage: true, active: false}, global: {plugins: [pinia]}})
 const track = {
  user_id: 'local', drive_id: 'local', file_id: 'restore', parent_file_id: '',
  parent_file_name: '', file_name: 'restore.wav', encType: '', password: '',
  local_url: 'mediafile://localhost/restore.wav',
 }
 const resume = {playing: false, position: 27, volume: .8, mode: 'loop-list', speed: 1}
 try {
  const page = {...track, playlist: [track], resume}
  usePlayer().loadMusic(page)
  await flushPromises()
  const previousSession = session
  await vi.advanceTimersByTimeAsync(15000)
  const console = wrapper.getComponent({name: 'MusicBottomConsole'})
  expect(console.props()).toMatchObject({loading: false, errMsg: t('music.playbackUnavailable')})
  expect(control.mock.calls.some(([input]) => input.action === 'seek')).toBe(false)
  console.vm.$emit('retry')
  await flushPromises()
  expect(load).toHaveBeenCalledTimes(2)
  expect(session).not.toBe(previousSession)
  expect(control.mock.calls.filter(([input]) => input.action === 'seek').map(([input]) => input.value)).toEqual([27])
  expect(control.mock.calls.some(([input]) => input.action === 'play')).toBe(false)
  report({ok: true, sessionId: previousSession, status: {duration: 90}})
  await flushPromises()
  expect(control.mock.calls.filter(([input]) => input.action === 'seek')).toHaveLength(1)
  ended = true
  await vi.advanceTimersByTimeAsync(300)
  expect(load).toHaveBeenCalledTimes(2)
 } finally {
  wrapper.unmount()
  vi.useRealTimers()
 }
})
it('runs beat analysis from the native source without an HTML audio URL and rejects a result after switching tracks',async()=>{
 const values=new Map<string,string>()
 vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)||null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 window.WebMpvEmbeddedLoad=vi.fn(async()=>({ok:true}));window.WebMpvEmbeddedControl=vi.fn(async()=>({ok:true}))
 window.WebMusicAudioCapability=async()=>({available:false})
 window.WebMpvEmbeddedStatus=async()=>({ok:true,status:{paused:true,position:0,duration:20}})
 const pinia=createPinia();setActivePinia(pinia);const store=usePlayer()
 const wrapper=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia],stubs:{MineradioVisualConsole:{template:'<div><slot name="help"/></div>'}}}})
 let finish!:(value:any)=>void
 vi.mocked(analyzeAudioSourceBeat).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
 const track=(name:string)=>({user_id:'local',drive_id:'local',file_id:name,file_name:name+'.wav',local_url:'mediafile://localhost/'+name+'.wav'}) as any
 const first=track('beat-first'),second=track('beat-second')
 try{
  store.loadMusic({...first,playlist:[first],resume:{playing:false,position:0,volume:.8,mode:'loop-list',speed:1}});await flushPromises()
  expect(wrapper.get('audio').attributes('src')).toBeUndefined()
  await wrapper.findAll('button').find(b=>b.text()===t('music.beatAnalyze'))!.trigger('click')
  wrapper.getComponent({name:'MineradioBeatDialog'}).vm.$emit('start','mr');await flushPromises()
  expect(analyzeAudioSourceBeat).toHaveBeenCalledWith({url:first.local_url,headers:{}},expect.objectContaining({file_id:first.file_id}),'mr',20,expect.any(AbortSignal))
  const signal=vi.mocked(analyzeAudioSourceBeat).mock.calls.at(-1)![4]!
  store.loadMusic({...second,playlist:[second],resume:{playing:false,position:0,volume:.8,mode:'loop-list',speed:1}});await flushPromises()
  expect(signal.aborted).toBe(true)
  finish({mode:'mr',duration:20,bpm:120,peaks:2,peakTimes:[1,2],updatedAt:1,cacheHit:false});await flushPromises()
  expect(wrapper.getComponent({name:'MusicImmersiveStage'}).props('beatMap')).toBeNull()
 }finally{wrapper.unmount()}
})
it('cancels the owner analysis, rejects its late result and keeps failures inside the dialog',async()=>{
 const values=new Map<string,string>()
 vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)||null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 const toast=vi.spyOn(message,'error')
 window.WebMpvEmbeddedLoad=vi.fn(async()=>({ok:true}));window.WebMpvEmbeddedControl=vi.fn(async()=>({ok:true}))
 window.WebMusicAudioCapability=async()=>({available:false})
 window.WebMpvEmbeddedStatus=async()=>({ok:true,status:{paused:true,position:0,duration:20}})
 const pinia=createPinia();setActivePinia(pinia);const store=usePlayer()
 const w=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia],stubs:{MineradioVisualConsole:{template:'<div><slot name="help"/></div>'}}}})
 const track={user_id:'local',drive_id:'local',file_id:'cancel-beat',file_name:'cancel.wav',local_url:'mediafile://localhost/cancel.wav'} as any
 let finish!:(value:any)=>void
 vi.mocked(analyzeAudioSourceBeat).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
 try{
  store.loadMusic({...track,playlist:[track],resume:{playing:false,position:0,volume:.8,mode:'loop-list',speed:1}});await flushPromises()
  await w.findAll('button').find(b=>b.text()===t('music.beatAnalyze'))!.trigger('click')
  const dialog=()=>w.getComponent({name:'MineradioBeatDialog'})
  dialog().vm.$emit('start','dj');await flushPromises()
  const signal=vi.mocked(analyzeAudioSourceBeat).mock.calls.at(-1)![4]!
  expect(dialog().props('analyzing')).toBe(true)
  dialog().vm.$emit('cancel');await flushPromises()
  expect(signal.aborted).toBe(true);expect(dialog().props('analyzing')).toBe(false)
  expect(dialog().props('status')).toBe(t('music.beatCancelled'))
  finish({mode:'dj',bpm:155,peaks:2,peakTimes:[1,2],duration:20,updatedAt:1});await flushPromises()
  expect(w.getComponent({name:'MusicImmersiveStage'}).props('beatMap')).toBeNull()
  vi.mocked(analyzeAudioSourceBeat).mockRejectedValueOnce(new Error('private raw provider error'))
  dialog().vm.$emit('start','mr');await flushPromises()
  expect(dialog().props('failed')).toBe(true)
  expect(dialog().props('status')).toBe(t('music.beatAnalysisFailed'))
  expect(toast).not.toHaveBeenCalled()
  vi.useFakeTimers()
  vi.mocked(analyzeAudioSourceBeat).mockImplementationOnce(()=>new Promise(()=>{}))
  dialog().vm.$emit('start','mr');await flushPromises()
  const timeoutSignal=vi.mocked(analyzeAudioSourceBeat).mock.calls.at(-1)![4]!
  await vi.advanceTimersByTimeAsync(75001);await flushPromises()
  expect(timeoutSignal.aborted).toBe(true)
  expect(dialog().props('analyzing')).toBe(false)
  expect(dialog().props('failed')).toBe(true)
  expect(dialog().props('status')).toBe(t('music.beatAnalysisTimeout',{seconds:75}))
  expect(toast).not.toHaveBeenCalled()
 }finally{w.unmount();vi.useRealTimers()}
})
it('keeps custom lyric drafts open until durable save and rejects old-track reads',async()=>{
 const values=new Map<string,string>()
 vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)||null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 window.WebMpvEmbeddedLoad=vi.fn(async()=>({ok:true}));window.WebMpvEmbeddedControl=vi.fn(async()=>({ok:true}))
 window.WebMusicAudioCapability=async()=>({available:false})
 window.WebMpvEmbeddedStatus=async()=>({ok:true,status:{paused:true,position:0,duration:20}})
 const pinia=createPinia();setActivePinia(pinia);const store=usePlayer()
 const w=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia],stubs:{MineradioVisualConsole:{name:'MineradioVisualConsole',props:['modelValue','visible'],template:'<div><slot name="lyric-display"/></div>'}}}})
 const track=(id:string)=>({user_id:'local',drive_id:'local',file_id:id,file_name:id+'.wav',local_url:'mediafile://localhost/'+id+'.wav'}) as any
 const a=track('lyrics-A'),b=track('lyrics-B')
 try{
  store.loadMusic({...a,playlist:[a],resume:{playing:false,position:0,volume:.8,mode:'loop-list',speed:1}});await flushPromises()
  const editor=()=>w.getComponent({name:'CustomLyricModal'})
  await w.findAll('button').find(button=>button.text()===t('music.custom'))!.trigger('click');await flushPromises()
  let fail!:(error:Error)=>void
  vi.mocked(setMineradioValues).mockImplementationOnce(()=>new Promise((_,reject)=>{fail=reject}))
  editor().vm.$emit('save','[00:01.00] New draft');await flushPromises()
  expect(editor().props('busy')).toBe(true);expect(editor().props('visible')).toBe(true)
  expect(w.getComponent({name:'MusicImmersiveStage'}).props('showLyrics')).toBe(false)
  fail(new Error('private disk error'));await flushPromises()
  expect(editor().props('visible')).toBe(true);expect(editor().props('error')).toBe(t('music.lyricEditorSaveFailed'))
  vi.mocked(setMineradioValues).mockResolvedValue(undefined)
  editor().vm.$emit('save','[00:01.00] New draft');await flushPromises()
  expect(editor().props('visible')).toBe(false)
  expect(w.getComponent({name:'MusicImmersiveStage'}).props('showLyrics')).toBe(true)
  let preference='custom'
  vi.mocked(getMineradioValue).mockImplementation(async key=>key==='pm.customLyric.local|local|lyrics-A'?{text:'[00:01.00] Saved A'}:key.startsWith('pm.lyricSource.')?preference as any:null)
  vi.mocked(setMineradioValue).mockImplementation(async(key,value)=>{if(key.startsWith('pm.lyricSource.'))preference=String(value)})
  await w.findAll('button').find(button=>button.text()===t('music.originalLyric'))!.trigger('click');await flushPromises()
  expect(preference).toBe('original')
  expect(w.getComponent({name:'MineradioVisualConsole'}).props('modelValue').lyricSourceMode).toBe('original')
  await w.findAll('button').find(button=>button.text()===t('music.custom'))!.trigger('click');await flushPromises()
  expect(preference).toBe('custom');expect(editor().props('initialText')).toBe('[00:01.00] Saved A')
  expect(w.getComponent({name:'MineradioVisualConsole'}).props('modelValue').lyricSourceMode).toBe('custom')
  editor().vm.$emit('close');await flushPromises()
  w.getComponent({name:'MusicBottomConsole'}).vm.$emit('toggle-lyrics');await flushPromises()
  let read!:(value:any)=>void
  vi.mocked(getMineradioValue).mockImplementation(async key=>key==='pm.customLyric.local|local|lyrics-A'?await new Promise(resolve=>{read=resolve}):null)
  store.loadMusic({...a,playlist:[a]});await flushPromises()
  store.loadMusic({...b,playlist:[b]});await flushPromises()
  read({text:'[00:01.00] Late A'});await flushPromises()
  expect(w.getComponent({name:'MusicImmersiveStage'}).props('title')).toBe('lyrics-B')
  expect(w.getComponent({name:'MusicImmersiveStage'}).props('showLyrics')).toBe(false)
 }finally{w.unmount();vi.mocked(getMineradioValue).mockResolvedValue(null);vi.mocked(setMineradioValues).mockResolvedValue(undefined);vi.mocked(setMineradioValue).mockResolvedValue(undefined)}
})
it('loads library selections into the already mounted full-page owner, including a second selection',async()=>{
 const values=new Map<string,string>()
 vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)||null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 const load=vi.fn(async()=>({ok:true})),control=vi.fn(async()=>({ok:true}))
 window.WebMpvEmbeddedLoad=load;window.WebMpvEmbeddedControl=control
 window.WebMusicAudioCapability=async()=>({available:false})
 window.WebMpvEmbeddedStatus=async()=>({ok:true,status:{paused:true,position:0,duration:20}})
 const pinia=createPinia();setActivePinia(pinia)
 const store=usePlayer()
 const wrapper=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia]}})
 try{
  await flushPromises()
  expect(load).not.toHaveBeenCalled()
  for(const name of ['first','second']){
   const track={user_id:'local',drive_id:'local',file_id:name,file_name:name+'.wav',local_url:'mediafile://localhost/'+name+'.wav'} as any
   store.loadMusic({...track,playlist:[track],resume:{playing:false,position:0,volume:.8,mode:'loop-list',speed:1}})
   await flushPromises()
   expect(load).toHaveBeenLastCalledWith(expect.objectContaining({url:track.local_url,audioOnly:true}))
  }
  expect(load).toHaveBeenCalledTimes(2)
  const console = wrapper.getComponent({ name: 'MusicBottomConsole' })
  console.vm.$emit('lyric-offset', .1); await flushPromises()
  expect(console.props('lyricOffset')).toBe(.1)
  expect([...values.values()]).toContain('0.1')
  console.vm.$emit('reset-lyric-offset'); await flushPromises()
  expect(console.props('lyricOffset')).toBe(0)
  store.sendCommand('lyric-offset', -.1); await flushPromises()
  expect(wrapper.emitted('state-change')?.at(-1)?.[0]).toMatchObject({ lyricOffset: -.1 })
  store.sendCommand('reset-lyric-offset'); await flushPromises()
  expect(wrapper.emitted('state-change')?.at(-1)?.[0]).toMatchObject({ lyricOffset: 0 })
  store.sendCommand('lyric-presentation',1);await flushPromises()
  expect(wrapper.emitted('state-change')?.at(-1)?.[0]).toMatchObject({lyricPresentation:'flowing',showLyrics:true})
  store.sendCommand('lyric-presentation',0);await flushPromises()
  expect(wrapper.emitted('state-change')?.at(-1)?.[0]).toMatchObject({lyricPresentation:'standard',showLyrics:true})
  console.vm.$emit('detail','song');await flushPromises()
  expect(wrapper.getComponent({name:'MineradioDetails'}).props('heading')).toBe(t('music.trackDetails'))
  expect(wrapper.getComponent({name:'MineradioDetails'}).props('status')).toBeUndefined()
  expect(wrapper.getComponent({name:'MineradioDetails'}).props('rows')).toContainEqual({label:t('music.source'),value:t('music.detail.source.local')})
  wrapper.getComponent({name:'MineradioDetails'}).vm.$emit('close');await flushPromises()
  console.vm.$emit('detail','album');await flushPromises()
  expect(wrapper.getComponent({name:'MineradioDetails'}).props('heading')).toBe(t('music.albumDetails'))
  await wrapper.setProps({active:true})
  const modal=document.createElement('div'),button=document.createElement('button');modal.className='mineradio-detail';modal.append(button);document.body.append(modal)
  const before=control.mock.calls.length
  try { button.dispatchEvent(new KeyboardEvent('keydown',{key:' ',code:'Space',bubbles:true,cancelable:true}));await flushPromises();expect(control.mock.calls.length).toBe(before) }
  finally { modal.remove() }
 }finally{wrapper.unmount()}
})
it('replaces the actual owner queue with a selected collection and plays its clicked row before the next song',async()=>{
 const values=new Map<string,string>()
 vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)||null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 const load=vi.fn(async()=>({ok:true}))
 window.WebMpvEmbeddedLoad=load;window.WebMpvEmbeddedControl=vi.fn(async()=>({ok:true}))
 window.WebMusicAudioCapability=async()=>({available:false})
 window.WebMpvEmbeddedStatus=async()=>({ok:true,status:{paused:true,position:0,duration:20}})
 const pinia=createPinia();setActivePinia(pinia)
 const store=usePlayer(),w=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia]}})
 const track=(id:string)=>({user_id:'local',drive_id:'local',file_id:id,file_name:id+'.wav',local_url:'mediafile://localhost/'+id+'.wav'}) as any
 const old=track('old'),a=track('a'),b=track('b')
 try{
  await flushPromises();store.loadMusic({...old,playlist:[old]});await flushPromises()
  w.getComponent({name:'MusicQueuePanel'}).vm.$emit('play-collection',[a,b],b);await flushPromises()
  expect(load).toHaveBeenLastCalledWith(expect.objectContaining({url:b.local_url}))
  store.sendCommand('next');await flushPromises()
  expect(load).toHaveBeenLastCalledWith(expect.objectContaining({url:a.local_url}))
  const next=(w.emitted('state-change')!.at(-1)![0] as any).nextQueued
  expect(next).toMatchObject({index:1,key:'local|local|b'})
  expect(Object.keys(next)).not.toContain('local_url')
  store.playQueuedTrack(next.index,next.key);await flushPromises()
  expect(load).toHaveBeenLastCalledWith(expect.objectContaining({url:b.local_url}))
  store.loadMusic({...old,playlist:[old]});await flushPromises()
  const count=load.mock.calls.length
  store.playQueuedTrack(next.index,next.key);await flushPromises()
  expect(load).toHaveBeenCalledTimes(count)
  expect(w.getComponent({name:'MusicBottomConsole'}).props('errMsg')).toBe(t('music.home.queueChanged'))
 }finally{w.unmount()}
})

it('records advancing native owner status while keeping paused time out of listening totals',async()=>{
 vi.useFakeTimers();const started=new Date(2026,10,15,12).getTime();vi.setSystemTime(started)
 const values=new Map<string,string>([['pm.fadeInMs','0'],['pm.fadeOutMs','0']])
 const storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value)},removeItem:(key:string)=>{values.delete(key)}}
 vi.stubGlobal('localStorage',storage);vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 let paused=false,hold=0
 window.WebMpvEmbeddedLoad=vi.fn(async()=>({ok:true}));window.WebMpvEmbeddedControl=vi.fn(async()=>({ok:true}));window.WebMusicAudioCapability=async()=>({available:false})
 window.WebMpvEmbeddedStatus=async()=>({ok:true,status:{playing:!paused,paused,position:paused?hold:(Date.now()-started)/1000,duration:20}})
 const pinia=createPinia();setActivePinia(pinia);const store=usePlayer()
 const w=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia]}})
 try{
  await flushPromises();const track={user_id:'local',drive_id:'local',file_id:'heard',file_name:'heard.wav',local_url:'mediafile://localhost/heard.wav',artist:'Artist'} as any
  store.loadMusic({...track,playlist:[track]});await flushPromises()
  await vi.advanceTimersByTimeAsync(10000);await flushPromises()
  expect(listeningSummary(storage,Date.now())).toMatchObject({songCount:1,topArtist:'Artist'})
  const heard=listeningSummary(storage,Date.now()).listenMs;expect(heard).toBeGreaterThanOrEqual(9500);expect(heard).toBeLessThanOrEqual(10000)
  hold=10;paused=true;await vi.advanceTimersByTimeAsync(5000);await flushPromises()
  expect(listeningSummary(storage,Date.now()).listenMs).toBe(heard)
 }finally{w.unmount();vi.useRealTimers()}
})

it('routes registered native-folder songs directly through their grant without hydrating a cloud account',async()=>{
 const values=new Map<string,string>()
 vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)||null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 const resolve=vi.spyOn(mediaPorts,'resolveMediaURL').mockResolvedValue('http://mediafile.localhost/folder-grant')
 const account=vi.spyOn(UserDAL,'GetUserTokenFromDB')
 window.WebMpvEmbeddedLoad=vi.fn(async()=>({ok:true}));window.WebMpvEmbeddedControl=vi.fn(async()=>({ok:true}))
 window.WebMusicAudioCapability=async()=>({available:false});window.WebMpvEmbeddedStatus=async()=>({ok:true,status:{paused:true,position:0,duration:20}})
 const pinia=createPinia();setActivePinia(pinia);const store=usePlayer()
 useFileSourcesStore().replaceSnapshot({localFolders:[{id:'folder-root',name:'Owned local folder'}],drives:[],mediaServers:[],hasDirectURLs:false})
 const w=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia]}})
 try{
  const track={user_id:'folder-root',drive_id:'folder-root',file_id:'nested/song.wav',file_name:'song.wav'} as any
  store.loadMusic({...track,playlist:[track],resume:{playing:false,position:0,volume:.8,mode:'loop-list',speed:1}});await flushPromises()
  expect(resolve).toHaveBeenCalledWith('folder-root','nested/song.wav')
  expect(account).not.toHaveBeenCalled()
  expect(window.WebMpvEmbeddedLoad).toHaveBeenCalled()
 }finally{w.unmount()}
})

it('records hotkeys only after activation, supports cancel/clear and retains bindings when saving fails',async()=>{
 const values=new Map<string,string>();let fail=false
 const storage={getItem:(key:string)=>values.get(key)||null,setItem:(key:string,value:string)=>{if(fail&&key===HOTKEY_SETTINGS_KEY)throw Error('disk unavailable');values.set(key,value)},removeItem:(key:string)=>values.delete(key)}
 vi.stubGlobal('localStorage',storage);vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 const pinia=createPinia();setActivePinia(pinia)
 const w=shallowMount(Player,{attachTo:document.body,props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia],stubs:{MineradioVisualConsole:{template:'<div><slot name="help"/></div>'}}}})
 try{
  await flushPromises();await w.findAll('button').find(b=>b.text()===t('music.hotkeys'))!.trigger('click');await flushPromises()
  const binding=()=>w.findAll('.hotkey-capture')[0]
  expect(w.get('[role="dialog"]').attributes('aria-modal')).toBe('true')
  await binding().trigger('keydown',{key:'Tab'})
  expect(binding().text()).toBe('Space');expect(values.has('pm.hotkeys')).toBe(false);expect(w.get('[role="dialog"]').element.contains(document.activeElement)).toBe(true)
  await binding().trigger('click');await binding().trigger('keydown',{key:'Control',ctrlKey:true})
  expect(binding().attributes('aria-pressed')).toBe('true');expect(values.has('pm.hotkeys')).toBe(false)
  await binding().trigger('keydown',{key:'Escape'});expect(binding().attributes('aria-pressed')).toBe('false');expect(w.find('[role="dialog"]').exists()).toBe(true)
  await binding().trigger('click');await binding().trigger('keydown',{key:'F9'});expect(binding().text()).toBe('F9')
  expect(JSON.parse(values.get(HOTKEY_SETTINGS_KEY)!).local.toggle).toBe('F9')
  await binding().trigger('click');await binding().trigger('keydown',{key:'Delete'});expect(JSON.parse(values.get(HOTKEY_SETTINGS_KEY)!).local.toggle).toBe('')
  fail=true;await binding().trigger('click');await binding().trigger('keydown',{key:'F8'})
  expect(binding().attributes('aria-pressed')).toBe('true');expect(w.get('[role="status"]').text()).toBe(t('music.hotkeySaveFailed'));expect(w.get('[role="status"]').text()).not.toContain('disk unavailable');expect(t('music.hotkeySaveFailed')).not.toBe('music.hotkeySaveFailed')
  expect(JSON.parse(values.get(HOTKEY_SETTINGS_KEY)!).local.toggle).toBe('')
  await binding().trigger('keydown',{key:'Escape'});expect(w.find('[role="dialog"]').exists()).toBe(true)
  await w.get('[role="dialog"]').trigger('keydown',{key:'Escape'});expect(w.find('[role="dialog"]').exists()).toBe(false)
 }finally{w.unmount()}
})

it('allows seeking past hidden mounted modals and still blocks visible modal input',async()=>{
 const values=new Map<string,string>([['pm.hotkeys',JSON.stringify(DEFAULT_MINERADIO_HOTKEYS)]]);vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)||null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 const control=vi.fn(async()=>({ok:true}));window.WebMpvEmbeddedControl=control;window.WebMpvEmbeddedLoad=vi.fn(async()=>({ok:true}))
 window.WebMusicAudioCapability=async()=>({available:false});window.WebMpvEmbeddedStatus=async()=>({ok:true,status:{paused:true,position:42,duration:120}})
 const pinia=createPinia();setActivePinia(pinia);const player=usePlayer()
 const w=shallowMount(Player,{props:{embedded:true,fullPage:true,active:true},global:{plugins:[pinia]}})
 const host=document.createElement('div');host.style.display='none';const modal=document.createElement('div');modal.className='arco-modal-container';modal.setAttribute('role','dialog');host.append(modal);document.body.append(host)
 try{
  const track={user_id:'local',drive_id:'local',file_id:'seek',file_name:'seek.wav',local_url:'mediafile://localhost/seek.wav'} as any
  player.loadMusic({...track,playlist:[track],resume:{playing:false,position:42,volume:.8,mode:'loop-list',speed:1}});await flushPromises()
  control.mockClear();document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',code:'ArrowRight',bubbles:true,cancelable:true}));await flushPromises()
  expect(control).toHaveBeenCalledWith(expect.objectContaining({action:'seek',value:47}))
  control.mockClear();host.style.display='block';document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',code:'ArrowRight',bubbles:true,cancelable:true}));await flushPromises()
  expect(control).not.toHaveBeenCalledWith(expect.objectContaining({action:'seek'}))
 }finally{host.remove();w.unmount()}
})

it('edits global bindings independently, restores one default and registers canonical accelerators',async()=>{
 const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)||null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 const configure=vi.fn(async(bindings:any[])=>({registered:bindings.map(binding=>binding.accelerator),failed:[]}));window.WebConfigureGlobalHotkeys=configure
 const pinia=createPinia();setActivePinia(pinia)
 const w=shallowMount(Player,{attachTo:document.body,props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia],stubs:{MineradioVisualConsole:{template:'<div><slot name="help"/></div>'}}}})
 try{
  await flushPromises();await w.findAll('button').find(button=>button.text()===t('music.hotkeys'))!.trigger('click');await flushPromises()
  const binding=()=>w.findAll('.hotkey-capture')[0]
  expect(binding().text()).toBe('Space')
  await w.get('[role="tab"][aria-selected="false"]').trigger('click')
  expect(binding().text()).toBe('Ctrl+Alt+Space')
  await binding().trigger('click');await binding().trigger('keydown',{key:'j',code:'KeyJ',ctrlKey:true,altKey:true});await flushPromises()
  let saved=JSON.parse(values.get(HOTKEY_SETTINGS_KEY)!);expect(saved.global.toggle).toBe('Ctrl+Alt+J');expect(saved.local.toggle).toBe('Space')
  await w.get('.hotkey-global-state button').trigger('click');await flushPromises()
  expect(configure).toHaveBeenLastCalledWith(expect.arrayContaining([expect.objectContaining({action:'toggle',accelerator:'Control+Alt+J',enabled:true}),expect.objectContaining({action:'fullscreen',accelerator:'Control+Alt+F'}),expect.objectContaining({action:'desktopLyrics',accelerator:'Control+Alt+L'})]))
  expect(w.findAll('.hotkey-status')[0].text()).toBe(t('music.hotkeyRegistered'))
  await w.findAll('.hotkey-reset')[0].trigger('click');await flushPromises()
  saved=JSON.parse(values.get(HOTKEY_SETTINGS_KEY)!);expect(saved.global.toggle).toBe('Ctrl+Alt+Space');expect(saved.global.prev).toBe('Ctrl+Alt+ArrowLeft');expect(saved.local.toggle).toBe('Space')
  await w.get('[role="tab"][aria-selected="false"]').trigger('click');expect(binding().text()).toBe('Space')
 }finally{w.unmount();delete window.WebConfigureGlobalHotkeys}
})

it('keeps unsupported saved hotkeys read-only and enables editing only after a successful retry',async()=>{
 const future='{"version":9,"local":{},"global":{}}';const values=new Map([[HOTKEY_SETTINGS_KEY,future]])
 vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 const pinia=createPinia();setActivePinia(pinia)
 const w=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia],stubs:{MineradioVisualConsole:{template:'<div><slot name="help"/></div>'}}}})
 try{
  await flushPromises();await w.findAll('button').find(button=>button.text()===t('music.hotkeys'))!.trigger('click');await flushPromises()
  expect(w.get('[role="status"]').text()).toContain(t('music.hotkeyReadFailed'))
  expect(w.findAll('.hotkey-capture').every(button=>button.attributes('disabled')!==undefined)).toBe(true)
  expect(values.get(HOTKEY_SETTINGS_KEY)).toBe(future)
  values.delete(HOTKEY_SETTINGS_KEY);await w.findAll('button').find(button=>button.text()===t('music.hotkeyRetry'))!.trigger('click');await flushPromises()
  expect(w.findAll('.hotkey-capture').every(button=>button.attributes('disabled')===undefined)).toBe(true)
  expect(values.has(HOTKEY_SETTINGS_KEY)).toBe(false)
 }finally{w.unmount()}
})

it('keeps failed playback inside the player and retries the same owned source without exposing provider details',async()=>{
 const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 const toast=vi.spyOn(message,'error')
 const load=vi.fn().mockResolvedValueOnce({ok:false,error:'provider 400 https://private.invalid/audio?token=private'}).mockResolvedValue({ok:true})
 window.WebMpvEmbeddedLoad=load;window.WebMpvEmbeddedControl=vi.fn(async()=>({ok:true}));window.WebMusicAudioCapability=async()=>({available:false})
 window.WebMpvEmbeddedStatus=async()=>({ok:true,status:{paused:true,position:0,duration:20}})
 const pinia=createPinia();setActivePinia(pinia);const store=usePlayer()
 const w=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia]}})
 const track={user_id:'local',drive_id:'local',file_id:'retry-owned',file_name:'retry.wav',local_url:'mediafile://localhost/retry.wav'} as any
 try{
  store.loadMusic({...track,playlist:[track],resume:{playing:false,position:0,volume:.8,mode:'loop-list',speed:1}});await flushPromises()
  const console=()=>w.getComponent({name:'MusicBottomConsole'})
  expect(console().props('errMsg')).toBe(t('music.playbackUnavailable'))
  expect(w.html()).not.toContain('private.invalid');expect(w.html()).not.toContain('token=private');expect(toast).not.toHaveBeenCalled()
  console().vm.$emit('retry');await flushPromises()
  expect(load).toHaveBeenCalledTimes(2);expect(load.mock.calls[1][0].url).toBe(track.local_url)
  expect(console().props('errMsg')).toBe('');expect(console().props('loading')).toBe(false)
  expect((w.vm as any).snapshotPlayback().track.file_id).toBe(track.file_id)
 }finally{w.unmount()}
})

it.each(['control','status'] as const)('recovers from a %s failure without leaking raw errors or leaving playback stuck',async(kind)=>{
 const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 const toast=vi.spyOn(message,'error');let fail=false
 const load=vi.fn(async()=>({ok:true}))
 window.WebMpvEmbeddedLoad=load;window.WebMusicAudioCapability=async()=>({available:false})
 window.WebMpvEmbeddedControl=vi.fn(async(input:any)=>{if(fail&&kind==='control'&&input.action==='fadePlay')throw Error('private-control-token');return {ok:true}})
 window.WebMpvEmbeddedStatus=async()=>fail&&kind==='status'?{ok:false,error:'private-status-token'}:{ok:true,status:{paused:true,position:0,duration:20}}
 const pinia=createPinia();setActivePinia(pinia);const store=usePlayer()
 const w=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia]}})
 const track={user_id:'local',drive_id:'local',file_id:'retry-'+kind,file_name:'retry.wav',local_url:'mediafile://localhost/retry.wav'} as any
 try{
  vi.useFakeTimers()
  store.loadMusic({...track,playlist:[track],resume:{playing:false,position:0,volume:.8,mode:'loop-list',speed:1}});await flushPromises()
  const console=()=>w.getComponent({name:'MusicBottomConsole'})
  fail=true
  if(kind==='control')console().vm.$emit('toggle-play');else await vi.advanceTimersByTimeAsync(300)
  await flushPromises()
  expect(console().props('errMsg')).toBe(t('music.playbackUnavailable'));expect(console().props('playing')).toBe(false);expect(console().props('loading')).toBe(false)
  expect(w.html()).not.toContain('private-');expect(toast).not.toHaveBeenCalled()
  fail=false;console().vm.$emit('retry');await flushPromises()
  expect(load).toHaveBeenCalledTimes(2);expect(console().props('errMsg')).toBe('')
 }finally{w.unmount();vi.useRealTimers()}
})

it('ignores a late control failure after moving to a different owned track',async()=>{
 const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 window.WebMusicAudioCapability=async()=>({available:false});window.WebMpvEmbeddedLoad=vi.fn(async()=>({ok:true}));window.WebMpvEmbeddedStatus=async()=>({ok:true,status:{paused:true,position:0,duration:20}})
 let rejectControl!:(e:Error)=>void
 const control=vi.fn(async(input:any)=>{if(input.action==='fadePlay')return new Promise<any>((_,reject)=>{rejectControl=reject});return {ok:true}})
 window.WebMpvEmbeddedControl=control
 const pinia=createPinia();setActivePinia(pinia);const store=usePlayer()
 const w=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia]}})
 const track=(id:string)=>({user_id:'local',drive_id:'local',file_id:id,file_name:id+'.wav',local_url:'mediafile://localhost/'+id+'.wav'}) as any
 const load=(row:any)=>store.loadMusic({...row,playlist:[row],resume:{playing:false,position:0,volume:.8,mode:'loop-list',speed:1}})
 try{
  load(track('old-control'));await flushPromises()
  w.getComponent({name:'MusicBottomConsole'}).vm.$emit('toggle-play');await flushPromises()
  load(track('new-control'));await flushPromises()
  const stopCount=control.mock.calls.filter(([input])=>input.action==='stop').length
  rejectControl(Error('old private failure'));await flushPromises()
  expect(w.getComponent({name:'MusicBottomConsole'}).props('errMsg')).toBe('')
  expect((w.vm as any).snapshotPlayback().track.file_id).toBe('new-control')
  expect(control.mock.calls.filter(([input])=>input.action==='stop')).toHaveLength(stopCount)
 }finally{w.unmount()}
})

it('keeps pause available while an active native source buffers without issuing a duplicate load',async()=>{
 const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 const load=vi.fn(async()=>({ok:true})),control=vi.fn(async()=>({ok:true}));let buffering=false
 window.WebMpvEmbeddedLoad=load;window.WebMpvEmbeddedControl=control;window.WebMusicAudioCapability=async()=>({available:false})
 window.WebMpvEmbeddedStatus=async()=>({ok:true,status:{paused:!buffering,playing:false,loading:buffering,buffering,position:280,duration:297}})
 const pinia=createPinia();setActivePinia(pinia);const store=usePlayer()
 const w=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia]}})
 const track={user_id:'local',drive_id:'local',file_id:'buffer-owned',file_name:'buffer.wav',local_url:'mediafile://localhost/buffer.wav'} as any
 try{
  vi.useFakeTimers();store.loadMusic({...track,playlist:[track],resume:{playing:false,position:280,volume:.8,mode:'loop-list',speed:1}});await flushPromises()
  buffering=true;await vi.advanceTimersByTimeAsync(300);await flushPromises()
  const console=()=>w.getComponent({name:'MusicBottomConsole'})
  expect(console().props('loading')).toBe(true);expect(console().props('playing')).toBe(true)
  console().vm.$emit('toggle-play');await flushPromises()
  expect(control).toHaveBeenCalledWith(expect.objectContaining({action:'fadePause'}));expect(load).toHaveBeenCalledTimes(1)
 }finally{w.unmount();vi.useRealTimers()}
})

it('synchronizes a committed handoff even when crossfade is canceled while native activation finishes',async()=>{
 const values=new Map([['pm.crossfadeEnabled','true']]);vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 let active='',prepared='';let finish!:(value:any)=>void
 window.WebMusicAudioCapability=async()=>({available:true})
 window.WebMusicAudioLoad=vi.fn(async(input:any)=>{if(input.prepare)prepared=input.sessionId;else active=input.sessionId;return {ok:true}})
 const control=vi.fn(async(input:any)=>input.action==='activatePrepared'?new Promise(resolve=>{finish=resolve}):{ok:true});window.WebMusicAudioControl=control
 window.WebMusicAudioStatus=async()=>({ok:true,sessionId:active,status:{paused:false,playing:true,position:38,duration:40},preparedSessionId:prepared,preparedReady:!!prepared,transitioning:false})
 const pinia=createPinia();setActivePinia(pinia);const store=usePlayer()
 const w=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia]}})
 const track=(id:string)=>({user_id:'local',drive_id:'local',file_id:id,file_name:id+'.wav',local_url:'mediafile://localhost/'+id+'.wav'}) as any
 const a=track('handoff-a'),b=track('handoff-b')
 try{
  vi.useFakeTimers();store.loadMusic({...a,playlist:[a,b]});await flushPromises()
  await vi.advanceTimersByTimeAsync(300);await flushPromises();expect(finish).toBeTypeOf('function')
  w.getComponent({name:'MusicBottomConsole'}).vm.$emit('progress-down', musicProgressMouseDown(80))
  w.getComponent({name:'MusicQueuePanel'}).vm.$emit('crossfade');await flushPromises()
  active=prepared;finish({ok:true,sessionId:active});await flushPromises()
  window.dispatchEvent(new MouseEvent('mouseup', {clientX: 85}))
  expect((w.vm as any).snapshotPlayback().track.file_id).toBe(b.file_id)
  expect(w.getComponent({name:'MusicImmersiveStage'}).props('audioSessionId')).toBe(active)
  expect(control.mock.calls.some(([input])=>input.action==='seek')).toBe(false)
 }finally{w.unmount();vi.useRealTimers()}
})
it('does not activate a prepared track whose effects could not be applied',async()=>{
 const values=new Map([['pm.crossfadeEnabled','true']]);vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 let active='',prepared=''
 window.WebMusicAudioCapability=async()=>({available:true})
 window.WebMusicAudioLoad=vi.fn(async(input:any)=>{if(input.prepare)prepared=input.sessionId;else active=input.sessionId;return {ok:true}})
 const control=vi.fn(async(input:any)=>({ok:!(input.sessionId===prepared&&input.action==='setVideoProperty')}));window.WebMusicAudioControl=control
 window.WebMusicAudioStatus=async()=>({ok:true,sessionId:active,status:{paused:false,playing:true,position:38,duration:40},preparedSessionId:prepared,preparedReady:!!prepared,transitioning:false})
 const pinia=createPinia();setActivePinia(pinia);const store=usePlayer()
 const w=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia]}})
 const track=(id:string)=>({user_id:'local',drive_id:'local',file_id:id,file_name:id+'.wav',local_url:'mediafile://localhost/'+id+'.wav'}) as any
 const a=track('effects-a'),b=track('effects-b')
 try{
  vi.useFakeTimers();store.loadMusic({...a,playlist:[a,b]});await flushPromises();await vi.advanceTimersByTimeAsync(600);await flushPromises()
  expect(control.mock.calls.some(([input])=>input.action==='activatePrepared')).toBe(false)
  expect(control.mock.calls.some(([input])=>input.sessionId===active&&input.action==='cancelTransition')).toBe(true)
  expect((w.vm as any).snapshotPlayback().track.file_id).toBe(a.file_id)
 }finally{w.unmount();vi.useRealTimers()}
})

it('restores the actual player shuffle queue after insert/remove, without switching the selected song',async()=>{
 vi.stubGlobal('localStorage',{getItem:()=>null,setItem:()=>{},removeItem:()=>{}})
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{})
 const load=vi.fn(async()=>({ok:true}))
 window.WebMpvEmbeddedLoad=load;window.WebMpvEmbeddedControl=vi.fn(async()=>({ok:true}))
 window.WebMusicAudioCapability=async()=>({available:false})
 window.WebMpvEmbeddedStatus=async()=>({ok:true,status:{paused:true,position:0,duration:20}})
 const pinia=createPinia();setActivePinia(pinia)
 const store=usePlayer(),w=shallowMount(Player,{props:{embedded:true,fullPage:true,active:false},global:{plugins:[pinia]}})
 const track=(id:string)=>({user_id:'local',drive_id:'local',file_id:id,file_name:id+'.wav',local_url:'mediafile://localhost/'+id+'.wav'}) as any
 const a=track('a'),b=track('b'),c=track('c'),d=track('d'),e=track('e')
 const panel=()=>w.getComponent({name:'MusicQueuePanel'})
 const queue=()=>panel().props('playlist').map((row:any)=>row.file_id)
 try {
  await flushPromises();store.loadMusic({...b,playlist:[a,b,c,d]});await flushPromises()
  expect(queue()).toEqual(['a','b','c','d'])
  vi.spyOn(Math,'random').mockReturnValue(0)
  panel().vm.$emit('shuffle');await flushPromises()
  expect(queue()).toEqual(['b','c','d','a'])
  expect(panel().props('shuffled')).toBe(true)
  panel().vm.$emit('remove-queue',2);await flushPromises()
  store.queueNext([e]);await flushPromises()
  expect(queue()).toEqual(['b','e','c','a'])
  panel().vm.$emit('shuffle');await flushPromises()
  expect(queue()).toEqual(['a','b','c','e'])
  expect(panel().props('shuffled')).toBe(false)
  expect(panel().props('currentKey')).toBe('local|local|b')
  const snapshot=(w.vm as any).snapshotPlayback()
  expect(snapshot.track.file_id).toBe('b')
  expect(snapshot.playlist[1].file_id).toBe('b')
  expect((w.emitted('state-change')!.at(-1)![0] as any).nextQueued).toMatchObject({index:2,key:'local|local|c'})
  expect(load).toHaveBeenCalledTimes(1)
  // Verify that advancing actually uses the restored position, not a stale index.
  store.sendCommand('next');await flushPromises()
  expect(load).toHaveBeenCalledTimes(2)
  expect(load).toHaveBeenLastCalledWith(expect.objectContaining({url:c.local_url}))
  expect((w.vm as any).snapshotPlayback().track.file_id).toBe('c')
 } finally {w.unmount()}
})
