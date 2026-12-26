import { describe, expect, it } from 'vitest'
import { installWindowDropGuard } from './window-drop-guard'

type Target = Parameters<typeof installWindowDropGuard>[0]

describe('installWindowDropGuard', () => {
  it('prevents default on window-level dragover and drop so files dropped outside a drop zone cannot navigate', () => {
    const target = new EventTarget()
    const uninstall = installWindowDropGuard(target as unknown as Target)

    const over = new Event('dragover', { cancelable: true })
    const drop = new Event('drop', { cancelable: true })
    target.dispatchEvent(over)
    target.dispatchEvent(drop)

    expect(over.defaultPrevented).toBe(true)
    expect(drop.defaultPrevented).toBe(true)

    uninstall()
    const after = new Event('drop', { cancelable: true })
    target.dispatchEvent(after)
    expect(after.defaultPrevented).toBe(false)
  })
})
