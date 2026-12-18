# webxr-ios-js

The JavaScript that implements the WebXR Device API inside **WebXR Browser** for iOS (the 2026 revival of Mozilla's WebXR Viewer), backed by ARKit through the browser's native bridge.

This is not a polyfill for general use. It only works inside WebXR Browser.

- Design and protocol: [docs/DESIGN.md](docs/DESIGN.md)
- The 2020 WebXR Viewer code: [legacy-2020/](legacy-2020/)

## Development

```
npm install
npm run build      # dist/webxr-ios.js and dist/webxr-ios.dev.js
npm run dev        # rebuild on change
npm test
npm run check      # typecheck, tests and build
```
