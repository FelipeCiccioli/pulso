import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import QRCode from 'https://cdn.jsdelivr.net/npm/qrcode@1.5.4/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js?v=ea3e4dd-1796941726';

const EMOJIS = ['🔥', '👏', '😂', '🤯'];
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // sin I, L, O para no confundir
const app = document.getElementById('app');

const supabase = SUPABASE_URL && SUPABASE_ANON_KEY
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { realtime: { params: { eventsPerSecond: 20 } } })
  : null;

// ───────────────────────── utilidades ─────────────────────────
const h = (tag, attrs = {}, ...children) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) el.append(c);
  return el;
};

const deviceId = (() => {
  try {
    let id = localStorage.getItem('pulso:device');
    if (!id) { id = crypto.randomUUID(); localStorage.setItem('pulso:device', id); }
    return id;
  } catch { return crypto.randomUUID(); }
})();

const sortQuestions = (list) =>
  [...list].sort((a, b) => b.votes - a.votes || new Date(a.created_at) - new Date(b.created_at));

// Base de la app: '/' en local/Vercel, '/<repo>/' en GitHub Pages (lo define index.html).
const BASE = window.PULSO_BASE || '/';
const appUrl = (path) => BASE + path.replace(/^\//, '');

function navigate(path) {
  history.pushState({}, '', appUrl(path));
  route();
}

let cleanup = null;
function mount(fn) {
  if (cleanup) { cleanup(); cleanup = null; }
  app.replaceChildren();
  cleanup = fn() || null;
}

function toast(msg) {
  const t = h('div', { class: 'toast' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}

// Cada celu es un usuario anónimo de Supabase Auth (sin login visible).
let userPromise = null;
function ensureUser() {
  userPromise ??= (async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (session) return session.user;
    const { data, error } = await supabase.auth.signInAnonymously();
    if (error) { console.warn('Auth anónima:', error.message); userPromise = null; return null; }
    return data.user;
  })();
  return userPromise;
}

async function getRoom(code) {
  const { data, error } = await supabase.from('rooms').select('*').eq('code', code).maybeSingle();
  if (error) throw error;
  return data;
}

// Canal compartido por host y público: presence + cambios de la base.
const RT = { events: 0 }; // eventos Realtime recibidos (para el panel del host)

function roomChannel(room, { presenceKey, onQuestion, onReaction, onPresence, onBroadcast = {} }) {
  const ch = supabase.channel(`room:${room.code}`, { config: { presence: { key: presenceKey }, broadcast: { self: false } } });

  // Subtítulos y otros mensajes efímeros: viajan por broadcast, no tocan la base.
  for (const [event, fn] of Object.entries(onBroadcast)) {
    ch.on('broadcast', { event }, ({ payload }) => { RT.events++; fn(payload); });
  }

  ch.on('presence', { event: 'sync' }, () => {
    RT.events++;
    const state = ch.presenceState();
    const audience = Object.values(state).filter((metas) => metas.some((m) => m.role === 'audience')).length;
    onPresence?.(audience);
  });

  if (onQuestion) {
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'questions', filter: `room_id=eq.${room.id}` },
      (p) => { RT.events++; p.new?.id && onQuestion(p.new, p.eventType); });
  }
  if (onReaction) {
    ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'reactions', filter: `room_id=eq.${room.id}` },
      (p) => { RT.events++; onReaction(p.new); });
  }
  return ch;
}

async function loadQuestions(roomId) {
  const { data, error } = await supabase.from('questions').select('*').eq('room_id', roomId);
  if (error) throw error;
  return data;
}

function errorView(title, detail) {
  app.replaceChildren(h('main', { class: 'center-screen' },
    h('h1', { class: 'logo' }, 'Pulso'),
    h('p', { class: 'muted big' }, title),
    detail ? h('p', { class: 'muted' }, detail) : null,
    h('a', { class: 'btn', href: BASE, onclick: (e) => { e.preventDefault(); navigate('/'); } }, 'Volver al inicio'),
  ));
}

// ───────────────────────── vista: home ─────────────────────────
function HomeView() {
  document.body.className = 'theme-dark';
  const btn = h('button', { class: 'btn btn-xl', onclick: create }, 'Crear sala');
  const joinInput = h('input', { class: 'input code-input', maxlength: 4, placeholder: 'CÓDIGO', autocapitalize: 'characters', autocomplete: 'off' });

  async function create() {
    btn.disabled = true; btn.textContent = 'Creando…';
    for (let i = 0; i < 6; i++) {
      const code = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => CODE_LETTERS[n % CODE_LETTERS.length]).join('');
      const { error } = await supabase.from('rooms').insert({ code });
      if (!error) return navigate(`/host/${code}`);
      if (error.code !== '23505') { toast(`No se pudo crear la sala: ${error.message}`); break; }
    }
    btn.disabled = false; btn.textContent = 'Crear sala';
  }

  const FEATURES = [
    ['💬', 'Subtítulos en vivo', 'Lo que dice el presentador, en el celu y en la pantalla grande. Para personas sordas e hipoacúsicas.'],
    ['🤟', 'Intérprete de LSA', 'Un recuadro fijo para el intérprete de lengua de señas, siempre visible.'],
    ['🔊', 'Lectura en voz alta', 'El celu lee las preguntas y los subtítulos. Para personas ciegas o con baja visión.'],
    ['🎤', 'Preguntá hablando', 'Mantené apretado y hablá: se transcribe sola. Para quien no puede o no quiere escribir.'],
    ['🔠', 'Letra grande y contraste', 'Un toque y todo se lee mejor. Compatible con lectores de pantalla.'],
    ['❓', 'Preguntas y votos', 'Llegan al instante a la pantalla grande, ordenadas por votos.'],
    ['🔥', 'Reacciones y combos', 'Cada toque sube flotando por la pantalla del presentador.'],
    ['💡', 'Show de luces', 'Los celus del público se encienden sincronizados. Sin estrobo.'],
  ];

  app.append(h('main', { class: 'home' },
    h('section', { class: 'hero' },
      h('h1', { class: 'logo' }, 'Pulso'),
      h('p', { class: 'hero-title' }, 'Tomale el pulso a tu charla.'),
      h('p', { class: 'hero-quote' }, 'A veces la sala está tan apagada que hay que tomarle el pulso para saber si el público sigue ahí.'),
      h('p', { class: 'hero-sub muted' }, 'Pulso hace accesibles las conferencias: subtítulos en vivo, intérprete de LSA, preguntas por voz y lectura en voz alta. Desde el celu, sin apps ni login.'),
      h('p', { class: 'hero-mission' }, 'Que las buenas ideas viajen sin fronteras.'),
      h('ul', { class: 'a11y-badges', 'aria-label': 'Para quién es Pulso' },
        h('li', {}, '🦻 Para quien no oye'), h('li', {}, '👁️ Para quien no ve'), h('li', {}, '✍️ Para quien no puede escribir')),
      h('div', { class: 'hero-cta' },
        btn,
        h('form', { class: 'join-form', onsubmit: (e) => {
          e.preventDefault();
          const c = joinInput.value.trim().toUpperCase();
          if (/^[A-Z]{4}$/.test(c)) navigate(`/join/${c}`); else toast('El código tiene 4 letras');
        } }, joinInput, h('button', { class: 'btn btn-ghost' }, 'Entrar')),
      ),
      h('p', { class: 'hero-hint muted small' }, 'Creá una sala en la compu, escaneá el QR con el celu y probalo.'),
    ),
    h('section', { class: 'features' }, FEATURES.map(([icon, title, text]) =>
      h('article', { class: 'feature' },
        h('div', { class: 'feature-icon' }, icon),
        h('h3', {}, title),
        h('p', { class: 'muted' }, text)))),
    h('section', { class: 'steps' },
      h('div', { class: 'step' }, h('span', { class: 'step-n' }, '1'), 'Creá una sala'),
      h('div', { class: 'step' }, h('span', { class: 'step-n' }, '2'), 'Mostrá el QR'),
      h('div', { class: 'step' }, h('span', { class: 'step-n' }, '3'), 'El público participa'),
    ),
    h('footer', { class: 'home-footer muted small' },
      'Hecho con Supabase: Postgres + RLS, Realtime, Presence y Broadcast · ',
      h('a', { href: 'https://github.com/FelipeCiccioli/pulso', target: '_blank', rel: 'noopener' }, 'Código en GitHub')),
  ));
}

