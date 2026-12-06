import { useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { maxTextLength } from "../../../src/types/factbuddy";
import { CopyControl } from "../ui";
import { Capsules, layoutCopy, layoutModes, type LayoutMode, useArchiveDemo, usePlayground } from "./interactions";

export function LandingNav() {
  return <header className="site-nav">
    <div className="container-wide nav-inner">
      <a href="#" className="brand" aria-label="知乎清醒搭子首页">
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <rect x="1.25" y="1.25" width="17.5" height="17.5" rx="4.5" stroke="#C43C29" strokeWidth="1.5" />
          <path d="M5.5 14.5L14.5 5.5" stroke="#C43C29" strokeWidth="1.75" strokeLinecap="round" />
          <circle cx="14.2" cy="14.2" r="1.4" fill="#C43C29" />
        </svg>
        <span className="brand-wordmark">知乎清醒搭子</span>
      </a>
      <nav className="nav-links" aria-label="主导航">
        <a href="#lens" className="nav-link">红笔透视</a>
        <a href="#features" className="nav-link">核心能力</a>
        <a href="#workbench" className="nav-link">三栏工作台</a>
      </nav>
      <Link className="pill-btn pill-primary pill-sm" to="/app">进入审阅台</Link>
    </div>
  </header>;
}

export function Lens() {
  const [position, setPosition] = useState(52);
  const [animated, setAnimated] = useState(false);
  const [dragging, setDragging] = useState(false);
  return <section className="section-block" id="lens">
    <div className="container">
      <div className="section-header reveal">
        <h2 className="section-title">换副镜片，再读一遍原话。</h2>
        <p className="section-sub">拖动红笔透视滑块，看体面黑话如何在纸面上露出底色。</p>
      </div>
      <div className="reveal"><div className={"lens-stage" + (animated ? " is-animating" : "") + (dragging ? " is-dragging" : "")} id="lensStage" style={{ "--pos": position + "%" } as CSSProperties}>
        <div className="lens-layer lens-layer-base">
          <div className="lens-tag-row">
            <span className="lens-tag">体面原话</span>
          </div>
          <div className="lens-copy-grid">
            <div className="lens-doc-block">
              <h3>招聘启事节选</h3>
              <p className="lens-sentence">团队实行弹性工作制，扁平化管理，年底 16 薪综合年包，核心骨干共享成长红利。</p>
            </div>
            <div className="lens-doc-block">
              <h3>租房直租节选</h3>
              <p className="lens-sentence">精装近地铁独卫一居室，民水民电物业代收，押一付三无中介费，拎包入住。</p>
            </div>
          </div>
        </div>
        <div className="lens-layer lens-layer-xray" aria-hidden="true">
          <div className="lens-tag-row">
            <span className="lens-tag">清醒透视</span>
          </div>
          <div className="lens-copy-grid">
            <div className="lens-doc-block">
              <h3>招聘启事红笔透视</h3>
              <p className="lens-sentence">
                  团队实行
                <span className="xray-word">弹性工作制</span>
                <span className="xray-note">加班无调休</span>，
                <span className="xray-word">扁平化管理</span>
                <span className="xray-note">无中层兜底</span>，年底
                <span className="xray-word">16 薪综合年包</span>
                <span className="xray-note">绩效占四成</span>，核心骨干共享成长红利。
              </p>
            </div>
            <div className="lens-doc-block">
              <h3>租房直租红笔透视</h3>
              <p className="lens-sentence">
                  精装近地铁独卫一居室，
                <span className="xray-word">民水民电物业代收</span>
                <span className="xray-note">商水商电二房东</span>，
                <span className="xray-word">押一付三无中介费</span>
                <span className="xray-note">克扣押金高发</span>，拎包入住。
              </p>
            </div>
          </div>
        </div>
        <div className="lens-divider" id="lensDivider" aria-hidden="true">
          <div className="lens-knob">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 6l-6 6 6 6" />
              <path d="M15 6l6 6-6 6" />
            </svg>
          </div>
        </div>
        <input type="range" min="0" max="100" value={position} className="lens-range-input" id="lensRange" aria-label="拖动调节红笔透视比例" onChange={event => { setPosition(Number(event.target.value)); setAnimated(false); }} onPointerDown={() => setDragging(true)} onPointerUp={() => setDragging(false)} onPointerCancel={() => setDragging(false)} onLostPointerCapture={() => setDragging(false)} />
      </div></div>
      <div className="lens-presets reveal">
        <button type="button" className={"lens-preset-btn" + (Math.abs(position - 6) <= 10 ? " is-active" : "")} data-lens-jump="6" onClick={() => { setPosition(6); setAnimated(true); }}>看原话</button>
        <button type="button" className={"lens-preset-btn" + (Math.abs(position - 52) <= 10 ? " is-active" : "")} data-lens-jump="52" onClick={() => { setPosition(52); setAnimated(true); }}>半透视</button>
        <button type="button" className={"lens-preset-btn" + (Math.abs(position - 96) <= 10 ? " is-active" : "")} data-lens-jump="96" onClick={() => { setPosition(96); setAnimated(true); }}>全揭穿</button>
      </div>
    </div>
  </section>;
}

export function Bento() {
  const { tile, phase, play } = useArchiveDemo();
  return <section className="section-block" id="features">
    <div className="container">
      <div className="section-header reveal">
        <h2 className="section-title">克制如纸，锋利如笔。</h2>
      </div>
      <div className="bento-grid">
        <article className="bento-tile bento-7 bento-dark reveal">
          <div>
            <h3 className="bento-title">只划重点，绝不花屏</h3>
            <p className="bento-copy">告别满屏红黄蓝报错线。平时只留极淡沙色暗标，选中哪句，朱红审阅笔才落到哪句。</p>
          </div>
          <div className="bento-vis-dark" aria-hidden="true">
            <svg width="100%" height="156" viewBox="0 0 420 156" fill="none">
              <g className="draft-ring-spin" opacity="0.28">
                <circle cx="360" cy="52" r="34" stroke="#F5F3EE" strokeWidth="1" strokeDasharray="3 5" />
                <circle cx="360" cy="52" r="20" stroke="#C43C29" strokeWidth="1" />
              </g>
              <rect x="24" y="28" width="180" height="8" rx="4" fill="rgba(245,243,238,0.14)" />
              <rect x="24" y="48" width="270" height="8" rx="4" fill="rgba(245,243,238,0.14)" />
              <rect x="24" y="76" width="224" height="12" rx="5" fill="rgba(196,60,41,0.22)" />
              <path className="pen-stroke-anim" d="M24 94 Q136 90 248 94" stroke="#C43C29" strokeWidth="2.5" strokeLinecap="round" />
              <g className="pen-nib-anim">
                <path d="M26 92 L38 66 L48 72 L30 94 Z" fill="#F5F3EE" />
                <circle cx="28" cy="92" r="3" fill="#C43C29" />
              </g>
              <rect x="24" y="114" width="244" height="8" rx="4" fill="rgba(245,243,238,0.12)" />
              <rect x="24" y="132" width="146" height="8" rx="4" fill="rgba(245,243,238,0.1)" />
            </svg>
          </div>
        </article>
        <article className="bento-tile bento-5 bento-light reveal reveal-delay-1">
          <div>
            <h3 className="bento-title">知乎一手经验兜底</h3>
            <p className="bento-copy">不靠大模型凭空说教，每条拆解原地挂靠一线踩坑原话，点开即验。</p>
          </div>
          <div className="bento-vis-evidence">
            <svg width="100%" height="26" viewBox="0 0 280 26" fill="none" aria-hidden="true">
              <circle cx="14" cy="13" r="5" fill="#C43C29" />
              <path d="M22 13 C70 13, 84 22, 136 22" stroke="#C43C29" strokeWidth="1.5" strokeDasharray="3 3" opacity="0.6" />
              <text x="32" y="16" fill="#6E6E73" fontSize="11" fontFamily="-apple-system, sans-serif">已关联 3 条知乎一线踩坑实录</text>
            </svg>
            <div className="evidence-stack">
              <div className="ev-card ev-card-1">
                <div className="ev-meta">知乎 · 周明轩（劳动法律师）</div>
                <div className="ev-quote">试用期包含在合同期内，延缴社保明确违法。</div>
              </div>
              <div className="ev-card ev-card-2">
                <div className="ev-meta">知乎 · 林致远（前互联网 HRBP）</div>
                <div className="ev-quote">跨度超一倍的薪资区间，谈薪只盯合同底薪。</div>
              </div>
              <div className="ev-card ev-card-3">
                <div className="ev-meta">知乎 · 阿泽（租房维权实操者）</div>
                <div className="ev-quote">不看上月原表账单的代收水电，夏天天价。</div>
              </div>
            </div>
          </div>
        </article>
        <article className="bento-tile bento-5 bento-stone reveal">
          <div>
            <h3 className="bento-title">复制就能直接发</h3>
            <p className="bento-copy">把给你的建议和发给对方的话彻底分开，点一下带走最体面的追问。</p>
          </div>
          <div className="bento-vis-script">
            <p className="bento-bubble-text">“请问 16 薪里固定底薪和绩效各占多少，是否写进 Offer？”</p>
            <div className="bento-bubble-foot">
              <span className="bento-bubble-to">直接发给招聘方 HR</span>
              <CopyControl className="copy-pill" value="请问 16 薪里固定底薪和绩效各占多少，是否写进 Offer？" label="复制话术" labelClass="copy-label" />
            </div>
          </div>
        </article>
        <article className="bento-tile bento-7 bento-dotgrid reveal reveal-delay-1" id="archiveTile" ref={tile}>
          <div>
            <h3 className="bento-title">追问的结果，顺手归档</h3>
            <p className="bento-copy">右侧聊出更狠的补刀角度，一键收进左侧清单，关掉对话框也不会沉底。</p>
          </div>
          <div className={"bento-vis-archive" + (phase === "flying" || phase === "landing" ? " is-flying" : "")} id="archiveVis">
            <div className="archive-diagram">
              <div className="arch-mini-box">
                <div className="arch-mini-head">
                  <span>左侧裁决清单</span>
                  <span className={"arch-count-pill tabular" + (phase === "landing" || phase === "docked" ? " is-bumped" : "")} id="archiveCount">{phase === "landing" || phase === "docked" ? 5 : 4}</span>
                </div>
                <div className="arch-row-stub" style={{ "width": "84%" }} />
                <div className="arch-row-stub" style={{ "width": "72%" }} />
                <div className={"arch-docked-row" + (phase === "landing" || phase === "docked" ? " is-docked" : "")} id="archiveDockedRow">
                  <span className="tabular">补 01</span>
                  <span>试用期社保反击话术</span>
                </div>
              </div>
              <div className="arch-mini-box">
                <div className="arch-mini-head">
                  <span>右侧问搭子</span>
                  <span style={{ "color": "var(--vermilion)" }}>已生成补刀</span>
                </div>
                <div className="arch-chat-token">入职当月必须依法缴纳社保，若无法正常缴则不继续推进。</div>
              </div>
              <svg className="arch-arc-svg" viewBox="0 0 420 130" fill="none" aria-hidden="true">
                <path d="M310 66 Q210 14 134 86" stroke="#C43C29" strokeWidth="1.5" strokeDasharray="4 4" opacity="0.38" />
                <circle className="arch-fly-dot" cx="310" cy="66" r="6" fill="#C43C29" />
              </svg>
            </div>
            <div className="archive-foot">
              <span className="archive-hint">归档后自动并入顶部打包复制清单</span>
              <button type="button" className="pill-btn pill-secondary pill-sm" id="demoArchiveBtn" onClick={play}>演示一键归档</button>
            </div>
          </div>
        </article>
      </div>
    </div>
  </section>;
}

export function LayoutDemo() {
  const [mode, setMode] = useState<LayoutMode>("dual");
  return <section className="section-block" id="workbench">
    <div className="container">
      <div className="section-header reveal">
        <h2 className="section-title">正文居中，裁决在左，追问按需滑出。</h2>
        <p className="section-sub">平时只留专注双栏，需要追问时再展开第三栏，绝不把屏幕塞成拥挤后台。</p>
      </div>
      <div className="capsule-nav-wrap reveal">
        <Capsules items={layoutModes} active={mode} onChange={setMode} label="切换工作台形态" />
      </div>
      <div className="arch-stage-frame reveal">
        <div className="arch-bezel">
          <div className="arch-topbar">
            <div className="arch-dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <span className="arch-mode-label" id="archTopLabel">{layoutCopy[mode].label}</span>
            <span style={{ "width": "36px" }} />
          </div>
          <div className="arch-panes" id="archPanes" data-mode={mode}>
            <div className="mini-pane mini-left">
              <div className="sk-line-dark" style={{ "width": "48%" }} />
              <div className="sk-card">
                <div className="sk-line-red" style={{ "width": "72%" }} />
                <div className="sk-line" style={{ "width": "92%" }} />
                <div className="sk-line" style={{ "width": "64%" }} />
              </div>
              <div className="sk-card">
                <div className="sk-line" style={{ "width": "78%" }} />
              </div>
              <div className="sk-card">
                <div className="sk-line" style={{ "width": "68%" }} />
              </div>
            </div>
            <div className="mini-pane mini-center">
              <div className="mini-paper">
                <div className="sk-line-dark" style={{ "width": "56%" }} />
                <div className="sk-line" style={{ "width": "94%", "marginTop": "6px" }} />
                <div className="sk-line" style={{ "width": "88%" }} />
                <div className="sk-line-red" style={{ "width": "76%" }} />
                <div className="sk-line" style={{ "width": "90%" }} />
                <div className="sk-line" style={{ "width": "70%" }} />
                <div className="sk-line" style={{ "width": "82%" }} />
              </div>
            </div>
            <div className="mini-pane mini-right">
              <div className="sk-line-dark" style={{ "width": "42%" }} />
              <div className="sk-card" style={{ "backgroundColor": "var(--bg-stone)" }}>
                <div className="sk-line" style={{ "width": "80%" }} />
              </div>
              <div className="sk-card">
                <div className="sk-line" style={{ "width": "92%" }} />
                <div className="sk-line" style={{ "width": "76%" }} />
                <div className="sk-line-red" style={{ "width": "46%" }} />
              </div>
            </div>
          </div>
        </div>
        <p className="arch-caption" id="archCaption">{layoutCopy[mode].caption}</p>
      </div>
    </div>
  </section>;
}

export function Playground() {
  const { text, setText, field, launch } = usePlayground();
  return <section className="section-block" id="playground">
    <div className="container">
      <div className="section-header reveal">
        <h2 className="section-title">下一份 JD 或合同，先过一遍红笔。</h2>
        <p className="section-sub">贴一段让你心里犯嘀咕的话，当场看看红笔会划在哪里。</p>
      </div>
      <div className="playground-card reveal" id="playgroundCard">
        <div className="pg-scan-line" aria-hidden="true" />
        <label htmlFor="pgTextarea" className="pg-label">粘贴一段待审阅文案，或点选下方高频句段试扫</label>
        <div className="pg-chips" id="pgChips">
          <button type="button" className="pg-chip" data-pg-sample="试用期按 80% 算薪，表现优秀转正" onClick={() => { setText("试用期按 80% 算薪，表现优秀转正"); field.current?.focus(); }}>试用期按 80% 算薪，表现优秀转正</button>
          <button type="button" className="pg-chip" data-pg-sample="隔断次卧民水民电，退租扣 500 清洁费" onClick={() => { setText("隔断次卧民水民电，退租扣 500 清洁费"); field.current?.focus(); }}>隔断次卧民水民电，退租扣 500 清洁费</button>
          <button type="button" className="pg-chip" data-pg-sample="原价 1999 限时破价 199，拆封不退" onClick={() => { setText("原价 1999 限时破价 199，拆封不退"); field.current?.focus(); }}>原价 1999 限时破价 199，拆封不退</button>
        </div>
        <textarea id="pgTextarea" className="pg-textarea" rows={4} placeholder="例如：实行弹性工作制不打卡，综合薪资 15-28K，转正后再缴公积金..." value={text} onChange={event => setText(event.target.value)} ref={field} maxLength={maxTextLength} onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") launch(); }} />
        <div className="pg-actions">
          <span className="pg-note">提交后在审阅台查看红笔标注</span>
          <button type="button" className="pill-btn pill-vermilion" id="pgScanBtn" onClick={launch}>立即排雷</button>
        </div>
      </div>
    </div>
  </section>;
}

export function LandingFooter() {
  return <footer className="site-footer">
    <div className="container-wide footer-inner">
      <span className="footer-brand">知乎清醒搭子 · FactBuddy</span>
      <span>以纸面审阅的克制，拆穿信息差</span>
    </div>
  </footer>;
}
