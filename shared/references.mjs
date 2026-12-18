export function moveReference(images, sourceId, targetId) {
  const from = images.findIndex(image => image.id === sourceId);
  const to = images.findIndex(image => image.id === targetId);
  if (from < 0 || to < 0) throw new Error('参考图列表已变化，请重新调整顺序');
  if (from === to) return images;

  const ordered = images.slice();
  ordered.splice(from, 1);
  ordered.splice(to, 0, images[from]);
  return ordered;
}
