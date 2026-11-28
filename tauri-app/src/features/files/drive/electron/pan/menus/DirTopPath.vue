<script setup lang='ts'>
import IconFont from '@/features/files/electron/IconFont.vue'
import { usePanTreeStore, useSettingStore } from '@/features/files/drive/ports'
import { PanDAL } from '@/features/files/drive/ports'

const pantreeStore = usePanTreeStore()
const settingStore = useSettingStore()
const selectDir = (drive_id: string, file_id: string, album_id: string) => {
  PanDAL.aTreeScrollToDir(file_id)
  PanDAL.aReLoadOneDirToShow(drive_id, file_id, true, album_id)
}
</script>

<template>
  <div style='min-height: 26px; max-width: 100%; flex-shrink: 0; flex-grow: 0'>
    <div class='toppannav' :style="{ display: settingStore.uiShowPanPath ? '' : 'none' }">
      <div v-for='(item, index) in pantreeStore.selectDirPath' :key='item.file_id' class='toppannavitem'
           :title='item.name'>
        <a-dropdown v-if='index == 0' class='rightmenu' trigger='click' position='bl'>
          <button type="button" class="pan-root-nav-button" :aria-label="'目录导航：' + item.name" aria-haspopup="menu">{{ item.name }}</button>
          <template #content>
            <a-doption v-for='option in [...pantreeStore.selectDirPath,...pantreeStore.navigationOptions.filter(option=>!pantreeStore.selectDirPath.some(item=>item.file_id===option.file_id))]' :key="'drop' + option.file_id"
                       role='menuitem' tabindex='0' :aria-label='option.name'
                       @keydown.enter.prevent='() => selectDir(option.drive_id, option.file_id, item.album_id || "")'
                       @keydown.space.prevent='() => selectDir(option.drive_id, option.file_id, item.album_id || "")'
                       @click='() => selectDir(option.drive_id, option.file_id, item.album_id || "")'>
              <template #icon><IconFont :name="option.icon || 'iconfile-folder'" /></template>
              <template #default>{{ option.name }}</template>
            </a-doption>
          </template>
        </a-dropdown>
        <span v-else @click='() => selectDir(item.drive_id, item.file_id, item.album_id || "")'>
          <IconFont class="pan-path-separator" name="iconarrow-right-1-icon" :size="16" aria-hidden="true" />
          {{ item.name.length > 30 ? item.name.substring(0, 27) + '...' : item.name }}
        </span>
      </div>
    </div>
  </div>
</template>
<style>
.toppannav {
  display: flex;
  flex-direction: row;
  flex-wrap: nowrap;
  width: 100%;
  height: 26px;
  padding: 4px 0 0 0;
  overflow: hidden;
  flex-shrink: 0;
  flex-grow: 0;
}

.toppannavitem {
  flex-grow: 0;
  flex-shrink: 1;
  min-width: 40px;
  max-width: 258px;
  height: 20px;
  padding-right: 4px;
  overflow: hidden;
  line-height: 20px;
  white-space: nowrap;
  text-overflow: ellipsis;
  cursor: pointer;
  color: rgba(var(--primary-6), 0.8);
}

.toppannavitem > span {
  line-height: 20px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.toppannavitem:hover {
  color: rgb(var(--primary-6));
  background: rgba(var(--primary-6), 0.1);
  border-radius: 4px;
}

.pan-path-separator {
  color: var(--color-text-3);
  vertical-align: middle;
  margin-right: 2px;
}

.toppannavitem:first-child,
.toppannavitem:last-child {
  flex-shrink: 0 !important;
}

.toppannavitem:last-child {
  max-width: 400px;
  color: rgb(var(--primary-6));
}

.toppannavitem:last-of-type:last-child {
  max-width: 600px;
}

.arco-dropdown-option-content {
  max-width: 446px;
  display: inline-block;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>

<style>
.pan-root-nav-button {
  font: inherit; color: inherit; cursor: pointer;
  background: transparent !important; box-shadow: none !important;
  border: 0 !important; border-radius: 0 !important;
  padding: 0 4px !important; min-height: 0; line-height: 20px;
}
</style>
