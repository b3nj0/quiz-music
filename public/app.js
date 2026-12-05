import * as sp from './spotify.js';
import * as images from './images.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const num = (v, fallback) => (Number.isFinite(+v) && v !== '' ? +v : fallback);
const newId = (prefix) => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const fmtTime = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '');

const TYPE_LABEL = { music: '🎵 Music', pictures: '🖼 Pictures', text: '📝 Title only' };

// ---------------- state ----------------
//
// rounds: an ordered list. Every round has { id, type, name }, plus:
//   music:    playlistId, playlistName, defaultStart, defaultClip, stopAtClipEnd,
//             tracks: [{ uri, title, artist, art, durationMs, start, clip, revealed }]
//   pictures: images: [{ id, name, answer }]   (image files live in IndexedDB, see images.js)
//   text:     note (optional line shown under the title)

const STATE_KEY = 'quiz.state';
const DEFAULT_TITLE = 'Family Quiz';
const defaults = () => ({
  title: DEFAULT_TITLE,
  teams: ['Team 1', 'Team 2', 'Team 3', 'Team 4', 'Team 5'],
  rounds: [],
  pictureRevealed: {}, // image id -> true
  pictureIndex: {}, // round id -> current picture index
  pictureGrid: {}, // round id -> showing overview grid
  scores: {}, // round id (or 'bonus') -> { teamIndex: points }
  showNames: false,
  leaderboard: false,
  view: 'setup',
});
let state = { ...defaults(), ...JSON.parse(localStorage.getItem(STATE_KEY) || '{}') };
// Older saves kept music rounds in their own list.
if (state.musicRounds) {
  state.rounds = [...state.musicRounds.map((r) => ({ ...r, type: 'music' })), ...state.rounds];
  delete state.musicRounds;
}
const save = () => localStorage.setItem(STATE_KEY, JSON.stringify(state));

const getRound = (id) => state.rounds.find((r) => r.id === id);
const roundNumber = (r) => state.rounds.indexOf(r) + 1;

let imageUrls = new Map(); // image id -> object URL
let playlists = null; // null | 'loading' | [{ id, name, loadable }]
let playerStatus = 'off'; // off | connecting | ready | error
let now = null; // the track currently playing (not saved)

function newRound(type) {
  const base = { id: newId('r'), type, name: '' };
  const count = state.rounds.filter((r) => r.type === type).length + 1;
  if (type === 'music') {
    return {
      ...base,
      name: `Music Round${count > 1 ? ` ${count}` : ''}`,
      playlistId: '',
      playlistName: '',
      defaultStart: 30,
      defaultClip: 30,
      stopAtClipEnd: true,
      tracks: [],
    };
  }
  if (type === 'pictures') return { ...base, name: `Picture Round${count > 1 ? ` ${count}` : ''}`, images: [] };
  return { ...base, name: `Round ${state.rounds.length + 1}`, note: '' };
}

// ---------------- toast ----------------

let toastTimer;
function toast(msg, kind = 'info') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = 'toast'), kind === 'error' ? 9000 : 3000);
}

// ---------------- rendering ----------------

function applyTitle() {
  const title = state.title || DEFAULT_TITLE;
  $('#quiz-title').textContent = title;
  document.title = title;
  sp.setMediaTitle(title);
}

function render() {
  applyTitle();
  const views = [{ id: 'setup', name: '⚙ Setup' }, ...state.rounds, { id: 'scores', name: '🏆 Scores' }];
  if (!views.some((v) => v.id === state.view)) state.view = 'setup';

  $('#tabs').innerHTML = views
    .map(
      (v) =>
        `<button data-action="view" data-view="${esc(v.id)}" class="${v.id === state.view ? 'active' : ''}">${esc(v.name || 'Untitled')}</button>`,
    )
    .join('');

  const r = getRound(state.view);
  $('#main').innerHTML =
    state.view === 'setup'
      ? setupView()
      : state.view === 'scores'
        ? scoreView()
        : r.type === 'music'
          ? musicView(r)
          : r.type === 'pictures'
            ? pictureView(r)
            : textView(r);

  if (state.view === 'setup' && sp.loggedIn() && playlists === null) loadPlaylists();
}

// ---- setup ----

