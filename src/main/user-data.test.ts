import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { APP_DIR_NAME, LEGACY_APP_DIR_NAME, migrateLegacyUserData } from './user-data'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wb-userdata-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('user-data migration', () => {
  it('renames the legacy data directory when the new one does not exist', () => {
    const legacy = join(dir, LEGACY_APP_DIR_NAME)
    mkdirSync(join(legacy, 'projects'), { recursive: true })
    writeFileSync(join(legacy, 'config.json'), '{"providers":[]}', 'utf8')

    expect(migrateLegacyUserData(dir)).toBe(true)
    expect(existsSync(legacy)).toBe(false)
    expect(readFileSync(join(dir, APP_DIR_NAME, 'config.json'), 'utf8')).toBe('{"providers":[]}')
    expect(existsSync(join(dir, APP_DIR_NAME, 'projects'))).toBe(true)
  })

  it('does nothing when the new directory already exists or legacy is missing', () => {
    expect(migrateLegacyUserData(dir)).toBe(false)
    mkdirSync(join(dir, APP_DIR_NAME), { recursive: true })
    const legacy = join(dir, LEGACY_APP_DIR_NAME)
    mkdirSync(join(legacy, 'projects'), { recursive: true })
    expect(migrateLegacyUserData(dir)).toBe(false)
    expect(existsSync(join(dir, APP_DIR_NAME, 'projects'))).toBe(false)
  })

  it('falls back to copying key data when renaming the legacy directory fails', () => {
    const legacy = join(dir, LEGACY_APP_DIR_NAME)
    mkdirSync(join(legacy, 'projects', 'p1'), { recursive: true })
    mkdirSync(join(legacy, 'templates'), { recursive: true })
    writeFileSync(join(legacy, 'config.json'), '{"v":1}', 'utf8')
    writeFileSync(join(legacy, 'secrets.bin'), 'secret', 'utf8')
    writeFileSync(join(legacy, 'Cache'), 'ignore', 'utf8')

    const migrated = migrateLegacyUserData(dir, {
      rename: () => {
        throw new Error('EBUSY')
      }
    })
    expect(migrated).toBe(true)
    // 旧目录被占用时保持原样；关键数据已复制到新目录，缓存不复制
    expect(existsSync(legacy)).toBe(true)
    expect(readFileSync(join(dir, APP_DIR_NAME, 'config.json'), 'utf8')).toBe('{"v":1}')
    expect(readFileSync(join(dir, APP_DIR_NAME, 'secrets.bin'), 'utf8')).toBe('secret')
    expect(existsSync(join(dir, APP_DIR_NAME, 'projects', 'p1'))).toBe(true)
    expect(existsSync(join(dir, APP_DIR_NAME, 'templates'))).toBe(true)
    expect(existsSync(join(dir, APP_DIR_NAME, 'Cache'))).toBe(false)
  })
})
