import { randomUUID } from 'node:crypto'
import { chmod, mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import path from 'node:path'

export type StoredImage = { objectKey: string; bytes: Buffer }

export interface ImageStorage {
  write(bytes: Buffer, extension: 'png' | 'jpg'): Promise<string>
  read(objectKey: string): Promise<Buffer>
  remove(objectKey: string): Promise<void>
}

/** Private filesystem object storage. Keys are generated server-side and never derived from client paths. */
export class PrivateImageStorage implements ImageStorage {
  readonly root: string

  constructor(rootDirectory: string) {
    if (!path.isAbsolute(rootDirectory)) throw new Error('Image storage directory must be an absolute path.')
    this.root = path.resolve(rootDirectory)
  }

  async write(bytes: Buffer, extension: 'png' | 'jpg'): Promise<string> {
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    await chmod(this.root, 0o700)
    const objectKey = `${randomUUID()}.${extension}`
    const temporaryKey = `.${randomUUID()}.tmp`
    const temporaryPath = this.resolveKey(temporaryKey)
    const targetPath = this.resolveKey(objectKey)
    let file
    try {
      file = await open(temporaryPath, 'wx', 0o600)
      await file.writeFile(bytes)
      await file.sync()
      await file.close()
      file = undefined
      await rename(temporaryPath, targetPath)
      return objectKey
    } catch (error) {
      await file?.close().catch(() => undefined)
      await rm(temporaryPath, { force: true }).catch(() => undefined)
      throw error
    }
  }

  async read(objectKey: string): Promise<Buffer> {
    return readFile(this.resolveKey(objectKey))
  }

  async remove(objectKey: string): Promise<void> {
    await rm(this.resolveKey(objectKey), { force: true })
  }

  private resolveKey(objectKey: string): string {
    if (!/^(?:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:png|jpg)|\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp)$/.test(objectKey)) {
      throw new Error('Invalid private image object key.')
    }
    const resolved = path.resolve(this.root, objectKey)
    if (!resolved.startsWith(`${this.root}${path.sep}`)) throw new Error('Image object key escaped its storage root.')
    return resolved
  }
}
