'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

export default function StartButton({ knowledgePointId, disabled }: { knowledgePointId: string; disabled: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function start() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/lessons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ knowledgePointId }),
      })
      const data = (await res.json()) as { id?: string; error?: string }
      if (!res.ok || !data.id) throw new Error(data.error ?? `开课失败（${res.status}）`)
      router.push(`/lesson/${data.id}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <div style={{ textAlign: 'right' }}>
      <button className="primary" onClick={start} disabled={disabled || busy}>
        {busy ? '备课中…' : '开始上课'}
      </button>
      {error && <div className="muted" style={{ color: 'var(--bad)' }}>{error}</div>}
    </div>
  )
}
