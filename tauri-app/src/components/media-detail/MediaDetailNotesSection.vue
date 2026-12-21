<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Download, FolderOpen, Image as ImageIcon, NotebookPen, Pencil, Play, Trash2 } from 'lucide-vue-next'
import {
  deleteVideoNote,
  exportVideoNotesMarkdown,
  formatNoteTime,
  loadNoteThumbnail,
  revealNoteThumbnail,
  updateVideoNote,
  type VideoNote,
} from '@/features/video-notes/store'

const props = defineProps<{
  notes: VideoNote[]
  mediaTitle: string
  mediaKey?: string
}>()

const emit = defineEmits<{
  playAt: [note: VideoNote]
  changed: []
}>()

const editingNote = ref<VideoNote | null>(null)
const editingText = ref('')
const previewingNote = ref<VideoNote | null>(null)
const thumbs = ref<Record<string, string>>({})
const statusMessage = ref('')

const sortedNotes = computed(() =>
  [...props.notes].sort((a, b) => a.timestampSeconds - b.timestampSeconds),
)

watch(
  () => props.notes,
  (list) => {
    for (const item of list) ensureThumb(item)
  },
  { immediate: true },
)

function ensureThumb(note: VideoNote) {
  if (!note.thumbnailFile || thumbs.value[note.id]) return
  void loadNoteThumbnail(note.thumbnailFile).then((url) => {
    if (url) thumbs.value = { ...thumbs.value, [note.id]: url }
  })
}

function startEdit(note: VideoNote) {
  editingNote.value = note
  editingText.value = note.note
}

async function saveEdit() {
  if (!editingNote.value || !editingText.value.trim()) return
  await updateVideoNote(editingNote.value.id, editingText.value.trim())
  editingNote.value = null
  emit('changed')
}

async function remove(note: VideoNote) {
  await deleteVideoNote(note.id)
  emit('changed')
}

async function openThumbLocation(note: VideoNote) {
  if (!note.thumbnailFile) return
  try {
    await revealNoteThumbnail(note.thumbnailFile)
  } catch {
    statusMessage.value = '无法打开截图位置'
    window.setTimeout(() => { statusMessage.value = '' }, 2400)
  }
}

