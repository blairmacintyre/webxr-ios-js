import type { ImageTrackingData, TrackedImageData } from '../bridge/protocol';
import { XRDerivedSpace, type XRSpace } from '../core/spaces';
import type { FrameState } from '../core/XRFrame';
import type { XRSession } from '../core/XRSession';
import { fromArray, type Mat4 } from '../math/mat4';

/** The WebXR image tracking feature (https://immersive-web.github.io/marker-tracking/). */
export const IMAGE_TRACKING_FEATURE = 'image-tracking';
/** Images are scaled down so their longest side is at most this many pixels before they go to native. */
export const MAX_TRACKED_IMAGE_SIZE = 1024;

export type XRImageTrackingScore = 'untrackable' | 'trackable';
export type XRImageTrackingState = 'tracked' | 'emulated';

/** One entry of `trackedImages` in `requestSession`'s options. */
export interface XRTrackedImageInit {
  image: CanvasImageSource | ImageData;
  widthInMeters: number;
}

/** Where a tracked image is in a frame, in `local` coordinates. */
export interface ImagePose {
  transform: Mat4;
  tracked: boolean;
  measuredWidth: number;
}

/**
 * A tracked image in a frame. `imageSpace` is centred on the image with +X to its right, +Y out of its front and +Z
 * toward its bottom edge. `trackingState` is `emulated` when the image is out of view and its last pose is reused.
 */
export class XRImageTrackingResult {
  /** @internal */
  constructor(
    readonly index: number,
    readonly imageSpace: XRSpace,
    readonly trackingState: XRImageTrackingState,
    readonly measuredWidthInMeters: number,
  ) {}
}

/** Checks `trackedImages` and encodes each image as base64 PNG for native. */
export async function encodeTrackedImages(images: unknown, doc: Document): Promise<TrackedImageData[]> {
  if (!Array.isArray(images)) throw new TypeError('trackedImages must be an array');
  return Promise.all(
    images.map(async (entry: unknown, index) => {
      const init = entry as Partial<XRTrackedImageInit> | null;
      const width = init?.widthInMeters;
      if (!init?.image || typeof width !== 'number' || !Number.isFinite(width) || width <= 0) {
        throw new TypeError(`trackedImages[${index}] needs an image and a positive widthInMeters`);
      }
      return { image: encodeImage(init.image, doc), widthInMeters: width };
    }),
  );
}

function encodeImage(image: CanvasImageSource | ImageData, doc: Document): string {
  const [width, height] = imageSize(image);
  if (!width || !height) throw new TypeError('A tracked image has no pixels');
  const scale = Math.min(1, MAX_TRACKED_IMAGE_SIZE / Math.max(width, height));
  const canvas = doc.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new DOMException('Tracked images cannot be read', 'NotSupportedError');
  if (isImageData(image)) {
    if (scale === 1) {
      context.putImageData(image, 0, 0);
    } else {
      const full = doc.createElement('canvas');
      full.width = width;
      full.height = height;
      full.getContext('2d')?.putImageData(image, 0, 0);
      context.drawImage(full, 0, 0, canvas.width, canvas.height);
    }
  } else {
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
  }
  const url = canvas.toDataURL('image/png');
  const comma = url.indexOf(',');
  if (!url.startsWith('data:image/png') || comma < 0) throw new DOMException('Tracked images cannot be read', 'NotSupportedError');
  return url.slice(comma + 1);
}

function isImageData(image: unknown): image is ImageData {
  return typeof ImageData !== 'undefined' && image instanceof ImageData;
}

function imageSize(image: CanvasImageSource | ImageData): [number, number] {
  const source = image as {
    naturalWidth?: number;
    naturalHeight?: number;
    videoWidth?: number;
    videoHeight?: number;
    width?: number | { baseVal?: { value: number } };
    height?: number | { baseVal?: { value: number } };
  };
  if (source.naturalWidth) return [source.naturalWidth, source.naturalHeight ?? 0];
  if (source.videoWidth) return [source.videoWidth, source.videoHeight ?? 0];
  const dimension = (value: typeof source.width) => (typeof value === 'number' ? value : value?.baseVal?.value ?? 0);
  return [dimension(source.width), dimension(source.height)];
}

/** Keeps one image space per tracked image index and turns native image anchors into results. */
export class ImageTrackingManager {
  private readonly spaces = new Map<number, XRSpace>();

  constructor(
    private readonly session: XRSession,
    readonly scores: readonly XRImageTrackingScore[],
  ) {}

  apply(data: ImageTrackingData[] | undefined): Map<number, ImagePose> {
    const poses = new Map<number, ImagePose>();
    for (const image of data ?? []) {
      poses.set(image.index, {
        transform: fromArray(image.transform),
        tracked: image.tracked,
        measuredWidth: image.measuredWidth,
      });
    }
    return poses;
  }

  results(frame: FrameState): XRImageTrackingResult[] {
    return [...frame.images.entries()]
      .sort(([a], [b]) => a - b)
      .map(([index, pose]) => {
        let space = this.spaces.get(index);
        if (!space) {
          space = new XRDerivedSpace(this.session, (state) => state.images.get(index)?.transform ?? null);
          this.spaces.set(index, space);
        }
        return new XRImageTrackingResult(index, space, pose.tracked ? 'tracked' : 'emulated', pose.measuredWidth);
      });
  }

  clear(): void {
    this.spaces.clear();
  }
}
