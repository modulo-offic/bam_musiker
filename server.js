require('dotenv').config();
const express = require('express');
const TelegramBot = require('node-telegram-bot-api');
const Database = require('better-sqlite3');
const axios = require('axios');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN;
const WEBAPP_URL = process.env.WEBAPP_URL;

if (!BOT_TOKEN) { console.error('BOT_TOKEN not set'); process.exit(1); }

// ─── DB ───────────────────────────────────────────────────────────────────────
const db = new Database(process.env.DB_PATH || './music.db');
db.exec(`
  CREATE TABLE IF NOT EXISTS tracks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    file_id TEXT NOT NULL,
    title TEXT,
    artist TEXT,
    duration INTEGER DEFAULT 0,
    size INTEGER DEFAULT 0,
    mime_type TEXT,
    source TEXT DEFAULT 'telegram',
    added_at INTEGER DEFAULT (strftime('%s','now'))
  );
  CREATE TABLE IF NOT EXISTS likes (
    user_id INTEGER NOT NULL,
    track_id INTEGER NOT NULL,
    liked_at INTEGER DEFAULT (strftime('%s','now')),
    PRIMARY KEY (user_id, track_id)
  );
  CREATE TABLE IF NOT EXISTS play_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    track_id INTEGER NOT NULL,
    played_at INTEGER DEFAULT (strftime('%s','now')),
    duration_s INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS user_settings (
    user_id INTEGER PRIMARY KEY,
    yandex_token TEXT,
    settings TEXT DEFAULT '{}'
  );
  CREATE INDEX IF NOT EXISTS idx_tracks_user  ON tracks(user_id);
  CREATE INDEX IF NOT EXISTS idx_likes_user   ON likes(user_id);
  CREATE INDEX IF NOT EXISTS idx_history_user ON play_history(user_id);
`);

// ─── Bot ──────────────────────────────────────────────────────────────────────
const bot = new TelegramBot(BOT_TOKEN, { polling: true });
bot.setMyCommands([
  { command: 'start',  description: '🎵 Открыть плеер' },
  { command: 'help',   description: '❓ Как добавить музыку' },
  { command: 'stats',  description: '📊 Статистика' },
  { command: 'sync',   description: '🔄 Импорт из ВК / Яндекса' },
]);

const playerBtn = (uid) => ({ inline_keyboard: [[{ text: '🎧 Открыть плеер', web_app: { url: `${WEBAPP_URL}?user_id=${uid}` } }]] });

bot.onText(/\/start/, (msg) => {
  const uid = msg.from.id;
  bot.sendMessage(uid,
    `👋 Привет, ${msg.from.first_name}!\n\n` +
    `*TG Music* — личный плеер в Telegram.\n\n` +
    `🗂 *Как хранится музыка:*\n` +
    `Отправь мне аудиофайл — он сохранится в *твоём* Telegram (как обычное сообщение). На нашем сервере хранятся только ID файла и название трека. Реальные аудиоданные — только в Telegram.\n\n` +
    `Поддерживаются MP3, FLAC, OGG, M4A до 50 МБ.\n\nОтправь первый трек! 🎵`,
    { parse_mode: 'Markdown', reply_markup: playerBtn(uid) }
  );
});

bot.onText(/\/help/, (msg) => {
  bot.sendMessage(msg.from.id,
    `*Как добавить треки:*\n\n` +
    `1. Отправь аудиофайл прямо в этот чат\n` +
    `2. Поддерживаемые форматы: MP3, FLAC, OGG, M4A, WAV\n` +
    `3. Лимит: 50 МБ на файл (ограничение Telegram)\n` +
    `4. Файл хранится в твоём Telegram\n\n` +
    `*Фишки плеера:*\n` +
    `❤️ Лайки • 🎨 Эквалайзер • 👤 Исполнители\n` +
    `✨ Рекомендации • 📊 Статистика • 🔀 Shuffle`,
    { parse_mode: 'Markdown', reply_markup: playerBtn(msg.from.id) }
  );
});

