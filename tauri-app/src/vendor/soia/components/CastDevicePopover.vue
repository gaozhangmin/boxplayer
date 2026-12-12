<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { Cast, Radio, Tv } from "lucide-vue-next";
import BpTooltip from "@/components/bp/BpTooltip.vue";
import { useI18n } from "@/lib/i18n";
import { useCasting } from "../composables/useCasting";
import { tauriCastingClient } from "../core-client/tauriCastingClient";
import type { CastDeviceDto } from "../core-client/generated/CastDeviceDto";

const { t, language } = useI18n();

const props = defineProps<{
    isFileLoaded: boolean;
}>();
const emit = defineEmits<{
    (e: "update:open", value: boolean): void;
}>();

const isOpen = ref(false);
const casting = useCasting(tauriCastingClient);
const hasError = computed(() => Boolean(casting.error.value || casting.snapshot.value.lastError));
const errorMessage = computed(
    () => casting.error.value || casting.snapshot.value.lastError?.message || "",
);
const activeCapabilityHint = computed(() => {
    const capabilities = casting.snapshot.value.device?.capabilities;
    if (!capabilities) return "";
    const unavailable: string[] = [];
    const isEn = language.value === 'en';
    if (!capabilities.play || !capabilities.pause) unavailable.push(isEn ? "play/pause" : "播放/暂停");
    if (!capabilities.seek) unavailable.push(isEn ? "seeking" : "进度跳转");
    if (!capabilities.volume) unavailable.push(isEn ? "volume" : "音量");
    const receiverControls = unavailable.length
        ? (isEn ? `Unavailable on this receiver: ${unavailable.join(", ")}.` : `此设备不支持：${unavailable.join("、")}。`)
        : "";
    const tail = isEn ? "Speed, track selection, video effects and PiP are unavailable while casting." : "投屏期间倍速、音字幕轨、画质滤镜与画中画暂不可用。";
    return `${receiverControls}${receiverControls ? " " : ""}${tail}`;
});
const phaseLabel = computed(() => {
    const isEn = language.value === 'en';
    const labels: Record<string, string> = isEn
        ? {
            connecting: "Connecting",
            loading: "Loading media",
            playing: "Casting",
            paused: "Paused",
            buffering: "Buffering",
            stopped: "Stopped",
            disconnected: "Disconnected",
            error: "Needs attention",
        }
        : {
            connecting: "正在连接",
            loading: "正在加载媒体",
            playing: "投屏中",
            paused: "已暂停",
            buffering: "缓冲中",
            stopped: "已停止",
            disconnected: "已断开",
            error: "需要注意",
        };
    return labels[casting.snapshot.value.phase] ?? "";
});

const openAndDiscover = () => {
    isOpen.value = !isOpen.value;
    emit("update:open", isOpen.value);
    if (isOpen.value) {
        void casting.discover(false);
    }
};

const deviceCapabilityHint = (device: CastDeviceDto) => {
    const unavailable: string[] = [];
    const isEn = language.value === 'en';
    if (!device.capabilities.play || !device.capabilities.pause) unavailable.push(isEn ? "playback" : "播放");
    if (!device.capabilities.seek) unavailable.push(isEn ? "seek" : "跳转");
    if (!device.capabilities.volume) unavailable.push(isEn ? "volume" : "音量");
    return unavailable.length
        ? (isEn ? `No ${unavailable.join(" or ")}` : `不支持${unavailable.join("或")}`)
        : t('playerCastReady');
};
const isCurrentDevice = (device: CastDeviceDto) => {
    const active = casting.snapshot.value.device;
    return Boolean(
        casting.isActive.value &&
        active &&
        active.id === device.id &&
        active.protocol === device.protocol,
    );
};

const closeOnOutsidePointer = (event: PointerEvent) => {
    const target = event.target as Node | null;
    if (!target || (target as Element).closest?.(".cast-popover")) return;
    if (!isOpen.value) return;
    isOpen.value = false;
    emit("update:open", false);
};

onMounted(() => {
    window.addEventListener("pointerdown", closeOnOutsidePointer);
});

onUnmounted(() => {
    window.removeEventListener("pointerdown", closeOnOutsidePointer);
});
</script>

