import { describe, expect, it } from 'vitest'
import {
  decodeNameCursor,
  decodeTimeCursor,
  encodeNameCursor,
  encodeTimeCursor,
  namePage,
  parseListOptions,
  timePage,
} from './pagination.js'

const firstId = 'f47ac10b-58cc-4372-a567-0e02b2c3d479'
const secondId = 'f47ac10b-58cc-4372-a567-0e02b2c3d480'
const firstTime = '2026-12-02T00:00:00.000Z'

describe('opaque collection pagination', () => {
  it('defaults to 50 rows and accepts cursor limits only from 1 to 100', () => {
    expect(parseListOptions({})).toEqual({ limit: 50, cursor: null })
    expect(parseListOptions({ limit: '1', cursor: 'opaque' })).toEqual({ limit: 1, cursor: 'opaque' })
    expect(() => parseListOptions({ limit: '101' })).toThrow('Limit must be an integer from 1 to 100')
    expect(() => parseListOptions({ limit: ['1', '2'] })).toThrow('Limit must be an integer from 1 to 100')
    expect(() => parseListOptions({ cursor: ['one', 'two'] })).toThrow('Cursor must be a single opaque string')
  })

  it('round-trips stable timestamp/id and normalized-name cursors', () => {
    const timeCursor = encodeTimeCursor(firstTime, firstId)
    expect(decodeTimeCursor(timeCursor)).toEqual({ kind: 'time', createdAt: firstTime, id: firstId })
    const nameCursor = encodeNameCursor('Crack', secondId)
    expect(decodeNameCursor(nameCursor)).toEqual({ kind: 'name', name: 'crack', id: secondId })
    const preciseTimeCursor = encodeTimeCursor('2026-12-02T00:00:00.123456Z', firstId)
    expect(decodeTimeCursor(preciseTimeCursor)?.createdAt).toBe('2026-12-02T00:00:00.123456Z')
  })

  it('rejects malformed, wrong-kind, and invalid-identifier cursors', () => {
    expect(() => decodeTimeCursor('not base64!')).toThrow('Cursor is invalid')
    expect(() => decodeTimeCursor(encodeNameCursor('Defect', firstId))).toThrow('Cursor is invalid for this collection')
    expect(() => decodeNameCursor(encodeTimeCursor(firstTime, firstId))).toThrow('Cursor is invalid for this collection')
    const invalidId = Buffer.from(JSON.stringify({ kind: 'time', createdAt: firstTime, id: 'bad' })).toString('base64url')
    expect(() => decodeTimeCursor(invalidId)).toThrow('Cursor is invalid for this collection')
  })

  it('returns the next opaque cursor only when a lookahead row exists and strips sort keys', () => {
    const rows = [
      { id: firstId, name: 'A', _cursorCreatedAt: new Date(firstTime) },
      { id: secondId, name: 'B', _cursorCreatedAt: new Date('2026-12-01T00:00:00.000Z') },
    ]
    const page = timePage(rows, 1)
    expect(page.data).toEqual([{ id: firstId, name: 'A' }])
    expect(decodeTimeCursor(page.page.nextCursor)).toEqual({ kind: 'time', createdAt: firstTime, id: firstId })
    expect(timePage(rows.slice(0, 1), 1).page.nextCursor).toBeNull()
    const named = namePage([{ id: firstId, name: 'Crack', _cursorName: 'crack' }], 1)
    expect(named.data).toEqual([{ id: firstId, name: 'Crack' }])
    expect(named.page.nextCursor).toBeNull()
  })
})
