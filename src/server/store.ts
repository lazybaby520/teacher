// 体验版的存储：内存 + 一个 JSON 文件。正式版换 PostgreSQL（任务 8）。

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { LessonSession, StudentState } from './lesson-types'

const FILE = process.env.TEACHER_STATE_FILE ?? join(process.cwd(), 'storage', 'state.json')

type Db = { student: StudentState; sessions: Record<string, LessonSession> }

const globalStore = globalThis as unknown as { __teacherDb?: Db }

function emptyDb(): Db {
  return { student: { id: 'student-1', mistakes: {}, lastLessonAt: {} }, sessions: {} }
}

export function db(): Db {
  if (!globalStore.__teacherDb) {
    globalStore.__teacherDb = existsSync(FILE) ? (JSON.parse(readFileSync(FILE, 'utf8')) as Db) : emptyDb()
  }
  return globalStore.__teacherDb
}

export function save(): void {
  mkdirSync(dirname(FILE), { recursive: true })
  writeFileSync(FILE, JSON.stringify(db(), null, 1))
}

// 同一节课的请求排队执行，避免两个请求同时推动状态机
const locks = new Map<string, Promise<unknown>>()

export function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  locks.set(
    key,
    next.catch(() => undefined),
  )
  return next
}
