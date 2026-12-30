import type { ReactNode } from "react";
import {
  ArrowUpRight, Bookmark, Braces, ChevronDown, ChevronLeft, ChevronRight, CircleCheck,
  Clock3, Database, Layers, ListFilter, Network, Pause, Play, RotateCcw, Search, Sparkle, X,
} from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { questions } from "./questions";
import type { Placement } from "./placement";

const symbols = [Layers, Braces, Database, ListFilter, Network];
const bank = questions.flatMap(({ track, items }, group) =>
  items.map((item, index) => ({ ...item, group, track, num: String(index + 1).padStart(2, "0") })),
);

function PlacementCard({ ad, children }: { ad: NonNullable<Placement>; children: ReactNode }) {
  return (
    <aside aria-label="面试设备广告" data-ad-match={ad.matched ? "interest" : "fallback"} data-ad-request={ad.id} className="ta-placement">
      <div className="ta-row ta-sponsor"><b>广告</b><span>{ad.advertiser_name}</span></div>
      <form action={ad.endpoint + "/click"} method="post">
        <input type="hidden" name="proof" value={ad.proof} />
        <button type="submit" className="ta-offer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {ad.image && <img src={ad.image} alt="" referrerPolicy="no-referrer" />}
          <strong>{ad.headline}</strong><span>{ad.description}</span>
          <b>查看商品 <ArrowUpRight /></b>
        </button>
      </form>
      <details><summary>为什么看到这条 <ChevronDown /></summary>
        <p>{ad.reason}</p><p>请求编号 <code>{ad.id.slice(0, 8)}</code></p>
      </details>
      {children}
    </aside>
  );
}

function QuestionList() {
  return (
    <section className="ta-list" aria-label="本方向题目">
      <h2><span data-heading="">{questions[0].track}</span> · 题目目录</h2>
      {bank.map((q, i) => (
        <div key={q.title} data-entry={i} data-group={q.group} hidden={q.group !== 0}>
          <button type="button" data-choose={i} data-title={q.title} data-context-text={q.context}
            data-answer-text={q.answer} data-probe-text={q.probe} data-number={q.num}
            aria-current={i === 0 ? "true" : undefined}>
            <span className="ta-index">{q.num}</span>
            <span data-label="">{q.prompt}</span>
            <span data-badge="">{i === 0 ? "当前" : ""}</span>
          </button>
        </div>
      ))}
    </section>
  );
}

type Props = {
  placement: Placement;
  impression: ReactNode;
  home?: string;
  demoOnly?: boolean;
  script?: string;
};

export function InterviewDesk({ placement, impression, home = "", demoOnly = false, script = "/interview-demo/practice.js" }: Props) {
  return (
    <div lang="zh-CN" className="ta-desk" data-practice="">
      <header className="ta-header">
        <div className="ta-width ta-row">
          <a translate="no" className="notranslate ta-logo" href={home + "/"}>
            <span>TA</span>Talent Agent
          </a>
          <span className="ta-header-title">模拟面试</span>
          <button type="button" className="ta-search" aria-label="搜索题目" data-open-search=""><Search /> 搜索题目 <kbd>Ctrl K</kbd></button>
          <a className="ta-login" href={demoOnly ? "/ad-demo/shop/demo" : home + "/login"}>{demoOnly ? "投放对照" : "登录工作台"} <ArrowUpRight /></a>
        </div>
      </header>

      <main className="ta-width ta-body">
        <aside className="ta-nav">
          <div className="ta-progress">
            <div className="ta-row"><h2>练习进度</h2><span data-count="">0 / {bank.length}</span></div>
            <progress aria-label="练习进度" data-progress="" value="0" max={bank.length} />
          </div>
          <nav aria-label="练习方向">
            {questions.map(({ track, items }, i) => {
              const Symbol = symbols[i] ?? Sparkle;
              return <button type="button" key={track} data-track={i} aria-pressed={i === 0}>
                <Symbol /><span data-track-title="">{track}</span><small data-track-count="">0/{items.length}</small>
              </button>;
            })}
          </nav>
          <div className="ta-review">
            <div className="ta-row"><h2><Bookmark /> 复习清单</h2><span data-flag-count="">0</span></div>
            <p data-empty="">标记的题目会出现在这里。</p>
            <div data-review="" />
          </div>
          <button type="button" className="ta-reset" data-reset=""><RotateCcw /> 清空练习记录</button>
        </aside>

        <div className="ta-main">
          <section aria-label="面试题" className="ta-question">
            <div className="ta-row">
              <span className="ta-position" data-position="">{bank[0].track}　01 / {questions[0].items.length}　·　{bank[0].title}</span>
              <button type="button" data-flag="" aria-pressed="false"><Bookmark /><span>标记复习</span></button>
            </div>
            <h1 tabIndex={-1} data-prompt="">{bank[0].prompt}</h1>
            <p data-context="">{bank[0].context}</p>
            <div className="ta-row ta-writing">
              <label htmlFor="response">我的回答</label>
              <div className="ta-timer">
                <button type="button" aria-pressed="false" data-timer="" aria-label="开始或暂停计时" title="开始或暂停计时">
                  <Clock3 /><span data-clock="">00:00</span><Play className="ta-play" /><Pause className="ta-pause" />
                </button>
                <button type="button" aria-label="计时归零" data-clock-reset=""><RotateCcw /></button>
              </div>
            </div>
            <div className="ta-editor">
              <Textarea id="response" data-response="" rows={6} maxLength={3000} autoComplete="off"
                placeholder="先说你的选择，再解释理由和验证方法…" />
              <div className="ta-row"><span data-storage="">回答仅保存在此标签页</span><span data-length="">0 / 3000</span></div>
            </div>
            <div className="ta-row ta-actions">
              <button type="button" data-done="" aria-pressed="false"><CircleCheck /><span>标为完成</span></button>
              <div>
                <button type="button" data-step="-1" disabled><ChevronLeft /> 上一题</button>
                <button type="button" data-step="1"><span>下一题</span><ChevronRight /></button>
              </div>
            </div>
            <details data-reference="">
              <summary>参考思路与面试官追问 <ChevronDown /></summary>
              <p data-answer="">{bank[0].answer}</p>
              <div className="ta-probe"><h3>面试官追问</h3><p data-probe="">{bank[0].probe}</p></div>
            </details>
            <span role="status" className="sr-only" data-message="" />
          </section>
          <QuestionList />
          <p className="ta-caption">题目中的数据用于情境练习。完成状态由你自己标记。</p>
        </div>
        {placement && <PlacementCard ad={placement}>{impression}</PlacementCard>}
      </main>
      <dialog data-finder="" aria-label="搜索面试题">
        <div className="ta-row"><Search /><input type="search" aria-label="搜索题目或方向" placeholder="题目、方向或关键词" maxLength={60} />
          <button type="button" data-close-search="" aria-label="关闭搜索"><X /></button></div>
        <div data-results="" />
      </dialog>
      <script defer src={script} />
    </div>
  );
}
