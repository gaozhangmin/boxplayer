<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { listen } from '@tauri-apps/api/event'
import { Camera, FolderOpen, Image as ImageIcon, NotebookPen, Pencil, Play, Trash2, X } from 'lucide-vue-next'
import type { PlayerSnapshot } from '@/platform/contracts'
import { isNative } from '@/platform/native'
import {
  addVideoNote,
  captureNoteFrame,
  deleteVideoNote,
  formatNoteTime,
  listVideoNotes,
  loadNoteThumbnail,
  revealNoteThumbnail,
  updateVideoNote,
  type VideoNote,
} from '@/features/video-notes/store'

const props = defineProps<{
  snapshot: PlayerSnapshot | null | undefined
  open: boolean
}>()

const emit = defineEmits<{
  close: []
  seek: [seconds: number]
}>()

const notes = ref<VideoNote[]>([])
const draftText = ref('')
const capturedTimestamp = ref<number | null>(null)
const capturedImage = ref<string | null>(null)
const busy = ref(false)
const capturing = ref(false)
const statusError = ref('')
const statusNotice = ref('')
const editingId = ref<string | null>(null)
const editingText = ref('')
const thumbs = ref<Record<string, string>>({})
const previewingNote = ref<VideoNote | null>(null)

const mediaKey = computed(() => {
  const s = props.snapshot
  if (!s) return ''
  return `${s.sourceId || 'local'}:${s.itemId || s.title}`
})

async function refreshNotes() {
  const s = props.snapshot
  if (!s) {
    notes.value = []
    return
  }
  try {
    const list = await listVideoNotes({
      mediaKey: mediaKey.value,
      sourceId: s.sourceId || undefined,
      itemId: s.itemId || undefined,
    })
    notes.value = list
    for (const item of list) {
      if (item.thumbnailFile && !thumbs.value[item.id]) {
        void loadNoteThumbnail(item.thumbnailFile).then((url) => {
          if (url) thumbs.value = { ...thumbs.value, [item.id]: url }
        })
      }
    }
  } catch (err) {
    statusError.value = err instanceof Error ? err.message : '加载笔记失败'
  }
}

async function captureCurrentMoment() {
  const s = props.snapshot
  if (!s || capturing.value) return
  capturing.value = true
  statusError.value = ''
  try {
    const captured = await captureNoteFrame()
    capturedTimestamp.value = captured.positionSeconds
    capturedImage.value = captured.imageDataUrl
  } catch {
    capturedTimestamp.value = Math.max(0, s.position || 0)
    capturedImage.value = null
  } finally {
    capturing.value = false
  }
}

async function saveNote() {
  const s = props.snapshot
  const text = draftText.value.trim()
  if (!s || busy.value) return
  if (!text && !capturedImage.value) return
  busy.value = true
  statusError.value = ''
  statusNotice.value = ''
  try {
    const ts = capturedTimestamp.value ?? Math.max(0, s.position || 0)
    const created = await addVideoNote({
      mediaKey: mediaKey.value,
      sourceId: s.sourceId || 'local',
      itemId: s.itemId || s.displayPath || s.title,
      mediaTitle: s.title || '未命名视频',
      timestampSeconds: ts,
      durationSeconds: s.duration || 0,
      note: text || '关键画面截图',
      imageDataUrl: capturedImage.value,
      playbackTarget: s.serverPlayback
        ? {
            kind: 'server',
            sourceId: s.sourceId,
            itemId: s.itemId,
            mediaSourceId: s.serverPlayback.mediaSourceId,
            title: s.title,
          }
        : s.displayPath && s.sourceId === 'local'
          ? {
              kind: 'file',
              sourceId: s.sourceId,
              itemId: s.itemId,
              path: s.displayPath,
              title: s.title,
            }
          : {
              kind: 'catalog',
              sourceId: s.sourceId,
              itemId: s.itemId,
              title: s.title,
            },
    })
    draftText.value = ''
    capturedTimestamp.value = null
    capturedImage.value = null
    statusNotice.value = created.thumbnailFile
      ? '已保存笔记与截图（可在主界面「视频笔记」查看或打开截图目录）'
      : '已保存笔记'
    await refreshNotes()
  } catch (err) {
    statusError.value = err instanceof Error ? err.message : '保存笔记失败'
  } finally {
    busy.value = false
  }
}

async function revealThumb(note: VideoNote) {
  if (!note.thumbnailFile) return
  try {
    await revealNoteThumbnail(note.thumbnailFile)
  } catch (err) {
    statusError.value = err instanceof Error ? err.message : '无法打开截图位置'
  }
}

