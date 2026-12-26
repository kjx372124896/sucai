import { useState, type DragEvent } from 'react'
import { ImagePlus, Trash2, Upload } from 'lucide-react'
import type { ProductRef } from '@shared/contracts'
import { getBridge, ipcErrorMessage } from '../../lib/bridge'
import { mediaUrl } from '../../lib/media'
import { useProjectStore } from '../../stores/project-store'
import { Button, IconButton } from '../ui/Button'
import { InlineError } from '../ui/Field'
import { toast } from '../ui/Toast'

function baseName(p: string): string {
  return p.split(/[\\/]/).pop() ?? p
}

export function ProductRefsPanel(): React.JSX.Element {
  const project = useProjectStore((s) => s.currentProject)
  const updateState = useProjectStore((s) => s.updateState)
  const [busy, setBusy] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [error, setError] = useState<string>()
  const [missing, setMissing] = useState<Set<string>>(new Set())

  if (!project) return <></>
  const projectId = project.id
  const refs = project.productRefs

  const markMissing = (id: string): void => {
    setMissing((prev) => {
      if (prev.has(id)) return prev
      const next = new Set(prev)
      next.add(id)
      return next
    })
  }

  const runImport = async (source: 'dialog' | 'drop', paths?: string[]): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      const res = await getBridge().assets.importImages(projectId, 'product', source, paths)
      if (res.imported.length > 0) {
        updateState((p) => {
          const start = p.productRefs.length
          const added = res.imported.map((it, i): ProductRef => ({
            ...it.asset,
            order: start + i + 1
          }))
          return { ...p, productRefs: [...p.productRefs, ...added] }
        })
        toast('success', `已导入 ${res.imported.length} 张商品参考图`)
      }
      if (res.errors.length > 0) {
        const msg = res.errors.map((e) => `${baseName(e.path)}：${e.error}`).join('；')
        setError(msg)
        toast('error', msg)
      }
    } catch (err) {
      const msg = ipcErrorMessage(err)
      setError(msg)
      toast('error', msg)
    } finally {
      setBusy(false)
    }
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer.files ?? [])
    if (files.length === 0) return
    let paths: string[] = []
    try {
      paths = files
        .map((f) => getBridge().assets.getFilePath(f))
        .filter((p): p is string => typeof p === 'string' && p.length > 0)
    } catch {
      paths = []
    }
    if (paths.length === 0) {
      setError('无法读取拖入文件的路径，请点击「导入商品参考图」按钮选择文件')
      return
    }
    void runImport('drop', paths)
  }

  const removeRef = (id: string): void => {
    updateState((p) => ({
      ...p,
      productRefs: p.productRefs.filter((r) => r.id !== id).map((r, i) => ({ ...r, order: i + 1 }))
    }))
  }

  return (
    <section aria-label="商品参考图" data-testid="product-refs-panel">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h2 className="text-sm font-semibold">商品参考图</h2>
          <span className="text-[11px] text-[var(--wb-text-muted)]">{refs.length} 张</span>
        </div>
        <Button
          size="sm"
          variant="secondary"
          loading={busy}
          icon={<ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />}
          onClick={() => void runImport('dialog')}
        >
          导入商品参考图
        </Button>
      </div>

      <div
        onDragOver={(e) => {
          if (Array.from(e.dataTransfer.types ?? []).includes('Files')) {
            e.preventDefault()
            setDragOver(true)
          }
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        className={
          dragOver
            ? 'rounded-lg border-2 border-dashed border-[var(--wb-primary)] bg-[var(--wb-primary-soft)] p-2'
            : 'rounded-lg border-2 border-dashed border-transparent p-0'
        }
      >
        {refs.length === 0 ? (
          <p className="rounded-lg border border-dashed border-[var(--wb-border-strong)] px-3 py-4 text-center text-xs leading-relaxed text-[var(--wb-text-muted)]">
            还没有商品参考图
            <br />
            点击「导入商品参考图」或把图片拖到这里
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5" aria-label="商品参考图列表">
            {refs.map((ref) => (
              <li
                key={ref.id}
                className="flex items-center gap-2.5 rounded-lg border border-[var(--wb-border)] bg-[var(--wb-surface-2)]/50 p-1.5"
                data-testid="product-ref-item"
              >
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--wb-text)] text-[11px] font-semibold text-[var(--wb-bg)]">
                  {ref.order}
                </span>
                <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface-3)]">
                  {missing.has(ref.id) ? (
                    <span className="flex h-full w-full items-center justify-center text-center text-[9px] leading-tight text-[var(--wb-danger)]">
                      素材缺失
                    </span>
                  ) : (
                    <img
                      src={mediaUrl(projectId, ref.path)}
                      alt={ref.name}
                      loading="lazy"
                      className="h-full w-full object-cover"
                      onError={() => markMissing(ref.id)}
                    />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium" title={ref.name}>
                    {ref.name}
                  </div>
                  <div className="text-[11px] text-[var(--wb-text-muted)]">
                    {ref.width}×{ref.height}
                  </div>
                </div>
                <IconButton
                  label={`移除参考图 ${ref.name}`}
                  onClick={() => removeRef(ref.id)}
                  className="hover:bg-[var(--wb-danger-soft)] hover:text-[var(--wb-danger)]"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-1.5 min-h-4">
        <InlineError message={error} />
      </div>
      {refs.length > 0 && (
        <p className="mt-1 flex items-center gap-1 text-[11px] text-[var(--wb-text-faint)]">
          <Upload className="h-3 w-3" aria-hidden="true" />
          编号即模型参考图顺序；可继续导入或拖入追加
        </p>
      )}
    </section>
  )
}
