<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { listen } from '@tauri-apps/api/event'
import { Download, FolderOpen, Image as ImageIcon, NotebookPen, Pencil, Play, Search, Trash2 } from 'lucide-vue-next'
import {
  armVideoNoteSeek,
  deleteVideoNote,
  exportVideoNotesMarkdown,
  formatNoteTime,
  listVideoNotes,
  loadNoteThumbnail,
  revealNoteThumbnail,
  updateVideoNote,
  type VideoNote,
} from './store'
import { useVideoCatalog } from '@/features/library/catalog'
import { isNative, nativeCall, playFile } from '@/platform/native'

const notes = ref<VideoNote[]>([])
const query = ref('')
const loading = ref(false)
const thumbs = ref<Record<string, string>>({})
const statusMessage = ref('')
const editingNote = ref<VideoNote | null>(null)
const editingText = ref('')
const previewingNote = ref<VideoNote | null>(null)
const viewMode = ref<'gallery' | 'notes'>('gallery')

const screenshotNotes = computed(() =>
  filteredGroups.value.flatMap((g) => g.notes).filter((n) => Boolean(n.thumbnailFile)),
)

const catalog = useVideoCatalog()

async function refresh() {
  loading.value = true
  try {
    const items = await listVideoNotes()
    const safeItems = Array.isArray(items) ? items : []
    notes.value = safeItems
    for (const item of safeItems) {
      if (item.thumbnailFile && !thumbs.value[item.id]) {
        void loadNoteThumbnail(item.thumbnailFile).then((url) => {
          if (url) thumbs.value = { ...thumbs.value, [item.id]: url }
        })
      }
    }
  } finally {
    loading.value = false
  }
}

const filteredGroups = computed(() => {
  const q = query.value.trim().toLowerCase()
  const filtered = q
    ? notes.value.filter(
        (n) =>
          n.mediaTitle.toLowerCase().includes(q) ||
          n.note.toLowerCase().includes(q) ||
          (n.episodeLabel?.toLowerCase().includes(q) ?? false),
      )
    : notes.value
  const map = new Map<string, { title: string; mediaKey: string; notes: VideoNote[] }>()
  for (const item of filtered) {
    const group = map.get(item.mediaKey) ?? {
      title: item.mediaTitle,
      mediaKey: item.mediaKey,
      notes: [],
    }
    group.notes.push(item)
    map.set(item.mediaKey, group)
  }
  return [...map.values()].map((g) => ({
    ...g,
    notes: [...g.notes].sort((a, b) => a.timestampSeconds - b.timestampSeconds),
  }))
})

async function playAtNote(note: VideoNote) {
  await armVideoNoteSeek(note)
  const matched = catalog.items.find(
    (item) =>
      (item.sourceId === note.sourceId && item.fileId === note.itemId) ||
      item.id === note.itemId ||
      item.id === note.mediaKey,
  )
  if (matched) {
    await catalog.play(matched)
    return
  }
  if (note.playbackTarget?.kind === 'file' && note.playbackTarget.path) {
    await playFile(note.playbackTarget.path)
    return
  }
  if (note.sourceId && note.itemId && note.sourceId !== 'local') {
    await nativeCall('player_open_source_queue', {
      accountId: note.sourceId,
      entries: [
        {
          fileId: note.itemId,
          title: note.mediaTitle,
          subtitles: [],
        },
      ],
      index: 0,
    })
    return
  }
  statusMessage.value = '未找到可播放的关联视频文件'
}

