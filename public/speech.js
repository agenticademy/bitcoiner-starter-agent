// From an answer on the screen to words for a voice. Nothing here touches the page.
const MAX = 900; // characters read aloud from one answer: the rest is on the screen

/** What the agent wrote, as someone would say it. */
export function spoken(markdown) {
  const t = markdown.replace(/```[\s\S]*?```/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, '').replace(/^\s*(?:[-*]|#+|\d+\.)\s+/gm, '').replace(/[*_`#>|]/g, '').replace(/([^\s.!?:。])[ \t]*\n+/g, '$1. ').replace(/\s+/g, ' ').trim();
  if (t.length <= MAX) return t;
  const cut = t.slice(0, MAX), end = Math.max(...['. ', '! ', '? ', '。'].map((s) => cut.lastIndexOf(s)));
  return end > 200 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '');
}
const COMMON = { en: /\b(the|is|are|and|your|you|of|to|it)\b/gi, es: /\b(el|los|las|es|y|tu|que|una|para|con)\b/gi, fr: /\b(le|les|est|et|votre|vous|une|pour|avec|des)\b/gi, de: /\b(der|die|das|ist|und|dein|du|ein|mit|nicht)\b/gi, pt: /\b(os|as|é|e|seu|você|uma|para|com|não)\b/gi };
/** The agent may answer in another language than the visitor's, and a voice reads only its own well. */
export function languageOf(t, fallback = 'en') {
  if (/[\u3040-\u30ff]/.test(t)) return 'ja';
  const [best, n] = Object.entries(COMMON).map(([l, re]) => [l, (t.match(re) || []).length]).sort((a, b) => b[1] - a[1])[0];
  return n > 0 ? best : fallback;
}

const LONGEST = 280; // letters the robot voice takes at once
/** One by one, so that the voice starts before the whole answer is ready. A very long one is cut at a comma or a space. */
export function sentences(text) {
  return text.split(/(?<=[.!?…]["')\]]*)\s+|(?<=[。！？])/).map((s) => s.trim()).filter(Boolean).flatMap((s) => {
    const out = [];
    while (s.length > LONGEST) {
      const piece = s.slice(0, LONGEST), comma = Math.max(piece.lastIndexOf(', '), piece.lastIndexOf('; ')), space = piece.lastIndexOf(' '), cut = comma > 80 ? comma + 1 : space > 80 ? space : LONGEST;
      out.push(s.slice(0, cut).trim()); s = s.slice(cut).trim();
    }
    return s ? [...out, s] : out;
  });
}
