import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { heroScenes } from '../data/hero';
import { presetDisplay } from '../data/presets';
import { presetKeys, type PresetKey } from '../../../src/types/factbuddy';
import { CopyControl } from '../ui';
import { Capsules } from './interactions';
import { Bento, LandingFooter, LandingNav, LayoutDemo, Lens, Playground } from './Sections';

const scenarios: [PresetKey, string][] = presetKeys.map(key => [key, presetDisplay[key].label]);

function Hero() {
  const [scene, setScene] = useState<PresetKey>('jd');
  const [active, setActive] = useState('01');
  const [scan, setScan] = useState(0);
  const data = heroScenes[scene];
  const item = data.items[active];
  return <section className="hero">
    <div className="container-wide">
      <div className="hero-head">
        <h1 className="hero-title">把话里的坑，一笔划出来。</h1>
        <p className="hero-sub">结合知乎一线真实经验，替你拆穿招聘、租房与带货文案里的隐蔽陷阱，顺手递上反杀话术。</p>
        <div className="hero-ctas"><Link to="/app" className="pill-btn pill-primary">进入审阅台</Link><a href="#playground" className="pill-btn pill-secondary">体验红笔试扫</a></div>
      </div>
      <div className="hero-stage-wrap">
        <div className={'hero-stage' + (scan ? ' is-scanning' : '')} key={scan}>
          <div className="hero-scanner" aria-hidden="true"/>
          <div className="hero-stage-grid">
            <div className="hero-paper">
              <div><div className="hero-paper-top"><span className="hero-paper-title">{data.docTitle}</span><span className="hero-paper-count tabular">3 处红笔标注</span></div>
                <p className="hero-manuscript">{data.parts.map((part, index) => !part.id ? part.text :
                  <span role="button" tabIndex={0} key={index} data-hero-phrase={part.id} className={'ink-phrase' + (part.id === active ? ' is-active is-pulsing' : '')}
                    aria-pressed={part.id === active} onClick={() => setActive(part.id!)} onKeyDown={event => {
                      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setActive(part.id!); }
                    }}>
                    <span className="ink-badge tabular">{part.id}</span>{part.text}
                    <svg className="ink-svg-underline" viewBox="0 0 240 8" preserveAspectRatio="none" aria-hidden="true"><path d="M2 5 Q120 1 238 5"/></svg>
                  </span>)}</p>
              </div>
              <div className="hero-paper-hint">点击文中任意标注句段，右侧实时切换真相拆解与反杀话术</div>
            </div>
            <div className="hero-verdict-card">
              <div><div className="hv-head"><span className="hv-num tabular">{active}</span><span className="hv-title">{item.title}</span></div>
                <p className="hv-analysis">{item.analysis}</p>
                <div className="hv-zhihu"><strong>知乎 · {item.zhihuAuthor}：</strong>“{item.zhihuQuote}”</div>
              </div>
              <div className="hv-script-box"><div className="hv-script-top"><span className="hv-script-label">纯净反杀话术</span>
                <CopyControl key={scene + active} className="copy-pill" value={item.script} label="复制话术" labelClass="copy-label"/>
              </div><p className="hv-script-text">{item.script}</p></div>
            </div>
          </div>
        </div>
        <div className="capsule-nav-wrap"><Capsules items={scenarios} active={scene} label="选择演示场景"
          onChange={next => { if (next !== scene) { setScene(next); setActive('01'); setScan(value => value + 1); } }}/></div>
      </div>
    </div>
  </section>;
}

export function LandingPage() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const nodes = [...(root.current?.querySelectorAll('.reveal') ?? [])];
    const observer = new IntersectionObserver(entries => {
      for (const { isIntersecting, target } of entries) if (isIntersecting) {
        target.classList.add('is-visible');
        observer.unobserve(target);
      }
    }, { threshold: 0.12 });
    nodes.forEach(node => observer.observe(node));
    return () => observer.disconnect();
  }, []);
  return <div className="landing" ref={root}><LandingNav/><main><Hero/><Lens/><Bento/><LayoutDemo/><Playground/></main><LandingFooter/></div>;
}
