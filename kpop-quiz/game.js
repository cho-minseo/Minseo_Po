/* =========================================================
   K-POP 노래 맞히기 · 멀티 (2~4인)
   - 네트워크: PeerJS(WebRTC). 방장 브라우저가 서버 역할(호스트 권한 구조)
   - 음원: 유튜브 IFrame API. 각자 기기에서 같은 시각에 같은 구간 재생
   ========================================================= */

const PEER_PREFIX = 'kpq26-';            // 다른 서비스와 방 ID가 겹치지 않게 붙이는 접두어
const MAX_PLAYERS = 4;
const TEST_VIDEO = '9bZkp7q19f0';        // 로비 소리 테스트용 (문제에는 안 나오는 곡)
const COLORS = ['#ff4fa3', '#3ee0ff', '#ffd84f', '#b6ff4f'];
const POINTS = [3, 2, 1];                // 정답 순서별 점수 (4등 이후 1점)
const REVEAL_MS = 6000;                  // 정답 공개 화면 유지 시간
const COUNTDOWN_MS = 3500;               // 라운드 시작 전 카운트다운
const EMOTES = ['😂', '😱', '🤔', '😭', '🔥', '👏', '🫠', '💀', 'ㅋㅋㅋㅋㅋ', '아 뭐였더라', '이거 안다!!', '이걸 어케 맞혀', '나만 몰라?'];
const EMOJI_COUNT = 8;                   // 앞 8개는 이모지, 나머지는 말풍선

const CATEGORIES = [
  { id: 'all',    label: '전체 K-POP', test: () => true },
  { id: 'girl',   label: '여돌',       test: s => s.gender === 'f' && !s.solo },
  { id: 'boy',    label: '남돌',       test: s => s.gender === 'm' && !s.solo },
  { id: 'g1',     label: '1세대',      test: s => s.gen === 1 },
  { id: 'g2',     label: '2세대',      test: s => s.gen === 2 },
  { id: 'g3',     label: '3세대',      test: s => s.gen === 3 },
  { id: 'g4',     label: '4세대',      test: s => s.gen === 4 },
  { id: 'g5',     label: '5세대',      test: s => s.gen === 5 },
  { id: 'ballad', label: '발라드',     test: s => s.ballad },
];
const SETTING_OPTIONS = {
  rounds: [[5, '5'], [10, '10'], [15, '15'], [20, '20']],
  time:   [[10, '10초'], [15, '15초'], [20, '20초'], [30, '30초']],
  clip:   [[0.2, '0.2초'], [1, '1초'], [3, '3초'], [0, '계속']],
  mode:   [['type', '주관식'], ['choice', '객관식']],
  sound:  [['all', '모두 기기'], ['host', '방장만']],
};

/* ---------------- 유틸 ---------------- */
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const randInt = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
function toast(msg, ms = 2200) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

/* ---------------- 정답 판정 ---------------- */
// 띄어쓰기·대소문자·특수문자를 무시하고 비교 (한글·영문·숫자·한자·일본어만 남김)
const norm = s => String(s).toLowerCase().normalize('NFC')
  .replace(/[^0-9a-zㄱ-ㆎ가-힣一-鿿぀-ヿ]/g, '');

function answerSet(song) {
  const set = new Set();
  const add = s => { const n = norm(s); if (n) set.add(n); };
  add(song.title);
  add(song.title.replace(/\(.*?\)/g, ''));                       // "빨간 맛 (Red Flavor)" → "빨간 맛"
  (song.title.match(/\((.*?)\)/g) || []).forEach(p => add(p.slice(1, -1))); // → "Red Flavor"
  (song.aliases || []).forEach(add);
  return set;
}

function levenshtein(a, b) {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]; dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

function isCorrect(guess, song) {
  const g = norm(guess);
  if (!g) return false;
  for (const c of answerSet(song)) {
    if (g === c) return true;
    if (c.length >= 5 && levenshtein(g, c) <= 1) return true;   // 긴 제목은 오타 1글자 허용
  }
  return false;
}

// 초성 힌트: 한글은 초성, 영어는 단어 첫 글자만 보여줌 ("Hype Boy" → "H___ B__")
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
function chosungHint(title) {
  const base = title.replace(/\s*\(.*?\)\s*/g, ' ').trim() || title;
  return base.split(' ').map(word => {
    let firstLatin = true;
    return [...word].map(ch => {
      const code = ch.charCodeAt(0) - 0xac00;
      if (code >= 0 && code < 11172) return CHO[Math.floor(code / 588)];
      if (/[a-z]/i.test(ch)) { if (firstLatin) { firstLatin = false; return ch.toUpperCase(); } return '_'; }
      return ch;
    }).join('');
  }).join(' ');
}

function buildPool(cats) {
  const tests = CATEGORIES.filter(c => cats.includes(c.id)).map(c => c.test);
  return window.SONGS.filter(s => tests.some(t => t(s)));
}

/* =========================================================
   네트워크
   ========================================================= */
const net = {
  peer: null,
  isHost: false,
  myId: null,
  conns: new Map(),      // (방장) 참가자 id → DataConnection
  hostConn: null,        // (참가자) 방장과의 연결
  offset: 0,             // 방장 시계 - 내 시계 (ms)
  bestRtt: Infinity,
};
const hostNow = () => Date.now() + net.offset;

