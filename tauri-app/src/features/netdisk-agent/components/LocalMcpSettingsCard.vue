<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Copy, Eye, EyeOff, RefreshCw, Server, ShieldCheck } from 'lucide-vue-next'
import {
  getLocalMcpStatus,
  rotateLocalMcpToken,
  setLocalMcpEnabled,
} from '../agentClient'
import type { McpServerStatus } from '../types'

const status = ref<McpServerStatus>({
  enabled: false,
  running: false,
  bindAddr: null,
  port: null,
  pairingToken: null,
  pendingApprovals: 0,
})
const portInput = ref<string>('0')
const showToken = ref(false)
const busy = ref(false)
const feedback = ref<string | null>(null)
const errorText = ref<string | null>(null)

const maskedToken = computed(() => {
  const tok = status.value.pairingToken
  if (!tok) return '未启用（开启后按会话签发）'
  if (showToken.value) return tok
  return `${tok.slice(0, 10)}••••••••••••••••${tok.slice(-6)}`
})

const mcpClientSnippet = computed(() => {
  const url = status.value.bindAddr || 'http://127.0.0.1:<port>/mcp'
  const tokenDisplay = showToken.value && status.value.pairingToken
    ? status.value.pairingToken
    : '<YOUR_BOXPLAYER_MCP_TOKEN>'
  return JSON.stringify(
    {
      mcpServers: {
        boxplayer: {
          url,
          headers: {
            Authorization: `Bearer ${tokenDisplay}`,
          },
        },
      },
    },
    null,
    2,
  )
})

async function refresh() {
  try {
    const next = await getLocalMcpStatus()
    if (next && typeof next === 'object') {
      status.value = next
      if (next.port) {
        portInput.value = String(next.port)
      }
    }
  } catch (err) {
    errorText.value = err instanceof Error ? err.message : String(err)
  }
}

