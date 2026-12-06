import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { factId, isRecord } from '../../../shared/review';
import { analyzeDocument, askBuddy, ImageAnalysisError } from '../aiService';
import { presets } from '../data/presets';
import { scanKey } from '../landing/interactions';
import { maxTextLength, presetKeys, type AnalysisDocument, type ChatMessage, type PresetKey, type SupplementItem } from '../../../src/types/factbuddy';
import { ChatPanel, HistoryDrawer, PaperPanel, ReviewHeader, VerdictPanel, type Draft } from './ReviewPanels';
import { loadWorkspace, saveWorkspace, type SavedWorkspace } from './storage';

const allPresets = presetKeys.map(key => presets[key]);
const findDocument = (state: SavedWorkspace, id: string) => state.custom.find(doc => doc.id === id) ?? allPresets.find(doc => doc.id === id);
const narrow = () => window.matchMedia('(max-width: 1119px)').matches;
const stacked = () => window.matchMedia('(max-width: 780px)').matches;
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function scanDraft(state: unknown): Draft | undefined {
  let scan = isRecord(state) ? state.scan : undefined;
  try { if (!scan) scan = JSON.parse(sessionStorage.getItem(scanKey) ?? 'null'); }
  catch { /* The direct workbench carries on with its active document. */ }
  if (isRecord(scan) && typeof scan.rawText === 'string' && scan.rawText.trim()) {
    return { id: factId(), title: '', rawText: scan.rawText.slice(0, maxTextLength) };
  }
}

function scrollToNode(id: string, block: ScrollLogicalPosition = 'nearest') {
  requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({
    block, inline: 'nearest', behavior: reduced() ? 'auto' : 'smooth',
  })));
}

function updateSupplements(workspace: SavedWorkspace, id: string, update: (items: SupplementItem[]) => SupplementItem[]): SavedWorkspace {
  const doc = findDocument(workspace, id);
  if (!doc) return workspace;
  const items = update(doc.source === 'custom' ? doc.supplements : workspace.supplements[id] ?? []);
  if (doc.source === 'custom') {
    return { ...workspace, custom: workspace.custom.map(item => item.id === id ? { ...item, supplements: items } : item) };
  }
  return { ...workspace, supplements: { ...workspace.supplements, [id]: items } };
}