// ───────────────────────── vista: host ─────────────────────────
function HostView(code) {
  document.body.className = 'theme-dark host';
  let alive = true;
  let channel = null;
  const questions = new Map();
  const nodes = new Map();
  let roomRef = null, peak = 0;

  const countEl = h('span', { class: 'count-num' }, '0');
  const closing = h('div', { class: 'closing hidden' });
  const closeBtn = h('button', { class: 'btn btn-ghost cap-toggle', onclick: () => openClosing() }, '🏁 Cerrar charla');
  const interp = interpreterBox();
  const lights = lightsControl((event, payload) => channel?.send({ type: 'broadcast', event, payload }));
  const stats = realtimeStats(code);
  const shake = shakeControl((event, payload) => channel?.send({ type: 'broadcast', event, payload }), () => Number(countEl.textContent) || 1);
  const combo = comboMeter();
  const feed = h('ol', { class: 'feed' });
  const emptyEl = h('p', { class: 'feed-empty muted' }, 'Todavía no hay preguntas. ¡Escaneá el QR y mandá la primera!');
  const qrCanvas = h('canvas', { class: 'qr' });
  const joinUrlEl = h('div', { class: 'join-url muted' });
  const reactionLayer = h('div', { class: 'reaction-layer', 'aria-hidden': 'true' });
  const spotlight = h('div', { class: 'spotlight hidden' });
  const captions = hostCaptions((event, payload) => channel?.send({ type: 'broadcast', event, payload }));

  app.append(
    h('div', { class: 'host-grid' },
      h('aside', { class: 'host-side' },
        h('a', { class: 'brand brand-link', href: BASE, title: 'Volver al inicio', onclick: (e) => { e.preventDefault(); navigate('/'); } }, 'Pulso'),
        h('div', { class: 'qr-wrap' }, qrCanvas),
        h('div', { class: 'room-code' }, code),
        joinUrlEl,
        h('div', { class: 'count' }, h('span', { class: 'live-dot' }), countEl, h('span', { class: 'count-label' }, ' conectados')),
        captions.button,
        interp.button,
        lights.button,
        shake.button,
        closeBtn,
        stats.el,
      ),
      h('section', { class: 'host-main' },
        h('h2', { class: 'section-title' }, 'Preguntas'),
        emptyEl,
        feed,
      ),
    ),
    reactionLayer,
    spotlight,
    captions.bar,
    interp.box,
    lights.panel,
    shake.panel,
    combo.el,
    closing,
  );

  async function openClosing() {
    if (!roomRef) return;
    const list = sortQuestions(questions.values());
    const counts = await Promise.all(EMOJIS.map((emoji) =>
      supabase.from('reactions').select('id', { count: 'exact', head: true }).eq('room_id', roomRef.id).eq('emoji', emoji)
        .then(({ count }) => count || 0)));
    const summary = {
      peak,
      questions: list.length,
      voice: list.filter((q) => q.source === 'voice').length,
      votes: list.reduce((a, q) => a + q.votes, 0),
      reactions: Object.fromEntries(EMOJIS.map((e, i) => [e, counts[i]])),
      top: list.slice(0, 3).map((q) => ({ text: q.text, votes: q.votes, source: q.source })),
    };
    renderClosing(closing, code, summary, () => closing.classList.add('hidden'));
    closing.classList.remove('hidden');
    channel?.send({ type: 'broadcast', event: 'closing', payload: summary });
    // Imagen del resumen en Supabase Storage: la pantalla grande muestra un QR y los celus un botón.
    try {
      const blob = await summaryImage(code, summary);
      const path = `${code}/${Date.now()}.png`;
      const { error } = await supabase.storage.from('summaries').upload(path, blob, { contentType: 'image/png' });
      if (error) throw error;
      const url = supabase.storage.from('summaries').getPublicUrl(path).data.publicUrl;
      showShare(closing, url, false);
      channel?.send({ type: 'broadcast', event: 'closing_image', payload: { url } });
    } catch (e) { console.warn('resumen a Storage', e); }
  }

  // QR: si el host abrió en localhost, apuntamos a la IP de la red local para que el celu llegue.
  (async () => {
    let origin = location.origin;
    if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
      try { const r = await fetch(appUrl('lan.json')); if (r.ok) origin = (await r.json()).origin || origin; } catch {}
    }
    const url = `${origin}${appUrl(`join/${code}`)}`;
    joinUrlEl.textContent = url.replace(/^https?:\/\//, '');
    await QRCode.toCanvas(qrCanvas, url, { width: 520, margin: 1, color: { dark: '#0b0b12', light: '#ffffff' } });
  })();

  function questionNode(q) {
    const textEl = h('p', { class: 'q-text' });
    const votesEl = h('div', { class: 'q-votes' });
    const btn = h('button', { class: 'btn btn-small', onclick: () => toggleHighlight(q.id) });
    const li = h('li', { class: 'q enter' },
      votesEl, h('div', { class: 'q-body' }, textEl), btn);
    li.addEventListener('animationend', () => li.classList.remove('enter'), { once: true });
    li._update = (q) => {
      textEl.replaceChildren(q.source === 'voice' ? h('span', { class: 'mic', title: 'Por voz' }, '🎤 ') : '', q.text);
      votesEl.replaceChildren(h('strong', {}, String(q.votes)), h('span', {}, '👍'));
      btn.textContent = q.highlighted ? 'Quitar' : 'Destacar';
      li.classList.toggle('is-highlighted', q.highlighted);
    };
    return li;
  }

  function render() {
    const sorted = sortQuestions(questions.values());
    emptyEl.hidden = sorted.length > 0;
    // FLIP: medimos antes, reordenamos, animamos el desplazamiento.
    const before = new Map([...nodes].map(([id, n]) => [id, n.getBoundingClientRect().top]));
    sorted.forEach((q) => {
      let n = nodes.get(q.id);
      if (!n) { n = questionNode(q); nodes.set(q.id, n); }
      n._update(q);
      feed.append(n);
    });
    nodes.forEach((n, id) => {
      const prev = before.get(id);
      if (prev == null) return;
      const dy = prev - n.getBoundingClientRect().top;
      if (dy) n.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 450, easing: 'cubic-bezier(.2,.8,.2,1)' });
    });
    renderSpotlight(sorted.find((q) => q.highlighted));
  }

  function renderSpotlight(q) {
    if (!q) { spotlight.classList.add('hidden'); return; }
    spotlight.replaceChildren(h('div', { class: 'spotlight-card' },
      h('div', { class: 'spotlight-meta' }, q.source === 'voice' ? '🎤 Pregunta por voz' : 'Pregunta destacada', ` · ${q.votes} 👍`),
      h('p', { class: 'spotlight-text' }, q.text),
      h('button', { class: 'btn btn-ghost', onclick: () => toggleHighlight(q.id) }, 'Cerrar'),
    ));
    spotlight.classList.remove('hidden');
  }

  async function toggleHighlight(id) {
    const q = questions.get(id);
    const on = !q.highlighted;
    // Optimista
    for (const other of questions.values()) other.highlighted = on && other.id === id;
    render();
    const room_id = q.room_id;
    if (on) await supabase.from('questions').update({ highlighted: false }).eq('room_id', room_id).eq('highlighted', true).neq('id', id);
    const { error } = await supabase.from('questions').update({ highlighted: on }).eq('id', id);
    if (error) toast(`Error: ${error.message}`);
  }

  function burst(emoji) {
    const el = h('span', { class: 'float-emoji' }, emoji);
    el.style.left = `${8 + Math.random() * 84}%`;
    el.style.setProperty('--drift', `${(Math.random() - 0.5) * 160}px`);
    el.style.setProperty('--dur', `${2.6 + Math.random() * 1.4}s`);
    el.style.fontSize = `${48 + Math.random() * 40}px`;
    el.addEventListener('animationend', () => el.remove());
    reactionLayer.append(el);
  }

  (async () => {
    let room;
    try { room = await getRoom(code); } catch (e) { return errorView('No pudimos conectar con la base.', e.message); }
    if (!alive) return;
    if (!room) return errorView(`No existe la sala ${code}.`);
    roomRef = room;

    channel = roomChannel(room, {
      presenceKey: `host-${deviceId}`,
      onPresence: (n) => { countEl.textContent = n; peak = Math.max(peak, n); },
      onQuestion: (q) => { questions.set(q.id, q); render(); },
      onReaction: (r) => { burst(r.emoji); combo.hit(r.emoji, burst); },
      // Un celu que recién entra pide el estado: le mandamos si están activos y las últimas líneas.
      onBroadcast: { caption_sync_request: () => { captions.sendSnapshot(); lights.resend(); shake.resend(); }, shake: (p) => shake.add(p) },
    });
    channel.subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        await channel.track({ role: 'host' });
        captions.sendSnapshot();
        // Cargamos (o recargamos tras reconectar) el estado completo.
        const list = await loadQuestions(room.id).catch(() => []);
        list.forEach((q) => questions.set(q.id, q));
        nodes.forEach((n) => n.classList.remove('enter'));
        render();
      }
    });
  })();

  return () => { alive = false; captions.stop(); interp.stop(); lights.stop(); stats.stop(); shake.stop(); combo.stop(); channel && supabase.removeChannel(channel); };
}

