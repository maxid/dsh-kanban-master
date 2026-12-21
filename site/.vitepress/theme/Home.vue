<script setup lang="ts">
import { computed, ref } from 'vue'
import { useData, withBase } from 'vitepress'

const { lang, isDark } = useData()
const en = computed(() => lang.value.startsWith('en'))
const t = (zh: string, english: string) => en.value ? english : zh
const guide = (page: string) => withBase(`${en.value ? '/en' : ''}/guide/${page}`)
const selected = ref(0)
const screens = computed(() => [
  { name: t('看板', 'Board'), file: 'board-light', icon: 'M3 4h5v16H3z M10 4h4v10h-4z M16 4h5v6h-5z', caption: t('拖动卡片推进工作，在待验收列核对交付。', 'Move cards through five stages and review the handoff.') },
  { name: t('时间线', 'Timeline'), file: 'timeline', icon: 'M6 2v5m0 4v4m0 4v3 M11 9h10m-10 8h7 M8 9a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M8 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0', caption: t('按时间回看执行、评论和交付记录。', 'Trace each run, comment, and delivery in order.') },
  { name: t('日程', 'Calendar'), file: 'schedule', icon: 'M3 5h18v16H3z M3 10h18 M8 3v4m8-4v4 M7 14h2m3 0h2m3 0h1m-11 3h2', caption: t('对照截止日期和下次执行时间，安排当天的工作。', 'Check deadlines and the next scheduled run for each day.') },
  { name: t('产出', 'Outputs'), file: 'outputs', icon: 'M3 6h7l2 3h9v11H3z M3 11h18', caption: t('查看改动文件和执行报告，回到对应的任务。', 'Find changed files and reports, then open the source task.') },
])
const screen = computed(() => screens.value[selected.value])
const image = computed(() => withBase(`/screenshots/ui-${selected.value === 0 && isDark.value ? 'board-dark' : screen.value.file}.png`))
const steps = computed(() => [
  [t('从会话整理待办', 'Capture the work'), t('在项目里扫描工作区。新任务带着原始会话和证据出现，再次扫描会保留你改过的标题和描述。', 'Scan a workspace to collect tasks with their source sessions. Your title and description edits survive later scans.'), 'getting-started'],
  [t('让 Agent 按顺序执行', 'Set the order'), t('把导出功能设为分享功能的前置任务。核对执行组后启动，前一项达到要求，后一项才会开始。', 'Make export a prerequisite for sharing. Confirm the batch once, and the next task waits for the first handoff.'), 'execution'],
  [t('看过结果，再点完成', 'Review the result'), t('对照清单检查文件和自验报告。发现遗漏？写下退回原因，下次执行时 Agent 会一起收到。', 'Check files and test results against your criteria. If anything is missing, send it back with a note for the next run.'), 'screenshots'],
])
</script>

