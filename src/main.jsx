import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowDownRight, ArrowUpRight, Aperture, ChevronDown, ChevronLeft, ChevronRight, CircleAlert,
  Copy, Eye, EyeOff, FolderOpen, History, Image, Images, LoaderCircle, RefreshCw, Scan, Settings2, Sparkles,
  Square, Terminal, X,
} from 'lucide-react';
import '@fontsource-variable/inter';
import { builtInModels, defaults, formats, qualities, sizes } from '../shared/settings.mjs';
import { HistoryDialog } from './HistoryDialog.jsx';
import './studio.css';

const api = window.studio;
const time = new Intl.DateTimeFormat('zh-CN', { timeStyle: 'medium', hour12: false });
const uppercaseDimensions = size => size.replace(/\s*[x×]\s*/i, ' × ');
const emptyStats = { total: 0, success: 0, failed: 0, running: 0, skipped: 0, average: 0 };
const phaseLabels = {
  idle: '就绪', starting: '正在准备', running: '生成中', stopping: '正在停止', stopped: '已停止', finished: '已完成',
};

async function copyImage(entry) {
  if (entry.format !== 'webp' && entry.format !== 'gif') {
    await api.copyImage(entry.id);
    return;
  }
  const bitmap = new window.Image();
  bitmap.crossOrigin = 'anonymous';
  bitmap.src = entry.url;
  try {
    await bitmap.decode();
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.naturalWidth;
    canvas.height = bitmap.naturalHeight;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error();
    await api.copyImage(entry.id, new Uint8Array(await png.arrayBuffer()));
  } catch {
    throw new Error('无法复制图片，请确认文件仍可读取');
  }
}

function Field({ label, children }) {
  return <label className="field">{label}{children}</label>;
}

function Select({ children, ...props }) {
  return <span className="select"><select {...props}>{children}</select><ChevronDown size={14} /></span>;
}

function IconButton({ icon: Icon, label, ...props }) {
  return <button type="button" className="icon-button" title={label} aria-label={label} {...props}><Icon size={16} /></button>;
}

function ConnectionDialog({ apiEndpoint, hasKey, onClose, onSave }) {
  const dialog = useRef(null);
  const input = useRef(null);
  const [endpoint, setEndpoint] = useState(apiEndpoint);
  const [key, setKey] = useState('');
  const [edited, setEdited] = useState(false);
  const [visible, setVisible] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const previous = document.activeElement;
    dialog.current.showModal();
    input.current.focus();
    const element = dialog.current;
    return () => { element.close(); previous?.focus(); };
  }, []);

  async function submit(event) {
    event.preventDefault();
    setWorking(true);
    setError('');
    try {
      await onSave(endpoint, edited ? key : undefined);
      onClose();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setWorking(false);
    }
  }

  async function toggleVisibility() {
    if (visible) {
      if (!edited) setKey('');
      setVisible(false);
      return;
    }
    if (hasKey && !edited) {
      setWorking(true);
      setError('');
      try {
        setKey(await api.revealKey());
      } catch (failure) {
        setError(failure.message);
        return;
      } finally {
        setWorking(false);
      }
    }
    setVisible(true);
  }

  return <dialog ref={dialog} onCancel={event => {
    event.preventDefault();
    if (!working) onClose();
  }} aria-labelledby="connection-title">
    <header className="dialog-heading">
      <h2 id="connection-title">连接设置</h2>
      <IconButton icon={X} label="关闭设置" onClick={onClose} disabled={working} />
    </header>
    <form onSubmit={submit} aria-busy={working} className="connection-form">
      <Field label="API 端点">
        <input ref={input} value={endpoint} required spellCheck="false" autoComplete="url"
          placeholder="https://moonup.dev/v1" readOnly={working} onChange={event => setEndpoint(event.target.value)} />
      </Field>
      <Field label="API Key">
        <span className="password-field">
          <input type={visible ? 'text' : 'password'} spellCheck="false" autoComplete="off" readOnly={working}
            value={key} placeholder={hasKey ? '已保存 · 输入以替换' : '输入服务提供的 API Key'}
            onChange={event => { setEdited(true); setKey(event.target.value); }} />
          <IconButton icon={visible ? EyeOff : Eye} label={visible ? '隐藏 API Key' : '显示 API Key'}
            onClick={toggleVisibility} disabled={working} />
        </span>
      </Field>
      <p className="field-note">保存前会请求模型列表验证连接。通过后由 Windows 加密保存密钥。</p>
      {error && <p className="notice" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="quiet-button" onClick={onClose} disabled={working}>取消</button>
        <button type="submit" className="primary-button" disabled={working}>
          {working && <LoaderCircle size={15} className="spin" />}{working ? '正在测试连接' : '测试并保存'}
        </button>
      </div>
    </form>
  </dialog>;
}

