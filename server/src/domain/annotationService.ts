import type { Pool } from 'pg'
import {
  AnnotationValidationError,
  validateAnnotationSet,
  validateSourceSha256,
  type AnnotationWrite,
} from './annotationValidation.js'

type AnnotationActor = { userId: string }

export type ReplaceAnnotationsInput = AnnotationActor & {
  imageId: string
  expectedRevision: number
  sourceSha256: unknown
  annotations: unknown
}

export type AnnotationSnapshot = {
  imageId: string
  revision: number
  annotations: AnnotationWrite[]
}

type LockedImage = {
  id: string
  project_id: string
  sha256: string
  annotation_revision: number
  width: number
  height: number
  role: string
}

type ImageSnapshotRow = {
  id: string
  annotation_revision: number
  annotations: AnnotationWrite[] | null
}

export class AnnotationServiceError extends Error {
  constructor(
    readonly status: 403 | 404 | 409,
    readonly code: 'FORBIDDEN' | 'NOT_FOUND' | 'REVISION_CONFLICT' | 'SOURCE_IMAGE_MISMATCH',
    message: string,
    readonly currentRevision?: number,
  ) {
    super(message)
    this.name = 'AnnotationServiceError'
  }
}

/**
 * Atomically stores a full image annotation snapshot. `userId` must come from a trusted
 * authentication layer, never from request JSON or headers supplied by the caller.
 */
export async function replaceImageAnnotations(
  pool: Pool,
  input: ReplaceAnnotationsInput,
): Promise<AnnotationSnapshot> {
  assertUuid(input.userId, 'userId')
  assertUuid(input.imageId, 'imageId')
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) {
    throw new AnnotationValidationError('Expected revision must be a non-negative safe integer.', 'expectedRevision')
  }
  const sourceSha256 = validateSourceSha256(input.sourceSha256)
  const client = await pool.connect()
  let transactionOpen = false

  try {
    await client.query('BEGIN')
    transactionOpen = true

    const imageResult = await client.query<LockedImage>(`
      SELECT i.id, i.project_id, i.sha256, i.annotation_revision, i.width, i.height, wm.role
      FROM images AS i
      JOIN projects AS p ON p.id = i.project_id
      JOIN workspace_members AS wm
        ON wm.workspace_id = p.workspace_id AND wm.user_id = $2
      WHERE i.id = $1
      FOR UPDATE OF i
    `, [input.imageId, input.userId])
    const image = imageResult.rows[0]
    if (!image) {
      throw new AnnotationServiceError(404, 'NOT_FOUND', 'Image not found.')
    }
    if (!['owner', 'admin', 'annotator'].includes(image.role)) {
      throw new AnnotationServiceError(403, 'FORBIDDEN', 'Workspace role cannot change annotations.')
    }
    if (image.sha256.trim() !== sourceSha256) {
      throw new AnnotationServiceError(
        409,
        'SOURCE_IMAGE_MISMATCH',
        'The source image differs from the image used for this annotation set.',
        image.annotation_revision,
      )
    }
    if (image.annotation_revision !== input.expectedRevision) {
      throw new AnnotationServiceError(
        409,
        'REVISION_CONFLICT',
        'Annotations changed since this revision was loaded.',
        image.annotation_revision,
      )
    }

    const classes = await client.query<{ id: string }>(
      'SELECT id FROM annotation_classes WHERE project_id = $1 AND archived_at IS NULL',
      [image.project_id],
    )
    const annotations = validateAnnotationSet(
      input.annotations,
      { width: image.width, height: image.height },
      new Set(classes.rows.map(({ id }) => id)),
    )

    const revision = image.annotation_revision + 1
    await client.query(
      'INSERT INTO annotation_revisions (image_id, project_id, revision, author_user_id) VALUES ($1, $2, $3, $4)',
      [image.id, image.project_id, revision, input.userId],
    )
    await client.query(`
      INSERT INTO annotations (
        image_id, project_id, revision, annotation_id, class_id, x, y, width, height
      )
      SELECT $1, $2, $3, item.id, item.class_id, item.x, item.y, item.width, item.height
      FROM jsonb_to_recordset($4::jsonb) AS item(
        id text, class_id uuid, x double precision, y double precision,
        width double precision, height double precision
      )
    `, [image.id, image.project_id, revision, JSON.stringify(annotations.map((item) => ({
      id: item.id,
      class_id: item.classId,
      x: item.x,
      y: item.y,
      width: item.width,
      height: item.height,
    })))])
    await client.query(
      'UPDATE images SET annotation_revision = $2 WHERE id = $1',
      [image.id, revision],
    )
    await client.query('COMMIT')
    transactionOpen = false
    return { imageId: image.id, revision, annotations }
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

/** Returns one consistent, membership-scoped snapshot; userId must be authenticated. */
export async function getImageAnnotations(
  pool: Pool,
  input: AnnotationActor & { imageId: string },
): Promise<AnnotationSnapshot> {
  assertUuid(input.userId, 'userId')
  assertUuid(input.imageId, 'imageId')
  const result = await pool.query<ImageSnapshotRow>(`
    SELECT i.id, i.annotation_revision,
      COALESCE(
        jsonb_agg(jsonb_build_object(
          'id', a.annotation_id,
          'classId', a.class_id::text,
          'x', a.x,
          'y', a.y,
          'width', a.width,
          'height', a.height
        ) ORDER BY a.annotation_id) FILTER (WHERE a.annotation_id IS NOT NULL),
        '[]'::jsonb
      ) AS annotations
    FROM images AS i
    JOIN projects AS p ON p.id = i.project_id
    JOIN workspace_members AS wm
      ON wm.workspace_id = p.workspace_id AND wm.user_id = $2
    LEFT JOIN annotations AS a
      ON a.image_id = i.id AND a.revision = i.annotation_revision
    WHERE i.id = $1
    GROUP BY i.id
  `, [input.imageId, input.userId])
  const row = result.rows[0]
  if (!row) throw new AnnotationServiceError(404, 'NOT_FOUND', 'Image not found.')
  return {
    imageId: row.id,
    revision: row.annotation_revision,
    annotations: row.annotations ?? [],
  }
}

function assertUuid(value: string, path: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new AnnotationValidationError('Must be a UUID.', path)
  }
}
