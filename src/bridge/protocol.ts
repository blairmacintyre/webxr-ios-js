/** Protocol v2 message shapes. See docs/DESIGN.md. Matrices are 16 numbers, column-major. */

export const PROTOCOL_VERSION = 2;
export const MESSAGE_HANDLER = 'webxr';
export const RECEIVE_GLOBAL = '__webxrIOS';

export type Matrix = number[];

export interface HelloResult {
  version: number;
  features: string[];
  device: { screen?: { width: number; height: number; scale: number }; lidar?: boolean; frontCamera?: boolean };
}

export interface RequestSessionResult {
  enabledFeatures: string[];
}

export type TrackingState = 'normal' | 'limited' | 'notAvailable' | 'relocalizing';

export interface FrameMessage {
  type: 'frame';
  timestamp: number;
  viewer: Matrix;
  projection: Matrix;
  viewport: { width: number; height: number };
  tracking: TrackingState;
  /** Height of the floor in `local` coordinates, once native has found it. */
  floor?: number;
}

export interface ReplyMessage {
  type: 'reply';
  id: number;
  ok: boolean;
  result?: unknown;
  error?: { name: string; message: string };
}

export interface VisibilityMessage {
  type: 'visibility';
  state: 'visible' | 'hidden';
}

export interface ResetMessage {
  type: 'reset';
  transform?: Matrix;
}

export interface SessionEndedMessage {
  type: 'sessionEnded';
  reason: 'user' | 'navigation' | 'error';
}

export interface ResizeMessage {
  type: 'resize';
  width: number;
  height: number;
}

export type NativeMessage =
  | FrameMessage
  | ReplyMessage
  | VisibilityMessage
  | ResetMessage
  | SessionEndedMessage
  | ResizeMessage;

export type PageMessageType = 'hello' | 'requestSession' | 'endSession' | 'frameDone';
