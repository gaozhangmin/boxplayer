import { describe, expect, it } from 'bun:test'
import {
  createGuangYaHostStorageClient,
  guangyaDeleteFilesAndWait,
  guangyaMoveFilesAndWait,
  guangyaWaitTask,
} from '../guangyaHostOps'

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('guangyaHostOps (OpenList alignment)', () => {
  it('polls move_file taskId via /nd.bizuserres.s/v1/get_task_status until status=2', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = []
    let poll = 0
    const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input)
      const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>
      calls.push({ url, body })
      if (url.endsWith('/nd.bizuserres.s/v1/file/move_file')) {
        return jsonResponse({ code: 0, msg: 'success', data: { taskId: 'task-move-1' } })
      }
      if (url.endsWith('/nd.bizuserres.s/v1/get_task_status')) {
        poll += 1
        return jsonResponse({ code: 0, msg: 'success', data: { status: poll < 2 ? 1 : 2 } })
      }
      throw new Error(`unexpected url ${url}`)
    }) as typeof fetch

    await guangyaMoveFilesAndWait(['f1'], 'dir-2', { fetchImpl, sleep: async () => {}, intervalMs: 1 })
    expect(calls.map(c => new URL(c.url).pathname)).toEqual([
      '/nd.bizuserres.s/v1/file/move_file',
      '/nd.bizuserres.s/v1/get_task_status',
      '/nd.bizuserres.s/v1/get_task_status',
    ])
    expect(calls[0]?.body).toEqual({ fileIds: ['f1'], parentId: 'dir-2' })
    expect(calls[1]?.body).toEqual({ taskId: 'task-move-1' })
  })

  it('falls back to /userres/v1/get_task_status on 404 and throws on failed task status', async () => {
    const fetch404 = (async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input)
      if (url.endsWith('/nd.bizuserres.s/v1/file/delete_file')) {
        return jsonResponse({ code: 0, msg: 'success', data: { taskId: 'task-del-1' } })
      }
      if (url.endsWith('/nd.bizuserres.s/v1/get_task_status')) {
        return jsonResponse({ code: 404, msg: 'not found' }, 404)
      }
      if (url.endsWith('/userres/v1/get_task_status')) {
        return jsonResponse({ code: 0, msg: 'success', data: { status: 2 } })
      }
      throw new Error(`unexpected ${url}`)
    }) as typeof fetch

    await guangyaDeleteFilesAndWait(['f1'], { fetchImpl: fetch404, sleep: async () => {} })

    const fetchFail = (async () =>
      jsonResponse({ code: 0, msg: 'success', data: { status: 3 } })) as unknown as typeof fetch
    await expect(guangyaWaitTask('task-bad', { fetchImpl: fetchFail, sleep: async () => {} })).rejects.toThrow(
      'GUANGYA_TASK_FAILED',
    )
  })

  it('calls resolveRes before createTask for HTTP subtitle URLs', async () => {
    const order: string[] = []
    let createdPayload: unknown = null
    const baseClient = {
      listFiles: async () => [],
      createDir: async () => 'd1',
      renameFile: async () => {},
      deleteFiles: async () => {},
      moveFiles: async () => {},
      resolveRes: async (url: string) => {
        order.push(`resolve:${url}`)
        return { resType: 1, url: 'https://resolved.example/sub.srt' }
      },
      createTask: async (input: { url: string; parentId: string; newName: string; fileIndexes?: number[] }) => {
        order.push(`create:${input.url}`)
        createdPayload = input
        return 'task-sub-1'
      },
      listTask: async () => [],
      getShareAccessToken: async () => 'tok',
      listShareFiles: async () => [],
      restoreShare: async () => 't1',
      getTaskStatus: async () => ({ status: 2 }),
      getSpace: async () => null,
    }
    const wrapped = createGuangYaHostStorageClient(baseClient)
    const taskId = await wrapped.createTask({
      url: 'http://file0.assrt.net/onthefly/1/-/1/sub.srt',
      parentId: 'dir-1',
      newName: 'Movie.zh.srt',
    })
    expect(taskId).toBe('task-sub-1')
    expect(order).toEqual([
      'resolve:http://file0.assrt.net/onthefly/1/-/1/sub.srt',
      'create:https://resolved.example/sub.srt',
    ])
    expect(createdPayload).toEqual({
      url: 'https://resolved.example/sub.srt',
      parentId: 'dir-1',
      newName: 'Movie.zh.srt',
    })
  })
})
