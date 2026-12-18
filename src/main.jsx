import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowDownRight, ArrowUpRight, Aperture, ChevronDown, ChevronLeft, ChevronRight,
  Copy, Download, Eye, EyeOff, FolderOpen, History, Image, ImagePlus, Images, LoaderCircle, RefreshCw, Scan, Settings2, Sparkles,
  Square, Terminal, X,
} from 'lucide-react';
import '@fontsource-variable/inter';
import { builtInModels, defaults, formats, qualities, referenceCountLimit, referenceSizeLimitMB, sizes } from '../shared/settings.mjs';
import { moveReference } from '../shared/references.mjs';
import { HistoryDialog } from './HistoryDialog.jsx';
import { Notifications, useNotifications } from './Notifications.jsx';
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

function ReferenceField({ images, pending, onAdd, onRemove, onMove }) {
  const [drag, setDrag] = useState(null);
  const keyboardTile = useRef(null);
  const full = images.length >= referenceCountLimit;
  const sortable = images.length > 1 && !pending;
  const preview = drag ? moveReference(images, images[drag.from].id, images[drag.to].id) : images;

  useLayoutEffect(() => {
    if (pending || !keyboardTile.current) return;
    keyboardTile.current.focus();
    keyboardTile.current = null;
  }, [images, pending]);

  function beginDrag(event, index) {
    if (!sortable || drag || event.button !== 0 || !event.isPrimary || event.target.closest('button')) return;
    event.preventDefault();
    const grid = event.currentTarget.parentElement;
    const rect = event.currentTarget.getBoundingClientRect();
    grid.focus({ preventScroll: true });
    grid.setPointerCapture(event.pointerId);
    setDrag({
      pointerId: event.pointerId, from: index, to: index,
      dx: event.clientX - rect.left, dy: event.clientY - rect.top,
      left: rect.left, top: rect.top, width: rect.width, height: rect.height,
    });
  }

  function targetIndex(event) {
    const element = document.elementFromPoint(event.clientX, event.clientY);
    if (element === event.currentTarget) return drag.to;
    const tile = element?.closest('li');
    return tile?.parentElement === event.currentTarget ? Number(tile.dataset.index) : -1;
  }

  function dragOver(event) {
    if (drag?.pointerId !== event.pointerId) return;
    const index = targetIndex(event);
    setDrag({ ...drag, to: index < 0 ? drag.to : index, left: event.clientX - drag.dx, top: event.clientY - drag.dy });
  }

  function drop(event) {
    if (drag?.pointerId !== event.pointerId) return;
    const index = targetIndex(event);
    setDrag(null);
    if (sortable && index >= 0 && index !== drag.from) onMove(drag.from, index);
  }

  function handleKey(event) {
    if (drag) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.currentTarget.releasePointerCapture(drag.pointerId);
        setDrag(null);
      }
      return;
    }
    const tile = event.target;
    if (!sortable || !tile.matches('li')) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 }[event.key];
    if (!step) return;
    event.preventDefault();
    const from = Number(tile.dataset.index);
    const to = from + step;
    if (!images[to]) return;
    keyboardTile.current = tile;
    onMove(from, to);
  }

  return <section className="reference-field" aria-label="参考图" aria-busy={pending}>
    {images.length === 0 ? (
      <button type="button" className="reference-button" onClick={onAdd} disabled={pending}>
        <ImagePlus size={21} />
        <span>
          <strong>选择参考图 · 最多可选 {referenceCountLimit} 张</strong>
          <small>PNG / JPEG / WebP / GIF · 每张小于 {referenceSizeLimitMB} MB</small>
        </span>
      </button>
    ) : <>
      <div className="reference-toolbar">
        <h2 aria-live="polite">参考图 <span>{images.length} / {referenceCountLimit}</span></h2>
        <button type="button" className="quiet-button" onClick={() => onRemove(null)} disabled={pending || Boolean(drag)}>清空</button>
        <button type="button" className="quiet-button" onClick={onAdd} disabled={pending || full || Boolean(drag)}>
          <ImagePlus size={14} /> {full ? '已达上限' : '添加图片'}
        </button>
      </div>
      <ol className="reference-grid" tabIndex={-1} aria-label="参考图上传顺序"
        data-sorting={Boolean(drag)} onKeyDown={handleKey}
        onPointerMove={dragOver} onPointerUp={drop} onLostPointerCapture={() => setDrag(null)}>
        {preview.map((image, index) => (
          <li key={image.id} data-index={index} tabIndex={sortable ? 0 : undefined}
            data-drop={drag?.to === index} onPointerDown={event => beginDrag(event, index)}
            aria-describedby={sortable ? 'reference-order-hint' : undefined}
            aria-label={`图 ${index + 1} · ${image.name}`}
            title={`图 ${index + 1} · ${image.name} · ${Math.ceil(image.bytes / 1024)} KB`}>
            <img src={`${image.url}?thumbnail`} alt={image.name} draggable={false} />
            <span aria-hidden="true">{index + 1}</span>
            <IconButton icon={X} label={`移除参考图 ${index + 1} · ${image.name}`}
              onClick={() => onRemove(image.id)} disabled={pending || Boolean(drag)} />
          </li>
        ))}
      </ol>
      {images.length > 1 && <p className="field-note" id="reference-order-hint">
        {drag ? `图 ${drag.from + 1} → 图 ${drag.to + 1} · 按 Esc 取消` : '拖动缩略图或用方向键排序，按编号上传。'}
      </p>}
      {drag && <img className="reference-drag" src={`${images[drag.from].url}?thumbnail`} alt=""
        style={{ left: drag.left, top: drag.top, width: drag.width, height: drag.height }} />}
    </>}
  </section>;
}