<template>
    <div class="cast-popover" data-window-no-drag>
        <BpTooltip :title="t('playerCast')" placement="bottom" :delay="250">
            <button
                class="icon-button top-bar__action cast-popover__trigger"
                :class="{ 'cast-popover__trigger--active': casting.isActive.value }"
                type="button"
                :aria-label="t('playerCast')"
                :aria-expanded="isOpen"
                @click.stop="openAndDiscover"
            >
                <Cast :size="20" :stroke-width="1.75" aria-hidden="true" />
            </button>
        </BpTooltip>

        <transition name="fade-up">
            <section
                v-if="isOpen"
                class="cast-popover__panel"
                role="dialog"
                aria-label="Cast devices"
                @pointerdown.stop
                @mousedown.stop
                @click.stop
            >
            <header class="cast-popover__header">
                <div>
                    <strong>{{ t('playerCast') }}</strong>
                    <p v-if="casting.isActive.value" class="cast-popover__status">
                        <span class="cast-popover__status-dot" aria-hidden="true"></span>
                        {{ casting.activeDeviceName.value }} · {{ phaseLabel }}
                    </p>
                    <p v-else>{{ t('playerCastSubtitle') }}</p>
                </div>
                <button
                    class="cast-popover__scan"
                    type="button"
                    :disabled="casting.isDiscovering.value"
                    @click="casting.discover"
                >
                    {{ casting.isDiscovering.value ? t('playerCastScanning') : t('playerCastScan') }}
                </button>
            </header>

            <div v-if="hasError" class="cast-popover__error">
                {{ errorMessage }}
                <button type="button" @click="casting.discover">{{ t('retry') }}</button>
            </div>

            <div v-if="casting.isActive.value" class="cast-popover__active">
                <div class="cast-popover__active-header">
                    <div class="cast-popover__active-copy">
                        <span class="cast-popover__eyebrow">{{ t('playerCastNow') }}</span>
                        <strong>{{ casting.snapshot.value.mediaTitle || t('playerCastCurrentMedia') }}</strong>
                    </div>
                    <button type="button" @click="casting.disconnect">{{ t('playerCastStop') }}</button>
                </div>
                <span v-if="activeCapabilityHint" class="cast-popover__capability-hint">
                    {{ activeCapabilityHint }}
                </span>
            </div>

            <div v-if="casting.isDiscovering.value && !casting.devices.value.length" class="cast-popover__empty">
                {{ t('playerCastSearching') }}
            </div>
            <div v-else-if="!casting.devices.value.length" class="cast-popover__empty">
                {{ t('playerCastNoReceivers') }}
            </div>
            <template v-else>
                <div class="cast-popover__section-label">{{ t('playerCastAvailable') }}</div>
                <ul class="cast-popover__devices">
                <li v-for="device in casting.devices.value" :key="`${device.protocol}:${device.id}`">
                    <button
                        type="button"
                        :disabled="!props.isFileLoaded || casting.isConnecting.value"
                        @click="casting.connect(device.id)"
                    >
                        <span class="cast-popover__device-icon" :class="{ 'cast-popover__device-icon--active': isCurrentDevice(device) }" aria-hidden="true">
                            <Tv v-if="!isCurrentDevice(device)" :size="18" :stroke-width="1.75" />
                            <Radio v-else :size="18" :stroke-width="1.75" />
                        </span>
                        <span class="cast-popover__device-copy">
                            <span class="cast-popover__device-name">{{ device.name }}</span>
                            <span class="cast-popover__device-capabilities">{{ deviceCapabilityHint(device) }}</span>
                        </span>
                        <span class="cast-popover__device-meta">
                            <span class="cast-popover__device-protocol">{{ device.protocol === "dlna" ? "DLNA" : "Chromecast" }}</span>
                        </span>
                    </button>
                </li>
                </ul>
            </template>
            <p v-if="!props.isFileLoaded" class="cast-popover__hint">{{ t('playerCastOpenFirst') }}</p>
            </section>
        </transition>
    </div>
</template>

