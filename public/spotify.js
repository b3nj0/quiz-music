// Spotify login (Authorization Code + PKCE, no client secret), Web API calls,
// and the Web Playback SDK player that turns this page into a Spotify device.
import { CLIENT_ID } from './config.js';

// The folder this page is served from, e.g. http://127.0.0.1:8888/ or
// https://<user>.github.io/quiz-music/. Must be listed in the Spotify app's Redirect URIs.
export const REDIRECT_URI = new URL('.', location.href).href;
const SCOPES = [
  'streaming',
  'user-read-email',
  'user-read-private',
  'user-read-playback-state',
  'user-modify-playback-state',
  'playlist-read-private',
  'playlist-read-collaborative',
].join(' ');
const TOKEN_KEY = 'quiz.spotifyTokens';

export const clientIdMissing = () => !CLIENT_ID || CLIENT_ID.startsWith('PASTE_');

let tokens = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null');
const saveTokens = () => localStorage.setItem(TOKEN_KEY, JSON.stringify(tokens));

const b64url = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

export const loggedIn = () => !!tokens;

export function logout() {
  tokens = null;
  localStorage.removeItem(TOKEN_KEY);
}

export async function login() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(64)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  sessionStorage.setItem('quiz.pkceVerifier', verifier);
  sessionStorage.setItem('quiz.pkceState', state);
  location.href =
    'https://accounts.spotify.com/authorize?' +
    new URLSearchParams({
      response_type: 'code',
      client_id: CLIENT_ID,
      scope: SCOPES,
      redirect_uri: REDIRECT_URI,
      code_challenge_method: 'S256',
      code_challenge: challenge,
      state,
    });
}

async function tokenRequest(params) {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...params }),
  });
  if (!r.ok) throw new Error(`Spotify login failed (${r.status}): ${await r.text()}`);
  const j = await r.json();
  tokens = {
    access: j.access_token,
    refresh: j.refresh_token || tokens?.refresh,
    expires: Date.now() + (j.expires_in - 60) * 1000,
  };
  saveTokens();
}

// Call once on page load. Finishes the login if we've just come back from Spotify.
export async function handleRedirect() {
  const p = new URLSearchParams(location.search);
  if (!p.has('code') && !p.has('error')) return;
  history.replaceState({}, '', location.pathname);
  if (p.get('error')) throw new Error(`Spotify login was cancelled or refused: ${p.get('error')}`);
  if (p.get('state') !== sessionStorage.getItem('quiz.pkceState')) {
    throw new Error('Spotify login state did not match. Please try logging in again.');
  }
  await tokenRequest({
    grant_type: 'authorization_code',
    code: p.get('code'),
    redirect_uri: REDIRECT_URI,
    code_verifier: sessionStorage.getItem('quiz.pkceVerifier'),
  });
  sessionStorage.removeItem('quiz.pkceVerifier');
  sessionStorage.removeItem('quiz.pkceState');
}

let refreshing = null;
async function refresh() {
  refreshing ??= tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refresh }).finally(
    () => (refreshing = null),
  );
  return refreshing;
}

export async function getToken() {
  if (!tokens) throw new Error('Not logged in to Spotify');
  if (Date.now() > tokens.expires) await refresh();
  return tokens.access;
}

export async function api(pathOrUrl, opts = {}, retried = false) {
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : `https://api.spotify.com/v1${pathOrUrl}`;
  const r = await fetch(url, {
    ...opts,
    headers: { Authorization: `Bearer ${await getToken()}`, 'Content-Type': 'application/json', ...opts.headers },
  });
  if (r.status === 401 && !retried) {
    await refresh();
    return api(pathOrUrl, opts, true);
  }
  if (!r.ok) {
    let msg = await r.text();
    try {
      msg = JSON.parse(msg).error?.message || msg;
    } catch {}
    const err = new Error(`Spotify ${r.status}: ${msg}`);
    err.status = r.status;
    throw err;
  }
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}