bot.onText(/\/stats/, (msg) => {
  const uid = msg.from.id;
  const t  = db.prepare('SELECT COUNT(*) as c FROM tracks WHERE user_id=?').get(uid)?.c || 0;
  const p  = db.prepare('SELECT COUNT(*) as c FROM play_history WHERE user_id=?').get(uid)?.c || 0;
  const l  = db.prepare('SELECT COUNT(*) as c FROM likes WHERE user_id=?').get(uid)?.c || 0;
  const top = db.prepare(`
    SELECT t.artist, COUNT(*) as pl FROM play_history ph
    JOIN tracks t ON ph.track_id=t.id WHERE ph.user_id=?
    GROUP BY t.artist ORDER BY pl DESC LIMIT 3
  `).all(uid);
  let text = `📊 *Статистика*\n\n🎵 Треков: *${t}*\n▶️ Прослушиваний: *${p}*\n❤️ Лайков: *${l}*`;
  if (top.length) text += '\n\n🏆 *Топ:*\n' + top.map((a,i) => `${i+1}. ${a.artist} — ${a.pl}×`).join('\n');
  bot.sendMessage(uid, text, { parse_mode: 'Markdown', reply_markup: playerBtn(uid) });
});

bot.onText(/\/sync/, (msg) => {
  bot.sendMessage(msg.from.id, '🔄 Выбери источник:', {
    reply_markup: { inline_keyboard: [
      [{ text: '🟦 ВКонтакте', callback_data: 'sync_vk' }],
      [{ text: '🟡 Яндекс Музыка', callback_data: 'sync_ym' }],
    ]}
  });
});

bot.on('callback_query', (q) => {
  bot.answerCallbackQuery(q.id);
  if (q.data === 'sync_vk') {
    bot.sendMessage(q.from.id,
      '🟦 *ВКонтакте*\n\nVK закрыл Audio API. Для импорта:\n1. Скачай треки через vk.com вручную\n2. Или используй сторонние утилиты\n3. Отправь MP3-файлы прямо мне',
      { parse_mode: 'Markdown' }
    );
  }
  if (q.data === 'sync_ym') {
    bot.sendMessage(q.from.id,
      '🟡 *Яндекс Музыка*\n\nОтправь мне свой токен (найди в DevTools → Application → Cookies → `Session_id`).\n\nОтправь токен следующим сообщением:',
      { parse_mode: 'Markdown' }
    );
    bot.once('message', (m) => {
      if (m.from.id !== q.from.id || !m.text) return;
      db.prepare('INSERT INTO user_settings(user_id,yandex_token) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET yandex_token=excluded.yandex_token').run(m.from.id, m.text.trim());
      bot.sendMessage(m.from.id, '✅ Токен сохранён! Открой плеер → Импорт → Яндекс Музыка.');
    });
  }
});

async function addTrack(msg, f) {
  const uid = msg.from.id;
  if (db.prepare('SELECT id FROM tracks WHERE user_id=? AND file_id=?').get(uid, f.file_id)) {
    bot.sendMessage(uid, '⚠️ Этот трек уже в библиотеке!'); return;
  }
  const title  = f.title  || f.file_name?.replace(/\.[^.]+$/,'') || 'Без названия';
  const artist = f.performer || 'Неизвестный исполнитель';
  db.prepare('INSERT INTO tracks(user_id,file_id,title,artist,duration,size,mime_type) VALUES(?,?,?,?,?,?,?)').run(uid, f.file_id, title, artist, f.duration||0, f.file_size||0, f.mime_type||'audio/mpeg');
  const total = db.prepare('SELECT COUNT(*) as c FROM tracks WHERE user_id=?').get(uid)?.c;
  bot.sendMessage(uid, `✅ *${artist} — ${title}*\n\nДобавлено! Треков в библиотеке: ${total}`, { parse_mode: 'Markdown', reply_markup: playerBtn(uid) });
}

bot.on('audio',    (m) => addTrack(m, m.audio));
bot.on('document', (m) => { if (m.document?.mime_type?.startsWith('audio/')) addTrack(m, m.document); });

