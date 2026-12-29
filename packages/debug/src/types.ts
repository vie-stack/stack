/** The version of the recording format. A change that breaks a reader of the JSON raises it. */
export type RecordingVersion = 1;

/** What an event happened to, in words a reader understands. */
export interface Target {
  /** What kind of thing it is: a component name (`Card`), a role (`button`) or a tag (`canvas`). */
  component?: string;
  /** The text a person sees or hears for it. */
  label?: string;
  /** A stable id: the element's `id`, a test id, a component's key. */
  id?: string;
  /** Where it is: a CSS selector for an element, a component path (`Home > Rail "New" > Card 3`) otherwise. */
  path?: string;
  /**
   * Set when a person types text with it. `"field"` is a text field: what is typed is counted, never
   * named. `"key"` is a key of an on-screen keyboard or a PIN pad: the press is counted and the target's
   * label, id, path and place are not kept, since they say which key it was.
   */
  typing?: "field" | "key";
}

/** What a {@link DebugSource} is asked to describe. */
export interface TargetRequest {
  /** What happened: a press or a click, a key, a focus change, a scroll. */
  kind: "pointer" | "key" | "focus" | "scroll";
  /** The browser's event. */
  event: Event;
  /** The element the event landed on, when there is one. */
  element: Element | null;
  /** Where a pointer event was, in CSS pixels from the left of the viewport. */
  x?: number;
  /** Where a pointer event was, in CSS pixels from the top of the viewport. */
  y?: number;
}

/**
 * How an app or a UI library explains itself to the recorder. An app that draws on a canvas has one
 * element for everything, so only it can say what a press landed on.
 */
export interface DebugSource {
  /** Names the source: its state is kept under this name. */
  name: string;
  /**
   * Describes the target of an event. It runs before the app handles the event. Return `undefined` to let
   * the next source, and last the DOM, describe it.
   */
  describeTarget?: (request: TargetRequest) => Target | null | undefined;
  /**
   * The state worth reading next to a bug (the screen, the selection, the player's state). It is asked for
   * at a bug mark, at an uncaught error and at the export. Long values are cut.
   */
  getState?: () => unknown;
}

/** Modifier keys held during a key press, joined with `+` in this order: `Ctrl`, `Alt`, `Shift`, `Meta`. */
export type Modifiers = string;

/** Fields every event has. */
export interface EventBase {
  /** Milliseconds since the recording started. */
  t: number;
  /** For an event that stands for several in a row (a scroll, a held key, a repeated error): when the last was. */
  until?: number;
}

/** A press, a release or a click. */
export interface PointerRecord extends EventBase {
  type: "pointer";
  action: "down" | "up" | "cancel" | "click" | "contextmenu";
  /** What pointed. Missing when the browser does not say. */
  pointer?: "mouse" | "touch" | "pen";
  /** CSS pixels from the left of the viewport. Missing when the target is an on-screen key. */
  x?: number;
  /** CSS pixels from the top of the viewport. Missing when the target is an on-screen key. */
  y?: number;
  /** The mouse button, when it is not the main one. */
  button?: number;
  target?: Target;
  /** `"key"` when a key made the click, `"script"` when the app's own code did. */
  by?: "key" | "script";
}

/** A key of a keyboard or a TV remote. Never a character typed into a text field. */
export interface KeyRecord extends EventBase {
  type: "key";
  /** The key's name (`Enter`, `ArrowLeft`), or `keyCode 461` for a remote key without one. */
  key: string;
  /** `event.code`, when the browser gives one. */
  code?: string;
  /** `event.keyCode`. */
  keyCode?: number;
  /** What the key means on a TV remote (`back`, `playPause`, `red`), when it is not in its name. */
  action?: string;
  modifiers?: Modifiers;
  /** How many times the key repeated while it was held. */
  repeats?: number;
  /** How long it was held, in milliseconds, once it was released. */
  held?: number;
  target?: Target;
}

/** Text typed: how much, never what. */
export interface TypingRecord extends EventBase {
  type: "typing";
  /** Characters typed. */
  count: number;
  /** Deletions made. */
  deleted?: number;
  target?: Target;
}

/** Another option chosen in a `<select>`: its place, not its value. */
export interface ChoiceRecord extends EventBase {
  type: "choice";
  /** The index of the chosen option, from 0. */
  index: number;
  /** How many options there are. */
  of: number;
  target?: Target;
}

