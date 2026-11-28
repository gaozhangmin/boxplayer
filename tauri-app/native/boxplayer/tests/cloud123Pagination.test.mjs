import { afterEach, expect, test } from 'bun:test'
import { cloud123ListDir } from '../providers/providers/cloud123.mjs'

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })
const token = { access_token: 'fixture', user_id: 'fixture' }

test('123 lists later pages and filters trashed rows without losing the cursor', async () => {
  const cursors = []
  globalThis.fetch = async (input) => {
    const cursor = new URL(String(input)).searchParams.get('lastFileId')
    cursors.push(cursor)
    const data = cursor === '0'
      ? { fileList: [{ fileId: 1, parentFileId: 7, filename: 'trashed', type: 0, trashed: 1 }], lastFileId: 1 }
      : { fileList: [{ fileId: 2, parentFileId: 7, filename: 'later.txt', type: 0, size: 51, trashed: 0 }], lastFileId: -1 }
    return Response.json({ code: 0, data })
  }
  const items = await cloud123ListDir(token, '7')
  expect(cursors).toEqual(['0', '1'])
  expect(items.map(item => item.fileId)).toEqual(['2'])
})

test('123 refuses an incomplete listing when the cursor repeats', async () => {
  globalThis.fetch = async () => Response.json({ code: 0, data: { fileList: [], lastFileId: 0 } })
  await expect(cloud123ListDir(token, '7')).rejects.toThrow('分页游标未推进')
})