function playerStatusLabel() {
  return { off: 'not started', connecting: 'connecting…', ready: 'ready ✓', error: 'error (see message)' }[playerStatus];
}

function setupView() {
  let spotify;
  if (sp.clientIdMissing()) {
    spotify = `<p class="warn">Add your Spotify app's Client ID to <code>public/config.js</code>, then reload this page. README.md has the steps.</p>`;
  } else if (!sp.loggedIn()) {
    spotify = `<button class="primary" data-action="login">Log in with Spotify</button>`;
  } else {
    spotify = `<div class="row"><span>Logged in ✓ · Quiz player: <b>${playerStatusLabel()}</b></span>
      <button data-action="logout">Log out</button></div>`;
  }

  return `
  <div class="panel setup-banner">
    <b>Set up before you start sharing your screen.</b>
    <span class="muted">This tab shows picture answers, and track names if you turn them on. During the quiz, stay on the round tabs and the Scores tab.</span>
  </div>

  <div class="panel">
    <h2>Quiz title</h2>
    <p class="muted">Shown at the top of every screen and in the browser tab.</p>
    <input class="title-input" data-field="quiz-title" value="${esc(state.title)}" placeholder="${DEFAULT_TITLE}" maxlength="80">
  </div>

  <div class="panel">
    <h2>Spotify</h2>
    ${spotify}
  </div>

  <div class="panel">
    <h2>Teams</h2>
    <p class="muted">One team per line. Keep the same order once scoring has started, because scores follow each team's position in the list.</p>
    <textarea data-field="teams">${esc(state.teams.join('\n'))}</textarea>
  </div>

  <div class="panel">
    <div class="row" style="justify-content:space-between;align-items:center;margin-top:0">
      <h2>Rounds</h2>
      <label class="inline">
        <input type="checkbox" data-field="show-names" ${state.showNames ? 'checked' : ''}>
        Show track names here (only while not sharing)
      </label>
    </div>
    <p class="muted">Rounds appear as tabs in this order. Each one gets a column on the scoreboard.</p>
    ${state.rounds.map(roundSetup).join('') || '<p class="muted">No rounds yet. Add one below.</p>'}
    <div class="row">
      <button data-action="add-round" data-type="text">+ Round (title only)</button>
      <button data-action="add-round" data-type="music">+ Music round</button>
      <button data-action="add-round" data-type="pictures">+ Picture round</button>
    </div>
  </div>

  <div class="panel">
    <h2>Reset</h2>
    <p class="muted">Clears all scores and hides every revealed answer. Teams, rounds and pictures stay.</p>
    <button class="danger" data-action="reset">Reset scores &amp; reveals</button>
  </div>`;
}

function roundSetup(r, i) {
  const body = r.type === 'music' ? musicSetup(r) : r.type === 'pictures' ? pictureSetup(r) : textSetup(r);
  return `<div class="panel round-setup">
    <div class="row" style="margin-top:0">
      <span class="badge">Round ${i + 1} · ${TYPE_LABEL[r.type]}</span>
      <label class="grow">Title <input data-field="round-name" data-round="${r.id}" value="${esc(r.name)}"></label>
      <button data-action="move-round" data-round="${r.id}" data-dir="-1" ${i === 0 ? 'disabled' : ''} title="Move earlier">↑</button>
      <button data-action="move-round" data-round="${r.id}" data-dir="1" ${i === state.rounds.length - 1 ? 'disabled' : ''} title="Move later">↓</button>
      <button class="danger" data-action="delete-round" data-round="${r.id}">Remove round</button>
    </div>
    ${body}
  </div>`;
}

function textSetup(r) {
  return `<div class="row">
    <label class="grow">Note under the title (optional) <input data-field="round-note" data-round="${r.id}" value="${esc(r.note)}" placeholder="e.g. 10 questions: write your answers on your sheet"></label>
  </div>`;
}

