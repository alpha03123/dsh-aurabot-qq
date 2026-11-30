// 动态风格记忆（Style RAG）：用本地向量服务从星璃语料索引里按当前语境召回 2 条语感示范。
// 只作用于 private/group 聊天且人格匹配时，按轮注入用户消息前缀（不改动 system prompt，保留 KV cache）。
// 本地 embedding 服务不可用或超时（800ms）时静默降级跳过，不影响聊天主链路。

import { existsSync, readFileSync, statSync } from 'node:fs'
import { dataDir } from '../core/store.js'

const INDEX_FILE = () => dataDir('style-rag-index.json')
const DEFAULT_BASE_URL = 'http://127.0.0.1:11435/v1'
const DEFAULT_MODEL = 'BAAI/bge-small-zh-v1.5'
const DEFAULT_TOP_K = 2
const DEFAULT_MIN_SCORE = 0.66
const DEFAULT_MAX_GAP = 0.08
const DEFAULT_TIMEOUT_MS = 800

let cache = { mtimeMs: 0, data: null }

function loadIndex() {
  const file = INDEX_FILE()
  if (!existsSync(file)) return null
  try {
    const st = statSync(file)
    if (cache.data && cache.mtimeMs === st.mtimeMs) return cache.data
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (!parsed || !Array.isArray(parsed.items)) return null
    cache = { mtimeMs: st.mtimeMs, data: parsed }
    return parsed
  } catch {
    return null
  }
}

function cleanQuery(raw, prevText = '') {
  const strip = (s) => String(s || '')
    .replace(/【[^】]{1,24}】[^：\n]*：/g, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  let q = strip(raw)
  if (q.length < 6 && prevText) {
    const p = strip(prevText)
    if (p) q = `${p.slice(-120)} / ${q}`.trim()
  }
  return q.slice(-240)
}

async function embedQuery(text, { baseUrl, model, apiKey, timeoutMs }) {
  const url = `${String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '')}/embeddings`
  const headers = { 'content-type': 'application/json' }
  if (apiKey) headers.authorization = `Bearer ${apiKey}`
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model: model || DEFAULT_MODEL, input: [text] }),
    signal: AbortSignal.timeout(timeoutMs || DEFAULT_TIMEOUT_MS),
  })
  if (!res.ok) return null
  const json = await res.json()
  const vec = json?.data?.[0]?.embedding
  if (!Array.isArray(vec) || !vec.length) return null
  let norm = 0
  for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i]
  norm = Math.sqrt(norm) || 1
  return vec.map((v) => v / norm)
}

function dot(a, b) {
  const n = Math.min(a.length, b.length)
  let s = 0
  for (let i = 0; i < n; i++) s += a[i] * b[i]
  return s
}

/**
 * 为当前聊天轮次检索最贴近的风格语感参考块；不满足条件或异常时返回空字符串。
 */
export async function styleRagBlock({ chat, queryText, prevText = '', cfg = {}, log = null }) {
  if (!chat || (chat.kind !== 'private' && chat.kind !== 'group')) return ''
  const srCfg = cfg.persona?.styleRag || {}
  if (srCfg.enabled === false) return ''
  const idx = loadIndex()
  if (!idx || !idx.items?.length) return ''
  const currentPersona = String(cfg.persona?.current || '').trim()
  if (idx.persona && currentPersona && idx.persona !== currentPersona) return ''

  const q = cleanQuery(queryText, prevText)
  if (q.length < 2) return ''

  const vecCfg = cfg.memory?.vector || {}
  if (vecCfg.enabled === false) return ''

  let qVec = null
  try {
    qVec = await embedQuery(q, {
      baseUrl: vecCfg.baseUrl || DEFAULT_BASE_URL,
      model: idx.model || vecCfg.model || DEFAULT_MODEL,
      apiKey: vecCfg.apiKey || '',
      timeoutMs: Number(srCfg.timeoutMs) || DEFAULT_TIMEOUT_MS,
    })
  } catch (err) {
    log?.debug?.(`style-rag 向量检索跳过：${err.message}`)
    return ''
  }
  if (!qVec) return ''

  const scope = chat.kind === 'group' ? 'group' : 'private'
  const minScore = Number.isFinite(Number(srCfg.minScore)) ? Number(srCfg.minScore) : DEFAULT_MIN_SCORE
  const topK = Math.max(1, Math.min(4, Number(srCfg.topK) || DEFAULT_TOP_K))

  const scored = []
  for (const it of idx.items) {
    if (it.scope !== scope || !Array.isArray(it.v)) continue
    const score = dot(qVec, it.v)
    if (score >= minScore) scored.push({ score, h: it.h, a: it.a })
  }
  if (!scored.length) return ''
  scored.sort((a, b) => b.score - a.score)
  const topScore = scored[0].score
  const picks = scored
    .filter((p, i) => i === 0 || (topScore - p.score) <= DEFAULT_MAX_GAP)
    .slice(0, topK)

  log?.debug?.(`style-rag(${chat.chatId}): 命中 ${picks.length} 条 (${picks.map((p) => p.score.toFixed(2)).join(', ')})`)
  const lines = picks.map((p) => {
    const hFlat = String(p.h || '').replace(/\n+/g, ' / ')
    return `- 语境：${hFlat}\n  星璃：${p.a}`
  })
  return `【星璃日常语感切片（仅参考口语松弛感、短句留白与分寸；顺着当下话题自然接话，绝不照抄原句或编造参考里的事）】\n${lines.join('\n')}`
}