// ───────────────────────── panel Supabase Realtime (host) ─────────────────────────
// Latencia real: un canal propio con broadcast self:true; medimos ida y vuelta por el servidor de Realtime.
function realtimeStats(code) {
  const lat = h('strong', {}, '— ms');
  const ev = h('strong', {}, '0');
  const rate = h('strong', {}, '0/s');
  const el = h('div', { class: 'rt-stats', title: 'Medido en vivo contra Supabase Realtime' },
    h('div', { class: 'rt-head' }, h('span', { class: 'supa-dot' }), 'Supabase Realtime'),
    h('div', { class: 'rt-row' }, h('span', {}, 'latencia'), lat),
    h('div', { class: 'rt-row' }, h('span', {}, 'eventos'), ev),
    h('div', { class: 'rt-row' }, h('span', {}, 'ritmo'), rate),
    h('div', { class: 'rt-foot' }, 'Hecho con ', h('b', {}, 'Supabase'), ' · Postgres · Realtime · Auth · Storage'),
  );
  const ping = supabase.channel(`ping:${code}:${deviceId}`, { config: { broadcast: { self: true } } });
  const samples = [];
  ping.on('broadcast', { event: 'ping' }, ({ payload }) => {
    samples.push(Date.now() - payload.t); if (samples.length > 5) samples.shift();
    const sorted = [...samples].sort((a, b) => a - b);
    lat.textContent = `${sorted[Math.floor(sorted.length / 2)]} ms`;
  });
  ping.subscribe();
  let last = RT.events, lastT = Date.now();
  const iv = setInterval(() => {
    ping.send({ type: 'broadcast', event: 'ping', payload: { t: Date.now() } });
    const now = Date.now();
    rate.textContent = `${Math.round(((RT.events - last) * 1000) / (now - lastT))}/s`;
    last = RT.events; lastT = now;
    ev.textContent = RT.events.toLocaleString('es-AR');
  }, 2000);
  return { el, stop: () => { clearInterval(iv); supabase.removeChannel(ping); } };
}

// ───────────────────────── combos de reacciones (host) ─────────────────────────
function comboMeter() {
  const WINDOW = 4000;
  let times = [], hideT = 0, fire = false;
  const num = h('div', { class: 'combo-num' });
  const tag = h('div', { class: 'combo-tag' });
  const el = h('div', { class: 'combo hidden', 'aria-hidden': 'true' }, num, tag);
  function hit(emoji, burst) {
    const now = Date.now();
    times = times.filter((t) => now - t < WINDOW); times.push(now);
    const n = times.length;
    if (n < 5) return;
    num.textContent = `COMBO x${n}`;
    tag.textContent = n >= 40 ? '🔥 MODO FUEGO 🔥' : n >= 20 ? '¡LA SALA ESTÁ PRENDIDA!' : n >= 10 ? '¡SIGAN, SIGAN!' : emoji;
    el.classList.remove('hidden');
    el.style.setProperty('--scale', String(Math.min(1.6, 0.9 + n / 50)));
    el.animate([{ transform: 'translate(-50%,-50%) scale(calc(var(--scale) * 1.25)) rotate(-4deg)' }, { transform: 'translate(-50%,-50%) scale(var(--scale)) rotate(0)' }], { duration: 180 });
    if (n >= 40 && !fire) { fire = true; document.body.classList.add('fire-mode'); for (let i = 0; i < 25; i++) setTimeout(() => burst('🔥'), i * 40); }
    if ([10, 20, 30].includes(n)) for (let i = 0; i < 12; i++) setTimeout(() => burst(['🎉', '✨', emoji][i % 3]), i * 50);
    clearTimeout(hideT);
    hideT = setTimeout(() => { el.classList.add('hidden'); times = []; fire = false; document.body.classList.remove('fire-mode'); }, WINDOW);
  }
  return { el, hit, stop: () => { clearTimeout(hideT); document.body.classList.remove('fire-mode'); } };
}

// ───────────────────────── ¡Agitá el celu! ─────────────────────────
// El host lanza un desafío de 15 s; cada celu manda su "energía" (sensor de movimiento, o toques
// si no hay sensor) por broadcast cada ~600 ms y la pantalla grande llena un medidor gigante.
const SHAKE_SECS = 15;
const SHAKE_PER_PERSON = 160; // energía que aporta una persona agitando con ganas ~8 s

function shakeControl(send, audience) {
  let st = null, energy = 0, raf = 0, won = false, endT = 0;
  const fill = h('div', { class: 'shake-fill' });
  const pct = h('div', { class: 'shake-pct' }, '0%');
  const timer = h('div', { class: 'shake-timer' });
  const title = h('div', { class: 'shake-title' }, '📳 ¡AGITEN LOS CELUS!');
  const panel = h('div', { class: 'shake-panel hidden' }, title, h('div', { class: 'shake-track' }, fill, pct), timer,
    h('button', { class: 'btn btn-ghost btn-small', onclick: () => stop() }, 'Cerrar'));
  const button = h('button', { class: 'btn btn-ghost cap-toggle', onclick: () => start() }, '📳 ¡Agitá el celu!');

  function start() {
    energy = 0; won = false;
    st = { endsAt: Date.now() + SHAKE_SECS * 1000, goal: Math.max(1, audience()) * SHAKE_PER_PERSON };
    title.textContent = '📳 ¡AGITEN LOS CELUS!';
    panel.className = 'shake-panel';
    send('shake_start', { endsAt: st.endsAt, sentAt: Date.now() });
    cancelAnimationFrame(raf); loop();
    clearTimeout(endT); endT = setTimeout(finish, SHAKE_SECS * 1000 + 800);
  }
  function loop() {
    const k = Math.min(1, energy / st.goal);
    fill.style.width = `${k * 100}%`;
    pct.textContent = `${Math.round(k * 100)}%`;
    timer.textContent = `${Math.max(0, Math.ceil((st.endsAt - Date.now()) / 1000))} s`;
    if (k >= 1 && !won) { won = true; finish(); return; }
    raf = requestAnimationFrame(loop);
  }
  function finish() {
    if (!st) return;
    cancelAnimationFrame(raf); clearTimeout(endT);
    const k = Math.min(1, energy / st.goal);
    title.textContent = k >= 1 ? '💥 ¡SALA DESATADA! 💥' : `¡Casi! ${Math.round(k * 100)}%`;
    panel.classList.add(k >= 1 ? 'won' : 'lost');
    send('shake_end', { won: k >= 1, pct: Math.round(k * 100) });
    st = null;
    endT = setTimeout(() => panel.classList.add('hidden'), 7000);
  }
  function stop() { if (st) finish(); panel.classList.add('hidden'); }
  return {
    button, panel, stop,
    add: (p) => { if (st) energy += Math.min(60, Number(p.e) || 0); },
    resend: () => { if (st) send('shake_start', { endsAt: st.endsAt, sentAt: Date.now() }); },
  };
}

