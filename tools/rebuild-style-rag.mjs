// 从 style-rag-curated.json 重建本地 Style RAG 向量索引（style-rag-index.json）
// 用法：node tools/rebuild-style-rag.mjs [curated.json路径] [index.json输出路径]

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const DEFAULT_DIR = join(homedir(), '.dsh', 'plugins-data', 'aurabot')
const inputPath = process.argv[2] || join(DEFAULT_DIR, 'style-rag-curated.json')
const outputPath = process.argv[3] || join(DEFAULT_DIR, 'style-rag-index.json')
const embedBase = process.env.STYLE_RAG_EMBED_URL || 'http://127.0.0.1:11435/v1'
const model = process.env.STYLE_RAG_EMBED_MODEL || 'BAAI/bge-small-zh-v1.5'

function cleanContext(h) {
  return String(h || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^(?:主人|星璃|群友[A-Z]?)[:：]\s*/, '').trim())
    .filter(Boolean)
    .join(' / ')
}

const curated = JSON.parse(readFileSync(inputPath, 'utf8'))
if (!Array.isArray(curated) || !curated.length) {
  throw new Error(`语料文件为空或格式不对：${inputPath}`)
}

const inputs = curated.map((it) => cleanContext(it.h))
const res = await fetch(`${embedBase.replace(/\/+$/, '')}/embeddings`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ model, input: inputs }),
  signal: AbortSignal.timeout(20000),
})
if (!res.ok) throw new Error(`Embedding 服务返回 HTTP ${res.status}`)
const json = await res.json()
const vecs = (json?.data || []).map((d) => {
  const v = d.embedding
  let norm = 0
  for (let i = 0; i < v.length; i++) norm += v[i] * v[i]
  norm = Math.sqrt(norm) || 1
  return v.map((x) => Number((x / norm).toFixed(6)))
})
if (vecs.length !== curated.length) throw new Error(`向量数量不匹配：${vecs.length} !== ${curated.length}`)

const out = {
  persona: 'xingli',
  model,
  createdAt: new Date().toISOString(),
  source: inputPath,
  items: curated.map((it, i) => ({
    scope: it.scope === 'group' ? 'group' : 'private',
    h: String(it.h || ''),
    a: String(it.a || ''),
    v: vecs[i],
  })),
}
writeFileSync(outputPath, JSON.stringify(out), 'utf8')
console.log(`已重建 ${out.items.length} 条 Style RAG 向量索引 -> ${outputPath}`)
