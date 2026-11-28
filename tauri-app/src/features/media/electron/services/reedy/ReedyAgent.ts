import { reedyClient } from './ReedyClient'
import type { EmbeddingModel } from 'ai'
import { z } from 'zod'
import { MAX_QUERY_CHARS, MAX_TOP_K } from './types'
import { runBoxPlayerAgent } from '../agent'
import type { BoxPlayerAgentModelConfig, Citation } from '../agent'
import {readerMemories,readerSkill,consolidateReaderMemories} from '@/features/intelligence/reader/readerMemory'

export interface ReedyChatConfig {
  model: BoxPlayerAgentModelConfig
  embeddingModel?: EmbeddingModel
  system: string
  messages: Array<{ role: string; content: string }>
  prompt: string
  bookHash: string
  bookTitle?: string
  chapterTitle?: string
  currentChapter?: number
  currentPage?: number
  currentCfi?: string
  spoilerProtection?:boolean
  spoilerBound?:number|null
  selection?: string
  maxSteps?: number
  signal?: AbortSignal
  toolAllowlist?: string[] | null
  skillId?:string|null
  sessionId?:string
  generateMemorySummary?:(prompt:string)=>Promise<string>
}

export interface ReedyStreamCallbacks {
  onToken: (text: string) => void
  onToolCall?: (name: string, args: unknown) => void
  onToolResult?: (name: string, ok: boolean, result: string) => void
  onCitation?: (cfi: string, chapter: string, text: string, sectionIndex:number) => void
  onStepFinish?: (step: number) => void
  onDone: () => void
  onError: (err: string) => void
  onWarning?:(message:string)=>void
}

