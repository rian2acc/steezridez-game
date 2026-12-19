/* Steezridez multiplayer: PeerJS lobbies over the static GitHub Pages build.
   The host is authoritative. Guests connect with a 6-character lobby code. */
(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const hook = window.__SG_MP || null;
  const PREFIX = 'steezmp1-';
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const MAX_PLAYERS = 4;
  /* TURN relay for strict networks. Put your own TURN credentials here, or set
     window.STEEZY_TURN = { urls, username, credential } before a peer is created.
     Never commit real credentials to the repository. */
  const TURN_PLACEHOLDER = {
    urls: 'turn:YOUR_TURN_HOST:3478',
    username: 'YOUR_TURN_USERNAME',
    credential: 'YOUR_TURN_PASSWORD'
  };
  function activeTurn() {
    const custom = window.STEEZY_TURN;
    const t = custom && custom.urls && custom.username && custom.credential ? custom : TURN_PLACEHOLDER;
    const joined = String(t.urls) + ' ' + String(t.username) + ' ' + String(t.credential);
    return /YOUR_/.test(joined) ? null : { urls: t.urls, username: t.username, credential: t.credential };
  }
  function peerOptions() {
    const iceServers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:global.stun.twilio.com:3478' }
    ];
    const turn = activeTurn();
    if (turn) iceServers.push(turn);
    return { debug: 0, config: { iceServers } };
  }
  const STAGE_FALLBACK = [
    ['docks', 'Container Docks'], ['beach', 'Beach Boulevard'], ['highway', 'Highway'],
    ['underpass', 'Underpass'], ['downtown', 'Downtown Strip'], ['sunset', 'Sunset Cliffs'],
    ['doku', 'Doku City'], ['rue', 'Rue Lumière'], ['palms', 'Palm Heights'], ['xmas', 'Christmas Village']
  ];
  const MAX_MSG_BYTES = 2048;
  const MAX_HOST_MSG_BYTES = 8192;
  const MAX_SCORE_RATE = 170000;
  const MAX_DIST_RATE = 190;
  const MAX_SCORE_TOTAL = 50000000;
  const MAX_DIST_TOTAL = 200000;
  const RIVAL_COLORS = ['#FFD23F', '#5AD1FF', '#FF7AA8', '#A6E8C0'];
  const TICK_MS = 100;
  const MIN_PITCH = -0.8, MAX_PITCH = 1.7;

  const state = {
    role: null,
    peer: null,
    hostConn: null,
    conns: new Map(),
    code: '',
    myId: '',
    myName: 'Rider',
    lastError: '',
    lobby: null,
    match: null,
    result: null,
    tickTimer: null,
    stateTimer: null,
    countdownTimers: [],
    live: new Map(),
    liveRaf: 0,
    liveLast: 0,
    screen: 'home'
  };

  function defaultSettings() {
    return { mode: 'stunt', stage: 'docks', distance: 1000, time: 60 };
  }
  function defaultLobby() {
    return { hostId: '', status: 'lobby', settings: defaultSettings(), players: [] };
  }
  function isPlainMsg(msg, maxBytes) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return false;
    if (typeof msg.t !== 'string') return false;
    try {
      const s = JSON.stringify(msg);
      if (!s || s.length > maxBytes) return false;
    } catch (e) { return false; }
    return true;
  }
  function finiteNum(v) {
    return typeof v === 'number' && isFinite(v) ? v : null;
  }
  function clampNum(v, lo, hi, dflt) {
    const n = finiteNum(v);
    return n === null ? dflt : Math.max(lo, Math.min(hi, n));
  }
  function cleanBike(v) {
    return typeof v === 'string' && /^[a-z0-9]{1,12}$/i.test(v) ? v.toLowerCase() : '';
  }
  function rivalColor(id) {
    if (!state.lobby) return RIVAL_COLORS[0];
    let n = 0;
    for (const p of state.lobby.players) {
      if (p.id === state.myId) continue;
      if (p.id === id) return RIVAL_COLORS[n % RIVAL_COLORS.length];
      n++;
    }
    return RIVAL_COLORS[0];
  }
  function peerErrorText(err, action) {
    const type = err && err.type ? String(err.type) : '';
    const map = {
      'browser-incompatible': 'This browser does not support multiplayer.',
      'network': 'Network problem. Check your internet connection.',
      'peer-unavailable': 'Lobby not found. Check the 6-character code and try again.',
      'server-error': 'Cannot reach the lobby server. Try again in a moment.',
      'socket-error': 'Cannot reach the lobby server. Check your connection.',
      'socket-closed': 'The connection to the lobby server closed. Try again.',
      'unavailable-id': 'That lobby code is already in use. Please try again.',
      'webrtc': 'Cannot build a direct connection. Check your firewall or network.',
      'negotiation-failed': 'The connection failed. Please try again.',
      'ssl-unavailable': 'Secure connections are not available in this browser.',
      'invalid-id': 'The lobby code is not valid.',
      'invalid-key': 'Multiplayer is not set up correctly.',
      'disconnected': 'Connection lost. Trying to reconnect.'
    };
    const base = map[type] || 'Connection error. Check your connection and try again.';
    return action ? action + ' ' + base : base;
  }
  function cleanName(v) {
    const s = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 16);
    return s || 'Rider';
  }
  function readName() {
    const input = $('mpName');
    const name = cleanName(input ? input.value : '');
    if (input) input.value = name;
    try { localStorage.setItem('sg_mp_name', name); } catch (e) {}
    return name;
  }
  function normalizeCode(v) {
    return String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  }
  function randomCode() {
    let out = '';
    for (let i = 0; i < 6; i++) out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    return out;
  }
  function peerIdFor(code) { return PREFIX + code; }
  function isHost() { return state.role === 'host'; }
  function message(el, text, bad) {
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('bad', !!bad);
    el.classList.toggle('good', !bad && !!text);
  }
  function showHomeMsg(text, bad) { message($('mpMsg'), text, bad); }
  function showLobbyMsg(text, bad) { message($('mpLobbyMsg'), text, bad); }

  function clearTimers() {
    if (state.tickTimer) { clearInterval(state.tickTimer); state.tickTimer = null; }
    if (state.stateTimer) { clearInterval(state.stateTimer); state.stateTimer = null; }
    if (state.countdownTimers.length) {
      for (const t of state.countdownTimers) clearTimeout(t);
      state.countdownTimers = [];
    }
    if (state.match && state.match.finishTimer) {
      clearTimeout(state.match.finishTimer);
      state.match.finishTimer = null;
    }
  }
  function stopLoops() {
    if (state.tickTimer) { clearInterval(state.tickTimer); state.tickTimer = null; }
    if (state.stateTimer) { clearInterval(state.stateTimer); state.stateTimer = null; }
  }
  function stopLive() {
    if (state.liveRaf) { cancelAnimationFrame(state.liveRaf); state.liveRaf = 0; }
    state.live.clear();
    window.__SG_RIVALS = [];
  }
  function startLive() {
    stopLive();
    state.liveLast = performance.now();
    const frame = now => {
      state.liveRaf = 0;
      const m = state.match;
      if (!m || !m.active || m.ended) { window.__SG_RIVALS = []; return; }
      const dt = Math.min(0.1, Math.max(0.001, (now - state.liveLast) / 1000));
      state.liveLast = now;
      const k = 1 - Math.exp(-dt * 12);
      const out = [];
      for (const e of state.live.values()) {
        if (!e.has) continue;
        if (e.riding) {
          e.rx += (e.tx - e.rx) * k;
          e.rth += (e.tth - e.rth) * k;
        }
        out.push({ n: e.name, b: e.bike, x: e.rx, th: e.rth, c: e.color, on: e.riding });
      }
      window.__SG_RIVALS = out;
      state.liveRaf = requestAnimationFrame(frame);
    };
    state.liveRaf = requestAnimationFrame(frame);
  }
  function ingestLive(players) {
    if (!Array.isArray(players) || !state.match || !state.match.active || state.match.ended) return;
    const seen = new Set();
    for (const p of players) {
      if (!p || typeof p.id !== 'string' || p.id === state.myId) continue;
      seen.add(p.id);
      let e = state.live.get(p.id);
      if (!e) {
        e = { id: p.id, rx: 0, rth: 0, tx: 0, tth: 0, has: false, name: '', bike: '', riding: false, color: '' };
        state.live.set(p.id, e);
      }
      if (!e.color) e.color = rivalColor(p.id);
      e.name = cleanName(p.name);
      e.bike = cleanBike(p.bike);
      const riding = !!p.riding;
      const nx = clampNum(p.x, 0, MAX_DIST_TOTAL, 0);
      const nth = clampNum(p.th, MIN_PITCH, MAX_PITCH, 0);
      const was = e.riding;
      if (!e.has || !was || Math.abs(nx - e.tx) > 12) { e.rx = nx; e.rth = nth; }
      e.tx = nx; e.tth = nth; e.has = true; e.riding = riding;
    }
    for (const id of state.live.keys()) if (!seen.has(id)) state.live.delete(id);
  }
  function setBusy(id, busy, text) {
    const b = $(id);
    if (!b) return;
    if (busy) { b.dataset.label = b.dataset.label || b.textContent; b.textContent = text || b.textContent; b.disabled = true; }
    else { if (b.dataset.label) b.textContent = b.dataset.label; b.disabled = false; }
  }

  function openMulti() {
    readName();
    if (hook && hook.showMulti) hook.showMulti();
    else $('scrMulti').hidden = false;
    if (!state.peer && !state.role) { showHome(); showHomeMsg(''); }
    else if (state.lobby && state.lobby.players.length) { showLobby(); renderLobby(); }
  }
  function closeMulti() {
    $('scrMulti').hidden = true;
    if (hook && hook.toTitle) hook.toTitle();
  }
  function showHome() {
    state.screen = 'home';
    $('mpHome').hidden = false;
    $('mpLobby').hidden = true;
    $('scrMulti').hidden = false;
    $('mpHud').hidden = true;
    $('mpCountdown').hidden = true;
    $('mpResult').hidden = true;
    $('mpHud').classList.remove('on');
    setBusy('mpCreate', false);
    setBusy('mpJoin', false);
  }
  function showLobby() {
    state.screen = 'lobby';
    $('mpHome').hidden = true;
    $('mpLobby').hidden = false;
    $('scrMulti').hidden = false;
    if (hook && hook.showMulti) hook.showMulti();
    $('mpHud').hidden = true;
    $('mpResult').hidden = true;
    $('mpCountdown').hidden = true;
    renderLobby();
  }

  function closePeer() {
    state.role = null;
    state.myId = '';
    if (state.hostConn) {
      try { state.hostConn.close(); } catch (e) {}
      state.hostConn = null;
    }
    for (const entry of state.conns.values()) {
      try { entry.conn.close(); } catch (e) {}
    }
    state.conns.clear();
    if (state.peer) {
      try { state.peer.destroy(); } catch (e) {}
      state.peer = null;
    }
    clearTimers();
    stopLive();
  }
  function resetSession() {
    closePeer();
    state.code = '';
    state.lobby = defaultLobby();
    state.match = null;
    state.result = null;
    $('mpHud').hidden = true;
    $('mpCountdown').hidden = true;
    $('mpResult').hidden = true;
    hideHudMsg();
  }
  function leaveAll(goTitle) {
    if (state.role === 'guest' && state.hostConn) {
      try { if (state.hostConn.open) state.hostConn.send({ t: 'leave' }); } catch (e) {}
    }
    closePeer();
    resetSession();
    if (goTitle) {
      $('scrMulti').hidden = true;
      if (hook && hook.toTitle) hook.toTitle();
    }
  }

  /* ---------- Host ---------- */
  function hostCreate() {
    if (!window.Peer) { showHomeMsg('Multiplayer library is not loaded.', true); return; }
    state.myName = readName();
    if (state.peer) { closePeer(); resetSession(); }
    setBusy('mpCreate', true, 'Creating…');
    showHomeMsg('');
    state.lastError = '';
    state.role = 'host';
    state.code = randomCode();
    state.lobby = defaultLobby();
    state.lobby.settings = defaultSettings();
    startHostPeer(state.code, 0);
  }
  function startHostPeer(code, attempt) {
    if (state.peer) { try { state.peer.destroy(); } catch (e) {} state.peer = null; }
    state.code = code;
    state.myId = peerIdFor(code);
    const peer = new Peer(state.myId, peerOptions());
    state.peer = peer;
    peer.on('open', () => {
      if (state.peer !== peer || state.role !== 'host') return;
      setBusy('mpCreate', false);
      const settings = state.lobby.settings || defaultSettings();
      state.lobby.hostId = state.myId;
      state.lobby.status = 'lobby';
      state.lobby.settings = settings;
      if (!state.lobby.players.length) {
        state.lobby.players = [{ id: state.myId, name: state.myName, isHost: true, connected: true, score: 0, distance: 0, finished: false, finishTime: null, x: 0, th: 0, bike: '', riding: false }];
      } else {
        const hostPlayer = state.lobby.players.find(p => p.isHost);
        if (hostPlayer) hostPlayer.id = state.myId;
      }
      showLobby();
      renderLobby();
    });
    peer.on('connection', conn => {
      if (state.peer !== peer || state.role !== 'host') { try { conn.close(); } catch (e) {} return; }
      if (state.conns.size >= MAX_PLAYERS - 1) {
        conn.on('open', () => {
          try { conn.send({ t: 'error', msg: 'Lobby is full.' }); } catch (e) {}
          setTimeout(() => { try { conn.close(); } catch (e) {} }, 500);
        });
        return;
      }
      setupHostConn(conn);
    });
    peer.on('error', err => {
      if (state.peer !== peer) return;
      setBusy('mpCreate', false);
      if (err && err.type === 'unavailable-id' && attempt < 6) {
        startHostPeer(randomCode(), attempt + 1);
        return;
      }
      if (err && err.type === 'disconnected') return;
      if (err && err.type === 'unavailable-id') showHomeMsg('All lobby codes are busy right now. Please try again in a moment.', true);
      else showHomeMsg(peerErrorText(err, 'Could not create the lobby.'), true);
      if (state.role === 'host') {
        closePeer();
        state.lobby = defaultLobby();
        showHome();
      }
    });
    peer.on('disconnected', () => {
      if (state.peer === peer && !peer.destroyed) { try { peer.reconnect(); } catch (e) {} }
    });
  }
  function setupHostConn(conn) {
    let playerId = null;
    conn.on('data', msg => {
      if (state.role !== 'host' || !isPlainMsg(msg, MAX_MSG_BYTES)) return;
      if (msg.t === 'hello') {
        if (state.lobby.status !== 'lobby') {
          try { conn.send({ t: 'error', msg: 'A match is already running.' }); } catch (e) {}
          setTimeout(() => { try { conn.close(); } catch (e) {} }, 500);
          return;
        }
        playerId = String(msg.id || conn.peer || '').slice(0, 80);
        if (!playerId) return;
        const name = cleanName(msg.name);
        const old = state.conns.get(playerId);
        if (old && old.conn !== conn) { try { old.conn.close(); } catch (e) {} }
        const existing = state.lobby.players.find(p => p.id === playerId);
        const player = existing || { id: playerId, name, isHost: false, connected: true, score: 0, distance: 0, finished: false, finishTime: null, x: 0, th: 0, bike: '', riding: false };
        player.name = name;
        player.connected = true;
        state.conns.set(playerId, { conn, player });
        if (!existing) state.lobby.players.push(player);
        try { conn.send({ t: 'lobby', lobby: publicLobby() }); } catch (e) {}
        broadcastLobby();
        renderLobby();
        return;
      }
      if (!playerId) return;
      const entry = state.conns.get(playerId);
      if (!entry || entry.conn !== conn) return;
      const player = entry.player;
      if (msg.t === 'state') {
        const m = state.match;
        if (!m || !m.active || m.ended) return;
        const score = finiteNum(msg.score);
        const distance = finiteNum(msg.distance);
        if (score === null || distance === null || score < 0 || distance < 0) return;
        if (msg.finished !== undefined && typeof msg.finished !== 'boolean') return;
        let finishTime = null;
        if (msg.finishTime != null) {
          finishTime = finiteNum(msg.finishTime);
          if (finishTime === null || finishTime < 0) return;
        }
        if (score > MAX_SCORE_TOTAL || distance > MAX_DIST_TOTAL) return;
        if (score < player.score - 0.5) return;
        if (msg.riding !== undefined && typeof msg.riding !== 'boolean') return;
        const elapsed = Math.max(0.5, (performance.now() - m.startPerf) / 1000) + 1.5;
        if (score > Math.min(MAX_SCORE_TOTAL, elapsed * MAX_SCORE_RATE)) return;
        const maxDist = Math.min(MAX_DIST_TOTAL, elapsed * MAX_DIST_RATE + 8);
        if (distance > maxDist) return;
        if (msg.finished) {
          if (m.settings.mode !== 'race' || player.finished) return;
          if (finishTime === null || finishTime <= 0) return;
          if (distance < m.settings.distance - 1) return;
          if (finishTime < m.settings.distance / MAX_DIST_RATE - 0.5) return;
          const raceTime = (performance.now() - m.startPerf) / 1000;
          if (finishTime > raceTime + 1.5) return;
          player.finished = true;
          player.finishTime = finishTime;
        }
        player.score = score;
        player.distance = distance;
        const liveX = finiteNum(msg.x);
        player.x = liveX === null ? distance : Math.max(0, Math.min(maxDist, liveX));
        player.th = clampNum(msg.th, MIN_PITCH, MAX_PITCH, 0);
        player.riding = msg.riding === undefined ? true : !!msg.riding;
        if (msg.bike !== undefined) player.bike = cleanBike(msg.bike);
      } else if (msg.t === 'final') {
        const m = state.match;
        if (!m || !m.ended || m.settings.mode !== 'stunt') return;
        const score = finiteNum(msg.score);
        if (score === null || score < 0 || score > MAX_SCORE_TOTAL) return;
        if (score < player.score - 0.5) return;
        const elapsed = Math.max(0.5, (performance.now() - m.startPerf) / 1000) + 2;
        if (score > Math.min(MAX_SCORE_TOTAL, elapsed * MAX_SCORE_RATE)) return;
        player.score = score;
      } else if (msg.t === 'finish') {
        const m = state.match;
        if (!m || !m.active || m.ended || m.settings.mode !== 'race') return;
        const time = finiteNum(msg.time);
        if (time === null || time <= 0) return;
        if (player.distance < m.settings.distance - 1) return;
        if (time < m.settings.distance / MAX_DIST_RATE - 0.5) return;
        const raceTime = (performance.now() - m.startPerf) / 1000;
        if (time > raceTime + 1.5) return;
        if (player.finished && player.finishTime != null && Math.abs(player.finishTime - time) > 0.5) return;
        player.finished = true;
        player.finishTime = time;
        hostDeclareRaceWinner(playerId, time);
      } else if (msg.t === 'leave') {
        removeGuest(playerId);
      }
    });
    conn.on('close', () => { if (playerId) removeGuest(playerId); });
    conn.on('error', () => { if (playerId) removeGuest(playerId); });
  }
  function removeGuest(id) {
    const entry = state.conns.get(id);
    if (!entry) return;
    state.conns.delete(id);
    try { entry.conn.close(); } catch (e) {}
    if (state.role !== 'host') return;
    state.lobby.players = state.lobby.players.filter(p => p.id !== id);
    if (state.lobby.status === 'countdown') {
      clearTimers();
      state.lobby.status = 'lobby';
      state.match = null;
      $('mpCountdown').hidden = true;
      if (hook && hook.toLobby) hook.toLobby();
      showLobby();
      broadcastLobby();
      renderLobby();
      showLobbyMsg('A player left. Waiting for players.', true);
      return;
    }
    if (state.match && state.match.active && !state.match.ended && state.lobby.players.length < 2) {
      stopLoops();
      stopLive();
      state.match = null;
      state.lobby.status = 'lobby';
      resetPlayerStats();
      if (hook && hook.toLobby) hook.toLobby();
      showLobby();
      broadcastLobby();
      renderLobby();
      showLobbyMsg('Your opponent left the match.', true);
      return;
    }
    if (state.lobby.status === 'lobby') {
      broadcastLobby();
      renderLobby();
    } else if (state.match && state.match.active && !state.match.ended) {
      broadcastTick();
      renderMatchHud();
    }
  }
  function publicLobby() {
    return {
      hostId: state.lobby.hostId,
      status: state.lobby.status,
      settings: Object.assign({}, state.lobby.settings),
      players: state.lobby.players.map(p => ({
        id: p.id, name: p.name, isHost: !!p.isHost, connected: p.connected !== false,
        score: Number(p.score) || 0, distance: Number(p.distance) || 0,
        finished: !!p.finished, finishTime: p.finishTime == null ? null : Number(p.finishTime)
      }))
    };
  }
  function broadcast(msg, exceptId) {
    if (state.role !== 'host') return;
    for (const [id, entry] of state.conns) {
      if (id === exceptId) continue;
      try { if (entry.conn.open) entry.conn.send(msg); } catch (e) {}
    }
  }
  function broadcastLobby() {
    if (state.role !== 'host') return;
    broadcast({ t: 'lobby', lobby: publicLobby() });
  }
  function broadcastTick() {
    if (state.role !== 'host') return;
    broadcast({ t: 'tick', status: state.lobby.status, players: state.lobby.players.map(p => ({
      id: p.id, name: p.name, isHost: !!p.isHost, connected: true,
      score: Number(p.score) || 0, distance: Number(p.distance) || 0,
      finished: !!p.finished, finishTime: p.finishTime == null ? null : Number(p.finishTime),
      x: Number(p.x) || 0, th: Number(p.th) || 0, bike: cleanBike(p.bike), riding: !!p.riding
    })) });
  }

  /* ---------- Guest ---------- */
  function guestJoin() {
    if (!window.Peer) { showHomeMsg('Multiplayer library is not loaded.', true); return; }
    const code = normalizeCode($('mpCodeIn') ? $('mpCodeIn').value : '');
    if (code.length !== 6) { showHomeMsg('Enter the 6-character lobby code.', true); return; }
    $('mpCodeIn').value = code;
    state.myName = readName();
    if (state.peer) { closePeer(); resetSession(); }
    setBusy('mpJoin', true, 'Joining…');
    showHomeMsg('');
    state.role = 'guest';
    state.code = code;
    state.myId = '';
    state.lastError = '';
    state.lobby = defaultLobby();
    state.lobby.settings = defaultSettings();
    const peer = new Peer(peerOptions());
    state.peer = peer;
    let opened = false;
    const timeout = setTimeout(() => {
      if (state.peer !== peer || opened) return;
      setBusy('mpJoin', false);
      showHomeMsg('Could not find the lobby. Check the 6-character code and your connection.', true);
      closePeer();
      state.lobby = defaultLobby();
      showHome();
    }, 12000);
    state.countdownTimers.push(timeout);
    peer.on('open', id => {
      if (state.peer !== peer || state.role !== 'guest') return;
      state.myId = id;
      const conn = peer.connect(peerIdFor(code), { reliable: true, metadata: { name: state.myName } });
      state.hostConn = conn;
      conn.on('open', () => {
        if (state.peer !== peer || state.role !== 'guest') return;
        opened = true;
        clearTimeout(timeout);
        setBusy('mpJoin', false);
        try { conn.send({ t: 'hello', id, name: state.myName }); } catch (e) {}
      });
      conn.on('data', msg => {
        if (state.role !== 'guest' || state.hostConn !== conn) return;
        handleGuestMessage(msg);
      });
      conn.on('close', () => {
        clearTimeout(timeout);
        setBusy('mpJoin', false);
        if (state.role !== 'guest' || state.hostConn !== conn) return;
        hostLeft();
      });
      conn.on('error', () => {
        clearTimeout(timeout);
        setBusy('mpJoin', false);
        if (state.role !== 'guest' || state.hostConn !== conn) return;
        if (!opened) {
          showHomeMsg('Could not connect to the lobby. Check your connection and try again.', true);
          closePeer();
          state.lobby = defaultLobby();
          showHome();
        }
      });
    });
    peer.on('error', err => {
      if (state.peer !== peer) return;
      clearTimeout(timeout);
      setBusy('mpJoin', false);
      if (err && err.type === 'peer-unavailable') showHomeMsg('Lobby not found. Check the 6-character code and try again.', true);
      else if (err && err.type === 'disconnected') return;
      else showHomeMsg(peerErrorText(err, 'Could not join the lobby.'), true);
      if (state.role === 'guest') {
        closePeer();
        state.lobby = defaultLobby();
        showHome();
      }
    });
    peer.on('disconnected', () => {
      if (state.peer === peer && !peer.destroyed) { try { peer.reconnect(); } catch (e) {} }
    });
  }
  function hostLeft() {
    const why = state.lastError || 'The host left the lobby.';
    state.lastError = '';
    closePeer();
    state.lobby = defaultLobby();
    state.match = null;
    state.result = null;
    $('mpHud').hidden = true;
    $('mpCountdown').hidden = true;
    $('mpResult').hidden = true;
    if (hook && hook.toTitle) hook.toTitle();
    if (hook && hook.showMulti) hook.showMulti();
    showHome();
    showHomeMsg(why, true);
  }
  function sendToHost(msg) {
    if (state.role !== 'guest' || !state.hostConn) return;
    try { if (state.hostConn.open) state.hostConn.send(msg); } catch (e) {}
  }
  function handleGuestMessage(msg) {
    if (!isPlainMsg(msg, MAX_HOST_MSG_BYTES)) return;
    if (msg.t === 'lobby') {
      if (!msg.lobby) return;
      state.lobby = msg.lobby;
      if (state.lobby.status === 'lobby') {
        stopLoops();
        if (state.match) state.match = null;
        $('mpResult').hidden = true;
        showLobby();
        renderLobby();
      }
    } else if (msg.t === 'start') {
      if (state.role !== 'guest') return;
      if (msg.settings) { state.lobby.settings = Object.assign({}, msg.settings); state.lobby.status = 'countdown'; }
      renderLobby();
      const delay = Number(msg.delay) || 250;
      const to = setTimeout(() => runCountdown(msg.settings, msg.seed, Number(msg.count) || 3000, false), delay);
      state.countdownTimers.push(to);
    } else if (msg.t === 'tick') {
      if (state.role !== 'guest' || !state.lobby || !state.match) return;
      if (Array.isArray(msg.players)) { state.lobby.players = msg.players.slice(0, MAX_PLAYERS); ingestLive(state.lobby.players); }
      if (msg.status) state.lobby.status = msg.status;
      renderMatchHud();
    } else if (msg.t === 'finish') {
      if (state.role !== 'guest' || !state.match) return;
      if (msg.reason === 'time' && !state.match.finishSent) {
        state.match.finishSent = true;
        freezeLocal();
        const snap = localSnapshot();
        sendToHost({ t: 'final', score: snap.score });
        showHudMsg('Time! Waiting for the result…');
        const t = $('mpHudTimer'); if (t) { t.textContent = '0.0'; t.classList.add('warn'); }
        renderMatchHud();
      }
    } else if (msg.t === 'result') {
      if (state.role !== 'guest' || !msg.result) return;
      state.result = msg.result;
      state.lobby.status = 'result';
      if (state.match) { state.match.ended = true; state.match.active = false; }
      stopLoops();
      freezeLocal();
      showResult(msg.result);
    } else if (msg.t === 'error') {
      state.lastError = msg.msg || 'Lobby error.';
      if (state.screen === 'lobby') showLobbyMsg(state.lastError, true);
      else showHomeMsg(state.lastError, true);
    }
  }

  /* ---------- Settings / lobby UI ---------- */
  function isXmasSeason() {
    const d = new Date();
    return d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6);
  }
  function populateStages() {
    const sel = $('mpStage');
    if (!sel) return;
    const all = (hook && hook.stages && hook.stages.length) ? hook.stages : STAGE_FALLBACK.map(x => ({ id: x[0], name: x[1] }));
    const stages = all.filter(s => s.id !== 'xmas' || isXmasSeason());
    if (sel.options.length === stages.length) return;
    sel.innerHTML = '';
    for (const s of stages) {
      const o = document.createElement('option');
      o.value = s.id; o.textContent = s.name;
      sel.appendChild(o);
    }
    if (state.lobby && state.lobby.settings) sel.value = state.lobby.settings.stage;
  }
  function readSettingsFromUI() {
    if (!isHost() || !state.lobby) return;
    const mode = $('mpMode') ? $('mpMode').value : 'stunt';
    const stage = $('mpStage') ? $('mpStage').value : 'docks';
    const dist = $('mpDist') ? Number($('mpDist').value) || 1000 : 1000;
    let time = $('mpTime') ? Number($('mpTime').value) : 60;
    if (!isFinite(time)) time = 60;
    time = Math.max(10, Math.min(300, Math.round(time / 5) * 5));
    if ($('mpTime')) $('mpTime').value = time;
    state.lobby.settings = { mode, stage, distance: dist, time };
    broadcastLobby();
    renderLobby();
  }
  function syncSettingsUI() {
    const s = state.lobby ? state.lobby.settings : defaultSettings();
    const host = isHost();
    if ($('mpMode')) $('mpMode').value = s.mode;
    if ($('mpStage')) $('mpStage').value = s.stage;
    if ($('mpTime')) $('mpTime').value = s.time;
    if ($('mpDist')) $('mpDist').value = String(s.distance);
    if ($('mpTimeWrap')) $('mpTimeWrap').hidden = s.mode !== 'stunt';
    if ($('mpDistWrap')) $('mpDistWrap').hidden = s.mode !== 'race';
    for (const id of ['mpMode', 'mpStage', 'mpTime', 'mpDist']) {
      const el = $(id);
      if (el) { el.disabled = !host; const lab = el.closest('label'); if (lab) lab.classList.toggle('guest', !host); }
    }
  }
  function renderLobby() {
    if (!state.lobby) return;
    populateStages();
    syncSettingsUI();
    const host = isHost();
    const status = state.lobby.status || 'lobby';
    if ($('mpCodeShow')) $('mpCodeShow').textContent = state.code || '------';
    if ($('mpRoleHint')) {
      $('mpRoleHint').textContent = host
        ? 'Share this code with your friend. They can join from any device.'
        : 'You joined the lobby. Wait for the host to start the match.';
    }
    const players = state.lobby.players || [];
    if ($('mpCount')) $('mpCount').textContent = players.length + '/' + MAX_PLAYERS;
    const ul = $('mpPlayers');
    if (ul) {
      ul.innerHTML = '';
      players.forEach((p, i) => {
        const li = document.createElement('li');
        if (p.id === state.myId) li.classList.add('me');
        const dot = document.createElement('span'); dot.className = 'dot'; li.appendChild(dot);
        const nm = document.createElement('span'); nm.textContent = (p.name || 'Rider') + (p.id === state.myId ? ' (you)' : ''); li.appendChild(nm);
        const tag = document.createElement('span'); tag.className = 'tag';
        tag.textContent = p.isHost ? 'Host' : 'Ready';
        li.appendChild(tag);
        ul.appendChild(li);
      });
    }
    const start = $('mpStart');
    if (start) {
      start.hidden = !host;
      start.disabled = !host || status !== 'lobby' || players.length < 2;
      start.textContent = status === 'countdown' ? 'Starting…' : 'Start match';
    }
    const s = state.lobby.settings || defaultSettings();
    const stageName = stageLabel(s.stage);
    if (status === 'countdown') {
      showLobbyMsg('Match starting…', false);
    } else if (host) {
      if (players.length < 2) showLobbyMsg('Waiting for at least one friend to join with the code.', false);
      else showLobbyMsg(s.mode === 'stunt' ? ('Stunt: most points in ' + s.time + ' s on ' + stageName + '.') : ('Race: first to ' + s.distance + ' m on ' + stageName + '.'), false);
    } else {
      showLobbyMsg(players.length < 2 ? 'Waiting for another player…' : 'Waiting for the host to start the match.', false);
    }
  }
  function stageLabel(id) {
    const sel = $('mpStage');
    if (sel) { for (const o of sel.options) if (o.value === id) return o.textContent; }
    const f = STAGE_FALLBACK.find(x => x[0] === id);
    return f ? f[1] : (id || 'Map');
  }

  /* ---------- Match lifecycle ---------- */
  function resetPlayerStats() {
    for (const p of state.lobby.players) {
      p.score = 0; p.distance = 0; p.finished = false; p.finishTime = null;
      p.x = 0; p.th = 0; p.bike = ''; p.riding = false;
    }
  }
  function hostStartMatch() {
    if (state.role !== 'host' || !state.lobby || state.lobby.status !== 'lobby') return;
    readSettingsFromUI();
    const players = state.lobby.players.filter(p => p.connected !== false);
    if (players.length < 2) { showLobbyMsg('Wait for a friend to join first.', true); return; }
    resetPlayerStats();
    const settings = Object.assign({}, state.lobby.settings);
    const seed = (Math.random() * 2147483647) | 0;
    state.lobby.status = 'countdown';
    renderLobby();
    broadcast({ t: 'start', settings, seed, delay: 250, count: 3000 });
    const to = setTimeout(() => runCountdown(settings, seed, 3000, true), 250);
    state.countdownTimers.push(to);
  }
  function setCd(text) {
    const n = $('mpCdNum');
    if (!n) return;
    n.textContent = text;
    n.style.animation = 'none';
    void n.offsetWidth;
    n.style.animation = '';
  }
  function runCountdown(settings, seed, count, hostSide) {
    if (!settings) settings = defaultSettings();
    clearTimers();
    if (hook && hook.hideMulti) hook.hideMulti();
    else $('scrMulti').hidden = true;
    $('mpResult').hidden = true;
    $('mpHud').hidden = true;
    $('mpCountdown').hidden = false;
    if ($('mpCdSub')) $('mpCdSub').textContent = settings.mode === 'race'
      ? ('Race · first to ' + settings.distance + ' m')
      : ('Stunt · most points in ' + settings.time + ' s');
    setCd('3');
    for (const [ms, txt] of [[1000, '2'], [2000, '1'], [3000, 'GO!']]) {
      const to = setTimeout(() => {
        setCd(txt);
        if (txt === 'GO!') beginMatch(settings, seed, hostSide);
      }, ms);
      state.countdownTimers.push(to);
    }
    const hide = setTimeout(() => { $('mpCountdown').hidden = true; }, 3500);
    state.countdownTimers.push(hide);
  }
  function beginMatch(settings, seed, hostSide) {
    state.match = {
      settings: Object.assign({}, settings),
      seed,
      active: true,
      ended: false,
      startPerf: performance.now(),
      endAt: settings.mode === 'stunt' ? performance.now() + settings.time * 1000 : null,
      banked: 0,
      current: 0,
      distance: 0,
      x: 0,
      th: 0,
      bike: '',
      finished: false,
      finishTime: null,
      finishedSent: false,
      finishTimer: null,
      hostFinalScore: null,
      prevState: ''
    };
    state.result = null;
    state.lobby.status = 'playing';
    startLive();
    hideHudMsg();
    $('mpResult').hidden = true;
    $('mpHud').hidden = false;
    $('mpEndBtn').hidden = !(state.role === 'host');
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    if (hook && hook.startRun) hook.startRun({ stage: settings.stage, seed });
    else $('mpHudMsg').hidden = false, ($('mpHudMsg').textContent = 'Game hook not available.');
    if (state.role === 'host') {
      updateHostPlayerEntry();
      startHostLoop();
      broadcastTick();
    } else {
      startGuestLoop();
    }
    renderMatchHud();
  }
  function freezeLocal() {
    if (hook && hook.freeze) hook.freeze();
  }
  function localSnapshot() {
    const s = hook && hook.getState ? hook.getState() : { state: '', score: 0, distance: 0 };
    const m = state.match;
    if (!m) return { score: 0, distance: 0, finished: false, finishTime: null, state: s.state || '', crashed: false, x: 0, th: 0, bike: '', riding: false };
    const gs = s.state || '';
    if (gs === 'play') {
      m.current = Math.max(0, Number(s.score) || 0);
      m.distance = Math.max(0, Number(s.distance) || 0);
      const pt = finiteNum(s.pitch);
      m.x = m.distance;
      m.th = pt === null ? 0 : Math.max(MIN_PITCH, Math.min(MAX_PITCH, pt));
      m.bike = cleanBike(s.bikeId);
      if (m.settings.mode === 'race' && !m.finished && m.distance >= m.settings.distance) {
        m.finished = true;
        m.finishTime = Math.max(0, (performance.now() - m.startPerf) / 1000);
      }
      m.prevState = 'play';
    } else if (gs === 'end' || gs === 'crashed') {
      if (m.prevState === 'play') {
        if (m.settings.mode === 'stunt') {
          const crashScore = Math.max(0, Number(s.score) || 0);
          m.banked += Math.max(m.current, crashScore);
          m.current = 0;
        }
      }
      m.prevState = gs;
    } else {
      m.prevState = gs;
    }
    const total = m.settings.mode === 'stunt' ? m.banked + m.current : 0;
    return {
      score: total,
      distance: m.distance,
      finished: !!m.finished,
      finishTime: m.finishTime,
      state: gs,
      crashed: gs === 'end' || gs === 'crashed',
      x: m.x || 0,
      th: m.th || 0,
      bike: m.bike || '',
      riding: gs === 'play'
    };
  }
  function updateHostPlayerEntry(snap) {
    if (!state.lobby || !state.match) return;
    const p = state.lobby.players.find(x => x.id === state.myId);
    if (!p) return;
    const sn = snap || localSnapshot();
    p.score = sn.score;
    p.distance = sn.distance;
    p.finished = sn.finished;
    p.finishTime = sn.finishTime;
    if (sn.x !== undefined) { p.x = sn.x; p.th = sn.th; p.bike = sn.bike; p.riding = !!sn.riding; }
    else p.riding = false;
  }
  function startHostLoop() {
    stopLoops();
    state.tickTimer = setInterval(hostTick, TICK_MS);
    hostTick();
  }
  function hostTick() {
    if (state.role !== 'host' || !state.match || !state.match.active) return;
    const m = state.match;
    updateHostPlayerEntry();
    ingestLive(state.lobby.players);
    if (m.settings.mode === 'race' && m.finished && !m.ended) {
      hostDeclareRaceWinner(state.myId, m.finishTime);
      return;
    }
    if (m.settings.mode === 'stunt' && !m.ended && performance.now() >= m.endAt) {
      endStuntAsHost();
      return;
    }
    broadcastTick();
    renderMatchHud();
  }
  function startGuestLoop() {
    stopLoops();
    state.stateTimer = setInterval(guestTick, TICK_MS);
    guestTick();
  }
  function guestTick() {
    if (state.role !== 'guest' || !state.match || !state.match.active) return;
    const m = state.match;
    const snap = localSnapshot();
    const me = state.lobby.players.find(p => p.id === state.myId);
    if (me) { me.score = snap.score; me.distance = snap.distance; me.finished = snap.finished; me.finishTime = snap.finishTime; me.x = snap.x; me.th = snap.th; me.bike = snap.bike; me.riding = snap.riding; }
    sendToHost({ t: 'state', score: snap.score, distance: snap.distance, finished: snap.finished, finishTime: snap.finishTime, x: snap.x, th: snap.th, bike: snap.bike, riding: snap.riding });
    if (m.settings.mode === 'race' && snap.finished && !m.finishedSent && !m.ended) {
      m.finishedSent = true;
      sendToHost({ t: 'finish', time: snap.finishTime });
      freezeLocal();
      showHudMsg('Finished! Waiting for the result…');
    }
    renderMatchHud();
  }
  function endStuntAsHost() {
    const m = state.match;
    if (!m || m.ended || state.role !== 'host') return;
    m.ended = true;
    state.lobby.status = 'finishing';
    stopLoops();
    const snap = localSnapshot();
    m.hostFinalScore = snap.score;
    updateHostPlayerEntry(snap);
    freezeLocal();
    broadcast({ t: 'finish', reason: 'time' });
    showHudMsg('Time! Waiting for the result…');
    renderMatchHud();
    m.finishTimer = setTimeout(finalizeStuntAsHost, 900);
  }
  function finalizeStuntAsHost() {
    const m = state.match;
    if (!m || !m.ended || state.role !== 'host') return;
    const hostSnap = { score: m.hostFinalScore || 0, distance: 0, finished: false, finishTime: null };
    updateHostPlayerEntry(hostSnap);
    const result = computeResult('stunt', 'time', null);
    state.result = result;
    state.lobby.status = 'result';
    broadcast({ t: 'result', result });
    showResult(result);
  }
  function hostDeclareRaceWinner(winnerId, time) {
    const m = state.match;
    if (!m || m.ended || state.role !== 'host') return;
    m.ended = true;
    m.active = false;
    state.lobby.status = 'result';
    stopLoops();
    if (winnerId) {
      const p = state.lobby.players.find(x => x.id === winnerId);
      if (p) {
        p.finished = true;
        if (time != null) p.finishTime = time;
        else if (p.finishTime == null) p.finishTime = Math.max(0, (performance.now() - m.startPerf) / 1000);
      }
    }
    updateHostPlayerEntry();
    freezeLocal();
    const result = computeResult('race', 'finish', winnerId);
    state.result = result;
    broadcast({ t: 'result', result });
    showResult(result);
  }
  function hostEndMatch() {
    const m = state.match;
    if (!m || m.ended || state.role !== 'host') return;
    if (m.settings.mode === 'stunt') { endStuntAsHost(); return; }
    m.ended = true;
    m.active = false;
    state.lobby.status = 'result';
    stopLoops();
    updateHostPlayerEntry();
    freezeLocal();
    const result = computeResult('race', 'host_end', null);
    state.result = result;
    broadcast({ t: 'result', result });
    showResult(result);
  }
  function computeResult(mode, reason, forcedWinnerId) {
    const rows = state.lobby.players.map(p => ({
      id: p.id, name: p.name, isHost: !!p.isHost,
      score: Math.max(0, Number(p.score) || 0),
      distance: Math.max(0, Number(p.distance) || 0),
      finished: !!p.finished,
      finishTime: p.finishTime == null ? null : Math.max(0, Number(p.finishTime) || 0)
    }));
    if (mode === 'stunt') {
      rows.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    } else {
      rows.sort((a, b) => {
        if (a.finished !== b.finished) return a.finished ? -1 : 1;
        if (a.finished && b.finished) return (a.finishTime || 0) - (b.finishTime || 0);
        return b.distance - a.distance;
      });
    }
    rows.forEach((r, i) => { r.rank = i + 1; });
    let winnerId = forcedWinnerId || null;
    if (!winnerId) {
      if (mode === 'stunt') {
        if (rows.length === 1) winnerId = rows[0].id;
        else if (rows.length >= 2 && rows[0].score > rows[1].score) winnerId = rows[0].id;
      } else {
        if (rows.length === 1) winnerId = rows[0].id;
        else if (rows.length >= 2) {
          if (rows[0].finished && (!rows[1].finished || (rows[0].finishTime || 0) < (rows[1].finishTime || 0))) winnerId = rows[0].id;
          else if (!rows[0].finished && rows[0].distance > rows[1].distance) winnerId = rows[0].id;
          else if (rows[0].finished && rows[1].finished && rows[0].finishTime === rows[1].finishTime) winnerId = null;
        }
      }
    }
    return {
      mode, reason, winnerId,
      settings: Object.assign({}, state.match ? state.match.settings : state.lobby.settings),
      players: rows
    };
  }

  /* ---------- Match HUD / result ---------- */
  function showHudMsg(text) {
    const el = $('mpHudMsg');
    if (!el) return;
    el.hidden = !text;
    el.textContent = text || '';
  }
  function hideHudMsg() { showHudMsg(''); }
  function renderMatchHud() {
    const m = state.match;
    if (!m) return;
    const s = m.settings;
    const now = performance.now();
    if ($('mpHudMode')) $('mpHudMode').textContent = s.mode === 'race' ? 'RACE' : 'STUNT';
    if ($('mpHudInfo')) {
      $('mpHudInfo').textContent = s.mode === 'race'
        ? ('First to ' + s.distance + ' m · ' + stageLabel(s.stage))
        : (s.time + ' s · ' + stageLabel(s.stage));
    }
    const localSnap = localSnapshot();
    const timer = $('mpHudTimer');
    if (timer) {
      if (s.mode === 'stunt') {
        const remain = Math.max(0, (m.endAt - now) / 1000);
        timer.textContent = remain.toFixed(1);
        timer.classList.toggle('warn', remain <= 10.0);
      } else {
        timer.textContent = Math.round(Math.min(localSnap.distance, s.distance)) + ' m';
        timer.classList.remove('warn');
      }
    }
    const endBtn = $('mpEndBtn');
    if (endBtn) endBtn.hidden = !(state.role === 'host' && m.active && !m.ended);
    const board = $('mpHudBoard');
    if (board && state.lobby) {
      const rows = state.lobby.players.map(p => Object.assign({}, p));
      if (s.mode === 'stunt') rows.sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0) || String(a.name).localeCompare(String(b.name)));
      else rows.sort((a, b) => {
        if (!!a.finished !== !!b.finished) return a.finished ? -1 : 1;
        if (a.finished && b.finished) return (Number(a.finishTime) || 0) - (Number(b.finishTime) || 0);
        return (Number(b.distance) || 0) - (Number(a.distance) || 0);
      });
      board.innerHTML = '';
      rows.forEach((p, i) => {
        const div = document.createElement('div');
        div.className = 'mp-hud-player' + (p.id === state.myId ? ' me' : '') + ((s.mode === 'race' && p.finished) ? ' done' : '');
        const rk = document.createElement('span'); rk.className = 'rk'; rk.textContent = '#' + (i + 1); div.appendChild(rk);
        const nm = document.createElement('span'); nm.className = 'nm';
        if (p.id !== state.myId) { const dot = document.createElement('i'); dot.className = 'live-dot'; dot.style.background = rivalColor(p.id); nm.appendChild(dot); }
        nm.appendChild(document.createTextNode(p.name || 'Rider')); div.appendChild(nm);
        const val = document.createElement('span'); val.className = 'val';
        if (s.mode === 'stunt') val.textContent = Math.round(Number(p.score) || 0) + ' pts';
        else if (p.finished) val.textContent = (Number(p.finishTime) || 0).toFixed(1) + ' s';
        else val.textContent = Math.round(Number(p.distance) || 0) + ' m';
        div.appendChild(val);
        board.appendChild(div);
      });
    }
  }
  function showResult(result) {
    if (!result) return;
    stopLive();
    state.lobby.status = 'result';
    $('mpResult').hidden = false;
    $('mpHud').hidden = true;
    $('mpCountdown').hidden = true;
    hideHudMsg();
    const s = result.settings || (state.lobby ? state.lobby.settings : defaultSettings());
    const stageName = stageLabel(s.stage);
    if ($('mpResKicker')) $('mpResKicker').textContent = (result.mode === 'race' ? 'RACE RESULT' : 'STUNT RESULT') + ' · ' + stageName.toUpperCase();
    const title = $('mpResTitle');
    if (title) {
      title.classList.remove('win', 'lose');
      if (!result.winnerId) { title.textContent = 'Draw'; }
      else if (result.winnerId === state.myId) { title.textContent = 'You win!'; title.classList.add('win'); }
      else { title.textContent = 'You lose'; title.classList.add('lose'); }
    }
    if ($('mpResSub')) {
      const winner = result.players.find(p => p.id === result.winnerId);
      const detail = result.mode === 'race'
        ? ('First to ' + s.distance + ' m on ' + stageName + '.')
        : ('Most points in ' + s.time + ' s on ' + stageName + '.');
      $('mpResSub').textContent = detail + (winner ? (' Winner: ' + winner.name + '.') : ' No winner this round.');
    }
    const list = $('mpResList');
    if (list) {
      list.innerHTML = '';
      const rows = result.players.slice().sort((a, b) => (a.rank || 99) - (b.rank || 99));
      rows.forEach((p, i) => {
        const li = document.createElement('li');
        if (p.id === result.winnerId) li.classList.add('winner');
        const rk = document.createElement('span'); rk.className = 'rk'; rk.textContent = String(p.rank || (i + 1)); li.appendChild(rk);
        const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = p.name + (p.id === state.myId ? ' (you)' : ''); li.appendChild(nm);
        const val = document.createElement('span'); val.className = 'val';
        if (result.mode === 'race') {
          val.textContent = p.finished
            ? (Math.round(p.distance) + ' m · ' + (Number(p.finishTime) || 0).toFixed(1) + ' s')
            : (Math.round(p.distance) + ' m');
        } else {
          val.textContent = Math.round(Number(p.score) || 0) + ' pts';
        }
        li.appendChild(val);
        list.appendChild(li);
      });
    }
  }
  function returnToLobby() {
    const host = isHost();
    stopLoops();
    stopLive();
    clearTimers();
    state.match = null;
    state.result = null;
    if (state.lobby) state.lobby.status = 'lobby';
    if (state.lobby) resetPlayerStats();
    hideHudMsg();
    $('mpResult').hidden = true;
    $('mpHud').hidden = true;
    $('mpCountdown').hidden = true;
    if (hook && hook.toLobby) hook.toLobby();
    else if (hook && hook.showMulti) hook.showMulti();
    showLobby();
    renderLobby();
    if (host) broadcastLobby();
    else sendToHost({ t: 'back' });
  }

  /* ---------- Save reset ---------- */
  function bindSaveReset() {
    const btn = $('bResetSave');
    const msg = $('resetSaveMsg');
    if (!btn) return;
    let armed = false;
    let timer = null;
    const disarm = () => {
      armed = false;
      if (timer) { clearTimeout(timer); timer = null; }
      btn.classList.remove('confirm');
      btn.textContent = 'Delete save & all data';
      if (msg) msg.textContent = '';
    };
    btn.addEventListener('click', () => {
      if (!armed) {
        armed = true;
        btn.classList.add('confirm');
        btn.textContent = 'Click again to delete everything';
        if (msg) msg.textContent = 'This cannot be undone.';
        timer = setTimeout(disarm, 6000);
        return;
      }
      disarm();
      try { localStorage.clear(); } catch (e) {}
      try { sessionStorage.clear(); } catch (e) {}
      location.reload();
    });
    const scr = $('scrSet');
    if (scr) {
      const mo = new MutationObserver(() => { if (scr.hidden && armed) disarm(); });
      mo.observe(scr, { attributes: true, attributeFilter: ['hidden'] });
    }
  }

  /* ---------- Wiring ---------- */
  function bindUI() {
    const multiBtn = $('bMulti');
    if (multiBtn) multiBtn.addEventListener('click', () => openMulti());
    if ($('mpClose')) $('mpClose').addEventListener('click', () => {
      if (state.peer || state.role) { leaveAll(false); resetSession(); showHome(); showHomeMsg(''); }
      else closeMulti();
    });
    if ($('mpCreate')) $('mpCreate').addEventListener('click', hostCreate);
    if ($('mpJoin')) $('mpJoin').addEventListener('click', guestJoin);
    if ($('mpCodeIn')) {
      $('mpCodeIn').addEventListener('input', () => {
        const el = $('mpCodeIn');
        el.value = normalizeCode(el.value);
      });
      $('mpCodeIn').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); guestJoin(); } });
    }
    if ($('mpName')) {
      let saved = '';
      try { saved = localStorage.getItem('sg_mp_name') || ''; } catch (e) {}
      $('mpName').value = saved ? cleanName(saved) : 'Rider';
      $('mpName').addEventListener('change', readName);
      $('mpName').addEventListener('blur', readName);
    }
    for (const id of ['mpMode', 'mpStage', 'mpTime', 'mpDist']) {
      const el = $(id);
      if (!el) continue;
      el.addEventListener('change', () => { if (isHost()) readSettingsFromUI(); });
    }
    if ($('mpStart')) $('mpStart').addEventListener('click', hostStartMatch);
    if ($('mpLeave')) $('mpLeave').addEventListener('click', () => {
      leaveAll(false);
      showHome();
      showHomeMsg('');
    });
    if ($('mpCopy')) $('mpCopy').addEventListener('click', async () => {
      const code = state.code || '';
      if (!code) return;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(code);
        else {
          const tmp = document.createElement('textarea');
          tmp.value = code; tmp.style.position = 'fixed'; tmp.style.opacity = '0';
          document.body.appendChild(tmp); tmp.select(); document.execCommand('copy'); tmp.remove();
        }
        showLobbyMsg('Lobby code copied.', false);
      } catch (e) { showLobbyMsg('Code: ' + code, false); }
    });
    if ($('mpEndBtn')) $('mpEndBtn').addEventListener('click', hostEndMatch);
    if ($('mpQuitBtn')) $('mpQuitBtn').addEventListener('click', () => {
      const goTitle = true;
      leaveAll(goTitle);
    });
    if ($('mpBackLobby')) $('mpBackLobby').addEventListener('click', returnToLobby);
    if ($('mpResLeave')) $('mpResLeave').addEventListener('click', () => leaveAll(true));
    if ($('mpStart')) $('mpStart').textContent = 'Start match';
    bindSaveReset();
    populateStages();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindUI);
  else bindUI();

  window.SGMultiplayer = {
    open: openMulti,
    getState() {
      return {
        role: state.role, code: state.code, myId: state.myId,
        lobby: state.lobby, match: state.match, result: state.result
      };
    }
  };
})();
