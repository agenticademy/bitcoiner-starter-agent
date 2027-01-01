// SPDX-License-Identifier: GPL-3.0-or-later
// Text to the sounds Kokoro was trained on. eSpeak NG gives the International Phonetic Alphabet; Kokoro's
// alphabet writes some pairs as one letter, and its English comes from another dictionary (misaki), so a
// few sounds are renamed. A sound outside the alphabet is dropped.
export const LANGUAGES = { en: "en-us", es: "es-419", fr: "fr", pt: "pt-br" };

const PAIRS = [["dʒ", "ʤ"], ["tʃ", "ʧ"], ["ts", "ʦ"], ["dz", "ʣ"], ["aɪ", "I"], ["aʊ", "W"], ["eɪ", "A"], ["oʊ", "O"], ["əʊ", "Q"], ["ɔɪ", "Y"]];
const ENGLISH = [["ʔˌn\u0329", "tn"], ["ʔn", "tn"], ["n\u0329", "ᵊn"], ["l\u0329", "ᵊl"], ["ʲO", "jO"], ["ʲ", ""], ["ɜːɹ", "ɜɹ"], ["ɜː", "ɜɹ"], ["ɪə", "iə"], ["ɚ", "əɹ"], ["ɐ", "ə"], ["r", "ɹ"], ["x", "k"], ["ç", "k"], ["ɬ", "l"], ["ʔ", "t"], ["ɾ", "T"], ["o", "ɔ"], ["ː", ""]];

/** `ipa` has a "_" between sounds, so that two sounds that only meet are not taken for a pair. */
export function toKokoro(ipa, language) {
  let out = ipa.normalize("NFD").replace(/c\u0327/g, "ç").replace(/[\u0361\u035c]/g, "").replace(/\([a-z-]+\)/g, "");
  for (const [a, b] of PAIRS) out = out.replaceAll(a, b);
  out = out.replace(/[_-]/g, "");
  if (language === "en") for (const [a, b] of ENGLISH) out = out.replaceAll(a, b);
  if (language === "en") out = out.replace(/əl(?=[^a-zæɑɔəɛɜɪʊʌˈˌAIOQWY]|$)/g, "ᵊl").replace(/ɹɹ/g, "ɹ");
  return out.replace(/\s+/g, " ").trim();
}

/** Punctuation makes the pauses and the melody, and eSpeak swallows it: only what is between goes to eSpeak. */
export function phonemes(text, language, say) {
  const parts = text.replace(/[‘’]/g, "'").replace(/[«»„“”]/g, '"').replace(/[–—]/g, " — ").replace(/\.{3}/g, "…").split(/(\s*(?:[;:!?¡¿—…"()]|[.,](?!\d))+\s*)/);
  return parts.map((p, i) => (i % 2 ? p.replace(/[¡¿]/g, "") : p.trim() ? toKokoro(say(p), language) : "")).join("").replace(/\s+/g, " ").trim();
}