function musicSetup(r) {
  let opts = '';
  if (Array.isArray(playlists)) {
    const opt = (p) => `<option value="${esc(p.id)}" ${p.id === r.playlistId ? 'selected' : ''}>${esc(p.name)}</option>`;
    const own = playlists.filter((p) => p.loadable);
    const other = playlists.filter((p) => !p.loadable);
    opts =
      `<optgroup label="Your playlists">${own.map(opt).join('')}</optgroup>` +
      (other.length
        ? `<optgroup label="Made by others (won't load: copy songs into your own playlist)">${other.map(opt).join('')}</optgroup>`
        : '');
  } else if (r.playlistId) {
    opts = `<option value="${esc(r.playlistId)}" selected>${esc(r.playlistName || 'Saved playlist')}</option>`;
  }

  const rows = r.tracks
    .map(
      (t, j) => `<tr>
        <td>${j + 1}</td>
        <td>${state.showNames ? `${esc(t.title)} <span class="muted">— ${esc(t.artist)}</span>` : '<span class="muted">hidden</span>'}</td>
        <td><input type="number" min="0" data-field="track-start" data-round="${r.id}" data-track="${j}" value="${t.start}"></td>
        <td><input type="number" min="3" data-field="track-clip" data-round="${r.id}" data-track="${j}" value="${t.clip}"></td>
        <td class="muted">${fmtTime(t.durationMs / 1000)}</td>
        <td><button data-action="play" data-round="${r.id}" data-track="${j}">▶ Test</button></td>
      </tr>`,
    )
    .join('');

  return `
    <div class="row">
      <label>Playlist
        <select data-field="round-playlist" data-round="${r.id}">
          <option value="">${playlists === 'loading' ? 'Loading playlists…' : 'Choose a playlist…'}</option>${opts}
        </select>
      </label>
      <button class="primary" data-action="load-tracks" data-round="${r.id}" ${r.playlistId ? '' : 'disabled'}>Load tracks</button>
    </div>
    <div class="row">
      <label>Default start (seconds into track) <input type="number" min="0" data-field="default-start" data-round="${r.id}" value="${r.defaultStart}"></label>
      <label>Default clip length (seconds) <input type="number" min="3" data-field="default-clip" data-round="${r.id}" value="${r.defaultClip}"></label>
      <button data-action="apply-defaults" data-round="${r.id}" ${r.tracks.length ? '' : 'disabled'}>Apply to all tracks</button>
      <label class="inline">
        <input type="checkbox" data-field="stop-at-end" data-round="${r.id}" ${r.stopAtClipEnd !== false ? 'checked' : ''}>
        Stop at end of clip (untick to play whole tracks)
      </label>
    </div>
    ${
      r.tracks.length
        ? `<table class="tracks"><thead><tr><th>#</th><th>Track</th><th>Start (s)</th><th>Clip (s)</th><th>Length</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
        : '<p class="muted">No tracks loaded yet. Pick a playlist and press Load tracks.</p>'
    }`;
}

function pictureSetup(r) {
  const n = r.images.length;
  const cards = r.images
    .map(
      (im, j) => `<div class="pic-edit">
        <div class="thumb">${imageUrls.get(im.id) ? `<img src="${esc(imageUrls.get(im.id))}" alt="">` : '<span class="muted">missing</span>'}<span class="n">${j + 1}</span></div>
        <input data-field="pic-answer" data-round="${r.id}" data-img="${im.id}" value="${esc(im.answer)}" placeholder="Type the answer…">
        <div class="pic-btns">
          <button data-action="move-pic" data-round="${r.id}" data-img="${im.id}" data-dir="-1" ${j === 0 ? 'disabled' : ''} title="Move earlier">←</button>
          <button data-action="move-pic" data-round="${r.id}" data-img="${im.id}" data-dir="1" ${j === n - 1 ? 'disabled' : ''} title="Move later">→</button>
          <button class="danger" data-action="delete-pic" data-round="${r.id}" data-img="${im.id}" title="Remove picture">✕</button>
        </div>
      </div>`,
    )
    .join('');
  return `
    <div class="row">
      <label class="filebtn primary-ish">
        <input type="file" accept="image/*" multiple hidden data-field="add-pictures" data-round="${r.id}">
        + Add pictures…
      </label>
      <span class="muted">Pick one or several images (⌘-click to choose more). They're stored in this browser only and never uploaded.</span>
    </div>
    ${n ? `<div class="pic-edit-grid">${cards}</div>` : '<p class="muted">No pictures yet.</p>'}`;
}

// ---- title-only round ----

function textView(r) {
  return `<div class="title-card">
    <div class="kicker">Round ${roundNumber(r)}</div>
    <h1>${esc(r.name || 'Untitled round')}</h1>
    ${r.note ? `<p>${esc(r.note)}</p>` : ''}
  </div>`;
}

// ---- music round ----

function musicView(r) {
  const allRevealed = r.tracks.length && r.tracks.every((t) => t.revealed);
  const pct = (ms) => (now && now.durationMs ? clamp((ms / now.durationMs) * 100, 0, 100).toFixed(2) : 0);

  const np =
    now && now.roundId === r.id
      ? `<div class="nowplaying">
          <div class="np-label">Now playing: <b>Track ${now.idx + 1}</b></div>
          <div class="seek" id="np-seek" title="Click to jump to that point in the track">
            <div class="clip" style="left:${pct(now.startMs)}%;width:${pct(now.endMs - now.startMs)}%"></div>
            <div id="np-bar"></div>
            <div id="np-head"></div>
          </div>
          <span id="np-time"></span>
          <button id="np-toggle" data-action="toggle-pause">${pauseLabel()}</button>
          <button data-action="replay" title="Play the clip again from its start point">↺ Replay clip</button>
          <button data-action="stop">■ Stop</button>
        </div>
        <label class="np-option">
          <input type="checkbox" data-field="stop-at-end" data-round="${r.id}" ${r.stopAtClipEnd !== false ? 'checked' : ''}>
          Stop at end of clip (untick to play the whole track)
        </label>`
      : `<div class="nowplaying idle">${r.tracks.length ? 'Press ▶ Play on a track' : 'No tracks yet. Load a playlist on the Setup tab.'}</div>`;

  const cards = r.tracks
    .map((t, j) => {
      const playing = now && now.roundId === r.id && now.idx === j;
      // Track details only enter the page once revealed.
      const body = t.revealed
        ? `<div class="art">${t.art ? `<img src="${esc(t.art)}" alt="">` : ''}<span class="num">${j + 1}</span></div>
           <div><div class="title">${esc(t.title)}</div><div class="artist">${esc(t.artist)}</div></div>`
        : `<div class="art"><span class="num">${j + 1}</span></div><div class="label">Track ${j + 1}</div>`;
      return `<div class="card ${t.revealed ? 'revealed' : ''} ${playing ? 'playing' : ''}">
        ${body}
        <div class="btns">
          <button class="primary" data-action="play" data-round="${r.id}" data-track="${j}">▶ Play</button>
          <button data-action="reveal" data-round="${r.id}" data-track="${j}">${t.revealed ? 'Hide' : 'Reveal'}</button>
        </div>
      </div>`;
    })
    .join('');

  return `<div class="round-head">
      <h1>${esc(r.name)}</h1>
      <div class="actions">
        <button data-action="reveal-all" data-round="${r.id}" ${r.tracks.length ? '' : 'disabled'}>${allRevealed ? 'Hide all' : 'Reveal all'}</button>
      </div>
    </div>
    ${np}
    <div class="grid">${cards}</div>`;
}

const pauseLabel = () => (!now ? '' : now.finished ? '▶ Continue' : now.paused ? '▶ Resume' : '⏸ Pause');

// ---- picture round ----

function pictureView(r) {
  const n = r.images.length;
  if (!n) {
    return `<div class="title-card"><div class="kicker">Round ${roundNumber(r)}</div><h1>${esc(r.name)}</h1>
      <p class="muted">No pictures yet. Add them on the Setup tab.</p></div>`;
  }
  const idx = clamp(state.pictureIndex[r.id] || 0, 0, n - 1);
  const grid = state.pictureGrid[r.id];
  const allRevealed = r.images.every((im) => state.pictureRevealed[im.id]);
  const answerOf = (im) => (im.answer?.trim() ? esc(im.answer) : '<span class="muted">(no answer typed)</span>');

  const head = `<div class="round-head">
    <h1>${esc(r.name)}</h1>
    <div class="actions">
      ${grid ? `<button data-action="pic-reveal-all" data-round="${r.id}">${allRevealed ? 'Hide all' : 'Reveal all'}</button>` : ''}
      <button data-action="pic-grid" data-round="${r.id}">${grid ? 'One at a time' : 'Show all pictures'}</button>
    </div>
  </div>`;

  if (grid) {
    return (
      head +
      `<div class="pic-grid">${r.images
        .map(
          (im, j) => `<figure>
            <img src="${esc(imageUrls.get(im.id) || '')}" alt="Picture ${j + 1}" data-action="pic-goto" data-round="${r.id}" data-index="${j}">
            <figcaption>${j + 1}. ${state.pictureRevealed[im.id] ? answerOf(im) : '<span class="muted">?</span>'}</figcaption>
          </figure>`,
        )
        .join('')}</div>`
    );
  }

  const im = r.images[idx];
  const revealed = !!state.pictureRevealed[im.id];
  return (
    head +
    `<div class="stage">
      <button class="nav" data-action="pic-move" data-round="${r.id}" data-dir="-1" ${idx === 0 ? 'disabled' : ''} aria-label="Previous">‹</button>
      <figure>
        <span class="picnum">${idx + 1} / ${n}</span>
        <img src="${esc(imageUrls.get(im.id) || '')}" alt="Picture ${idx + 1}">
        <figcaption class="${revealed ? '' : 'hidden'}">${revealed ? answerOf(im) : '?'}</figcaption>
      </figure>
      <button class="nav" data-action="pic-move" data-round="${r.id}" data-dir="1" ${idx === n - 1 ? 'disabled' : ''} aria-label="Next">›</button>
    </div>
    <div class="row center"><button class="primary big" data-action="pic-reveal" data-round="${r.id}">${revealed ? 'Hide answer' : 'Reveal answer'}</button></div>`
  );
}

// ---- scoreboard ----

const scoreColumns = () => [...state.rounds, { id: 'bonus', name: 'Bonus' }];

function teamTotals() {
  const cols = scoreColumns();
  return state.teams.map((_, ti) => cols.reduce((sum, c) => sum + num(state.scores[c.id]?.[ti], 0), 0));
}

function scoreView() {
  const cols = scoreColumns();
  const totals = teamTotals();
  const head = `<div class="round-head">
    <h1>${state.leaderboard ? 'Leaderboard' : 'Scores'}</h1>
    <div class="actions"><button class="primary" data-action="toggle-leaderboard">${state.leaderboard ? 'Edit scores' : 'Show leaderboard'}</button></div>
  </div>`;

  if (state.leaderboard) {
    const order = state.teams.map((name, ti) => ({ name, total: totals[ti] })).sort((a, b) => b.total - a.total);
    return (
      head +
      `<ol class="leaderboard">${order
        .map((t) => {
          const rank = order.findIndex((o) => o.total === t.total) + 1; // ties share a rank
          return `<li class="${rank === 1 ? 'first' : ''}"><span class="rank">${rank === 1 ? '🏆' : rank}</span><span class="team">${esc(t.name)}</span><span class="pts">${t.total}</span></li>`;
        })
        .join('')}</ol>`
    );
  }

  return (
    head +
    `<div class="panel scroll-x"><table class="scores">
      <thead><tr><th>Team</th>${cols.map((c, i) => `<th>${c.id === 'bonus' ? 'Bonus' : `<span class="muted">R${i + 1}</span><br>${esc(c.name)}`}</th>`).join('')}<th>Total</th></tr></thead>
      <tbody>${state.teams
        .map(
          (team, ti) => `<tr><td>${esc(team)}</td>${cols
            .map(
              (c) =>
                `<td><input type="number" step="0.5" data-field="score" data-key="${esc(c.id)}" data-team="${ti}" value="${esc(state.scores[c.id]?.[ti] ?? '')}"></td>`,
            )
            .join('')}<td class="total" id="total-${ti}">${totals[ti]}</td></tr>`,
        )
        .join('')}</tbody>
    </table></div>`
  );
}

// ---------------- data loading ----------------

async function loadPlaylists() {
  playlists = 'loading';
  try {
    playlists = await sp.myPlaylists();
  } catch (e) {
    playlists = [];
    toast(`Couldn't load your playlists: ${e.message}`, 'error');
  }
  if (state.view === 'setup') render();
}

