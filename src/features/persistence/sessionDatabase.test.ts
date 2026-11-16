// @vitest-environment node
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearSession, loadSession, saveSession } from './sessionDatabase'

const session = {
  filename: 'sample.png',
  width: 4,
  height: 3,
  annotations: [{ id: 'box-1', x: 1, y: 1, width: 2, height: 1, label: 'Defect' as const }],
  imageBlob: new Blob(['image-data'], { type: 'image/png' }),
}

describe('session database', () => {
  beforeEach(async () => clearSession())

  it('saves and restores the image blob with its annotations', async () => {
    await saveSession(session)
    const restored = await loadSession()

    expect(restored?.filename).toBe(session.filename)
    expect(restored?.width).toBe(session.width)
    expect(restored?.annotations).toEqual(session.annotations)
    expect(restored?.imageBlob).toBeInstanceOf(Blob)
    expect(await restored?.imageBlob.text()).toBe('image-data')
  })

  it('clears the active session', async () => {
    await saveSession(session)
    await clearSession()

    expect(await loadSession()).toBeNull()
  })
})
