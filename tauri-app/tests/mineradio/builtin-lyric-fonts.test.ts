import {expect,it} from 'vitest'
import {builtinLyricFontOptions,createBuiltinLyricFontRuntime,normalizeBuiltinLyricFont} from '@/features/music/mineradio/lyric-display-upstream'
it('retains the original font button labels and distinct builtin stacks',()=>{
 expect(builtinLyricFontOptions.map(o=>o.label)).toEqual(['默认','黑体','宋体','粗宋','石印宋','楷宋','Serif','Gothic','Editorial','Humanist','等宽','标题'])
 const gothic=createBuiltinLyricFontRuntime('gothic').stack()
 expect(gothic).toContain('UnifrakturCook');expect(gothic).not.toBe(createBuiltinLyricFontRuntime('hei').stack())
 expect(createBuiltinLyricFontRuntime('song').stack()).toContain('Noto Serif SC')
 expect(createBuiltinLyricFontRuntime('mono').stack()).toContain('JetBrains Mono')
})
it('keeps original weight rounding and stone-song weight without executing custom-font loading',()=>{
 expect(createBuiltinLyricFontRuntime('stone-song',500).weight()).toBe(900)
 expect(createBuiltinLyricFontRuntime('sans',724).weight()).toBe(700)
 expect(normalizeBuiltinLyricFont('custom:unknown','hei')).toBe('hei')
 expect(normalizeBuiltinLyricFont('url(https://example.com/font)')).toBe('sans')
})
