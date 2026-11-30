import { NextResponse } from 'next/server'
import { handleInput, viewOf, type StudentInput } from '@/server/lesson'
import { db, withLock } from '@/server/store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

export async function GET(_req: Request, { params }: Params) {
  const { id } = await params
  const session = db().sessions[id]
  if (!session) return NextResponse.json({ error: '找不到这节课' }, { status: 404 })
  return NextResponse.json(viewOf(session))
}

export async function POST(req: Request, { params }: Params) {
  const { id } = await params
  const session = db().sessions[id]
  if (!session) return NextResponse.json({ error: '找不到这节课' }, { status: 404 })
  const input = (await req.json()) as StudentInput
  await withLock(id, () => handleInput(session, input))
  return NextResponse.json(viewOf(session))
}