async function handleToggle(nextEnabled: boolean) {
  busy.value = true
  errorText.value = null
  feedback.value = null
  try {
    const parsedPort = Number(portInput.value)
    const port = Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort <= 65535 ? parsedPort : 0
    status.value = await setLocalMcpEnabled(nextEnabled, nextEnabled ? port : undefined)
    if (status.value.port) portInput.value = String(status.value.port)
    feedback.value = nextEnabled
      ? `本地 MCP 服务已监听 ${status.value.bindAddr}`
      : '本地 MCP 服务已关闭，未监听任何本地端口'
  } catch (err) {
    errorText.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function handleRotateToken() {
  busy.value = true
  errorText.value = null
  feedback.value = null
  try {
    status.value = await rotateLocalMcpToken()
    feedback.value = '已轮换配对令牌，旧令牌立即失效'
  } catch (err) {
    errorText.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text)
    feedback.value = `已复制${label}`
  } catch {
    errorText.value = `无法复制${label}，请手动选择复制`
  }
}

onMounted(() => {
  void refresh()
})
</script>

<template>
  <section class="na-mcp-card" data-testid="local-mcp-settings-card">
    <header class="na-mcp-head">
      <div class="na-mcp-title">
        <Server :size="15" />
        <h3>本地 MCP 服务（Claude Code / Cursor / Goose 互操作）</h3>
      </div>
      <label class="na-mcp-toggle">
        <input
          type="checkbox"
          :checked="status.running"
          :disabled="busy"
          data-testid="mcp-enable-toggle"
          @change="handleToggle(($event.target as HTMLInputElement).checked)"
        />
        <span>{{ status.running ? '已开启' : '已关闭' }}</span>
      </label>
    </header>

    <p class="na-mcp-desc">
      <ShieldCheck :size="13" />
      <span>
        默认关闭且不监听任何本地端口。开启后仅绑定 <code>127.0.0.1</code> 并校验一次性配对令牌：
        L0 支持只读检索本地索引，L2/L3 写提案强制唤醒 BoxPlayer 桌面审批并记入账本，账号凭据绝不导出。
      </span>
    </p>

    <div class="na-mcp-row">
      <span class="na-mcp-label">监听端口</span>
      <input
        v-model="portInput"
        type="text"
        class="na-mcp-input"
        :disabled="busy || status.running"
        placeholder="0 表示自动分配端口"
        data-testid="mcp-port-input"
      />
      <span class="na-mcp-state" data-testid="mcp-bind-state">
        {{ status.running && status.bindAddr ? status.bindAddr : '未监听任何端口' }}
      </span>
    </div>

    <div v-if="status.running" class="na-mcp-row">
      <span class="na-mcp-label">配对令牌</span>
      <code class="na-mcp-token" data-testid="mcp-pairing-token">{{ maskedToken }}</code>
      <div class="na-mcp-actions">
        <button
          type="button"
          class="na-mcp-btn"
          :title="showToken ? '隐藏令牌' : '显示令牌'"
          data-testid="mcp-toggle-token"
          @click="showToken = !showToken"
        >
          <EyeOff v-if="showToken" :size="12" />
          <Eye v-else :size="12" />
        </button>
        <button
          type="button"
          class="na-mcp-btn"
          data-testid="mcp-copy-token"
          @click="status.pairingToken && copyText(status.pairingToken, '配对令牌')"
        >
          <Copy :size="12" />
          <span>复制令牌</span>
        </button>
        <button
          type="button"
          class="na-mcp-btn"
          :disabled="busy"
          data-testid="mcp-rotate-token"
          @click="handleRotateToken"
        >
          <RefreshCw :size="12" />
          <span>轮换令牌</span>
        </button>
      </div>
    </div>

    <div v-if="status.running" class="na-mcp-snippet-box">
      <div class="na-mcp-snippet-head">
        <span>外部客户端配置示例</span>
        <button
          type="button"
          class="na-mcp-btn"
          @click="copyText(mcpClientSnippet, 'MCP 客户端配置')"
        >
          <Copy :size="12" />
          <span>复制配置</span>
        </button>
      </div>
      <pre class="na-mcp-pre">{{ mcpClientSnippet }}</pre>
    </div>

    <p v-if="feedback" class="na-mcp-feedback ok" data-testid="mcp-feedback">{{ feedback }}</p>
    <p v-if="errorText" class="na-mcp-feedback err" data-testid="mcp-error">{{ errorText }}</p>
  </section>
</template>

<style scoped>
.na-mcp-card {
  margin-top: 20px;
  padding: 14px 16px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--background);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.na-mcp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.na-mcp-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}
.na-mcp-title h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
.na-mcp-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.na-mcp-desc {
  margin: 0;
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 12px;
  line-height: 1.55;
  color: var(--muted-text);
}
.na-mcp-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.na-mcp-label {
  min-width: 68px;
  color: var(--muted-text);
}
.na-mcp-input {
  width: 140px;
  height: 28px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--secondary);
  color: var(--foreground);
  font-size: 12px;
}
.na-mcp-state {
  font-family: ui-monospace, monospace;
  font-size: 11px;
  color: var(--muted-text);
}
.na-mcp-token {
  flex: 1;
  min-width: 180px;
  padding: 4px 8px;
  border-radius: 6px;
  background: var(--secondary);
  font-family: ui-monospace, monospace;
  font-size: 11px;
  word-break: break-all;
}
.na-mcp-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.na-mcp-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--secondary);
  color: var(--foreground);
  font-size: 11px;
  cursor: pointer;
}
.na-mcp-snippet-box {
  border-radius: 8px;
  border: 1px solid var(--border);
  overflow: hidden;
}
.na-mcp-snippet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  background: var(--secondary);
  font-size: 11px;
  color: var(--muted-text);
}
.na-mcp-pre {
  margin: 0;
  padding: 8px 10px;
  font-size: 11px;
  font-family: ui-monospace, monospace;
  overflow-x: auto;
}
.na-mcp-feedback {
  margin: 0;
  font-size: 12px;
}
.na-mcp-feedback.ok {
  color: #15803d;
}
.na-mcp-feedback.err {
  color: #dc2626;
}
</style>
