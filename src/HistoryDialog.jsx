import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Copy, History, Image, Trash2, X } from 'lucide-react';

const dateKey = new Intl.DateTimeFormat('sv-SE');
const displayTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

export function HistoryDialog({ onClose, onRemoved, onCopy, notify, children }) {
  const dialog = useRef(null);
  const [entries, setEntries] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [currentId, setCurrentId] = useState(null);
  const [checked, setChecked] = useState(new Set());
  const [pending, setPending] = useState([]);
  const [deleting, setDeleting] = useState(false);
  const [loadError, setLoadError] = useState('');
  const invalidRange = start && end && start > end;
  const visible = invalidRange ? [] : entries.filter(entry => {
    const day = dateKey.format(entry.createdAt);
    return (!start || day >= start) && (!end || day <= end);
  });
  const current = visible.find(entry => entry.id === currentId) ?? visible[0];
  const selected = visible.filter(entry => checked.has(entry.id)).map(entry => entry.id);

  useEffect(() => {
    const returnFocus = document.activeElement;
    const element = dialog.current;
    element.showModal();
    window.studio.listHistory().then(setEntries).catch(error => {
      setLoadError(error.message);
      notify('error', '无法读取生成历史', error.message);
    })
      .finally(() => setLoaded(true));
    return () => {
      element.close();
      returnFocus?.focus();
    };
  }, [notify]);

  function setDate(setter, value) {
    setter(value);
    setChecked(new Set());
    setPending([]);
  }

  async function remove() {
    setDeleting(true);
    try {
      const { removed, failed } = await window.studio.deleteHistory(pending);
      const removedIds = new Set(removed);
      setEntries(list => list.filter(entry => !removedIds.has(entry.id)));
      setChecked(ids => new Set([...ids].filter(id => !removedIds.has(id))));
      onRemoved(removedIds);
      if (failed.length) {
        notify('warning', removed.length ? '部分图片未能删除' : '图片未能删除',
          `已删除 ${removed.length} 张，${failed.length} 张无法移到回收站。请检查文件权限。`, 'delete');
      } else {
        notify('success', `已删除 ${removed.length} 张图片`, '图片已移到回收站。', 'delete');
      }
      setPending([]);
    } catch (error) {
      notify('error', '无法删除图片', error.message, 'delete');
    } finally {
      setDeleting(false);
    }
  }

  return <dialog ref={dialog} className="history-dialog" aria-labelledby="history-heading" onCancel={event => {
    event.preventDefault();
    if (deleting) return;
    if (pending.length) setPending([]);
    else onClose();
  }} onKeyDown={event => {
    if (event.ctrlKey && event.key.toLowerCase() === 'c' && current
      && !event.target.matches('input[type="date"]') && !window.getSelection()?.toString()) {
      event.preventDefault();
      void onCopy(current);
    }
  }}>
    <header className="dialog-heading">
      <h2 id="history-heading"><History size={19} /> 生成历史</h2>
      <button type="button" className="icon-button" aria-label="关闭历史" onClick={onClose} disabled={deleting}><X size={16} /></button>
    </header>
    <div className="history-filters">
      <label className="field">开始日期<input type="date" value={start} disabled={deleting} onChange={event => setDate(setStart, event.target.value)} /></label>
      <label className="field">结束日期<input type="date" value={end} disabled={deleting} onChange={event => setDate(setEnd, event.target.value)} /></label>
      {(start || end) && <button type="button" className="quiet-button" disabled={deleting}
        onClick={() => { setDate(setStart, ''); setEnd(''); }}>清除日期</button>}
    </div>
    <div className="history-layout">
      <section className="history-list" aria-label="历史记录">
        <div className="history-selection">
          <label><input type="checkbox" checked={visible.length > 0 && selected.length === visible.length}
            ref={node => { if (node) node.indeterminate = selected.length > 0 && selected.length < visible.length; }}
            disabled={!visible.length || deleting} onChange={event => setChecked(new Set(event.target.checked ? visible.map(entry => entry.id) : []))} /> 全选</label>
          <span>{selected.length ? `已选 ${selected.length} 张` : `${visible.length} 张图片`}</span>
          <button type="button" className="quiet-button" disabled={!selected.length || deleting}
            onClick={() => setPending(selected)}><Trash2 size={14} /> 批量删除</button>
        </div>
        <div className="history-rows">
          {visible.map(entry => <div className="history-row" key={entry.id}>
            <input type="checkbox" aria-label={`选择 ${entry.name}`} checked={checked.has(entry.id)}
              disabled={deleting} onChange={event => {
                const next = new Set(checked);
                if (event.target.checked) next.add(entry.id);
                else next.delete(entry.id);
                setChecked(next);
              }} />
            <button type="button" aria-pressed={entry.id === current?.id} className="history-entry" onClick={() => setCurrentId(entry.id)}>
              <img src={`${entry.url}?thumbnail`} loading="lazy" alt="" />
              <span><strong>{entry.prompt || entry.name}</strong><small>{displayTime.format(entry.createdAt)}</small></span>
            </button>
          </div>)}
          {!visible.length && <p className="history-empty">{loadError || (invalidRange
            ? '开始日期须早于或等于结束日期' : loaded ? '此日期范围暂无记录' : '正在读取历史')}</p>}
        </div>
      </section>
      <section className="history-preview" aria-label="历史图片预览">
        {current ? <>
          <div className="history-image"><img key={current.id} src={current.url} alt={current.name} /></div>
          <p className="history-caption">{current.model} · {current.format.toUpperCase()} · {Math.max(1, Math.round(current.bytes / 1024))} KB</p>
          <div className="history-actions">
            <button type="button" className="quiet-button" onClick={() => onCopy(current)}><Copy size={15} /> 复制图片</button>
            <button type="button" className="icon-button" aria-label="在资源管理器中显示" title="在资源管理器中显示"
              onClick={() => window.studio.revealImage(current.id).catch(error => {
                notify('error', '无法定位图片', error.message);
              })}><ArrowUpRight size={16} /></button>
            <button type="button" className="quiet-button history-delete" disabled={deleting}
              onClick={() => setPending([current.id])}><Trash2 size={15} /> 删除图片</button>
          </div>
        </> : <div className="history-empty"><Image size={22} /> 选择记录预览图片</div>}
      </section>
    </div>
    {pending.length > 0 && <div className="history-confirm" role="group" aria-label="确认删除">
      <p>将 {pending.length} 张图片移到回收站，并移除对应的历史记录。</p>
      <button type="button" className="quiet-button" disabled={deleting} onClick={() => setPending([])}>取消</button>
      <button type="button" className="quiet-button history-delete" disabled={deleting} onClick={remove}>
        {deleting ? '正在删除' : '确认删除'}
      </button>
    </div>}
    {children}
  </dialog>;
}
