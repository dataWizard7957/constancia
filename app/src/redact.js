// Finds details in a story that could identify the reporter: emails, phone numbers,
// ID numbers (Chilean RUT, US SSN) and names after "me llamo / my name is ...".
// Runs on the phone only. Nothing is hidden unless the reporter taps "Hide".
// It is a helper, not a guarantee: it can miss things, and the reporter decides.

const EMAIL = /[^\s@<>()[\]{},;:"'¿?¡!]+@[^\s@<>()[\]{},;:"'¿?¡!]+\.[A-Za-z]{2,}/g;
const RUT = /(?<![\w.])\d{1,2}\.?\d{3}\.?\d{3}-[\dkK](?![\w])/g;
const SSN = /(?<![\w-])\d{3}-\d{2}-\d{4}(?![\w-])/g;
const PHONE = /(?<![\w.+-])\+?\(?\d[\d\s().-]{6,}\d(?![\w])/g;
const DATE_LIKE = /^\d{4}-\d{2}-\d{2}$|^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/;
const NAME_WORD = "[A-ZÁÉÍÓÚÑÜ][a-záéíóúñü'’-]+";
const NAME = new RegExp(
  `(?:\\b[Mm]e llamo|\\b[Mm]i nombre es|\\b[Ss]oy|\\b[Mm]y name is|\\bI am|\\bI['’]m|\\b[Nn]ombre:|\\b[Nn]ame:)\\s+` +
  `(${NAME_WORD}(?:\\s+(?:de\\s+|del\\s+|de la\\s+)?${NAME_WORD}){0,3})`, 'gu');

function digits(s) {
  return s.replace(/\D/g, '').length;
}

/** Returns [{ kind: 'email'|'phone'|'id'|'name', start, end, text }], sorted, not overlapping. */
export function findPersonal(text) {
  const s = String(text || '');
  const found = [];
  const add = (kind, start, str) => {
    const end = start + str.length;
    if (found.some((f) => start < f.end && end > f.start)) return; // earlier kinds win
    found.push({ kind, start, end, text: str });
  };
  for (const m of s.matchAll(EMAIL)) add('email', m.index, m[0]);
  for (const m of s.matchAll(RUT)) add('id', m.index, m[0]);
  for (const m of s.matchAll(SSN)) add('id', m.index, m[0]);
  for (const m of s.matchAll(PHONE)) {
    const str = m[0].trim();
    const n = digits(str);
    if (n >= 8 && n <= 15 && !DATE_LIKE.test(str)) add('phone', m.index, str);
  }
  for (const m of s.matchAll(NAME)) add('name', m.index + m[0].length - m[1].length, m[1]);
  return found.sort((a, b) => a.start - b.start);
}

/** Replaces every occurrence of each detail with the mark, e.g. "[hidden]". */
export function hideDetails(text, details, mark) {
  let s = String(text || '');
  for (const d of [...details].sort((a, b) => b.length - a.length)) {
    if (d) s = s.split(d).join(mark);
  }
  return s;
}