<template>
  <main class="km-home">
    <section class="intro">
      <p class="eyebrow"><span class="mark" aria-hidden="true"></span>DeepSeek Harness <span>/</span> {{ t('开源插件', 'Open-source plugin') }}</p>
      <h1>{{ t('从会话到验收，', 'From chat to review.') }}<wbr><em>{{ t('一块看板', ' One board.') }}</em></h1>
      <p v-if="en" class="lead">Collect tasks from your DSH sessions, put agents to work, and check the results before you mark anything done.</p>
      <p v-else class="lead">从 DSH 会话整理待办，按依赖安排 Agent 执行。<br>核对改动和报告后，由你确认完成。</p>
      <div class="actions">
        <a class="install" :href="guide('installation')">{{ t('安装插件', 'Install plugin') }} <span aria-hidden="true">→</span></a>
        <a :href="guide('getting-started')">{{ t('上手指南', 'Get started') }}</a>
      </div>
    </section>

    <section class="tour" :aria-label="t('产品预览', 'Product preview')">
      <div class="switcher">
        <button v-for="(item, index) in screens" :key="item.file" type="button" :aria-pressed="index === selected" @click="selected = index">
          <svg viewBox="0 0 24 24" aria-hidden="true" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path :d="item.icon" /></svg>
          {{ item.name }}
        </button>
      </div>
      <figure>
        <div class="frame">
          <a :href="image" target="_blank" rel="noopener" :aria-label="t('打开原图', 'View full image')">
            <picture :key="image" :class="{ compact: selected === 0 && !isDark }">
              <source v-if="selected === 0 && !isDark" media="(max-width: 520px)" :srcset="withBase('/screenshots/ui-board-mobile.png')" width="390" height="844">
              <img :src="image" :alt="screen.caption" width="1280" height="720" fetchpriority="high">
            </picture>
          </a>
        </div>
        <figcaption>
          <span aria-live="polite">{{ screen.caption }}</span>
          <a :href="guide('screenshots')">{{ t('探索全部视图', 'Explore all views') }} →</a>
        </figcaption>
      </figure>
    </section>

    <section class="workflow">
      <h2>{{ t('一张任务卡，记录每次交接', 'Every handoff stays on the card') }}</h2>
      <div class="steps">
        <a v-for="([title, body, path], i) of steps" :key="path" :href="guide(path)">
          <span class="number">0{{ i + 1 }}</span>
          <h3>{{ title }} <span aria-hidden="true">↗</span></h3>
          <p>{{ body }}</p>
        </a>
      </div>
    </section>

    <section class="migration">
      <div>
        <h2>{{ t('已经在用旧看板？', 'Already using a board?') }}</h2>
        <p>{{ t('先预览 Taskboard 和 Super Kanban 的迁移结果，再决定是否导入。', 'Preview the migration from Taskboard and Super Kanban before importing anything.') }}</p>
      </div>
      <a :href="guide('migration')">{{ t('查看迁移步骤', 'Migration guide') }} →</a>
    </section>
  </main>
</template>