function joinShake(send) {
  let endsAt = 0, offset = 0, acc = 0, total = 0, iv = 0, last = null, listening = false;
  const big = h('div', { class: 'shake-big' }, '📳');
  const msg = h('p', { class: 'shake-msg' }, '¡Agitá el celu!');
  const sub = h('p', { class: 'shake-sub' }, 'O tocá la pantalla rápido');
  const startBtn = h('button', { class: 'btn', onclick: (e) => { e.stopPropagation(); enable(); } }, '¡Dale!');
  const view = h('div', { class: 'shake-view hidden', onpointerdown: () => bump(6) }, big, msg, sub, startBtn);

  function bump(n) {
    if (Date.now() + offset > endsAt) return;
    acc += n; total += n;
    big.style.transform = `scale(${1 + Math.min(0.5, acc / 80)}) rotate(${(Math.random() - 0.5) * 30}deg)`;
  }
  function onMotion(e) {
    const a = e.accelerationIncludingGravity || e.acceleration;
    if (!a) return;
    if (last) {
      const d = Math.abs(a.x - last.x) + Math.abs(a.y - last.y) + Math.abs(a.z - last.z);
      if (d > 4) bump(Math.min(8, d / 4));
    }
    last = { x: a.x || 0, y: a.y || 0, z: a.z || 0 };
  }
  async function enable() {
    startBtn.hidden = true;
    try { if (typeof DeviceMotionEvent?.requestPermission === 'function') await DeviceMotionEvent.requestPermission(); } catch {}
    if (!listening) { window.addEventListener('devicemotion', onMotion); listening = true; }
  }
  function tick() {
    if (acc > 0) { send('shake', { e: Math.round(acc) }); acc = 0; }
    const left = Math.ceil((endsAt - Date.now() - offset) / 1000);
    if (left <= 0) { msg.textContent = '¡Tiempo!'; sub.textContent = 'Mirá la pantalla grande 👀'; clearInterval(iv); }
    else msg.textContent = `¡Agitá! ${left} s`;
    big.style.transform = '';
  }
  function cleanup() { clearInterval(iv); if (listening) window.removeEventListener('devicemotion', onMotion); listening = false; }
  return {
    view,
    stop: cleanup,
    handlers: {
      shake_start: (p) => {
        offset = (p.sentAt || Date.now()) - Date.now();
        if (endsAt === p.endsAt) return;
        endsAt = p.endsAt; total = 0; acc = 0;
        view.className = 'shake-view';
        sub.textContent = 'O tocá la pantalla rápido';
        startBtn.hidden = typeof DeviceMotionEvent?.requestPermission !== 'function' && listening;
        if (typeof DeviceMotionEvent?.requestPermission !== 'function') enable();
        navigator.vibrate?.([80, 40, 80]);
        clearInterval(iv); iv = setInterval(tick, 600);
      },
      shake_end: (p) => {
        clearInterval(iv);
        view.className = `shake-view ${p.won ? 'won' : 'lost'}`;
        big.textContent = p.won ? '💥' : '😅';
        msg.textContent = p.won ? '¡SALA DESATADA!' : `¡Casi! ${p.pct}%`;
        sub.textContent = 'Tocá para cerrar';
        startBtn.hidden = true;
        if (p.won) navigator.vibrate?.([200, 60, 200]);
        view.onpointerdown = () => { view.classList.add('hidden'); big.textContent = '📳'; view.onpointerdown = () => bump(6); };
      },
    },
  };
}

// ───────────────────────── intérprete LSA (host) ─────────────────────────
// Recuadro fijo con la cámara del intérprete de lengua de señas, siempre visible
// (por encima de subtítulos y del destacado). Tecla I para mostrar/ocultar.
function interpreterBox() {
  const SIZES = ['s', 'm', 'l'];
  let sizeIdx = 1, stream = null;
  const video = h('video', { class: 'interp-video', autoplay: true, muted: true, playsinline: true });
  const select = h('select', { class: 'interp-select', 'aria-label': 'Cámara', onchange: () => start(select.value) });
  const sizeBtn = h('button', { class: 'interp-ctl', title: 'Tamaño', onclick: () => { sizeIdx = (sizeIdx + 1) % SIZES.length; paint(); } }, '⤢');
  const closeBtn = h('button', { class: 'interp-ctl', title: 'Cerrar', onclick: () => stop() }, '✕');
  const box = h('div', { class: 'interp hidden', role: 'region', 'aria-label': 'Intérprete de lengua de señas' },
    h('div', { class: 'interp-bar' }, h('span', { class: 'interp-label' }, '🤟 Intérprete LSA'), select, sizeBtn, closeBtn),
    video);
  const button = h('button', { class: 'btn btn-ghost cap-toggle', onclick: () => (stream ? stop() : start()) });

  function paint() {
    button.textContent = stream ? '🤟 Ocultar intérprete (I)' : '🤟 Intérprete LSA (I)';
    button.classList.toggle('is-on', !!stream);
    box.classList.toggle('hidden', !stream);
    box.dataset.size = SIZES[sizeIdx];
  }

  async function start(deviceId) {
    if (!navigator.mediaDevices?.getUserMedia) return toast('Este navegador no permite usar la cámara.');
    try {
      stream?.getTracks().forEach((t) => t.stop());
      stream = await navigator.mediaDevices.getUserMedia({
        video: deviceId ? { deviceId: { exact: deviceId }, width: { ideal: 1280 } } : { width: { ideal: 1280 } },
        audio: false,
      });
      video.srcObject = stream;
      // Con permiso ya dado, los nombres de las cámaras están disponibles: listamos para elegir una externa.
      const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      const current = stream.getVideoTracks()[0]?.getSettings().deviceId;
      select.replaceChildren(...cams.map((c, i) => h('option', { value: c.deviceId, selected: c.deviceId === current }, c.label || `Cámara ${i + 1}`)));
      select.hidden = cams.length < 2;
    } catch (e) {
      stream = null;
      toast(e.name === 'NotAllowedError' ? 'Sin permiso para usar la cámara.' : `No se pudo abrir la cámara: ${e.message}`);
    }
    paint();
  }

  function stop() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null; video.srcObject = null;
    paint();
  }

  const onKey = (e) => {
    if (e.key.toLowerCase() === 'i' && !e.metaKey && !e.ctrlKey && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) stream ? stop() : start();
  };
  window.addEventListener('keydown', onKey);
  paint();
  return { button, box, stop: () => { window.removeEventListener('keydown', onKey); stop(); } };
}

// ───────────────────────── show de luces ─────────────────────────
// Estilo CrowdScreen / Live Light: cada celu es un píxel de un show sincronizado.
// El host difunde {mode, startAt, sentAt}; cada celu calcula el color con su reloj
// corregido, así no hace falta mandar un mensaje por cuadro.
// Sin estrobo: ningún efecto parpadea a más de 2 veces por segundo (fotosensibilidad).
const LIGHT_MODES = [
  ['latido', '❤️ Latido'],
  ['arcoiris', '🌈 Arcoíris'],
  ['ola', '🌊 Ola'],
  ['fiesta', '🎉 Fiesta'],
];
const FIESTA = ['#ff4d6d', '#ffb347', '#3ddc97', '#4dabff', '#b15cff', '#ffe14d'];

