<script setup lang="ts">
import ServerArtwork from '../ServerArtwork.vue'
import MediaPosterPlaceholder from '../../library/electron/MediaPosterPlaceholder.vue'
import PosterRatingBadge from '../../library/electron/PosterRatingBadge.vue'
import type {Account} from '../../sources/contracts'
import type {ServerItem} from '../workspace'
import type {HomeArtworkSource} from '../homeArtwork'
defineProps<{account:Account;items:ServerItem[];title?:string;readArtwork?:HomeArtworkSource['read']}>()
const emit=defineEmits<{play:[item:ServerItem];context:[event:MouseEvent,item:ServerItem]}>()
function t(key:string,params?:{percent:number}){return key==='mediaServer.watchedPercent'?'已观看 '+params?.percent+'%':'继续观看'}
</script>
<template><div class="home-section"><div class="home-section-header"><h4>{{title||'继续观看'}}</h4><span>{{items.length}} 项</span></div><div class="resume-strip"><template v-for="item in items" :key="item.id">        <button
          class="resume-card"
          @click="emit('play',item)" @contextmenu.prevent="emit('context',$event,item)"
        >
          <div class="resume-card-poster media-image-frame" :class="{ 'has-image': !!item.backdropPath||item.imagePath }">
            <ServerArtwork defer-until-visible fit-to-card :read-artwork="readArtwork" :account="account" :path="item.backdropPath||item.imagePath" :alt="item.name"/>
            <div class="media-card-placeholder media-image-placeholder"><MediaPosterPlaceholder kind="resume" /></div>
            <PosterRatingBadge :rating="item.rating" :is-movie="item.kind === 'movie'" />
            <div class="resume-overlay">
              <div class="resume-badge">{{ typeof item.progress === 'number' ? t('mediaServer.watchedPercent', { percent: Math.round(item.progress) }) : t('mediaServer.continueWatching') }}</div>
              <div v-if="typeof item.progress === 'number'" class="media-progress cinematic-progress">
                <div class="media-progress-bar" :style="{ width: `${Math.min(100, Math.max(0, item.progress || 0))}%` }" />
              </div>
            </div>
          </div>
          <div class="resume-card-body">
            <h5>{{ item.name }}</h5>
            <p>{{ item.year ? `${item.year}` : '' }}</p>
          </div>
        </button>
</template></div></div></template><style scoped>
.home-section {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.home-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px;
}

.home-section-header h4 {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--bp-text-primary);
}

.home-section-header span {
  color: var(--bp-text-secondary);
  font-size: 12px;
  font-weight: 600;
  line-height: 36px;
}

.resume-strip {
  display: flex;
  gap: 16px;
  overflow-x: auto;
  padding: 2px 8px 10px;
  scroll-padding-inline: 8px;
}

.resume-error-card {
  width: 320px;
  flex: 0 0 auto;
  padding: 18px;
  border-radius: var(--bp-radius-lg);
  border: 1px solid var(--bp-status-danger-bg);
  background: var(--bp-surface-elevated);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.resume-error-card :deep(.arco-btn) {
  background: var(--bp-surface-subtle);
  border-color: var(--bp-border-subtle);
  color: var(--bp-text-primary);
  box-shadow: var(--bp-elevation-sm);
}

.resume-error-card :deep(.arco-btn:hover) {
  background: var(--bp-surface-hover);
  border-color: var(--bp-border-strong);
  color: var(--bp-text-primary);
  box-shadow: var(--bp-elevation-sm);
}

.resume-error-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--bp-text-primary);
}

.resume-error-text {
  color: var(--bp-text-primary); opacity: 0.56;
  font-size: 13px;
  line-height: 1.6;
}

.resume-skeleton-row {
  display: flex;
  gap: 16px;
}

.resume-skeleton-card {
  width: 320px;
  flex: 0 0 auto;
}

.resume-skeleton-poster {
  width: 320px;
  height: 180px;
  border-radius: var(--bp-radius-lg);
}

.resume-skeleton-line {
  height: 16px;
  border-radius: 999px;
  margin-top: 12px;
}

.resume-skeleton-line.short {
  width: 72%;
}

.skeleton-block {
  background: linear-gradient(90deg, rgba(255, 255, 255, 0.06), rgba(255, 255, 255, 0.1), rgba(255, 255, 255, 0.06));
  background-size: 200% 100%;
  animation: skeletonShimmer 1.4s linear infinite;
}

.resume-card {
  width: 320px;
  flex: 0 0 auto;
  padding: 0;
  border: 0;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: transform 0.24s ease;
}

.resume-context-trigger {
  width: 320px;
  flex: 0 0 auto;
}

.home-card-context-menu {
  min-width: 184px;
  padding: 7px;
  border-radius: var(--bp-radius-lg);
  background: var(--app-overlay-bg);
  border: 1px solid rgba(255, 255, 255, 0.08);
  box-shadow: 0 18px 42px rgba(45, 35, 25, 0.2);
  backdrop-filter: none;
}

.home-card-context-item {
  width: 100%;
  min-height: 36px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--bp-radius-md);
  background: transparent;
  color: var(--bp-text-primary);
  font-size: 16px;
  line-height: 1;
  text-align: left;
  cursor: pointer;
}

.home-card-context-item:hover {
  background: rgba(255, 255, 255, 0.48);
}

.home-card-context-icon {
  width: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-size: 20px;
  color: rgba(18, 18, 18, 0.9);
}

.context-icon-filled {
  width: 18px;
  height: 18px;
  margin: 0 2px;
  border-radius: 999px;
  background: rgba(24, 24, 24, 0.92);
  color: #fff;
  font-size: 11px;
  font-weight: 800;
}