<style scoped>
.km-home { position: relative; isolation: isolate; padding: 0 clamp(18px,5vw,72px) 80px; }
.km-home::before { content: ""; position:absolute; inset:0 0 auto; height:760px; z-index:-1; background:radial-gradient(var(--km-dot) .8px,transparent 1px) center/20px 20px; mask-image:linear-gradient(to bottom,#0007,#000 60%,transparent); }
.km-home::after { content:""; position:absolute; inset:0 0 auto; height:840px; z-index:-1; background:radial-gradient(ellipse 48% 30% at 50% 18%,var(--vp-c-bg) 40%,transparent), radial-gradient(ellipse 72% 50% at 50% 69%,var(--km-glow),transparent); }
.km-home section { max-width:1104px; margin:auto; }
.intro { padding:clamp(55px,6vw,98px) 0 44px; text-align:center; }
.eyebrow,.actions,.switcher,.switcher button,.actions a,figcaption,.migration { display:flex; align-items:center; justify-content:center; }
.eyebrow { gap:10px; color:var(--vp-c-text-2); font-size:14px; font-weight:550; }
.eyebrow span:not(.mark) { color:var(--vp-c-divider); }
.mark { width:8px; height:8px; background:#10ad78; border-radius:50%; box-shadow:0 0 0 4px #10ad781c; }
h1 { margin:20px 0 18px; font-size:clamp(40px,5.35vw,76px); line-height:1.16; letter-spacing:-.055em; font-weight:750; text-wrap:balance; }
em { font-style:normal; color:var(--vp-c-brand-1); white-space:nowrap; }
.lead { max-width:34em; margin:auto; color:var(--vp-c-text-2); line-height:1.8; font-size:clamp(16px,1.45vw,19px); text-wrap:balance; }
.actions { gap:12px; margin-top:26px; }
.actions a,.migration a { background:var(--vp-c-bg); padding:0 23px; border:1px solid var(--vp-c-divider); border-radius:10px; height:46px; font-size:15px; font-weight:600; box-shadow:0 2px 3px #101a3608; }
.actions a:hover,.migration a:hover { border-color:var(--vp-c-brand-1); color:var(--vp-c-brand-1); }
.actions .install { gap:16px; background:var(--vp-c-brand-3); color:white; border-color:transparent; box-shadow:0 3px 9px #2d50db2e,inset 0 1px 0 #ffffff38; }
.actions .install:hover { background:#294ac9; color:white; }
.install span { font-size:20px; }
.switcher { width:fit-content; padding:4px; margin:0 auto 18px; border-radius:12px; border:1px solid var(--vp-c-divider); background:var(--vp-c-bg); box-shadow:0 3px 8px #101a3606; }
.switcher button { gap:7px; font-size:14px; line-height:1.4; font-weight:550; color:var(--vp-c-text-2); padding:9px 18px; border-radius:8px; }
.switcher button:hover { color:var(--vp-c-brand-1); }
.switcher button[aria-pressed=true] { background:var(--vp-c-brand-soft); color:var(--vp-c-brand-1); }
.frame { border:1px solid var(--km-frame); background:var(--km-frame); padding:8px; border-radius:22px; box-shadow:0 30px 65px -30px #19399d44,0 5px 16px #26387810; }
.frame a { display:block; overflow:auto; border-radius:14px; border:1px solid var(--vp-c-divider); cursor:zoom-in; background:var(--vp-c-bg); }
.frame img { width:100%; height:auto; }
figcaption { justify-content:space-between; gap:12px; padding:16px 4px; color:var(--vp-c-text-2); font-size:14px; }
figcaption a { color:var(--vp-c-brand-1); white-space:nowrap; font-weight:600; }
.workflow { padding:84px 0; }
h2 { font-size:clamp(25px,3vw,38px); font-weight:690; line-height:1.35; letter-spacing:-.04em; text-wrap:balance; }
.steps { display:grid; grid-template-columns:repeat(3,1fr); gap:44px; margin-top:40px; }
.steps a { border-top:1px solid var(--vp-c-divider); padding-top:22px; }
.steps a:hover { border-color:var(--vp-c-brand-1); }
.number { font:600 14px var(--vp-font-family-mono); color:var(--vp-c-brand-1); }
h3 { margin-top:22px; font-size:21px; font-weight:640; letter-spacing:-.025em; }
h3 span { float:right; color:var(--vp-c-brand-1); }
.steps p,.migration p { margin-top:12px; font-size:15px; line-height:1.85; color:var(--vp-c-text-2); }
.migration { justify-content:space-between; gap:24px; padding:42px; background:var(--vp-c-bg-soft); border-radius:18px; }
.migration h2 { font-size:26px; }
.migration a { line-height:44px; white-space:nowrap; }
@media (max-width:760px) {
  .intro { padding:48px 0 34px; }
  h1 { font-size:clamp(34px,10vw,52px); line-height:1.22; }
  em { display:block; }
  .lead { font-size:16px; max-width:28em; }
  .actions a { padding:0 17px; font-size:14px; }
  .switcher { width:100%; margin-bottom:14px; }
  .switcher button { font-size:13px; padding:8px 3px; flex:1 1 auto; }
  .switcher svg { display:none; }
  .frame { padding:4px; border-radius:14px; }
  .frame a { border-radius:10px; }
  .frame img { min-width:740px; max-width:none; }
  figcaption,.migration { flex-direction:column; align-items:start; }
  .workflow { padding:42px 0; }
  .steps { grid-template-columns:1fr; gap:24px; margin-top:24px; }
  h3 { margin-top:10px; }
  .migration { padding:22px; }
}
@media (max-width:520px) {
  .frame .compact img { min-width:0; max-height:108vw; object-fit:cover; object-position:top; }
  .lead { font-size:clamp(14px,4vw,16px); }
}
</style>
