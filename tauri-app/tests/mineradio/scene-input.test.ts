import {afterEach,expect,it} from 'vitest'
import {blocksMusicSceneInput} from '@/features/music/mineradio/sceneInput'
afterEach(()=>{document.querySelectorAll('[data-scene-input-fixture]').forEach(node=>node.remove())})
it('ignores a mounted hidden modal, including hidden ancestors, while blocking a visible dialog',()=>{
 const host=document.createElement('div');host.dataset.sceneInputFixture='';host.style.display='none'
 const modal=document.createElement('div');modal.className='arco-modal-container';modal.setAttribute('role','dialog');host.append(modal);document.body.append(host)
 expect(blocksMusicSceneInput(document.body)).toBe(false)
 host.style.display='block';modal.hidden=true;expect(blocksMusicSceneInput(document.body)).toBe(false)
 modal.hidden=false;modal.style.visibility='hidden';expect(blocksMusicSceneInput(document.body)).toBe(false)
 modal.style.visibility='visible';expect(blocksMusicSceneInput(document.body)).toBe(true)
 host.hidden=true;expect(blocksMusicSceneInput(document.body)).toBe(false)
})
it('continues to isolate editing controls and settings from stage shortcuts',()=>{
 const button=document.createElement('button');button.dataset.sceneInputFixture='';document.body.append(button)
 expect(blocksMusicSceneInput(button)).toBe(true)
 const input=document.createElement('input');input.dataset.sceneInputFixture='';document.body.append(input)
 expect(blocksMusicSceneInput(input)).toBe(true)
 expect(blocksMusicSceneInput(document.body)).toBe(false)
})
