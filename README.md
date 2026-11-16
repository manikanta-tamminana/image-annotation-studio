# Image Annotation Studio

Image Annotation Studio is a browser based workspace for reviewing a single PNG or JPEG image and creating labeled bounding boxes. Boxes use original image pixel coordinates, so zooming and panning do not change the annotation data. The app is built with React, TypeScript, and Vite, with Material UI components and Tailwind CSS tooling.

## Features

- Upload and preview PNG or JPEG images.
- Draw, select, move, resize, and delete `Scratch`, `Crack`, and `Defect` boxes.
- Undo and redo annotation edits with the controls or keyboard shortcuts.
- Zoom from 20% to 800% of the fitted canvas, zoom around the pointer with the mouse wheel, pan with Space + drag or middle mouse, or pan with a two-finger drag on touch screens.
- Nudge the selected box with the arrow keys (hold Shift for 10-pixel steps); use Delete/Backspace to remove it and Ctrl/Command+Z and Ctrl/Command+Shift+Z to undo and redo.
- Save and restore one active image session in the current browser using IndexedDB.
- Import and export annotation JSON.

## Screenshots

Screenshots are not included yet. Add captures from the verified desktop and mobile layouts here when available.

## Technology

- React 19 and TypeScript 7
- Vite 8
- Material UI 9
- Tailwind CSS 4
- Vitest, Testing Library, jsdom, and fake-indexeddb for automated tests

## Project structure

```text
src/
  components/layout/          Shared header and workspace navigation
  features/annotations/       Annotation types, JSON format, and panel
  features/canvas/            Canvas rendering and box geometry
  features/persistence/       IndexedDB session storage
  features/workspace/         Image workflow, state, and annotation history
```

`Workspace` coordinates image loading, annotation history, import/export, and persistence. `ImageCanvas` renders image-pixel annotations and maps pointer input back to natural image dimensions. `annotationJson` validates annotation files, while `sessionDatabase` stores the active image Blob and session records in IndexedDB.

## Canvas coordinates and navigation

The canvas backing store uses the source image's natural width and height. The browser scales that canvas to fit the scrollable viewport, then the pointer handler maps each CSS-pixel position through the rendered canvas bounds back to source-image pixels. Zoom therefore changes the view without changing saved annotation coordinates. The mouse wheel zooms around the pointer; zoom buttons use the viewport center. Space + left drag and middle-mouse drag pan with a mouse. Two simultaneous touch pointers pan using their midpoint. Arrow keys nudge a focused canvas selection by one source pixel, or ten pixels with Shift.

## Getting started

Requires Node.js 22.12 or newer and npm.

```sh
npm install
npm run dev
```

## Build and tests

```sh
npm test
npm run build
```

The Vitest suite covers annotation JSON validation, geometry and coordinate interactions, history, IndexedDB storage, annotation controls, and the workspace upload/import/persistence flows.

## Annotation JSON format

An export contains a schema version, source filename and dimensions, and an array of boxes with stable IDs, labels, and bounds in image pixels:

```json
{
  "schemaVersion": 1,
  "image": { "filename": "sample.png", "width": 640, "height": 480 },
  "annotations": [
    { "id": "box-1", "x": 24, "y": 32, "width": 120, "height": 90, "label": "Scratch" }
  ]
}
```

Import validates the schema version, image metadata, unique IDs, supported labels, finite coordinates, positive box sizes, and image bounds. The active image must have matching width and height; filename and image contents are not compared, so a different image with the same dimensions can pass. Import replaces the annotation list. JSON files contain annotation metadata only, not the image.

## Browser session storage

The app stores one active image Blob and its session metadata in IndexedDB. It attempts to restore the saved image and annotations when the app opens in the same browser profile. Edits are saved automatically after a short delay, and **Save session** saves immediately. **Clear session** removes saved data while leaving the current workspace open; **Clear image** removes both the current image and saved session. This is browser-local storage, not a server backup or cross-device sync. Browser storage may be cleared by the user or browser.

## Deployment

The app builds to the static `dist/` directory with `npm run build`. It has no backend or environment variables.

To deploy on Vercel:

1. Push the project to a GitHub repository and import that repository into Vercel.
2. Select the Vite framework preset. Use `npm run build` as the build command and `dist` as the output directory. Vercel can also detect these settings from the Vite project. See [Vercel build configuration](https://vercel.com/docs/builds/configure-a-build).
3. Deploy, then verify the production URL by uploading an image and checking annotation export/import and browser session storage.

The app has no client-side route table, so it does not require an SPA fallback rule.

No production deployment URL is configured yet.

## Known limitations

- Only one active image and one browser-local session are supported; there are no accounts, server backups, projects, or multi-image datasets.
- JSON import checks source dimensions but does not verify image content or identity. A different image with matching dimensions can accept the annotations.
- Browser storage can be cleared by the browser or user. Sessions do not sync between browsers or devices.
- Drawing and resizing boxes require pointer input. Keyboard controls support selection through the annotation list, deletion, history, panning, and moving a focused selection, but not keyboard-only drawing or resizing.
- Pinch zoom is not implemented. Touch navigation supports two-finger panning and the visible zoom controls.
- Desktop and mobile screenshot files are not included yet.

## Future improvements

- Consider keyboard-first annotation creation and editing.
- Add project and multi-image dataset workflows if the app's scope expands beyond one active image.
- Profile representative large images before selecting canvas optimizations.
- Compare image identity during JSON import if exports gain a stable image fingerprint.
