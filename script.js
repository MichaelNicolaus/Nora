const $ = id => document.getElementById(id);
const stage = $('stage'), chat = $('chat'), input = $('input');

// ---------- Pengaturan ----------
const store = {
  get(k, d) { try { return localStorage.getItem(k) || d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} }
};
const config = {
  apiKey: store.get('apiKey', ''),
  model: store.get('model', 'gemini-3.8-flash'),
  persona: store.get('persona', 'Kamu Alya, asisten AI yang ramah. Jawab dalam bahasa Indonesia, singkat, jelas, dan natural seperti mengobrol. Jangan pakai format markdown.')
};
const history = [];
let soundOn = true, busy = false;

// ---------- Status karakter ----------
const LABEL = { idle: 'Siap membantu', thinking: 'Sedang berpikir...', talking: 'Sedang berbicara', listening: 'Mendengarkan...' };
function setState(state) {
  stage.dataset.state = state;
  $('statusText').textContent = LABEL[state];
  const talk = $('vidTalk');
  if (stage.classList.contains('has-talk')) state === 'talking' ? talk.play() : talk.pause();
}

// Video asli (opsional)
$('vidIdle').addEventListener('loadeddata', () => stage.classList.add('has-video'));
$('vidTalk').addEventListener('loadeddata', () => stage.classList.add('has-talk'));

// ---------- Kedip & gerak mata ----------
(function blink() {
  setTimeout(() => {
    stage.classList.add('blink');
    setTimeout(() => { stage.classList.remove('blink'); blink(); }, 130);
  }, 2000 + Math.random() * 3500);
})();
addEventListener('pointermove', e => {
  if (stage.dataset.state === 'thinking') return;
  const x = (e.clientX / innerWidth - .5) * 8, y = (e.clientY / innerHeight - .5) * 5;
  document.querySelectorAll('.iris').forEach(el => el.style.transform = `translate(${x}px,${y}px)`);
});

// ---------- Gerak mulut ----------
let mouthTimer, stopTimer;
function mouth(open) {
  $('mouthOpen').setAttribute('ry', Math.max(1, open));
  $('lipBottom').setAttribute('transform', `translate(0 ${open * .8})`);
  $('lipTop').setAttribute('transform', `translate(0 ${-open * .2})`);
}
function startTalking() {
  stopTalking();
  setState('talking');
  mouthTimer = setInterval(() => mouth(Math.random() * 13), 110);
}
function stopTalking() {
  clearInterval(mouthTimer);
  clearTimeout(stopTimer);
  mouth(0);
  setState('idle');
}

// ---------- Suara ----------
let utterance;
function speak(text) {
  const duration = Math.min(9000, 900 + text.length * 55);
  window.speechSynthesis?.cancel();
  startTalking();
  if (!soundOn || !window.speechSynthesis) { stopTimer = setTimeout(stopTalking, duration); return; }
  const u = utterance = new SpeechSynthesisUtterance(text.replace(/[*_#`]/g, ''));
  u.lang = 'id-ID';
  const voice = speechSynthesis.getVoices().find(v => v.lang.replace('_', '-').startsWith('id'));
  if (voice) u.voice = voice;
  u.pitch = 1.1;
  u.onend = u.onerror = () => { if (utterance === u) stopTalking(); };
  speechSynthesis.speak(u);
}

// ---------- Chat ----------
function addMessage(text, who) {
  const div = document.createElement('div');
  div.className = 'msg ' + who;
  div.textContent = text;
  chat.append(div);
  chat.scrollTop = chat.scrollHeight;
  return div;
}

// ---------- OTAK AI: Gemini ----------
// Model cadangan kalau model utama sedang penuh
const BACKUP_MODELS = ['gemini-3.7-flash', 'gemini-3.5-flash-lite'];
const wait = ms => new Promise(r => setTimeout(r, ms));

async function callGemini(model) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: config.persona }] },
      contents: history.slice(-19)
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error?.message || `HTTP ${res.status}`), { status: res.status });
  const text = data.candidates?.[0]?.content?.parts?.filter(p => !p.thought).map(p => p.text || '').join('').trim();
  if (!text) throw new Error('Gemini tidak mengirim jawaban. Coba tanyakan dengan cara lain.');
  return text;
}

