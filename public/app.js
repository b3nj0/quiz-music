import * as sp from './spotify.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const num = (v, fallback) => (Number.isFinite(+v) && v !== '' ? +v : fallback);

// ---------------- state ----------------

const STATE_KEY = 'quiz.state';
const defaults = () => ({
  teams: ['Team 1', 'Team 2', 'Team 3', 'Team 4', 'Team 5'],
  musicRounds: [],
  pictureRevealed: {}, // image path (within the chosen folder) -> true
  pictureIndex: {}, // picture round id -> current index
  pictureGrid: {}, // picture round id -> showing overview grid
  scores: {}, // round key -> { teamIndex: points }
  showNames: false,
  leaderboard: false,
  view: 'setup',
});
let state = { ...defaults(), ...JSON.parse(localStorage.getItem(STATE_KEY) || '{}') };
const save = () => localStorage.setItem(STATE_KEY, JSON.stringify(state));

let pictureRounds = []; // from the folder the host picks; images stay on this computer, not saved
let playlists = null; // null | 'loading' | [{id, name}]
let playerStatus = 'off'; // off | connecting | ready | error
let now = null; // the clip currently playing (not saved)

function newMusicRound() {
  return {
    id: 'm' + Date.now().toString(36),
    name: `Music Round ${state.musicRounds.length + 1}`,
    playlistId: '',
    playlistName: '',
    defaultStart: 30,
    defaultClip: 30,
    tracks: [],
  };
}