async function paged(firstUrl) {
  const out = [];
  for (let url = firstUrl; url; ) {
    const page = await api(url);
    out.push(...page.items);
    url = page.next;
  }
  return out;
}

// Spotify only lets development-mode apps read the tracks of playlists you
// own or collaborate on, so flag the others.
export async function myPlaylists() {
  const [me, items] = await Promise.all([api('/me'), paged('/me/playlists?limit=50')]);
  return items
    .filter(Boolean)
    .map((p) => ({ id: p.id, name: p.name, loadable: p.owner?.id === me.id || !!p.collaborative }));
}

export async function playlistTracks(playlistId) {
  let items;
  try {
    items = await paged(`/playlists/${playlistId}/items?limit=50`);
  } catch (e) {
    if (e.status !== 404) throw e;
    items = await paged(`/playlists/${playlistId}/tracks?limit=50`); // older endpoint name
  }
  return items
    .map((it) => it.track || it.item)
    .filter((t) => t && t.type === 'track' && t.uri && !t.is_local)
    .map((t) => ({
      uri: t.uri,
      title: t.name,
      artist: (t.artists || []).map((a) => a.name).join(', '),
      art: t.album?.images?.[0]?.url || '',
      durationMs: t.duration_ms,
    }));
}

// ---- Web Playback SDK ----

let player = null;
let deviceId = null;
let ready = null;

// Stop the browser / OS "now playing" widgets from naming the song. The SDK
// sets this metadata itself, so we overwrite it whenever the state changes.
let mediaTitle = 'Family Quiz';
export const setMediaTitle = (t) => (mediaTitle = t || 'Quiz');

export function blankMediaSession() {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: mediaTitle, artist: '', album: '' });
  } catch {}
}

export function initPlayer({ name = 'Family Quiz', onError = () => {}, onState = () => {} } = {}) {
  if (ready) return ready;
  ready = new Promise((resolve, reject) => {
    window.onSpotifyWebPlaybackSDKReady = () => {
      player = new Spotify.Player({
        name,
        volume: 0.8,
        getOAuthToken: (cb) => getToken().then(cb, (e) => onError(e.message)),
      });
      player.addListener('ready', ({ device_id }) => {
        deviceId = device_id;
        resolve(device_id);
      });
      player.addListener('not_ready', () => onError('Spotify player went offline. Reload the page if music stops working.'));
      for (const ev of ['initialization_error', 'authentication_error', 'account_error']) {
        player.addListener(ev, ({ message }) => {
          onError(`${ev.replace('_', ' ')}: ${message}`);
          reject(new Error(message));
        });
      }
      player.addListener('playback_error', ({ message }) => onError(`Playback error: ${message}`));
      player.addListener('player_state_changed', (s) => {
        blankMediaSession();
        onState(s);
      });
      player.connect();
    };
    const s = document.createElement('script');
    s.src = 'https://sdk.scdn.co/spotify-player.js';
    s.onerror = () => reject(new Error('Could not load the Spotify player script. Check your internet connection.'));
    document.head.appendChild(s);
  });
  return ready;
}

export async function playTrack(uri, positionMs = 0) {
  player?.activateElement?.(); // must run inside the click handler for browser autoplay rules
  if (!ready) throw new Error('Spotify player not started');
  const id = await ready;
  const body = JSON.stringify({ uris: [uri], position_ms: Math.max(0, Math.round(positionMs)) });
  try {
    await api(`/me/player/play?device_id=${id}`, { method: 'PUT', body });
  } catch (e) {
    if (e.status !== 404) throw e;
    // A freshly connected device is sometimes not registered yet; give it a moment.
    await new Promise((r) => setTimeout(r, 1200));
    await api(`/me/player/play?device_id=${id}`, { method: 'PUT', body });
  }
  blankMediaSession();
}

export const pause = () => player?.pause();
export const resume = () => player?.resume();
export const seek = (ms) => player?.seek(Math.max(0, Math.round(ms)));
export const getState = () => player?.getCurrentState() ?? Promise.resolve(null);
export const setVolume = (v) => player?.setVolume(v);
export const playerReady = () => !!deviceId;