function sendToHost(msg) {
  if (net.isHost) hostRecv(net.myId, msg);
  else if (net.hostConn && net.hostConn.open) net.hostConn.send(msg);
}
function broadcast(msg) {
  net.conns.forEach(c => c.open && c.send(msg));
  clientRecv(msg);
}
function sendTo(id, msg) {
  if (id === net.myId) clientRecv(msg);
  else { const c = net.conns.get(id); if (c && c.open) c.send(msg); }
}

function makeCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // 헷갈리는 I, O, 0, 1 제외
  return Array.from({ length: 4 }, () => A[Math.random() * A.length | 0]).join('');
}

function createRoom(name) {
  const code = makeCode();
  const peer = new Peer(PEER_PREFIX + code);
  net.peer = peer; net.isHost = true;

  peer.on('open', id => {
    net.myId = id;
    room.code = code;
    room.players = [{ id, name, color: COLORS[0], score: 0, audio: false, host: true }];
    clientRecv({ type: 'welcome', id });
    broadcastState();
  });
  peer.on('connection', conn => {
    conn.on('data', d => hostRecv(conn.peer, d, conn));
    conn.on('close', () => removePlayer(conn.peer));
    conn.on('error', () => removePlayer(conn.peer));
  });
  peer.on('error', e => {
    if (e.type === 'unavailable-id') { peer.destroy(); createRoom(name); return; } // 코드 충돌 → 새 코드
    console.warn(e);
    if (!net.myId) leave('서버 연결에 실패했어요. 잠시 후 다시 시도해 주세요');
  });
  peer.on('disconnected', () => peer.reconnect && !peer.destroyed && peer.reconnect());
}

function joinRoom(code, name) {
  const peer = new Peer();
  net.peer = peer; net.isHost = false;
  const fail = setTimeout(() => { if (!net.myId) leave('연결 시간이 초과됐어요. 코드를 다시 확인해 주세요'); }, 10000);

  peer.on('open', () => {
    const conn = peer.connect(PEER_PREFIX + code, { reliable: true });
    net.hostConn = conn;
    conn.on('open', () => conn.send({ type: 'hello', name }));
    conn.on('data', d => { if (d.type === 'welcome') clearTimeout(fail); clientRecv(d); });
    conn.on('close', () => { if (net.peer === peer) leave('방장과 연결이 끊겼어요'); });
  });
  peer.on('error', e => {
    clearTimeout(fail);
    if (net.peer !== peer) return;
    if (e.type === 'peer-unavailable') leave('방을 찾을 수 없어요. 코드를 확인해 주세요');
    else if (!net.myId) leave('연결에 실패했어요 (' + e.type + ')');
  });
}

// 방장과 내 기기 시계 차이 측정 → 모두 같은 순간에 노래가 시작되도록 맞춤
function syncClock() {
  let n = 0;
  const tick = () => { sendToHost({ type: 'ping', t: Date.now() }); if (++n < 5) setTimeout(tick, 300); };
  tick();
}

function leave(reason) {
  audio.stop();
  clearInterval(ui.loop);
  if (room.timer) clearTimeout(room.timer);
  if (room.nextTimer) clearTimeout(room.nextTimer);
  const p = net.peer;
  Object.assign(net, { peer: null, isHost: false, myId: null, hostConn: null, offset: 0, bestRtt: Infinity });
  net.conns = new Map();
  Object.assign(room, freshRoom());
  ui.state = null; ui.round = null;
  if (p && !p.destroyed) p.destroy();
  showScreen('home');
  history.replaceState(null, '', location.pathname);
  if (reason) toast(reason, 3000);
}

/* =========================================================
   방장(호스트) 로직 — 점수·정답 판정은 전부 방장이 결정
   ========================================================= */
function freshRoom() {
  return {
    code: '', phase: 'lobby',
    settings: { cats: ['all'], rounds: 10, time: 20, mode: 'type', sound: 'all', clip: 0 },
    players: [], queue: [], idx: 0, r: null, timer: null, nextTimer: null, history: [],
  };
}
const room = freshRoom();

function publicState() {
  return {
    type: 'state', code: room.code, phase: room.phase, settings: room.settings,
    players: room.players.map(({ id, name, color, score, audio, host }) => ({ id, name, color, score, audio, host })),
  };
}
const broadcastState = () => broadcast(publicState());
const scoresMsg = () => ({ type: 'scores', players: publicState().players });

