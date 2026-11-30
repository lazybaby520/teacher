import { knowledgePoints, providerFromEnv, subjects } from '@/server/lesson'
import StartButton from './start-button'

export const dynamic = 'force-dynamic'

export default function Home() {
  const provider = providerFromEnv()
  return (
    <main>
      <h1>AI 私人老师 · 体验版</h1>
      <p className="muted">
        用原型的真实教材数据上课。模型：{provider ? provider.label : '未配置（见 README）'}
      </p>
      {subjects.map((s) => (
        <section key={s.id}>
          <h2>{s.name}</h2>
          <div className="kp-list">
            {knowledgePoints
              .filter((k) => k.subjectId === s.id)
              .map((k) => (
                <div className="kp" key={k.id}>
                  <div>
                    <div className="title">
                      {k.code} {k.title}
                    </div>
                    <div className="muted">
                      教材 {k.pages} · {k.subConcepts.length} 个小概念
                    </div>
                  </div>
                  <StartButton knowledgePointId={k.id} disabled={!provider} />
                </div>
              ))}
          </div>
        </section>
      ))}
      <p className="muted" style={{ marginTop: 24 }}>
        体验版说明：还没有导入真题原卷，真题环节先跳过。错题本里预先导入了原型的错题（L1、L7、L8 等），所以逻辑课开头可能先复查。
      </p>
    </main>
  )
}