async function askGemini() {
  let lastError;
  for (const model of new Set([config.model, ...BACKUP_MODELS])) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await callGemini(model);
      } catch (err) {
        lastError = err;
        // 500/503 = server sibuk, 429 = kuota, 404 = model tidak tersedia
        if (![404, 429, 500, 503].includes(err.status)) throw err;
        if (err.status === 404 || err.status === 429) break; // langsung ganti model
        if (attempt === 0) await wait(2000);
      }
    }
  }
  throw lastError;
}

function demoReply(q) {
  if (/halo|hai|hello|pagi|siang|sore|malam/i.test(q)) return 'Halo! Aku Alya, senang bertemu kamu.';
  if (/nama|siapa/i.test(q)) return 'Aku Alya, asisten AI kamu.';
  return 'Aku masih dalam mode demo. Buka ⚙️ lalu masukkan API key Gemini supaya aku bisa berpikir sungguhan.';
}

async function send(text) {
  if (busy || !text.trim()) return;
  busy = true; $('sendBtn').disabled = true; input.value = '';
  window.speechSynthesis?.cancel(); utterance = null; stopTalking();
  addMessage(text, 'user');
  history.push({ role: 'user', parts: [{ text }] });
  setState('thinking');
  const bubble = addMessage('...', 'bot');
  try {
    const reply = config.apiKey ? await askGemini()
      : await new Promise(r => setTimeout(() => r(demoReply(text)), 900));
    history.push({ role: 'model', parts: [{ text: reply }] });
    bubble.textContent = reply;
    speak(reply);
  } catch (err) {
    history.pop();
    bubble.textContent = '⚠️ Gagal: ' + err.message;
    setState('idle');
  }
  chat.scrollTop = chat.scrollHeight;
  busy = false; $('sendBtn').disabled = false;
}

$('form').addEventListener('submit', e => { e.preventDefault(); send(input.value); });

// ---------- Mikrofon ----------
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Recognition) {
  const rec = new Recognition();
  rec.lang = 'id-ID';
  let listening = false;
  $('micBtn').onclick = () => {
    if (listening) return rec.stop();
    if (busy) return;
    window.speechSynthesis?.cancel(); utterance = null; stopTalking();
    rec.start();
    listening = true; $('micBtn').classList.add('active'); setState('listening');
  };
  rec.onresult = e => send(e.results[0][0].transcript);
  rec.onerror = e => addMessage('⚠️ Mikrofon: ' + e.error, 'bot');
  rec.onend = () => {
    listening = false; $('micBtn').classList.remove('active');
    if (stage.dataset.state === 'listening') setState('idle');
  };
} else {
  $('micBtn').disabled = true;
  $('micBtn').title = 'Browser ini belum mendukung input suara';
}

// ---------- Tombol ----------
$('soundBtn').onclick = () => {
  soundOn = !soundOn;
  $('soundBtn').textContent = soundOn ? '🔊' : '🔇';
  if (!soundOn) { window.speechSynthesis?.cancel(); utterance = null; stopTalking(); }
};
function showMode() { $('mode').textContent = config.apiKey ? 'Terhubung: ' + config.model : 'Mode demo'; }
$('settingsBtn').onclick = () => {
  for (const k in config) $(k).value = config[k];
  $('settings').returnValue = '';
  $('settings').showModal();
};
$('settings').addEventListener('close', () => {
  if ($('settings').returnValue !== 'save') return;
  for (const k in config) { config[k] = $(k).value.trim(); store.set(k, config[k]); }
  showMode();
});

showMode();
addMessage('Halo! Aku Alya. Ada yang bisa aku bantu?', 'bot');