async function loadTracks(r) {
  try {
    toast('Loading tracks…');
    const tracks = await sp.playlistTracks(r.playlistId);
    const old = new Map(r.tracks.map((t) => [t.uri, t]));
    r.tracks = tracks.map((t) => {
      const prev = old.get(t.uri);
      const lenS = t.durationMs / 1000;
      return {
        ...t,
        start: prev?.start ?? clamp(r.defaultStart, 0, Math.max(0, Math.floor(lenS - r.defaultClip))),
        clip: prev?.clip ?? r.defaultClip,
        revealed: prev?.revealed ?? false,
      };
    });
    save();
    render();
    toast(`Loaded ${r.tracks.length} tracks`);
  } catch (e) {
    toast(
      e.status === 403
        ? "Spotify won't share the tracks of a playlist made by someone else. In Spotify, select all its songs (⌘A), right-click → Add to playlist → New playlist, then pick that new playlist here."
        : `Couldn't load tracks: ${e.message}`,
      'error',
    );
  }
}

async function loadStoredImages() {
  const ids = state.rounds.filter((r) => r.type === 'pictures').flatMap((r) => r.images.map((im) => im.id));
  let missing = 0;
  await Promise.all(
    ids.map(async (id) => {
      try {
        const blob = await images.getImage(id);
        if (blob) imageUrls.set(id, URL.createObjectURL(blob));
        else missing++;
      } catch {
        missing++;
      }
    }),
  );
  if (missing) toast(`${missing} picture(s) couldn't be found in this browser. Re-add them on the Setup tab.`, 'error');
}

