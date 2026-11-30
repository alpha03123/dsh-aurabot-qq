// 内置模块：B 站。别人发来链接时她能「看」视频（标题、简介、字幕、热评）；定时自己去刷、评论、回评论，看到好玩的分享给主人。

import { readFileSync } from 'node:fs'
import { createBili } from '../../bili/duty.js'
import { hasAnyVideos } from '../../bili/videos.js'
import { defineTool, str } from '../../tools/tools.js'
import { permOf, profileToolVisible, profilePermits } from '../../chat/access.js'
import { avatarSource } from '../../features/avatar-source.js'
import { createDanmaku, danmakuPanelRequest } from './danmaku.js'

export default {
  id: 'bili',
  name: 'B站',
  version: '1.1.0',
  description: '看别人发的 B 站视频；定时自己刷、评论、回评论；可选发弹幕；抽帧看画面、发截图；按权限改自己的头像 / 签名（bili_watch / bili_comment / bili_danmaku / send_shot / bili_set_avatar / bili_set_sign）',
  tab: 'bili',
  files: ['bili/duty.js', 'bili/api.js', 'bili/vision.js', 'bili/shots.js', 'bili/danmaku.js', 'bili/login-pause.js'],
  setup(api) {
    const { hub } = api.core
    const lastImage = new Map() // chatId → 最近一张图的网址（给 bili_set_avatar 的 last 用）
    api.on('message', (msg) => {
      const url = (msg.images || []).slice(-1)[0]?.data?.url
      if (url && /^https?:\/\//i.test(url)) lastImage.set(msg.chatId, url)
      return false
    })
    const danmaku = createDanmaku(api)
    const bili = createBili({
      getConfig: api.config, hub, memory: api.lazy('memory'), log: api.log, dsh: api.dsh,
      afterBrowse: danmaku.afterBrowse,
    })
    api.every(60_000, () => bili.tick(), '刷B站')
    // 主人来私聊时（他发的消息，不是模块推进来的系统提醒）：把攒着想跟他说的视频作为背景给她，提不提她自己定
    api.on('prompt', (content, info) => {
      try {
        const cfg = api.config()
        if (!info || !info.chat || !Array.isArray(content) || !cfg.ownerId) return content
        if (info.chat.chatId !== `private:${cfg.ownerId}` || String(info.senderId || '') !== String(cfg.ownerId)) return content
        const text = bili.savedForChat(info.sessionId || '')
        return text ? [{ type: 'text', text }, ...content] : content
      } catch (error) { return content }
    })

    // 看视频谁发的链接都能看，评论要主人开口；
    // 即使面板关了 bili.enabled，只要本地有自主生活刷过存下来的视频，也保留只读的 bili_recent / bili_video（仅主人私聊可见）。
    api.tool(({ chat, sessionId }) => {
      const enabled = Boolean(api.config().bili.enabled)
      const readOnlyArchive = [
        defineTool({
          name: 'bili_recent',
          description: '查你最近在 B 站看过、评过、分享给主人的视频（标题 + 链接 + 你当时的互动）。主人问「刚才那个视频链接发我」「你最近刷了啥」时用；query 填标题里的词，不填就是最近几个。',
          properties: { query: str('可选：标题里的词') },
          required: [],
          visibility: { ownerOnly: true },
          execute: async ({ query }) => bili.recent(String(query || '')),
        }),
        defineTool({
          name: 'bili_video',
          description: '翻一个你看过的 B 站视频的完整内容：字幕 / 语音转写全文（带时间）、画面、弹幕、评论区、你发过的评论与互动、链接。聊到某个视频的细节（讲了啥、哪段、评论怎么说、你当时评了啥）时用，只挑对方问到的部分自然接话，别照念全文。query 填 BV 号或标题里的词；字幕长会分页，page 填第几页。',
          properties: { query: str('BV 号或标题里的词'), page: str('可选：字幕第几页，默认 1') },
          required: ['query'],
          visibility: { ownerOnly: true },
          execute: async ({ query, page }) => bili.video(String(query || ''), Number(page) || 1),
        }),
      ]
      if (!enabled) return hasAnyVideos() ? readOnlyArchive : []
      return [
        defineTool({
          name: 'bili_watch',
          description: '打开一个 B 站视频看看：读标题、简介、字幕、画面和热评，别人发来 B 站链接、BV 号或分享卡片时先用它看完再聊，别没看就接话。看完按自己性格挑最戳你的 1~2 个点随口聊，别报菜名或写总结腔。link 填链接或 BV 号。',
          properties: { link: str('B 站链接、b23.tv 短链或 BV 号') },
          required: ['link'],
          visibility: { chats: ['private', 'group'] },
          execute: async ({ link }) => bili.watch(String(link || '')),
        }),
        ...readOnlyArchive,
        defineTool({
          name: 'bili_comment',
          description: '在一个 B 站视频下发评论（只有主人让你发的时候才用）。评论保持你自己的性格和日常网感，短句自然吐槽或接梗，别写复述剧情的总结腔。link 填链接或 BV 号，text 是评论内容。要 @ 人就写 @完整昵称 并在后面空一格，@主人 会换成主人的 B 站号。',
          properties: { link: str('B 站链接或 BV 号'), text: str('评论内容') },
          required: ['link', 'text'],
          visibility: {
            chats: ['private', 'group'],
            require: (where, cfg) => {
              const p = permOf(cfg, 'biliComment')
              if (p === 'off') return false
              if (p === 'owner') return where.chat?.kind === 'private' && String(where.chat.userId || '') === String(cfg.ownerId || '')
              return true
            },
          },
          execute: async ({ link, text }) => {
            // 评论权限：off / owner / all；owner 模式要求本轮所有说话人都是主人
            const perm = permOf(api.config(), 'biliComment')
            if (perm === 'off') return { ok: false, message: '这个操作在面板里关掉了' }
            if (perm === 'owner' && !hub.turnSendersAllOwner(sessionId)) return { ok: false, message: '只有主人能让我去发评论' }
            return bili.comment(String(link || ''), String(text || ''))
          },
        }),
        // 截图：刷 B 站看画面时截下来的那些帧，存在本机；仅在启用截帧（shotChance > 0）时挂载
        defineTool({
          name: 'send_shot',
          description: '把你在 B 站视频里截到的画面发到当前聊天。主人说「发张截图」「给我看看你刷到的」「刚才那个视频长啥样」这类话时用。query 填视频标题里的词或想看的内容，不填就挑最近的一张。',
          properties: { query: str('可选：视频标题关键词，或想看的内容') },
          required: [],
          visibility: { ownerOnly: true, require: (_w, cfg) => Number(cfg.bili?.shotChance) > 0 },
          execute: async ({ query }) => {
            if (!hub.turnSendersAllOwner(sessionId)) return { ok: false, message: '截图只给主人看' }
            return bili.sendShot({ chatId: chat.chatId, query: String(query || '') })
          },
        }),
        defineTool({
          name: 'list_shots',
          description: '看看你手上还有哪些 B 站截图（来自哪个视频、第几秒）。挑截图之前可以先看一眼。',
          properties: { query: str('可选，按视频标题筛选') },
          required: [],
          visibility: { ownerOnly: true, require: (_w, cfg) => Number(cfg.bili?.shotChance) > 0 },
          execute: async ({ query }) => {
            if (!hub.turnSendersAllOwner(sessionId)) return { ok: false, message: '截图只给主人看' }
            return bili.listShots(String(query || ''))
          },
        }),
      ]
    })

    // 改 B 站头像 / 签名：权限在面板「权限」页（关 / 仅主人私聊 / 所有人），默认仅主人私聊
    api.tool(({ chat, sessionId }) => {
      const cfg = api.config()
      if (!cfg.bili.enabled) return []
      const tools = []
      if (profileToolVisible(cfg, 'biliAvatar', chat)) tools.push(defineTool({
        name: 'bili_set_avatar',
        description: '换你自己 B 站账号的头像。image 填图片网址；填 last 就用这个聊天里刚才别人发的那张图（最大 2MB）。',
        properties: { image: str('图片网址（http/https），或 last 表示刚才发的那张图') },
        required: ['image'],
        execute: async ({ image }) => {
          const c = api.config()
          if (!c.bili.enabled) return { ok: false, message: 'B 站没打开' }
          const p = profilePermits(c, 'biliAvatar', chat, hub.turnSendersAllOwner(sessionId))
          if (!p.ok) return p
          const raw = String(image || '').trim()
          const useLast = !raw || /^(last|刚才|上一张|最近)/i.test(raw)
          const previous = lastImage.get(hub.chatOfSession?.(sessionId) || chat.chatId)
          if (useLast && !previous) return { ok: false, message: '这个聊天里还没人发过可用的图片网址' }
          // QQ 头像模块现在只校验网址；B站的 last 在这里解析，避免与画作编号混用。
          const src = avatarSource(useLast ? previous : raw)
          if (!src.ok) return src
          return bili.setAvatar(src.file)
        },
      }))
      if (!profileToolVisible(cfg, 'biliSign', chat)) return tools
      return [...tools, defineTool({
        name: 'bili_set_sign',
        description: '改你自己 B 站账号的个性签名（最多 70 字）。有人让你改 B 站签名时用。',
        properties: { text: str('新的签名') },
        required: ['text'],
        execute: async ({ text }) => {
          const c = api.config()
          if (!c.bili.enabled) return { ok: false, message: 'B 站没打开' }
          const p = profilePermits(c, 'biliSign', chat, hub.turnSendersAllOwner(sessionId))
          if (!p.ok) return p
          return bili.setSign(text)
        },
      })]
    })

    api.route('/bili/state', async () => ({ ok: true, ...bili.state(), account: await bili.account() }))
    api.route('/bili/account', async () => bili.account(true))
    api.route('/bili/run', async () => bili.run({ force: true }))
    api.route('/bili/replies', async () => bili.checkReplies())
    api.route('/bili/danmaku/state', async () => danmaku.state())
    for (const action of ['inspect', 'send']) {
      api.route('/bili/danmaku/' + action, async (req) => {
        if (!danmakuPanelRequest(req)) return { ok: false, message: '请从 B 站面板发起弹幕操作' }
        return danmaku[action](await api.core.http.body(req))
      })
    }
    api.tool(({ chat, level, sessionId }) => {
      const cfg = api.config()
      if (!cfg.bili.enabled || !cfg.bili.danmakuEnabled || level !== 'full'
        || chat.kind !== 'private' || String(chat.userId) !== String(cfg.ownerId)) return []
      return defineTool({
        name: 'bili_danmaku',
        description: '只有主人明确让你发弹幕时才用。link 为视频或番剧链接；seconds 为当前分P内的出现时间（秒），part 为分P或ss链接的选集序号。不要替主人猜时间或内容。',
        properties: {
          link: str('B站视频 / 番剧完整链接或 BV、av、ep、ss 编号'), text: str('一行弹幕文字，最多100字'),
          seconds: { type: 'number', minimum: 0, description: '出现时间（秒）' },
          part: { type: 'integer', minimum: 1, description: '分P / 选集序号，默认1' },
        },
        required: ['link', 'text', 'seconds'],
        execute: async ({ link, text, seconds, part }) => {
          if (!hub.turnSendersAllOwner(sessionId)) return { ok: false, message: '只有主人私聊让我发弹幕才行' }
          return danmaku.send({ video: link, text, seconds, part })
        },
      })
    })
    // 截图库（面板里看全部、手动删）
    api.route('/bili/shots', async () => ({ ...bili.libraryShots(), limit: api.config().bili.shotLibrary }))
    api.route('/bili/shot/image', async (req, res) => {
      const p = bili.shotFileOf(api.core.http.query(req).file)
      if (!p) return api.core.http.send(res, 404, '')
      return api.core.http.send(res, 200, readFileSync(p), 'image/jpeg')
    })
    api.route('/bili/shot/delete', async (req) => bili.deleteShot(String((await api.core.http.body(req)).file || '')))
    return bili
  },
}
