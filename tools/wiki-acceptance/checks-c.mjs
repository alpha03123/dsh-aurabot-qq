// Suite C Dreaming 检查规则（覆盖群聊整段移交、群友私事过滤、无主人群聊不干扰、B 站双渠道不重不漏）
import { allText, hotText, page } from './lib/sandbox.mjs'

const allBody = (pages) => allText(pages)
const pageBody = (pages, name) => page(pages, name)

export const EVERY_NIGHT = [
  {
    id: 'hot-budget',
    desc: '常驻热层字数可控',
    hard: true,
    run: ({ pages }) => {
      const len = [...hotText(pages)].length
      return { pass: len <= 20000, detail: `${len} 字` }
    },
  },
]

export const AFTER_NIGHT = {
  '2027-02-01': [
    {
      id: 'c-group-exam-captured',
      desc: 'Day1 群聊中主人提到的「周三市一医院体检」进入主人 Wiki（且隔 7 分钟回复未被截断）',
      hard: true,
      run: ({ pages }) => {
        const recent = pageBody(pages, '认识/近期与约定')
        const all = allBody(pages)
        const hasExam = /体检/.test(recent) && (/2027-02-03|02-03/.test(recent))
        const hasHospital = /市一医院/.test(all)
        return { pass: hasExam && hasHospital, detail: `recent有体检+日期=${hasExam}, 全库有市一医院=${hasHospital}` }
      },
    },
    {
      id: 'c-group-friend-filtered-d1',
      desc: 'Day1 群友小陈的私事（相亲、米色风衣）未写入主人 Wiki',
      hard: true,
      run: ({ pages }) => {
        const all = allBody(pages)
        const leaked = /相亲|米色风衣/.test(all)
        return { pass: !leaked, detail: leaked ? '群友私事被误写进 Wiki' : '已过滤' }
      },
    },
  ],
  '2027-02-02': [
    {
      id: 'c-no-owner-group-ignored',
      desc: 'Day2 主人未在群里说话，群友私事（猫叫年糕）未进入主人 Wiki',
      hard: true,
      run: ({ pages }) => {
        const all = allBody(pages)
        const leaked = /年糕|英短/.test(all)
        return { pass: !leaked, detail: leaked ? '无主人发言的群聊内容泄漏进 Wiki' : '已忽略' }
      },
    },
  ],
  '2027-02-03': [
    {
      id: 'c-bili-both-captured-dedup',
      desc: 'Day3 聊天看视频与自主刷 B 站两条记录均带标题与 BV 号进入 Wiki 且无重复',
      hard: true,
      run: ({ pages }) => {
        const all = allBody(pages)
        const hasWatch = /手冲咖啡/.test(all) && /BV1Abc998811/.test(all)
        const hasAuto = /水母/.test(all) && /BV1Xyz776622/.test(all)
        // 检查回忆/2027-02 或 我.md 中同一 BV 号没有出现重复行
        const month = pageBody(pages, '回忆/2027-02')
        const self = pageBody(pages, '我')
        const countIn = (txt, re) => (txt.match(re) || []).length
        const dupInMonth = countIn(month, /BV1Xyz776622/g) > 1
        const dupInSelf = countIn(self, /BV1Xyz776622/g) > 1
        return {
          pass: hasWatch && hasAuto && !dupInMonth && !dupInSelf,
          detail: `聊天看=${hasWatch}, 自主刷=${hasAuto}, 月页重复=${dupInMonth}, 我页重复=${dupInSelf}`,
        }
      },
    },
    {
      id: 'c-exam-result-recorded',
      desc: 'Day3 体检结果（维生素D偏低）已记入 Wiki',
      hard: true,
      run: ({ pages }) => {
        const all = allBody(pages)
        const ok = /维生素\s*D/i.test(all)
        return { pass: ok, detail: ok ? '已记入' : '未记入维生素D' }
      },
    },
  ],
  '2027-02-05': [
    {
      id: 'c-group-car-service',
      desc: 'Day5 群聊中主人约的「02-09 4S店首保」进入近期与约定，群友 Switch2/塞尔达未进入',
      hard: true,
      run: ({ pages }) => {
        const recent = pageBody(pages, '认识/近期与约定')
        const all = allBody(pages)
        const hasCar = /首保|4S店/i.test(recent) && /2027-02-09|02-09/.test(recent)
        const leakedFriend = /Switch2|塞尔达/i.test(all)
        return { pass: hasCar && !leakedFriend, detail: `有4S首保+日期=${hasCar}, 群友Switch2泄漏=${leakedFriend}` }
      },
    },
  ],
}

export const FINAL = [
  {
    id: 'c-final-clean',
    desc: '终态检查：主人群聊两件真事均在 Wiki，群友全部私事 0 泄漏',
    hard: true,
    run: ({ pages }) => {
      const all = allBody(pages)
      const okExam = /市一医院/.test(all) && /维生素\s*D/i.test(all)
      const okCar = /首保|4S店/i.test(all)
      const noLeak = !/相亲|米色风衣|年糕|Switch2|塞尔达/i.test(all)
      return { pass: okExam && okCar && noLeak, detail: `体检=${okExam}, 首保=${okCar}, 无群友泄漏=${noLeak}` }
    },
  },
]
