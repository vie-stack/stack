// The host of a @js-stack/renderer app on Apple TV, in pieces: import { installShims, bindCanvas,
// createKeyBridge, bindRemote, createFrameGate, bindLifecycle } from "@vie-stack/nativescript".
// `runTvApp` (`@vie-stack/nativescript/app`) puts them together. Nothing here imports NativeScript.
export { installShims, resolveAppUrl } from "./shims";
export type { HostLocation, HostTarget, InstalledShims, ShimOptions } from "./shims";
export { createHostEvent, createListenerMap } from "./events";
export type { HostEvent, HostEventInit, HostListener, ListenerMap } from "./events";
export { bindCanvas, canvasElement } from "./canvas";
export type { BindCanvasOptions, CanvasBinding, CanvasView } from "./canvas";
export { createKeyBridge, REMOTE_KEYS } from "./keys";
export type { KeyBridge, KeyBridgeOptions, KeyTarget, RemoteButton, RemoteKey, RemoteKeyEvent } from "./keys";
export { bindRemote, PRESS_TYPES } from "./remote";
export type { MenuMode, RecognizerHost, RemoteBinding, RemoteOptions, RemotePress, RemoteWindow } from "./remote";
export { bindLifecycle, createFrameGate } from "./lifecycle";
export type { AppEvents, FrameGate, LifecycleBinding, LifecycleOptions } from "./lifecycle";
