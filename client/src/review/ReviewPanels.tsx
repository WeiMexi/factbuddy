import { Fragment, useEffect, useRef, useState, type ClipboardEvent, type Dispatch, type DragEvent, type FormEvent, type RefObject, type SetStateAction } from 'react';
import { evidenceTopic } from '../../../shared/evidence';
import { fetchEvidence, loadVisionTimeout } from '../aiService';
import { locateIssues } from '../../../shared/review';
import { presetDisplay } from '../data/presets';
import { maxTextLength, type AnalysisDocument, type ChatMessage, type IssueItem } from '../../../src/types/factbuddy';
import { CopyControl, Icon, num } from '../ui';
import { prepareScreenshot, type DraftImage } from './screenshot';

const closed = (isClosed: boolean) => isClosed ? { inert: '', 'aria-hidden': true as const } : {};
type Notify = (message: string) => void;

export function ReviewHeader({ left, right, count, composing, onLeft, onRight, onNew, onHistory }: {
  left: boolean; right: boolean; count: number; composing: boolean; onLeft: () => void; onRight: () => void; onNew: () => void; onHistory: () => void;
}) {
  return <header className="top-bar">
    <div className="top-left">
      <div className="brand"><span className="brand-title">知乎清醒搭子</span><span className="brand-sep">/</span><span className="brand-sub">FactBuddy</span></div>
      <button type="button" className={'left-toggle-btn' + (left && !composing ? ' is-collapsed-hint' : '')} id="toggleLeftBtn"
        title={left ? '展开左侧裁决' : '收起左侧裁决'} aria-label="收起或展开左侧裁决" aria-controls="leftPane" aria-expanded={!left} disabled={composing} onClick={onLeft}>
        <Icon name="left" size={16}/><span className="left-toggle-hint"><span className="vermilion-dot" aria-hidden="true"/>
          <span className="tabular">裁决 ({count})</span></span>
      </button>
    </div>
    <div className="top-right">
      <button type="button" className="top-btn top-btn-new" id="newCheckBtn" onClick={onNew}><Icon name="plus"/><span>新建检测</span></button>
      <button type="button" className="top-btn" id="historyBtn" onClick={onHistory}><Icon name="history"/><span>历史记录</span></button>
      <button type="button" className={'top-btn top-btn-chat' + (right ? ' is-open' : '')} id="toggleChatBtn" aria-controls="rightPane" aria-expanded={right}
        disabled={composing} onClick={onRight}><span className="chat-active-dot" aria-hidden="true"/><Icon name="chat"/><span>问搭子</span></button>
    </div>
  </header>;
}

function ScriptBox({ script, label, notify }: { script: string; label: string; notify: Notify }) {
  return <div className="script-box"><div className="script-head"><span className="script-label">{label}</span>
    <CopyControl value={script} label="复制" className="copy-script-btn" notify={notify}/>
  </div><p className="script-text">{script}</p></div>;
}

function Accordion({ id, number, title, excerpt, open, onToggle, onRemove, children }: {
  id: string; number: string; title: string; excerpt?: string; open: boolean; onToggle: () => void; onRemove?: () => void; children: React.ReactNode;
}) {
  return <div className={'acc-item' + (open ? ' is-open' : '')} id={'acc-' + id} data-acc-id={id}>
    <div className="acc-trigger-wrap">
      <button type="button" className="acc-trigger" data-acc-trigger={id} aria-expanded={open} aria-controls={'detail-' + id} onClick={onToggle}>
        <div className="acc-trigger-left"><span className={(onRemove ? 'acc-num-arch' : 'acc-num') + ' tabular'}>{number}</span>
          <div className="acc-title-group"><span className="acc-title">{title}</span>{excerpt && <span className="acc-excerpt">{excerpt}</span>}</div>
        </div><span className="acc-chevron"><Icon name="chevron"/></span>
      </button>
      {onRemove && <button type="button" className="acc-remove-btn" title="移除此条补充" aria-label="移除此条补充" onClick={onRemove}><Icon name="close" size={13}/></button>}
    </div>
    <div id={'detail-' + id} className="acc-collapse" {...closed(!open)}><div className="acc-collapse-inner"><div className="acc-body">{children}</div></div></div>
  </div>;
}