function lightColor(mode, t, pos = 0.5, seed = 0) {
  const s = t / 1000;
  if (mode === 'latido') {
    const ph = (s * 72 / 60) % 1; // 72 lpm
    const g = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));
    const i = Math.max(g(ph, 0.05, 0.06), 0.65 * g(ph, 0.28, 0.07));
    return `hsl(350 95% ${6 + 52 * i}%)`;
  }
  if (mode === 'arcoiris') return `hsl(${(s * 50) % 360} 90% 55%)`;
  if (mode === 'ola') {
    const d = (((s * 0.45 - pos) % 1) + 1) % 1; // banda que recorre la sala de izquierda a derecha
    const i = Math.exp(-((Math.min(d, 1 - d) * 7) ** 2));
    return `hsl(${190 + pos * 140} 95% ${5 + 58 * i}%)`;
  }
  if (mode === 'fiesta') {
    const beat = Math.floor(s * 2); // 2 por segundo, debajo del umbral de 3 Hz
    const n = Math.abs(Math.sin((beat + 1) * 12.9898 + seed * 78.233) * 43758.5453) % 1;
    return FIESTA[Math.floor(n * FIESTA.length)];
  }
  return '#000';
}

function lightsControl(send) {
  let state = { mode: 'off', startAt: 0 };
  let raf = 0;
  const swatch = h('div', { class: 'lights-swatch' });
  const modeBtns = LIGHT_MODES.map(([id, label]) =>
    h('button', { class: 'btn btn-ghost btn-small', 'data-mode': id, onclick: () => setMode(id) }, label));
  const panel = h('div', { class: 'lights-panel hidden' },
    swatch,
    h('div', { class: 'lights-copy' }, h('strong', {}, '💡 ¡Levanten los celus!'), h('span', { class: 'muted' }, 'Cada pantalla es un píxel del show')),
    h('div', { class: 'lights-modes' }, modeBtns,
      h('button', { class: 'btn btn-small', onclick: () => setMode('off') }, 'Apagar')),
  );
  const button = h('button', { class: 'btn btn-ghost cap-toggle', onclick: () => setMode(state.mode === 'off' ? 'latido' : 'off') });

  function broadcast() { send('lights', { ...state, sentAt: Date.now() }); }
  function setMode(mode) {
    state = { mode, startAt: Date.now() };
    broadcast();
    paint();
  }
  function tick() {
    swatch.style.background = lightColor(state.mode, Date.now() - state.startAt, 0.5);
    raf = requestAnimationFrame(tick);
  }
  function paint() {
    const on = state.mode !== 'off';
    button.textContent = on ? '💡 Apagar luces' : '💡 Show de luces';
    button.classList.toggle('is-on', on);
    panel.classList.toggle('hidden', !on);
    modeBtns.forEach((b) => b.classList.toggle('is-on', b.dataset.mode === state.mode));
    cancelAnimationFrame(raf);
    if (on) tick();
  }
  paint();
  return { button, panel, resend: () => state.mode !== 'off' && broadcast(), stop: () => { if (state.mode !== 'off') setMode('off'); } };
}

function joinLights() {
  const SEATS = [['izq', 'Izquierda', 0.1], ['centro', 'Centro', 0.5], ['der', 'Derecha', 0.9]];
  const seed = Math.random();
  let pos = (() => { try { const v = localStorage.getItem('pulso:seat'); return v == null ? null : Number(v); } catch { return null; } })();
  let state = { mode: 'off' }, offset = 0, raf = 0, dismissed = false, wakeLock = null;

  const label = h('div', { class: 'lights-label' });
  const picker = h('div', { class: 'seat-picker' },
    h('p', {}, '💡 Show de luces'),
    h('p', { class: 'seat-q' }, '¿De qué lado de la sala estás?'),
    h('div', { class: 'seat-btns' }, SEATS.map(([, name, p]) =>
      h('button', { class: 'btn', onclick: () => choose(p + (Math.random() - 0.5) * 0.15) }, name))),
    h('button', { class: 'btn btn-ghost btn-small', onclick: () => choose(Math.random()) }, 'No sé'),
  );
  const exit = h('button', { class: 'lights-exit', 'aria-label': 'Salir del show', onclick: () => { dismissed = true; paint(); } }, '✕');
  const view = h('div', { class: 'lights-view hidden', onclick: (e) => { if (e.target === view) goFull(); } }, picker, label, exit);

  function choose(p) {
    pos = Math.max(0, Math.min(1, p));
    try { localStorage.setItem('pulso:seat', String(pos)); } catch {}
    goFull();
    paint();
  }
  async function goFull() {
    try { await document.documentElement.requestFullscreen?.(); } catch {}
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch {}
    navigator.vibrate?.(30);
  }
  function tick() {
    view.style.background = lightColor(state.mode, Date.now() + offset - state.startAt, pos ?? 0.5, seed);
    raf = requestAnimationFrame(tick);
  }
  function paint() {
    const on = state.mode !== 'off' && !dismissed;
    view.classList.toggle('hidden', !on);
    picker.hidden = pos != null;
    label.textContent = (LIGHT_MODES.find(([id]) => id === state.mode)?.[1] || '') + ' · levantá el celu';
    cancelAnimationFrame(raf);
    if (on && pos != null) tick(); else view.style.background = '#000';
    if (!on) { try { wakeLock?.release(); } catch {} wakeLock = null; if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); }
  }
  return {
    view,
    handlers: {
      lights: (p) => {
        offset = (p.sentAt || Date.now()) - Date.now(); // reloj del host ≈ reloj local + offset
        if (p.mode !== state.mode) dismissed = false;
        state = p;
        paint();
      },
    },
  };
}

// ───────────────────────── modo accesible (celu) ─────────────────────────
// Lectura en voz alta (Web Speech Synthesis, es-AR), avisos para lectores de pantalla (aria-live),
// letra grande, alto contraste y vibración. Preferencias en localStorage.
function a11yMode() {
  const KEY = 'pulso:a11y';
  let o = { voice: false, caps: false, big: false, contrast: false };
  try { o = { ...o, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch {}
  const canSpeak = 'speechSynthesis' in window;
  const live = h('div', { class: 'sr-only', 'aria-live': 'polite', role: 'status' });
  const alert = h('div', { class: 'sr-only', 'aria-live': 'assertive', role: 'alert' });

  const opt = (key, label, hint) => {
    const b = h('button', { class: 'a11y-opt', role: 'switch', onclick: () => { o[key] = !o[key]; save(); if (key === 'voice' && o.voice) say('Lectura en voz alta activada'); } },
      h('span', { class: 'a11y-opt-label' }, label), h('span', { class: 'a11y-opt-hint' }, hint));
    b.dataset.key = key;
    return b;
  };
  const opts = [
    canSpeak ? opt('voice', '🔊 Leer en voz alta', 'Preguntas nuevas y destacadas') : null,
    canSpeak ? opt('caps', '💬 Leer los subtítulos', 'Lo que dice el presentador') : null,
    opt('big', '🔠 Letra grande', 'Todo más grande'),
    opt('contrast', '◐ Alto contraste', 'Blanco sobre negro puro'),
  ].filter(Boolean);
  const panel = h('div', { class: 'a11y-panel hidden', id: 'a11y-panel' }, opts);
  const button = h('button', { class: 'btn btn-ghost a11y-toggle', 'aria-expanded': 'false', 'aria-controls': 'a11y-panel',
    onclick: () => { const open = panel.classList.toggle('hidden') === false; button.setAttribute('aria-expanded', String(open)); } }, '♿ Modo accesible');

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(o)); } catch {}
    paint();
  }
  function paint() {
    opts.forEach((b) => { const on = !!o[b.dataset.key]; b.setAttribute('aria-checked', String(on)); b.classList.toggle('is-on', on); });
    document.body.classList.toggle('a11y-big', o.big);
    document.body.classList.toggle('a11y-contrast', o.contrast);
    if (!o.voice && !o.caps && canSpeak) speechSynthesis.cancel();
  }
  function say(text) {
    if (!canSpeak) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'es-AR'; u.rate = 1.05;
    const v = speechSynthesis.getVoices().find((x) => x.lang?.startsWith('es-AR')) || speechSynthesis.getVoices().find((x) => x.lang?.startsWith('es'));
    if (v) u.voice = v;
    speechSynthesis.speak(u);
  }
  paint();
  return {
    button, panel, regions: [live, alert],
    newQuestion(q) {
      live.textContent = `Nueva pregunta: ${q.text}`;
      if (o.voice) say(`Nueva pregunta: ${q.text}`);
    },
    highlighted(q) {
      alert.textContent = `Pregunta destacada: ${q.text}`;
      navigator.vibrate?.([120, 60, 120]);
      if (o.voice) { speechSynthesis.cancel(); say(`Pregunta destacada: ${q.text}`); }
    },
    caption(text) { if (o.caps && text) say(text); },
    stop() { if (canSpeak) speechSynthesis.cancel(); document.body.classList.remove('a11y-big', 'a11y-contrast'); },
  };
}