/** A scroll of an element or the page, or a wheel turned over something that does not scroll (a canvas). */
export interface ScrollRecord extends EventBase {
  type: "scroll";
  action: "scroll" | "wheel";
  /** `scroll`: where it ended. `wheel`: the distance turned. */
  x: number;
  /** `scroll`: where it ended. `wheel`: the distance turned. */
  y: number;
  target?: Target;
}

/** The focus moved. */
export interface FocusRecord extends EventBase {
  type: "focus";
  target: Target;
}

/** The page's address changed without a load. */
export interface NavigationRecord extends EventBase {
  type: "navigation";
  action: "push" | "replace" | "back-forward" | "hash";
  from: string;
  to: string;
}

/** The page was hidden or shown, resized, turned, or lost its connection. */
export interface PageRecord extends EventBase {
  type: "page";
  action: "hidden" | "visible" | "resize" | "orientation" | "online" | "offline";
  width?: number;
  height?: number;
}

/** A call of `console`. */
export interface ConsoleRecord extends EventBase {
  type: "console";
  level: "debug" | "log" | "info" | "warn" | "error";
  text: string;
  /** How many times in a row the same line was written. */
  count?: number;
}

/** An uncaught error, a promise rejected with nobody handling it, or a file that did not load. */
export interface ErrorRecord extends EventBase {
  type: "error";
  kind: "error" | "rejection" | "resource";
  message: string;
  stack?: string;
  /** Where it was thrown (`file:line:column`), when there is no stack. */
  at?: string;
  /** How many times in a row it happened. */
  count?: number;
}

/** A `fetch` or an `XMLHttpRequest`. It has neither `status` nor `failure` while it waits for its answer. */
export interface NetworkRecord extends EventBase {
  type: "network";
  via: "fetch" | "xhr";
  method: string;
  url: string;
  status?: number;
  /** Milliseconds until the answer or the failure (`fetch`: until the headers came). */
  duration?: number;
  /** Why no answer came: the error's message, `aborted` or `timeout`. */
  failure?: string;
}

/** The main thread was busy, or frames were late. */
export interface SlowRecord extends EventBase {
  type: "slow";
  kind: "long-task" | "late-frame";
  duration: number;
}

/** An event the app reported with `mark`. */
export interface MarkRecord extends EventBase {
  type: "mark";
  name: string;
  data?: unknown;
}

/** "The bug is here". */
export interface BugRecord extends EventBase {
  type: "bug";
  note?: string;
}

/** The state of the app, by source. */
export interface StateRecord extends EventBase {
  type: "state";
  reason: "bug" | "error" | "export";
  state: Record<string, unknown>;
}

/** One recorded event. New kinds may be added within a version: a reader skips a `type` it does not know. */
export type RecordedEvent =
  | PointerRecord
  | KeyRecord
  | TypingRecord
  | ChoiceRecord
  | ScrollRecord
  | FocusRecord
  | NavigationRecord
  | PageRecord
  | ConsoleRecord
  | ErrorRecord
  | NetworkRecord
  | SlowRecord
  | MarkRecord
  | BugRecord
  | StateRecord;

/** The app a recording comes from, as the app names itself. */
export interface AppInfo {
  name: string;
  version?: string;
  /** Anything else that tells builds apart: a commit, a channel, a device model. */
  [key: string]: unknown;
}

/** Where the app ran. A field is missing when the platform does not say. */
export interface Environment {
  /** The page's address when the recording started. */
  url?: string;
  userAgent?: string;
  language?: string;
  timeZone?: string;
  /** The viewport when the recording started, in CSS pixels. */
  viewport?: { width: number; height: number };
  screen?: { width: number; height: number };
  /** Device pixels per CSS pixel. */
  pixelRatio?: number;
  touchPoints?: number;
  cores?: number;
  /** The browser's memory hint, in GB. */
  memory?: number;
  online?: boolean;
}

/** The picture the app supplied. */
export interface Screenshot {
  /** Milliseconds since the recording started. */
  t: number;
  /** The picture as a `data:` URL. The receiver takes it out of the JSON and writes a file instead. */
  data?: string;
  /** The file next to the recording that holds the picture, written by the receiver. */
  file?: string;
}

/** A whole recording, as it is exported. Plain JSON. */
export interface Recording {
  format: "js-stack-debug";
  version: RecordingVersion;
  /** When the recording started, as an ISO 8601 date in UTC. */
  startedAt: string;
  /** Milliseconds from the start to the export (or to `stop()`). */
  duration: number;
  /** How many events were dropped to stay within the limits. The dropped ones are the oldest. */
  dropped: number;
  app?: AppInfo;
  environment: Environment;
  /** In the order they happened. */
  events: RecordedEvent[];
  screenshot?: Screenshot;
}

