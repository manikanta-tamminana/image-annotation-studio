import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3'
import { describe, expect, it, vi } from 'vitest'
import { S3ImageStorage } from './s3ImageStorage.js'

describe('S3ImageStorage', () => {
  it('writes private encrypted objects under generated keys without ACLs', async () => {
    const send = vi.fn().mockResolvedValue({})
    const storage = new S3ImageStorage('private-images', { send } as unknown as S3Client)
    const key = await storage.write(Buffer.from('image'), 'png')
    const command = send.mock.calls[0][0] as PutObjectCommand
    expect(key).toMatch(/^images\/[0-9a-f-]+\.png$/)
    expect(command.input).toMatchObject({
      Bucket: 'private-images', Key: key, Body: Buffer.from('image'), ContentLength: 5,
      ServerSideEncryption: 'AES256', IfNoneMatch: '*',
    })
    expect(command.input).not.toHaveProperty('ACL')
  })

  it('reads and removes only generated image keys', async () => {
    const key = 'images/123e4567-e89b-42d3-a456-426614174000.jpg'
    const bytes = Buffer.from('trusted bytes')
    const send = vi.fn()
      .mockResolvedValueOnce({ Body: { transformToByteArray: async () => bytes } })
      .mockResolvedValueOnce({})
    const storage = new S3ImageStorage('private-images', { send } as unknown as S3Client)
    expect(await storage.read(key)).toEqual(bytes)
    expect(send.mock.calls[0][0]).toBeInstanceOf(GetObjectCommand)
    await storage.remove(key)
    expect(send.mock.calls[1][0]).toBeInstanceOf(DeleteObjectCommand)
    await expect(storage.read('../other')).rejects.toThrow('Invalid private image object key')
    expect(send).toHaveBeenCalledTimes(2)
  })
})
