'use client'

import { use, useCallback, useEffect, useRef, useState } from 'react'
import type { SessionView, UiMessage } from '@/server/lesson-types'

type Input =
  | { type: 'answer'; answers: Record<string, string> }
  | { type: 'confirm'; understood: boolean }
  | { type: 'interject'; text: string }
  | { type: 'retry' }

export default function LessonPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const [view, setView] = useState<SessionView | null>(null)
  const [busy, setBusy] = useState(false)
  const [netError, setNetError] = useState<string | null>(null)
  const [question, setQuestion] = useState('')
  const bottom = useRef<HTMLDivElement>(null)

  useEffect(() => {
    fetch(`/api/lessons/${id}`)
      .then((r) => r.json())
      .then((v: SessionView) => setView(v))
      .catch((e: unknown) => setNetError(String(e)))
  }, [id])

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: 'smooth' })
  }, [view?.messages.length, busy])

  const send = useCallback(
    async (input: Input) => {
      setBusy(true)
      setNetError(null)
      try {
        const res = await fetch(`/api/lessons/${id}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        })
        const data = (await res.json()) as SessionView & { error?: string }
        if (!res.ok) throw new Error(data.error ?? `请求失败（${res.status}）`)
        setView(data)
      } catch (e) {
        setNetError(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    },
    [id],
  )

  if (!view) return <main>{netError ?? '加载中…'}</main>

  const lastCardId = [...view.messages].reverse().find((m) => m.kind === 'card')?.id
  const lastConfirmId = [...view.messages].reverse().find((m) => m.kind === 'confirm')?.id

  return (
    <main>
      <div className="topbar">
        <div className="where">
          {view.header.subject} · {view.header.code} {view.header.title} · {view.header.pages}
        </div>
        <div className="steps">
          {view.solveSteps.map((s) => (
            <span key={s.order}>
              第 {s.order} 步 {s.name}
            </span>
          ))}
        </div>
        <div className="dots">
          小概念 {view.progress.subConcept}/{view.progress.total} {'●'.repeat(view.progress.subConcept)}
          {'○'.repeat(Math.max(0, view.progress.total - view.progress.subConcept))}
          {' · '}
          <a href="/">返回</a>
        </div>
      </div>

      {view.messages.map((m) => (
        <Message
          key={m.id}
          m={m}
          active={
            !busy &&
            ((m.kind === 'card' && m.id === lastCardId && view.awaiting === 'answer') ||
              (m.kind === 'confirm' && m.id === lastConfirmId && view.awaiting === 'confirm'))
          }
          onInput={send}
        />
      ))}

      {busy && <div className="thinking">老师在写…（模型生成需要几秒到几十秒）</div>}
      {(view.error || netError) && (
        <div className="msg error">
          出错了：{view.error ?? netError}
          {view.canRetry && (
            <div style={{ marginTop: 8 }}>
              <button onClick={() => send({ type: 'retry' })} disabled={busy}>
                重试
              </button>
            </div>
          )}
        </div>
      )}
      <div ref={bottom} />

      {view.awaiting !== 'closed' && (
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault()
            if (!question.trim()) return
            void send({ type: 'interject', text: question })
            setQuestion('')
          }}
        >
          <div className="inner">
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="随时插问：哪里没懂就问"
              disabled={busy}
            />
            <button type="submit" disabled={busy || !question.trim()}>
              问
            </button>
          </div>
        </form>
      )}
    </main>
  )
}

function Message({ m, active, onInput }: { m: UiMessage; active: boolean; onInput: (i: Input) => void }) {
  switch (m.kind) {
    case 'announce':
      return <div className="msg announce">{m.text}</div>
    case 'explanation':
      return (
        <div className="msg">
          <div className="label">
            讲解 · 小概念 {m.index + 1}/{m.total}
          </div>
          <Rich text={m.text} />
          {m.warning && <div className="label" style={{ color: 'var(--warn)' }}>⚠️ {m.warning}</div>}
        </div>
      )
    case 'card':
      return <Card m={m} active={active} onInput={onInput} />
    case 'result_table':
      return (
        <div className="msg">
          <div className="label">对错表</div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>题号</th>
                  <th>你的答案</th>
                  <th>对错</th>
                  <th>用的规则（书上原话）</th>
                </tr>
              </thead>
              <tbody>
                {m.rows.map((r) => (
                  <tr key={r.index}>
                    <td>{r.index}</td>
                    <td>{r.studentAnswer}</td>
                    <td className={r.correct ? 'ok' : 'bad'}>{r.correct ? '✅' : '❌'}</td>
                    <td>{r.rule}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ marginTop: 6, fontWeight: 600 }}>{m.footer}</div>
        </div>
      )
    case 'reteach':
      return (
        <div className="msg reteach">
          <div className="label">重讲{m.wrongStep ? ` · 错在第 ${m.wrongStep} 步` : ''}</div>
          <Rich text={m.text} />
          {m.warning && <div className="label" style={{ color: 'var(--warn)' }}>⚠️ {m.warning}</div>}
        </div>
      )
    case 'confirm':
      if (m.answered) return null
      return (
        <div className="msg card">
          <div style={{ marginBottom: 8 }}>这里懂了吗？</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="primary" disabled={!active} onClick={() => onInput({ type: 'confirm', understood: true })}>
              懂了，出题吧
            </button>
            <button disabled={!active} onClick={() => onInput({ type: 'confirm', understood: false })}>
              没懂，再讲一遍
            </button>
          </div>
        </div>
      )
    case 'student':
      return <div className="msg student">{m.text}</div>
    case 'interjection_answer':
      return (
        <div className="msg">
          <div className="label">回答你的问题</div>
          <Rich text={m.text} />
        </div>
      )
    case 'summary':
      return (
        <div className="msg">
          <div className="label">考点总结表</div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {m.headers.map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {m.rows.map((row, i) => (
                  <tr key={i}>
                    {row.map((c, j) => (
                      <td key={j}>{c}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )
    case 'results': {
      const s = m.stats
      const rate = s.questions ? Math.round((s.correct / s.questions) * 100) : 0
      return (
        <div className="msg announce" style={{ whiteSpace: 'normal' }}>
          <div style={{ fontWeight: 700, fontSize: 18 }}>✅ {s.knowledgePoint} 学完</div>
          <div className="stats">
            <div className="stat">
              <b>{s.questions}</b>答题数
            </div>
            <div className="stat">
              <b>{rate}%</b>正确率
            </div>
            <div className="stat">
              <b>{s.minutes} 分钟</b>用时
            </div>
            <div className="stat">
              <b>{s.newMistakes.length}</b>新错题
            </div>
          </div>
          <div>每轮：{s.rounds.map((r) => `${r.title} ${r.correct}/${r.total}`).join(' · ')}</div>
          {s.newMistakes.length > 0 && <div>新错题：{s.newMistakes.join('、')}（下次开课先复查）</div>}
          {s.nextLesson && <div>下一课：{s.nextLesson}</div>}
          <div className="muted">
            本课模型用量：{s.tokens.calls} 次调用，输入 {s.tokens.input} token（缓存命中 {s.tokens.cachedInput}），输出{' '}
            {s.tokens.output} token
          </div>
          <div style={{ marginTop: 8 }}>
            <a href="/">回到首页</a>
          </div>
        </div>
      )
    }
    case 'notice':
      return <div className="msg notice">{m.text}</div>
  }
}

function Card({
  m,
  active,
  onInput,
}: {
  m: Extract<UiMessage, { kind: 'card' }>
  active: boolean
  onInput: (i: Input) => void
}) {
  const [picked, setPicked] = useState<Record<string, string>>(m.answers ?? {})
  const done = Boolean(m.answers)
  const ready = m.questions.every((q) => picked[q.id])
  return (
    <div className="msg card">
      <div className="label">
        {m.title} · {m.questions.length} 道
      </div>
      {m.questions.map((q, i) => (
        <div className="q" key={q.id}>
          <div className="stem">
            {m.questions.length > 1 ? `${i + 1}. ` : ''}
            {q.stem}
          </div>
          {q.options.map((o) => {
            const chosen = picked[q.id] === o.key
            return (
              <label key={o.key} className={`opt${chosen ? ' chosen' : ''}`}>
                <input
                  type="radio"
                  name={`${m.roundId}-${q.id}`}
                  checked={chosen}
                  disabled={done || !active}
                  onChange={() => setPicked({ ...picked, [q.id]: o.key })}
                />
                <span>
                  {o.key}. {o.text}
                </span>
              </label>
            )
          })}
        </div>
      ))}
      {!done && (
        <button className="primary" disabled={!active || !ready} onClick={() => onInput({ type: 'answer', answers: picked })}>
          提交{m.questions.length > 1 ? '这一组' : ''}
        </button>
      )}
    </div>
  )
}

/** 只处理模型常用的 **加粗**，其他原样显示 */
function Rich({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*\n]+\*\*)/g)
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('**') && p.endsWith('**') && p.length > 4 ? <strong key={i}>{p.slice(2, -2)}</strong> : p,
      )}
    </>
  )
}