function hostRecv(from, msg, conn) {
  const me = from === net.myId;
  const player = room.players.find(p => p.id === from);
  switch (msg.type) {
    case 'hello': {
      const reject = reason => { conn.send({ type: 'reject', reason }); setTimeout(() => conn.close(), 500); };
      if (room.phase !== 'lobby') return reject('이미 게임이 진행 중이에요');
      if (room.players.length >= MAX_PLAYERS) return reject('방이 꽉 찼어요 (최대 4명)');
      let name = String(msg.name || '손님').slice(0, 8);
      while (room.players.some(p => p.name === name)) name = name.slice(0, 7) + randInt(1, 9);
      const used = room.players.map(p => p.color);
      net.conns.set(from, conn);
      room.players.push({ id: from, name, color: COLORS.find(c => !used.includes(c)), score: 0, audio: false, host: false });
      sendTo(from, { type: 'welcome', id: from });
      broadcast({ type: 'feed', kind: 'sys', text: `${name} 님이 들어왔어요` });
      broadcastState();
      break;
    }
    case 'ping': sendTo(from, { type: 'pong', t: msg.t, h: Date.now() }); break;
    case 'audio': if (player) { player.audio = !!msg.ok; broadcastState(); } break;
    case 'settings':
      if (me && room.phase === 'lobby') { Object.assign(room.settings, msg.settings); broadcastState(); }
      break;
    case 'start': if (me && room.phase === 'lobby') startGame(); break;
    case 'again': if (me && room.phase === 'end') { room.phase = 'lobby'; room.players.forEach(p => p.score = 0); broadcastState(); } break;
    case 'guess': if (player) handleGuess(player, msg.text); break;
    case 'pick': if (player) handlePick(player, msg.i); break;
    case 'yterror': if (me) replaceBrokenSong(); break;
    case 'emote': {
      // 도배 방지: 1인당 0.5초에 1번
      const now = Date.now();
      if (!player || !Number.isInteger(msg.e) || !EMOTES[msg.e] || now - (player.lastEmote || 0) < 500) break;
      player.lastEmote = now;
      broadcast({ type: 'emote', e: msg.e, name: player.name, color: player.color });
      break;
    }
    case 'replay': {
      // '방장만' 소리 모드에서 참가자가 다시 듣기를 누르면 방장 기기에서 재생
      const now = Date.now(), r = room.r;
      if (!player || !r || r.done || now < r.t0 || now - (player.lastReplay || 0) < 1000) break;
      player.lastReplay = now;
      broadcast({ type: 'replayed', name: player.name, color: player.color });
      break;
    }
  }
}

function removePlayer(id) {
  const p = room.players.find(x => x.id === id);
  if (!p) return;
  room.players = room.players.filter(x => x.id !== id);
  net.conns.delete(id);
  broadcast({ type: 'feed', kind: 'sys', text: `${p.name} 님이 나갔어요` });
  broadcastState();
  if (room.phase === 'playing') { broadcast(scoresMsg()); checkRoundDone(); }
}

function startGame() {
  const pool = shuffle(buildPool(room.settings.cats));
  if (!pool.length) return toast('카테고리를 하나 이상 골라 주세요');
  room.queue = pool.slice(0, Math.min(room.settings.rounds, pool.length));
  room.spare = pool.slice(room.queue.length);            // 재생 안 되는 곡 대체용
  room.pool = pool;
  room.players.forEach(p => p.score = 0);
  room.idx = 0; room.history = [];
  room.phase = 'playing';
  broadcastState();
  nextRound();
}

function nextRound() {
  if (room.idx >= room.queue.length) return endGame();
  const s = room.settings;
  const song = room.queue[room.idx];
  const start = song.start ?? randInt(40, 70);       // 시작 지점: 지정 없으면 40~70초 사이 랜덤(대개 1절 후렴 근처)
  const t0 = Date.now() + COUNTDOWN_MS;
  const r = { song, start, t0, endAt: t0 + s.time * 1000, correct: [], out: [], done: false, answer: -1, choices: null };

  if (s.mode === 'choice') {
    // 오답 보기: 같은 카테고리 곡 우선, 부족하면 전체에서
    const others = shuffle(room.pool.filter(x => x !== song && x.title !== song.title));
    const extra = shuffle(window.SONGS.filter(x => x !== song && !others.includes(x)));
    r.choices = shuffle([song, ...others.concat(extra).slice(0, 3)]);
    r.answer = r.choices.indexOf(song);
  }
  room.r = r;
  broadcast({
    type: 'round', idx: room.idx, total: room.queue.length,
    videoId: song.videoId, start, t0, time: s.time, mode: s.mode, sound: s.sound, clip: s.clip,
    hint1: chosungHint(song.title), hint2: song.artist,
    choices: r.choices && r.choices.map(c => ({ title: c.title, artist: c.artist })),
  });
  clearTimeout(room.timer);
  room.timer = setTimeout(endRound, r.endAt - Date.now());
}

// 방장 기기에서 영상이 재생 불가(삭제·임베드 금지 등)면 남은 곡으로 바꿔서 같은 라운드를 다시 시작
function replaceBrokenSong() {
  const r = room.r;
  if (!r || r.done || Date.now() > r.t0 + 2000 || !room.spare.length) return;
  room.queue[room.idx] = room.spare.shift();
  broadcast({ type: 'feed', kind: 'sys', text: '재생할 수 없는 곡이라 다른 곡으로 바꿨어요' });
  nextRound();
}

