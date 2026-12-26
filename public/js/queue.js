import { $, h, icon, setIcon, setText, setAttr, S, on, prefs, setPref, iconButton, button, segmented, avatar, keyed, flip, menu, confirmSheet, nameOf, clock, ago, plural } from './core.js'
import { command } from './net.js'

const URL_RE = /https:\/\/\S+/
const hostOf = link => { try { return new URL(link).hostname.replace(/^www\./, '') } catch { return '' } }

function songMenu(anchor, s) {
  const mine = s.uid === S.id
  menu(anchor, [
    S.host && !s.done && s.state !== 'now' && { icon: 'play', label: 'Играет сейчас', run: () => command('now', { seq: s.seq }) },
    S.host && !s.done && s.state !== 'now' && { icon: 'next', label: s.state === 'next' ? 'Снять отметку «Следующий»' : 'Сделать следующим', run: () => command('next', { seq: s.seq }) },
    S.host && !s.done && { icon: 'check', label: 'Сыграно', run: () => command('done', { seq: s.seq }) },
    S.host && !!s.done && { icon: 'undo', label: 'Вернуть в очередь', run: () => command('requeue', { seq: s.seq }) },
    { icon: 'copy', label: 'Копировать название', run: () => navigator.clipboard?.writeText(s.text).catch(() => {}) },
    s.link && { icon: 'external', label: 'Открыть ' + hostOf(s.link), run: () => open(s.link, '_blank', 'noopener,noreferrer') },
    { icon: 'search', label: 'Найти в Яндекс Музыке', run: () => open('https://music.yandex.ru/search?text=' + encodeURIComponent(s.text), '_blank', 'noopener,noreferrer') },
    (mine || S.host) && '-',
    (mine || S.host) && { icon: 'trash', label: 'Убрать заявку', danger: true, run: () => command('unsong', { seq: s.seq }) }
  ].filter(Boolean))
}

export function queueView() {
  const text = h('input', { class: 'field', placeholder: 'Артист и трек', 'aria-label': 'Артист и трек', maxlength: '120', required: true, autocomplete: 'off' })
  const link = h('input', { class: 'field', type: 'url', placeholder: 'Ссылка, если есть', 'aria-label': 'Ссылка на трек', maxlength: '400', pattern: 'https://.*', title: 'Ссылка начинается с https://', autocomplete: 'off' })
  // A pasted share text such as "Track — Artist https://…" is split between the two fields.
  text.oninput = () => { const m = text.value.match(URL_RE); if (m) { link.value = m[0]; text.value = text.value.replace(m[0], '').trim() } }
  const form = h('form', { class: 'panel qform', onsubmit: e => { e.preventDefault(); if (text.value.trim() && command('song', { text: text.value.trim(), link: link.value.trim() })) { form.reset(); text.focus() } } }, text, link, h('button', { class: 'btn primary', type: 'submit' }, icon('plus', 18), h('span', null, 'Предложить')))
  const list = h('div', { class: 'qlist' }), past = h('div', { class: 'qlist past' }), count = h('h2')
  const empty = h('div', { class: 'empty' }, icon('queue', 30), h('h3', null, 'Что послушаем?'), h('p', { class: 'muted' }, 'Предложите первый трек. Остальные проголосуют, а ведущий включит его в Яндекс Музыке.'))
  const clear = button('Очистить', async () => { if (await confirmSheet('Очистить историю?', 'Список сыгранных треков исчезнет у всех.', 'Очистить')) command('clearHistory') }, { cls: 'small soft' })
  const history = h('section', { class: 'panel pad qpast' }, h('div', { class: 'panel-head' }, h('h3', { class: 'grow' }, 'Уже играло'), clear), past)
  const make = s => {
    const get = () => S.songs.find(x => x.seq === s.seq) || s
    const el = h('article', { class: 'song' },
      h('button', { class: 'vote', onclick: () => command('vote', { seq: s.seq, value: !S.votes.has(s.seq) }) }, icon('heart', 18), h('em')),
      h('div', { class: 'grow' }, h('b', { class: 'ell' }), h('div', { class: 'song-sub' }, avatar(s.uid, 18, s.name), h('small', { class: 'ell' }), s.link && h('a', { href: s.link, target: '_blank', rel: 'noopener noreferrer nofollow' }, hostOf(s.link)))),
      h('span', { class: 'badge' }), h('span', { class: 'song-act' }), iconButton('more', 'Действия с заявкой', e => songMenu(e.currentTarget, get()), 'tiny'))
    el.oncontextmenu = e => { e.preventDefault(); songMenu({ x: e.clientX, y: e.clientY }, get()) }
    return el
  }
  const patch = (el, s) => {
    const mine = S.votes.has(s.seq), vote = $('.vote', el), badge = $('.badge', el)
    setText($('b', el), s.text); setText($('small', el), nameOf(s.uid, s.name) + (s.done && s.stamp ? ' · сыграно ' + ago(s.stamp) : ''))
    setText($('em', vote), s.score); setAttr(vote, 'aria-pressed', mine); setAttr(vote, 'aria-label', (mine ? 'Снять голос: ' : 'Голосовать: ') + s.text); vote.disabled = !!s.done
    el.className = 'song ' + (s.done ? 'done' : s.state || '')
    badge.hidden = !s.state || !!s.done; setText(badge, s.state === 'now' ? 'Играет сейчас' : 'Следующий')
    const k = [S.host, s.state, s.done].join(), act = $('.song-act', el)
    if (el.dataset.k !== k) {
      el.dataset.k = k
      act.replaceChildren(...(!S.host || s.done ? [] : [s.state === 'now' ? button('Сыграно', () => command('done', { seq: s.seq }), { icon: 'check', cls: 'small' }) : button('Играет сейчас', () => command('now', { seq: s.seq }), { icon: 'play', cls: 'small soft' })]))
    }
  }
  const draw = () => {
    const rank = s => s.state === 'now' ? 0 : s.state === 'next' ? 1 : 2
    const pending = S.songs.filter(s => !s.done).sort((a, b) => rank(a) - rank(b) || (prefs.sort === 'votes' ? b.score - a.score : 0) || a.seq - b.seq), done = S.songs.filter(s => s.done)
    setText(count, pending.length ? pending.length + ' ' + plural(pending.length, 'заявка', 'заявки', 'заявок') : 'Заявок пока нет')
    flip(list, () => keyed(list, pending, s => s.seq, make, patch)); keyed(past, done, s => s.seq, make, patch)
    empty.hidden = pending.length > 0; history.hidden = !done.length; clear.hidden = !S.host
  }
  on('songs state profiles', draw); on('pref', k => { if (k === 'sort') draw() }); draw()
  return h('section', { class: 'view queue', data: { view: 'queue' } },
    h('div', { class: 'room-head' }, h('div', { class: 'grow' }, count, h('span', { class: 'muted small' }, 'Треки включает ведущий вручную в Яндекс Музыке. Volna хранит заявки и голоса, но не управляет плеером.')), segmented([['votes', 'По голосам'], ['time', 'По времени']], prefs.sort, v => setPref('sort', v), 'Сортировка')),
    form, list, empty, history)
}