/** The parts of the recorder. All are on but `frames`. */
export interface RecordOptions {
  /** Presses and clicks. */
  pointer?: boolean;
  /** Scrolls and the wheel. */
  scroll?: boolean;
  /** Keys, and how much text was typed. */
  keys?: boolean;
  /** Focus changes of the DOM. */
  focus?: boolean;
  /** History and hash changes. */
  navigation?: boolean;
  /** Visibility, resizes, orientation, connection. */
  page?: boolean;
  /** `console.debug`, `log`, `info`, `warn` and `error`. */
  console?: boolean;
  /** Uncaught errors, unhandled rejections, files that did not load. */
  errors?: boolean;
  /** `fetch` and `XMLHttpRequest`. */
  network?: boolean;
  /** Tasks of 50 ms and more, where the browser reports them. */
  longTasks?: boolean;
  /**
   * Frames that came more than 100 ms after the one before. Off by default: it asks for every animation
   * frame, which keeps an idle page awake.
   */
  frames?: boolean;
}

/** A value on its way out of the recorder. */
export type RedactValue = string | number | boolean;

/** Options of `createRecorder`. */
export interface RecorderOptions {
  /** The app's name and version, for the report. */
  app?: AppInfo;
  /**
   * Rolling mode: keep only the last `seconds`, the last `events`, or both. Leave the recorder on and
   * export after the bug happened. Without it the recording runs from `start()` and only the memory limits
   * drop events.
   */
  keepLast?: { seconds?: number; events?: number };
  /** The most events kept, in every mode. Default 3000. */
  maxEvents?: number;
  /** About how many characters of events are kept in memory, in every mode. Default 2,000,000. */
  maxChars?: number;
  /** Turns parts of the recorder on or off. */
  record?: RecordOptions;
  /** Who describes targets and state. More can be added later with `recorder.addSource`. */
  sources?: DebugSource[];
  /**
   * A picture of the app: a `data:` URL, a canvas or a `Blob`. Called at a bug mark, and at the export when
   * no bug was marked. Without it a recording has no picture.
   */
  screenshot?: () => ScreenshotResult | Promise<ScreenshotResult>;
  /**
   * Runs at the export on every text that leaves the recorder, after the built-in masking, and on every
   * number and boolean of the app's own data (`mark`, state, `app`). Return the value to keep it, or another
   * one. `path` says what it is: `console.text`, `network.url`, `target.label`, `mark.data.user.email`.
   * When it throws, or returns `null` or `undefined`, the value becomes `[masked]`.
   */
  redact?: (value: RedactValue, path: string) => unknown;
  /** More names whose values are masked, next to the built-in ones (`password`, `token`, ...). */
  sensitiveNames?: RegExp;
  /**
   * Record letters and digits pressed outside a text field by name (shortcuts, games). By default they are
   * only counted, since an app may draw a text or PIN field the recorder cannot see. Text fields and
   * on-screen keyboards that say so are always only counted.
   */
  characterKeys?: boolean;
  /** Called with a failure inside the recorder, which never reaches the app. */
  onFailure?: (error: unknown) => void;
}

/** What the `screenshot` option may return. */
export type ScreenshotResult = string | Blob | HTMLCanvasElement | null | undefined;

/** A recorder. It touches nothing of the page until `start()`. */
export interface Recorder {
  /** Whether it is recording now. */
  readonly recording: boolean;
  /** Starts a new recording and forgets the one before. Does nothing while recording. */
  start(): void;
  /** Stops, and puts back everything `start()` patched. What was recorded can still be exported. */
  stop(): void;
  /** Records an event of the app. */
  mark(name: string, data?: unknown): void;
  /** Marks the moment the bug shows, with what the person says about it. Also takes the state and the picture. */
  bug(note?: string): void;
  /** Records that the focus moved, for an app whose focus is not the DOM's (a canvas). */
  focus(target: Target): void;
  /** Adds a source; the last added is asked first. Returns a function that removes it. */
  addSource(source: DebugSource): () => void;
  /** Leaves out every input event for which `skip` returns `true`. Returns a function that undoes it. */
  ignore(skip: (event: Event) => boolean): () => void;
  /** The recording so far, masked and redacted. It can be called while recording and after `stop()`. */
  export(): Promise<Recording>;
}