function judge(player, ok) {
  const r = room.r;
  if (ok) {
    const pts = POINTS[r.correct.length] ?? 1;
    player.score += pts;
    r.correct.push(player.id);
    broadcast({ type: 'feed', kind: 'correct', name: player.name, color: player.color, pts, rank: r.correct.length });
    sendTo(player.id, { type: 'judge', ok: true, pts });
  } else {
    sendTo(player.id, { type: 'judge', ok: false });
  }
  broadcast({ ...scoresMsg(), correct: r.correct, out: r.out });
  checkRoundDone();
}

function canAnswer(player) {
  const r = room.r;
  return r && !r.done && Date.now() >= r.t0 - 300 && !r.correct.includes(player.id) && !r.out.includes(player.id);
}

function handleGuess(player, text) {
  if (!canAnswer(player) || room.settings.mode !== 'type') return;
  text = String(text || '').trim().slice(0, 40);
  if (!text) return;
  if (isCorrect(text, room.r.song)) judge(player, true);
  else broadcast({ type: 'feed', kind: 'wrong', name: player.name, color: player.color, text });
}

function handlePick(player, i) {
  if (!canAnswer(player) || room.settings.mode !== 'choice') return;
  if (i === room.r.answer) return judge(player, true);
  room.r.out.push(player.id);                       // 객관식은 기회 1번
  broadcast({ type: 'feed', kind: 'wrong', name: player.name, color: player.color, text: room.r.choices[i]?.title || '?' });
  judge(player, false);
}

function checkRoundDone() {
  const r = room.r;
  if (!r || r.done || room.phase !== 'playing') return;
  const finished = room.players.every(p => r.correct.includes(p.id) || r.out.includes(p.id));
  if (finished && room.players.length) { clearTimeout(room.timer); room.timer = setTimeout(endRound, 700); }
}

function endRound() {
  const r = room.r;
  if (!r || r.done) return;
  r.done = true;
  clearTimeout(room.timer);
  const names = r.correct.map(id => room.players.find(p => p.id === id)?.name).filter(Boolean);
  room.history.push({ title: r.song.title, artist: r.song.artist, who: names[0] || null });
  broadcast({
    type: 'reveal', title: r.song.title, artist: r.song.artist, videoId: r.song.videoId,
    winners: names, answer: r.answer, last: room.idx + 1 >= room.queue.length,
  });
  broadcast(scoresMsg());
  room.idx++;
  room.nextTimer = setTimeout(nextRound, REVEAL_MS);
}

function endGame() {
  room.phase = 'end';
  room.r = null;
  broadcast({ type: 'end', players: publicState().players, history: room.history });
  broadcastState();
}

/* =========================================================
   유튜브 플레이어
   ========================================================= */
const audio = {
  player: null, ready: false, mode: 'idle', start: 0, volume: 80, active: false,
  clipMs: 0, clipTimer: null,
  apiPromise: null,

  loadApi() {
    if (this.apiPromise) return this.apiPromise;
    this.apiPromise = new Promise(res => {
      if (window.YT && YT.Player) return res();
      window.onYouTubeIframeAPIReady = res;
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(s);
    });
    return this.apiPromise;
  },

  async init() {
    if (this.player) return;
    await this.loadApi();
    this.player = new YT.Player('yt', {
      videoId: TEST_VIDEO,
      playerVars: { playsinline: 1, rel: 0, controls: 1, disablekb: 1, fs: 0, iv_load_policy: 3, modestbranding: 1, start: 60 },
      events: {
        onReady: () => { this.ready = true; this.player.setVolume(this.volume); },
        onStateChange: e => this.onState(e.data),
        onError: e => this.onError(e.data),
      },
    });
  },

  onState(state) {
    if (state !== YT.PlayerState.PLAYING) return;
    if (this.mode === 'preload') {           // 미리 버퍼링만 하고 멈춰 둠
      this.player.pauseVideo();
      this.player.seekTo(this.start, true);
      this.mode = 'loaded';
    } else if (this.mode === 'clip') {
      // 실제로 소리가 나기 시작한 순간부터 clipMs만큼만 재생하고 시작 지점으로 되감기
      clearTimeout(this.clipTimer);
      this.clipTimer = setTimeout(() => {
        if (this.mode !== 'clip') return;
        this.player.pauseVideo();
        this.player.seekTo(this.start, true);
        this.mode = 'loaded';
        if (ui.round && !ui.round.revealed) $('#replayBtn').classList.add('pulse');
      }, this.clipMs);
    } else if (this.mode === 'idle' && ui.screen === 'lobby') {
      markAudioOk();                          // 로비에서 실제로 재생됐다 = 이 기기는 소리 OK
    }
  },

  onError(code) {
    console.warn('YT error', code);
    if (ui.screen === 'game') {
      if (net.isHost) sendToHost({ type: 'yterror' });
      else toast('이 기기에서 재생할 수 없는 곡이에요');
    }
  },

  preload(videoId, start) {
    if (!this.ready) return;
    this.start = start; this.mode = 'preload'; this.active = true;
    this.player.mute();
    this.player.loadVideoById({ videoId, startSeconds: start });
  },

  // clipMs = 0이면 끝까지 계속 재생, 아니면 그 길이만 재생 (다시 듣기도 이 함수)
  play(clipMs = 0) {
    if (!this.ready || !this.active) return;
    clearTimeout(this.clipTimer);
    // 이미 재생 중이면 한 번 멈춰야 PLAYING 이벤트가 다시 와서 짧게 듣기 타이머가 정확히 시작됨
    if (clipMs && this.player.getPlayerState() === YT.PlayerState.PLAYING) this.player.pauseVideo();
    this.clipMs = clipMs;
    this.mode = clipMs ? 'clip' : 'play';
    this.player.seekTo(this.start, true);
    this.player.unMute();
    this.player.setVolume(this.volume);
    this.player.playVideo();
  },

  // 정답 공개 때: 짧게 듣기 모드였어도 이어서 쭉 틀어 줌
  playOn() {
    if (!this.ready || !this.active) return;
    clearTimeout(this.clipTimer);
    if (this.mode === 'play') return;
    this.mode = 'play';
    this.player.unMute();
    this.player.setVolume(this.volume);
    this.player.playVideo();
  },

  stop() {
    clearTimeout(this.clipTimer);
    this.active = false; this.mode = 'idle';
    if (this.ready) this.player.pauseVideo();
  },

  setVolume(v) { this.volume = v; if (this.ready) this.player.setVolume(v); },
};

