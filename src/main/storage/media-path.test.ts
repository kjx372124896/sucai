import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resolveMediaPath, resolveWithinRoot } from './media-path'

let dir: string
let projectsRoot: string
let templatesRoot: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wb-mediapath-'))
  projectsRoot = join(dir, 'projects')
  templatesRoot = join(dir, 'templates')
  await mkdir(projectsRoot, { recursive: true })
  await mkdir(templatesRoot, { recursive: true })
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('resolveMediaPath', () => {
  it('resolves valid project and template paths', () => {
    expect(resolveMediaPath([projectsRoot, templatesRoot], 'project/p1/assets/a.png')).toBe(
      resolve(projectsRoot, 'p1/assets/a.png')
    )
    expect(resolveMediaPath([projectsRoot, templatesRoot], 'template/t1.png')).toBe(
      resolve(templatesRoot, 't1.png')
    )
    const nested = resolveMediaPath([projectsRoot, templatesRoot], 'project/p1/exports/gif-1.gif')
    expect(nested).toBe(resolve(projectsRoot, 'p1/exports/gif-1.gif'))
  })

  it('rejects traversal, encoded traversal, absolute paths and empty segments', () => {
    const roots = [projectsRoot, templatesRoot]
    expect(resolveMediaPath(roots, 'project/../secret.txt')).toBeNull()
    expect(resolveMediaPath(roots, 'project/p1/../../secret.txt')).toBeNull()
    expect(resolveMediaPath(roots, 'project/p1/%2e%2e/%2e%2e/secret.txt')).toBeNull()
    expect(resolveMediaPath(roots, 'template/%252e%252e/x')).toBeNull()
    expect(resolveMediaPath(roots, 'project//assets/a.png')).toBeNull()
    expect(resolveMediaPath(roots, 'project/p1//a.png')).toBeNull()
    expect(resolveMediaPath(roots, 'project/p1/./a.png')).toBeNull()
    expect(resolveMediaPath(roots, '/etc/passwd')).toBeNull()
    expect(resolveMediaPath(roots, 'C:/Windows/win.ini')).toBeNull()
    expect(resolveMediaPath(roots, 'project/C:/Windows/win.ini')).toBeNull()
    expect(resolveMediaPath(roots, 'project/p1\\..\\..\\x.png')).toBeNull()
    expect(resolveMediaPath(roots, '..')).toBeNull()
    expect(resolveMediaPath(roots, '')).toBeNull()
  })

  it('rejects unknown prefixes and missing template root', () => {
    expect(resolveMediaPath([projectsRoot, templatesRoot], 'other/p1/a.png')).toBeNull()
    expect(resolveMediaPath([projectsRoot, templatesRoot], 'p1/a.png')).toBeNull()
    expect(resolveMediaPath([projectsRoot], 'template/t1.png')).toBeNull()
    expect(resolveMediaPath([], 'project/p1/a.png')).toBeNull()
  })

  it('rejects symlink escapes when the target exists', async () => {
    const outside = join(dir, 'outside')
    await mkdir(outside, { recursive: true })
    await writeFile(join(outside, 'secret.txt'), 'secret', 'utf8')
    const p1 = join(projectsRoot, 'p1')
    await mkdir(p1, { recursive: true })
    try {
      await symlink(outside, join(p1, 'link'), 'junction')
    } catch {
      return // 无权限创建符号链接时跳过
    }
    expect(resolveMediaPath([projectsRoot, templatesRoot], 'project/p1/link/secret.txt')).toBeNull()
  })
})

describe('resolveWithinRoot', () => {
  it('returns resolved path for safe relative paths only', () => {
    expect(resolveWithinRoot(projectsRoot, 'p1/assets/a.png')).toBe(
      resolve(projectsRoot, 'p1/assets/a.png')
    )
    expect(resolveWithinRoot(projectsRoot, '../x')).toBeNull()
    expect(resolveWithinRoot(projectsRoot, '')).toBeNull()
    expect(resolveWithinRoot(projectsRoot, '/abs')).toBeNull()
    expect(resolveWithinRoot(projectsRoot, 'a\\b')).toBeNull()
    expect(resolveWithinRoot(projectsRoot, 'a\u0000b')).toBeNull()
  })
})
