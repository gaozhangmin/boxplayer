import {describe,it,expect} from 'vitest'
import {mount} from '@vue/test-utils'
import ProviderCatalog from '@/features/intelligence/cc-switch/ProviderCatalog.vue'
import {entries} from '@/features/intelligence/cc-switch/catalog'
describe('Vue CC Switch supplier catalog',()=>{
 it('uses the full original catalog and supports search, filtering, clear and custom selection',async()=>{
  expect(entries.length).toBeGreaterThan(90)
  const wrapper=mount(ProviderCatalog)
  expect(wrapper.findAll('nav button').length).toBeGreaterThan(4)
  expect(wrapper.text()).not.toContain('账号登录');expect(wrapper.text()).not.toContain('Claude Desktop Official');expect(wrapper.text()).not.toContain('用 ChatGPT 账号登录')
  await wrapper.find('input').setValue('deepseek')
  const matches=wrapper.findAll('.cc-provider-grid .cc-preset-row')
  expect(matches.length).toBeGreaterThan(0);expect(matches.some(row=>/deepseek/i.test(row.text()))).toBe(true)
  await wrapper.find('.cc-search button').trigger('click');expect(wrapper.find('input').element.value).toBe('')
  await wrapper.find('.cc-custom').trigger('click');expect(wrapper.emitted('select')?.[0]).toEqual([undefined]);wrapper.unmount()
 })
 it('keeps provider families as selectable versions and emits the original preset',async()=>{
  const wrapper=mount(ProviderCatalog)
  const family=wrapper.findAll('.cc-provider-grid .cc-preset-row').find(row=>row.text().includes('火山'))
  expect(family).toBeDefined();expect(family!.text()).toMatch(/\d+ 个版本/);expect(family!.text()).not.toContain('· ·');await family!.trigger('click')
  expect(wrapper.find('.cc-versions-heading').exists()).toBe(true)
  const versions=wrapper.findAll('.cc-provider-grid .cc-preset-row');expect(versions.length).toBeGreaterThan(1)
  await versions[0].trigger('click');const preset=wrapper.emitted('select')![0][0] as any
  expect(entries.map(entry=>entry.preset)).toContainEqual(preset);expect(preset.baseUrl).toMatch(/^https?:/);wrapper.unmount()
 })
})