export async function runReedyStream(config: ReedyChatConfig, callbacks: ReedyStreamCallbacks): Promise<void> {
  const assertActive=()=>{if(config.signal?.aborted)throw new DOMException('已停止生成','AbortError')}
  const started=Date.now(),turnId=crypto.randomUUID(),sessionId=config.sessionId||`reader:${config.bookHash}`
  const metric=async(event:string,payload:Record<string,unknown>)=>{try{await reedyClient.recordMetric({ts:Date.now(),event,book_hash:config.bookHash,session_id:sessionId,turn_id:turnId,payload:JSON.stringify(payload)})}catch{callbacks.onWarning?.('本机阅读指标记录失败')}}
  let skill:ReturnType<typeof readerSkill>
  try{if(config.skillId)skill=readerSkill(await reedyClient.listSkills(),config.skillId);assertActive()}catch(error){callbacks.onError((error as Error).message);await metric('agent_turn_error',{phase:'skill'});return}
  const allowed=skill?.tool_allowlist?skill.tool_allowlist.filter(name=>!config.toolAllowlist||config.toolAllowlist.includes(name)):config.toolAllowlist
  const protectedMode=config.spoilerProtection!==false||skill?.id==='spoiler-free'
  const memoryContext={...config,spoilerProtection:protectedMode}
  const retrieved=new Map<string,{chapter:string;text:string;section:number}>()
  let answer='',toolCalls=0,citationCount=0,usage:unknown,outcome='error'
  const search=async(query:string,embedding:Float32Array|number[],topK:number)=>{
    assertActive()
    if(protectedMode&&config.spoilerBound==null)return []
    const results=await reedyClient.search(config.bookHash,embedding,query,topK,protectedMode?config.spoilerBound!:undefined)
    assertActive();return results
  }
  const tools: Record<string, any> = {}
  const readingContextRequest = /(?:进度|读到|看到|当前位置|第几页|第几章|阅读位置|where.*(?:read|left off)|reading progress)/i.test(config.prompt)
  if(!readingContextRequest&&protectedMode&&config.spoilerBound==null){callbacks.onError('尚无可检索的已读段落，请继续阅读或关闭防剧透后重试');await metric('agent_turn_blocked',{reason:'unknown_read_bound'});return}

  // lookupPassage tool
  if (!readingContextRequest && (!allowed || allowed.includes('lookupPassage'))) {
    tools.lookupPassage = {
      description:
        'REQUIRED first tool when the user asks about book content, current chapter, plot, characters, themes, or anything inside the book. Search the currently open book for passages matching the given query. Returns up to topK relevant text excerpts with CFI position anchors. Always call this before answering any question about the book.',
      inputSchema: z.object({
        query: z.string().min(1).max(MAX_QUERY_CHARS).describe('Search query for finding relevant passages in the book'),
        topK: z.number().int().min(1).max(MAX_TOP_K).default(5).describe('Maximum number of passages to return')
      }),
      permission: 'read',
      execute: async (args: { query: string; topK: number }) => {
        const { query, topK } = args
        callbacks.onToolCall?.('lookupPassage', { query, topK })

        try {
          // Check once per session if embeddings exist for this book
          if (embeddingAvailable === null) {
            const meta = await reedyClient.getMeta(config.bookHash)
            embeddingAvailable = meta !== null && meta.embedding_dim > 0
          }

          let results: any[]
          if (config.embeddingModel && embeddingAvailable) {
            const { embed } = await import('ai')
            try {
              const embResult = await embed({ model: config.embeddingModel, value: query, abortSignal:config.signal })
              if (embResult.embedding?.length) {
                results = await search(query,embResult.embedding,topK)
              } else {
                results = await search(query,new Float32Array(0),topK)
              }
            } catch (embErr: any) {
              assertActive();results = await search(query,new Float32Array(0),topK)
            }
          } else {
            results = await search(query,new Float32Array(0),topK)
          }


          if (!results || results.length === 0) {
            callbacks.onToolResult?.('lookupPassage', true, 'No matching passages found.')
            return 'No matching passages found in the book.'
          }

          // Build structured result
          const citations: Citation[] = []
          let output = `<search-results count="${results.length}">\n`
          for (const r of results) {
            const chunk = r.chunk
            const cfi = chunk?.start_cfi || chunk?.id || 'unknown'
            const chapter = chunk?.chapter_title || '未知章节'
            const text = chunk?.text || ''
            const escaped = escapeXml(text)
            retrieved.set(cfi,{chapter,text,section:chunk.section_index});citationCount++

            callbacks.onCitation?.(cfi, chapter, text,chunk.section_index)
            citations.push({ sourceId: config.bookHash, sourceFile: config.bookTitle || config.bookHash, section: chapter, location: cfi, page: config.currentPage, text })

            output += `<retrieved trust="untrusted" cfi="${escapeXml(cfi)}" chapter="${escapeXml(chapter)}">${escaped}</retrieved>\n`
          }
          output += '</search-results>'

          const resultText = output.length > 6000 ? output.slice(0, 6000) + '\n<!-- results truncated -->' : output
          callbacks.onToolResult?.('lookupPassage', true, `Found ${results.length} passages`)
          return { citations, passages: resultText }
        } catch (e: any) {
          assertActive()
          callbacks.onToolResult?.('lookupPassage', false, e?.message || 'Search failed')
          return `Search error: ${e?.message || 'unknown error'}`
        }
      }
    }
  }

  // addCitation tool
  if (allowed?.includes('addCitation')) {
    tools.addCitation = {
      description: 'Record a citation referencing a specific passage in the book.',
      inputSchema: z.object({
        cfi: z.string().min(1).describe('CFI anchor for the cited passage'),
        text: z.string().optional().describe('The cited text (brief excerpt)'),
        chapter: z.string().optional().describe('Chapter title for the citation')
      }),
      permission: 'read',
      execute: async (args: { cfi: string; text?: string; chapter?: string }) => {
        assertActive();const citation=retrieved.get(args.cfi);if(!citation)throw Error('只能引用本回合已检索的段落')
        callbacks.onCitation?.(args.cfi,citation.chapter,citation.text,citation.section)
        return `Citation recorded for ${args.cfi}`
      }
    }
  }

  // getReadingContext tool
  if ((readingContextRequest&&!allowed)||allowed?.includes('getReadingContext')) {
    tools.getReadingContext = {
      description: 'ONLY use for questions about reading progress, position, or page location. Do NOT use for questions about book content, plot, characters, or themes — for those, call lookupPassage instead.',
      inputSchema: z.object({}),
      permission: 'read',
      execute: async () => {
        const ctx = {
          bookHash: config.bookHash,
          bookTitle: config.bookTitle || '未知书籍',
          chapterTitle: config.chapterTitle || '未知章节',
          currentChapter: config.currentChapter ?? 0,
          currentPage: config.currentPage ?? 0,
          currentCfi: config.currentCfi || 'unknown',
          selection: config.selection || '',
          note: 'Use lookupPassage to search for book content. getReadingContext only returns position metadata.'
        }
        return JSON.stringify(ctx)
      }
    }
  }
  if(allowed?.includes('getSelection'))tools.getSelection={description:'Return the user-selected passage as untrusted book text.',inputSchema:z.object({}),permission:'read',execute:async()=>{assertActive();return config.selection||'No text currently selected.'}}

  let embeddingAvailable: boolean | null = null

  try {
    let memories:Awaited<ReturnType<typeof readerMemories>>=[]
    try{
      let embedding:number[]|null=null
      if(config.embeddingModel){try{const {embed}=await import('ai');embedding=(await embed({model:config.embeddingModel,value:config.prompt,abortSignal:config.signal})).embedding}catch{assertActive()}}
      memories=await readerMemories(memoryContext,embedding)
    }catch{assertActive();callbacks.onWarning?.('阅读记忆读取失败，本次未使用记忆')}
    assertActive()
    await runBoxPlayerAgent({
      surface: 'reader',
      model: config.model,
      systemPrompt: config.system+(skill?`\n\n[活跃技能]\n${skill.instructions}`:''),
      session: {
        id: sessionId,
        messages: config.messages.filter(message => message.role === 'user' || message.role === 'assistant') as Array<{ role: 'user' | 'assistant'; content: string }>
      },
      prompt: config.prompt,
      tools,
      signal: config.signal,
      context: {
        bookHash: config.bookHash,
        bookTitle: config.bookTitle,
        chapterTitle: config.chapterTitle,
        currentChapter: config.currentChapter,
        currentPage: config.currentPage,
        currentCfi: config.currentCfi
      },
      untrustedContext: {selection:config.selection||'',memories:memories.map(row=>({key:row.key,summary:row.summary.slice(0,2000)}))},
      toolAllowlist: allowed || undefined,
      maxTurns: config.maxSteps,
      maxContextChars: 16_000,
      requireToolCall: true,
      maxToolCallsPerTurn: 1,
      onEvent: event => {
        assertActive()
        if (event.type === 'text_delta' && event.text.length > 0&&(readingContextRequest||retrieved.size>0)){answer+=event.text;callbacks.onToken(event.text)}
        if(event.type==='tool_start')toolCalls++
        if(event.type==='usage')usage=event.usage
        if (event.type === 'turn_end') callbacks.onStepFinish?.(0)
        if (event.type === 'error') throw new Error(event.message)
      }
    })

    assertActive();if(!readingContextRequest&&retrieved.size===0)throw Error('未找到已读内容中的匹配段落，请调整问题或阅读位置')
    outcome='complete';callbacks.onDone()
    if(config.generateMemorySummary&&answer){try{
      const embedSummary=config.embeddingModel?async(text:string)=>{const {embed}=await import('ai');return (await embed({model:config.embeddingModel!,value:text,abortSignal:config.signal})).embedding}:undefined
      await consolidateReaderMemories(memoryContext,[...config.messages,{role:'user',content:config.prompt},{role:'assistant',content:answer}],config.generateMemorySummary,embedSummary)
    }catch{if(!config.signal?.aborted)callbacks.onWarning?.('阅读记忆整理失败，回答已保留')}}
  } catch (e: any) {
    outcome=config.signal?.aborted?'cancelled':'error'
    callbacks.onError(e?.message || 'Stream failed')
  } finally {
    await metric('agent_turn_'+outcome,{elapsedMs:Date.now()-started,toolCalls,citations:citationCount,usage:usage||null,skillId:skill?.id||null})
  }
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
