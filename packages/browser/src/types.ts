/** An HTML artifact as bytes, so a renderer never depends on a submitter's local path. */
export interface BrowserArtifact {
  html: Uint8Array;
}

/** The page size in CSS pixels and the device pixel ratio frames are captured at. */
export interface BrowserViewport {
  width: number;
  height: number;
  deviceScaleFactor: number;
}

export type BrowserColorScheme = "dark" | "light";

export interface BrowserSessionOptions {
  viewport: BrowserViewport;
  colorScheme?: BrowserColorScheme;
}

/** One captured PNG of the page. `sequence` grows with every capture of a session. */
export interface BrowserFrame {
  png: Uint8Array;
  viewport: BrowserViewport;
  sequence: number;
}

export interface CssPoint {
  x: number;
  y: number;
}

export interface CssRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type PointerButton = "left" | "middle" | "right";

export interface KeyModifiers {
  alt?: boolean;
  control?: boolean;
  meta?: boolean;
  shift?: boolean;
}

/** Input in CSS pixels and DOM key values; the client maps terminal events onto it. */
export type BrowserInput =
  | { type: "pointer-move"; point: CssPoint }
  | { type: "pointer-down"; point: CssPoint; button: PointerButton }
  | { type: "pointer-up"; point: CssPoint; button: PointerButton }
  | { type: "wheel"; point: CssPoint; deltaX: number; deltaY: number }
  | { type: "key-down"; key: string; modifiers?: KeyModifiers }
  | { type: "key-up"; key: string; modifiers?: KeyModifiers }
  | { type: "text"; text: string }
  | { type: "focus"; focused: boolean };

/** The DOM element under a point: a quote, a selector hint, and its rectangle. */
export interface BrowserTarget {
  selector: string;
  quote: string;
  rect: CssRect;
}

export interface BrowserSession {
  readonly viewport: BrowserViewport;
  snapshot(): Promise<BrowserFrame>;
  frames(): AsyncIterable<BrowserFrame>;
  dispatch(input: BrowserInput): Promise<void>;
  targetAt(point: CssPoint): Promise<BrowserTarget | null>;
  close(): Promise<void>;
}

export interface EnginePageOptions extends BrowserSessionOptions {
  artifact: BrowserArtifact;
}

/** One open page of an engine. `targetAt` answers are parsed with `BrowserTargetSchema`. */
export interface EnginePage {
  capture(): Promise<Uint8Array>;
  dispatch(input: BrowserInput): Promise<void>;
  targetAt(point: CssPoint): Promise<BrowserTarget | null>;
  close(): Promise<void>;
}

/** An adapter around one browser engine process. */
export interface BrowserEngine {
  readonly connected: boolean;
  openPage(options: EnginePageOptions): Promise<EnginePage>;
  close(): Promise<void>;
}

export type BrowserEngineLauncher = () => Promise<BrowserEngine>;

export interface BrowserLimits {
  maxArtifactBytes: number;
  maxViewportPixels: number;
  maxSessionMs: number;
  maxTextInputLength: number;
}
