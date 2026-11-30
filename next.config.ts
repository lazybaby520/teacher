import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  devIndicators: false,
  // 不让开发服务器自动生成 AGENTS.md
  agentRules: false,
} as NextConfig

export default nextConfig
