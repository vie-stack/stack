// @js-stack/player: one small API over the official embed players of video sites and the
// `<video>` element. Its plugins are opt-in subpaths (`./youtube`, `./tiktok`, `./mp4`, `./hls`,
// `./shaka`, `./ima`): this entry never imports them, so an app bundles only the plugins it
// imports and adds with `player.use`.
export { PlayerError, isPlayerError } from "./errors";
export type { PlayerErrorCode } from "./errors";
export { createPlayer, DEFAULT_READY_TIMEOUT, resolveSource } from "./player";
export type {
  Player,
  AdEvent,
  PlayerCapabilities,
  PlayerEvents,
  PlayerOptions,
  PlayerPlugin,
  PlayerProvider,
  PlayerWrapper,
  PlayerState,
  PlayerTime,
  ProviderContext,
  ProviderPlayer,
  VideoSource,
} from "./types";