// ───────────────────────── cierre de la charla ─────────────────────────
function countUp(el, to, ms = 1200) {
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms);
    el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3)));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function showShare(root, url, compact) {
  const slot = root.querySelector('.closing-share');
  if (!slot) return;
  if (compact) {
    slot.replaceChildren(h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener', download: 'pulso-resumen.png' }, '📸 Guardar el resumen'));
  } else {
    const c = h('canvas', { class: 'share-qr' });
    QRCode.toCanvas(c, url, { width: 170, margin: 1 }).catch(() => {});
    slot.replaceChildren(c, h('div', { class: 'share-copy' }, h('strong', {}, '📸 Llevate el resumen'), h('span', { class: 'muted' }, 'Guardado en Supabase Storage')));
  }
}

async function summaryImage(code, s) {
  const W = 1080, H = 1350, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(W / 2, 0, 50, W / 2, 0, 1200);
  g.addColorStop(0, '#2a1030'); g.addColorStop(1, '#0b0b12');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  const font = (w, px) => `${w} ${px}px system-ui, -apple-system, Segoe UI, sans-serif`;
  x.textAlign = 'center';
  x.fillStyle = '#ffb347'; x.font = font(700, 34); x.fillText(`PULSO · SALA ${code}`, W / 2, 110);
  const tg = x.createLinearGradient(200, 0, 880, 0); tg.addColorStop(0, '#ff4d6d'); tg.addColorStop(1, '#ffb347');
  x.fillStyle = tg; x.font = font(900, 120); x.fillText('¡Gracias!', W / 2, 250);
  const total = Object.values(s.reactions).reduce((a, b) => a + b, 0);
  const stats = [[s.peak, 'conectados'], [s.questions, 'preguntas'], [s.votes, 'votos'], [total, 'reacciones']];
  stats.forEach(([n, l], i) => {
    const bx = 60 + i * 245, by = 310;
    x.fillStyle = '#161622'; x.beginPath(); x.roundRect(bx, by, 225, 170, 24); x.fill();
    x.fillStyle = '#f4f4f8'; x.font = font(900, 72); x.fillText(String(n), bx + 112, by + 95);
    x.fillStyle = '#9a9ab0'; x.font = font(500, 28); x.fillText(l, bx + 112, by + 140);
  });
  x.font = font(400, 64); x.fillStyle = '#f4f4f8';
  x.fillText(Object.entries(s.reactions).map(([e, n]) => `${e} ${n}`).join('   '), W / 2, 600);
  x.textAlign = 'left';
  x.fillStyle = '#9a9ab0'; x.font = font(700, 30); x.fillText('LAS MÁS VOTADAS', 60, 700);
  const medals = ['🥇', '🥈', '🥉'];
  let y = 740;
  s.top.forEach((q, i) => {
    x.fillStyle = '#161622'; x.beginPath(); x.roundRect(60, y, 960, 150, 24); x.fill();
    x.font = font(400, 56); x.fillText(medals[i], 85, y + 95);
    x.fillStyle = '#f4f4f8'; x.font = font(600, 34);
    const words = ((q.source === 'voice' ? '🎤 ' : '') + q.text).split(' ');
    let line = '', ly = y + 62, lines = 0;
    for (const w of words) {
      if (x.measureText(line + w).width > 700 && line) { x.fillText(line, 175, ly); line = ''; ly += 44; if (++lines === 2) break; }
      line += w + ' ';
    }
    if (lines < 2) x.fillText(line.trim(), 175, ly);
    x.fillStyle = '#ffb347'; x.font = font(800, 34); x.textAlign = 'right'; x.fillText(`${q.votes} 👍`, 995, y + 92); x.textAlign = 'left';
    x.fillStyle = '#9a9ab0';
    y += 170;
  });
  x.textAlign = 'center'; x.fillStyle = '#3ECF8E'; x.font = font(700, 30);
  x.fillText('Hecho con Pulso + Supabase', W / 2, H - 60);
  return new Promise((r) => c.toBlob(r, 'image/png'));
}

function renderClosing(root, code, s, onBack, { compact = false } = {}) {
  const totalReactions = Object.values(s.reactions).reduce((a, b) => a + b, 0);
  const stat = (n, label) => {
    const num = h('strong', {}, '0');
    countUp(num, n);
    return h('div', { class: 'stat' }, num, h('span', {}, label));
  };
  const maxR = Math.max(1, ...Object.values(s.reactions));
  const medals = ['🥇', '🥈', '🥉'];
  root.replaceChildren(h('div', { class: `closing-card${compact ? ' compact' : ''}` },
    h('p', { class: 'closing-kicker' }, `Sala ${code} · resumen`),
    h('h2', { class: 'closing-title' }, compact ? '¡Gracias por participar!' : '¡Gracias!'),
    h('div', { class: 'stats' },
      stat(s.peak, 'personas conectadas'),
      stat(s.questions, 'preguntas'),
      stat(s.voice, 'por voz 🎤'),
      stat(s.votes, 'votos 👍'),
      stat(totalReactions, 'reacciones'),
    ),
    h('div', { class: 'closing-share' }),
    h('div', { class: 'reaction-bars' }, Object.entries(s.reactions).map(([e, n]) =>
      h('div', { class: 'rbar' }, h('span', { class: 'rbar-emoji' }, e),
        h('div', { class: 'rbar-track' }, h('div', { class: 'rbar-fill', style: `width:${(n / maxR) * 100}%` })),
        h('span', { class: 'rbar-n' }, String(n))))),
    s.top.length ? h('div', { class: 'top3' },
      h('h3', {}, 'Las más votadas'),
      s.top.map((q, i) => h('div', { class: 'top-q' },
        h('span', { class: 'top-medal' }, medals[i]),
        h('p', {}, q.source === 'voice' ? '🎤 ' : '', q.text),
        h('span', { class: 'top-votes' }, `${q.votes} 👍`)))) : null,
    h('button', { class: 'btn btn-ghost', onclick: onBack }, compact ? 'Cerrar' : 'Volver a la sala'),
    compact ? null : h('p', { class: 'muted small closing-foot' }, 'Hecho con Pulso + Supabase Realtime · Storage'),
  ));
}

// ───────────────────────── subtítulos (host) ─────────────────────────
// Escucha el micrófono de la compu del presentador y difunde el texto por broadcast.
// Eventos: caption_status {on}, caption_final {id, text}, caption_interim {text}, caption_snapshot {on, lines}.
function hostCaptions(send) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const MAX_LINES = 30;
  const lines = []; // [{id, text}]
  let on = false, rec = null, nextId = 1, interim = '', lastInterimSent = 0, interimTimer = null;

  const finalEl = h('span', { class: 'cap-final' });
  const interimEl = h('span', { class: 'cap-interim' });
  const bar = h('div', { class: 'caption-bar hidden', 'aria-live': 'polite' }, h('div', { class: 'cap-text' }, h('p', { class: 'cap-inner' }, finalEl, interimEl)));
  const button = h('button', { class: 'btn btn-ghost cap-toggle', onclick: () => toggle() });

  const supported = !!SR && window.isSecureContext;
  function paint() {
    button.textContent = !supported ? 'Subtítulos: no disponible en este navegador' : on ? '⏹ Apagar subtítulos (C)' : '💬 Activar subtítulos (C)';
    button.disabled = !supported;
    button.classList.toggle('is-on', on);
    bar.classList.toggle('hidden', !on);
    // En pantalla: las últimas dos frases cerradas + lo que se está diciendo.
    finalEl.textContent = lines.slice(-2).map((l) => l.text).join(' ') + (interim ? ' ' : '');
    interimEl.textContent = interim;
  }

  function sendInterim() {
    clearTimeout(interimTimer);
    const wait = 150 - (Date.now() - lastInterimSent);
    if (wait > 0) { interimTimer = setTimeout(sendInterim, wait); return; }
    lastInterimSent = Date.now();
    send('caption_interim', { text: interim });
  }

  function startRec() {
    rec = new SR();
    rec.lang = 'es-AR';
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (ev) => {
      let partial = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const text = ev.results[i][0].transcript.trim();
        if (!text) continue;
        if (ev.results[i].isFinal) {
          const line = { id: nextId++, text: text.charAt(0).toUpperCase() + text.slice(1) };
          lines.push(line);
          if (lines.length > MAX_LINES) lines.shift();
          send('caption_final', line);
        } else {
          partial += (partial ? ' ' : '') + text;
        }
      }
      interim = partial;
      sendInterim();
      paint();
    };
    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        toast('Sin permiso de micrófono para los subtítulos.');
        setOn(false);
      }
      // no-speech / network / aborted: onend reinicia solo.
    };
    // Chrome corta el reconocimiento cada tanto (silencio, ~1 min): si seguimos activos, reiniciamos.
    rec.onend = () => {
      if (!on) return;
      setTimeout(() => { if (on) { try { startRec(); } catch {} } }, 200);
    };
    rec.start();
  }

  function setOn(value) {
    on = value;
    interim = '';
    if (on) { try { startRec(); } catch (e) { toast(`No se pudo iniciar: ${e.message}`); on = false; } }
    else { try { rec?.abort(); } catch {} rec = null; }
    send('caption_status', { on });
    paint();
  }

  const toggle = () => supported && setOn(!on);
  const onKey = (e) => {
    if (e.key.toLowerCase() === 'c' && !e.metaKey && !e.ctrlKey && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) toggle();
  };
  window.addEventListener('keydown', onKey);
  paint();

  return {
    button, bar,
    sendSnapshot: () => send('caption_snapshot', { on, lines: lines.slice(-15), interim }),
    stop: () => { window.removeEventListener('keydown', onKey); if (on) setOn(false); },
  };
}