function allRounds() {
  return [
    ...state.musicRounds.map((r) => ({ key: r.id, name: r.name, type: 'music', ref: r })),
    ...pictureRounds.map((p) => ({ key: 'p:' + p.id, name: p.name, type: 'pic', ref: p })),
  ];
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

function render() {
  const rounds = allRounds();
  const views = [{ key: 'setup', name: '⚙ Setup' }, ...rounds, { key: 'scores', name: '🏆 Scores' }];
  if (!views.some((v) => v.key === state.view)) state.view = 'setup';

  $('#tabs').innerHTML = views
    .map(
      (v) =>
        `<button data-action="view" data-view="${esc(v.key)}" class="${v.key === state.view ? 'active' : ''}">${esc(v.name)}</button>`,
    )
    .join('');

  const round = rounds.find((r) => r.key === state.view);
  $('#main').innerHTML =
    state.view === 'setup'
      ? setupView()
      : state.view === 'scores'
        ? scoreView()
        : round.type === 'music'
          ? musicView(round.ref)
          : pictureView(round.ref);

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

  const pics = pictureRounds.length
    ? `<ul>${pictureRounds.map((p) => `<li>${esc(p.name)}: ${p.images.length} picture(s)</li>`).join('')}</ul>`
    : `<p class="muted">Optional. Choose a folder of images on this computer. Images in subfolders become separate rounds,
       and an <code>answers.json</code> file in a folder supplies the answers. The pictures never leave this computer.
       After reloading the page you'll need to choose the folder again.</p>`;

  return `
  <div class="panel setup-banner">
    <b>Set up before you start sharing your screen.</b>
    <span class="muted">This tab can show track names if you turn them on below. During the quiz, stay on the round tabs and the Scores tab.</span>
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
      <h2>Music rounds</h2>
      <label style="flex-direction:row;align-items:center;gap:8px;font-size:15px">
        <input type="checkbox" data-field="show-names" ${state.showNames ? 'checked' : ''}>
        Show track names here (only while not sharing)
      </label>
    </div>
    ${state.musicRounds.map(musicSetup).join('') || '<p class="muted">No music rounds yet.</p>'}
    <button data-action="add-round">+ Add music round</button>
  </div>

  <div class="panel">
    <h2>Picture rounds</h2>
    ${pics}
    <label class="filebtn">
      <input type="file" webkitdirectory multiple hidden data-field="pick-pictures">
      ${pictureRounds.length ? 'Choose a different folder…' : 'Choose pictures folder…'}
    </label>
  </div>

  <div class="panel">
    <h2>Reset</h2>
    <p class="muted">Clears all scores and hides every revealed answer. Teams and rounds stay.</p>
    <button class="danger" data-action="reset">Reset scores &amp; reveals</button>
  </div>`;
}

function musicSetup(r, i) {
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
        <td><input type="number" min="0" data-field="track-start" data-round="${i}" data-track="${j}" value="${t.start}"></td>
        <td><input type="number" min="3" data-field="track-clip" data-round="${i}" data-track="${j}" value="${t.clip}"></td>
        <td class="muted">${fmtTime(t.durationMs / 1000)}</td>
        <td><button data-action="play" data-round="${i}" data-track="${j}">▶ Test</button></td>
      </tr>`,
    )
    .join('');

  return `<div class="panel" style="background:var(--panel-2)">
    <div class="row" style="margin-top:0">
      <label>Round name <input data-field="round-name" data-round="${i}" value="${esc(r.name)}"></label>
      <label>Playlist
        <select data-field="round-playlist" data-round="${i}">
          <option value="">${playlists === 'loading' ? 'Loading playlists…' : 'Choose a playlist…'}</option>${opts}
        </select>
      </label>
      <button class="primary" data-action="load-tracks" data-round="${i}" ${r.playlistId ? '' : 'disabled'}>Load tracks</button>
      <button class="danger" data-action="delete-round" data-round="${i}">Remove round</button>
    </div>
    <div class="row">
      <label>Default start (seconds into track) <input type="number" min="0" data-field="default-start" data-round="${i}" value="${r.defaultStart}"></label>
      <label>Default clip length (seconds) <input type="number" min="3" data-field="default-clip" data-round="${i}" value="${r.defaultClip}"></label>
      <button data-action="apply-defaults" data-round="${i}" ${r.tracks.length ? '' : 'disabled'}>Apply to all tracks</button>
      <label style="flex-direction:row;align-items:center;gap:8px">
        <input type="checkbox" data-field="stop-at-end" data-round="${i}" ${r.stopAtClipEnd !== false ? 'checked' : ''}>
        Stop at end of clip (untick to play whole tracks)
      </label>
    </div>
    ${
      r.tracks.length
        ? `<table class="tracks"><thead><tr><th>#</th><th>Track</th><th>Start (s)</th><th>Clip (s)</th><th>Length</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
        : '<p class="muted">No tracks loaded yet. Pick a playlist and press Load tracks.</p>'
    }
  </div>`;
}

const fmtTime = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '');

// ---- music round ----

function musicView(r) {
  const ri = state.musicRounds.indexOf(r);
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
          <input type="checkbox" data-field="stop-at-end" data-round="${ri}" ${r.stopAtClipEnd !== false ? 'checked' : ''}>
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
          <button class="primary" data-action="play" data-round="${ri}" data-track="${j}">▶ Play</button>
          <button data-action="reveal" data-round="${ri}" data-track="${j}">${t.revealed ? 'Hide' : 'Reveal'}</button>
        </div>
      </div>`;
    })
    .join('');

  return `<div class="round-head">
      <h1>${esc(r.name)}</h1>
      <div class="actions">
        <button data-action="reveal-all" data-round="${ri}" ${r.tracks.length ? '' : 'disabled'}>${allRevealed ? 'Hide all' : 'Reveal all'}</button>
      </div>
    </div>
    ${np}
    <div class="grid">${cards}</div>`;
}

const pauseLabel = () => (!now ? '' : now.finished ? '▶ Continue' : now.paused ? '▶ Resume' : '⏸ Pause');

// ---- picture round ----

function pictureView(p) {
  const n = p.images.length;
  const idx = clamp(state.pictureIndex[p.id] || 0, 0, n - 1);
  const grid = state.pictureGrid[p.id];
  const allRevealed = p.images.every((im) => state.pictureRevealed[im.key]);

  const head = `<div class="round-head">
    <h1>${esc(p.name)}</h1>
    <div class="actions">
      ${grid ? `<button data-action="pic-reveal-all">${allRevealed ? 'Hide all' : 'Reveal all'}</button>` : ''}
      <button data-action="pic-grid">${grid ? 'One at a time' : 'Show all pictures'}</button>
    </div>
  </div>`;

  if (grid) {
    return (
      head +
      `<div class="pic-grid">${p.images
        .map(
          (im, j) => `<figure>
            <img src="${esc(im.src)}" alt="Picture ${j + 1}" data-action="pic-goto" data-index="${j}">
            <figcaption>${j + 1}. ${state.pictureRevealed[im.key] ? esc(im.answer) : '<span class="muted">?</span>'}</figcaption>
          </figure>`,
        )
        .join('')}</div>`
    );
  }

  const im = p.images[idx];
  const revealed = !!state.pictureRevealed[im.key];
  return (
    head +
    `<div class="stage">
      <button class="nav" data-action="pic-prev" ${idx === 0 ? 'disabled' : ''} aria-label="Previous">‹</button>
      <figure>
        <span class="picnum">${idx + 1} / ${n}</span>
        <img src="${esc(im.src)}" alt="Picture ${idx + 1}">
        <figcaption class="${revealed ? '' : 'hidden'}">${revealed ? esc(im.answer) : '?'}</figcaption>
      </figure>
      <button class="nav" data-action="pic-next" ${idx === n - 1 ? 'disabled' : ''} aria-label="Next">›</button>
    </div>
    <div class="row center"><button class="primary big" data-action="pic-reveal">${revealed ? 'Hide answer' : 'Reveal answer'}</button></div>`
  );
}

// ---- scoreboard ----

function scoreColumns() {
  return [...allRounds(), { key: 'bonus', name: 'Bonus' }];
}

function teamTotals() {
  const cols = scoreColumns();
  return state.teams.map((_, ti) => cols.reduce((sum, c) => sum + num(state.scores[c.key]?.[ti], 0), 0));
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
    `<div class="panel"><table class="scores">
      <thead><tr><th>Team</th>${cols.map((c) => `<th>${esc(c.name)}</th>`).join('')}<th>Total</th></tr></thead>
      <tbody>${state.teams
        .map(
          (team, ti) => `<tr><td>${esc(team)}</td>${cols
            .map(
              (c) =>
                `<td><input type="number" step="0.5" data-field="score" data-key="${esc(c.key)}" data-team="${ti}" value="${esc(state.scores[c.key]?.[ti] ?? '')}"></td>`,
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

const IMAGE_RE = /\.(jpe?g|png|gif|webp|avif)$/i;
const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

// "03_eiffel-tower.jpg" -> "eiffel tower"
const answerFromFilename = (name) =>
  name
    .replace(/\.[^.]+$/, '')
    .replace(/^\d+[\s._-]*/, '')
    .replace(/[_-]+/g, ' ')
    .trim();

// Build picture rounds from a folder chosen with <input webkitdirectory>.
// Images directly in the folder form one round; each subfolder is its own round.
async function loadPicturesFromFiles(fileList) {
  const groups = new Map(); // subfolder ('' for top level) -> { images: File[], answers: File }
  for (const f of fileList) {
    const parts = (f.webkitRelativePath || f.name).split('/').slice(1); // drop the chosen folder's own name
    if (!parts.length || parts.some((p) => p.startsWith('.'))) continue;
    if (parts.length > 2) continue; // only one level of subfolders
    const sub = parts.length === 2 ? parts[0] : '';
    const name = parts[parts.length - 1];
    const g = groups.get(sub) || { images: [], answers: null };
    groups.set(sub, g);
    if (name.toLowerCase() === 'answers.json') g.answers = f;
    else if (IMAGE_RE.test(name)) g.images.push(f);
  }

  for (const p of pictureRounds) for (const im of p.images) URL.revokeObjectURL(im.src);
  const rounds = [];
  for (const sub of [...groups.keys()].sort(byName)) {
    const g = groups.get(sub);
    if (!g.images.length) continue;
    let answers = {};
    if (g.answers) {
      try {
        answers = JSON.parse(await g.answers.text());
      } catch (e) {
        toast(`Couldn't read answers.json${sub ? ` in ${sub}` : ''}: ${e.message}`, 'error');
      }
    }
    rounds.push({
      id: sub ? `pictures/${sub}` : 'pictures',
      name: sub ? answerFromFilename(sub) || sub : 'Picture Round',
      images: g.images
        .sort((a, b) => byName(a.name, b.name))
        .map((f) => ({
          key: sub ? `${sub}/${f.name}` : f.name,
          src: URL.createObjectURL(f),
          answer: answers[f.name] ?? answerFromFilename(f.name),
        })),
    });
  }
  pictureRounds = rounds;
  render();
  const count = rounds.reduce((n, p) => n + p.images.length, 0);
  toast(count ? `Loaded ${count} picture(s) in ${rounds.length} round(s)` : 'No images found in that folder', count ? 'info' : 'error');
}