async function addPictures(r, fileList) {
  const files = [...fileList].filter((f) => f.type.startsWith('image/'));
  let added = 0;
  for (const f of files) {
    const id = newId('i');
    try {
      await images.putImage(id, f);
    } catch (e) {
      toast(`Couldn't store ${f.name}: ${e.message}`, 'error');
      continue;
    }
    imageUrls.set(id, URL.createObjectURL(f));
    r.images.push({ id, name: f.name, answer: '' });
    added++;
  }
  save();
  render();
  if (added) toast(`Added ${added} picture(s). Type an answer under each one.`);
}

function removeImage(id) {
  images.deleteImage(id).catch(() => {});
  const url = imageUrls.get(id);
  if (url) URL.revokeObjectURL(url);
  imageUrls.delete(id);
  delete state.pictureRevealed[id];
}

// ---------------- playback ----------------

function startPlayer() {
  if (sp.clientIdMissing() || !sp.loggedIn() || playerStatus !== 'off') return;
  playerStatus = 'connecting';
  sp.initPlayer({
    name: 'Family Quiz',
    onError: (msg) => {
      toast(msg, 'error');
      if (/authentication|account/i.test(msg)) playerStatus = 'error';
    },
  })
    .then(() => (playerStatus = 'ready'))
    .catch(() => (playerStatus = 'error'))
    .finally(() => state.view === 'setup' && render());
}

