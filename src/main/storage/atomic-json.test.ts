import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readJsonFile, writeJsonAtomic } from './atomic-json'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wb-atomic-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('atomic-json', () => {
  it('writes nested JSON and reads it back', async () => {
    const file = join(dir, 'nested', 'data.json')
    await writeJsonAtomic(file, { a: 1, b: ['x', '中文'] })
    const read = await readJsonFile<{ a: number; b: string[] }>(file)
    expect(read).toEqual({ a: 1, b: ['x', '中文'] })
  })

  it('overwrites existing content completely and leaves no temp files', async () => {
    const file = join(dir, 'data.json')
    await writeJsonAtomic(file, { big: 'x'.repeat(5000) })
    await writeJsonAtomic(file, { small: true })
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ small: true })
    expect(await readdir(dir)).toEqual(['data.json'])
  })

  it('returns null for a missing file', async () => {
    expect(await readJsonFile(join(dir, 'missing.json'))).toBeNull()
  })

  it('throws a readable error for corrupt JSON', async () => {
    const file = join(dir, 'bad.json')
    await writeFile(file, '{ not json', 'utf8')
    await expect(readJsonFile(file)).rejects.toThrow(/无法解析 JSON/)
  })
})
