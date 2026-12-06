# Third-party sources and components

The Mineradio music migration uses presentation sources from the local Mineradio-paused checkout (GPL-3.0-only). `src/features/music/mineradio/upstream.json` records the source snapshots and original home-card CSS extraction. LICENSE and NOTICE are retained beside the port. The Vue home binds BoxPlayer library/queue/source actions; the wallpaper/clock hero, platform accounts, provider audio URL resolution, third-party playback/download and automatic source fallback are excluded. The source-audit text snapshots are provenance records, not executable modules. This is a staged port; the original player/visual runtime migration is tracked separately from the home.

This development shell is GPL-3.0-only. The M1 shell is locally authored. M2 incorporates adapted GPL source and a development-only libmpv runtime as described below.

The local `src/components/ui/button` composition follows the public shadcn-vue component pattern (MIT), using Reka UI Primitive and class-variance-authority; it has been adapted to this project's props and visual tokens. The generator configuration is `components.json`, aligned with Tailwind CSS 4. This is not a vendored copy of an entire shadcn-vue release.

Primary dependencies: Tauri and its official plugins (MIT OR Apache-2.0), Vue and Pinia (MIT), Reka UI and shadcn-vue (MIT), Tailwind CSS (MIT), lucide-vue-next (ISC), vue-sonner (MIT), class-variance-authority (Apache-2.0), clsx and tailwind-merge (MIT). Exact installed versions are recorded in pnpm-lock.yaml and Cargo.lock; consult each installed package/crate license for the authoritative text. M9 must collect distributable notices for the actual bundled dependency set.

Implementation references: https://v2.tauri.app/ and https://www.shadcn-vue.com/docs/installation/vite . Local read-only architectural references: soia baec808, Frame 5a05260, and cc-switch (directory snapshot without Git metadata).

## M2 player source and runtime

The player UI is directly vendored from FengZeng/soia commit `baec8081dc1ae371f21ca79ddb4a30e1d9269b5c` under `src/vendor/soia/`, GPL-3.0-only. It includes PlayerHeader, PlayerControls, LeftControls, RightControls, SeekBar, ControlSlider, SideActionsNav, PlaylistDrawer, ContextMenu, CastDevicePopover and their styles/types/utilities. UI templates, SVG icons and styles remain upstream. The only edits in upstream files are native import redirection in PlayerHeader/RightControls and widening the discovery callback's event type in useCasting. The source hashes and verification script record these exceptions. Compatibility modules and `src/features/player/soia/` connect native calls to BoxPlayer; they do not import upstream mock business data or credential storage. The small formatTime helper and Rust libmpv C ABI/ownership definitions also derive from soia. License text: `licenses/soia-GPL-3.0.txt`. BoxPlayer owns the worker, NSView host, HTTP gateway and persistence. Linux and Windows video output load the matching libsoia_utils and libmpv from the pinned FengZeng/mpv v0.41.0-r20 runtime. Upstream publishes libsoia_utils as a binary in its vendor directory. Redistribution terms for this component have not been established. BoxPlayer uses its own protocols and authentication services.

The active playback controls and settings in `src/features/player/ElectronPlayback.vue` and the adjacent presentation files are adapted from this repository's GPL-3.0 Electron `MpvEmbeddedSurface.vue` at `e937981`. The subtitle text overlay uses the same `chinese-simple2traditional` 2.3.2 dependency as Electron. See the dependency's license and the pinned version in `pnpm-lock.yaml`.

The earlier Frame Player style in `src/features/player/framePlayback.css` is adapted from Frame Player commit `5a05260`, licensed under GPL-3.0. The reference files are `src/lib/components/TopBar.svelte`, `Osc.svelte`, `Controls.svelte`, and `SeekBar.svelte`.

