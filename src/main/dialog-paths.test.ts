import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createDialogPathStore } from './dialog-paths'

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'wb-dialog-paths-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

describe('dialog path store', () => {
  it('remembers the last directory per role and survives a new store instance', async () => {
    const dir = await tempDir()
    const store = createDialogPathStore(dir)
    expect(await store.getLastDir('product')).toBeUndefined()

    await store.rememberFile('product', join(dir, 'refs', 'a.png'))
    await store.rememberFile('template', join(dir, 'tpl', 't.png'))
    expect(await store.getLastDir('product')).toBe(join(dir, 'refs'))
    expect(await store.getLastDir('template')).toBe(join(dir, 'tpl'))

    const reloaded = createDialogPathStore(dir)
    expect(await reloaded.getLastDir('product')).toBe(join(dir, 'refs'))
    expect(await reloaded.getLastDir('template')).toBe(join(dir, 'tpl'))
    expect(await reloaded.getLastDir('group')).toBeUndefined()
  })
})