// ───────────────────────── subtítulos (celu) ─────────────────────────
function joinCaptions() {
  const SIZES = [18, 22, 28, 34, 42, 52];
  let sizeIdx = (() => {
    try {
      const raw = localStorage.getItem('pulso:capsize');
      const v = raw == null ? NaN : Number(raw);
      return Number.isInteger(v) && v >= 0 && v < SIZES.length ? v : 2;
    } catch { return 2; }
  })();
  let on = false, open = false;
  const lines = new Map(); // id → text
  let interim = '';

  const statusEl = h('span', { class: 'cap-status' });
  const openButton = h('button', { class: 'cap-open', type: 'button', onclick: () => setOpen(true) },
    h('span', {}, '💬 Subtítulos en vivo'), statusEl);

  const scroller = h('div', { class: 'cap-scroll', 'aria-live': 'polite' });
  const offNote = h('p', { class: 'muted cap-off' }, 'El presentador todavía no activó los subtítulos. Apenas los active, aparecen acá.');
  const sizeLabel = h('span', { class: 'cap-size' });
  const view = h('div', { class: 'cap-view hidden', role: 'dialog', 'aria-label': 'Subtítulos en vivo' },
    h('div', { class: 'cap-view-bar' },
      h('button', { class: 'btn btn-ghost btn-small', onclick: () => setOpen(false) }, '← Volver'),
      h('div', { class: 'cap-size-ctrl' },
        h('button', { class: 'btn btn-ghost btn-small', 'aria-label': 'Achicar letra', onclick: () => resize(-1) }, 'A−'),
        sizeLabel,
        h('button', { class: 'btn btn-ghost btn-small', 'aria-label': 'Agrandar letra', onclick: () => resize(1) }, 'A+'),
      ),
    ),
    offNote,
    scroller,
  );

  function resize(d) {
    sizeIdx = Math.max(0, Math.min(SIZES.length - 1, sizeIdx + d));
    try { localStorage.setItem('pulso:capsize', sizeIdx); } catch {}
    paint();
  }

  function setOpen(v) {
    open = v;
    view.classList.toggle('hidden', !open);
    document.body.style.overflow = open ? 'hidden' : '';
    paint();
  }

  function paint() {
    statusEl.textContent = on ? 'EN VIVO' : 'apagados';
    statusEl.classList.toggle('live', on);
    openButton.classList.toggle('is-live', on);
    offNote.hidden = on || lines.size > 0;
    view.style.setProperty('--cap-size', `${SIZES[sizeIdx]}px`);
    sizeLabel.textContent = `${SIZES[sizeIdx]}`;
    if (!open) return;
    const nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
    const nodes = [...lines.values()].map((t) => h('p', { class: 'cap-line' }, t));
    if (interim) nodes.push(h('p', { class: 'cap-line cap-line-interim' }, interim));
    scroller.replaceChildren(...nodes);
    if (nearBottom) scroller.scrollTop = scroller.scrollHeight;
  }

  const addLine = (l) => { lines.set(l.id, l.text); while (lines.size > 200) lines.delete(lines.keys().next().value); };

  return {
    openButton, view,
    handlers: {
      caption_status: (p) => { on = !!p.on; if (!on) interim = ''; paint(); },
      caption_final: (p) => { addLine(p); interim = ''; on = true; paint(); },
      caption_interim: (p) => { interim = p.text || ''; on = true; paint(); },
      caption_snapshot: (p) => { on = !!p.on; (p.lines || []).forEach(addLine); interim = p.interim || ''; paint(); },
    },
  };
}

