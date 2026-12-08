export const builtInModels = [
  'gpt-image-2.6-sunburst',
  'gpt-image-2.6-flare',
  'gpt-image-2.5-sunburst',
  'gpt-image-2.5-flare',
];

export const sizes = [
  ['1024x1024', '1K 方图 · 1:1'],
  ['2048x2048', '2K 方图 · 1:1'],
  ['1792x1008', '1K 横图 · 16:9'],
  ['2048x1152', '2K 横图 · 16:9'],
  ['2560x1440', '2.5K 横图 · 16:9'],
  ['3072x1728', '3K 横图 · 16:9'],
  ['3840x2160', '4K 横图 · 16:9'],
  ['1008x1792', '1K 竖图 · 9:16'],
  ['1152x2048', '2K 竖图 · 9:16'],
  ['2160x3840', '4K 竖图 · 9:16'],
  ['1536x1024', '1K 横图 · 3:2'],
  ['1024x1536', '1K 竖图 · 2:3'],
  ['auto', '由模型自动选择'],
];

export const qualities = { auto: '自动', low: '低', medium: '中', high: '高' };
export const formats = ['png', 'jpeg', 'webp'];

export function defaults(outputDir) {
  return {
    model: builtInModels[0],
    mode: 'generate',
    prompt: '一只西瓜在跳舞',
    size: '3840x2160',
    customSize: '',
    quality: 'auto',
    format: 'png',
    compression: '100',
    count: '1',
    concurrency: '1',
    partialImages: '0',
    outputDir,
  };
}

export function readDraft(input, initial) {
  return Object.fromEntries(Object.entries(initial).map(([key, fallback]) => [
    key, typeof input?.[key] === 'string' ? input[key] : fallback,
  ]));
}

function integer(value, min, max, label) {
  const parsed = Number(value);
  if (!/^\d+$/.test(value.trim()) || !Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${label}须为 ${min}–${max} 的整数`);
  }
  return parsed;
}

export function validateJob(draft) {
  const prompt = draft.prompt.trim();
  const model = draft.model.trim();
  const outputDir = draft.outputDir.trim();
  const size = (draft.customSize.trim() || draft.size).toLowerCase().replace('×', 'x');
  if (!prompt) throw new Error('请输入提示词');
  if (!model) throw new Error('请输入模型名称');
  if (!outputDir) throw new Error('请选择输出目录');
  if (size !== 'auto' && !validSize(size)) {
    throw new Error('请使用如 1536x1024 的尺寸，宽高为 16 的倍数，比例不超过 3:1');
  }
  if (!Object.hasOwn(qualities, draft.quality) || !formats.includes(draft.format)) {
    throw new Error('请选择支持的质量与格式');
  }
  return {
    ...draft, prompt, model, outputDir, size,
    count: integer(draft.count, 1, 1000, '请求数'),
    concurrency: integer(draft.concurrency, 1, 50, '并发数'),
    partialImages: integer(draft.partialImages ?? '0', 0, 3, '预览张数'),
    compression: draft.format === 'png' ? 100 : integer(draft.compression, 0, 100, '压缩质量'),
  };
}

function validSize(size) {
  if (!/^\d+x\d+$/.test(size)) return false;
  const [width, height] = size.split('x').map(Number);
  return [width, height].every(value => Number.isSafeInteger(value) && value > 0 && value % 16 === 0)
    && Math.max(width, height) / Math.min(width, height) <= 3;
}
