import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { AgentContextSnapshot, AgentQuickChip } from '../types'

export const useAgentContextBridge = defineStore('netdisk-agent-context', () => {
  const liveContext = ref<AgentContextSnapshot | null>(null)
  const lockedSnapshot = ref<AgentContextSnapshot | null>(null)
  const contextLocked = ref(false)

  const activeContext = computed<AgentContextSnapshot | null>(() =>
    contextLocked.value ? lockedSnapshot.value ?? liveContext.value : liveContext.value,
  )

  function publishContext(next: AgentContextSnapshot | null): void {
    liveContext.value = next
    if (!contextLocked.value) {
      lockedSnapshot.value = next
    }
  }

  function bindExplicitContext(snapshot: AgentContextSnapshot | null): void {
    liveContext.value = snapshot
    lockedSnapshot.value = snapshot
  }

  function setContextLocked(locked: boolean): void {
    contextLocked.value = locked
    if (locked) {
      lockedSnapshot.value = activeContext.value
    } else {
      lockedSnapshot.value = liveContext.value
    }
  }

  function parsePersistedContext(boundContextJson: string | null | undefined): AgentContextSnapshot | null {
    if (!boundContextJson) return null
    try {
      return JSON.parse(boundContextJson) as AgentContextSnapshot
    } catch {
      return null
    }
  }

  const contextLabel = computed(() => {
    const ctx = activeContext.value
    if (!ctx) return '未绑定目录'
    const parts: string[] = []
    if (ctx.sourceName) parts.push(ctx.sourceName)
    else if (ctx.providerId) parts.push(ctx.providerId)
    if (ctx.folderName) parts.push(ctx.folderName)
    else if (ctx.searchQuery) parts.push(`搜索：${ctx.searchQuery}`)
    else if (ctx.mediaSeed?.title) parts.push(ctx.mediaSeed.title)
    if (ctx.selectedItems.length > 0) parts.push(`已选 ${ctx.selectedItems.length} 项`)
    return parts.join(' / ') || '工作区概览'
  })

  const quickChips = computed<AgentQuickChip[]>(() => {
    const ctx = activeContext.value
    if (!ctx) {
      return [
        { id: 'scout-status', label: '巡检任务状态', prompt: '查看当前 MediaScout 自动获取队列与各网盘能力状态', kind: 'scout' },
        { id: 'clean-staging', label: '清理异常暂存', prompt: '请立即检查并清理异常残留的 staging 暂存目录', kind: 'scout' },
      ]
    }
    switch (ctx.kind) {
      case 'files_dir':
        return [
          {
            id: 'dir-summary',
            label: '总结当前目录',
            prompt: `请只读检查当前目录「${ctx.folderName || '根目录'}」的真实文件列表与体积分布，做结构摘要（不要虚构文件）。`,
            kind: 'query',
          },
          {
            id: 'dir-preview',
            label: '命名预览（只读）',
            prompt: `请为当前目录「${ctx.folderName || '根目录'}」${ctx.selectedItems.length ? `（已选 ${ctx.selectedItems.length} 项）` : ''} 生成只读整理预览方案，标出风险分级，不执行修改。`,
            kind: 'plan_preview',
          },
          {
            id: 'dir-scout',
            label: '搜源补全',
            prompt: `结合当前目录「${ctx.folderName || '根目录'}」的缺集或画质需求，帮我规划并协同 MediaScout 搜源补全。`,
            kind: 'scout',
          },
        ]
      case 'source_manager':
        return [
          {
            id: 'mgr-inspect',
            label: '排查当前网盘目录',
            prompt: `请帮我检查当前网盘「${ctx.sourceName || ctx.providerId || '来源'}」中「${ctx.folderName || '根目录'}」的目录与大文件情况。`,
            kind: 'query',
          },
          {
            id: 'mgr-handoff',
            label: '主窗继续处理',
            prompt: `继续处理来自文件管理器的上下文：${ctx.sourceName || ''} / ${ctx.folderName || '根目录'}`,
            kind: 'handoff',
          },
        ]
      case 'global_search':
        return [
          {
            id: 'gs-acquire',
            label: '发起自动获取 / 追更',
            prompt: `基于当前全局搜索关键词「${ctx.searchQuery || ''}」，帮我匹配 TMDB 条目并发起 MediaScout 获取或追更。`,
            kind: 'scout',
          },
          {
            id: 'gs-compare',
            label: '比对网盘已有资源',
            prompt: `针对搜索关键词「${ctx.searchQuery || ''}」，检查我当前网盘里是否已有重复或低清版本。`,
            kind: 'query',
          },
        ]
      case 'media_detail': {
        const mediaTitle = ctx.mediaSeed?.title || '当前影视'
        const missing = ctx.mediaSeed?.missingEpisodes?.length
          ? `（缺少 ${ctx.mediaSeed.missingEpisodes.slice(0, 6).join(', ')}）`
          : ''
        return [
          {
            id: 'md-fill',
            label: '搜源补全',
            prompt: `为《${mediaTitle}》${missing}搜索可用网盘资源并通过 MediaScout 补全转存。`,
            kind: 'scout',
          },
          {
            id: 'md-replace',
            label: '反馈坏源 / 换源',
            prompt: `我想反馈《${mediaTitle}》的字幕错误或低清画质问题，请协助向 MediaScout 提交替换工单。`,
            kind: 'scout',
          },
        ]
      }
      case 'files_root':
      default:
        return [
          {
            id: 'root-caps',
            label: '检查网盘支持与状态',
            prompt: '查看所有已挂载网盘来源以及 MediaScout 的平台支持矩阵。',
            kind: 'query',
          },
          {
            id: 'dir-preview',
            label: '命名预览（只读）',
            prompt: '生成当前上下文的只读结构检查与命名预览方案（NA-P1 不写入）。',
            kind: 'plan_preview',
          },
          {
            id: 'root-patrol',
            label: '立刻巡检追更',
            prompt: '触发 MediaScout 立刻巡检全部追更项目并汇报运行摘要。',
            kind: 'scout',
          },
          {
            id: 'root-clean',
            label: '清理异常暂存',
            prompt: '扫描并清理各网盘残留的 staging 异常暂存目录。',
            kind: 'scout',
          },
        ]
    }
  })

  return {
    liveContext,
    lockedSnapshot,
    contextLocked,
    activeContext,
    contextLabel,
    quickChips,
    publishContext,
    bindExplicitContext,
    setContextLocked,
    parsePersistedContext,
  }
})
