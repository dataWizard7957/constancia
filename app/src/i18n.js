// All UI text comes from locale files. t('key', {var}) fills {var} placeholders.
let strings = {};
let fallback = {};
export let lang = 'en-US';

async function fetchLocale(code) {
  const res = await fetch(`./src/locales/${code}.json`);
  return res.json();
}

export async function setLang(code) {
  if (!Object.keys(fallback).length) fallback = await fetchLocale('en-US');
  strings = code === 'en-US' ? fallback : await fetchLocale(code);
  lang = code;
  document.documentElement.lang = code;
}

export function t(key, vars = {}) {
  const s = strings[key] ?? fallback[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? vars[k] : `{${k}}`));
}

export function fmtDateTime(iso) {
  return new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

export function fmtDate(isoDate) {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat(lang, { dateStyle: 'medium' }).format(new Date(y, m - 1, d));
}