function UpdateDialog({ update, onClose }) {
  const dialog = useRef(null);
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  async function download() {
    setOpening(true);
    try {
      await api.downloadUpdate();
      onClose();
    } catch {
      setFailed(true);
      setOpening(false);
    }
  }

  return <dialog className="update-dialog" ref={dialog} aria-labelledby="update-title" onCancel={onClose}>
    <header className="dialog-heading">
      <h2 id="update-title">发现新版本 <span>v{update.version}</span></h2>
      <IconButton icon={X} label="关闭更新提示" onClick={onClose} />
    </header>
    <p>当前使用 LumaFrame v{update.currentVersion}</p>
    {update.notes.length > 0 && <ul>
      {update.notes.map((note, index) => <li key={index}>{note}</li>)}
    </ul>}
    <p className="field-note">浏览器将从 GitHub 下载安装包。下载完成后，运行安装包即可更新。</p>
    {failed && <p className="notice" role="alert">无法打开浏览器，请复制下载地址手动打开。{update.downloadUrl}</p>}
    <div className="dialog-actions">
      <button type="button" className="quiet-button" onClick={onClose}>稍后再说</button>
      <button type="button" className="primary-button" disabled={opening} onClick={download}>
        <Download size={16} />{opening ? '正在打开浏览器' : '下载安装包'}
      </button>
    </div>
  </dialog>;
}

