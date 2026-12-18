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
  /** Whether ARKit can track each of the session's `trackedImages`, in order. */
  trackedImageScores?: ('untrackable' | 'trackable')[];
}

/** An image the page wants tracked: base64 PNG and its real-world width. */
export interface TrackedImageData {
  image: string;
  widthInMeters: number;
}

/** A tracked image in a frame. `index` is its position in the session's `trackedImages`. */
export interface ImageTrackingData {
  index: number;
  transform: Matrix;
  /** False when the image is out of view and ARKit reports its last known pose. */
  tracked: boolean;
  measuredWidth: number;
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
  /** Hit-test results per source ID, nearest first; each a transform with its Y axis along the surface normal. */
  hitTests?: Record<string, Matrix[]>;
  /** Every page-created anchor ARKit is tracking this frame. */
  anchors?: { id: string; transform: Matrix }[];
  planes?: PlaneChanges;
  light?: LightData;
  depth?: DepthData;
  camera?: CameraImageData;
  /** ARKit's world mapping status, in sessions with `webxr-ios-world-map`. */
  worldMapping?: WorldMappingStatus;
  /** Tracked faces, in sessions with `webxr-ios-face-tracking`. */
  faces?: FaceData[];
  /** Tracked images, in sessions with `image-tracking`. */
  images?: ImageTrackingData[];
}

export interface FaceData {
  id: string;
  transform: Matrix;
  /** Base64 little-endian float x, y, z triples, in face space. */
  vertices: string;
  /** Base64 little-endian uint16 triangle indices; sent the first time a face is seen. */
  indices?: string;
  /** Base64 little-endian float u, v pairs; sent the first time a face is seen. */
  uvs?: string;
  blendShapes: Record<string, number>;
  /** Eye transforms relative to the face. */
  leftEye: Matrix;
  rightEye: Matrix;
  lookAt: [number, number, number];
}

export type WorldMappingStatus = 'not-available' | 'limited' | 'extending' | 'mapped';

/**
 * The camera image behind the view, for `camera-access`: base64 of a JPEG already cropped and rotated to the
 * viewport, stored bottom row first so that it uploads to a WebGL texture the right way up.
 */
export interface CameraImageData {
  width: number;
  height: number;
  data: string;
}

export type PlaneOrientation = 'horizontal' | 'vertical';

/** A detected plane: `polygon` is its outline as x, z pairs in its own space, where y is the plane's normal. */
export interface PlaneData {
  id: string;
  transform: Matrix;
  polygon: number[];
  orientation: PlaneOrientation;
  label?: string;
}

/** Planes that appeared or changed since the previous frame, and those that went away. */
export interface PlaneChanges {
  updated?: PlaneData[];
  removed?: string[];
}

/** ARKit's ambient light estimate: intensity in lumens (1000 is neutral) and colour temperature in kelvin. */
export interface LightData {
  intensity: number;
  temperature: number;
}

/**
 * A depth map: `data` is base64 of little-endian unsigned 16-bit millimetres, row by row from the top left.
 * `normDepthBufferFromNormView` maps normalized view coordinates to normalized depth map coordinates.
 */
export interface DepthData {
  width: number;
  height: number;
  data: string;
  normDepthBufferFromNormView: Matrix;
}

export type HitTestEntityType = 'point' | 'plane' | 'mesh';

export interface CreateAnchorResult {
  anchorId: string;
}

export interface GetWorldMapResult {
  /** Base64 of the archived ARKit world map. */
  data: string;
  /** Persistent anchor handles saved in the map. */
  anchors: string[];
}

export interface LoadWorldMapResult {
  /** Persistent anchor handles restored from the map. */
  anchors: string[];
}

export interface PersistAnchorResult {
  handle: string;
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

export type PageMessageType =
  | 'hello'
  | 'requestSession'
  | 'endSession'
  | 'frameDone'
  | 'hitTestSource'
  | 'updateHitTestSource'
  | 'cancelHitTestSource'
  | 'createAnchor'
  | 'deleteAnchor'
  | 'setFeatureOptions'
  | 'getWorldMap'
  | 'loadWorldMap'
  | 'persistAnchor'
  | 'restoreAnchor'
  | 'deletePersistentAnchor';
