// Router and shell: header (language switch, large text), reporter or advocate view, footer.
import { h } from './dom.js';
import { lang, setLang, t } from './i18n.js';
import { afterRender, initReporter, renderReporter } from './reporter.js';
import { initAdvocate, renderAdvocate } from './advocate.js';

const root = document.getElementById('app');
const isAdvocate = () => location.hash.startsWith('#/advocate');

function header() {
  const large = document.documentElement.classList.contains('large');
  return h('header', { class: 'topbar' },
    h('div', { class: 'lang', role: 'group', 'aria-label': t('language') },
      [['en-US', 'English'], ['es-CL', 'Español']].map(([code, name]) => h('button', {
        class: 'small' + (lang === code ? ' active' : ''), 'aria-pressed': String(lang === code), id: 'lang-' + code,
        onclick: async () => { localStorage.setItem('lang', code); await setLang(code); render(); },
      }, name))),
    h('button', { class: 'small', id: 'large-text', 'aria-pressed': String(large), onclick: () => {
      document.documentElement.classList.toggle('large');
      localStorage.setItem('large_text', document.documentElement.classList.contains('large') ? '1' : '');
      render();
    } }, t('large_text')));
}

function footer() {
  return h('footer', {},
    h('p', {}, t('prototype_footer')),
    isAdvocate() ? h('a', { href: '#/' }, t('to_reporter')) : h('a', { href: '#/advocate' }, t('to_advocate')));
}

function render() {
  document.title = t('app_name');
  root.replaceChildren(header(), isAdvocate() ? renderAdvocate() : renderReporter(), footer());
  if (!isAdvocate()) afterRender();
}

async function start() {
  if (localStorage.getItem('large_text')) document.documentElement.classList.add('large');
  const saved = localStorage.getItem('lang');
  const guess = saved || (navigator.language?.toLowerCase().startsWith('es') ? 'es-CL' : 'en-US');
  await setLang(guess === 'es-CL' ? 'es-CL' : 'en-US');
  await initReporter(render);
  await initAdvocate(render);
  window.addEventListener('hashchange', render);
  render();
  if ('serviceWorker' in navigator && !navigator.webdriver) navigator.serviceWorker.register('./sw.js');
}

start();
