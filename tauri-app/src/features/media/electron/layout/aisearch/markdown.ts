import MarkdownIt from 'markdown-it'

const md = new MarkdownIt({
  html: false,
  breaks: true,
  linkify: true,
  typographer: true,
})

const originalLinkOpen = md.renderer.rules.link_open || ((tokens:any[],index:number,options:any,_env:any,self:any)=>self.renderToken(tokens,index,options))
md.renderer.rules.link_open = (tokens:any[],index:number,options:any,env:any,self:any) => { tokens[index].attrSet('target','_blank'); tokens[index].attrSet('rel','noopener noreferrer'); return originalLinkOpen(tokens,index,options,env,self) }

export function renderMarkdown(text: string): string {
  if (!text) return ''
  return md.render(text)
}