async function copyMarkdown() {
  const md = await exportVideoNotesMarkdown(props.mediaKey)
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(md)
    statusMessage.value = '已复制 Markdown 笔记'
  } else {
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${props.mediaTitle || 'video-notes'}.md`
    link.click()
    URL.revokeObjectURL(url)
    statusMessage.value = '已导出 Markdown 笔记'
  }
  window.setTimeout(() => {
    statusMessage.value = ''
  }, 2400)
}
</script>

<template>
  <section v-if="sortedNotes.length > 0" class="detail-notes-section" data-testid="detail-video-notes">
    <div class="detail-notes-header">
      <div class="detail-notes-title">
        <NotebookPen :size="18" />
        <h3>视频笔记</h3>
        <span class="detail-notes-count">{{ sortedNotes.length }}</span>
      </div>
      <div class="detail-notes-actions">
        <span v-if="statusMessage" class="detail-notes-status">{{ statusMessage }}</span>
        <button type="button" class="detail-notes-export" @click="copyMarkdown">
          <Download :size="14" />
          <span>导出 Markdown</span>
        </button>
      </div>
    </div>

    <div class="detail-notes-rail">
      <article
        v-for="note in sortedNotes"
        :key="note.id"
        class="detail-note-card"
        @mouseenter="ensureThumb(note)"
      >
        <button type="button" class="detail-note-thumb-btn" @click="emit('playAt', note)">
          <img
            v-if="thumbs[note.id]"
            :src="thumbs[note.id]"
            :alt="note.note"
            class="detail-note-thumb"
          />
          <div v-else class="detail-note-thumb detail-note-thumb-fallback">
            <Play :size="20" />
          </div>
          <span class="detail-note-badge">{{ formatNoteTime(note.timestampSeconds) }}</span>
        </button>

        <div class="detail-note-body">
          <p v-if="note.episodeLabel" class="detail-note-ep">{{ note.episodeLabel }}</p>
          <p class="detail-note-text" :title="note.note">{{ note.note }}</p>
          <div class="detail-note-footer">
            <button v-if="note.thumbnailFile" type="button" class="detail-note-icon-btn" title="查看截图" @click="previewingNote = note">
              <ImageIcon :size="13" />
            </button>
            <button v-if="note.thumbnailFile" type="button" class="detail-note-icon-btn" title="在文件夹中显示截图" @click="openThumbLocation(note)">
              <FolderOpen :size="13" />
            </button>
            <button type="button" class="detail-note-icon-btn" title="编辑笔记" @click="startEdit(note)">
              <Pencil :size="13" />
            </button>
            <button type="button" class="detail-note-icon-btn danger" title="删除笔记" @click="remove(note)">
              <Trash2 :size="13" />
            </button>
          </div>
        </div>
      </article>
    </div>

    <div v-if="previewingNote" class="detail-note-editor-backdrop" @click.self="previewingNote = null">
      <div class="detail-note-editor-modal" style="width: min(760px, 92vw)">
        <h4>{{ mediaTitle }} · {{ formatNoteTime(previewingNote.timestampSeconds) }}</h4>
        <img
          v-if="thumbs[previewingNote.id]"
          :src="thumbs[previewingNote.id]"
          :alt="previewingNote.note"
          style="width: 100%; max-height: 62vh; object-fit: contain; border-radius: 10px; background: #000;"
        />
        <p style="margin: 10px 0 0; font-size: 13px; opacity: 0.8;">{{ previewingNote.note }}</p>
        <div class="detail-note-editor-actions">
          <button v-if="previewingNote.thumbnailFile" type="button" class="detail-note-btn-secondary" @click="openThumbLocation(previewingNote)">在文件夹中显示</button>
          <button type="button" class="detail-note-btn-secondary" @click="previewingNote = null">关闭</button>
          <button type="button" class="detail-note-btn-primary" @click="emit('playAt', previewingNote); previewingNote = null">从此处播放</button>
        </div>
      </div>
    </div>

    <div v-if="editingNote" class="detail-note-editor-backdrop" @click.self="editingNote = null">
      <div class="detail-note-editor-modal">
        <h4>编辑笔记 · {{ formatNoteTime(editingNote.timestampSeconds) }}</h4>
        <textarea v-model="editingText" rows="4" class="detail-note-textarea" />
        <div class="detail-note-editor-actions">
          <button type="button" class="detail-note-btn-secondary" @click="editingNote = null">取消</button>
          <button type="button" class="detail-note-btn-primary" @click="saveEdit">保存</button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.detail-notes-section {
  margin: 20px 0 12px;
}
.detail-notes-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.detail-notes-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.detail-notes-title h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}
.detail-notes-title svg {
  color: var(--bp-brand-primary);
}
.detail-notes-count {
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--bp-surface-subtle, rgba(255, 255, 255, 0.08));
  color: var(--bp-text-secondary);
}
.detail-notes-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}
.detail-notes-status {
  font-size: 12px;
  color: var(--bp-brand-primary);
}
.detail-notes-export {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid var(--bp-border-subtle, rgba(255, 255, 255, 0.14));
  background: var(--bp-surface-subtle, rgba(255, 255, 255, 0.06));
  color: inherit;
  font-size: 12px;
  cursor: pointer;
}
.detail-notes-export:hover {
  border-color: var(--bp-brand-primary);
  color: var(--bp-brand-primary);
}
.detail-notes-rail {
  display: flex;
  gap: 14px;
  overflow-x: auto;
  padding-bottom: 6px;
}
.detail-note-card {
  width: 244px;
  flex-shrink: 0;
  border-radius: 12px;
  overflow: hidden;
  border: 1px solid var(--bp-border-subtle, rgba(255, 255, 255, 0.12));
  background: var(--bp-surface-elevated, rgba(255, 255, 255, 0.05));
}
.detail-note-thumb-btn {
  position: relative;
  display: block;
  width: 100%;
  padding: 0;
  border: 0;
  background: #0d1016;
  cursor: pointer;
}
.detail-note-thumb {
  width: 100%;
  height: 132px;
  object-fit: cover;
  display: block;
}
.detail-note-thumb-fallback {
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgba(255, 255, 255, 0.65);
}
.detail-note-badge {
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
.detail-note-body {
  padding: 10px 12px;
}
.detail-note-ep {
  margin: 0 0 4px;
  font-size: 11px;
  color: var(--bp-brand-primary);
}
.detail-note-text {
  margin: 0;
  font-size: 13px;
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.detail-note-footer {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 8px;
}
.detail-note-icon-btn {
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
.detail-note-icon-btn:hover {
  background: var(--bp-surface-hover, rgba(255, 255, 255, 0.08));
  color: var(--bp-text-primary);
}
.detail-note-icon-btn.danger:hover {
  color: #ef4444;
}
.detail-note-editor-backdrop {
  position: fixed;
  inset: 0;
  z-index: 3000;
  background: rgba(0, 0, 0, 0.56);
  display: grid;
  place-items: center;
}
.detail-note-editor-modal {
  width: min(460px, 90vw);
  border-radius: 14px;
  padding: 18px;
  background: var(--bp-surface-elevated, #1c1e24);
  border: 1px solid var(--bp-border-subtle, rgba(255, 255, 255, 0.14));
}
.detail-note-editor-modal h4 {
  margin: 0 0 12px;
  font-size: 15px;
}
.detail-note-textarea {
  width: 100%;
  box-sizing: border-box;
  border-radius: 10px;
  padding: 10px 12px;
  border: 1px solid var(--bp-border-subtle, rgba(255, 255, 255, 0.16));
  background: var(--bp-surface-canvas, #12141a);
  color: inherit;
  font: inherit;
  resize: vertical;
}
.detail-note-editor-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}
.detail-note-btn-secondary,
.detail-note-btn-primary {
  padding: 7px 14px;
  border-radius: 8px;
  border: 0;
  cursor: pointer;
  font: inherit;
}
.detail-note-btn-secondary {
  background: var(--bp-surface-subtle, rgba(255, 255, 255, 0.08));
  color: inherit;
}
.detail-note-btn-primary {
  background: var(--bp-brand-primary);
  color: var(--bp-brand-on-primary, #fff);
  font-weight: 600;
}
</style>
