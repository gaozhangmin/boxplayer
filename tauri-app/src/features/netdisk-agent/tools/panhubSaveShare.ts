import { useFileSourcesStore } from '@/stores/fileSources'
import { detectShareLink } from '@/features/media/electron/utils/shareLinkDetection'
import { modalDaoRuShareLink } from '@/features/media/electron/utils/modal'
import type { AgentToolDefinition } from '../runtime/modelResolver'
import type { AgentToolExecutionResult, AgentToolRuntimeContext } from '../runtime/mediaScoutTools'

const DIRECT_SHARE_PROVIDERS = new Set(['aliyun', 'quark', 'guangya', 'pikpak'])

export const panhubSaveShareTool: AgentToolDefinition = {
  name: 'panhub_save_share',
  description:
    '为搜索到的网盘分享链接打开原生转存与目录选择弹窗（支持阿里云盘/夸克/光鸭/PikPak），由用户确认文件及保存目录后再写入，绝不绕过用户确认直接落盘。',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: '公开搜索结果或用户提供的网盘分享链接 URL' },
      password: { type: 'string', description: '可选：提取码' },
      targetSourceId: { type: 'string', description: '可选：目标网盘账号 sourceId' },
    },
    required: ['url'],
  },
}

export function openPanHubShareSave(
  ctx: AgentToolRuntimeContext,
  rawArgs: Record<string, unknown>,
): AgentToolExecutionResult {
  const requestedUrl = typeof rawArgs.url === 'string' ? rawArgs.url.trim() : ''
  const requestedPwd = typeof rawArgs.password === 'string' ? rawArgs.password.trim() : ''
  const requestedSourceId = typeof rawArgs.targetSourceId === 'string' ? rawArgs.targetSourceId.trim() : ''
  if (!requestedUrl) {
    throw Error('请提供要保存到网盘的分享链接 URL')
  }
  const detected = detectShareLink(requestedUrl)
  if (!detected) {
    throw Error('未能识别的分享链接格式，仅支持阿里云盘、夸克、光鸭或 PikPak 分享链接')
  }
  if (!detected.canImport) {
    throw Error(
      `暂不支持直接导入${detected.providerName}分享链接；若是影视作品请调用 scout_create_run 委托 MediaScout 自动获取，或由用户手动处理。`,
    )
  }
  const accounts = useFileSourcesStore().accounts.filter(acc => DIRECT_SHARE_PROVIDERS.has(acc.providerId))
  const matched = accounts.filter(acc => acc.providerId === detected.provider)
  if (!matched.length) {
    const alipanOpenTip =
      detected.provider === 'aliyun' && useFileSourcesStore().accounts.some(acc => acc.providerId === 'alipan-open')
        ? '（需绑定网页版阿里云盘账号，OpenAPI 通道不支持分享转存）'
        : ''
    throw Error(`尚未连接可用的${detected.providerName}账号${alipanOpenTip}，请先在「来源」中添加后再保存。`)
  }
  const contextSourceId = ctx.contextSnapshot?.sourceId || ''
  const chosenSourceId =
    (requestedSourceId && matched.some(acc => acc.id === requestedSourceId) ? requestedSourceId : '') ||
    (contextSourceId && matched.some(acc => acc.id === contextSourceId) ? contextSourceId : '')

  modalDaoRuShareLink(detected.url, requestedPwd || detected.password || '', chosenSourceId)
  return {
    wrappedPayload: JSON.stringify({
      opened: true,
      mode: 'dialog',
      provider: detected.provider,
      targetSourceId: chosenSourceId || null,
    }),
    summary: '已打开网盘分享导入弹窗；等待用户在界面确认文件并选择保存目录，尚未写入网盘。',
  }
}
