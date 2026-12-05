# Family Quiz: music & picture rounds

A quiz page you screen-share on a WhatsApp video call. Music plays from a Spotify Premium
account right inside the page. Track names and artists stay hidden until you click **Reveal**.

It's a plain static web page with no backend. Everything (Spotify login, playback, scores) runs in the browser.
Use it from GitHub Pages, or run it locally.

**Hosted at:** https://b3nj0.github.io/quiz-music/

## 1. Spotify app setup (once, by the app owner)

1. Go to <https://developer.spotify.com/dashboard> and open the app (or **Create app**, ticking **Web API** and **Web Playback SDK**).
2. **Settings → Redirect URIs:** add both of these, exactly as written, including the trailing `/`:
   - `https://b3nj0.github.io/quiz-music/` (hosted)
   - `http://127.0.0.1:8888/` (local; Spotify rejects `localhost`)
3. The Client ID goes in `public/config.js`. It isn't secret; the page logs in with PKCE, so there's no client secret anywhere.

### Letting someone else host (e.g. your partner)

The app is in Spotify's *development mode*, so only accounts you list can log in.

1. In the dashboard, open the app → **User Management** → add their **name and the email of their Spotify account**.
2. They need **Spotify Premium** (the in-browser player requires it).
3. They open the hosted link in Chrome on their laptop and log in with **their own** Spotify account.
   They can then use **their own playlists**. Spotify only lets development-mode apps load playlists the logged-in person created.

Nothing needs installing on their laptop.

## 2. Prepare the quiz (before the call)

Open the page in **Chrome** (or Edge or Firefox; Safari isn't supported by Spotify's player). On the **⚙ Setup** tab:

1. **Quiz title:** type a name (e.g. "Christmas Quiz 2026"). It shows at the top of every screen and in the browser tab.
1. **Log in with Spotify** and wait for "Quiz player: ready ✓".
2. **Teams:** enter one per line.
3. **Rounds:** add them with **+ Round (title only)**, **+ Music round** or **+ Picture round**.
   They appear as tabs in this order and each gets a scoreboard column.
   Use **↑ ↓** to reorder and **Remove round** to delete one you added by mistake (this also removes its scores).
   - **Title only:** for rounds where you read the questions out. The screen shows "Round N", the title, and an optional note (e.g. "10 questions").
4. **Music rounds:** pick a playlist, then **Load tracks**.
   - The dropdown splits playlists into *Your playlists* and *Made by others*. Only your own will load.
     To use someone else's playlist: open it in Spotify, press ⌘A, right-click → **Add to playlist → New playlist**.
   - Set a default start point (to skip intros) and clip length, then click **Apply to all tracks**, or tweak each track. Use **▶ Test** to check them.
   - Untick **Stop at end of clip** to play whole tracks.
   - *Show track names* lets you check the list. **Untick it before you share your screen.**
5. **Picture rounds:** click **+ Add pictures…** and choose one or more images (⌘-click to pick several; you can add more later).
   Type the answer under each picture; it stays hidden until you click **Reveal answer** during the quiz.
   Use **← →** to reorder pictures and **✕** to remove one.
   Pictures are stored in that browser only (never uploaded) and are still there after a reload.

Teams, rounds, tracks, start points, pictures, answers, scores and reveals are all saved in that browser, so a reload loses nothing.
**Reset scores & reveals** starts a fresh game.

## 3. Running the quiz

- **Music round:** **▶ Play** starts the track at its start point. The bar covers the whole track, with the clip shown in gold.
  **Click anywhere on the bar** to jump there. With *Stop at end of clip* ticked it pauses at the end of the gold section,
  and **▶ Continue** carries on. **↺ Replay clip** goes back to the start point. **Space** pauses and resumes.
  **Reveal** on a card shows the album art, title and artist, and **Reveal all** reveals the whole round at the end.
- **Title-only round:** shows the round number and title while you read out the questions.
- **Picture round:** use **‹ ›** or the arrow keys, and **Reveal answer**. **Show all pictures** gives an overview with **Reveal all**.
- **🏆 Scores:** enter points per round (half points allowed, plus a Bonus column). **Show leaderboard** shows the ranking.

Teams write answers on paper and send a photo on WhatsApp after each round.

## 4. Keep the answers off the screen (checklist)

- [ ] In WhatsApp, share **only the Chrome window**, not the whole screen.
- [ ] *Show track names* on Setup is **off**, and you stay off the Setup tab while sharing.
- [ ] Spotify app: **⋯ → Private session** on, so friends can't see the song in Friend Activity.
- [ ] Spotify app: Settings → Display → turn off **"Show desktop notifications when song changes"**.
- [ ] Keep the Spotify app minimised or closed. The page itself is the player.
- [ ] Don't click Chrome's ♫ media button in the toolbar, or press **⌃⌘F** to make Chrome full screen and hide the toolbar.

## 5. Getting the music into the call

**Test first** on a short WhatsApp call with one person: share the Chrome window, play a track, and ask if they hear it clearly.

If they don't, route the Mac's audio into the call with the free **BlackHole** driver:

1. `brew install blackhole-2ch` (or download it from <https://existential.audio/blackhole/>), then restart the Mac.
2. Open **Audio MIDI Setup** (Applications/Utilities) and click **+**:
   - **Multi-Output Device:** tick your **headphones** and **BlackHole 2ch**. Set it as the Mac's sound output.
   - **Aggregate Device:** tick your **microphone** and **BlackHole 2ch**.
3. In WhatsApp's call settings, choose the **Aggregate Device** as the microphone.
4. Wear headphones to avoid echo. Afterwards, switch the Mac's output back.

## Running locally instead (optional)

```sh
node server.js     # then open http://127.0.0.1:8888
```

Saved quiz data belongs to each address, so setup done on the hosted page doesn't appear locally, and vice versa.

## Troubleshooting

| Problem | Fix |
|---|---|
| "INVALID_CLIENT: Invalid redirect URI" | The page's exact address (e.g. `https://b3nj0.github.io/quiz-music/`) must be in the app's Redirect URIs. |
| "User not registered in the Developer Dashboard" / 403 on login | Add that person's Spotify email under the app's **User Management**. |
| Player shows an error | Needs Spotify **Premium** and Chrome, Edge or Firefox (not Safari). |
| Play does nothing the first time | Click Play again. A newly connected player can take a second to register. |
| 403 when loading a playlist | Only playlists the logged-in person created will load. Copy the songs into a new playlist of your own. |