// ─── API ──────────────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/tracks', (req, res) => {
  const { user_id, search, artist } = req.query;
  if (!user_id) return res.status(400).json({ error: 'user_id required' });
  let q = `SELECT t.*, CASE WHEN l.track_id IS NOT NULL THEN 1 ELSE 0 END as liked
    FROM tracks t LEFT JOIN likes l ON l.track_id=t.id AND l.user_id=t.user_id
    WHERE t.user_id=?`;
  const p = [user_id];
  if (search)  { q += ' AND (t.title LIKE ? OR t.artist LIKE ?)'; p.push(`%${search}%`,`%${search}%`); }
  if (artist)  { q += ' AND t.artist=?'; p.push(artist); }
  q += ' ORDER BY t.added_at DESC LIMIT 500';
  const tracks = db.prepare(q).all(...p);
  const total  = db.prepare('SELECT COUNT(*) as c FROM tracks WHERE user_id=?').get(user_id)?.c || 0;
  res.json({ tracks, total });
});

app.get('/health', (req, res) => {
  res.status(200).send('ok');
});

app.get('/api/artists', (req, res) => {
  const { user_id } = req.query;
  if (!user_id) return res.status(400).json({ error: 'user_id required' });
  const artists = db.prepare(`
    SELECT t.artist,
      COUNT(*) as track_count,
      SUM(t.duration) as total_duration,
      COALESCE(ph.plays,0) as plays
    FROM tracks t
    LEFT JOIN (
      SELECT t2.artist, COUNT(*) as plays FROM play_history ph2
      JOIN tracks t2 ON ph2.track_id=t2.id WHERE ph2.user_id=? GROUP BY t2.artist
    ) ph ON ph.artist=t.artist
    WHERE t.user_id=? GROUP BY t.artist ORDER BY ph.plays DESC, track_count DESC
  `).all(user_id, user_id);
  res.json(artists);
});

app.get('/api/liked', (req, res) => {
  const { user_id } = req.query;
  if (!user_id) return res.status(400).json({ error: 'user_id required' });
  const tracks = db.prepare(`
    SELECT t.*, 1 as liked FROM tracks t
    JOIN likes l ON l.track_id=t.id WHERE l.user_id=? ORDER BY l.liked_at DESC
  `).all(user_id);
  res.json({ tracks });
});

app.post('/api/like', (req, res) => {
  const { user_id, track_id, liked } = req.body;
  if (!user_id || !track_id) return res.status(400).json({ error: 'missing fields' });
  if (liked) db.prepare('INSERT OR IGNORE INTO likes(user_id,track_id) VALUES(?,?)').run(user_id, track_id);
  else db.prepare('DELETE FROM likes WHERE user_id=? AND track_id=?').run(user_id, track_id);
  res.json({ ok: true });
});

