// Text splitting, SRT parsing/serialization, and Fish Audio ID extraction

export const EMOTION_TAGS = [
  { tag: '[laughing]', label: '轻笑', group: 'emotion' },
  { tag: '[whispering]', label: '轻声', group: 'tone' },
  { tag: '[soft tone]', label: '温柔', group: 'tone' },
  { tag: '[sigh]', label: '叹气', group: 'emotion' },
  { tag: '[chuckle]', label: '窃笑', group: 'emotion' },
  { tag: '[excited]', label: '兴奋', group: 'emotion' },
  { tag: '[curious]', label: '好奇', group: 'emotion' },
];

export function extractVoiceId(raw) {
  const s = String(raw || '').trim();
  const urlMatch = s.match(/\/m\/([a-fA-F0-9]{16,64})/);
  if (urlMatch) return urlMatch[1];
  const hexMatch = s.match(/\b([a-fA-F0-9]{24,64})\b/);
  if (hexMatch) return hexMatch[1];
  return s;
}

export function sanitizeSlug(name) {
  const s = String(name || 'fishdub_project')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 48);
  return s || 'fishdub_project';
}

export function visibleCharCount(text) {
  return String(text || '').replace(/\[[^\]]+\]/g, '').trim().length;
}

/**
 * Splits long scripts into 80~150 character dubbing cards at natural punctuation boundaries.
 */
export function smartSplitText(raw, minLen = 75, maxLen = 145) {
  const cleaned = String(raw || '').replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];
  const paragraphs = cleaned.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const out = [];

  for (const para of paragraphs) {
    if (visibleCharCount(para) <= maxLen) {
      out.push(para);
      continue;
    }
    const sentences = para.match(/[^。！？!?；;…]+[。！？!?；;…]*/g) || [para];
    let buf = '';
    for (const sent of sentences) {
      const s = sent.trim();
      if (!s) continue;
      if (!buf) {
        buf = s;
      } else if (visibleCharCount(buf + s) <= maxLen) {
        buf += s;
      } else {
        out.push(buf);
        buf = s;
      }
      if (visibleCharCount(buf) >= minLen && visibleCharCount(buf) >= maxLen - 25) {
        out.push(buf);
        buf = '';
      }
    }
    if (buf) out.push(buf);
  }
  return out.map((t) => t.trim()).filter(Boolean);
}

export function splitByLine(raw) {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function parseSrt(raw) {
  const blocks = String(raw || '').replace(/\r\n/g, '\n').trim().split(/\n{2,}/);
  const segs = [];
  for (const blk of blocks) {
    const lines = blk.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) continue;
    const tcIdx = lines.findIndex((l) => l.includes('-->'));
    if (tcIdx === -1) continue;
    const timecode = lines[tcIdx];
    const text = lines.slice(tcIdx + 1).join(' ').trim();
    if (text) segs.push({ timecode, text });
  }
  return segs;
}

export function buildClipFilename(index, text, ext = 'mp3') {
  const num = String(index + 1).padStart(3, '0');
  const snippet = String(text || '')
    .replace(/\[[^\]]+\]/g, '')
    .replace(/[\\/:*?"<>|\s，。！？、；：“”‘’（）().,!?]+/g, '')
    .slice(0, 14);
  return `${num}${snippet ? '_' + snippet : ''}.${ext}`;
}
