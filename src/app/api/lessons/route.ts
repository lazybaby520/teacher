import { NextResponse } from 'next/server'
import { startLesson, viewOf } from '@/server/lesson'
import { withLock } from '@/server/store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const body = (await req.json()) as { knowledgePointId?: string }
  if (!body.knowledgePointId) return NextResponse.json({ error: '缺少考点' }, { status: 400 })
  const session = await withLock('new-lesson', () => startLesson(body.knowledgePointId!))
  return NextResponse.json(viewOf(session))
}
