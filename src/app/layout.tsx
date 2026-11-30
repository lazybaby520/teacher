import type { ReactNode } from 'react'

export const metadata = { title: 'AI 私人老师' }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  )
}