function Canvas({ selected, preview, results, busy, onSelect, onCopy, onOpenFolder, onReveal, onLog, logOpen, logs }) {
  const [fit, setFit] = useState(true);
  const [dimensions, setDimensions] = useState(null);
  const thumbnails = useRef(null);
  const active = selected ? results.findIndex(item => item.id === selected.id) : -1;
  const imageDimensions = dimensions?.id === selected?.id ? dimensions?.label : '';
  useEffect(() => {
    thumbnails.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected?.id]);

  return <section className="canvas" aria-label="预览和输出">
    <header className="canvas-header">
      <div className="canvas-title"><Scan size={19} /><h1>图像预览</h1></div>
      <div className="canvas-actions">
        <button type="button" className="quiet-button" onClick={onOpenFolder}><FolderOpen size={16} /> 输出目录</button>
        <IconButton icon={Terminal} label="运行日志" onClick={onLog} aria-pressed={logOpen} />
      </div>
    </header>
    <div className="canvas-body">
      <div className={`viewport ${!preview && selected && !fit ? 'actual-size' : ''}`} tabIndex={selected && !preview ? 0 : undefined}
        aria-label={selected && !preview ? '图片预览，可按 Ctrl+C 复制' : undefined}
        onKeyDown={event => {
          if (selected && !preview && event.ctrlKey && event.key.toLowerCase() === 'c') {
            event.preventDefault();
            onCopy(selected);
          }
        }}>
        {preview ? <>
          <img className="output-image" src={preview.url} alt={`第 ${preview.task} 张图像的生成预览`} />
          <div className="preview-status"><LoaderCircle size={14} className="spin" />第 {preview.task} 张 · 流式预览</div>
        </> : selected ? <img key={selected.id} className="output-image" src={selected.url} alt={selected.name}
          onLoad={event => setDimensions({
            id: selected.id, label: `${event.currentTarget.naturalWidth} × ${event.currentTarget.naturalHeight}`,
          })} /> :
          <div className="canvas-empty">
            <div className="empty-art" aria-hidden="true">
              <span className="frame frame-back" /><span className="frame frame-front"><Image size={34} strokeWidth={1.35} /></span>
              <span className="frame-star"><Sparkles size={16} /></span>
            </div>
            <h2>{busy ? '正在生成图像' : '等待生成'}</h2>
            <p>{busy ? '生成完成后，图片会出现在这里。' : '填写提示词并开始生成，结果会显示在这里。'}</p>
          </div>}
      </div>
      {selected && !preview && <div className="preview-tools">
        <span title={selected.name}>{imageDimensions} · {selected.format.toUpperCase()} · {Math.round(selected.bytes / 1024)} KB</span>
        <button type="button" className="quiet-button" onClick={() => onCopy(selected)}><Copy size={15} /> 复制图片</button>
        <button type="button" className="quiet-button" onClick={() => setFit(!fit)}>{fit ? '实际尺寸' : '适应画布'}</button>
        <IconButton icon={ArrowUpRight} label="在资源管理器中显示" onClick={() => onReveal(selected.id)} />
      </div>}
      {logOpen && <section className="console" aria-label="运行日志">
        <div className="console-heading"><Terminal size={15} /><h2>运行日志</h2><IconButton icon={X} label="关闭日志" onClick={onLog} /></div>
        <div className="log-lines" tabIndex={0} aria-label="日志内容">
          {logs.length ? logs.map((entry, index) => <p key={index} data-level={entry.level}>
            <time>{time.format(entry.time)}</time><span>{entry.message}</span>
          </p>) : <p>开始生成后会在这里记录运行信息。</p>}
        </div>
      </section>}
    </div>
    <div className="gallery">
      <div className="gallery-label"><Images size={17} /><span>本批输出</span><strong>{results.length}</strong></div>
      {results.length ? <>
        <div className="thumbnails" ref={thumbnails}>
          {results.map(item => <button type="button" key={item.id} title={item.name} aria-label={`预览第 ${item.task} 张图像`}
            aria-pressed={item.id === selected?.id} onClick={() => onSelect(item.id)}>
            <img src={`${item.url}?thumbnail`} loading="lazy" alt="" />
          </button>)}
        </div>
        <div className="gallery-nav">
          <IconButton icon={ChevronLeft} label="上一张" disabled={active <= 0} onClick={() => onSelect(results[active - 1].id)} />
          <IconButton icon={ChevronRight} label="下一张" disabled={active >= results.length - 1} onClick={() => onSelect(results[active + 1].id)} />
        </div>
      </> : <span className="gallery-empty">{busy ? '等待首张图像' : '暂无图像'}</span>}
    </div>
  </section>;
}

