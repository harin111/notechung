import { playlist } from './playlist.js';

const storageKey = 'ghi-chung.music.v2';

function readPreferences() {
  try {
    return JSON.parse(localStorage.getItem(storageKey)) ?? {};
  } catch {
    return {};
  }
}

function setupPlayer(player, tracks) {
  const audio = player.querySelector('[data-music-audio]');
  const card = player.querySelector('#music-card');
  const title = player.querySelector('[data-music-track]');
  const status = player.querySelector('[data-music-status]');
  const volumeInput = player.querySelector('[data-music-volume]');
  const level = player.querySelector('[data-music-level]');
  const playIcon = player.querySelector('[data-music-play-icon]');
  const pauseIcon = player.querySelector('[data-music-pause-icon]');
  const buttons = Object.fromEntries([...player.querySelectorAll('[data-music-action]')].map((button) => [button.dataset.musicAction, button]));
  const saved = readPreferences();
  const failed = new Set();
  const history = [];
  const messages = {
    idle: 'Chưa phát', paused: 'Đang tạm dừng', loading: 'Đang tải bài…',
    skipping: 'Bỏ qua bài lỗi · Đang tải…', playing: 'Đang phát',
    blocked: 'Nhấn Phát để thử lại', unavailable: 'Không phát được nhạc · Nhấn Phát để thử lại',
  };
  let volume = Number.isFinite(saved.volume) ? Math.round(Math.max(0, Math.min(100, saved.volume))) : 80;
  let wantsPlayback = false;
  let shuffle = true;
  let repeat = false;
  let index = 0;
  let lastPlayedIndex;
  let requestId = 0;
  let state = 'idle';
  let randomPositionForAttempt = false;
  let context;
  let gain;

  audio.volume = 0.5;
  const needsGain = audio.volume !== 0.5;

  function savePreferences() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ enabled: wantsPlayback, volume }));
    } catch {
      return;
    }
  }

  function applyVolume() {
    if (gain) gain.gain.value = volume / 100;
    else audio.volume = volume / 100;
    if (needsGain) audio.muted = volume === 0;
    volumeInput.value = volume;
    level.value = `${volume}%`;
  }

  function unlockVolume() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!needsGain || !AudioContext) return;
    try {
      if (!context) {
        context = new AudioContext();
        const volumeGain = context.createGain();
        context.createMediaElementSource(audio).connect(volumeGain).connect(context.destination);
        gain = volumeGain;
        applyVolume();
      }
      if (context.state !== 'running') context.resume().catch(() => {});
    } catch {
      return;
    }
  }

  function render(nextState) {
    state = nextState;
    title.textContent = tracks[index].title;
    status.textContent = messages[state];
    player.dataset.playing = String(state === 'playing');
    buttons.play.setAttribute('aria-label', wantsPlayback ? 'Tạm dừng nhạc' : 'Phát nhạc');
    buttons.play.title = buttons.play.getAttribute('aria-label');
    playIcon.toggleAttribute('hidden', wantsPlayback);
    pauseIcon.toggleAttribute('hidden', !wantsPlayback);
    buttons.open.setAttribute('aria-label', state === 'playing' ? 'Mở trình phát nhạc Noel (đang phát)' : 'Mở trình phát nhạc Noel');
  }

  function stop(nextState, remember = true) {
    requestId++;
    wantsPlayback = false;
    audio.pause();
    if (remember) savePreferences();
    render(nextState);
  }

  function nextIndex(direction, excluded) {
    if (shuffle) {
      while (direction < 0 && history.length) {
        const previous = history.pop();
        if (previous !== index) return previous;
      }
      const choices = tracks.map((track, position) => position).filter((position) => position !== index && !excluded?.has(position));
      return choices[Math.floor(Math.random() * choices.length)];
    }
    for (let offset = 1; offset < tracks.length; offset++) {
      const position = (index + direction * offset + tracks.length) % tracks.length;
      if (!excluded?.has(position)) return position;
    }
    return undefined;
  }

  function select(position, direction) {
    if (shuffle && direction > 0 && position !== index) history.push(index);
    index = position;
  }

  function skipFailed(randomPosition = false) {
    failed.add(index);
    const excluded = shuffle ? new Set([...failed, lastPlayedIndex]) : failed;
    const position = nextIndex(1, excluded);
    if (position === undefined) {
      stop('unavailable');
      return;
    }
    index = position;
    void playTrack('skipping', randomPosition);
  }

  async function waitForMetadata() {
    if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) return;
    await new Promise((resolve) => {
      const finish = () => {
        audio.removeEventListener('loadedmetadata', finish);
        audio.removeEventListener('error', finish);
        resolve();
      };
      audio.addEventListener('loadedmetadata', finish, { once: true });
      audio.addEventListener('error', finish, { once: true });
    });
  }

  function startAtRandomPosition() {
    const duration = audio.duration;
    if (!Number.isFinite(duration) || duration <= 1) return;
    audio.currentTime = duration * (0.05 + Math.random() * 0.8);
  }

  async function playTrack(nextState = 'loading', randomPosition = false) {
    const attempt = ++requestId;
    randomPositionForAttempt = randomPosition;
    const source = tracks[index].src;
    render(nextState);
    if (audio.getAttribute('src') !== source || audio.error) {
      audio.src = source;
      audio.load();
    }
    else if (audio.ended) audio.currentTime = 0;

    try {
      if (randomPosition) {
        await waitForMetadata();
        startAtRandomPosition();
      }
      await audio.play();
      if (attempt === requestId) {
        lastPlayedIndex = index;
        render('playing');
      }
    } catch (error) {
      if (attempt !== requestId) return;
      if (error.name === 'NotAllowedError' || error.name === 'AbortError') stop('blocked', false);
      else skipFailed(randomPosition);
    }
  }

  function start(randomPosition = false) {
    wantsPlayback = true;
    failed.clear();
    savePreferences();
    unlockVolume();
    void playTrack('loading', randomPosition);
  }

  function startRandom() {
    index = Math.floor(Math.random() * tracks.length);
    start(true);
  }

  function move(direction) {
    const position = nextIndex(direction);
    if (position === undefined) return;
    select(position, direction);
    failed.clear();
    if (wantsPlayback) {
      unlockVolume();
      void playTrack();
    } else render(state === 'idle' ? 'idle' : 'paused');
  }

  function toggleCard(open, restoreFocus = false) {
    card.hidden = !open;
    buttons.open.hidden = open;
    buttons.open.setAttribute('aria-expanded', String(open));
    if (open) buttons.play.focus({ preventScroll: true });
    else if (restoreFocus) buttons.open.focus({ preventScroll: true });
  }

  buttons.open.addEventListener('click', () => {
    toggleCard(true);
  });
  buttons.close.addEventListener('click', () => toggleCard(false, true));
  player.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !card.hidden) toggleCard(false, true);
  });
  document.addEventListener('pointerdown', (event) => {
    if (!card.hidden && !player.contains(event.target)) toggleCard(false);
  });
  function startOnInteraction() {
    if (state !== 'blocked') return;
    document.removeEventListener('pointerdown', startOnInteraction);
    startRandom();
  }
  document.addEventListener('pointerdown', startOnInteraction);
  buttons.play.addEventListener('click', () => wantsPlayback ? stop('paused') : start());
  buttons.next.addEventListener('click', () => move(1));
  buttons.previous.addEventListener('click', () => move(-1));
  buttons.shuffle.addEventListener('click', () => {
    shuffle = !shuffle;
    history.length = 0;
    buttons.shuffle.setAttribute('aria-pressed', String(shuffle));
  });
  buttons.repeat.addEventListener('click', () => {
    repeat = !repeat;
    buttons.repeat.setAttribute('aria-pressed', String(repeat));
  });
  for (const button of [buttons.next, buttons.previous, buttons.shuffle]) button.disabled = tracks.length < 2;
  volumeInput.addEventListener('input', () => {
    volume = Number(volumeInput.value);
    applyVolume();
    savePreferences();
  });

  audio.addEventListener('ended', () => {
    if (!wantsPlayback || !audio.ended) return;
    failed.clear();
    if (!repeat) select(nextIndex(1) ?? index, 1);
    void playTrack();
  });
  audio.addEventListener('error', () => {
    if (wantsPlayback && audio.error) skipFailed(randomPositionForAttempt);
  });
  audio.addEventListener('pause', () => {
    if (state === 'playing' && audio.paused && !audio.ended && !audio.error) stop('paused');
  });

  applyVolume();
  render(state);
  buttons.shuffle.setAttribute('aria-pressed', 'true');
  player.hidden = false;
  startRandom();
}

const player = document.querySelector('.music-player');
if (player && playlist.length) setupPlayer(player, playlist);