function markAudioOk() {
  if (ui.audioOk) return;
  ui.audioOk = true;
  $('#audioStatus').textContent = '✓ 소리 확인 완료';
  $('#audioStatus').classList.add('ok');
  sendToHost({ type: 'audio', ok: true });
}

/* =========================================================
   화면(UI)
   ========================================================= */
const ui = { screen: 'home', state: null, round: null, loop: null, audioOk: false, myCorrect: false, hintShown: 0 };

function showScreen(id) {
  ui.screen = id;
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id));
  $('#topRight').textContent = ui.state ? `방 ${ui.state.code}` : '';
  placeStage();
  window.scrollTo(0, 0);
}

// 유튜브 iframe은 DOM에서 옮기면 새로 로드되어 소리 권한이 풀리므로, 위치만 슬롯에 맞춰 덮어씌움
function placeStage() {
  const stage = $('#stage');
  const slot = document.querySelector('.screen.active .stage-slot');
  if (!slot) { stage.classList.add('off'); return; }
  const r = slot.getBoundingClientRect(), app = $('#app').getBoundingClientRect();
  stage.classList.remove('off');
  Object.assign(stage.style, { left: r.left - app.left + 'px', top: r.top - app.top + 'px', width: r.width + 'px', height: r.height + 'px' });
}
new ResizeObserver(placeStage).observe($('#app'));
window.addEventListener('resize', placeStage);

function setCover(html, cls = '') {
  const c = $('#cover');
  c.className = 'show ' + cls;
  c.style.backgroundImage = '';
  $('#coverInner').innerHTML = html;
}
function hideCover() { $('#cover').className = ''; }

/* ---------- 메시지 수신 (모든 참가자 공통, 방장 포함) ---------- */
function clientRecv(m) {
  switch (m.type) {
    case 'welcome':
      net.myId = m.id;
      ui.audioOk = false;
      $('#audioStatus').textContent = '아직 확인 전'; $('#audioStatus').classList.remove('ok');
      history.replaceState(null, '', '?room=' + (room.code || $('#codeInput').value.toUpperCase()));
      audio.init();
      if (!net.isHost) syncClock();
      break;
    case 'reject': leave(m.reason); break;
    case 'pong': {
      const now = Date.now(), rtt = now - m.t;
      if (rtt < net.bestRtt) { net.bestRtt = rtt; net.offset = m.h + rtt / 2 - now; }
      break;
    }
    case 'state': onState(m); break;
    case 'round': onRound(m); break;
    case 'feed': addFeed(m); break;
    case 'scores': renderScores(m.players, m.correct, m.out); break;
    case 'judge': onJudge(m); break;
    case 'reveal': onReveal(m); break;
    case 'end': onEnd(m); break;
    case 'emote': showEmote(m); break;
    case 'replayed':
      addFeed({ kind: 'sys', text: `🔁 ${m.name} 님이 다시 듣기` });
      if (net.isHost && ui.round && !ui.round.revealed) audio.play(ui.round.clip * 1000);
      break;
  }
}

/* ---------- 로비 ---------- */
function onState(s) {
  const prevPhase = ui.state?.phase;
  ui.state = s;
  if (s.phase === 'lobby') {
    if (ui.screen !== 'lobby') { audio.stop(); hideCover(); showScreen('lobby'); }
    renderLobby(s);
  }
  if (s.phase === 'playing' && prevPhase !== 'playing') $('#feed').innerHTML = '';
}