// Called straight from the click handler (no await before playTrack) so the
// browser treats it as user-initiated audio.
function playClip(roundId, idx) {
  const r = getRound(roundId);
  const t = r?.tracks?.[idx];
  if (!t) return;
  if (!sp.loggedIn()) return toast('Log in to Spotify on the Setup tab first.', 'error');
  now = {
    roundId,
    idx,
    uri: t.uri,
    startMs: t.start * 1000,
    endMs: (t.start + t.clip) * 1000,
    durationMs: t.durationMs || 0,
    lastPos: null,
    paused: false,
    finished: false,
    since: Date.now(),
  };
  const p = sp.playTrack(t.uri, now.startMs);
  render();
  p.then(() => now && (now.since = Date.now())).catch((e) => {
    now = null;
    render();
    toast(e.message, 'error');
  });
}

function updateNowPlayingUI(posMs) {
  const frac = now.durationMs ? clamp(posMs / now.durationMs, 0, 1) : 0;
  const bar = $('#np-bar');
  if (bar) bar.style.width = `${(frac * 100).toFixed(2)}%`;
  const head = $('#np-head');
  if (head) head.style.left = `${(frac * 100).toFixed(2)}%`;
  const time = $('#np-time');
  if (time) time.textContent = `${fmtTime(posMs / 1000)} / ${fmtTime(now.durationMs / 1000)}`;
  const btn = $('#np-toggle');
  if (btn) btn.textContent = pauseLabel();
}

const stopsAtClipEnd = () => getRound(now?.roundId)?.stopAtClipEnd !== false;