app.get('/api/stream/:file_id', async (req, res) => {
  const { user_id } = req.query;
  const { file_id } = req.params;
  if (!user_id) return res.status(400).json({ error: 'user_id required' });
  const track = db.prepare('SELECT * FROM tracks WHERE file_id=? AND user_id=?').get(file_id, user_id);
  if (!track) return res.status(404).json({ error: 'Track not found' });
  try {
    const fi  = await bot.getFile(file_id);
    const url = `https://api.telegram.org/file/bot${BOT_TOKEN}/${fi.file_path}`;
    const range = req.headers.range;
    if (range) {
      const [s,e] = range.replace('bytes=','').split('-');
      const start = parseInt(s), end = e ? parseInt(e) : (track.size-1);
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${track.size||'*'}`,
        'Accept-Ranges': 'bytes', 'Content-Length': end-start+1,
        'Content-Type': track.mime_type||'audio/mpeg',
      });
      const r = await axios.get(url, { responseType:'stream', headers:{ Range:`bytes=${start}-${end}` } });
      r.data.pipe(res);
    } else {
      res.setHeader('Content-Type', track.mime_type||'audio/mpeg');
      res.setHeader('Accept-Ranges', 'bytes');
      if (track.size) res.setHeader('Content-Length', track.size);
      const r = await axios.get(url, { responseType:'stream' });
      r.data.pipe(res);
    }
  } catch(e) { res.status(500).json({ error: 'Stream failed: '+e.message }); }
});

app.post('/api/play', (req, res) => {
  const { user_id, track_id, duration_s } = req.body;
  if (!user_id || !track_id) return res.status(400).json({ error: 'missing fields' });
  db.prepare('INSERT INTO play_history(user_id,track_id,duration_s) VALUES(?,?,?)').run(user_id, track_id, duration_s||0);
  res.json({ ok: true });
});

app.get('/api/recommendations', (req, res) => {
  const { user_id } = req.query;
  if (!user_id) return res.status(400).json({ error: 'user_id required' });
  const topArtists = db.prepare(`
    SELECT t.artist, COUNT(*) as plays FROM play_history ph
    JOIN tracks t ON ph.track_id=t.id WHERE ph.user_id=?
    GROUP BY t.artist ORDER BY plays DESC LIMIT 5
  `).all(user_id);
  const favs = db.prepare(`
    SELECT t.*, COUNT(*) as play_count FROM play_history ph
    JOIN tracks t ON ph.track_id=t.id WHERE ph.user_id=?
    GROUP BY ph.track_id ORDER BY play_count DESC LIMIT 10
  `).all(user_id);
  const liked = db.prepare(`
    SELECT t.* FROM tracks t JOIN likes l ON l.track_id=t.id
    WHERE l.user_id=? ORDER BY l.liked_at DESC LIMIT 10
  `).all(user_id);
  const aList = topArtists.map(a=>a.artist);
  let discover = [];
  if (aList.length) {
    const ph = aList.map(()=>'?').join(',');
    discover = db.prepare(`
      SELECT t.* FROM tracks t
      LEFT JOIN play_history ph ON ph.track_id=t.id AND ph.user_id=?
      WHERE t.user_id=? AND t.artist IN (${ph}) AND ph.id IS NULL LIMIT 15
    `).all(user_id, user_id, ...aList);
  }
  const seen = new Set();
  const dedup = arr => arr.filter(t=>{ if(seen.has(t.id)) return false; seen.add(t.id); return true; });
  res.json({ favorites: dedup(favs).slice(0,8), liked_recently: dedup(liked).slice(0,8), discover: dedup(discover).slice(0,8), top_artists: topArtists });
});

app.get('/api/stats', (req, res) => {
  const { user_id } = req.query;
  if (!user_id) return res.status(400).json({ error: 'user_id required' });
  res.json({
    totalTracks: db.prepare('SELECT COUNT(*) as c FROM tracks WHERE user_id=?').get(user_id)?.c || 0,
    totalPlays:  db.prepare('SELECT COUNT(*) as c FROM play_history WHERE user_id=?').get(user_id)?.c || 0,
    totalLiked:  db.prepare('SELECT COUNT(*) as c FROM likes WHERE user_id=?').get(user_id)?.c || 0,
    topArtists:  db.prepare(`SELECT t.artist, COUNT(*) as plays FROM play_history ph JOIN tracks t ON ph.track_id=t.id WHERE ph.user_id=? GROUP BY t.artist ORDER BY plays DESC LIMIT 10`).all(user_id),
    recentPlays: db.prepare(`SELECT t.title, t.artist, ph.played_at FROM play_history ph JOIN tracks t ON ph.track_id=t.id WHERE ph.user_id=? ORDER BY ph.played_at DESC LIMIT 20`).all(user_id),
  });
});

app.delete('/api/tracks/:id', (req, res) => {
  const { user_id } = req.query;
  const id = parseInt(req.params.id);
  const track = db.prepare('SELECT * FROM tracks WHERE id=? AND user_id=?').get(id, user_id);
  if (!track) return res.status(404).json({ error: 'Not found' });
  db.prepare('DELETE FROM tracks WHERE id=?').run(id);
  db.prepare('DELETE FROM play_history WHERE track_id=?').run(id);
  db.prepare('DELETE FROM likes WHERE track_id=?').run(id);
  res.json({ ok: true });
});

app.get('/', (req, res) => res.sendFile(path.join(__dirname,'public','index.html')));
app.listen(PORT, '0.0.0.0', () => {
  console.log(`TG Music on port ${PORT}`);
});