// ───────────────────────── vista: público ─────────────────────────
function JoinView(code) {
  document.body.className = 'theme-dark join';
  let alive = true;
  let channel = null;
  let room = null;
  const questions = new Map();
  const votesKey = `pulso:votes:${code}`;
  const voted = new Set((() => { try { return JSON.parse(localStorage.getItem(votesKey) || '[]'); } catch { return []; } })());
  const saveVotes = () => { try { localStorage.setItem(votesKey, JSON.stringify([...voted])); } catch {} };

  const countEl = h('span', {}, '…');
  const list = h('ul', { class: 'q-list' });
  const listEmpty = h('p', { class: 'muted small' }, 'Sin preguntas todavía.');

  // Reacciones
  let lastTap = 0;
  const reactionRow = h('div', { class: 'reactions' }, EMOJIS.map((emoji) =>
    h('button', { class: 'reaction-btn', 'aria-label': `Reaccionar ${emoji}`, onclick: (e) => react(emoji, e.currentTarget) }, emoji)));

  async function react(emoji, btn) {
    const now = Date.now();
    if (!room || now - lastTap < 120) return;
    lastTap = now;
    navigator.vibrate?.(12);
    btn.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.25)' }, { transform: 'scale(1)' }], { duration: 220 });
    const { error } = await supabase.from('reactions').insert({ room_id: room.id, emoji });
    if (error) toast('No se pudo enviar la reacción');
  }

  // Pregunta por texto
  const textInput = h('textarea', { class: 'input', rows: 2, maxlength: 500, placeholder: 'Escribí tu pregunta…' });
  const sendBtn = h('button', { class: 'btn', type: 'submit' }, 'Enviar');
  const form = h('form', { class: 'ask-form', onsubmit: async (e) => {
    e.preventDefault();
    const text = textInput.value.trim();
    if (!text) return;
    sendBtn.disabled = true;
    const ok = await sendQuestion(text, 'text');
    sendBtn.disabled = false;
    if (ok) textInput.value = '';
  } }, textInput, sendBtn);

  async function sendQuestion(text, source) {
    if (!room) return false;
    const { error } = await supabase.from('questions').insert({ room_id: room.id, text: text.slice(0, 500), source });
    if (error) { toast(`No se pudo enviar: ${error.message}`); return false; }
    toast('¡Pregunta enviada!');
    return true;
  }

  // Pregunta por voz (Web Speech API)
  const voiceBlock = buildVoice();

  // Subtítulos en vivo (los genera el host)
  const caps = joinCaptions();
  const closingView = h('div', { class: 'closing hidden' });
  const lightsView = joinLights();
  const a11y = a11yMode();
  const shakeView = joinShake((event, payload) => channel?.send({ type: 'broadcast', event, payload }));

  app.append(h('main', { class: 'join-wrap' },
    h('header', { class: 'join-header' },
      h('a', { class: 'brand small brand-link', href: BASE, title: 'Volver al inicio', onclick: (e) => { e.preventDefault(); navigate('/'); } }, 'Pulso'),
      h('div', { class: 'pill' }, `Sala ${code}`),
      h('div', { class: 'pill' }, h('span', { class: 'live-dot' }), countEl),
    ),
    h('div', { class: 'join-tools' }, caps.openButton, a11y.button),
    a11y.panel,
    reactionRow,
    voiceBlock,
    form,
    h('h3', { class: 'section-title small' }, 'Preguntas de la sala'),
    listEmpty,
    list,
  ), caps.view, closingView, lightsView.view, shakeView.view, ...a11y.regions);

  function buildVoice() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR || !window.isSecureContext) return null;

    const live = h('p', { class: 'transcript muted' }, 'Mantené apretado y hablá. Al soltar, se envía.');
    const btn = h('button', { class: 'ptt', type: 'button' }, h('span', { class: 'ptt-icon' }, '🎤'), h('span', { class: 'ptt-label' }, 'Mantené para hablar'));
    const block = h('section', { class: 'voice' }, btn, live);

    let rec = null, transcript = '', holding = false, starting = false;

    function start(e) {
      e.preventDefault();
      if (holding || starting) return;
      holding = true; transcript = '';
      btn.classList.add('recording');
      btn.querySelector('.ptt-label').textContent = 'Escuchando… soltá para enviar';
      live.textContent = '…';
      live.classList.remove('muted');
      navigator.vibrate?.(20);
      rec = new SR();
      rec.lang = 'es-AR';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (ev) => {
        transcript = Array.from(ev.results, (r) => r[0].transcript).join(' ').replace(/\s+/g, ' ').trim();
        live.textContent = transcript || '…';
      };
      rec.onerror = (ev) => {
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          toast('Sin permiso de micrófono. Usá el campo de texto.');
          block.remove();
        } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
          toast(`Error de voz: ${ev.error}`);
        }
      };
      rec.onend = async () => {
        const text = transcript.trim();
        reset();
        if (text) {
          live.textContent = `“${text}”`;
          await sendQuestion(text, 'voice');
        } else {
          live.textContent = 'No te escuché. Probá de nuevo.';
        }
      };
      starting = true;
      try { rec.start(); } catch { /* ya iniciado */ }
      starting = false;
    }

    function stop() {
      if (!holding) return;
      holding = false;
      btn.querySelector('.ptt-label').textContent = 'Enviando…';
      // Pequeño margen para que entre la última palabra.
      setTimeout(() => { try { rec?.stop(); } catch {} }, 250);
    }

    function reset() {
      holding = false;
      btn.classList.remove('recording');
      btn.querySelector('.ptt-label').textContent = 'Mantené para hablar';
      live.classList.add('muted');
    }

    btn.addEventListener('pointerdown', (e) => { btn.setPointerCapture?.(e.pointerId); start(e); });
    btn.addEventListener('pointerup', stop);
    btn.addEventListener('pointercancel', stop);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
    btn.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) start(e); });
    btn.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') stop(); });
    return block;
  }

  // Lista de preguntas + votos
  const items = new Map();
  function renderList() {
    const sorted = sortQuestions(questions.values());
    listEmpty.hidden = sorted.length > 0;
    sorted.forEach((q) => {
      let li = items.get(q.id);
      if (!li) {
        const voteBtn = h('button', { class: 'vote-btn', onclick: () => vote(q.id) });
        li = h('li', { class: 'q-item enter' }, h('p', { class: 'q-item-text' }), voteBtn);
        li._vote = voteBtn;
        items.set(q.id, li);
      }
      li.firstChild.replaceChildren(q.source === 'voice' ? '🎤 ' : '', q.text);
      li._vote.replaceChildren('👍 ', h('strong', {}, String(q.votes)));
      li._vote.disabled = voted.has(q.id);
      li._vote.classList.toggle('voted', voted.has(q.id));
      li.classList.toggle('is-highlighted', q.highlighted);
      list.append(li);
    });
  }

  async function vote(id) {
    if (voted.has(id)) return;
    voted.add(id); saveVotes();
    const q = questions.get(id);
    q.votes += 1; renderList(); // optimista
    navigator.vibrate?.(10);
    if (!(await ensureUser())) {
      voted.delete(id); saveVotes(); q.votes -= 1; renderList();
      return toast('No se pudo iniciar sesión para votar');
    }
    const { data, error } = await supabase.rpc('vote_question', { qid: id });
    if (error) {
      q.votes -= 1;
      // La base rechaza el segundo voto de la misma persona (clave única en votes).
      if (/already_voted/.test(error.message)) toast('Ya votaste esta pregunta');
      else { voted.delete(id); saveVotes(); toast('No se pudo votar'); }
      renderList();
    } else if (typeof data === 'number') { q.votes = data; renderList(); }
  }

  // Votos que esta persona ya hizo, según la base (RLS: solo ve los suyos).
  async function loadMyVotes() {
    if (!(await ensureUser())) return;
    const { data } = await supabase.from('votes').select('question_id');
    (data || []).forEach((v) => voted.add(v.question_id));
    saveVotes(); renderList();
  }

  (async () => {
    try { room = await getRoom(code); } catch (e) { return errorView('No pudimos conectar con la base.', e.message); }
    if (!alive) return;
    if (!room) return errorView(`No existe la sala ${code}.`, 'Revisá el código en la pantalla.');
    loadMyVotes();

    channel = roomChannel(room, {
      presenceKey: deviceId,
      onPresence: (n) => { countEl.textContent = `${n} en la sala`; },
      onQuestion: (q) => {
        const prev = questions.get(q.id);
        questions.set(q.id, q); renderList();
        if (!prev) a11y.newQuestion(q);
        else if (q.highlighted && !prev.highlighted) a11y.highlighted(q);
      },
      onBroadcast: {
        ...caps.handlers,
        caption_final: (p) => { caps.handlers.caption_final?.(p); a11y.caption(p.text); },
        ...lightsView.handlers,
        ...shakeView.handlers,
        closing: (summary) => {
          renderClosing(closingView, code, summary, () => closingView.classList.add('hidden'), { compact: true });
          closingView.classList.remove('hidden');
        },
        closing_image: ({ url }) => { if (/^https:\/\/[a-z0-9]+\.supabase\.co\//.test(url)) showShare(closingView, url, true); },
      },
    });
    channel.subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        await channel.track({ role: 'audience', at: Date.now() });
        channel.send({ type: 'broadcast', event: 'caption_sync_request', payload: {} });
        const data = await loadQuestions(room.id).catch(() => []);
        data.forEach((q) => questions.set(q.id, q));
        renderList();
      }
    });
  })();

  return () => { alive = false; shakeView.stop(); a11y.stop(); channel && supabase.removeChannel(channel); };
}

// ───────────────────────── router ─────────────────────────
function route() {
  if (!supabase) {
    document.body.className = 'theme-dark';
    return mount(() => errorView('Falta configurar Supabase.', 'Completá SUPABASE_URL y SUPABASE_ANON_KEY en public/config.js y corré supabase/schema.sql.'));
  }
  const rel = location.pathname.startsWith(BASE) ? location.pathname.slice(BASE.length - 1) : location.pathname;
  const path = rel.replace(/\/+$/, '') || '/';
  let m;
  if ((m = path.match(/^\/host\/([A-Za-z]{4})$/))) {
    const code = m[1].toUpperCase();
    return mount(() => HostView(code));
  }
  if ((m = path.match(/^\/join\/([A-Za-z]{4})$/))) {
    const code = m[1].toUpperCase();
    return mount(() => JoinView(code));
  }
  if (path !== '/') history.replaceState({}, '', BASE);
  mount(HomeView);
}

window.addEventListener('popstate', route);
route();