function ConnectionDialog({ apiEndpoint, hasKey, onClose, onSave, notify, children }) {
  const dialog = useRef(null);
  const input = useRef(null);
  const [endpoint, setEndpoint] = useState(() => apiEndpoint.replace(/\/v1$/, ''));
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
      notify('error', '连接验证失败', failure.message, 'connection');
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
        notify('error', '无法读取 API Key', failure.message);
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
        <input ref={input} value={endpoint} required spellCheck="false" autoComplete="url" inputMode="url" aria-describedby="endpoint-hint"
          placeholder="xxx.xxx" readOnly={working} onChange={event => setEndpoint(event.target.value)} />
      </Field>
      <p className="field-note" id="endpoint-hint">填写域名即可，默认使用 HTTPS，自动补全 /v1。</p>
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
      {error && <p className="notice">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="quiet-button" onClick={onClose} disabled={working}>取消</button>
        <button type="submit" className="primary-button" disabled={working}>
          {working && <LoaderCircle size={15} className="spin" />}{working ? '正在测试连接' : '测试并保存'}
        </button>
      </div>
    </form>
    {children}
  </dialog>;
}

function Canvas({ selected, results, busy, onSelect, onCopy, onOpenFolder, onReveal, onLog, logOpen, logs }) {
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
      <div className={`viewport ${selected && !fit ? 'actual-size' : ''}`} tabIndex={selected ? 0 : undefined}
        aria-label={selected ? '图片预览，可按 Ctrl+C 复制' : undefined}
        onKeyDown={event => {
          if (selected && event.ctrlKey && event.key.toLowerCase() === 'c') {
            event.preventDefault();
            onCopy(selected);
          }
        }}>
        {selected ? <img key={selected.id} className="output-image" src={selected.url} alt={selected.name}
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
      {selected && <div className="preview-tools">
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
  const [availableUpdate, setAvailableUpdate] = useState(null);
  const [customModel, setCustomModel] = useState(false);
  const [remoteModels, setRemoteModels] = useState([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelFeedback, setModelFeedback] = useState(null);
  const [references, setReferences] = useState([]);
  const [changingReferences, setChangingReferences] = useState(false);
  const { items, notify, dismiss } = useNotifications();
  const [phase, setPhase] = useState('idle');
  const [stats, setStats] = useState(emptyStats);
  const [logs, setLogs] = useState([]);
  const [logOpen, setLogOpen] = useState(false);
  const [results, setResults] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const form = useRef(null);
  const prompt = useRef(null);
  const busy = ['starting', 'running', 'stopping'].includes(phase);
  const showUpdate = availableUpdate && loaded && !connectionOpen && !historyOpen && !busy && !changingReferences;
  const done = stats.success + stats.failed;
  const selected = results.find(item => item.id === selectedId) ?? results.at(-1);
  const modelOptions = [...new Set([...builtInModels, ...remoteModels])];
  const editingModel = customModel || !modelOptions.includes(draft.model);
  const update = name => event => setDraft(value => ({ ...value, [name]: event.target.value }));
  const toggleLog = () => setLogOpen(value => !value);
  const notifications = <Notifications items={items} dismiss={dismiss} />;

  useEffect(() => {
    if (!api) {
      notify('error', '请从 LumaFrame 桌面应用打开工作台');
      return;
    }
    const unsubscribe = api.onBatch(event => {
      if (event.stats) setStats(event.stats);
      if (event.phase) setPhase(event.phase);
      if (event.reset) {
        setResults([]);
        setSelectedId(null);
      }
      if (event.result) setResults(current => [...current, event.result]);
      if (event.phase === 'finished' || event.phase === 'stopped') {
        const summary = event.stats;
        if (!summary) {
          setLogOpen(true);
          notify('error', event.log?.message || '生成意外结束', undefined, 'batch');
        } else {
          const { success, failed, skipped } = summary;
          const detail = [
            `已保存 ${success} 张`,
            failed && `失败 ${failed} 张`,
            skipped && `跳过 ${skipped} 张`,
          ].filter(Boolean).join(' · ');
          if (event.phase === 'stopped') {
            notify('warning', '生成已停止', detail, 'batch');
          } else if (failed && !success) {
            setLogOpen(true);
            notify('error', '生成失败', `${detail}。请查看运行日志。`, 'batch');
          } else if (failed) {
            notify('warning', '生成结束，部分请求失败', detail, 'batch');
          } else {
            notify('success', '生成完成', detail, 'batch');
          }
        }
      }
      if (event.log) setLogs(current => event.reset ? [event.log] : [event.log, ...current]);
    });
    api.checkForUpdate().then(setAvailableUpdate).catch(() => setAvailableUpdate(null));
    api.load().then(value => {
      setDraft(value.draft);
      setReferences(value.references);
      setDefaultOutputDir(value.defaultOutputDir);
      setHasKey(value.hasKey);
      setApiEndpoint(value.apiEndpoint);
      if (value.warning) notify('warning', value.warning);
      setLoaded(true);
    }).catch(error => notify('error', '无法读取设置', error.message));
    return unsubscribe;
  }, [notify]);

  useEffect(() => {
    function shortcut(event) {
      if (event.ctrlKey && event.key === 'Enter' && !busy && loaded && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        form.current?.requestSubmit();
      }
    }
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, [busy, loaded]);

  async function action(errorTitle, run, group) {
    try {
      await run();
    } catch (error) {
      notify('error', errorTitle, error.message, group);
    }
  }

  function copyResult(entry) {
    return action('复制图片失败', async () => {
      await copyImage(entry);
      notify('success', '图片已复制', '可在微信中按 Ctrl+V 粘贴。', 'copy');
    }, 'copy');
  }

  async function addReferences() {
    setChangingReferences(true);
    try {
      const selection = await api.chooseReferences();
      if (!selection) return;
      setReferences(selection.images);
      if (selection.skipped) {
        notify('warning', `已跳过 ${selection.skipped} 张重复参考图`, undefined, 'references');
      } else {
        notify('success', `已选 ${selection.images.length} 张参考图`, '每次生成都会按编号提交全部参考图。', 'references');
      }
    } catch (error) {
      notify('error', '无法添加参考图', error.message, 'references');
    } finally {
      setChangingReferences(false);
    }
  }

  async function removeReference(id) {
    setChangingReferences(true);
    try {
      const remaining = await api.removeReference(id);
      setReferences(remaining);
      notify('success', remaining.length ? `已移除参考图，还剩 ${remaining.length} 张` : '已清空参考图', undefined, 'references');
    } catch (error) {
      notify('error', '无法移除参考图', error.message, 'references');
    } finally {
      setChangingReferences(false);
    }
  }

  async function reorderReferences(from, to) {
    setChangingReferences(true);
    try {
      const ordered = await api.moveReference(references[from].id, references[to].id);
      setReferences(ordered);
      notify('success', `图 ${from + 1} 已移到第 ${to + 1} 位`, '提示词请使用调整后的编号。', 'references');
    } catch (error) {
      notify('error', '无法调整参考图顺序', error.message, 'references');
    } finally {
      setChangingReferences(false);
    }
  }

  async function start(event) {
    event.preventDefault();
    if (busy || changingReferences) return;
    if (!hasKey) {
      setConnectionOpen(true);
      return;
    }
    if (!draft.prompt.trim()) {
      notify('warning', '请输入提示词');
      prompt.current?.focus();
      return;
    }

    if (draft.mode === 'edit' && !references.length) {
      notify('warning', '请先选择参考图', undefined, 'references');
      return;
    }
    setPhase('starting');
    try {
      const referenceIds = draft.mode === 'edit' ? references.map(image => image.id) : [];
      await api.start(draft, referenceIds);
    } catch (error) {
      setPhase('idle');
      notify('error', '无法开始生成', error.message, 'batch');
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
      if (ids.length) {
        notify('success', `已获取 ${ids.length} 个生图模型`, undefined, 'models');
      } else {
        notify('warning', '服务未返回可用的 GPT Image 模型', '可选择内置模型或手动输入。', 'models');
        setModelFeedback({ text: '可选择内置模型或手动输入。' });
      }
    } catch (error) {
      notify('error', '无法获取模型', error.message, 'models');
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
            {draft.mode === 'edit' && <ReferenceField images={references} pending={changingReferences || busy}
              onAdd={addReferences} onRemove={removeReference} onMove={reorderReferences} />}
            <Field label="提示词"><textarea ref={prompt} value={draft.prompt} onChange={update('prompt')}
              placeholder={draft.mode === 'edit' && references.length > 1 ? '例如，保留图 1 的人物，使用图 2 的背景…' : '描述你想要的画面…'}
              rows={4} /></Field>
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
                <Select id="model-choice" aria-describedby={modelFeedback ? 'model-feedback' : undefined}
                  value={editingModel ? '' : draft.model} onChange={event => {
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
                {modelFeedback && <p id="model-feedback" className={`model-feedback${modelFeedback.error ? ' model-error' : ''}`}>
                  {modelFeedback.text}</p>}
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
                  <IconButton icon={FolderOpen} label="选择输出目录" onClick={() => action('无法选择输出目录', async () => {
                    const folder = await api.chooseFolder(draft.outputDir);
                    if (folder) setDraft(value => ({ ...value, outputDir: folder }));
                  })} /></span>
              </Field>
              <div className="folder-actions">
                <button type="button" className="quiet-button" onClick={() => action('无法保存参数', async () => {
                  await api.save(draft);
                  notify('success', '参数已保存', undefined, 'parameters');
                }, 'parameters')}><ArrowDownRight size={15} /> 保存参数</button>
                {draft.outputDir.trim() ? <button type="button" className="quiet-button"
                  onClick={() => setDraft(value => ({ ...value, outputDir: '' }))}>恢复默认</button>
                  : <p className="field-note">默认保存在 output 文件夹</p>}
              </div>
            </section>
          </fieldset>
          <div className="compose-actions">
            <button type="submit" className="primary-button generate-button" disabled={busy || !loaded || changingReferences}>
              {busy ? <LoaderCircle className="spin" size={18} /> : <Sparkles size={18} />}
              {busy ? phaseLabels[phase] : '开始生成'}
              {!busy && <kbd>Ctrl ↵</kbd>}
            </button>
            {busy && <button type="button" className="quiet-button stop-button" disabled={phase !== 'running'}
              onClick={() => action('无法停止队列', () => api.stop())}><Square size={13} /> 停止队列</button>}
          </div>
        </form>
      </aside>
      <Canvas selected={selected} results={results} busy={busy} onSelect={setSelectedId}
        onCopy={copyResult}
        onOpenFolder={() => action('无法打开输出目录', () => api.openFolder(draft.outputDir))}
        onReveal={id => action('无法定位图片', () => api.revealImage(id))} onLog={toggleLog} logOpen={logOpen} logs={logs} />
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
    {!connectionOpen && !historyOpen && notifications}
    {showUpdate && <UpdateDialog update={availableUpdate} onClose={() => setAvailableUpdate(null)} />}
    {connectionOpen && <ConnectionDialog apiEndpoint={apiEndpoint} hasKey={hasKey} notify={notify} onClose={() => setConnectionOpen(false)}
      onSave={async (endpoint, key) => {
        const value = await api.connect(endpoint, key);
        setHasKey(value.hasKey);
        setApiEndpoint(value.apiEndpoint);
        setRemoteModels(value.models);
        setModelFeedback(null);
        notify('success', '连接设置已保存', 'API 连接验证通过。', 'connection');
      }}>{notifications}</ConnectionDialog>}
    {historyOpen && <HistoryDialog onClose={() => setHistoryOpen(false)} onCopy={copyResult} notify={notify}
      onRemoved={ids => {
        setResults(items => items.filter(item => !ids.has(item.id)));
        setSelectedId(id => ids.has(id) ? null : id);
      }}>{notifications}</HistoryDialog>}
  </div>;
}

createRoot(document.getElementById('root')).render(<App />);