function App() {
  const [draft, setDraft] = useState(() => defaults(''));
  const [defaultOutputDir, setDefaultOutputDir] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [hasKey, setHasKey] = useState(false);
  const [apiEndpoint, setApiEndpoint] = useState('');
  const [connectionOpen, setConnectionOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [customModel, setCustomModel] = useState(false);
  const [remoteModels, setRemoteModels] = useState([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelFeedback, setModelFeedback] = useState(null);
  const [reference, setReference] = useState(null);
  const [notice, setNotice] = useState('');
  const [phase, setPhase] = useState('idle');
  const [stats, setStats] = useState(emptyStats);
  const [logs, setLogs] = useState([]);
  const [logOpen, setLogOpen] = useState(false);
  const [results, setResults] = useState([]);
  const [preview, setPreview] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const form = useRef(null);
  const prompt = useRef(null);
  const busy = ['starting', 'running', 'stopping'].includes(phase);
  const done = stats.success + stats.failed;
  const selected = results.find(item => item.id === selectedId) ?? results.at(-1);
  const modelOptions = [...new Set([...builtInModels, ...remoteModels])];
  const editingModel = customModel || !modelOptions.includes(draft.model);
  const update = name => event => setDraft(value => ({ ...value, [name]: event.target.value }));
  const toggleLog = () => setLogOpen(value => !value);

  useEffect(() => {
    if (!api) {
      setNotice('请从 LumaFrame 桌面应用打开工作台');
      return;
    }
    const unsubscribe = api.onBatch(event => {
      if (event.preview) setPreview(event.preview);
      if (event.clearPreview || event.reset || event.phase === 'finished' || event.phase === 'stopped') setPreview(null);
      if (event.stats) setStats(event.stats);
      if (event.phase) setPhase(event.phase);
      if (event.reset) {
        setResults([]);
        setSelectedId(null);
      }
      if (event.result) setResults(current => [...current, event.result]);
      if (event.phase === 'finished' && event.stats?.failed && !event.stats.success) setLogOpen(true);
      if (event.log) setLogs(current => event.reset ? [event.log] : [event.log, ...current]);
    });
    api.load().then(value => {
      setDraft(value.draft);
      setDefaultOutputDir(value.defaultOutputDir);
      setHasKey(value.hasKey);
      setApiEndpoint(value.apiEndpoint);
      setNotice(value.warning);
      setLoaded(true);
    }).catch(error => setNotice(error.message));
    return unsubscribe;
  }, []);

  useEffect(() => {
    function shortcut(event) {
      if (event.ctrlKey && event.key === 'Enter' && !busy && loaded && !connectionOpen && !historyOpen) {
        event.preventDefault();
        form.current?.requestSubmit();
      }
    }
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, [busy, loaded, connectionOpen, historyOpen]);

  async function action(run) {
    try {
      setNotice('');
      await run();
    } catch (error) {
      setNotice(error.message);
    }
  }

  async function start(event) {
    event.preventDefault();
    if (busy) return;
    if (!hasKey) {
      setConnectionOpen(true);
      return;
    }
    if (!draft.prompt.trim()) {
      setNotice('请输入提示词');
      prompt.current?.focus();
      return;
    }

    setNotice('');
    setPhase('starting');
    try {
      await api.start(draft, reference?.id);
    } catch (error) {
      setPhase('idle');
      setNotice(error.message);
    }
  }

  async function fetchModels() {
    if (!hasKey) {
      setModelFeedback({ text: '请先在连接设置中保存 API Key。' });
      setConnectionOpen(true);
      return;
    }
    setModelFeedback(null);
    setFetchingModels(true);
    try {
      const ids = await api.listModels();
      setRemoteModels(ids);
      setModelFeedback({ text: ids.length
        ? `已获取 ${ids.length} 个生图模型。`
        : '服务未返回可用的 GPT Image 模型。你仍可选择内置模型或手动输入。' });
    } catch (error) {
      setModelFeedback({ text: error.message, error: true });
    } finally {
      setFetchingModels(false);
    }
  }

  return <div className="app">
    <header className="titlebar">
      <span className="brand"><Aperture size={21} strokeWidth={2.25} />LumaFrame</span>
      <span className="titlebar-divider" />
      <span className="workspace-title">图像工作台</span>
      <button type="button" className="history-button" onClick={() => setHistoryOpen(true)} disabled={!loaded || busy}>
        <History size={15} /> 生成历史
      </button>
      <button type="button" className="connection-button" onClick={() => setConnectionOpen(true)} disabled={!loaded || busy || fetchingModels}>
        <span className={`connection-dot ${hasKey ? 'configured' : ''}`} />
        {hasKey ? '已配置 API Key' : '连接设置'}<Settings2 size={15} />
      </button>
    </header>
    <main className="workspace">
      <aside className="sidebar" aria-label="生成设置">
        <form ref={form} onSubmit={start}>
          <fieldset className="form-scroll" disabled={!loaded || busy}>
            <div className="sidebar-heading"><h1>创作</h1></div>
            <div className="mode-control" role="group" aria-label="图像模式">
              <button type="button" aria-pressed={draft.mode !== 'edit'} onClick={() => setDraft({ ...draft, mode: 'generate' })}>
                <Sparkles size={16} /> 文生图
              </button>
              <button type="button" aria-pressed={draft.mode === 'edit'} onClick={() => setDraft({ ...draft, mode: 'edit' })}>
                <Image size={16} /> 图生图
              </button>
            </div>
            {draft.mode === 'edit' && <div className="reference-field">
              <button type="button" className="reference-button" onClick={() => action(async () => {
                const image = await api.chooseReference();
                if (image) setReference(image);
              })}>
                {reference ? <img src={`${reference.url}?thumbnail`} alt="" /> : <Image size={21} />}
                <span><strong>{reference?.name ?? '选择参考图'}</strong>
                  <small>{reference ? `${Math.ceil(reference.bytes / 1024)} KB · 点击更换` : 'PNG / JPEG / WebP / GIF · 4 MB 以内'}</small></span>
                <ArrowUpRight size={15} />
              </button>
              {reference && <IconButton icon={X} label="移除参考图" onClick={() => setReference(null)} />}
            </div>}
            <Field label="提示词"><textarea ref={prompt} value={draft.prompt} onChange={update('prompt')}
              placeholder="描述你想要的画面…" rows={4} /></Field>
            <section className="form-section" aria-labelledby="image-fields">
              <h2 id="image-fields"><Settings2 size={16} /> 图像参数</h2>
              <div className="model-field">
                <div className="model-label">
                  <label htmlFor="model-choice">模型</label>
                  <button type="button" className="quiet-button" disabled={fetchingModels} onClick={fetchModels}>
                    <RefreshCw size={13} className={fetchingModels ? 'spin' : undefined} />
                    {fetchingModels ? '正在获取' : '获取模型'}
                  </button>
                </div>
                <Select id="model-choice" value={editingModel ? '' : draft.model} onChange={event => {
                  const model = event.target.value;
                  setCustomModel(!model);
                  setDraft(value => ({ ...value, model }));
                }}>
                  {modelOptions.map(model => <option key={model} value={model}>{model}</option>)}
                  <option value="">自定义</option>
                </Select>
                {editingModel && <Field label="自定义模型 ID">
                  <input value={draft.model} onChange={update('model')} placeholder="输入模型 ID" spellCheck="false" />
                </Field>}
                {modelFeedback && <p className={`model-feedback${modelFeedback.error ? ' model-error' : ''}`}
                  role={modelFeedback.error ? 'alert' : 'status'}>{modelFeedback.text}</p>}
              </div>
              <Field label="尺寸预设"><Select value={draft.size} onChange={update('size')}>
                {sizes.map(([value, name]) => <option key={value} value={value}>
                  {name}{value !== 'auto' ? ` · ${uppercaseDimensions(value)}` : ''}
                </option>)}
              </Select></Field>
              <div className="field-pair">
                <Field label="质量"><Select value={draft.quality} onChange={update('quality')}>
                  {Object.entries(qualities).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select></Field>
                <Field label="格式"><Select value={draft.format} onChange={update('format')}>
                  {formats.map(format => <option key={format} value={format}>{format.toUpperCase()}</option>)}
                </Select></Field>
              </div>
              {draft.format !== 'png' && <Field label="压缩质量"><input type="number" min="0" max="100"
                value={draft.compression} onChange={update('compression')} /></Field>}
              <Field label="流式预览"><Select value={draft.partialImages} onChange={update('partialImages')}>
                <option value="0">关闭</option>
                <option value="1">最多 1 张预览</option>
                <option value="2">最多 2 张预览</option>
                <option value="3">最多 3 张预览</option>
              </Select></Field>
              <details className="custom-size" open={draft.customSize ? true : undefined}>
                <summary>自定义尺寸 <ChevronDown size={14} /></summary>
                <Field label="宽 × 高"><input placeholder="例如 1536x1024" value={draft.customSize} onChange={update('customSize')} /></Field>
                <p className="field-note">宽高为 16 的倍数，比例不超过 3:1。填写后覆盖预设。</p>
              </details>
            </section>
            <section className="form-section" aria-labelledby="batch-fields">
              <h2 id="batch-fields"><Images size={16} /> 批量与保存</h2>
              <div className="field-pair">
                <Field label="请求数"><input type="number" min="1" max="1000" value={draft.count} onChange={update('count')} /></Field>
                <Field label="并发数"><input type="number" min="1" max="50" value={draft.concurrency} onChange={update('concurrency')} /></Field>
              </div>
              <Field label="输出目录">
                <span className="folder-field"><input value={draft.outputDir} placeholder={defaultOutputDir}
                  title={draft.outputDir || defaultOutputDir} onChange={update('outputDir')} />
                  <IconButton icon={FolderOpen} label="选择输出目录" onClick={() => action(async () => {
                    const folder = await api.chooseFolder(draft.outputDir);
                    if (folder) setDraft(value => ({ ...value, outputDir: folder }));
                  })} /></span>
              </Field>
              <div className="folder-actions">
                <button type="button" className="quiet-button" onClick={() => action(async () => {
                  await api.save(draft);
                  setNotice('参数已保存');
                })}><ArrowDownRight size={15} /> 保存参数</button>
                {draft.outputDir.trim() ? <button type="button" className="quiet-button"
                  onClick={() => setDraft(value => ({ ...value, outputDir: '' }))}>恢复默认</button>
                  : <p className="field-note">默认保存在 output 文件夹</p>}
              </div>
            </section>
          </fieldset>
          <div className="compose-actions">
            {notice && <p className="notice" role="status"><CircleAlert size={16} />{notice}
              <IconButton icon={X} label="关闭提示" onClick={() => setNotice('')} /></p>}
            <button type="submit" className="primary-button generate-button" disabled={busy || !loaded}>
              {busy ? <LoaderCircle className="spin" size={18} /> : <Sparkles size={18} />}
              {busy ? phaseLabels[phase] : '开始生成'}
              {!busy && <kbd>Ctrl ↵</kbd>}
            </button>
            {busy && <button type="button" className="quiet-button stop-button" disabled={phase !== 'running'}
              onClick={() => action(() => api.stop())}><Square size={13} /> 停止队列</button>}
          </div>
        </form>
      </aside>
      <Canvas selected={selected} preview={selectedId ? null : preview} results={results} busy={busy} onSelect={setSelectedId}
        onCopy={entry => action(async () => { await copyImage(entry); setNotice('图片已复制，可以粘贴到微信'); })}
        onOpenFolder={() => action(() => api.openFolder(draft.outputDir))}
        onReveal={id => action(() => api.revealImage(id))} onLog={toggleLog} logOpen={logOpen} logs={logs} />
    </main>
    <footer className="status-bar">
      <span className="status-phase" role="status"><span className={`connection-dot ${busy ? 'configured' : ''}`} />{phaseLabels[phase]}</span>
      <progress value={done} max={stats.total || 1} aria-label="批次进度" />
      <span className="status-count">{done} / {stats.total}</span>
      <span className="status-divider" />
      <div className="stats">
        <span>成功 <b>{stats.success}</b></span><span>失败 <b>{stats.failed}</b></span>
        {stats.skipped > 0 && <span>跳过 <b>{stats.skipped}</b></span>}
        <span>平均 <b>{stats.success ? `${stats.average.toFixed(1)} 秒` : '—'}</b></span>
      </div>
    </footer>
    {connectionOpen && <ConnectionDialog apiEndpoint={apiEndpoint} hasKey={hasKey} onClose={() => setConnectionOpen(false)}
      onSave={async (endpoint, key) => {
        const value = await api.connect(endpoint, key);
        setHasKey(value.hasKey);
        setApiEndpoint(value.apiEndpoint);
        setRemoteModels(value.models);
        setModelFeedback(null);
        setNotice('连接验证通过，设置已保存');
      }} />}
    {historyOpen && <HistoryDialog onClose={() => setHistoryOpen(false)} copyImage={copyImage}
      onRemoved={ids => {
        setResults(items => items.filter(item => !ids.has(item.id)));
        setSelectedId(id => ids.has(id) ? null : id);
      }} />}
  </div>;
}

createRoot(document.getElementById('root')).render(<App />);
