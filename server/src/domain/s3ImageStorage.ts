import { randomUUID } from 'node:crypto'
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import type { ImageStorage } from './imageStorage.js'

/** Private S3-compatible storage. The bucket must have public access blocked and encryption enabled. */
export class S3ImageStorage implements ImageStorage {
  private readonly client: S3Client

  constructor(private readonly bucket: string, client: S3Client) {
    this.client = client
  }

  async write(bytes: Buffer, extension: 'png' | 'jpg'): Promise<string> {
    const objectKey = `images/${randomUUID()}.${extension}`
    await this.client.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: objectKey,
      Body: bytes,
      ContentLength: bytes.byteLength,
      ServerSideEncryption: 'AES256',
      IfNoneMatch: '*',
    }))
    return objectKey
  }

  async read(objectKey: string): Promise<Buffer> {
    assertImageKey(objectKey)
    const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: objectKey }))
    if (!result.Body) throw new Error('Stored image has no content.')
    return Buffer.from(await result.Body.transformToByteArray())
  }

  async remove(objectKey: string): Promise<void> {
    assertImageKey(objectKey)
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: objectKey }))
  }
}

export function createS3ImageStorage(options: {
  bucket: string
  region: string
  endpoint?: string
  forcePathStyle?: boolean
}): S3ImageStorage {
  const client = new S3Client({
    region: options.region,
    ...(options.endpoint ? { endpoint: options.endpoint } : {}),
    ...(options.forcePathStyle !== undefined ? { forcePathStyle: options.forcePathStyle } : {}),
  })
  return new S3ImageStorage(options.bucket, client)
}

function assertImageKey(key: string): void {
  if (!/^images\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:png|jpg)$/.test(key)) {
    throw new Error('Invalid private image object key.')
  }
}