function seekTo(ms) {
  if (!now) return;
  ms = clamp(ms, 0, Math.max(0, now.durationMs - 500));
  now.lastPos = ms; // so jumping past the clip end doesn't trigger auto-stop
  now.finished = false;
  sp.seek(ms);
  if (now.paused) {
    sp.resume();
    now.paused = false;
  }
  updateNowPlayingUI(ms);
}

let ticking = false;
async function tick() {
  if (!now || ticking) return;
  ticking = true;
  try {
    sp.blankMediaSession();
    const s = await sp.getState();
    if (!s || !now) return;
    const cur = s.track_window?.current_track;
    const matches = cur && (cur.uri === now.uri || cur.linked_from?.uri === now.uri);
    // Right after pressing play, the state can still describe the previous track.
    if (!matches && Date.now() - now.since < 4000) return;

    const pos = s.position;
    if (s.duration) now.durationMs = s.duration;
    now.paused = s.paused;
    // Auto-stop only when playback runs across the clip end, not after a jump past it.
    const crossedEnd = now.lastPos !== null && now.lastPos < now.endMs && pos >= now.endMs;
    if (!s.paused && crossedEnd && stopsAtClipEnd()) {
      await sp.pause();
      now.paused = true;
      now.finished = true;
    }
    now.lastPos = pos;
    updateNowPlayingUI(pos);
  } catch {
    // transient SDK hiccup; try again next tick
  } finally {
    ticking = false;
  }
}
setInterval(tick, 200);

function togglePause() {
  if (!now) return;
  if (now.paused) {
    now.finished = false;
    sp.resume();
  } else sp.pause();
}

// ---------------- events ----------------

function movePicture(r, delta) {
  if (!r || r.type !== 'pictures' || state.pictureGrid[r.id] || !r.images.length) return;
  state.pictureIndex[r.id] = clamp((state.pictureIndex[r.id] || 0) + delta, 0, r.images.length - 1);
  save();
  render();
}

function moveInList(list, item, dir) {
  const i = list.indexOf(item);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
}

// Each action gets the clicked element's data-* values and the round it refers to (if any).
const actions = {
  view: (d) => {
    state.view = d.view;
    save();
    render();
    window.scrollTo(0, 0);
  },
  login: () => sp.login(),
  logout: () => {
    sp.logout();
    location.reload();
  },
  'add-round': (d) => {
    state.rounds.push(newRound(d.type));
    save();
    render();
    document.querySelector('.round-setup:last-of-type')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  },
  'move-round': (d, r) => {
    moveInList(state.rounds, r, +d.dir);
    save();
    render();
  },
  'delete-round': (d, r) => {
    if (!confirm(`Remove round "${r.name || 'Untitled'}" and its scores?`)) return;
    if (now?.roundId === r.id) {
      sp.pause();
      now = null;
    }
    if (r.type === 'pictures') r.images.forEach((im) => removeImage(im.id));
    state.rounds = state.rounds.filter((x) => x !== r);
    delete state.scores[r.id];
    save();
    render();
  },
  'load-tracks': (d, r) => loadTracks(r),
  'apply-defaults': (d, r) => {
    for (const t of r.tracks) {
      t.start = clamp(r.defaultStart, 0, Math.max(0, Math.floor(t.durationMs / 1000 - r.defaultClip)));
      t.clip = r.defaultClip;
    }
    save();
    render();
  },
  'move-pic': (d, r) => {
    moveInList(r.images, r.images.find((im) => im.id === d.img), +d.dir);
    save();
    render();
  },
  'delete-pic': (d, r) => {
    removeImage(d.img);
    r.images = r.images.filter((im) => im.id !== d.img);
    save();
    render();
  },
  reset: () => {
    if (!confirm('Clear all scores and hide every answer?')) return;
    state.scores = {};
    state.pictureRevealed = {};
    for (const r of state.rounds) for (const t of r.tracks || []) t.revealed = false;
    save();
    render();
  },
  play: (d) => playClip(d.round, +d.track),
  reveal: (d, r) => {
    const t = r.tracks[d.track];
    t.revealed = !t.revealed;
    save();
    render();
  },
  'reveal-all': (d, r) => {
    const show = !r.tracks.every((t) => t.revealed);
    r.tracks.forEach((t) => (t.revealed = show));
    save();
    render();
  },
  'toggle-pause': togglePause,
  replay: () => now && playClip(now.roundId, now.idx),
  stop: () => {
    sp.pause();
    now = null;
    render();
  },
  'pic-move': (d, r) => movePicture(r, +d.dir),
  'pic-reveal': (d, r) => {
    const im = r.images[clamp(state.pictureIndex[r.id] || 0, 0, r.images.length - 1)];
    state.pictureRevealed[im.id] = !state.pictureRevealed[im.id];
    save();
    render();
  },
  'pic-reveal-all': (d, r) => {
    const show = !r.images.every((im) => state.pictureRevealed[im.id]);
    r.images.forEach((im) => (state.pictureRevealed[im.id] = show));
    save();
    render();
  },
  'pic-grid': (d, r) => {
    state.pictureGrid[r.id] = !state.pictureGrid[r.id];
    save();
    render();
  },
  'pic-goto': (d, r) => {
    state.pictureIndex[r.id] = +d.index;
    state.pictureGrid[r.id] = false;
    save();
    render();
  },
  'toggle-leaderboard': () => {
    state.leaderboard = !state.leaderboard;
    save();
    render();
  },
};