export function ReviewPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const routePreset = new URLSearchParams(location.search).get('preset');
  const selection = presetKeys.includes(routePreset as PresetKey) ? presets[routePreset as PresetKey] : undefined;
  const [workspace, setWorkspace] = useState(() => {
    const value = loadWorkspace();
    return { ...value, activeId: selection?.id ?? findDocument(value, value.activeId)?.id ?? presets.jd.id };
  });
  const [incoming] = useState(() => scanDraft(location.state));
  const [draft, setDraft] = useState<Draft | undefined>(incoming);
  const [left, setLeft] = useState(() => Boolean(incoming) || stacked());
  const [right, setRight] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [active, setActive] = useState(() => findDocument(workspace, workspace.activeId)?.issues[0]?.id ?? '');
  const [sources, setSources] = useState(new Set<string>());
  const [question, setQuestion] = useState('');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(new Set<string>());
  const [scanStep, setScanStep] = useState<number>();
  const input = useRef<HTMLTextAreaElement>(null);
  const previousLeft = useRef(stacked());
  const toastTimer = useRef<number>();
  const scanRequest = useRef<AbortController>();
  const scanTimers = useRef<number[]>([]);
  const chatRequests = useRef(new Map<string, AbortController>());
  const usedIncoming = useRef(false);

  const base = findDocument(workspace, workspace.activeId) ?? presets.jd;
  const doc = base.source === 'preset' ? { ...base, supplements: workspace.supplements[base.id] ?? [] } : base;
  const thread = workspace.threads[doc.id] ?? [];
  const subIndex = doc.supplements.find(item => item.id === active)?.relatedIssueIndex;
  const paperIssue = doc.issues.find(item => item.id === active)?.id ?? (subIndex ? doc.issues[subIndex - 1]?.id : '') ?? '';

  useEffect(() => { saveWorkspace(workspace); }, [workspace]);
  useEffect(() => {
    if (selection && selection.id !== workspace.activeId) {
      setWorkspace(value => ({ ...value, activeId: selection.id }));
      setActive(selection.issues[0]?.id ?? '');
      setSources(new Set());
      setRight(false);
      setDraft(undefined);
      setLeft(stacked());
    }
  }, [selection]);
  useEffect(() => {
    const requests = chatRequests.current;
    return () => {
      scanRequest.current?.abort();
      scanTimers.current.forEach(clearTimeout);
      clearTimeout(toastTimer.current);
      requests.forEach(controller => controller.abort());
    };
  }, []);
  useEffect(() => {
    if (!incoming || usedIncoming.current) return;
    usedIncoming.current = true;
    try { sessionStorage.removeItem(scanKey); } catch { /* The router state is still consumed. */ }
    navigate('/app', { replace: true, state: null });
    void runAnalysis(incoming);
  }, [incoming]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (drawer) setDrawer(false);
      else if (right) setRight(false);
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [drawer, right]);
  useLayoutEffect(() => {
    if (input.current) {
      input.current.style.height = 'auto';
      input.current.style.height = Math.min(input.current.scrollHeight, 104) + 'px';
    }
  }, [question, right]);
  useEffect(() => {
    if (!right) return;
    const list = document.getElementById('chatThread');
    list?.scrollTo({ top: list.scrollHeight });
  }, [thread.length, right, busy, doc.id]);

  function notify(message: string) {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 1700);
  }

  function select(next: AnalysisDocument) {
    scanRequest.current?.abort();
    scanTimers.current.forEach(clearTimeout);
    setScanStep(undefined);
    setWorkspace(state => ({ ...state, activeId: next.id }));
    setActive(next.issues[0]?.id ?? '');
    setSources(new Set());
    setDraft(undefined);
    setDrawer(false);
    setLeft(stacked());
    setQuestion('');
    navigate(next.presetKey ? '/app?preset=' + next.presetKey : '/app', { replace: true });
    document.getElementById('centerPane')?.scrollTo({ top: 0 });
  }

  function remove(id: string) {
    chatRequests.current.get(id)?.abort();
    setWorkspace(state => {
      const threads = { ...state.threads };
      delete threads[id];
      const custom = state.custom.filter(item => item.id !== id);
      return { ...state, threads, custom, activeId: state.activeId === id ? presets.jd.id : state.activeId };
    });
    if (doc.id === id) {
      setActive(presets.jd.issues[0]?.id ?? '');
      setSources(new Set());
      setRight(false);
      setDraft(undefined);
      setQuestion('');
      navigate('/app?preset=jd', { replace: true });
    }
    notify('记录已删除');
  }

  function compose(edit: boolean) {
    if (scanRequest.current && !scanRequest.current.signal.aborted && scanStep !== undefined) return;
    previousLeft.current = left;
    setRight(false);
    setDrawer(false);
    setLeft(true);
    setDraft(edit ? { id: factId(), title: doc.title, rawText: doc.rawText, editId: doc.source === 'custom' ? doc.id : undefined }
      : { id: factId(), title: '', rawText: '' });
    document.getElementById('centerPane')?.scrollTo({ top: 0 });
    requestAnimationFrame(() => document.getElementById('draftTextInput')?.focus({ preventScroll: true }));
  }

  function cancel() {
    scanRequest.current?.abort();
    scanTimers.current.forEach(clearTimeout);
    setDraft(undefined);
    setScanStep(undefined);
    setLeft(previousLeft.current);
  }

  function useTextInstead() {
    scanRequest.current?.abort();
    scanTimers.current.forEach(clearTimeout);
    setScanStep(undefined);
    setDraft(current => current && { ...current, textOnly: true, imageNotice: undefined });
    requestAnimationFrame(() => document.getElementById('draftTextInput')?.focus({ preventScroll: true }));
  }

  async function runAnalysis(value: Draft) {
    const attachment = value.textOnly ? undefined : value.image;
    if (!value.rawText.trim() && !attachment) return;
    scanRequest.current?.abort();
    scanTimers.current.forEach(clearTimeout);
    const controller = new AbortController();
    scanRequest.current = controller;
    setLeft(true);
    setScanStep(0);
    setDraft(current => current && { ...current, imageNotice: undefined });
    let finishMotion: (() => void) | undefined;
    const motion = new Promise<void>(resolve => {
      finishMotion = resolve;
      if (reduced()) resolve();
      else scanTimers.current = [window.setTimeout(() => setScanStep(1), 280),
        window.setTimeout(() => setScanStep(2), 540), window.setTimeout(resolve, 720)];
    });
    const endMotion = () => finishMotion?.();
    controller.signal.addEventListener('abort', endMotion, { once: true });
    try {
      const image = attachment ? { mimeType: attachment.mimeType, base64: attachment.base64 } : undefined;
      const [result] = await Promise.all([analyzeDocument({ title: value.title, rawText: value.rawText, image }, controller.signal), motion]);
      if (controller.signal.aborted) return;
      const id = value.editId ?? result.id;
      setWorkspace(state => {
        const previous = value.editId ? state.custom.find(item => item.id === value.editId) : undefined;
        const updateIndex = (oldIndex?: number) => {
          const quote = oldIndex ? previous?.issues[oldIndex - 1]?.quote : undefined;
          const position = quote ? result.issues.findIndex(item => item.quote === quote) : -1;
          return position >= 0 ? position + 1 : undefined;
        };
        const revised = { ...result, id, createdAt: previous?.createdAt ?? result.createdAt,
          supplements: previous?.supplements.map(item => ({ ...item, relatedIssueIndex: updateIndex(item.relatedIssueIndex) })) ?? [] };
        const threads = previous ? { ...state.threads, [id]: (state.threads[id] ?? []).map(message => {
          if (message.role === 'user') return message;
          const relatedIssueIndex = updateIndex(message.relatedIssueIndex);
          return { ...message, relatedIssueIndex, supplement: message.supplement
            ? { ...message.supplement, relatedIssueIndex: relatedIssueIndex ?? null } : undefined };
        }) } : state.threads;
        return { ...state, threads, activeId: id, custom: [revised, ...state.custom.filter(item => item.id !== id)] };
      });
      setDraft(undefined);
      setLeft(stacked());
      setActive(result.issues[0]?.id ?? '');
      setSources(new Set());
      setQuestion('');
      navigate('/app', { replace: true, state: null });
      document.getElementById('centerPane')?.scrollTo({ top: 0 });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ImageAnalysisError) setDraft(current => current && { ...current, imageNotice: error.message });
      else notify('本次检测未完成，可以再次提交。');
    } finally {
      controller.signal.removeEventListener('abort', endMotion);
      endMotion();
      if (!controller.signal.aborted) {
        scanTimers.current.forEach(clearTimeout);
        setScanStep(undefined);
      }
    }
  }

  function focusIssue(id: string, from: 'paper' | 'left' | 'chat' | 'link') {
    const mobile = stacked();
    setActive(current => from === 'left' && current === id ? '' : id);
    if (from === 'chat' && narrow()) setRight(false);
    if (mobile) {
      if (from === 'paper') {
        setLeft(false);
        scrollToNode('quote-' + id);
        scrollToNode('acc-' + id, 'start');
      } else if (from === 'chat' || from === 'link') {
        setLeft(true);
        scrollToNode('quote-' + id, 'center');
      }
      return;
    }
    setLeft(false);
    if (from !== 'paper') scrollToNode('quote-' + id);
    if (from !== 'left') scrollToNode('acc-' + id);
  }

  function related(index: number, from: 'left' | 'chat') {
    const item = doc.issues[index - 1];
    if (item) focusIssue(item.id, from === 'left' ? 'link' : from);
  }

  function openChat() {
    setRight(true);
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
  }

  async function send(value: string) {
    const text = value.trim().slice(0, 1000);
    if (!text || chatRequests.current.has(doc.id)) return;
    const id = doc.id;
    const controller = new AbortController();
    chatRequests.current.set(id, controller);
    setBusy(previous => new Set([...previous, id]));
    setQuestion('');
    const user: ChatMessage = { id: factId(), role: 'user', text };
    const append = (message: ChatMessage) => setWorkspace(state => !findDocument(state, id) ? state
      : { ...state, threads: { ...state.threads, [id]: [...(state.threads[id] ?? []), message] } });
    append(user);
    try {
      const activeIssueIndex = doc.issues.findIndex(item => item.id === paperIssue) + 1 || undefined;
      const reply = await askBuddy({ document: doc, history: thread, question: text, activeIssueIndex }, controller.signal);
      if (!controller.signal.aborted) append({ ...reply, id: factId(), role: 'assistant' });
    } catch {
      if (!controller.signal.aborted) notify('追问暂未完成，可以重新发送。');
    } finally {
      chatRequests.current.delete(id);
      setBusy(previous => { const next = new Set(previous); next.delete(id); return next; });
    }
  }

  function archive(message: Extract<ChatMessage, { role: 'assistant' }>) {
    const supplement = message.supplement ?? message;
    const item: SupplementItem = { id: 'supp-' + message.id, messageId: message.id, relatedIssueIndex: supplement.relatedIssueIndex ?? undefined,
      title: supplement.title, summary: supplement.summary, script: supplement.script };
    setWorkspace(state => updateSupplements(state, doc.id, items => items.some(entry => entry.messageId === message.id) ? items : [...items, item]));
    setLeft(false);
    setActive(item.id);
    if (narrow()) setRight(false);
    scrollToNode('acc-' + item.id, stacked() ? 'start' : 'nearest');
    notify('已归档至追问补充');
  }

  function unarchive(id: string) {
    setWorkspace(state => updateSupplements(state, doc.id, items => items.filter(item => item.id !== id)));
    if (active === id) setActive(doc.issues[0]?.id ?? '');
    notify('已移除这条补充');
  }

  function locateChat(id: string) {
    setRight(true);
    scrollToNode('msg-' + id);
  }

  return <div className="review paper-scroll">
    <div className="app-shell">
      <ReviewHeader left={left} right={right} composing={Boolean(draft)} count={doc.issues.length + doc.supplements.length}
        onLeft={() => setLeft(value => !value)} onRight={() => right ? setRight(false) : openChat()} onNew={() => compose(false)}
        onHistory={() => { setDrawer(true); requestAnimationFrame(() => document.getElementById('closeDrawerBtn')?.focus()); }}/>
      <div className={'workspace' + (left ? ' left-collapsed' : '') + (right ? ' right-open' : '') + (draft ? ' compose-mode' : '')} id="workspace">
        <VerdictPanel doc={doc} left={left || Boolean(draft)} active={active} sourceOpen={sources} notify={notify}
          onItem={id => doc.issues.some(item => item.id === id) ? focusIssue(id, 'left') : setActive(current => current === id ? '' : id)}
          onToggleSource={id => setSources(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; })}
          onRemove={unarchive} onMessage={locateChat} onRelated={index => related(index, 'left')}/>
        <PaperPanel doc={doc} issue={paperIssue} onIssue={id => focusIssue(id, 'paper')} onEdit={() => compose(true)}
          draft={draft} setDraft={setDraft} onCancel={cancel} onUseText={useTextInstead} onAnalyze={value => void runAnalysis(value)} scanStep={scanStep}/>
        <div className="right-backdrop" onClick={() => setRight(false)}/>
        <ChatPanel doc={doc} open={right} messages={thread} busy={busy.has(doc.id)} question={question} setQuestion={setQuestion}
          send={value => void send(value)} close={() => setRight(false)} archive={archive} onRelated={index => related(index, 'chat')} input={input} notify={notify}/>
      </div>
    </div>
    <HistoryDrawer open={drawer} active={doc.id} custom={workspace.custom} presets={allPresets} close={() => setDrawer(false)} select={select} remove={remove}/>
    <div className={'toast' + (toast ? ' is-visible' : '')} role="status" aria-live="polite">{toast}</div>
  </div>;
}