async function loadTracks(ri) {
  const r = state.musicRounds[ri];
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
function playClip(ri, idx) {
  const r = state.musicRounds[ri];
  const t = r?.tracks[idx];
  if (!t) return;
  if (!sp.loggedIn()) return toast('Log in to Spotify on the Setup tab first.', 'error');
  now = {
    roundId: r.id,
    roundIdx: ri,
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

const stopsAtClipEnd = () => state.musicRounds[now?.roundIdx]?.stopAtClipEnd !== false;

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
  'add-round': () => {
    state.musicRounds.push(newMusicRound());
    save();
    render();
  },
  'delete-round': (d) => {
    const r = state.musicRounds[d.round];
    if (!confirm(`Remove "${r.name}"? Its scores are kept but hidden.`)) return;
    state.musicRounds.splice(d.round, 1);
    save();
    render();
  },
  'load-tracks': (d) => loadTracks(+d.round),
  'apply-defaults': (d) => {
    const r = state.musicRounds[d.round];
    for (const t of r.tracks) {
      t.start = clamp(r.defaultStart, 0, Math.max(0, Math.floor(t.durationMs / 1000 - r.defaultClip)));
      t.clip = r.defaultClip;
    }
    save();
    render();
  },
  reset: () => {
    if (!confirm('Clear all scores and hide every answer?')) return;
    state.scores = {};
    state.pictureRevealed = {};
    for (const r of state.musicRounds) for (const t of r.tracks) t.revealed = false;
    save();
    render();
  },
  play: (d) => playClip(+d.round, +d.track),
  reveal: (d) => {
    const t = state.musicRounds[d.round].tracks[d.track];
    t.revealed = !t.revealed;
    save();
    render();
  },
  'reveal-all': (d) => {
    const r = state.musicRounds[d.round];
    const show = !r.tracks.every((t) => t.revealed);
    r.tracks.forEach((t) => (t.revealed = show));
    save();
    render();
  },
  'toggle-pause': togglePause,
  replay: () => now && playClip(now.roundIdx, now.idx),
  stop: () => {
    sp.pause();
    now = null;
    render();
  },
  'pic-prev': () => movePicture(-1),
  'pic-next': () => movePicture(1),
  'pic-reveal': () => {
    const p = currentPictureRound();
    const im = p.images[clamp(state.pictureIndex[p.id] || 0, 0, p.images.length - 1)];
    state.pictureRevealed[im.key] = !state.pictureRevealed[im.key];
    save();
    render();
  },
  'pic-reveal-all': () => {
    const p = currentPictureRound();
    const show = !p.images.every((im) => state.pictureRevealed[im.key]);
    p.images.forEach((im) => (state.pictureRevealed[im.key] = show));
    save();
    render();
  },
  'pic-grid': () => {
    const p = currentPictureRound();
    state.pictureGrid[p.id] = !state.pictureGrid[p.id];
    save();
    render();
  },
  'pic-goto': (d) => {
    const p = currentPictureRound();
    state.pictureIndex[p.id] = +d.index;
    state.pictureGrid[p.id] = false;
    save();
    render();
  },
  'toggle-leaderboard': () => {
    state.leaderboard = !state.leaderboard;
    save();
    render();
  },
};

function currentPictureRound() {
  return allRounds().find((r) => r.key === state.view && r.type === 'pic')?.ref;
}

function movePicture(delta) {
  const p = currentPictureRound();
  if (!p || state.pictureGrid[p.id]) return;
  state.pictureIndex[p.id] = clamp((state.pictureIndex[p.id] || 0) + delta, 0, p.images.length - 1);
  save();
  render();
}

document.addEventListener('click', (e) => {
  const seekBar = e.target.closest('#np-seek');
  if (seekBar && now) {
    const rect = seekBar.getBoundingClientRect();
    return seekTo(clamp((e.clientX - rect.left) / rect.width, 0, 1) * now.durationMs);
  }
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  actions[el.dataset.action]?.(el.dataset);
});

// Inputs: save on change without re-rendering (so typing doesn't lose focus).
document.addEventListener('change', (e) => {
  const el = e.target;
  const d = el.dataset;
  const r = d.round !== undefined ? state.musicRounds[d.round] : null;
  switch (d.field) {
    case 'pick-pictures':
      loadPicturesFromFiles(el.files);
      el.value = ''; // allow choosing the same folder again
      return;
    case 'teams':
      state.teams = el.value.split('\n').map((s) => s.trim()).filter(Boolean);
      break;
    case 'show-names':
      state.showNames = el.checked;
      save();
      return render();
    case 'round-name':
      r.name = el.value.trim() || r.name;
      save();
      return render();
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
    default:
      return;
  }
  save();
});

document.addEventListener('input', (e) => {
  const d = e.target.dataset;
  if (d.field !== 'score') return;
  (state.scores[d.key] ??= {})[d.team] = e.target.value === '' ? '' : num(e.target.value, 0);
  save();
  teamTotals().forEach((t, ti) => {
    const cell = $(`#total-${ti}`);
    if (cell) cell.textContent = t;
  });
});

document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select') || e.metaKey || e.ctrlKey) return;
  if (e.key === 'ArrowRight') movePicture(1);
  else if (e.key === 'ArrowLeft') movePicture(-1);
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
  render();
  startPlayer();
})();