<style scoped>
.cast-popover { position: relative; z-index: 120; flex: none; }
.cast-popover__trigger { display: grid; width: max(32px, var(--top-bar-action-size, 32px)); height: max(32px, var(--top-bar-action-size, 32px)); place-items: center; border-radius: var(--bp-radius-sm, 8px); padding: var(--top-bar-action-padding, 4px); margin-top: var(--top-bar-action-margin-top, 0px); color: white; position: relative; transition: color .2s, transform .1s; filter: drop-shadow(0 1px 3px rgba(0, 0, 0, .6)); }
.cast-popover__trigger:hover { color: #ccc; transform: scale(1.06); }
.cast-popover__trigger:active { transform: scale(.95); }
.cast-popover__trigger--active { color: var(--bp-brand-primary, #f3903f); }
.cast-popover__panel { position: absolute; top: calc(max(32px, var(--top-bar-action-size, 32px)) + 5px); right: 0; width: min(380px, calc(100vw - 24px)); max-height: min(430px, calc(100vh - 90px)); display: flex; flex-direction: column; overflow: hidden; border: 1px solid rgba(255,255,255,.14); border-radius: var(--bp-radius-md, 12px); color: rgba(255,255,255,.94); background: var(--bp-surface-player, rgba(20,21,24,.94)); box-shadow: 0 12px 36px rgba(0,0,0,.45); backdrop-filter: blur(18px); transform-origin: top right; }
.cast-popover__header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; border-bottom: 1px solid rgba(255,255,255,.1); background: rgba(20,21,24,.96); }
.cast-popover__header strong { font-size: 14px; font-weight: 700; }
.cast-popover__header p, .cast-popover__hint { margin: 3px 0 0; color: rgba(255,255,255,.6); font-size: 11px; }
.cast-popover__status { display: flex; align-items: center; gap: 5px; }
.cast-popover__status-dot { width: 6px; height: 6px; flex: none; border-radius: 50%; background: #73d49b; box-shadow: 0 0 0 3px rgba(115,212,155,.14); }
.cast-popover__scan, .cast-popover__active button, .cast-popover__error button { border: 0; border-radius: 6px; padding: 5px 9px; color: inherit; background: rgba(255,255,255,.1); font: inherit; font-size: 11px; cursor: pointer; transition: background-color .2s, color .2s; }
.cast-popover__active button { flex: none; white-space: nowrap; }
.cast-popover__scan:hover:not(:disabled), .cast-popover__active button:hover, .cast-popover__error button:hover { background: rgba(255,255,255,.18); color: #fff; }
.cast-popover__scan:disabled { cursor: wait; opacity: .55; }
.cast-popover__section-label { padding: 11px 14px 5px; color: rgba(255,255,255,.45); font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; }
.cast-popover__devices { max-height: 280px; margin: 0; padding: 2px 6px 7px; overflow: auto; list-style: none; }
.cast-popover__devices button { display: flex; width: 100%; align-items: center; gap: 10px; border: 0; border-radius: 9px; padding: 10px; color: inherit; background: transparent; text-align: left; cursor: pointer; transition: background-color .2s, transform .15s; }
.cast-popover__devices button:hover:not(:disabled) { background: rgba(255,255,255,.12); }
.cast-popover__devices button:hover:not(:disabled) { transform: translateX(2px); }
.cast-popover__devices button:disabled { cursor: not-allowed; opacity: .45; }
.cast-popover__device-icon { display: grid; width: 32px; height: 32px; flex: none; place-items: center; border: 1px solid rgba(255,255,255,.2); border-radius: 9px; background: rgba(255,255,255,.08); color: rgba(255,255,255,.72); }
.cast-popover__device-icon--active { border-color: color-mix(in srgb, var(--bp-brand-primary, #f3903f) 65%, transparent); background: var(--bp-brand-tint-strong, rgba(243,144,63,.24)); color: var(--bp-brand-primary, #f3903f); }
.cast-popover__device-copy { min-width: 0; display: flex; flex: 1; flex-direction: column; gap: 3px; }
.cast-popover__device-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: 600; }
.cast-popover__device-meta { display: inline-flex; flex: none; align-items: center; }
.cast-popover__device-protocol { border: 1px solid rgba(255,255,255,.13); border-radius: 5px; padding: 2px 5px; background: rgba(255,255,255,.07); color: rgba(255,255,255,.72); font-size: 11px; line-height: 1.15; }
.cast-popover__device-capabilities { color: rgba(255,255,255,.55); font-size: 11px; }
.cast-popover__empty { padding: 28px 20px; color: rgba(255,255,255,.6); font-size: 12px; line-height: 1.45; text-align: center; }
.cast-popover__active, .cast-popover__error { padding: 10px 14px; border-bottom: 1px solid rgba(255,255,255,.1); font-size: 12px; }
.cast-popover__active-header { display: flex; min-width: 0; align-items: center; justify-content: space-between; gap: 10px; }
.cast-popover__error { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.cast-popover__active-copy { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.cast-popover__eyebrow { color: rgba(255,255,255,.55); font-size: 11px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; }
.cast-popover__active strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: 600; }
.cast-popover__error { color: #ffb4ae; background: rgba(190,58,48,.14); }
.cast-popover__error button { color: inherit; }
.cast-popover__hint { padding: 0 14px 11px; }
.cast-popover__capability-hint { flex: 0 0 100%; margin: 0; padding: 0; color: rgba(255,220,150,.78); font-size: 11px; line-height: 1.4; }

</style>