function renderLobby(s) {
  $('#roomCode').textContent = s.code;
  $('#topRight').textContent = '방 ' + s.code;
  $('#playerCount').textContent = `${s.players.length}/${MAX_PLAYERS}`;
  const list = s.players.map(p => `
    <li><span class="avatar" style="background:${p.color}">${esc(p.name[0])}</span>
      <span class="name">${esc(p.name)}</span>
      ${p.host ? '<span class="tag host">방장</span>' : ''}${p.id === net.myId ? '<span class="tag me">나</span>' : ''}
      <span title="소리 확인">${s.settings.sound === 'host' && !p.host ? '' : (p.audio ? '🔊' : '🔇')}</span></li>`);
  for (let i = s.players.length; i < MAX_PLAYERS; i++) list.push('<li class="empty">빈 자리 — 방 코드를 알려 주세요</li>');
  $('#playerList').innerHTML = list.join('');

  const host = net.isHost;
  $('#settingsPanel').classList.toggle('locked', !host);
  $('#settingsOwner').textContent = host ? '방장만 바꿀 수 있어요' : '방장이 정하는 중';
  $('#catChips').innerHTML = CATEGORIES.map(c => {
    const n = window.SONGS.filter(c.test).length;
    return `<button class="chip ${s.settings.cats.includes(c.id) ? 'on' : ''}" data-cat="${c.id}">${c.label}<small>${n}</small></button>`;
  }).join('');
  document.querySelectorAll('.seg').forEach(seg => {
    const key = seg.dataset.key;
    seg.innerHTML = SETTING_OPTIONS[key].map(([v, l]) =>
      `<button class="${s.settings[key] === v ? 'on' : ''}" data-v="${v}">${l}</button>`).join('');
  });
  const pool = buildPool(s.settings.cats).length;
  const info = $('#poolInfo');
  info.classList.toggle('warn', pool < s.settings.rounds);
  info.textContent = pool === 0 ? '카테고리를 하나 이상 골라 주세요'
    : pool < s.settings.rounds ? `선택한 카테고리에 ${pool}곡뿐이라 ${pool}문제만 나와요`
    : `선택한 카테고리: ${pool}곡 중 ${s.settings.rounds}곡 랜덤 출제`;

  const needSound = s.settings.sound === 'all' || host;
  $('#soundHint').textContent = needSound ? '▶ 눌러서 소리가 나면 OK' : '이 모드에선 방장 기기에서만 소리가 나요';
  $('#startBtn').style.display = host ? '' : 'none';
  $('#startBtn').disabled = pool === 0;
  $('#startBtn').textContent = s.players.length < 2 ? '혼자 시작 (2~4명 권장)' : `${s.players.length}명으로 게임 시작`;
  $('#waitText').style.display = host ? 'none' : '';
}

function changeSetting(patch) {
  if (!net.isHost) return;
  sendToHost({ type: 'settings', settings: patch });
}

$('#catChips').addEventListener('click', e => {
  const b = e.target.closest('.chip'); if (!b || !net.isHost) return;
  const id = b.dataset.cat;
  let cats = ui.state.settings.cats.slice();
  if (id === 'all') cats = ['all'];
  else {
    cats = cats.filter(c => c !== 'all');
    cats = cats.includes(id) ? cats.filter(c => c !== id) : [...cats, id];
    if (!cats.length) cats = ['all'];
  }
  changeSetting({ cats });
});
document.querySelectorAll('.seg').forEach(seg => seg.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !net.isHost) return;
  const key = seg.dataset.key;
  const opt = SETTING_OPTIONS[key].find(([v]) => String(v) === b.dataset.v);
  changeSetting({ [key]: opt[0] });
}));

/* ---------- 게임 진행 ---------- */
function onRound(m) {
  ui.round = { ...m, myCorrect: false, out: false, hintShown: 0, started: false, revealed: false };
  $('#replayBtn').disabled = true;
  $('#replayBtn').classList.remove('pulse');
  if (ui.screen !== 'game') showScreen('game');
  $('#roundLabel').textContent = `${m.idx + 1} / ${m.total}`;
  $('#hints').innerHTML = '';
  if (m.idx === 0) $('#feed').innerHTML = '';
  addFeed({ kind: 'sys', text: `── ${m.idx + 1}번째 곡 ──` });
  renderScores(ui.state.players, [], []);

  const typeMode = m.mode === 'type';
  $('#guessForm').classList.toggle('hidden', !typeMode);
  $('#choices').classList.toggle('hidden', typeMode);
  $('#guessInput').value = '';
  $('#guessInput').disabled = true;
  if (!typeMode) {
    $('#choices').innerHTML = m.choices.map((c, i) =>
      `<button class="choice" data-i="${i}" disabled><b>${esc(c.title)}</b><span>${esc(c.artist)}</span></button>`).join('');
  }

  ui.playsSound = m.sound === 'all' || net.isHost;
  if (ui.playsSound) audio.preload(m.videoId, m.start);
  else audio.stop();

  clearInterval(ui.loop);
  ui.lastCount = null;
  ui.loop = setInterval(tickRound, 100);
  tickRound();
}

