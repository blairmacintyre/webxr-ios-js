import type { LightData } from '../bridge/protocol';
import { defineEventHandlers } from '../core/events';
import { makePoint } from '../core/points';
import { XRDerivedSpace, type XRSpace } from '../core/spaces';
import type { XRSession } from '../core/XRSession';
import { identity } from '../math/mat4';

export type XRReflectionFormat = 'srgba8' | 'rgba16f';

/** ARKit reports about 1000 lumens for a well-lit room. */
const NEUTRAL_INTENSITY = 1000;
/** The first spherical-harmonics coefficient for uniform unit radiance: 4π·Y₀₀. */
const SH_UNIFORM = 4 * Math.PI * 0.282095;
/** ARKit gives no light direction while world tracking, so part of the light is treated as coming from above. */
const AMBIENT_SHARE = 0.6;

/** Where a session's light estimates come from. Reflection cube maps are not provided. */
export class XRLightProbe extends EventTarget {
  readonly probeSpace: XRSpace;
  declare onreflectionchange: ((event: Event) => void) | null;

  /** @internal */
  constructor(session: XRSession) {
    super();
    this.probeSpace = new XRDerivedSpace(session, () => identity());
  }
}
defineEventHandlers(XRLightProbe, ['reflectionchange']);

export class XRLightEstimate {
  readonly sphericalHarmonicsCoefficients: Float32Array;
  readonly primaryLightDirection: DOMPointReadOnly;
  readonly primaryLightIntensity: DOMPointReadOnly;

  /** @internal */
  constructor(sh: Float32Array, direction: DOMPointReadOnly, intensity: DOMPointReadOnly) {
    this.sphericalHarmonicsCoefficients = sh;
    this.primaryLightDirection = direction;
    this.primaryLightIntensity = intensity;
  }

  /** @internal Builds an estimate from ARKit's ambient intensity and colour temperature. */
  static fromAmbient(light: LightData): XRLightEstimate {
    const scale = Math.max(light.intensity, 0) / NEUTRAL_INTENSITY;
    const [r, g, b] = kelvinToRGB(light.temperature).map((c) => c * scale) as [number, number, number];
    const sh = new Float32Array(27);
    sh[0] = r * SH_UNIFORM * AMBIENT_SHARE;
    sh[1] = g * SH_UNIFORM * AMBIENT_SHARE;
    sh[2] = b * SH_UNIFORM * AMBIENT_SHARE;
    return new XRLightEstimate(sh, makePoint(0, 1, 0, 0), makePoint(r, g, b, 1));
  }
}

/** The colour of a black body at `kelvin`, scaled so 6500 K is white. */
export function kelvinToRGB(kelvin: number): [number, number, number] {
  const raw = (k: number): [number, number, number] => {
    const t = Math.min(Math.max(k, 1000), 40000) / 100;
    const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
    const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
    return [r, g, b].map((c) => Math.min(Math.max(c, 0), 255)) as [number, number, number];
  };
  const value = raw(kelvin);
  const white = raw(6500);
  return value.map((c, i) => c / white[i]!) as [number, number, number];
}
