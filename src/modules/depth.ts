import type { Bridge } from '../bridge/bridge';
import type { DepthData } from '../bridge/protocol';
import { XRRigidTransform } from '../core/XRRigidTransform';
import { fromArray, type Mat4 } from '../math/mat4';

export type XRDepthUsage = 'cpu-optimized' | 'gpu-optimized';
export type XRDepthDataFormat = 'luminance-alpha' | 'float32' | 'unsigned-short';

export interface DepthStateInit {
  usagePreference?: XRDepthUsage[];
  dataFormatPreference?: XRDepthDataFormat[];
}

export interface DepthConfiguration {
  usage: XRDepthUsage;
  format: XRDepthDataFormat;
}

const FORMATS: readonly XRDepthDataFormat[] = ['luminance-alpha', 'float32', 'unsigned-short'];
/** Native sends depth only while the page reads it; this many frames without a read turns it off. */
const IDLE_FRAMES = 30;

/** The usage and format for a session's `depthSensing` options, or null when none can be met. Only CPU depth exists. */
export function chooseDepthConfiguration(init: DepthStateInit | undefined): DepthConfiguration | null {
  const usages = init?.usagePreference ?? [];
  if (usages.length && !usages.includes('cpu-optimized')) return null;
  const formats = init?.dataFormatPreference ?? [];
  const format = formats.length ? formats.find((f) => FORMATS.includes(f)) : 'luminance-alpha';
  return format ? { usage: 'cpu-optimized', format } : null;
}

export class XRDepthInformation {
  readonly width: number;
  readonly height: number;
  readonly normDepthBufferFromNormView: XRRigidTransform;
  readonly rawValueToMeters: number;

  /** @internal */
  constructor(width: number, height: number, normDepthBufferFromNormView: XRRigidTransform, rawValueToMeters: number) {
    this.width = width;
    this.height = height;
    this.normDepthBufferFromNormView = normDepthBufferFromNormView;
    this.rawValueToMeters = rawValueToMeters;
  }
}

export class XRCPUDepthInformation extends XRDepthInformation {
  readonly data: ArrayBuffer;
  private readonly values: Uint16Array | Float32Array;
  private readonly fromView: Mat4;

  /** @internal */
  constructor(depth: DepthData, format: XRDepthDataFormat) {
    const fromView = fromArray(depth.normDepthBufferFromNormView);
    const millimetres = decodeUint16(depth.data);
    const values = format === 'float32' ? Float32Array.from(millimetres, (mm) => mm / 1000) : millimetres;
    super(depth.width, depth.height, XRRigidTransform.fromRawMatrix(fromView), format === 'float32' ? 1 : 0.001);
    this.values = values;
    this.data = values.buffer as ArrayBuffer;
    this.fromView = fromView;
  }

  getDepthInMeters(x: number, y: number): number {
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw new RangeError('x and y must be between 0 and 1');
    const m = this.fromView;
    const u = m[0]! * x + m[4]! * y + m[12]!;
    const v = m[1]! * x + m[5]! * y + m[13]!;
    const column = Math.min(Math.max(Math.floor(u * this.width), 0), this.width - 1);
    const row = Math.min(Math.max(Math.floor(v * this.height), 0), this.height - 1);
    return (this.values[row * this.width + column] ?? 0) * this.rawValueToMeters;
  }
}

/** Asks native for depth while the page reads it, and decodes each frame's depth map once. */
export class DepthManager {
  private active = false;
  private idleFrames = 0;
  private cached: { depth: DepthData; info: XRCPUDepthInformation } | null = null;

  constructor(
    private readonly bridge: Bridge | null,
    readonly configuration: DepthConfiguration | null,
  ) {}

  /** Called once per native frame. */
  frameDidStart(): void {
    if (!this.active || ++this.idleFrames < IDLE_FRAMES) return;
    this.setActive(false);
  }

  information(depth: DepthData | null): XRCPUDepthInformation | null {
    this.idleFrames = 0;
    if (!this.active) this.setActive(true);
    if (!depth || !this.configuration) return null;
    if (this.cached?.depth !== depth) this.cached = { depth, info: new XRCPUDepthInformation(depth, this.configuration.format) };
    return this.cached.info;
  }

  clear(): void {
    this.active = false;
    this.cached = null;
  }

  private setActive(active: boolean): void {
    this.active = active;
    this.idleFrames = 0;
    this.bridge?.post('setFeatureOptions', { depth: active });
  }
}

function decodeUint16(base64: string): Uint16Array {
  const binary = atob(base64);
  const values = new Uint16Array(binary.length >> 1);
  for (let i = 0; i < values.length; i++) values[i] = binary.charCodeAt(2 * i) | (binary.charCodeAt(2 * i + 1) << 8);
  return values;
}