function Evidence({ issue, identity, open, toggle }: { issue: IssueItem; identity?: string; open: boolean; toggle: () => void }) {
  const topic = evidenceTopic(issue.title + issue.quote);
  const [source, setSource] = useState<{ author: string; quote: string } | null>();
  useEffect(() => {
    if (!open || !topic || issue.zhihuQuote || source !== undefined) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(4500)]);
    void fetchEvidence(topic, signal).then(value => {
      if (!controller.signal.aborted) setSource(value ?? null);
    }).catch(() => { if (!controller.signal.aborted) setSource(null); });
    return () => controller.abort();
  }, [open, topic, issue.zhihuQuote, source]);
  const author = issue.zhihuAuthor || source?.author;
  const quote = issue.zhihuQuote || source?.quote;
  const loading = open && topic && !quote && source === undefined;
  return <div className={'source-wrap' + (open ? ' is-open' : '')}>
    <button type="button" className="source-toggle" aria-expanded={open} onClick={toggle}>
      知乎一线经验{author ? ' · ' + author + (identity ? '（' + identity + '）' : '') : ''} · {open ? '收起原话 ▴' : '展开原话 ▾'}
    </button>
    <div className="source-collapse" {...closed(!open)}><div className="source-collapse-inner"><div className="source-quote">
      {quote ? '“' + quote + '”' : loading ? '正在查找可核对的知乎经验…' : '暂无可核对的知乎原话。'}
    </div></div></div>
  </div>;
}

export function VerdictPanel({ doc, left, active, sourceOpen, onToggleSource, onItem, onRemove, onMessage, onRelated, notify }: {
  doc: AnalysisDocument; left: boolean; active: string; sourceOpen: Set<string>; onToggleSource: (id: string) => void;
  onItem: (id: string) => void; onRemove: (id: string) => void; onMessage: (id: string) => void; onRelated: (index: number) => void; notify: Notify;
}) {
  const scripts = [...doc.issues, ...doc.supplements].flatMap(item => item.script?.trim() ? [item.script.trim()] : []);
  const display = doc.presetKey ? presetDisplay[doc.presetKey] : undefined;
  return <section id="leftPane" className="left-pane paper-scroll" aria-label="清醒裁决与拆解" {...closed(left)}>
    <div className="left-pane-inner"><div className="verdict-header">
      <div className="verdict-meta"><span className="verdict-eyebrow">清醒裁决</span>
        <span className="risk-badge">{display?.risk ?? (doc.issues.length >= 3 ? '多处需核验' : doc.issues.length ? '需核验' : '待确认')}</span></div>
      <h2 className="verdict-headline">{doc.verdict}</h2>
      <div className="verdict-action-row"><CopyControl id="copyAllBtn" value={scripts.map((text, i) => (i + 1) + '. ' + text).join('\n')}
        label={'复制全部 ' + scripts.length + ' 句追问'} className="copy-all-btn" labelClass="tabular" notify={notify}/></div>
    </div>
    <div className="accordion-list paper-scroll" id="accordionList">
      {doc.issues.map((issue, index) => <Accordion key={issue.id} id={issue.id} number={num(index + 1)} title={issue.title} excerpt={issue.quote}
        open={active === issue.id} onToggle={() => onItem(issue.id)}>
        <p className="acc-truth">{issue.truth}</p>
        <ScriptBox script={issue.script} label="纯净反杀话术" notify={notify}/>
        <Evidence key={doc.id + ':' + issue.quote} issue={issue} identity={(display?.identities as Record<string, string> | undefined)?.[issue.id]}
          open={sourceOpen.has(issue.id)} toggle={() => onToggleSource(issue.id)}/>
      </Accordion>)}
      {!!doc.supplements.length && <div className="archived-section-head tabular"><span>追问补充</span><span>({doc.supplements.length})</span></div>}
      {doc.supplements.map((item, i) => <Accordion key={item.id} id={item.id} number={'补 ' + num(i + 1)} title={item.title}
        open={active === item.id} onToggle={() => onItem(item.id)} onRemove={() => onRemove(item.id)}>
        <p className="acc-truth">{item.summary}</p>
        {item.script && <ScriptBox script={item.script} label="补充话术" notify={notify}/>}
        <div className="arch-links"><button type="button" className="arch-link-btn" onClick={() => onMessage(item.messageId)}>定位原对话 ↗</button>
          {item.relatedIssueIndex && <button type="button" className="arch-link-btn tabular" onClick={() => onRelated(item.relatedIssueIndex!)}>关联第 {num(item.relatedIssueIndex)} 条 ↗</button>}
        </div>
      </Accordion>)}
    </div></div>
  </section>;
}