function tickRound() {
  const m = ui.round; if (!m) return;
  const now = hostNow();
  if (now < m.t0) {
    const n = Math.ceil((m.t0 - now) / 1000);
    if (n !== ui.lastCount) { ui.lastCount = n; setCover(`<div class="count">${Math.min(n, 3)}</div><div class="cover-msg">곧 노래가 나와요</div>`); }
    $('#timerFill').style.transform = 'scaleX(1)';
    return;
  }
  if (!m.started) {
    m.started = true;
    if (ui.playsSound) audio.play(m.clip * 1000);
    $('#replayBtn').disabled = false;
    const msg = !ui.playsSound ? '방장 기기에서 재생 중' : m.clip ? `딱 ${m.clip}초만 들려줘요!` : '무슨 노래일까?';
    setCover(`<div class="disc"></div><div class="eq"><i></i><i></i><i></i><i></i><i></i></div>
      <div class="cover-msg">${msg}</div>`);
    if (m.mode === 'type') { $('#guessInput').disabled = false; $('#guessInput').focus({ preventScroll: true }); }
    else document.querySelectorAll('.choice').forEach(b => b.disabled = false);
  }
  const total = m.time * 1000, left = Math.max(0, m.t0 + total - now), ratio = left / total;
  $('#timerFill').style.transform = `scaleX(${ratio})`;
  $('#timerFill').classList.toggle('low', ratio < 0.25);
  if (m.mode === 'type') {
    if (ratio <= 0.6 && m.hintShown < 1) { m.hintShown = 1; addHint(`초성 ${m.hint1}`); }
    if (ratio <= 0.3 && m.hintShown < 2) { m.hintShown = 2; addHint(`가수 ${m.hint2}`); }
  }
}

function addHint(t) { $('#hints').insertAdjacentHTML('beforeend', `<span class="hint-pill">💡 ${esc(t)}</span>`); }

function renderScores(players, correct = [], out = []) {
  if (!players) return;
  if (ui.state) ui.state.players = players;
  $('#scoreBoard').innerHTML = players.map(p => `
    <li class="${correct.includes(p.id) ? 'got' : ''} ${out.includes(p.id) ? 'out' : ''} ${p.id === net.myId ? 'me' : ''}" style="border-top:3px solid ${p.color}">
      <div class="s-name">${esc(p.name)}</div><div class="s-score">${p.score}</div></li>`).join('');
}

function addFeed(m) {
  const feed = $('#feed');
  let html;
  if (m.kind === 'sys') html = `<li class="sys">${esc(m.text)}</li>`;
  else if (m.kind === 'wrong') html = `<li class="wrong"><span class="who" style="color:${m.color}">${esc(m.name)}</span> <span class="txt">${esc(m.text)}</span></li>`;
  else if (m.kind === 'correct') html = `<li class="correct">🎉 <span style="color:${m.color}">${esc(m.name)}</span> ${m.rank}등으로 정답! +${m.pts}</li>`;
  feed.insertAdjacentHTML('beforeend', html);
  while (feed.children.length > 60) feed.firstChild.remove();
  feed.scrollTop = feed.scrollHeight;
}

function onJudge(m) {
  const r = ui.round; if (!r) return;
  if (m.ok) {
    r.myCorrect = true;
    $('#guessInput').disabled = true;
    $('#guessInput').value = '';
    $('#guessInput').placeholder = `정답! +${m.pts}점 — 다른 사람 기다리는 중`;
    toast(`정답! +${m.pts}점`);
  }
  if (r.mode === 'choice') document.querySelectorAll('.choice').forEach(b => b.disabled = true);
}

function onReveal(m) {
  const r = ui.round;
  if (r) r.revealed = true;
  clearInterval(ui.loop);
  $('#replayBtn').disabled = true;
  $('#replayBtn').classList.remove('pulse');
  if (ui.playsSound) audio.playOn();
  $('#guessInput').disabled = true;
  $('#guessInput').placeholder = '노래 제목 입력 (가수 X)';
  $('#timerFill').style.transform = 'scaleX(0)';
  if (r && r.mode === 'choice') {
    document.querySelectorAll('.choice').forEach((b, i) => {
      b.disabled = true;
      if (i === m.answer) b.classList.add('right');
      else if (b.classList.contains('picked')) b.classList.add('wrong');
    });
  }
  const card = `<div class="answer-card"><div class="a-title">${esc(m.title)}</div><div class="a-artist">${esc(m.artist)}</div></div>`;
  if (ui.playsSound && audio.active) setCover(card, 'reveal');      // 재생 중이면 가림막을 걷어 뮤비 공개
  else {
    setCover(card, 'thumb');
    $('#cover').style.backgroundImage = `url(https://i.ytimg.com/vi/${m.videoId}/hqdefault.jpg)`;
  }
  addFeed({ kind: 'sys', text: m.winners.length ? `정답: ${m.title} (${m.winners.join(', ')})` : `정답: ${m.title} — 아무도 못 맞혔어요` });
  if (m.last) setTimeout(() => { if (ui.screen === 'game') audio.stop(); }, REVEAL_MS - 300);
}

function onEnd(m) {
  clearInterval(ui.loop);
  audio.stop();
  hideCover();
  ui.round = null;
  const sorted = m.players.slice().sort((a, b) => b.score - a.score);
  const medals = ['🥇', '🥈', '🥉', '4'];
  let rank = 0;
  $('#ranking').innerHTML = sorted.map((p, i) => {
    if (i === 0 || p.score < sorted[i - 1].score) rank = i;   // 동점은 같은 순위
    return `<li><span class="medal">${medals[rank]}</span><span class="r-name" style="color:${p.color}">${esc(p.name)}${p.id === net.myId ? ' (나)' : ''}</span><span class="r-score">${p.score}</span></li>`;
  }).join('');
  $('#history').innerHTML = m.history.map(h =>
    `<li><b>${esc(h.title)}</b> · ${esc(h.artist)} ${h.who ? `— ${esc(h.who)}` : '— 아무도 못 맞힘'}</li>`).join('');
  $('#againBtn').style.display = net.isHost ? '' : 'none';
  $('#againWait').style.display = net.isHost ? 'none' : '';
  showScreen('result');
}

