import { jsonSchema, streamText, tool, type ModelMessage } from 'ai'
import type { StreamFn } from '@earendil-works/pi-agent-core'
import type { AssistantMessage, AssistantMessageEvent, Context } from '@earendil-works/pi-ai'
import { nativeVercelGateway } from '@/features/intelligence/vercelGateway'
import { EventStream } from './piCompatBrowser'
import { lazyStream } from '@earendil-works/pi-ai/api/lazy'

function sdkMessages(context: Context): ModelMessage[] {
  return context.messages.map(message => {
    if (message.role === 'user') return { role: 'user', content: typeof message.content === 'string' ? message.content : message.content.map(part => part.type === 'text' ? {type: 'text' as const, text: part.text} : {type: 'image' as const, image: part.data, mediaType: part.mimeType}) }
    if (message.role === 'toolResult') return { role: 'tool', content: [{type: 'tool-result', toolCallId: message.toolCallId, toolName: message.toolName, output: {type: message.isError ? 'error-text' : 'text', value: message.content.filter(part => part.type === 'text').map(part => part.text).join('\n')}}] }
    return { role: 'assistant', content: message.content.map(part => part.type === 'toolCall' ? {type: 'tool-call' as const, toolCallId: part.id, toolName: part.name, input: part.arguments} : part.type === 'thinking' ? {type: 'reasoning' as const, text: part.thinking} : {type: 'text' as const, text: part.text}) }
  })
}

/** Pi owns the tool loop/approval boundary; SDK performs one V3 generation only. */
export const streamVercelAgent: StreamFn = (model, context, options = {}) => {
  const events = new EventStream<AssistantMessageEvent, AssistantMessage>(event => event.type === 'done' || event.type === 'error', event => event.type === 'done' ? event.message : (event as Extract<AssistantMessageEvent,{type:'error'}>).error)
  const output: AssistantMessage = { role: 'assistant', api: model.api, provider: model.provider, model: model.id, content: [], timestamp: Date.now(), stopReason: 'stop', usage: {input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}} }
  void (async () => {
    try {
      options.signal?.throwIfAborted()
      // Reuse the session's tool exposure and initial-required policies. These
      // are OpenAI-shaped locally, then converted to SDK fields before transport.
      const original = {tools:(context.tools || []).map(item => ({type:'function',function:{name:item.name}}))}
      const policy = (await options.onPayload?.(original, model) || original) as typeof original & {tool_choice?: 'required'; parallel_tool_calls?: boolean}
      const names = new Set(policy.tools.map(item => item.function.name))
      const tools = Object.fromEntries((context.tools || []).filter(item => names.has(item.name)).map(item => [item.name, tool({description:item.description, inputSchema:jsonSchema(item.parameters)})]))
      const result = streamText({model:nativeVercelGateway()(model.id), system:context.systemPrompt, messages:sdkMessages(context), tools, toolChoice:policy.tool_choice || 'auto', maxOutputTokens:options.maxTokens || model.maxTokens, temperature:options.temperature, abortSignal:options.signal, maxRetries:options.maxRetries ?? 0, providerOptions:policy.parallel_tool_calls === false ? {openai:{parallelToolCalls:false}} : undefined})
      events.push({type:'start',partial:output})
      let finished = false
      const blocks = new Map<string,number>()
      for await (const part of result.fullStream) {
        options.signal?.throwIfAborted()
        if (part.type === 'error') throw part.error
        if (part.type === 'abort') throw new DOMException('Agent request aborted','AbortError')
        if (part.type === 'text-start' || part.type === 'reasoning-start') {
          const index = output.content.length; blocks.set(part.id,index)
          if (part.type === 'text-start') { output.content.push({type:'text',text:''}); events.push({type:'text_start',contentIndex:index,partial:output}) }
          else { output.content.push({type:'thinking',thinking:''}); events.push({type:'thinking_start',contentIndex:index,partial:output}) }
        } else if (part.type === 'text-delta' || part.type === 'reasoning-delta') {
          const index = blocks.get(part.id); if (index === undefined) throw Error('AI stream missing content start')
          const content = output.content[index]
          if (part.type === 'text-delta' && content.type === 'text') { content.text += part.text; events.push({type:'text_delta',contentIndex:index,delta:part.text,partial:output}) }
          if (part.type === 'reasoning-delta' && content.type === 'thinking') { content.thinking += part.text; events.push({type:'thinking_delta',contentIndex:index,delta:part.text,partial:output}) }
        } else if (part.type === 'text-end' || part.type === 'reasoning-end') {
          const index = blocks.get(part.id); if (index === undefined) continue
          blocks.delete(part.id)
          const content = output.content[index]
          if (content.type === 'text') events.push({type:'text_end',contentIndex:index,content:content.text,partial:output})
          if (content.type === 'thinking') events.push({type:'thinking_end',contentIndex:index,content:content.thinking,partial:output})
        } else if (part.type === 'tool-call') {
          if (!part.input || typeof part.input !== 'object' || Array.isArray(part.input)) throw Error('Invalid Agent tool arguments')
          const call = {type:'toolCall' as const,id:part.toolCallId,name:part.toolName,arguments:part.input as Record<string,unknown>}
          const index = output.content.length; output.content.push(call)
          events.push({type:'toolcall_start',contentIndex:index,partial:output}); events.push({type:'toolcall_end',contentIndex:index,toolCall:call,partial:output})
        } else if (part.type === 'finish') {
          finished = true
          const usage = part.totalUsage
          output.usage.input = usage.inputTokenDetails.noCacheTokens ?? Math.max(0, (usage.inputTokens || 0) - (usage.inputTokenDetails.cacheReadTokens || 0) - (usage.inputTokenDetails.cacheWriteTokens || 0)); output.usage.output = usage.outputTokens || 0
          output.usage.cacheRead = usage.inputTokenDetails.cacheReadTokens || 0; output.usage.cacheWrite = usage.inputTokenDetails.cacheWriteTokens || 0
          output.usage.totalTokens = usage.totalTokens || output.usage.input + output.usage.output
          output.stopReason = part.finishReason === 'length' ? 'length' : output.content.some(item => item.type === 'toolCall') ? 'toolUse' : 'stop'
          if (!['stop','length','tool-calls'].includes(part.finishReason)) throw Error('AI gateway generation failed')
        }
      }
      options.signal?.throwIfAborted()
      if (!finished || blocks.size) throw Error('AI gateway stream ended without completion')
      events.push({type:'done',reason:output.stopReason as 'stop'|'length'|'toolUse',message:output})
    } catch (error) {
      output.stopReason = options.signal?.aborted || (error as Error)?.name === 'AbortError' ? 'aborted' : 'error'
      output.errorMessage = error instanceof Error ? error.message : 'AI gateway request failed'
      events.push({type:'error',reason:output.stopReason,error:output})
    } finally { events.end() }
  })()
  return lazyStream(model, async () => events)
}
