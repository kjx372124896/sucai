import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export type RecordedRequest = {
  method: string
  url: string
  headers: Record<string, string | string[] | undefined>
  body: Buffer
  text: string
}

export type TestHandler = (req: RecordedRequest, res: ServerResponse) => void | Promise<void>

export type TestServer = {
  url: string
  port: number
  requests: RecordedRequest[]
  setHandler(handler: TestHandler): void
  close(): Promise<void>
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

/** 本地 mock HTTP 服务器：记录所有请求并按 handler 响应。 */
export async function startTestServer(handler?: TestHandler): Promise<TestServer> {
  const requests: RecordedRequest[] = []
  let current: TestHandler =
    handler ??
    ((_req, res) => {
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'no handler' } }))
    })

  const server: Server = createServer(async (req, res) => {
    const body = await readBody(req)
    const recorded: RecordedRequest = {
      method: req.method ?? 'GET',
      url: req.url ?? '/',
      headers: req.headers,
      body,
      text: body.toString('utf8')
    }
    requests.push(recorded)
    try {
      await current(recorded, res)
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: String(err) } }))
    }
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port

  return {
    url: `http://127.0.0.1:${port}`,
    port,
    requests,
    setHandler(h: TestHandler) {
      current = h
    },
    close() {
      return new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
    }
  }
}

export function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(data))
}