async function copyMarkdown(mediaKey?: string, title?: string) {
  const md = await exportVideoNotesMarkdown(mediaKey)
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(md)
    statusMessage.value = '已复制 Markdown 笔记'
  } else {
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${title || 'boxplayer-notes'}.md`
    a.click()
    URL.revokeObjectURL(url)
    statusMessage.value = '已导出 Markdown 笔记'
  }
  window.setTimeout(() => {
    statusMessage.value = ''
  }, 2400)
}

function startEdit(note: VideoNote) {
  editingNote.value = note
  editingText.value = note.note
}

async function saveEdit() {
  if (!editingNote.value || !editingText.value.trim()) return
  await updateVideoNote(editingNote.value.id, editingText.value.trim())
  editingNote.value = null
  await refresh()
}

async function remove(note: VideoNote) {
  await deleteVideoNote(note.id)
  await refresh()
}

async function openThumbLocation(note: VideoNote) {
  if (!note.thumbnailFile) return
  try {
    await revealNoteThumbnail(note.thumbnailFile)
  } catch (err) {
    statusMessage.value = err instanceof Error ? err.message : '无法打开截图位置'
    window.setTimeout(() => { statusMessage.value = '' }, 2400)
  }
}

function downloadThumb(note: VideoNote) {
  const dataUrl = thumbs.value[note.id]
  if (!dataUrl) return
  const a = document.createElement('a')
  a.href = dataUrl
  a.download = `${note.mediaTitle || 'screenshot'}-${formatNoteTime(note.timestampSeconds).replace(/:/g, '-')}.png`
  a.click()
}

let unlisten: (() => void) | undefined
onMounted(async () => {
  await refresh()
  if (isNative()) {
    try {
      unlisten = await listen('video-notes:changed', () => void refresh())
    } catch {
      // ignore in browser preview
    }
  }
})
onUnmounted(() => {
  unlisten?.()
})
</script>

<template>
  <section class="video-notes-workspace" data-testid="video-notes-workspace">
    <div class="notes-ws-toolbar">
      <label class="notes-ws-search">
        <Search :size="15" />
        <input v-model="query" type="search" placeholder="搜索视频标题或笔记内容..." />
      </label>
      <div class="notes-ws-toolbar-right">
        <div class="notes-ws-mode-switch" role="tablist">
          <button type="button" :class="{ active: viewMode === 'gallery' }" @click="viewMode = 'gallery'">截图画廊</button>
          <button type="button" :class="{ active: viewMode === 'notes' }" @click="viewMode = 'notes'">全部笔记</button>
        </div>
        <span v-if="statusMessage" class="notes-ws-status">{{ statusMessage }}</span>
        <button
          v-if="notes.length > 0"
          type="button"
          class="notes-ws-export-all"
          @click="copyMarkdown()"
        >
          <Download :size="14" />
          <span>全部导出 Markdown</span>
        </button>
      </div>
    </div>

    <div v-if="!loading && filteredGroups.length === 0" class="notes-ws-empty">
      <NotebookPen :size="36" />
      <h3>{{ query ? '没有匹配的记录' : '暂无视频笔记与截图' }}</h3>
      <p>在播放视频时点击右上角“截图”或“笔记”按钮即可自动保存画面与时间戳，点击截图可查看大图、打开文件位置或跳转播放。</p>
    </div>

    <div v-else-if="viewMode === 'gallery'" class="notes-ws-gallery-grid">
      <p v-if="screenshotNotes.length === 0" class="notes-ws-empty-inline">当前筛选下暂无截图，可切换到“全部笔记”查看文字记录。</p>
      <article v-for="note in screenshotNotes" :key="note.id" class="notes-ws-card">
        <button type="button" class="notes-ws-thumb-wrap" @click="previewingNote = note">
          <img
            v-if="thumbs[note.id]"
            :src="thumbs[note.id]"
            :alt="note.note"
            class="notes-ws-thumb"
          />
          <div v-else class="notes-ws-thumb notes-ws-thumb-empty">
            <ImageIcon :size="22" />
          </div>
          <span class="notes-ws-time">{{ formatNoteTime(note.timestampSeconds) }}</span>
        </button>
        <div class="notes-ws-card-body">
          <p class="notes-ws-ep">{{ note.mediaTitle }}<template v-if="note.episodeLabel"> · {{ note.episodeLabel }}</template></p>
          <p class="notes-ws-text">{{ note.note }}</p>
          <div class="notes-ws-card-footer">
            <button type="button" class="notes-ws-icon" title="从此处播放" @click="playAtNote(note)">
              <Play :size="13" />
            </button>
            <button type="button" class="notes-ws-icon" title="在文件夹中显示截图" @click="openThumbLocation(note)">
              <FolderOpen :size="13" />
            </button>
            <button type="button" class="notes-ws-icon" title="编辑" @click="startEdit(note)">
              <Pencil :size="13" />
            </button>
            <button type="button" class="notes-ws-icon danger" title="删除" @click="remove(note)">
              <Trash2 :size="13" />
            </button>
          </div>
        </div>
      </article>
    </div>

    <div v-else class="notes-ws-groups">
      <section v-for="group in filteredGroups" :key="group.mediaKey" class="notes-ws-group">
        <div class="notes-ws-group-header">
          <div>
            <h2>{{ group.title }}</h2>
            <span>{{ group.notes.length }} 条笔记</span>
          </div>
          <button
            type="button"
            class="notes-ws-group-export"
            @click="copyMarkdown(group.mediaKey, group.title)"
          >
            <Download :size="13" />
            <span>导出本片</span>
          </button>
        </div>

        <div class="notes-ws-grid">
          <article v-for="note in group.notes" :key="note.id" class="notes-ws-card">
            <button type="button" class="notes-ws-thumb-wrap" @click="playAtNote(note)">
              <img
                v-if="thumbs[note.id]"
                :src="thumbs[note.id]"
                :alt="note.note"
                class="notes-ws-thumb"
              />
              <div v-else class="notes-ws-thumb notes-ws-thumb-empty">
                <Play :size="22" />
              </div>
              <span class="notes-ws-time">{{ formatNoteTime(note.timestampSeconds) }}</span>
            </button>
            <div class="notes-ws-card-body">
              <p v-if="note.episodeLabel" class="notes-ws-ep">{{ note.episodeLabel }}</p>
              <p class="notes-ws-text">{{ note.note }}</p>
              <div class="notes-ws-card-footer">
                <button v-if="note.thumbnailFile" type="button" class="notes-ws-icon" title="查看截图" @click="previewingNote = note">
                  <ImageIcon :size="13" />
                </button>
                <button v-if="note.thumbnailFile" type="button" class="notes-ws-icon" title="在文件夹中显示截图" @click="openThumbLocation(note)">
                  <FolderOpen :size="13" />
                </button>
                <button type="button" class="notes-ws-icon" title="编辑" @click="startEdit(note)">
                  <Pencil :size="13" />
                </button>
                <button type="button" class="notes-ws-icon danger" title="删除" @click="remove(note)">
                  <Trash2 :size="13" />
                </button>
              </div>
            </div>
          </article>
        </div>
      </section>
    </div>

    <div v-if="previewingNote" class="notes-ws-modal-backdrop" @click.self="previewingNote = null">
      <div class="notes-ws-modal notes-ws-preview-modal">
        <h4>{{ previewingNote.mediaTitle }} · {{ formatNoteTime(previewingNote.timestampSeconds) }}</h4>
        <img
          v-if="thumbs[previewingNote.id]"
          :src="thumbs[previewingNote.id]"
          :alt="previewingNote.note"
          class="notes-ws-preview-img"
        />
        <p class="notes-ws-preview-text">{{ previewingNote.note }}</p>
        <div class="notes-ws-modal-actions">
          <button v-if="previewingNote.thumbnailFile" type="button" class="notes-ws-btn-secondary" @click="openThumbLocation(previewingNote)">在文件夹中显示</button>
          <button v-if="thumbs[previewingNote.id]" type="button" class="notes-ws-btn-secondary" @click="downloadThumb(previewingNote)">另存为图片</button>
          <button type="button" class="notes-ws-btn-secondary" @click="previewingNote = null">关闭</button>
          <button type="button" class="notes-ws-btn-primary" @click="playAtNote(previewingNote); previewingNote = null">从此处播放</button>
        </div>
      </div>
    </div>

    <div v-if="editingNote" class="notes-ws-modal-backdrop" @click.self="editingNote = null">
      <div class="notes-ws-modal">
        <h4>编辑笔记 · {{ formatNoteTime(editingNote.timestampSeconds) }}</h4>
        <textarea v-model="editingText" rows="4" class="notes-ws-textarea" />
        <div class="notes-ws-modal-actions">
          <button type="button" class="notes-ws-btn-secondary" @click="editingNote = null">取消</button>
          <button type="button" class="notes-ws-btn-primary" @click="saveEdit">保存</button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.video-notes-workspace {
  padding: 20px 28px 36px;
  overflow-y: auto;
  height: 100%;
  box-sizing: border-box;
}
.notes-ws-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 22px;
}
.notes-ws-search {
  display: flex;
  align-items: center;
  gap: 8px;
  width: min(360px, 100%);
  padding: 8px 12px;
  border-radius: 999px;
  border: 1px solid var(--bp-border-subtle);
  background: var(--bp-surface-subtle);
  color: var(--bp-text-secondary);
}
.notes-ws-search input {
  width: 100%;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--bp-text-primary);
  font: inherit;
}
.notes-ws-toolbar-right {
  display: flex;
  align-items: center;
  gap: 12px;
}
.notes-ws-status {
  font-size: 12px;
  color: var(--bp-brand-primary);
}
.notes-ws-export-all,
.notes-ws-group-export {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 14px;
  border-radius: 999px;
  border: 1px solid var(--bp-border-subtle);
  background: var(--bp-surface-subtle);
  color: var(--bp-text-primary);
  font-size: 12px;
  cursor: pointer;
}
.notes-ws-export-all:hover,
.notes-ws-group-export:hover {
  border-color: var(--bp-brand-primary);
  color: var(--bp-brand-primary);
}
.notes-ws-empty {
  min-height: 50vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--bp-text-secondary);
}
.notes-ws-empty svg {
  color: var(--bp-brand-primary);
}
.notes-ws-empty h3 {
  margin: 0;
  color: var(--bp-text-primary);
}
.notes-ws-groups {
  display: flex;
  flex-direction: column;
  gap: 28px;
}
.notes-ws-group-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.notes-ws-group-header h2 {
  margin: 0;
  font-size: 17px;
}
.notes-ws-group-header span {
  font-size: 12px;
  color: var(--bp-text-secondary);
}
.notes-ws-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: 16px;
}
.notes-ws-card {
  border-radius: 12px;
  overflow: hidden;
  border: 1px solid var(--bp-border-subtle);
  background: var(--bp-surface-elevated);
}
.notes-ws-thumb-wrap {
  position: relative;
  display: block;
  width: 100%;
  border: 0;
  padding: 0;
  background: #0d1016;
  cursor: pointer;
}
.notes-ws-thumb {
  width: 100%;
  height: 132px;
  object-fit: cover;
  display: block;
}
.notes-ws-thumb-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgba(255, 255, 255, 0.65);
}
.notes-ws-time {
  position: absolute;
  left: 8px;
  bottom: 8px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.72);
  color: #fff;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
.notes-ws-card-body {
  padding: 10px 12px;
}
.notes-ws-ep {
  margin: 0 0 4px;
  font-size: 11px;
  color: var(--bp-brand-primary);
}
.notes-ws-text {
  margin: 0;
  font-size: 13px;
  line-height: 1.45;
  white-space: pre-wrap;
}
.notes-ws-card-footer {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 8px;
}
.notes-ws-icon {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 6px;
  border: 0;
  background: transparent;
  color: var(--bp-text-secondary);
  cursor: pointer;
}
.notes-ws-icon:hover {
  background: var(--bp-surface-hover);
  color: var(--bp-text-primary);
}
.notes-ws-icon.danger:hover {
  color: #ef4444;
}
.notes-ws-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 3000;
  background: rgba(0, 0, 0, 0.56);
  display: grid;
  place-items: center;
}
.notes-ws-modal {
  width: min(460px, 90vw);
  border-radius: 14px;
  padding: 18px;
  background: var(--bp-surface-elevated);
  border: 1px solid var(--bp-border-subtle);
}
.notes-ws-modal h4 {
  margin: 0 0 12px;
}
.notes-ws-textarea {
  width: 100%;
  box-sizing: border-box;
  border-radius: 10px;
  padding: 10px 12px;
  border: 1px solid var(--bp-border-subtle);
  background: var(--bp-surface-canvas);
  color: var(--bp-text-primary);
  font: inherit;
}
.notes-ws-modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}
.notes-ws-btn-secondary,
.notes-ws-btn-primary {
  padding: 7px 14px;
  border-radius: 8px;
  border: 0;
  cursor: pointer;
  font: inherit;
}
.notes-ws-btn-secondary {
  background: var(--bp-surface-subtle);
  color: inherit;
}
.notes-ws-btn-primary {
  background: var(--bp-brand-primary);
  color: var(--bp-brand-on-primary, #fff);
  font-weight: 600;
}
.notes-ws-preview-modal {
  width: min(760px, 92vw);
}
.notes-ws-preview-img {
  width: 100%;
  max-height: 64vh;
  object-fit: contain;
  border-radius: 10px;
  background: #000;
}
.notes-ws-preview-text {
  margin: 10px 0 0;
  font-size: 13px;
  color: var(--bp-text-secondary);
}
.notes-ws-mode-switch {
  display: inline-flex;
  padding: 2px;
  border-radius: 999px;
  border: 1px solid var(--bp-border-subtle);
  background: var(--bp-surface-subtle);
}
.notes-ws-mode-switch button {
  border: 0;
  background: transparent;
  color: var(--bp-text-secondary);
  padding: 5px 12px;
  border-radius: 999px;
  font-size: 12px;
  cursor: pointer;
}
.notes-ws-mode-switch button.active {
  background: var(--bp-brand-primary);
  color: var(--bp-brand-on-primary, #fff);
  font-weight: 600;
}
.notes-ws-gallery-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 14px;
}
.notes-ws-empty-inline {
  grid-column: 1 / -1;
  color: var(--bp-text-secondary);
  font-size: 13px;
  text-align: center;
  padding: 36px 0;
}
</style>
