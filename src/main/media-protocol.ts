import { net, protocol } from 'electron'
import { pathToFileURL } from 'node:url'
import { resolveMediaPath } from './storage/media-path'

export const MEDIA_SCHEME = 'wb-media'

export type MediaRoots = {
  /** 项目根目录（<userData>/projects），URL: wb-media://project/<projectId>/<relativePath> */
  projectsRoot: string
  /** 模板库根目录（<userData>/templates），URL: wb-media://template/<imageFile> */
  templatesRoot: string
}

/** 必须在 app ready 之前调用。 */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true
      }
    }
  ])
}

/** 注册 wb-media:// 处理器：只允许解析到项目/模板根目录内的文件，越权返回 403。 */
export function handleMediaProtocol(roots: MediaRoots): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      const urlPath = `${url.host}/${url.pathname.replace(/^\/+/, '')}`
      const file = resolveMediaPath([roots.projectsRoot, roots.templatesRoot], urlPath)
      if (!file) return new Response('Forbidden', { status: 403 })
      const res = await net.fetch(pathToFileURL(file).toString())
      if (!res.ok) return new Response('Not Found', { status: 404 })
      return res
    } catch {
      return new Response('Not Found', { status: 404 })
    }
  })
}
