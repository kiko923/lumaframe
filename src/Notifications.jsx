import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CircleAlert, CircleCheck, TriangleAlert, X } from 'lucide-react';

const icons = { success: CircleCheck, warning: TriangleAlert, error: CircleAlert };
const durations = { success: 5000, warning: 8000 };

export function useNotifications() {
  const [items, setItems] = useState([]);
  const sequence = useRef(0);

  const notify = useCallback((tone, title, detail, group = title) => {
    const item = { id: ++sequence.current, tone, title, detail, group };
    setItems(current => [...current.filter(entry => entry.group !== group).slice(-2), item]);
  }, []);

  const dismiss = useCallback(id => {
    setItems(current => current.filter(item => item.id !== id));
  }, []);

  return { items, notify, dismiss };
}

function Toast({ item, dismiss }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const { id, tone, title, detail } = item;
  const Icon = icons[tone];
  const duration = durations[tone];

  useEffect(() => {
    if (!duration || hovered || focused) return;
    const timer = setTimeout(() => dismiss(id), duration);
    return () => clearTimeout(timer);
  }, [dismiss, duration, focused, hovered, id]);

  return <article className="toast" data-tone={tone}
    onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
    onFocus={() => setFocused(true)} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
    }}>
    <Icon className="toast-icon" size={20} aria-hidden="true" />
    <div className="toast-copy">
      <p className="toast-title">{title}</p>
      {detail && <p className="toast-detail">{detail}</p>}
    </div>
    <button type="button" className="icon-button toast-close" aria-label={`关闭提示：${title}`}
      title="关闭提示" onClick={() => dismiss(id)}><X size={15} aria-hidden="true" /></button>
  </article>;
}

export function Notifications({ items, dismiss }) {
  const [announcement, setAnnouncement] = useState(null);
  const newest = items.at(-1);
  const lastAnnounced = useRef(0);
  useEffect(() => {
    if (newest && newest.id > lastAnnounced.current) {
      lastAnnounced.current = newest.id;
      setAnnouncement(newest);
    }
  }, [newest]);

  return <div className="notifications">
    <div className="notification-announcement" role="status" aria-atomic="true">
      {announcement && <span key={announcement.id}>{announcement.title}。{announcement.detail}</span>}
    </div>
    {items.map(item => <Toast key={item.id} item={item} dismiss={dismiss} />)}
  </div>;
}