document.addEventListener('click', (e) => {
  const seekBar = e.target.closest('#np-seek');
  if (seekBar && now) {
    const rect = seekBar.getBoundingClientRect();
    return seekTo(clamp((e.clientX - rect.left) / rect.width, 0, 1) * now.durationMs);
  }
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const d = el.dataset;
  actions[d.action]?.(d, d.round ? getRound(d.round) : null);
});

// Inputs: save on change without re-rendering where possible (so typing doesn't lose focus).
document.addEventListener('change', (e) => {
  const el = e.target;
  const d = el.dataset;
  const r = d.round ? getRound(d.round) : null;
  switch (d.field) {
    case 'teams':
      state.teams = el.value.split('\n').map((s) => s.trim()).filter(Boolean);
      break;
    case 'show-names':
      state.showNames = el.checked;
      save();
      return render();
    case 'round-name':
      r.name = el.value.trim();
      save();
      return render();
    case 'round-note':
      r.note = el.value.trim();
      break;
    case 'round-playlist':
      r.playlistId = el.value;
      r.playlistName = el.selectedOptions[0]?.textContent || '';
      save();
      return render();
    case 'stop-at-end':
      r.stopAtClipEnd = el.checked;
      save();
      return render();
    case 'default-start':
      r.defaultStart = Math.max(0, num(el.value, 0));
      break;
    case 'default-clip':
      r.defaultClip = Math.max(3, num(el.value, 30));
      break;
    case 'track-start':
      r.tracks[d.track].start = Math.max(0, num(el.value, 0));
      break;
    case 'track-clip':
      r.tracks[d.track].clip = Math.max(3, num(el.value, 30));
      break;
    case 'add-pictures':
      addPictures(r, el.files);
      el.value = '';
      return;
    default:
      return;
  }
  save();
});

document.addEventListener('input', (e) => {
  const el = e.target;
  const d = el.dataset;
  if (d.field === 'quiz-title') {
    state.title = el.value.trim();
    applyTitle(); // live update without re-rendering the input
    return save();
  }
  if (d.field === 'pic-answer') {
    const im = getRound(d.round)?.images.find((x) => x.id === d.img);
    if (im) im.answer = el.value;
    return save();
  }
  if (d.field !== 'score') return;
  (state.scores[d.key] ??= {})[d.team] = el.value === '' ? '' : num(el.value, 0);
  save();
  teamTotals().forEach((t, ti) => {
    const cell = $(`#total-${ti}`);
    if (cell) cell.textContent = t;
  });
});

document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select') || e.metaKey || e.ctrlKey) return;
  const r = getRound(state.view);
  if (e.key === 'ArrowRight') movePicture(r, 1);
  else if (e.key === 'ArrowLeft') movePicture(r, -1);
  else if (e.key === ' ' && now) {
    e.preventDefault();
    togglePause();
  }
});

// ---------------- start ----------------

(async function init() {
  try {
    await sp.handleRedirect();
  } catch (e) {
    toast(e.message, 'error');
  }
  save(); // persist any migration of older saved data
  await loadStoredImages();
  render();
  startPlayer();
})();