.home-card-context-divider {
  height: 1px;
  margin: 6px 8px;
  background: rgba(24, 24, 24, 0.12);
}

:global(:root.dark) .home-card-context-menu {
  background: var(--bp-surface-overlay);
  border-color: var(--bp-border-subtle);
  box-shadow: var(--bp-elevation-overlay);
}

:global(:root.dark) .home-card-context-item {
  color: var(--bp-text-primary);
}

:global(:root.dark) .home-card-context-item:hover {
  background: var(--bp-surface-hover);
}

:global(:root.dark) .home-card-context-icon {
  color: var(--bp-text-secondary);
}

:global(:root.dark) .context-icon-filled {
  background: var(--bp-brand-primary);
  color: var(--bp-brand-on-primary);
}

:global(:root.dark) .home-card-context-divider {
  background: var(--bp-border-subtle);
}

.resume-card-poster {
  position: relative;
  overflow: hidden;
  border-radius: var(--bp-radius-lg);
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.06);
  box-shadow: 0 20px 42px rgba(15, 23, 42, 0.12);
  width: 320px;
  height: 180px;
  transition: transform 0.24s ease, box-shadow 0.24s ease, border-color 0.24s ease;
}

.media-image-frame .media-image-placeholder {
  display: none;
}

.media-image-frame:not(.has-image) .media-image-placeholder,
.media-image-frame.is-broken .media-image-placeholder {
  display: flex;
}

.media-image-frame.is-broken img {
  display: none;
}

.resume-card-poster img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  transition: transform 0.28s ease;
}

.media-card-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  position: relative;
  background:
    radial-gradient(circle at top, rgba(255, 255, 255, 0.42), transparent 56%),
    linear-gradient(180deg, rgba(226, 232, 240, 0.92) 0%, rgba(203, 213, 225, 0.96) 100%);
  color: transparent;
  user-select: none;
}

.media-card-placeholder::before {
  content: '';
  width: clamp(44px, 22%, 68px);
  height: clamp(44px, 22%, 68px);
  border-radius: 16px;
  background: center / contain no-repeat var(--app-icon-image);
  box-shadow: inset 0 0 0 1px rgba(148, 163, 184, 0.28);
  filter: grayscale(1) brightness(0.72) contrast(0.92);
  opacity: 0.88;
}

.resume-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 12px;
  background: linear-gradient(180deg, rgba(15, 23, 42, 0.18) 0%, rgba(255, 255, 255, 0.04) 45%, rgba(15, 23, 42, 0.75) 100%);
}

.resume-badge {
  width: fit-content;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.72);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
}

.media-progress {
  height: 6px;
  border-radius: 999px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.04);
}

.media-progress-bar {
  height: 100%;
  border-radius: inherit;
  background: var(--bp-brand-primary);
}

.resume-card-body {
  padding: 10px 4px 0;
  transition: transform 0.22s ease;
}

.resume-card-body h5 {
  margin: 0 0 6px;
  font-size: 17px;
  font-weight: 700;
  color: var(--bp-text-primary);
  line-height: 1.4;
  min-height: 1.4em;
  max-height: 1.4em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.resume-card-body p {
  margin: 0;
  color: #6b7280;
  font-size: 12px;
  line-height: 1.5;
  min-height: 1.5em;
  max-height: 1.5em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.resume-card:hover {
  transform: translateY(-3px);
}

.resume-card:hover .resume-card-poster {
  border-color: rgba(22, 119, 255, 0.18);
  box-shadow: 0 26px 48px rgba(15, 23, 42, 0.16);
}

.resume-card:hover .resume-card-poster img {
  transform: scale(1.03);
}

.resume-card:hover .resume-card-body {
  transform: translateY(-1px);
}

@keyframes skeletonShimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

:global(:root.dark) .home-section-header h4,
:global(:root.dark) .resume-row-header h4,
:global(:root.dark) .resume-card-body h5 {
  color: var(--bp-text-primary);
}

:global(:root.dark) .home-section-header span,
:global(:root.dark) .resume-row-header p,
:global(:root.dark) .resume-card-body p,
:global(:root.dark) .resume-empty,
:global(:root.dark) .resume-more {
  color: var(--bp-text-secondary);
}

:global(:root.dark) .resume-error {
  border-color: var(--bp-border-subtle);
  background: var(--bp-status-danger-bg);
}

:global(:root.dark) .resume-error strong,
:global(:root.dark) .resume-error p {
  color: var(--bp-status-danger);
}

:global(:root.dark) .resume-card-poster {
  background: var(--bp-surface-subtle);
  border-color: var(--bp-border-subtle);
  box-shadow: var(--bp-elevation-sm);
}

:global(:root.dark) .resume-card:hover .resume-card-poster {
  border-color: var(--bp-brand-primary);
  box-shadow: var(--bp-elevation-overlay);
}

:global(:root.dark) .resume-placeholder,
:global(:root.dark) .skeleton-block {
  background: var(--bp-surface-subtle);
}

:global(:root.dark) .resume-badge {
  background: var(--bp-surface-player);
}

:global(:root.dark) .resume-error-card :deep(.arco-btn) {
  background: var(--bp-surface-subtle);
  border-color: var(--bp-border-subtle);
  color: var(--bp-text-primary);
}

:global(:root.dark) .resume-error-card {
  background: var(--bp-status-danger-bg);
  border-color: var(--bp-border-subtle);
}
</style><style scoped>.resume-card-poster :deep(img){position:absolute;inset:0}.home-section-header{display:flex;justify-content:space-between;align-items:center}.home-section-header h4{font-size:var(--bp-type-section-title-size);font-weight:var(--bp-weight-semibold)}.home-section-header span{color:var(--muted-text);font-size:13px}</style>