function beginEdit(note: VideoNote) {
  editingId.value = note.id
  editingText.value = note.note
}

async function commitEdit(note: VideoNote) {
  const text = editingText.value.trim()
  if (!text) return
  await updateVideoNote(note.id, text)
  editingId.value = null
  await refreshNotes()
}

async function remove(note: VideoNote) {
  await deleteVideoNote(note.id)
  await refreshNotes()
}

watch(
  () => [props.open, props.snapshot?.sessionId, props.snapshot?.itemId],
  ([isOpen]) => {
    if (isOpen) {
      void refreshNotes()
      if (capturedTimestamp.value == null) {
        void captureCurrentMoment()
      }
    }
  },
  { immediate: true },
)

let unlisten: (() => void) | undefined
onMounted(async () => {
  if (!isNative()) return
  try {
    unlisten = await listen('video-notes:changed', () => {
      if (props.open) void refreshNotes()
    })
  } catch {
    // ignore listener failures in preview mode
  }
})
onUnmounted(() => {
  unlisten?.()
})
</script>

<template>
  <aside
    v-if="open"
    class="player-notes-drawer"
    data-testid="player-notes-drawer"
    data-window-no-drag
    @click.stop
  >
    <header class="notes-drawer-header">
      <div class="notes-drawer-title">
        <NotebookPen :size="16" />
        <span>视频笔记</span>
      </div>
      <button type="button" class="notes-close-btn" aria-label="关闭笔记面板" @click="emit('close')">
        <X :size="16" />
      </button>
    </header>

    <section class="notes-composer">
      <div class="notes-capture-row">
        <button type="button" class="notes-capture-btn" :disabled="capturing" @click="captureCurrentMoment">
          <Camera :size="14" />
          <span>{{ capturing ? '截取中...' : '截取当前画面' }}</span>
        </button>
        <span class="notes-ts-pill">
          {{ formatNoteTime(capturedTimestamp ?? (snapshot?.position || 0)) }}
        </span>
      </div>
      <img v-if="capturedImage" :src="capturedImage" alt="当前视频帧" class="notes-preview-img" />
      <textarea
        v-model="draftText"
        rows="3"
        class="notes-textarea"
        placeholder="记录此刻的想法、台词或重点..."
        @keydown.meta.enter.prevent="saveNote"
        @keydown.ctrl.enter.prevent="saveNote"
      />
      <p v-if="statusError" class="notes-error">{{ statusError }}</p>
      <p v-else-if="statusNotice" class="notes-notice">{{ statusNotice }}</p>
      <div class="notes-submit-row">
        <span class="notes-shortcut-hint">Cmd/Ctrl + Enter 保存</span>
        <button
          type="button"
          class="notes-save-btn"
          :disabled="busy || (!draftText.trim() && !capturedImage)"
          @click="saveNote"
        >
          {{ busy ? '保存中...' : '保存笔记' }}
        </button>
      </div>
    </section>

    <section class="notes-list">
      <p v-if="notes.length === 0" class="notes-empty">当前视频还没有笔记</p>
      <article v-for="item in notes" :key="item.id" class="notes-card">
        <button type="button" class="notes-card-head" @click="emit('seek', item.timestampSeconds)">
          <span class="notes-card-time">{{ formatNoteTime(item.timestampSeconds) }}</span>
          <span class="notes-card-jump"><Play :size="12" /> 跳转</span>
        </button>
        <img
          v-if="thumbs[item.id]"
          :src="thumbs[item.id]"
          :alt="item.note"
          class="notes-card-thumb"
          title="点击查看大图"
          @click="previewingNote = item"
        />
        <template v-if="editingId === item.id">
          <textarea v-model="editingText" rows="2" class="notes-textarea compact" />
          <div class="notes-card-actions">
            <button type="button" class="notes-action-link" @click="editingId = null">取消</button>
            <button type="button" class="notes-action-link primary" @click="commitEdit(item)">保存</button>
          </div>
        </template>
        <template v-else>
          <p class="notes-card-text">{{ item.note }}</p>
          <div class="notes-card-actions">
            <button v-if="item.thumbnailFile" type="button" class="notes-icon-btn" title="查看截图" @click="previewingNote = item">
              <ImageIcon :size="13" />
            </button>
            <button v-if="item.thumbnailFile" type="button" class="notes-icon-btn" title="在文件夹中显示截图" @click="revealThumb(item)">
              <FolderOpen :size="13" />
            </button>
            <button type="button" class="notes-icon-btn" title="编辑" @click="beginEdit(item)">
              <Pencil :size="13" />
            </button>
            <button type="button" class="notes-icon-btn danger" title="删除" @click="remove(item)">
              <Trash2 :size="13" />
            </button>
          </div>
        </template>
      </article>
    </section>

    <div v-if="previewingNote" class="notes-preview-backdrop" @click.self="previewingNote = null">
      <div class="notes-preview-modal">
        <div class="notes-preview-head">
          <span>{{ formatNoteTime(previewingNote.timestampSeconds) }} · {{ previewingNote.note }}</span>
          <button type="button" class="notes-close-btn" @click="previewingNote = null"><X :size="15" /></button>
        </div>
        <img v-if="thumbs[previewingNote.id]" :src="thumbs[previewingNote.id]" :alt="previewingNote.note" class="notes-preview-full" />
        <div class="notes-preview-actions">
          <button v-if="previewingNote.thumbnailFile" type="button" class="notes-action-link primary" @click="revealThumb(previewingNote)">
            在文件夹中显示
          </button>
          <button type="button" class="notes-action-link" @click="emit('seek', previewingNote.timestampSeconds); previewingNote = null">
            跳转播放
          </button>
        </div>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.player-notes-drawer {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(360px, 42vw);
  z-index: 2150;
  display: flex;
  flex-direction: column;
  background: rgba(18, 20, 26, 0.94);
  backdrop-filter: blur(18px);
  border-left: 1px solid rgba(255, 255, 255, 0.14);
  color: #f3f4f6;
}
.notes-drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}
.notes-drawer-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
}
.notes-drawer-title svg {
  color: var(--bp-brand-primary, #8b5cf6);
}
.notes-close-btn {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 999px;
  border: 0;
  background: rgba(255, 255, 255, 0.08);
  color: inherit;
  cursor: pointer;
}
.notes-composer {
  padding: 12px 16px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.notes-capture-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.notes-capture-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.07);
  color: inherit;
  font-size: 12px;
  cursor: pointer;
}
.notes-ts-pill {
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--bp-brand-primary, #8b5cf6);
  color: #fff;
}
.notes-preview-img {
  width: 100%;
  max-height: 150px;
  object-fit: cover;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.12);
}
.notes-textarea {
  width: 100%;
  box-sizing: border-box;
  border-radius: 10px;
  padding: 9px 11px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(0, 0, 0, 0.36);
  color: #fff;
  font: inherit;
  font-size: 13px;
  resize: vertical;
}
.notes-textarea.compact {
  margin-top: 8px;
}
.notes-error {
  margin: 0;
  font-size: 12px;
  color: #f87171;
}
.notes-submit-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.notes-shortcut-hint {
  font-size: 11px;
  color: rgba(255, 255, 255, 0.55);
}
.notes-save-btn {
  padding: 6px 14px;
  border-radius: 8px;
  border: 0;
  background: var(--bp-brand-primary, #8b5cf6);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.notes-save-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.notes-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.notes-empty {
  text-align: center;
  color: rgba(255, 255, 255, 0.55);
  font-size: 13px;
  margin: 28px 0;
}
.notes-card {
  border-radius: 10px;
  padding: 10px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
}
.notes-card-head {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.notes-card-time {
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--bp-brand-primary, #8b5cf6);
}
.notes-card-jump {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.7);
}
.notes-card-thumb {
  width: 100%;
  margin-top: 8px;
  border-radius: 6px;
  max-height: 128px;
  object-fit: cover;
  cursor: pointer;
}
.notes-card-text {
  margin: 8px 0 0;
  font-size: 13px;
  line-height: 1.45;
  white-space: pre-wrap;
}
.notes-card-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 6px;
}
.notes-icon-btn {
  border: 0;
  background: transparent;
  color: rgba(255, 255, 255, 0.65);
  cursor: pointer;
  padding: 4px;
}
.notes-icon-btn:hover {
  color: #fff;
}
.notes-icon-btn.danger:hover {
  color: #ef4444;
}
.notes-action-link {
  border: 0;
  background: transparent;
  color: rgba(255, 255, 255, 0.75);
  font-size: 12px;
  cursor: pointer;
}
.notes-action-link.primary {
  color: var(--bp-brand-primary, #8b5cf6);
  font-weight: 600;
}
.notes-notice {
  margin: 6px 0 0;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.78);
}
.notes-preview-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2300;
  background: rgba(0, 0, 0, 0.72);
  display: grid;
  place-items: center;
  padding: 20px;
}
.notes-preview-modal {
  width: min(760px, 90vw);
  background: #161820;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 14px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.notes-preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
}
.notes-preview-full {
  width: 100%;
  max-height: 68vh;
  object-fit: contain;
  border-radius: 8px;
  background: #000;
}
.notes-preview-actions {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
}
</style>