/* ---------- 입력 이벤트 ---------- */
$('#guessForm').addEventListener('submit', e => {
  e.preventDefault();
  const v = $('#guessInput').value.trim();
  if (!v || $('#guessInput').disabled) return;
  sendToHost({ type: 'guess', text: v });
  $('#guessInput').value = '';
});
$('#choices').addEventListener('click', e => {
  const b = e.target.closest('.choice'); if (!b || b.disabled) return;
  b.classList.add('picked');
  document.querySelectorAll('.choice').forEach(x => x.disabled = true);
  sendToHost({ type: 'pick', i: +b.dataset.i });
});
$('#volume').addEventListener('input', e => audio.setVolume(+e.target.value));
$('#replayBtn').addEventListener('click', () => {
  const r = ui.round;
  if (!r || r.revealed || !r.started) return;
  const now = Date.now();
  if (now - (ui.lastReplay || 0) < 400) return;
  ui.lastReplay = now;
  $('#replayBtn').classList.remove('pulse');
  if (ui.playsSound) audio.play(r.clip * 1000);
  else sendToHost({ type: 'replay' });          // 방장만 소리 모드 → 방장 기기에서 다시 재생
});

/* ---------- 감정표현 ---------- */
document.querySelectorAll('.emote-bar').forEach(bar => {
  bar.innerHTML = EMOTES.map((e, i) => `<button data-e="${i}" class="${i >= EMOJI_COUNT ? 'txt' : ''}">${e}</button>`).join('');
  bar.addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!b || !net.myId) return;
    const now = Date.now();
    if (now - (ui.lastEmote || 0) < 500) return;
    ui.lastEmote = now;
    sendToHost({ type: 'emote', e: +b.dataset.e });
  });
});

function showEmote(m) {
  const layer = $('#emoteLayer');
  const app = $('#app').getBoundingClientRect();
  const b = document.createElement('div');
  b.className = 'bubble' + (m.e >= EMOJI_COUNT ? ' text' : '');
  b.style.left = app.left + 20 + Math.random() * Math.max(40, app.width - 150) + 'px';
  b.style.top = innerHeight * (0.4 + Math.random() * 0.25) + 'px';
  b.style.setProperty('--rot', (Math.random() * 24 - 12).toFixed(1) + 'deg');
  b.innerHTML = `<div class="e" style="border-color:${m.color}">${esc(EMOTES[m.e])}</div><div class="n" style="color:${m.color}">${esc(m.name)}</div>`;
  layer.appendChild(b);
  setTimeout(() => b.remove(), 2500);
  while (layer.children.length > 30) layer.firstChild.remove();
}

function getName() {
  const n = $('#nameInput').value.trim();
  if (!n) { $('#nameInput').focus(); toast('닉네임을 입력해 주세요'); return null; }
  localStorage.setItem('kpq-name', n);
  return n;
}
$('#createBtn').addEventListener('click', () => {
  const name = getName(); if (!name) return;
  audio.loadApi();
  createRoom(name);
});
$('#joinBtn').addEventListener('click', () => {
  const name = getName(); if (!name) return;
  const code = $('#codeInput').value.trim().toUpperCase();
  if (code.length !== 4) { toast('방 코드 4자리를 입력해 주세요'); return; }
  audio.loadApi();
  joinRoom(code, name);
});
$('#codeInput').addEventListener('keydown', e => { if (e.key === 'Enter') $('#joinBtn').click(); });
$('#copyLinkBtn').addEventListener('click', async () => {
  const url = location.origin + location.pathname + '?room=' + ui.state.code;
  try { await navigator.clipboard.writeText(url); toast('초대 링크를 복사했어요'); }
  catch { prompt('이 링크를 친구에게 보내 주세요', url); }
});
$('#testPlayBtn').addEventListener('click', () => {
  if (!audio.ready) return toast('플레이어 준비 중이에요');
  audio.mode = 'idle';
  audio.player.unMute(); audio.player.setVolume(audio.volume); audio.player.playVideo();
});
$('#testStopBtn').addEventListener('click', () => audio.ready && audio.player.pauseVideo());
$('#startBtn').addEventListener('click', () => {
  audio.ready && audio.player.pauseVideo();
  sendToHost({ type: 'start' });
});
$('#againBtn').addEventListener('click', () => sendToHost({ type: 'again' }));
$('#leaveBtn').addEventListener('click', () => leave());
$('#exitBtn').addEventListener('click', () => leave());

// 초기값: 저장된 닉네임, 초대 링크의 방 코드
$('#nameInput').value = localStorage.getItem('kpq-name') || '';
const urlRoom = new URLSearchParams(location.search).get('room');
if (urlRoom) { $('#codeInput').value = urlRoom.toUpperCase().slice(0, 4); }
