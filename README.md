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
- Vitest, Testing Library, jsdom, and fake-indexeddb for frontend tests
- Fastify 5, PostgreSQL (`pg`), and Zod for the separate backend foundation
- Sharp for bounded PNG/JPEG validation and metadata extraction in authenticated image uploads

## Project structure

```text
src/
  components/layout/          Shared header and workspace navigation
  features/annotations/       Annotation types, JSON format, and panel
  features/canvas/            Canvas rendering and box geometry
  features/persistence/       IndexedDB session storage
  features/workspace/         Image workflow, state, and annotation history
server/
  src/app.ts                  Fastify health and conditionally mounted routes
  src/config/                 Environment validation
  src/database/               PostgreSQL pool and migration runner
  src/domain/                 Annotation request validation and legacy class mapping
  migrations/                 PostgreSQL schema history
  tests/                      Unit and disposable database checks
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

## Backend foundation

A separate TypeScript API package lives in `server/`. Health routes are always available:

- `GET /api/v1/health/live` — process liveness.
- `GET /api/v1/health/ready` — PostgreSQL and the user-session schema readiness.

When PostgreSQL migrations and the complete OIDC configuration are present, the API also mounts OIDC login/callback, session/logout, authenticated workspace/project/dataset/class list/create/update routes, owner-managed workspace membership routes, private image list/upload/content routes, and image annotation snapshot routes. Workspace and project data are membership-scoped; collection routes use opaque keyset cursors, and only workspace owners/admins can create or update resources. New projects receive the three existing annotation labels as stable classes. Annotation writes are workspace scoped, use `expectedRevision`, compare `sourceSha256` against the image digest, and require the configured Origin plus `x-csrf-token`. The browser workspace is not yet connected to these routes.

Workspace/project/dataset/class listing, creation, and updates; existing-user workspace membership administration; private image upload/content; and server-computed SHA-256 are implemented. Uploads accept raw PNG/JPEG bytes up to 25 MiB, 50 million pixels, and 20,000 pixels per side. Development can use a private filesystem directory; production requires S3-compatible storage. Membership changes are owner-only, cannot demote/remove owners, and do not send invitations. The browser UI is not yet connected to these routes. Upload quotas/scanning, review, and server export are not implemented.

```sh
npm --prefix server install
npm --prefix server run typecheck
npm --prefix server test
npm --prefix server run build
```

For a local health-only server, set `DATABASE_URL` to a disposable PostgreSQL database, build the server, apply migrations, then start it:

```sh
DATABASE_URL="postgresql://user:password@localhost/image_annotation" npm --prefix server run build
DATABASE_URL="postgresql://user:password@localhost/image_annotation" npm --prefix server run migrate
DATABASE_URL="postgresql://user:password@localhost/image_annotation" npm --prefix server start
```

To use authenticated routes locally, create `server/.env` from `server/.env.example`; set the actual issuer/client values, secret, database, and a generated encryption key. Register `http://localhost:5173/api/v1/auth/callback` with the provider and keep `PUBLIC_ORIGIN=http://localhost:5173` so Vite's same-origin `/api` proxy works. The server scripts load `server/.env` when present. The issuer and production origin must use HTTPS; the callback must share the public origin. Use a unique 32-byte key from `openssl rand -hex 32` for `OIDC_STATE_ENCRYPTION_KEY`, and keep the client secret and database credentials private. Development may use an absolute `IMAGE_STORAGE_DIR`; production requires PostgreSQL, complete OIDC configuration, `OBJECT_STORAGE_BUCKET`, and `OBJECT_STORAGE_REGION`. Supply AWS credentials through the standard SDK provider chain or workload IAM role, never source credentials. Keep the bucket private, block public access, and restrict IAM to the required bucket/prefix operations. Optional S3-compatible endpoints must use HTTPS in production. `HOST` defaults to `127.0.0.1`, `PORT` to `4000`, and `DATABASE_POOL_MAX` to `10` (maximum `50`). Set `HOST=0.0.0.0` only when a container or deployment platform requires it, and apply appropriate network controls. The migration runner serializes concurrent runs and records migration checksums; changing an already-applied migration is rejected. The schema has been verified against PostgreSQL 17, but other server versions are not yet tested.

## Deployment

The browser app builds to static `dist/` with `npm run build`. The API is a separate Node service under `server/`; production deployment is not configured. Frontend static hosting instructions below apply only to the browser app.

To deploy only the browser app on Vercel:

1. Push the project to a GitHub repository and import that repository into Vercel.
2. Select the Vite framework preset. Use `npm run build` as the build command and `dist` as the output directory. Vercel can also detect these settings from the Vite project. See [Vercel build configuration](https://vercel.com/docs/builds/configure-a-build).
3. Deploy, then verify the production URL by uploading an image and checking annotation export/import and browser session storage.

The app has no client-side route table, so it does not require an SPA fallback rule.

No production deployment URL is configured yet.

## Known limitations

- The browser editor still uses one active image and a browser-local session; server-backed auth and workspace/project/dataset/class/image APIs are not yet connected to the annotation workflow. S3-compatible storage is implemented, but no production bucket or credentials are configured.
- JSON import checks source dimensions but does not verify image content or identity. A different image with matching dimensions can accept the annotations.
- Browser storage can be cleared by the browser or user. Sessions do not sync between browsers or devices.
- Drawing and resizing boxes require pointer input. Keyboard controls support selection through the annotation list, deletion, history, panning, and moving a focused selection, but not keyboard-only drawing or resizing.
- Pinch zoom is not implemented. Touch navigation supports two-finger panning and the visible zoom controls.
- Desktop and mobile screenshot files are not included yet.

## Future improvements

- Consider keyboard-first annotation creation and editing.
- Connect the browser project and dataset surfaces to the authenticated resource APIs, then connect raw image upload and annotation persistence, and finish multi-image annotation workflows. Production deployment still needs an actual private bucket, least-privilege IAM, and operational lifecycle/backup configuration.
- Profile representative large images before selecting canvas optimizations.
- Compare image identity during JSON import if exports gain a stable image fingerprint.