The optional macOS development runtime is prepared from the installed Frame Player bundle by `scripts/prepare-mpv-runtime.mjs`. The macOS release runtime is built by `scripts/prepare-macos-release-runtime.sh` from [mpv v0.41.0 source](https://github.com/mpv-player/mpv/tree/v0.41.0) with the [Frame Player NSView embedding patch](https://github.com/risenxxx/frame-player/blob/a65601039f4a37f0465f92f1f8b45ac41511c646/patches/mpv-0.41.0-macos-wid-embedding.patch), distributed by Frame Player under GPL-3.0. The build uses Homebrew libraries and bundles [MoltenVK](https://github.com/KhronosGroup/MoltenVK) (Apache-2.0) to render through Vulkan. Both runtime paths use libmpv directly without the Frame wrapper library.

M2 adds rusqlite/SQLite, reqwest/rustls, Tokio, axum, libloading, SHA-256 and UUID dependencies. Authoritative versions and licenses are in Cargo.lock and installed crate metadata. This summary is not the final release dependency inventory.

`src-tauri/src/player/hdr.rs` also adapts soia baec808 `mpv/hdr_output.rs` (GPL-3.0-only): property application/restoration is connected to BoxPlayer's direct libmpv worker, with no soia_utils or private brightness calls. The sample tests and debug audit do not establish physical HDR luminance or native Dolby Vision signalling.

## M3 account and source infrastructure

M3 adds keyring 3.6.3 (MIT OR Apache-2.0) for platform credential storage and base64 0.22 (MIT OR Apache-2.0) for PKCE encoding. Exact dependency versions are in Cargo.lock. Protocol slices in src/features/sources are adapted from this repository's existing GPL-3.0 Electron provider/media-server implementations; Electron store, UI and direct fetch dependencies are replaced by Tauri account/transport boundaries. This does not constitute verification of provider account access or completion of all provider capabilities.

M3 adds qrcode 1.5.4 (MIT) for local QR generation, adapted 115 device flow from this repository’s utils/drive115.ts and protocol files (GPL-3.0). No third-party QR rendering service is used.

M3 adds reqwest_cookie_store 0.9 / cookie_store 0.22 (MIT OR Apache-2.0), reuses ring 0.17 directly for AES-256-GCM and OS randomness (see ring's packaged LICENSE for its mixed notices). Quark protocol code adapts this repository's src/quark/auth.ts and dirfilelist.ts. Cookie values and encrypted credential contents are excluded from reports.

M3 device-authentication primitives additionally use RustCrypto k256 0.13.4 (Apache-2.0 OR MIT), with versions pinned in Cargo.lock. The new Aliyun web-auth boundary is work in progress and is not a claim of real-account acceptance.

The non-player UI uses the locally installed Infuse macOS application as a visual reference. No Infuse source code, logos, poster artwork or UI images are bundled in the app. Comparison screenshots in migration documentation are reference evidence only; BoxPlayer retains its own icon, green accent, existing provider assets and lucide icons.

M3 PikPak protocol primitives use RustCrypto md-5 0.10.6 (MIT OR Apache-2.0), locked in Cargo.lock. SDK signature constants and protocol orchestration are adapted from this repository’s GPL-3.0 src/pikpak implementation; account credentials and application registration are not part of these notices.

M3 139 request timestamps use chrono 0.4.45 (MIT OR Apache-2.0), already present transitively and now declared directly; token/signing and routing protocols adapt this repository’s GPL-3.0 src/cloud139 implementation.

M3 Tianyi QR HTML extraction declares regex 1.13.1 (MIT OR Apache-2.0), already present transitively. HMAC-SHA1 uses ring’s legacy interoperability primitive solely for the retained Tianyi API protocol; no session secrets are distributed as assets.

M3 playbackQuality.ts is a pure policy copy adapted from this repository’s GPL-3.0 media-server implementation. HLS URI sealing reuses the existing ring AES-256-GCM dependency; no upstream session keys or user media are packaged as fixtures.

## Original boxplayer persistence host

`native/boxplayer/upstream/` retains the original workflow repository and dependencies from BoxPlayer's vendored boxplayer-workflow; original Electron service/host fragments and exact-file hashes are recorded in `native/boxplayer/upstream.json`. This phase migrates storage and DTO projection, not the model or provider execution layer. The standalone host is compiled with the locally installed Bun runtime (current build: 1.4.4), including its SQLite support; users do not install a separate runtime. Collect Bun and its bundled third-party runtime notices for the actual release binary in M9, alongside the existing mpv/runtime inventory. This development bundle is not a final redistribution-notice audit.

The BoxPlayer acquisition engine now also incorporates the original worker, Agent/tool sandbox, resource/metadata providers, protected storage factory, and complete task service. Runtime identifiers and application branding are normalized to BoxPlayer; original source names, hashes and text remain in the offline source-audit archive for provenance and licensing. The archive is not a runtime resource. Added dependencies use the original engine's versions: AI SDK 6.0.209, OpenAI-compatible provider 2.0.51 and Zod 4.4.3; authoritative versions/licenses are in pnpm-lock.yaml and installed package metadata. Native runtime account/model ports remain unbound in this development phase.

M4 adds a native `mscache` artwork cache and portable video-library migration adapters authored for BoxPlayer. The transition exporter reads only a caller-selected media-table copy through the IndexedDB API; `fake-indexeddb` is a development-only dependency used to verify the old Electron table schema without accessing user accounts. It is not imported by the application runtime. Authoritative development dependency versions/licenses are recorded in pnpm-lock.yaml and installed package metadata.

## M7 original media modules and document previews

The Electron music, lyric, subtitle/danmaku, bookshelf/reader and preview modules are reused under this repository's GPL-3.0-only license. `src/features/media/electron/upstream.json` identifies the exact checkout snapshot, per-file source/target hashes, native adapters and full SFC template policy. No Electron database or credential file is imported. The bundled ReaderKit code retains its existing upstream notices; its original third-party imports remain package dependencies.

M7 adds Three.js (MIT), axios (MIT), docx-preview (MIT), SheetJS/xlsx 0.18.5 (Apache-2.0), viewerjs (MIT), pdfjs-dist 3.11.174 (Apache-2.0), JSZip (MIT OR GPL-3.0), mammoth (BSD-2-Clause). Exact resolved versions are recorded in pnpm-lock.yaml. The browser MHTML converter is vendored from mhtml2html 3.0.0 (MIT), with its license beside `src/features/media/vendor/mhtml2html.cjs`. Native global shortcuts use tauri-plugin-global-shortcut (MIT OR Apache-2.0). Office→PDF calls an independently installed LibreOffice and does not bundle or download it.

## CC Switch 4.0.31

Source: user-provided local archive `/Users/yunqi/Downloads/cc-switch`; upstream https://github.com/farion1231/cc-switch.

MIT License, Copyright (c) 2025 Jason Young. Full license retained at `src/vendor/cc-switch/LICENSE`.

Original supplier catalog data, pure grouping/search/version logic, preset icons and native gateway source are retained with per-file source and target SHA-256 in `src/vendor/cc-switch/upstream.json`. Frontend data imports use an isolated namespace; supplier presentation is rewritten in Vue without React. BoxPlayer owns window chrome, native vault and application lifecycle. Native gateway protocol modules are compiled from exact copied source; integration adapters live in `src-tauri/src/cc_gateway/` and `src-tauri/src/ai_gateway.rs`.

The CFI class and its DOM sibling/coordinate helpers in `src/features/intelligence/reader/readerCfi.js` are extracted unchanged from the bundled ReaderKit module. The original source hash and declaration list are recorded in `src/features/intelligence/upstream.json` and checked by `scripts/verify-reedy-upstream.mjs`; the surrounding typed adapter and read-boundary logic are BoxPlayer host code.

## M8 local PDF tools

The PDF dual-panel Vue view adapts the original BoxPlayer GPL-3.0 RssPdfTools/PdfViewPanel modules; provenance is recorded in the intelligence manifest. Rendering uses the existing PDF.js dependency. OpenDataLoader PDF is an optional, separately installed executable; no parser JAR, Java runtime or installer is bundled. The opt-in local integration check used the official @opendataloader/pdf 2.5.22 distribution (Apache-2.0), downloaded into ignored .local/pdf-tools with its license and registry integrity verification. That test runtime is not a production dependency or release asset.

M8 search Agent conversation and presentation cards adapt the original BoxPlayer GPL-3.0 AISearchAgent and aisearch modules. The native search history/audit implementation is newly authored for this migration and preserves the original compact audit semantics without importing the deferred workflow/CLI executor. Exact presentation/provenance mappings are listed in the intelligence manifest under search-agent; local verification uses verify-search-agent-upstream.mjs.

## Designated Mediary Scout source (M8 correction, 2026-11-15)

The current acquisition workflow is imported directly from the user-designated local Mediary Scout packages/workflow/src tree, not the older Electron-vendored copy. Its 0BSD license and copyright notice are preserved in native/boxplayer/upstream/LICENSE. native/boxplayer/scout-upstream.json records all 104 production source files, original archived source/hash, and explicit host adaptations: 99 exact files, four BoxPlayer brand-extension hooks, and one Bun fetch compatibility change. Worker, runner and orchestrator business implementations are retained from the designated source. Original names remain inside third-party source and license notices. Previous Electron-source provenance still applies to the retained BoxPlayer host adapters, not to the newly imported workflow. The app does not activate the upstream PostgreSQL server adapter or distribute upstream React interfaces.

Mineradio cover presentation also extracts the original preset particle pulse and bass-triggered ripple functions. `cover-upstream.json` tracks the additional sources. The factory excludes DOM card hooks, providers and wallpaper execution. External ripple triggers explicitly mark pending activity so idle transitions reach the GPU texture. The lens block from original updateCamera now applies camera punch, roll, FOV easing and decay; the host supplies explicit visual and beat state. Full focus tracking is not included in that block.
Mineradio per-preset orbit baselines are extracted from 01-orbit-free-camera.js and tracked in cover-upstream.json. The host adapts world units and compensates the shelf layout projection; source free-camera persistence and browser event hooks are excluded.


## Bundled Mineradio font families

The music presentation bundles the five families used by the reference page: Cinzel Decorative, Inter, JetBrains Mono, Noto Sans SC and UnifrakturCook. Fontsource packages supply unmodified WOFF2 files under SIL Open Font License 1.1. Exact package versions, weights and file hashes are recorded in `src/features/music/mineradio/font-assets.json`; the full copyright and license text for each family is retained in `public/assets/@mineradio/fonts/*-LICENSE.txt`. No font files or CSS are fetched from a remote font service at runtime. System fallback stacks remain available.

Mineradio multi-row readability and glow textures use the original four/twelve-phase raster builders, texture sampling/raster budgets, backface-readable shader and row-glow geometry, tracked in lyric-textures-upstream.json. Font drawing and actual renderer capabilities are explicit host inputs. The Tauri row owner schedules CPU raster phases and releases its textures; the original per-frame reveal/prewarm upload budget and ordering are now retained through a renderer-confirmation port. The original high-quality residency pool, idle build scheduling, transition fallback and atomic replacement are extracted in lyric-quality-upstream.json; per-row raster builds use the original logical metrics, compaction and stone seed. Mocked renderer tests do not establish native GPU appearance.

The original Mineradio lyric readability color/alpha/glow adaptation and cover backdrop uniform assignment are retained in lyric-rows-upstream.json. The Tauri owner keeps the original color-cache lifetime across immutable settings updates. Both independent switches and the shared strength preserve the original archive fields; no backdrop sampling or rectangular backing layer is introduced.

Fallback scene titles now use the same extracted row renderer with a single non-timeline payload, following the original payload normalization and row-group construction. The display mode remains user-configured; static standalone sun/glow fallback is not used for these row-backed titles. Renderer upload, high-quality residency and backdrop adaptation retain the existing explicit host ports.

Mineradio YRC word parsing, duration finalization, measured karaoke word ranges and native progress are extracted as pure functions in karaoke-upstream.js, with provenance in karaoke-upstream.json. The host supplies owner-local font measurement and canvas creation; font identity also includes custom family and revision. Only supplied lyric text is parsed; no upstream platform API, song URL resolution or audio runtime is imported.
