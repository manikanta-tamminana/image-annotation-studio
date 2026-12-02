import { AnnotationValidationError } from './annotationValidation.js'

export type ListOptions = { limit: number; cursor: string | null }
export type ListPage<T> = { data: T[]; page: { nextCursor: string | null } }
type TimeCursor = { kind: 'time'; createdAt: string; id: string }
type NameCursor = { kind: 'name'; name: string; id: string }

export function parseListOptions(query: unknown): ListOptions {
  if (typeof query !== 'object' || query === null || Array.isArray(query)) {
    throw new AnnotationValidationError('Query parameters are invalid.', 'query')
  }
  const values = query as Record<string, unknown>
  const rawLimit = values.limit
  const limit = rawLimit === undefined ? 50 : typeof rawLimit === 'string' && /^\d+$/.test(rawLimit) ? Number(rawLimit) : NaN
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new AnnotationValidationError('Limit must be an integer from 1 to 100.', 'limit')
  }
  const rawCursor = values.cursor
  if (rawCursor !== undefined && (typeof rawCursor !== 'string' || rawCursor.length < 1 || rawCursor.length > 1024)) {
    throw new AnnotationValidationError('Cursor must be a single opaque string up to 1024 characters.', 'cursor')
  }
  return { limit, cursor: typeof rawCursor === 'string' ? rawCursor : null }
}

export function decodeTimeCursor(cursor: string | null): TimeCursor | null {
  if (cursor === null) return null
  const value = decodeCursor(cursor)
  if (!isRecord(value) || value.kind !== 'time' || typeof value.createdAt !== 'string' || typeof value.id !== 'string' || !isUuid(value.id)) {
    throw new AnnotationValidationError('Cursor is invalid for this collection.', 'cursor')
  }
  const time = new Date(value.createdAt)
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(value.createdAt) || !Number.isFinite(time.getTime())) {
    throw new AnnotationValidationError('Cursor is invalid for this collection.', 'cursor')
  }
  return { kind: 'time', createdAt: value.createdAt, id: value.id }
}

export function decodeNameCursor(cursor: string | null): NameCursor | null {
  if (cursor === null) return null
  const value = decodeCursor(cursor)
  if (!isRecord(value) || value.kind !== 'name' || typeof value.name !== 'string' || value.name.length > 80 || typeof value.id !== 'string' || !isUuid(value.id)) {
    throw new AnnotationValidationError('Cursor is invalid for this collection.', 'cursor')
  }
  return { kind: 'name', name: value.name, id: value.id }
}

export function encodeTimeCursor(createdAt: Date | string, id: string): string {
  const timestamp = createdAt instanceof Date ? createdAt.toISOString() : createdAt
  return Buffer.from(JSON.stringify({ kind: 'time', createdAt: timestamp, id })).toString('base64url')
}

export function encodeNameCursor(name: string, id: string): string {
  return Buffer.from(JSON.stringify({ kind: 'name', name: name.toLowerCase(), id })).toString('base64url')
}

export function timePage<T extends { id: string; _cursorCreatedAt: Date | string }>(rows: T[], limit: number): ListPage<Omit<T, '_cursorCreatedAt'>> {
  const hasNextPage = rows.length > limit
  const visibleRows = rows.slice(0, limit)
  const last = visibleRows.at(-1)
  return {
    data: visibleRows.map(({ _cursorCreatedAt, ...row }) => row as Omit<T, '_cursorCreatedAt'>),
    page: { nextCursor: hasNextPage && last ? encodeTimeCursor(last._cursorCreatedAt, last.id) : null },
  }
}

export function namePage<T extends { id: string; _cursorName: string }>(rows: T[], limit: number): ListPage<Omit<T, '_cursorName'>> {
  const hasNextPage = rows.length > limit
  const visibleRows = rows.slice(0, limit)
  const last = visibleRows.at(-1)
  return {
    data: visibleRows.map(({ _cursorName, ...row }) => row as Omit<T, '_cursorName'>),
    page: { nextCursor: hasNextPage && last ? encodeNameCursor(last._cursorName, last.id) : null },
  }
}

function decodeCursor(cursor: string): unknown {
  if (!/^[A-Za-z0-9_-]+$/.test(cursor)) throw new AnnotationValidationError('Cursor is invalid.', 'cursor')
  try {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8')
    if (Buffer.from(decoded).toString('base64url') !== cursor) throw new Error('non-canonical cursor')
    return JSON.parse(decoded) as unknown
  } catch {
    throw new AnnotationValidationError('Cursor is invalid.', 'cursor')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}
