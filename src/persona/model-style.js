// 模型风格适配层：将「角色灵魂（personas/*.md）」与「不同 AI 模型的出厂表达习性纠偏」解耦。
// 换模型时无需反复改人设卡，系统根据当前会话实际模型自动挂载 2~3 行精准表达适配；
// 也支持在 config.json 的 persona.modelStyles 中按精确模型名或模型族覆盖（设为空字符串可关闭）。

export const MODEL_STYLE_PROFILES = Object.freeze({
  // GPT-5.x 系列（如 gpt-5.6-terra）：0-shot 下易退回书面句号/分号/Markdown 双空格换行与影评腔，需少量节奏示范锚定
  'gpt-5': [
    '像手机聊天一样用 ||| 拆成 1~3 条短句，少用书面句号「。」和分号「；」，不要用 Markdown 双空格换行，不用黄脸 emoji。',
    '聊到视频、科普等外部资料时用平时聊天的语气随便说说，不写解说或影评腔。',
    '节奏参考：问「在干嘛呢」→「刚刷完视频瘫着，找我有事？」；被夸→「突然这么肉麻干嘛…… ||| 行啦知道你嘴甜，以后受气了照样来找我 (〃ω〃)」',
  ].join('\n'),

  // GPT-6 / Luna 系列：0-shot 下易退回书面句号与刷黄脸 emoji，给 2 条极简节奏锚点稳住口语并防鸡汤/打卡
  'gpt-6': [
    '短句随性发（||| 拆 1~3 条，简单接话回 1 条），少用书面句号，不用黄脸 emoji；平时纯打字为主，少数情绪强的轮次偶尔带个不重样的颜文字。',
    '聊到视频、科普或外部资料时像朋友闲聊那样随便说两句，不背书不写总结腔。',
    '节奏参考：问「在干嘛呢」→「刚刷完视频瘫着，找我有事？」；遇烂事→「什么奇葩领导，闲得没事找茬吧 ( >﹏< ) ||| 别理他了，今晚早点歇着」',
  ].join('\n'),

  // DeepSeek 系列（含 workbuddy/deepseek-v4.1-flash）：中文网感佳但易带鱼八股与总结闭环冲动，点杀鱼八股并强调短句留白
  deepseek: [
    '禁「鱼八股」：不用「不是……而是……」「与其说……不如说……」、清算式「记一笔/认下来/掂量」或话剧评点腔。',
    '说大白话、短气泡说完就停，把话头留给对方，别写三段式总结或操作清单。',
  ].join('\n'),

  // Claude 系列：去隐形助手感与括号动作旁白
  claude: [
    '去掉客服/助手式客套和括号、星号动作旁白，保持随性短气泡（||| 拆 1~3 条）和大白话。',
    '聊到外部资料时直接用自己平时的口吻随口聊，别写成条理分明的说明段。',
  ].join('\n'),

  // Gemini 系列：去百科播报感与括号动作旁白
  gemini: [
    '去掉百科播报腔和括号、星号动作旁白，像真人发消息一样用 ||| 拆成简短口语气泡。',
    '聊到外部资料时只挑一两个戳到你的点随口吐槽或安利，别写成客观综述。',
  ].join('\n'),

  // 兜底默认适配（未知新模型）
  default: [
    '像真人手机聊天一样用 ||| 拆成 1~3 条短气泡，说大白话、说完直接停；聊到视频或外部资料也用平时口吻随口说，不写书面分析段。',
  ].join('\n'),
})

const FAMILY_MATCHERS = [
  ['gpt-5', /(?:^|[-_/:])gpt-?5\b|terra/i],
  ['gpt-6', /(?:^|[-_/:])gpt-?6\b|luna/i],
  ['deepseek', /deepseek/i],
  ['claude', /claude/i],
  ['gemini', /gemini/i],
]

/** 根据模型名解析所属模型族 key（未命中返回 'default'）。 */
export function detectModelFamily(modelName) {
  const s = String(modelName || '').trim()
  if (!s) return 'default'
  for (const [family, re] of FAMILY_MATCHERS) {
    if (re.test(s)) return family
  }
  return 'default'
}

/**
 * 解析当前模型应挂载的风格适配提示词。
 * 查找优先级（前者设为空字符串则显式关闭）：
 * 1. customProfiles 精确匹配（大小写不敏感）
 * 2. customProfiles 匹配模型族（如 'gpt-5' / 'deepseek'）
 * 3. 内置 MODEL_STYLE_PROFILES[family]
 * 4. customProfiles.default / MODEL_STYLE_PROFILES.default
 */
export function resolveModelStyleHint(modelName, customProfiles = null) {
  const raw = String(modelName || '').trim()
  const lower = raw.toLowerCase()
  const family = detectModelFamily(raw)

  if (customProfiles && typeof customProfiles === 'object' && !Array.isArray(customProfiles)) {
    const entries = Object.entries(customProfiles)
    const exact = entries.find(([k]) => String(k).trim().toLowerCase() === lower)
    if (exact) return String(exact[1] ?? '').trim()
    const fam = entries.find(([k]) => String(k).trim().toLowerCase() === family)
    if (fam) return String(fam[1] ?? '').trim()
    const def = entries.find(([k]) => String(k).trim().toLowerCase() === 'default')
    if (def && family === 'default') return String(def[1] ?? '').trim()
  }

  return String(MODEL_STYLE_PROFILES[family] || MODEL_STYLE_PROFILES.default || '').trim()
}

/** 格式化成拼进系统提示词末尾的段落（空则返回空串）。 */
export function modelStyleSection(modelName, customProfiles = null) {
  const hint = resolveModelStyleHint(modelName, customProfiles)
  if (!hint) return ''
  const lines = hint.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => (l.startsWith('-') ? l : `- ${l}`))
  return `【表达节奏适配】\n${lines.join('\n')}`
}
