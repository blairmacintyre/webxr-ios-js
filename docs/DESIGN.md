# webxr-ios-js 2026: design

This branch rebuilds the JavaScript side of WebXR for **WebXR Browser** (the 2026 revival of Mozilla's WebXR Viewer, in `firefox-ios-webxr2026`). It implements the current WebXR Device API, backed by ARKit through the browser's native bridge. The 2020 code is kept for reference in `legacy-2020/`; the 2020 build (`dist/webxr-2.0.js`) is what the app bundles until this one replaces it.

## Goals

- Standard WebXR: pages written for Chrome on Android (immersive-web samples, three.js, Babylon.js, A-Frame, `<model-viewer>`) run unchanged.
- `immersive-ar` sessions plus `inline`. No `immersive-vr`.
- Small and standalone: no dependency on `immersive-web/webxr-polyfill`. TypeScript, built with esbuild into one script.
- A versioned native↔JS protocol (v2), so the app and this layer can change independently.

Non-goals: running in other browsers, VR headsets, and most of the 2020 non-standard APIs (they map onto standard modules instead; see below). Face tracking, which has no standard module, stays as a custom extension.

## How it gets into a page

The app injects a small stub into every main frame (`WebXRStub.js` in the app). It defines `navigator.xr` and, on the first `requestSession`, asks native to evaluate this bundle in the page world, then forwards the call. The bundle installs `navigator.xr` (replacing the stub) and the `XR*` classes on `window`. If the web view ever exposes a native `navigator.xr` that supports `immersive-ar`, the stub steps aside; otherwise this layer replaces it.

## Structure

```
src/
  index.ts            installs navigator.xr and the XR* globals
  bridge/             protocol v2: transport, message types, request/response
  core/               XRSystem, XRSession, XRFrame, spaces, views, poses, XRRigidTransform, events
  layers/             XRWebGLLayer (and XRWebGLBinding for camera access)
  input/              transient-pointer input from touches, select events
  modules/            hit-test, anchors, plane-detection, light-estimation, dom-overlay, depth-sensing, camera-access
  math/               small mat4/quat helpers (no gl-matrix dependency)
test/                 vitest unit tests, driven by a fake native bridge
harness/              a desktop page with a simulated native side, for working without a device
```

Output: `dist/webxr-ios.js` (IIFE, ES2022, minified, with a source map), plus `dist/webxr-ios.dev.js` (unminified).

## Rendering model

The page's WebGL canvas is the AR overlay. Native draws the camera image in a view behind the transparent web view, and only advances the camera image when the page says it drew the matching frame.

- `XRWebGLLayer(session, gl)` uses the default framebuffer (`framebuffer` is `null`). When it becomes the session's `baseLayer`, the layer makes its canvas fill the viewport (fixed position, full size, device-pixel resolution) and restores it when the session ends.
- `environmentBlendMode` is `"alpha-blend"`: pages clear to transparent, and the camera shows through.
- One `XRView` (`eye: "none"`), with ARKit's projection matrix for the current viewport and orientation.
- Frame loop: native sends a `frame` message per camera frame. The layer runs the session's `requestAnimationFrame` callbacks with an `XRFrame` for it, then posts `frameDone` with that frame's timestamp, also when no callbacks were queued. This replaces the 2020 `onUpdate` handshake.

## Coordinates

ARKit and WebXR both use right-handed, Y-up, meter coordinates.

| Reference space | Meaning here |
|---|---|
| `viewer` | the camera |
| `local` | ARKit's world origin (where the session started) |
| `local-floor` | `local`, moved down to the floor: the lowest large horizontal plane once one is found, an estimate before that |
| `unbounded` | same origin as `local`; ARKit tracks large spaces |
| `bounded-floor` | not supported |

ARKit relocalization or a tracking reset makes the origin jump; that fires `reset` on the reference spaces.

## Protocol v2

One message handler, `window.webkit.messageHandlers.webxr`, carries every JS→native message as `{v: 2, type, id?, ...}`. Native answers and pushes with one global, `__webxrIOS.receive(message)`. Requests that need an answer carry an `id`; the answer is `{type: "reply", id, ok, result | error}`. Matrices are 16 numbers, column-major. Times are milliseconds on the native clock.

JS → native:

| type | body | reply |
|---|---|---|
| `hello` | `{versions: [2]}` | `{version, features, device: {screen, lidar, frontCamera}}` |
| `requestSession` | `{mode, requiredFeatures, optionalFeatures}` | `{enabledFeatures}` or error (`NotSupportedError`, `NotAllowedError`) |
| `endSession` | | |
| `frameDone` | `{timestamp}` | |
| `hitTestSource` | `{sourceId, space: "viewer" \| "local", origin, direction, entityTypes}` | |
| `cancelHitTestSource` | `{sourceId}` | |
| `hitTest` | `{origin, direction, entityTypes}` (one-off, for transient input) | `{results: [{transform, planeId?}]}` |
| `createAnchor` | `{transform}` or `{planeId, transform}` | `{anchorId}` |
| `deleteAnchor` | `{anchorId}` | |
| `setFeatureOptions` | `{depth: bool}`: whether frames should carry depth (sent while the page reads it) | |
| `getWorldMap` | | `{data, anchors}`: base64 of the archived `ARWorldMap`, and the persistent anchor handles in it |
| `loadWorldMap` | `{data}` | `{anchors}`: the persistent anchor handles restored |
| `persistAnchor` | `{anchorId}` | `{handle}` (the ARKit anchor's identifier) |
| `restoreAnchor` | `{handle}` | `{anchorId}` |
| `deletePersistentAnchor` | `{handle}` | |

Native → JS:

| type | body |
|---|---|
| `frame` | `{timestamp, viewer: transform, projection, viewport: {width, height}, tracking, anchors?, planes?, hitTests?, light?, depth?, camera?, worldMapping?, faces?}` |
| `visibility` | `{state: "visible" \| "hidden"}` (app background, interruptions) |
| `reset` | `{transform?}` (origin moved) |
| `sessionEnded` | `{reason: "user" \| "navigation" \| "error"}` |
| `resize` | `{width, height}` |

Planes are sent as changes (`planes: {updated: [{id, transform, polygon, orientation, label?}], removed: [id]}`, the polygon as x, z pairs in plane space) so a frame stays small when nothing moves. `light` is ARKit's ambient estimate, `{intensity, temperature}` (lumens, kelvin); the layer turns it into spherical harmonics and a light from above, since world tracking gives no direction. `depth` is `{width, height, data, normDepthBufferFromNormView}`: base64 little-endian millimetres from ARKit's smoothed LiDAR depth, with low-confidence pixels as 0, and only CPU depth is offered. `camera` is `{width, height, data}`: base64 of a JPEG of the camera image, already cropped and rotated to the viewport (one pixel per point, longest side at most 960) and stored bottom row first; it is sent on every frame of a session with `camera-access`. The layer decodes it with `createImageBitmap` before running the frame, so a frame waits for its image; a frame whose image finishes decoding after a newer frame arrived is dropped. `XRWebGLBinding.getCameraImage` uploads it once per frame to one texture per binding, which samples correctly at `gl_FragCoord.xy / viewportSize`.

Permissions: `requestSession` triggers the app's prompt. Features are granted per origin; `enabledFeatures` reports what was granted, and modules not granted stay inert (for example `requestHitTestSource` rejects with `NotSupportedError`).

## Features

| Feature | 2020 equivalent | Plan |
|---|---|---|
| core session, `viewer`/`local`/`local-floor`/`unbounded` | `XRDevice` session | step 1 |
| transient-pointer input (screen taps), `select*` events | custom touch handling | step 1, in JS from touch events |
| `dom-overlay` | page HTML over camera | step 1: the page already is the overlay |
| `hit-test` (including transient input) | `requestHitTest`, `XRHitResult` | step 2 |
| `anchors` | `addAnchor` / `XRAnchor` | step 2 |
| `plane-detection` | plane meshes | step 3 |
| `light-estimation` (`XRLightProbe`) | light estimate | step 3 |
| `depth-sensing` (LiDAR, `cpu-optimized`) | none | step 3 |
| `camera-access` (`XRWebGLBinding.getCameraImage`) | `XRVideoFrame` / CV data | step 4: needs camera-access permission |
| image tracking (Chrome's draft) | image anchors | `image-tracking` (below) |
| mesh detection (LiDAR) | none | later |
| world map save/load | `getWorldMap` / `setWorldMap` | custom feature `webxr-ios-world-map` (below) |
| face tracking (front camera) | `XRFaceMesh` | custom feature `webxr-ios-face-tracking` (below) |

## World maps (`webxr-ios-world-map`)

A custom feature, requested in `optionalFeatures` or `requiredFeatures`. It needs world sensing plus its own "room maps" permission, since a map is a detailed record of the room. The page owns the maps: it saves them where it likes (IndexedDB, or a server to share between devices) and hands them back later.

- `session.worldMappingStatus`: `"not-available"`, `"limited"`, `"extending"` or `"mapped"` (ARKit's `worldMappingStatus`). A map can be saved once it is `extending` or `mapped`.
- `session.getWorldMap()` resolves to an `XRWorldMap` `{data: ArrayBuffer, anchors: string[]}`.
- `session.loadWorldMap(map | ArrayBuffer | typed array)` restarts tracking from the map. Earlier anchors are deleted and the reference spaces fire `reset`; once ARKit recognizes the room, poses line up with the session the map came from.
- Persistent anchors use the anchors module's persistence API (as in Meta's browser), backed by the map rather than browser storage: `anchor.requestPersistentHandle()` keeps an anchor in maps saved from then on and returns its handle; after `loadWorldMap`, `session.persistentAnchors` lists the map's handles and `session.restorePersistentAnchor(handle)` tracks one again; `session.deletePersistentAnchor(handle)` removes it from later maps. `anchor.delete()` on a persistent anchor only stops tracking it.

`examples/world-map.html` places persistent cubes and saves and loads the map in IndexedDB.

## Face tracking (`webxr-ios-face-tracking`)

A custom feature that runs the session on the front (TrueDepth) camera with ARKit face tracking, so the page sees the user rather than the room. It needs world-sensing permission. Hit testing, anchors, plane detection, depth sensing and world maps need the rear camera's world tracking: they are dropped from `optionalFeatures`, and requiring one with face tracking fails with `NotSupportedError`. Light estimation, camera access and DOM overlay still work. Where the device supports it, ARKit also tracks device motion, so the viewer and faces have world poses.

- `frame.trackedFaces`: an `XRFaceSet` of `XRFace`s (undefined without the feature). Each face keeps its identity across frames.
- `XRFace`: `faceSpace` (centred behind the nose, +Y up, +Z out of the face), `leftEyeSpace` and `rightEyeSpace`, `vertices` (`Float32Array` of x, y, z in face space, metres; changes every frame), `indices` (`Uint16Array` triangles) and `textureCoordinates` (`Float32Array` u, v) that stay the same, `blendShapes` (a `Map` of ARKit's expression coefficients, 0 to 1, by ARKit's names such as `jawOpen`), `lookAtPoint` and `lastChangedTime`.

On the wire each frame carries `faces: [{id, transform, vertices, blendShapes, leftEye, rightEye, lookAt, indices?, uvs?}]`, with the buffers as base64; `indices` and `uvs` come only the first time a face is seen.

`examples/face.html` draws the face mesh and eyes and shows a few blend shapes.

## Image tracking (`image-tracking`)

Chrome's draft marker-tracking API (https://immersive-web.github.io/marker-tracking/), with ARKit image detection. It needs world sensing and the rear camera, so it can't be combined with face tracking.

- `requestSession(mode, {requiredFeatures: ['image-tracking'], trackedImages: [{image, widthInMeters}]})`. `image` is any `CanvasImageSource` or `ImageData`; the layer draws it into a canvas, scales it so its longest side is at most 1024 pixels, and sends it as base64 PNG. Requiring the feature without images fails with `NotSupportedError`; asking for it as optional without images drops it.
- `session.getTrackedImageScores()` resolves to `"trackable"` or `"untrackable"` per image, from ARKit's `ARReferenceImage.validate`. Untrackable images are never reported.
- `frame.getImageTrackingResults()` lists the images ARKit has found, by `index` into `trackedImages`: `imageSpace` (centred on the image, +X right, +Y out of its front, +Z toward its bottom edge), `trackingState` (`"tracked"`, or `"emulated"` when it is out of view and its last pose is kept) and `measuredWidthInMeters` (ARKit's scale estimate times the given width).

ARKit follows at most four images at once. On the wire `requestSession` sends `trackedImages: [{image, widthInMeters}]` and the reply carries `trackedImageScores`; each frame carries `images: [{index, transform, tracked, measuredWidth}]`.

`examples/image-tracking.html` draws a target to show on another screen and outlines it when tracked.

## Testing

- Unit tests (vitest + jsdom) drive the layer through a fake native bridge: scripted frames, anchors, hit results.
- `harness/` serves a page with a simulated native side (a camera you move with the mouse), so samples can be tried on a desktop browser.
- On device: the immersive-web samples (AR barebones, hit test, anchors, DOM overlay), three.js AR examples, `<model-viewer>`, A-Frame, Babylon.js.

## Steps

1. Core session, frame loop, `XRWebGLLayer`, reference spaces, transient input, DOM overlay; native protocol v2 in XRKit. The immersive-web "AR barebones" sample and three.js `webxr_ar_cones` run.
2. Hit test and anchors (three.js `webxr_ar_hittest`, immersive-web hit-test and anchors samples).
3. Planes, light estimation, depth sensing.
4. Camera access; the app bundles this build instead of `webxr-2.0.js`.