export interface Draft { id: string; title: string; rawText: string; image?: DraftImage; editId?: string; imageNotice?: string; textOnly?: boolean }

export function PaperPanel({ doc, issue, onIssue, onEdit, draft, setDraft, onCancel, onUseText, onAnalyze, scanStep }: {
  doc: AnalysisDocument; issue: string; onIssue: (id: string) => void; onEdit: () => void; draft?: Draft;
  setDraft: Dispatch<SetStateAction<Draft | undefined>>; onCancel: () => void; onUseText: () => void; onAnalyze: (draft: Draft) => void; scanStep?: number;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const fileSequence = useRef(0);
  const locked = scanStep !== undefined;

  const [preparing, setPreparing] = useState(false);
  const imageScanning = locked && Boolean(draft?.image && !draft.textOnly);
  const [showSwitch, setShowSwitch] = useState(false);
  useEffect(() => {
    setShowSwitch(false);
    if (!imageScanning) return;
    const timer = window.setTimeout(() => setShowSwitch(true), 5000);
    return () => window.clearTimeout(timer);
  }, [imageScanning, draft?.id]);
  useEffect(() => {
    setPreparing(false);
    return () => { fileSequence.current++; };
  }, [draft?.id]);

  async function attach(file: File | undefined, sample = false) {
    if ((!file && !sample) || !draft || locked) return;
    const sequence = ++fileSequence.current;
    setPreparing(true);
    void loadVisionTimeout();
    try {
      if (sample) {
        const response = await fetch('/factbuddy-sample-jd.png', { signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error('Sample unavailable');
        file = new File([await response.blob()], '示例截图 · 产品运营 JD.png', { type: 'image/png' });
      }
      if (!file) return;
      const image = await prepareScreenshot(file);
      if (sequence !== fileSequence.current) return;
      setDraft(current => current?.id === draft.id ? { ...current, image, imageNotice: undefined, textOnly: false } : current);
      if (sample) onAnalyze({ ...draft, rawText: '', image, imageNotice: undefined, textOnly: false });
    } catch {
      if (sequence === fileSequence.current) setDraft(current => current?.id === draft.id ? { ...current,
        imageNotice: sample ? '暂时无法加载示例截图。你可以重新试一次，或上传自己的截图。'
          : '无法准备这张截图。请重新选择 PNG/JPG，或粘贴截图里的文字继续检测。' } : current);
    } finally {
      if (sequence === fileSequence.current) setPreparing(false);
    }
  }
  function onPaste(event: ClipboardEvent) {
    const file = [...event.clipboardData.items].find(item => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile();
    if (draft && file) { event.preventDefault(); attach(file); }
  }
  function onDrop(event: DragEvent) {
    if (!draft) return;
    event.preventDefault();
    attach(event.dataTransfer.files[0]);
  }
  const ranges = locateIssues(doc.rawText, doc.issues);
  let cursor = 0;
  return <main className="center-pane paper-scroll" id="centerPane" onPaste={onPaste} onDrop={onDrop}
    onDragOver={event => { if (draft && event.dataTransfer.types.includes('Files')) event.preventDefault(); }}>
    <div className={'paper-sheet' + (locked ? ' is-scanning' : '')} id="paperSheet">
      <div className="scan-overlay" aria-hidden={!locked}><div className="scan-beam"/>
        {imageScanning && draft?.image ? <>
          <img src={draft.image.preview} alt="正在审阅的截图" style={{ maxWidth: 'min(360px, 86%)', maxHeight: 'min(290px, 45dvh)', objectFit: 'contain' }}/>
          <p className="attach-sub" role="status">正在识别截图文字与条款…</p>
          {showSwitch && <button type="button" className="subtle-btn" onClick={onUseText}>等待较久？改用粘贴文字</button>}
        </> : <div className="scan-steps" role="status">{['提取关键话术', '核对原文引语', '生成反杀提问'].map((name, i) =>
          <div key={name} className={'scan-step' + (scanStep === i ? ' is-active' : scanStep !== undefined && scanStep > i ? ' is-done' : '')}>
            <span className="scan-step-num tabular">{i + 1}.</span><span>{name}</span>
          </div>)}</div>}
      </div>
      <div id="paperContent">{draft ? <form aria-busy={locked} onSubmit={event => { event.preventDefault(); if (!locked && !preparing) onAnalyze(draft); }}>
        <h1 className="compose-heading">粘贴待审阅文案，或拖入截图</h1>
        <input className="compose-title-input" id="draftTitleInput" aria-label="可选标题" placeholder="可选标题，如：某公司产品岗 JD"
          value={draft.title} maxLength={100} disabled={locked} onChange={event => setDraft(current => current && { ...current, title: event.target.value })}/>
        <textarea className="compose-textarea paper-scroll" id="draftTextInput" aria-label="待审阅文案"
          placeholder="粘贴招聘 JD、租房文案、商品详情页或聊天记录，也可以直接拖入截图..."
          value={draft.rawText} maxLength={maxTextLength} disabled={locked} onChange={event => setDraft(current => current && { ...current, rawText: event.target.value })}/>
        {draft.image && <div className="attach-bar"><div className="attach-left"><img className="attach-thumb" src={draft.image.preview} alt="待识别截图"/>
          <div style={{ minWidth: 0 }}><div className="attach-name">{draft.image.name}</div><div className="attach-sub">{draft.textOnly ? '已保留截图预览，当前检测粘贴的文字' : '已添加截图，提交时自动识图排雷'}</div></div>
        </div><button type="button" className="icon-ghost-btn" aria-label="移除截图" disabled={locked || preparing}
          onClick={() => { fileSequence.current++; setDraft({ ...draft, image: undefined, imageNotice: undefined, textOnly: undefined }); }}><Icon name="close" size={13}/></button></div>}
        <input type="file" ref={picker} id="hiddenFileInput" accept="image/png,image/jpeg" hidden onChange={event => { attach(event.target.files?.[0]); event.target.value = ''; }}/>
        {preparing && <p className="attach-sub" role="status">正在准备截图…</p>}
        {draft.imageNotice && <p className="attach-sub" role="status">{draft.imageNotice}</p>}
        <div className="compose-actions"><div className="compose-actions-left">
          <button type="button" className="btn-attach" disabled={locked} onClick={() => picker.current?.click()}><Icon name="image"/><span>上传截图</span></button>
          {draft.image && draft.imageNotice && !draft.textOnly && <button type="button" className="subtle-btn" disabled={locked || preparing}
            onClick={onUseText}>仅文字排雷</button>}
          <button type="button" className="btn-cancel" onClick={() => { fileSequence.current++; onCancel(); }}>取消返回</button>
        </div><button className="btn-charcoal" id="submitAnalyzeBtn" disabled={locked || preparing || (!draft.rawText.trim() && (!draft.image || draft.textOnly))}>开始清醒排雷</button></div>
        <button type="button" className="subtle-btn" disabled={locked || preparing} onClick={() => void attach(undefined, true)}>或试试示例截图</button>
      </form> : <>
        <div className="paper-meta-header"><span className="paper-scene-label tabular">发现 {doc.issues.length} 处需核验</span>
          <button type="button" className="subtle-btn" id="editOriginalBtn" onClick={onEdit}><Icon name="edit" size={13}/><span>编辑原文</span></button></div>
        <h1 className="paper-title">{doc.title}</h1>
        {doc.notice && <p className="attach-sub" role="status">{doc.notice}</p>}
        <article className="paper-body">{ranges.map(({ item, index, start, end }) => {
          const before = doc.rawText.slice(cursor, start);
          cursor = end;
          return <Fragment key={item.id}>{before}<span role="button" tabIndex={0} className={'trap-span' + (issue === item.id ? ' is-active' : '')}
            id={'quote-' + item.id} data-trap-id={item.id} aria-pressed={issue === item.id} onClick={() => onIssue(item.id)}
            onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onIssue(item.id); } }}>
            <span className="trap-badge tabular" aria-hidden="true">{num(index + 1)}</span>{doc.rawText.slice(start, end)}</span></Fragment>;
        })}{doc.rawText.slice(cursor) || (!doc.rawText ? doc.verdict : '')}</article>
        <div className="paper-footer tabular"><span>全文 {doc.rawText.replace(/\s+/g, '').length} 字</span><span>点击文中标线句段，左侧同步展开拆解</span></div>
      </>}</div>
    </div>
  </main>;
}

export function ChatPanel({ doc, open, messages, busy, question, setQuestion, send, close, archive, onRelated, input, notify }: {
  doc: AnalysisDocument; open: boolean; messages: ChatMessage[]; busy: boolean; question: string; setQuestion: (value: string) => void;
  send: (value: string) => void; close: () => void; archive: (message: Extract<ChatMessage, { role: 'assistant' }>) => void;
  onRelated: (index: number) => void; input: RefObject<HTMLTextAreaElement>; notify: Notify;
}) {
  const display = doc.presetKey ? presetDisplay[doc.presetKey] : undefined;
  const prompts = display?.prompts ?? ['如果对方回避正面回答，怎么继续追问？', '这里面哪一条最需要先确认？'];
  function submit(event: FormEvent) { event.preventDefault(); send(question); }
  return <aside className="right-pane" id="rightPane" aria-label="问搭子" {...closed(!open)}>
    <div className="right-pane-inner"><div className="chat-header"><div className="chat-header-meta">
      <div className="chat-title">问搭子</div><div className="chat-doc-sub">{doc.title}</div>
    </div><button type="button" className="icon-ghost-btn" title="收起问搭子" aria-label="收起问搭子" onClick={close}><Icon name="close" size={15}/></button></div>
    <div className="chat-thread paper-scroll" id="chatThread" aria-live="polite">
      {!messages.length && !busy && <>
        <div className="chat-empty-intro">针对当前稿件的任意细节继续追问，实用结论和补刀话术可以一键归档至左侧「追问补充」。</div>
        <div className="chat-inline-prompts">{prompts.map(prompt => <button key={prompt} type="button" className="chat-inline-prompt" onClick={() => send(prompt)}>
          <span>{prompt}</span><span>↗</span></button>)}</div>
      </>}
      {messages.map(message => {
        if (message.role === 'user') return <div className="msg-user" key={message.id}>{message.text}</div>;
        const saved = doc.supplements.some(item => item.messageId === message.id);
        return <div id={'msg-' + message.id} className="msg-assistant" data-msg-id={message.id} key={message.id}>
          <div className="msg-assistant-head"><span className="msg-assistant-label">清醒搭子</span></div>
          <div className="msg-assistant-title">{message.title}</div><div className="msg-assistant-body">{message.summary}</div>
          {message.notice && <p className="attach-sub">{message.notice}</p>}
          {message.script && <ScriptBox script={message.script} label="可直接发送的话术" notify={notify}/>}
          <div className="msg-actions"><button type="button" className={'archive-btn' + (saved ? ' is-archived' : '')} disabled={saved}
            onClick={() => archive(message)}>{saved ? '已归档 ✓' : '+ 归档至左侧'}</button>
            {message.relatedIssueIndex && <button type="button" className="ref-link-btn tabular"
              onClick={() => onRelated(message.relatedIssueIndex!)}>定位第 {num(message.relatedIssueIndex)} 条 ↗</button>}
          </div>
        </div>;
      })}
      {busy && <div className="typing-indicator"><span>搭子思考中</span><span className="typing-dots"><span/><span/><span/></span></div>}
    </div>
    <div className="chat-footer"><form className="chat-form" id="chatForm" onSubmit={submit}>
      <textarea className="chat-input paper-scroll" id="chatInput" rows={1} maxLength={1000} ref={input}
        aria-label="追问" placeholder={display?.placeholder ?? '接着问搭子，如：对方回避正面回答怎么回？'} value={question}
        onChange={event => setQuestion(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
            event.preventDefault(); send(question);
          }
        }}/>
      <button className="chat-send-btn" aria-label="发送" disabled={busy || !question.trim()}><Icon name="send" size={13}/></button>
    </form></div></div>
  </aside>;
}

