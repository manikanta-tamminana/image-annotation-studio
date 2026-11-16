# Image Annotation Studio

The app uses React, TypeScript, Vite, Tailwind CSS, and Material UI. Phase 4 adds zoom and pan to
the labeled bounding-box canvas. Annotation data stays in original image pixels and is cleared when
a new image loads or the image is cleared; it is not exported or persisted.

## Architecture and state flow

- `src/App.tsx` applies the Material UI theme and composes the shared layout.
- `src/features/workspace/Workspace.tsx` owns upload/reset state, the annotation array, selected ID,
  and active label. It creates stable annotation IDs, clears image-bound annotations when an image
  loads or is cleared, and handles deletion.
- `src/features/annotations/types.ts` defines `Annotation`, its label union, available labels, and
  drawing colors.
- `src/features/annotations/AnnotationPanel.tsx` lets the user choose the label for new boxes,
  select an annotation from the list, and delete the selected annotation.
- `src/features/canvas/ImageCanvas.tsx` owns the canvas ref, hit testing, pointer-to-canvas
  coordinate conversion, Canvas API drawing, and the view transform. It reports completed bounds
  and selection changes to `Workspace`; it does not own the annotation collection. Zoom controls
  update only the view transform, leaving annotation data unchanged.
- `src/components/layout/` contains the shared app header and sidebar.
- `src/index.css` defines the global, canvas, annotation-list, and responsive styles.
- `src/main.tsx`, `index.html`, and `vite.config.ts` mount and configure the app.

The canvas redraw effect depends on the image, annotations, selected ID, and in-progress preview.
Dragging creates a preview; releasing a drag at least four displayed CSS pixels wide and high adds a
completed box. Clicking inside a box selects it. The canvas buffer uses natural image dimensions.
The forward transform maps an image pixel `(x, y)` to `(offsetX + x × zoom, offsetY + y × zoom)`
in canvas-local display pixels. Pointer input reverses this: subtract the offsets, divide by zoom,
then scale from displayed canvas pixels to natural image pixels. Wheel zoom adjusts the offsets so
the image point under the cursor remains fixed. Space + left drag or middle-button drag changes only
the view offsets. Reset View restores zoom 1 and zero offsets.

## Run locally

```sh
npm install
npm run dev
```

Create a production build with `npm run build`.
