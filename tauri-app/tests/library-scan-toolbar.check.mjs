// Layout verification of actual mounted library/header/detail fixtures only.
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const browser=await chromium.launch({headless:true,...(process.env.CHROME_EXECUTABLE?{executablePath:process.env.CHROME_EXECUTABLE}:{})})
try{
 const page=await browser.newPage({viewport:{width:1600,height:1100}})
 for(const view of ['home','browse','detail','detail-idle']){
  await page.setContent(readFileSync(`/tmp/scan-toolbar-layout-${view}.html`,'utf8'))
  for(const theme of ['light','dark'])for(const width of [320,420,640,1100]){
   await page.evaluate(theme=>{if(theme==='dark')document.body.setAttribute('arco-theme','dark');else document.body.removeAttribute('arco-theme')},theme)
   await page.locator('#host').evaluate((element,width)=>{element.style.width=`${width}px`},width)
   const result=await page.evaluate(()=>{
    const host=document.querySelector('#host'),root=document.querySelector('.video-workspace')
    const header=document.querySelector('.detail-header')||document.querySelector('.unified-toolbar')
    const rect=element=>{const r=element.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}}
    const buttons=[...header.querySelectorAll('button')].map(element=>({text:element.textContent.trim(),label:element.getAttribute('aria-label'),...rect(element),client:element.clientWidth,scroll:element.scrollWidth}))
    return{host:rect(host),root:rect(root),header:rect(header),buttons,status:document.querySelector('[data-testid="library-scan-status"]')?.textContent,oldBareRow:!!root.querySelector('.scan-status'),floatingAssistant:!!root.querySelector('.detail-agent-bar'),title:header.querySelector('.detail-back-title')?{...rect(header.querySelector('.detail-back-title')),tag:header.querySelector('.detail-back-title').tagName,inButton:!!header.querySelector('.detail-back-title').closest('button')}:null,back:header.querySelector('.detail-back')?{...rect(header.querySelector('.detail-back')),label:header.querySelector('.detail-back').getAttribute('aria-label'),tooltip:header.querySelector('.detail-back').getAttribute('title')}:null,busy:header.querySelector('[aria-busy="true"]')?.disabled,avatars:[...root.querySelectorAll('.cast-avatar')].map(avatar=>({avatar:rect(avatar),icon:avatar.querySelector('.cast-avatar-placeholder svg')?rect(avatar.querySelector('.cast-avatar-placeholder svg')):null,image:!!avatar.querySelector('img')}))}
   })
   console.log(JSON.stringify({view,theme,width,...result}))
   assert.equal(result.oldBareRow,false)
   assert.equal(result.floatingAssistant,false)
   if(view!=='detail-idle'){assert.equal(result.busy,true);assert.ok(result.status.includes('已处理 401 个视频'))}
   else assert.equal(result.status,undefined)
   if(view.startsWith('detail')){
    assert.equal(result.back.width,40,'back button stretched by title')
    assert.equal(result.back.height,40,'back button height inconsistent')
    assert.equal(result.back.label,'返回')
    assert.equal(result.back.tooltip,'返回')
    assert.equal(result.title.tag,'H1')
    assert.equal(result.title.inButton,false)
    assert.ok(result.title.left>=result.back.right,'title not adjacent to icon button')
    for(const button of result.buttons)assert.equal(button.height,40,`detail header height mismatch: ${button.text||button.label}`)
   }
   for(let i=0;i<result.buttons.length;i++)for(let j=i+1;j<result.buttons.length;j++){
    const a=result.buttons[i],b=result.buttons[j]
    const overlapX=Math.min(a.right,b.right)-Math.max(a.left,b.left)
    const overlapY=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)
    assert.ok(overlapX<=1||overlapY<=1,`${view}/${width}: overlapping ${a.text||a.label} and ${b.text||b.label}`)
   }
   for(const avatar of result.avatars){
    assert.equal(avatar.image,false)
    assert.ok(avatar.icon)
    assert.ok(Math.abs((avatar.icon.left+avatar.icon.right)-(avatar.avatar.left+avatar.avatar.right))<2,'actor icon not horizontally centred')
    assert.ok(Math.abs((avatar.icon.top+avatar.icon.bottom)-(avatar.avatar.top+avatar.avatar.bottom))<2,'actor icon not vertically centred')
   }
   for(const button of result.buttons){
    assert.ok(button.left>=result.host.left-1&&button.right<=result.host.right+1,`${view}/${width}: button outside host ${button.text}`)
    assert.ok(button.top>=result.header.top-1&&button.bottom<=result.header.bottom+1,`${view}/${width}: button outside header ${button.text}`)
    if(button.label==='停止扫描'||button.label==='让助手搜源补全 / 修复')assert.ok(button.scroll<=button.client+1,`${view}/${width}: compressed ${button.text}`)
   }
  }
 }
 console.log('PASS: 32 light/dark layouts at 320/420/640/1100px, real idle/active detail headers; independent circular 40px back button, adjacent title, uniform action heights, all button pairs non-overlapping, and missing/error actor icons centred')
}finally{await browser.close()}