export function HistoryDrawer({ open, active, custom, presets, close, select, remove }: {
  open: boolean; active: string; custom: AnalysisDocument[]; presets: AnalysisDocument[]; close: () => void;
  select: (doc: AnalysisDocument) => void; remove: (id: string) => void;
}) {
  const date = (time: number) => new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(time);
  const item = (doc: AnalysisDocument) => <div key={doc.id} className={'drawer-item' + (active === doc.id ? ' is-active' : '')}>
    <button type="button" className="drawer-select" aria-current={active === doc.id ? 'true' : undefined} onClick={() => select(doc)}>
      <div className="drawer-item-title">{doc.presetKey ? presetDisplay[doc.presetKey].label : doc.title}</div>
      <div className="drawer-item-sub">{doc.presetKey ? doc.title : doc.verdict}</div>
      <div className="drawer-item-meta tabular">{doc.presetKey ? doc.issues.length + ' 处核验 · 内置案例' : date(doc.createdAt) + ' · ' + doc.issues.length + ' 处核验'}</div>
    </button>
    {doc.source === 'custom' && <button type="button" className="drawer-del-btn" aria-label={'删除记录 ' + doc.title} onClick={() => remove(doc.id)}><Icon name="trash" size={13.5}/></button>}
  </div>;
  return <>
    <div className={'drawer-backdrop' + (open ? ' is-open' : '')} onClick={close}/>
    <aside className={'history-drawer' + (open ? ' is-open' : '')} id="historyDrawer" aria-label="历史记录" {...closed(!open)}>
      <div className="drawer-header"><span className="drawer-title">历史记录</span><button type="button" id="closeDrawerBtn"
        className="icon-ghost-btn" aria-label="关闭历史记录" onClick={close}><Icon name="close" size={15}/></button></div>
      <div className="drawer-body paper-scroll"><div className="drawer-section-label">我的检测</div>
        {custom.length ? custom.map(item) : <div className="drawer-empty">暂无自定义检测，点击右上角「+ 新建检测」开始</div>}
        <div className="drawer-section-label">演示案例</div>{presets.map(item)}
      </div>
    </aside>
  </>;
}
