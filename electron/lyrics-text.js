'use strict';
/**
 * SPW-Lyrics 文本/歌词逻辑移植（纯 Node，可供主进程与单测使用）
 * ---------------------------------------------------------------------------
 * - TextNormalizer：NFKC + 繁转简 + 去括号/标点 + 版本 token + 多艺人拆分 + 相似度
 * - MatchEngine：标题/艺人/专辑/时长加权 + 录音匹配硬门槛 + 版本/艺人/ISRC/平台 ID 冲突
 * - LyricsQualityRanking：解析质量优先（逐字/逐行/纯文本、时间轴健康、正文完整、结构/翻译）
 * - LyricsContentFilter：清理来源歌词里的 credits 与歌名-歌手标题卡
 * - 解码器：TTML / LRC / 增强 LRC / YRC / KRC / 明文 QRC / 汽水 / 酷我 LRCX / PetitLyrics
 */
const zlib = require('zlib');
const crypto = require('crypto');
const { toSimplified } = require('./trad-simp');

/* ============================ 文本归一化 ============================ */
const VERSION_RE = /(?:\bofficial\s*(?:video|audio|mv)\b|\blyrics?\s*video\b|\blive\b|现场版?|\bremix\b|\bremaster(?:ed)?\b|\bacoustic\b|\borganic\s*version\b|\bcover\b|\binstrumental\b|\binst\.?(?=\s|$|[\])）】])|\boff\s*vocal\b|\bkaraoke\b|纯?伴奏|和声伴奏|纯音乐|无人声|消音|翻唱|完整版|\bradio\s*edit\b|\bsped\s*up\b|\bslowed\b|\bdemo\b|\btv\s*(?:size|ver\.?)\b|\ba\s*cappella\b|\bacapella\b|清唱|\bunplugged\b|钢琴版|交响版|\bdj版?|\bpiano\s*ver(?:sion)?\b|\borchestral\b|加速版|慢放|变速|升调|降调|\breprise\b)/gi;
const BRACKET_RE = /[\[【(（].*?[\]】)）]/g;
const PUNCT_RE = /[^\p{L}\p{N}]+/gu;
const ARTIST_SPLIT_RE = /\s*(?:\/|、|,|，|;|；|&|＆|\+|×|\||\bfeat(?:\.|\b)|\bft(?:\.|\b)|\bwith\b)\s*/gi;

function normalize(value) {
  return toSimplified(String(value == null ? '' : value).normalize('NFKC'))
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(BRACKET_RE, ' ')
    .replace(PUNCT_RE, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}
function compact(value) { return normalize(value).replace(/ /g, ''); }
function removeVersionNoise(value) {
  let s = String(value == null ? '' : value).normalize('NFKC');
  s = s.replace(/[\[【(（]([^\]】)）]*)[\]】)）]/g, (m, inner) => { VERSION_RE.lastIndex = 0; return VERSION_RE.test(inner) ? ' ' : m; });
  VERSION_RE.lastIndex = 0;
  return s.replace(VERSION_RE, ' ').replace(/[\[【(（]\s*[\]】)）]/g, ' ').replace(/\s+/g, ' ').trim();
}
function canonicalVersionToken(raw) {
  const token = String(raw).replace(/\s+/g, ' ').trim().replace(/\.+$/, '');
  const map = {
    live: 'live', '现场': 'live', '现场版': 'live',
    cover: 'cover', '翻唱': 'cover',
    instrumental: 'instrumental', inst: 'instrumental', 'off vocal': 'instrumental', karaoke: 'instrumental',
    '伴奏': 'instrumental', '纯伴奏': 'instrumental', '和声伴奏': 'instrumental', '纯音乐': 'instrumental', '无人声': 'instrumental', '消音': 'instrumental',
    remaster: 'remaster', remastered: 'remaster', 'a cappella': 'acapella', acapella: 'acapella', '清唱': 'acapella',
    'piano ver': 'piano', 'piano version': 'piano', '钢琴版': 'piano', orchestral: 'orchestral', '交响版': 'orchestral',
    'tv size': 'tv_size', 'tv ver': 'tv_size', dj: 'dj', 'dj版': 'dj', 'sped up': 'sped_up', '加速版': 'sped_up',
    slowed: 'slowed', '慢放': 'slowed'
  };
  return map[token.toLowerCase()] || token.toLowerCase();
}
function versionTokens(value) {
  const s = String(value == null ? '' : value).normalize('NFKC').toLowerCase();
  const out = new Set();
  VERSION_RE.lastIndex = 0;
  let m;
  while ((m = VERSION_RE.exec(s))) out.add(canonicalVersionToken(m[0]));
  return out;
}
function splitArtists(value) {
  const out = [], seen = new Set();
  for (const part of String(value == null ? '' : value).split(ARTIST_SPLIT_RE)) {
    const t = part.trim();
    if (!t) continue;
    const c = compact(t);
    if (!c || seen.has(c)) continue;
    seen.add(c); out.push(t);
  }
  return out;
}
function prepare(value) {
  const n = normalize(value);
  return { normalized: n, compact: n.replace(/ /g, ''), tokens: new Set(n.split(' ').filter(Boolean)) };
}
function dice(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return (2 * inter) / (a.size + b.size);
}
function levenshtein(a, b) {
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 0; i < a.length; i++) {
    const cur = new Array(b.length + 1);
    cur[0] = i + 1;
    for (let j = 0; j < b.length; j++) {
      cur[j + 1] = Math.min(cur[j] + 1, prev[j + 1] + 1, prev[j] + (a[i] === b[j] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}
function similarityPrepared(left, right) {
  if (left.normalized === right.normalized || left.compact === right.compact) return 1;
  const maxLen = Math.max(left.compact.length, right.compact.length);
  if (!maxLen) return 1;
  const edit = 1 - levenshtein(left.compact, right.compact) / maxLen;
  const td = dice(left.tokens, right.tokens);
  let contains = 0;
  if (left.compact.includes(right.compact) || right.compact.includes(left.compact)) {
    const short = Math.min(left.compact.length, right.compact.length);
    contains = 0.78 + 0.22 * short / maxLen;
  }
  return Math.max(0, Math.min(1, Math.max(contains, edit * 0.75 + td * 0.25)));
}
function similarity(left, right) {
  const a = String(left == null ? '' : left), b = String(right == null ? '' : right);
  if (!a.trim() && !b.trim()) return 1;
  if (!a.trim() || !b.trim()) return 0;
  return similarityPrepared(prepare(a), prepare(b));
}

/* ============================ 匹配引擎 ============================ */
const MATCH = {
  RELAXED_TITLE: 0.78, MIN_TITLE: 0.84, STRONG_TITLE: 0.90,
  MIN_ARTIST: 0.72, STRONG_ARTIST: 0.88, MIN_ALBUM: 0.78, STRONG_ALBUM: 0.82,
  MIN_TOTAL: 0.80, MIN_TITLE_ALBUM_TOTAL: 0.82, MIN_DURATION: 0.60, MIN_GAP: 0.04,
  SAME_RECORDING_TOLERANCE_MS: 3000
};
const ISRC_RE = /^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/;

function normalizeIsrc(ids) {
  if (!ids) return null;
  for (const [k, v] of Object.entries(ids)) {
    if (k.toLowerCase() === 'isrc' && v) {
      const s = String(v).replace(/[\s-]+/g, '').toUpperCase();
      if (ISRC_RE.test(s)) return s;
    }
  }
  return null;
}
function ownPlatformKeys(source) {
  if (source === 'netease') return ['ncmmusicid', 'neteaseid'];
  if (source === 'qq') return ['qqmusicid', 'qqmusicmid'];
  if (source === 'kugou') return ['kugouhash'];
  if (source === 'kuwo') return ['kuwoid'];
  if (source === 'apple') return ['applemusicid'];
  return [];
}
function hasPlatformIdMatch(local, remote) {
  for (const [platform, id] of Object.entries(local || {})) {
    if (platform.toLowerCase() === 'isrc' || !id) continue;
    for (const [rk, rv] of Object.entries(remote || {})) {
      if (rk.toLowerCase() === platform.toLowerCase() && rv === id) return true;
    }
  }
  return false;
}
function hasPlatformIdConflict(source, local, remote) {
  const strict = new Set([...ownPlatformKeys(source), 'serviceid']);
  for (const [platform, id] of Object.entries(local || {})) {
    const key = platform.toLowerCase();
    if (!strict.has(key) || !id) continue;
    for (const [rk, rv] of Object.entries(remote || {})) {
      if (rk.toLowerCase() === key && rv && String(rv) !== String(id)) return true;
    }
  }
  return false;
}
function durationSimilarity(local, remote) {
  if (!local || !remote || local <= 0 || remote <= 0) return null;
  const d = Math.abs(local - remote);
  if (d <= 1500) return 1;
  if (d <= 3000) return 0.85;
  if (d <= 5000) return 0.60;
  if (d <= 8000) return 0.30;
  return 0;
}
function artistSimilarity(query, candidate) {
  const localArtists = [...new Set([...(query.artists || []), ...(query.albumArtists || [])].map(compact).filter(Boolean))]
    .map((c) => [...(query.artists || []), ...(query.albumArtists || [])].find((x) => compact(x) === c));
  const remoteArtists = candidate.artists || [];
  if (!localArtists.length || !remoteArtists.length) return null;
  const localCoverage = localArtists.reduce((sum, local) => sum + Math.max(...remoteArtists.map((r) => similarity(local, r))), 0) / localArtists.length;
  const remoteCoverage = remoteArtists.reduce((sum, remote) => sum + Math.max(...localArtists.map((l) => similarity(l, remote))), 0) / remoteArtists.length;
  const strongest = Math.max(...localArtists.map((l) => Math.max(...remoteArtists.map((r) => similarity(l, r)))));
  const balanced = Math.min(localCoverage, remoteCoverage) * 0.35 + Math.max(localCoverage, remoteCoverage) * 0.65;
  return Math.max(0, Math.min(1, Math.max(strongest * 0.85, balanced)));
}
function scoreCandidate(query, candidate) {
  const title = similarity(query.title, candidate.title);
  const artist = artistSimilarity(query, candidate);
  const album = (!query.album || !candidate.album) ? null : similarity(query.album, candidate.album);
  const duration = durationSimilarity(query.durationMs, candidate.durationMs);
  const parts = [[title, 0.55]];
  if (artist != null) parts.push([artist, 0.30]);
  if (album != null) parts.push([album, 0.10]);
  if (duration != null) parts.push([duration, 0.20]);
  const totalWeight = parts.reduce((s, p) => s + p[1], 0);
  const raw = parts.reduce((s, p) => s + p[0] * p[1], 0) / totalWeight;

  const lv = new Set([...versionTokens(query.title), ...versionTokens(query.album || '')]);
  const rv = new Set([...versionTokens(candidate.title), ...versionTokens(candidate.album || '')]);
  let sameVersions = lv.size === rv.size;
  if (sameVersions) for (const t of lv) if (!rv.has(t)) { sameVersions = false; break; }
  const versionConflict = !sameVersions && (lv.size > 0 || rv.size > 0);

  const artistConflict = (query.artists || []).length >= 2 && (candidate.artists || []).length >= 2 &&
    query.artists.some((local) => !candidate.artists.some((remote) => similarity(local, remote) >= MATCH.MIN_ARTIST));

  const localIsrc = normalizeIsrc(query.externalIds);
  const remoteIsrc = normalizeIsrc(candidate.externalIds);
  const isrcMatch = !!(localIsrc && remoteIsrc && localIsrc === remoteIsrc);
  const isrcConflict = !!(localIsrc && remoteIsrc && localIsrc !== remoteIsrc);
  const platformIdMatch = hasPlatformIdMatch(query.externalIds, candidate.externalIds);
  const platformIdConflict = hasPlatformIdConflict(candidate.source, query.externalIds, candidate.externalIds);
  const sameRecording = !isrcConflict && !platformIdConflict && (platformIdMatch || isrcMatch);
  const penalized = versionConflict || artistConflict || isrcConflict || platformIdConflict;
  const score = penalized ? raw - 0.25 : raw;

  let passes = true;
  if (versionConflict || isrcConflict || platformIdConflict) passes = false;
  if (duration != null && duration < MATCH.MIN_DURATION) passes = false;
  if (passes) {
    if (sameRecording && title >= MATCH.STRONG_TITLE) passes = true;
    else if (artistConflict) passes = false;
    else {
      const titleAndArtist = title >= MATCH.MIN_TITLE && artist != null && artist >= MATCH.MIN_ARTIST && score >= MATCH.MIN_TOTAL;
      const titleAndAlbum = title >= MATCH.STRONG_TITLE && album != null && album >= MATCH.MIN_ALBUM && score >= MATCH.MIN_TITLE_ALBUM_TOTAL;
      const corroborated = title >= MATCH.RELAXED_TITLE && artist != null && artist >= MATCH.STRONG_ARTIST &&
        album != null && album >= MATCH.STRONG_ALBUM && score >= MATCH.MIN_TOTAL;
      passes = titleAndArtist || titleAndAlbum || corroborated;
    }
  }
  return { candidate, score, titleScore: title, artistScore: artist, albumScore: album, durationScore: duration, versionConflict, artistConflict, sameRecording, isrcMatch, isrcConflict, platformIdMatch, platformIdConflict, passesAutomaticGate: passes };
}
function sameMetadata(a, b) {
  const sameTA = compact(a.title) === compact(b.title) &&
    JSON.stringify((a.artists || []).map(compact).sort()) === JSON.stringify((b.artists || []).map(compact).sort());
  const sameAlbum = compact(a.album || '') === compact(b.album || '');
  const sameDur = a.durationMs != null && b.durationMs != null && Math.abs(a.durationMs - b.durationMs) <= MATCH.SAME_RECORDING_TOLERANCE_MS;
  return sameTA && (sameAlbum || sameDur);
}
function compareScores(a, b) {
  if (a.sameRecording !== b.sameRecording) return a.sameRecording ? -1 : 1;
  if (b.score !== a.score) return b.score - a.score;
  return String(a.candidate.remoteId).localeCompare(String(b.candidate.remoteId));
}
function decide(query, candidates, accepts) {
  const accept = accepts || ((s) => s.passesAutomaticGate);
  if (!query.title || !String(query.title).trim() || (!(query.artists || []).length && !String(query.album || '').trim())) {
    return { winner: null, ranked: [], ambiguous: false };
  }
  const scored = (candidates || []).map((c) => scoreCandidate(query, c));
  const eligible = scored.filter(accept).sort(compareScores);
  const rejected = scored.filter((s) => !accept(s)).sort(compareScores);
  const ranked = eligible.concat(rejected);
  const best = eligible[0] || null;
  if (!best) return { winner: null, ranked, ambiguous: false };
  const second = eligible.slice(1).find((s) => !sameMetadata(best.candidate, s.candidate));
  const ambiguous = !!(second && !best.sameRecording && best.score - second.score < MATCH.MIN_GAP);
  return { winner: ambiguous ? null : best, ranked, ambiguous };
}

/* ============================ 内容清洗 ============================ */
const TITLE_SEPARATOR_RE = /\s+[-–—]\s+/g;
const CN_CREDIT_PREFIXES = ['作词','作詞','作曲','词曲','詞曲','编曲','編曲','改编','改編','制作','製作','监制','監製','音乐总监','音樂總監','音乐设计','音樂設計','音乐发行','音樂發行','音乐监制','音樂監製','音乐制作','音樂製作','音乐营销','音樂營銷','音响','音響','舞台总监','舞台總監','录音','錄音','混音','母带','母帶','和声','和聲','和音','人声','人聲','配唱','吉他','电吉他','電吉他','贝斯','貝斯','电贝司','電貝司','键盘','鍵盤','鼓录音','鼓錄音','鼓手','架子鼓','鼓组','打击乐','打擊樂','弦乐','弦樂','第一小提琴','第二小提琴','小提琴','中提琴','大提琴','琵琶','二胡','古筝','古箏','乐队','樂隊','乐团','樂團','乐器','樂器','制谱','製譜','原唱','原曲','演唱','合唱','出品','发行','發行','版权','版權','统筹','統籌','策划','策劃','总策划','總策劃','企划','企劃','企 划','执行制作','執行製作','封面','插画','插畫','推广','推廣','音频','音頻','民乐','民樂','翻唱','项目监制','項目監製','歌词','歌詞','萨克斯','薩克斯','长笛','長笛'];
const SHORT_CN_LABELS = new Set(['词','詞','曲','鼓','音乐','音樂']);
const SHORT_RIGHTS = new Set(['词','詞','曲']);
const RIGHTS_SUFFIX_RE = /^(?:lyricist|composer|op|sp|oa|oc)/i;
const EN_CREDIT_PREFIXES = ['lyrics','lyricist','music','composer','composed','written','songwriter','arranged','arrangement','arranger','producer','produced','produce','executive produce','sound produce','vocal','vocals','recording','recorded','mixing','mixed','mastering','mastered','guitar','electric guitar','bass','drums','keyboard','strings','drum','piano','backing vocal','backing vocals','background vocals','percussion','violin','viola','cello','saxophone','all instruments','pgm','program','programmer','video','publisher','copyright','label','op','sp'];
const CREDIT_LABELS = {
  '词': '作词', '作词': '作词', '歌词': '作词', lyrics: '作词', 'lyrics by': '作词', lyricist: '作词',
  '曲': '作曲', '作曲': '作曲', music: '作曲', 'music by': '作曲', composer: '作曲', 'composed by': '作曲',
  '词曲': '词曲', '词曲作者': '词曲', '词/曲': '词曲', '曲/词': '词曲', '作词/作曲': '词曲', '作曲/作词': '词曲', '作词作曲': '词曲', songwriter: '词曲',
  arranger: '编曲', 'arranged by': '编曲', arrangement: '编曲', guitar: '吉他', 'electric guitar': '电吉他', bass: '贝斯', '贝司': '贝斯',
  drum: '鼓', drums: '鼓', '架子鼓': '鼓', '鼓手': '鼓', 'backing vocal': '和声', 'backing vocals': '和声', 'background vocals': '和声',
  percussion: '打击乐', keyboard: '键盘', piano: '钢琴', violin: '小提琴', viola: '中提琴', cello: '大提琴'
};
function parseCredit(value) {
  const text = String(value == null ? '' : value).trim();
  const m = /[:：]/.exec(text);
  if (!m) return null;
  const colon = m.index;
  if (colon < 1 || colon > 48) return null;
  const displayLabel = text.slice(0, colon).trim();
  const label = displayLabel.normalize('NFKC').replace(/^[【\[(]+/, '').toLowerCase().replace(/\s*\/\s*/g, '/');
  const isCredit = Object.prototype.hasOwnProperty.call(CREDIT_LABELS, label) ||
    CN_CREDIT_PREFIXES.some((p) => label.startsWith(p)) ||
    [...SHORT_CN_LABELS].some((s) => label === s || label.startsWith(s + ' ') || label.startsWith(s + '/') || (SHORT_RIGHTS.has(s) && RIGHTS_SUFFIX_RE.test(label.slice(s.length)))) ||
    EN_CREDIT_PREFIXES.some((p) => label === p || label.startsWith(p + ' ') || label.startsWith(p + '/') || ((p === 'op' || p === 'sp') && label.startsWith(p + '-')));
  const names = text.slice(colon + 1).trim();
  if (!isCredit || !names) return null;
  return [CREDIT_LABELS[label] || displayLabel, names];
}
function isTitleCard(text, title, artists) {
  if (!title || !artists.size) return false;
  TITLE_SEPARATOR_RE.lastIndex = 0;
  let m;
  while ((m = TITLE_SEPARATOR_RE.exec(text))) {
    const left = compact(text.slice(0, m.index));
    const right = new Set(splitArtists(text.slice(m.index + m[0].length)).map(compact).filter(Boolean));
    if (left === title && right.size === artists.size && [...right].every((x) => artists.has(x))) return true;
  }
  return false;
}
function cleanContent(doc, candidate) {
  const title = compact(candidate.title || '');
  const artists = new Set((candidate.artists || []).map(compact).filter(Boolean));
  const credits = new Set();
  const collect = (text) => { const c = parseCredit(text); if (!c) return false; credits.add(`${c[0]}：${c[1]}`); return true; };
  for (const c of (doc.metadata && doc.metadata.credits) || []) collect(c);
  let beforeLyrics = true;
  const lines = [];
  for (const line of doc.lines || []) {
    if (collect(line.text)) continue;
    if (beforeLyrics && isTitleCard(line.text, title, artists)) continue;
    if (line.text && line.text.trim()) beforeLyrics = false;
    const copy = { ...line };
    if (copy.translation && collect(copy.translation)) copy.translation = null;
    if (copy.romanization && collect(copy.romanization)) copy.romanization = null;
    lines.push(copy);
  }
  if (!lines.some((l) => l.text && l.text.trim())) return null;
  const metadata = { ...(doc.metadata || {}) };
  if (credits.size) metadata.credits = [...credits]; else delete metadata.credits;
  return { ...doc, lines, metadata };
}

/* ============================ 质量分类与排序 ============================ */
const INSTRUMENTAL_NOTICES = new Set(['纯音乐','纯音乐请欣赏','纯音乐敬请欣赏','此歌曲为纯音乐','本歌曲为纯音乐','此歌曲为纯音乐请欣赏','本歌曲为纯音乐请欣赏','此歌曲为没有填词的纯音乐请您欣赏','此歌曲为没有填词的纯音乐请欣赏','没有填词的纯音乐请欣赏','instrumental','instrumentalmusic','instrumentalpleaseenjoy','instrumentalmusicpleaseenjoy','thisisaninstrumental','thisisaninstrumentalpleaseenjoy']);
function isInstrumental(doc) {
  const texts = [];
  for (const l of doc.lines || []) if (!l.sourceCredit) for (const t of [l.text, l.translation, l.romanization]) if (t && String(t).trim()) texts.push(t);
  if (!texts.length) return false;
  return texts.every((t) => {
    const n = String(t).normalize('NFKC').toLowerCase().replace(/純/g, '纯').replace(/樂/g, '乐').replace(/賞/g, '赏').replace(/為/g, '为').replace(/詞/g, '词').replace(/沒/g, '没').replace(/請/g, '请').replace(/[^\p{L}\p{N}]/gu, '');
    return INSTRUMENTAL_NOTICES.has(n);
  });
}
function validWords(words) {
  if (!Array.isArray(words) || !words.length) return false;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!(w.startMs <= w.endMs)) return false;
    if (i > 0 && !(words[i - 1].startMs <= w.startMs && words[i - 1].endMs <= w.endMs)) return false;
  }
  return true;
}
function effectiveEnd(line) {
  if (line.endMs != null) return line.endMs;
  if (line.words && line.words.length) return Math.max(...line.words.map((w) => w.endMs));
  return null;
}
function classifyQuality(lines) {
  const primary = (lines || []).filter((l) => !l.background && !l.sourceCredit && l.text && l.text.trim());
  if (!primary.length) return 'plain';
  const timed = primary.filter((l) => l.startMs != null);
  if (!timed.length) return 'plain';
  const wordTimed = timed.filter((l) => validWords(l.words)).length;
  return wordTimed * 10 < timed.length * 8 ? 'line_synced' : 'karaoke_synced';
}
const QUALITY_RANK = { plain: 0, line_synced: 1, karaoke_synced: 2 };
function buildProfile(doc, trackDurationMs) {
  const primary = (doc.lines || []).filter((l) => !l.background && !l.sourceCredit && l.text && l.text.trim());
  const instrumental = isInstrumental(doc);
  const hasRealLyrics = primary.length > 0 && !instrumental;
  const quality = classifyQuality(doc.lines);
  const lineCount = primary.length;
  const charCount = primary.reduce((s, l) => s + [...l.text].filter((c) => !/\s/.test(c)).length, 0);
  const timedPrimary = primary.filter((l) => l.startMs != null);
  const validDuration = trackDurationMs && trackDurationMs > 0 ? trackDurationMs : null;
  let anomalyCount = 0, severe = false, prevStart = null, totalWords = 0, positiveWords = 0, validKaraoke = 0, validTimed = 0, validEnd = 0;
  for (const line of primary) {
    const start = line.startMs, end = effectiveEnd(line);
    if (start != null) {
      if (start < 0) { anomalyCount++; severe = true; } else validTimed++;
      if (prevStart != null && start < prevStart) { anomalyCount++; severe = true; }
      prevStart = Math.max(prevStart == null ? start : prevStart, start);
      if (validDuration && start > validDuration + 15000) { anomalyCount++; severe = true; }
    }
    if (end != null) {
      if (end < 0) { anomalyCount++; severe = true; }
      else if (start != null && end < start) { anomalyCount++; severe = true; }
      else if (start != null) validEnd++;
      if (validDuration && end > validDuration + 15000) { anomalyCount++; severe = true; }
    }
    if (line.words && line.words.length) {
      const wordsValid = validWords(line.words);
      const negativeWord = line.words.some((w) => w.startMs < 0 || w.endMs < 0);
      const overrunWord = !!(validDuration && line.words.some((w) => w.endMs > validDuration + 15000));
      if (!wordsValid || negativeWord || overrunWord) { anomalyCount++; if (negativeWord || overrunWord) severe = true; }
      for (const w of line.words) { totalWords++; if (w.endMs > w.startMs) positiveWords++; }
      const lineChars = [...line.text].filter((c) => !/\s/.test(c)).length;
      const wordChars = line.words.reduce((s, w) => s + [...String(w.text || '')].filter((c) => !/\s/.test(c)).length, 0);
      if (wordsValid && !negativeWord && !overrunWord && wordChars * 10 >= lineChars * 8) validKaraoke++;
    }
  }
  if (quality === 'karaoke_synced' && totalWords >= 4 && positiveWords * 2 < totalWords) { anomalyCount++; severe = true; }
  let timingCoverage = 0;
  if (lineCount && quality !== 'plain') timingCoverage = quality === 'karaoke_synced' ? validKaraoke / lineCount : validTimed / lineCount;
  timingCoverage = Math.max(0, Math.min(1, timingCoverage));
  const endTimingCoverage = (!timedPrimary.length || quality === 'plain') ? 0 : Math.max(0, Math.min(1, validEnd / timedPrimary.length));
  let spanRatio = null;
  if (validDuration && timedPrimary.length) {
    const first = Math.max(0, Math.min(...timedPrimary.map((l) => l.startMs)));
    const last = Math.max(first, ...timedPrimary.map((l) => (effectiveEnd(l) == null ? l.startMs : effectiveEnd(l))));
    spanRatio = Math.max(0, Math.min(1.2, (last - first) / validDuration));
  }
  const anomalyRate = lineCount ? anomalyCount / lineCount : 0;
  const timelineHealthy = !severe && anomalyRate <= 0.10;
  const bodyComplete = validDuration && validDuration >= 60000
    ? lineCount >= 4 && charCount >= 20 && (spanRatio == null || spanRatio >= 0.30)
    : lineCount >= 1 && charCount >= 1;
  const spanHealthy = spanRatio == null || spanRatio >= 0.55;
  const hasBackgroundVocals = (doc.lines || []).some((l) => l.background && !l.sourceCredit && l.text && l.text.trim());
  const agents = new Set(primary.map((l) => (l.agent || '').trim()).filter(Boolean));
  const hasDuet = agents.size >= 2;
  const rawTtml = doc.rawTtml || '';
  const hasRuby = /(?:^|[\s:])role\s*=\s*["']x-rt(?:-(?:before|after))?["']/i.test(rawTtml);
  const structuralRichness = (hasBackgroundVocals ? 1 : 0) + (hasDuet ? 1 : 0) + (hasRuby ? 1 : 0);
  const secondaryThreshold = lineCount === 0 ? 1 : Math.min(lineCount, Math.max(1, Math.floor((lineCount + 3) / 4)));
  const translationCount = primary.filter((l) => l.translation && String(l.translation).trim()).length;
  const romanizationCount = primary.filter((l) => l.romanization && String(l.romanization).trim()).length;
  const hasTranslation = translationCount >= secondaryThreshold;
  const hasRomanization = romanizationCount >= secondaryThreshold;
  const secondaryRichness = (hasTranslation ? 1 : 0) + (hasRomanization ? 1 : 0);
  let secondaryCoverage = 0;
  if (lineCount && secondaryRichness) {
    const sum = (hasTranslation ? translationCount / lineCount : 0) + (hasRomanization ? romanizationCount / lineCount : 0);
    secondaryCoverage = Math.max(0, Math.min(1, sum / secondaryRichness));
  }
  let han = 0, kanaHangul = 0, latin = 0;
  for (const line of primary) {
    for (const ch of line.text) {
      const code = ch.codePointAt(0);
      if ((code >= 0x3040 && code <= 0x30ff) || (code >= 0x31f0 && code <= 0x31ff) || (code >= 0xac00 && code <= 0xd7af) || (code >= 0x1100 && code <= 0x11ff) || (code >= 0x3130 && code <= 0x318f)) kanaHangul++;
      else if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)) han++;
      else if (/[A-Za-z]/.test(ch)) latin++;
    }
  }
  const totalScript = han + kanaHangul + latin;
  let needsTranslation = false, needsRomanization = false;
  if (totalScript) {
    if (kanaHangul >= 3 && kanaHangul * 10 >= totalScript) { needsTranslation = true; needsRomanization = true; }
    else if (latin * 2 > totalScript && han * 4 < totalScript) needsTranslation = true;
  }
  const profile = {
    quality, hasRealLyrics, timelineHealthy, bodyComplete, spanHealthy,
    timingCoverageBucket: Math.max(0, Math.min(20, Math.floor(timingCoverage * 20))),
    endTimingCoverageBucket: Math.max(0, Math.min(10, Math.floor(endTimingCoverage * 10))),
    anomalyBucket: anomalyCount === 0 ? 0 : anomalyRate <= 0.05 ? 1 : anomalyRate <= 0.10 ? 2 : 3,
    structuralRichness, secondaryRichness,
    secondaryCoverageBucket: Math.max(0, Math.min(4, Math.floor(secondaryCoverage * 4))),
    hasBackgroundVocals, hasDuet, hasRuby, hasTranslation, hasRomanization, needsTranslation, needsRomanization,
    timingAnomalyCount: anomalyCount, timingCoverage, endTimingCoverage, lineCount, charCount, spanRatio
  };
  profile.secondarySatisfied = (!needsTranslation || hasTranslation) && (!needsRomanization || hasRomanization);
  profile.isSufficientlyGood = hasRealLyrics && quality === 'karaoke_synced' && timelineHealthy && bodyComplete && spanHealthy && anomalyCount === 0 && timingCoverage >= 0.95 && endTimingCoverage >= 0.90 && profile.secondarySatisfied;
  profile.isAbsoluteCeiling = profile.isSufficientlyGood && profile.timingCoverageBucket === 20 && profile.endTimingCoverageBucket === 10 && structuralRichness === 3 && secondaryRichness === 2 && profile.secondaryCoverageBucket === 4;
  return profile;
}
/** 负值表示 left 更好 */
function compareNumbersBetter(left, right) { return right > left ? 1 : right < left ? -1 : 0; }
function compareQuality(a, b) {
  let c = compareNumbersBetter(a.hasRealLyrics, b.hasRealLyrics); if (c) return c;
  c = compareNumbersBetter(a.timelineHealthy, b.timelineHealthy); if (c) return c;
  c = compareNumbersBetter(a.bodyComplete, b.bodyComplete); if (c) return c;
  c = compareNumbersBetter(QUALITY_RANK[a.quality], QUALITY_RANK[b.quality]); if (c) return c;
  c = compareNumbersBetter(a.timingCoverageBucket, b.timingCoverageBucket); if (c) return c;
  c = compareNumbersBetter(a.endTimingCoverageBucket, b.endTimingCoverageBucket); if (c) return c;
  c = compareNumbersBetter(-a.anomalyBucket, -b.anomalyBucket); if (c) return c;
  c = compareNumbersBetter(a.spanHealthy, b.spanHealthy); if (c) return c;
  c = compareNumbersBetter(a.structuralRichness, b.structuralRichness); if (c) return c;
  c = compareNumbersBetter(a.secondaryRichness, b.secondaryRichness); if (c) return c;
  c = compareNumbersBetter(a.secondaryCoverageBucket, b.secondaryCoverageBucket); if (c) return c;
  return 0;
}
const SOURCE_PRIORITY = { amll: 0, lunabeat: 1, unison: 2, apple: 3, qq: 4, soda: 5, kugou: 6, netease: 7, kuwo: 8, petitlyrics: 9, lrclib: 10, lrcshare: 11, musicbrainz: 12, local: 13 };
function compareRanked(a, b) {
  let c = compareQuality(a.profile, b.profile); if (c) return c;
  c = compareNumbersBetter(a.sameRecording, b.sameRecording); if (c) return c;
  const diff = (b.matchScore || 0) - (a.matchScore || 0);
  if (Math.abs(diff) >= 0.01) return diff > 0 ? 1 : -1;
  return (SOURCE_PRIORITY[a.source] ?? 99) - (SOURCE_PRIORITY[b.source] ?? 99);
}

/* ============================ 解码器 ============================ */
function decodeEntities(text) {
  return String(text == null ? '' : text)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}
function parseTimeMs(value) {
  if (value == null) return null;
  const s = String(value).trim();
  if (!s) return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Math.round(parseFloat(s) * 1000);
  let m = /^(\d+):(\d{1,2})(?:[.:](\d{1,3}))?$/.exec(s);
  if (m) {
    const frac = (m[3] || '').padEnd(3, '0').slice(0, 3);
    return parseInt(m[1], 10) * 60000 + parseInt(m[2], 10) * 1000 + (frac ? parseInt(frac, 10) : 0);
  }
  m = /^(\d+):(\d{2}):(\d{2})(?:[.:](\d{1,3}))?$/.exec(s);
  if (m) {
    const frac = (m[4] || '').padEnd(3, '0').slice(0, 3);
    return parseInt(m[1], 10) * 3600000 + parseInt(m[2], 10) * 60000 + parseInt(m[3], 10) * 1000 + (frac ? parseInt(frac, 10) : 0);
  }
  return null;
}
function parseAttrs(s) {
  const out = {};
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*"([^"]*)"|([A-Za-z_][\w:.-]*)\s*=\s*'([^']*)'/g;
  let m;
  while ((m = re.exec(String(s || '')))) {
    const k = (m[1] || m[3] || '').toLowerCase();
    out[k] = decodeEntities(m[2] != null ? m[2] : m[4]);
  }
  return out;
}
function finishLines(lines) {
  const sorted = lines.filter((l) => l.text != null).sort((a, b) => (a.startMs == null ? Infinity : a.startMs) - (b.startMs == null ? Infinity : b.startMs));
  for (let i = 0; i < sorted.length; i++) {
    const l = sorted[i];
    if (l.startMs != null && l.endMs == null) {
      const nextStart = sorted.slice(i + 1).find((x) => x.startMs != null)?.startMs;
      l.endMs = nextStart != null ? nextStart : (l.startMs + 3000);
    }
    if (l.startMs != null) l.startMs = Math.max(0, Math.round(l.startMs));
    if (l.endMs != null) l.endMs = Math.max(l.startMs == null ? 0 : l.startMs, Math.round(l.endMs));
    if (!Array.isArray(l.words)) l.words = [];
  }
  return sorted;
}
function parseLrc(raw, source) {
  const text = String(raw || '').replace(/^\uFEFF/, '');
  let offset = 0;
  const attrs = {};
  const lines = [];
  const lineTimeRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  const inlineRe = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    const meta = /^\[([A-Za-z][\w-]*):(.*)\]$/.exec(line);
    if (meta) {
      const k = meta[1].toLowerCase(), v = meta[2].trim();
      if (k === 'offset') offset = parseInt(v, 10) || 0;
      (attrs[k] = attrs[k] || []).push(v);
      continue;
    }
    lineTimeRe.lastIndex = 0;
    const stamps = [...line.matchAll(lineTimeRe)];
    if (!stamps.length) {
      if (line.trim() && !line.trim().startsWith('[')) lines.push({ startMs: null, endMs: null, text: decodeEntities(line.trim()), words: [] });
      continue;
    }
    let content = line.slice(stamps[stamps.length - 1].index + stamps[stamps.length - 1][0].length);
    let creditJson = null;
    if (/^\s*\{.*\}\s*$/.test(content)) {
      try { const j = JSON.parse(content); if (Array.isArray(j.c)) creditJson = j.c.map((x) => x.tx || '').join(''); } catch {}
    }
    if (creditJson != null) {
      (attrs.credits = attrs.credits || []).push(creditJson);
      continue;
    }
    for (const st of stamps) {
      const frac = (st[3] || '').padEnd(3, '0').slice(0, 3);
      const start = parseInt(st[1], 10) * 60000 + parseInt(st[2], 10) * 1000 + (frac ? parseInt(frac, 10) : 0) + offset;
      const words = [];
      const markers = [...content.matchAll(inlineRe)];
      if (markers.length) {
        let cursor = 0, curStart = start;
        const pieces = [];
        for (const mk of markers) {
          if (mk.index > cursor) {
            const t = content.slice(cursor, mk.index);
            if (t) pieces.push([curStart, t]);
          }
          const f = (mk[3] || '').padEnd(3, '0').slice(0, 3);
          curStart = parseInt(mk[1], 10) * 60000 + parseInt(mk[2], 10) * 1000 + (f ? parseInt(f, 10) : 0) + offset;
          cursor = mk.index + mk[0].length;
        }
        if (cursor < content.length) pieces.push([curStart, content.slice(cursor)]);
        pieces.forEach(([s, t], i) => {
          const e = i + 1 < pieces.length ? pieces[i + 1][0] : s + 300;
          words.push({ startMs: Math.max(0, s), endMs: Math.max(s, e), text: decodeEntities(t) });
        });
      }
      const plain = decodeEntities(content.replace(inlineRe, '')).trim();
      lines.push({ startMs: Math.max(0, start), endMs: null, text: plain, words });
    }
  }
  return { source, format: 'LRC', lines: finishLines(lines), metadata: attrs };
}
function parseYrc(raw, source) {
  const lines = [];
  for (const rawLine of String(raw || '').split(/\r?\n/)) {
    const m = /^\[(\d+),(\d+)\](.*)$/.exec(rawLine.trim().replace(/^\uFEFF/, ''));
    if (!m) continue;
    const start = +m[1], dur = +m[2], body = m[3];
    const words = [];
    const wre = /\((\d+),(\d+),\d+\)(.*?)(?=\(\d+,\d+,\d+\)|$)/g;
    let wm;
    while ((wm = wre.exec(body))) words.push({ startMs: +wm[1], endMs: +wm[1] + +wm[2], text: wm[3] });
    const text = (words.length ? words.map((w) => w.text).join('') : body.replace(/\(\d+,\d+,\d+\)/g, '')).trim();
    if (text) lines.push({ startMs: start, endMs: start + dur, text, words });
  }
  return { source, format: 'YRC', lines: finishLines(lines), metadata: {} };
}
function parseQrc(raw, source) {
  let content = String(raw || '');
  const xm = /LyricContent="([\s\S]*?)"\s*\/>\s*<\/LyricInfo>/.exec(content);
  if (xm) content = decodeEntities(xm[1]);
  else if (/<QrcInfos|<\?xml/i.test(content)) {
    const cm = /<!\[CDATA\[([\s\S]*?)\]\]>/.exec(content);
    if (cm) content = cm[1];
  }
  const lines = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const m = /^\[(\d+),(\d+)\](.*)$/.exec(rawLine.trim());
    if (m) {
      const start = +m[1], dur = +m[2], body = m[3];
      const words = [];
      const wre = /(.*?)\((\d+),(\d+)\)/g;
      let wm;
      while ((wm = wre.exec(body))) if (wm[1]) words.push({ startMs: +wm[2], endMs: +wm[2] + +wm[3], text: wm[1] });
      const text = (words.length ? words.map((w) => w.text).join('') : body).trim();
      if (text) lines.push({ startMs: start, endMs: start + dur, text, words });
      continue;
    }
    const lrc = parseLrc(rawLine, source);
    for (const l of lrc.lines) lines.push(l);
  }
  if (!lines.length) return parseLrc(content, source);
  return { source, format: 'QRC', lines: finishLines(lines), metadata: {} };
}
function parseSoda(raw, source) {
  const lines = [];
  for (const rawLine of String(raw || '').split(/\r?\n/)) {
    const m = /^\[(\d+),(\d+)\](.*)$/.exec(rawLine.trim());
    if (!m) continue;
    const start = +m[1], end = start + +m[2], content = m[3];
    const words = [];
    const wre = /<(\d+),(\d+),\d+>([^<]*)/g;
    let wm;
    while ((wm = wre.exec(content))) if (wm[3]) {
      const from = start + +wm[1];
      words.push({ startMs: from, endMs: from + +wm[2], text: wm[3] });
    }
    const text = (words.length ? words.map((w) => w.text).join('') : content.replace(/<\d+,\d+,\d+>/g, '')).trim();
    if (text) lines.push({ startMs: start, endMs: Math.max(end, ...words.map((w) => w.endMs), end), text, words });
  }
  return { source, format: 'LRC', lines: finishLines(lines), metadata: {} };
}
function parseKrcText(text, source) {
  let translations = [], romanizations = [];
  const lang = /\[language:([^\]]+)\]/.exec(text);
  if (lang) {
    try {
      const j = JSON.parse(Buffer.from(lang[1], 'base64').toString('utf8'));
      const content = (j.content || []);
      const tr = content.find((x) => x && x.type === 1);
      const ro = content.find((x) => x && x.type === 0);
      if (tr && Array.isArray(tr.lyricContent)) translations = tr.lyricContent.map((row) => Array.isArray(row) ? row.join('') : '');
      if (ro && Array.isArray(ro.lyricContent)) romanizations = ro.lyricContent.map((row) => Array.isArray(row) ? row.join('') : '');
    } catch {}
  }
  const lines = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const m = /^\[(\d+),(\d+)\](.*)$/.exec(rawLine.trim());
    if (!m) continue;
    const start = +m[1], dur = +m[2], body = m[3];
    const words = [];
    const wre = /<(\d+),(\d+),\d+>(.*?)(?=<\d+,\d+,\d+>|$)/g;
    let wm;
    while ((wm = wre.exec(body))) words.push({ startMs: start + +wm[1], endMs: start + +wm[1] + +wm[2], text: wm[3] });
    const textLine = (words.length ? words.map((w) => w.text).join('') : body.replace(/<\d+,\d+,\d+>/g, '')).trim();
    if (textLine) lines.push({ startMs: start, endMs: start + dur, text: textLine, words });
  }
  const sorted = finishLines(lines);
  sorted.forEach((l, i) => {
    if (translations[i]) l.translation = translations[i];
    if (romanizations[i]) l.romanization = romanizations[i];
  });
  return { source, format: 'KRC', lines: sorted, metadata: {} };
}
function decryptKrcBase64(content) {
  const enc = Buffer.from(String(content || '').trim(), 'base64');
  if (enc.length <= 4 || enc.subarray(0, 4).toString('ascii') !== 'krc1') throw new Error('Invalid KRC header');
  const key = Buffer.from([0x40,0x47,0x61,0x77,0x5e,0x32,0x74,0x47,0x51,0x36,0x31,0x2d,0xce,0xd2,0x6e,0x69]);
  const comp = Buffer.from(enc.subarray(4));
  for (let i = 0; i < comp.length; i++) comp[i] ^= key[i % key.length];
  return zlib.inflateSync(comp).toString('utf8').replace(/^\uFEFF/, '');
}
function parseKrc(raw, source) { return parseKrcText(String(raw || '').replace(/^\uFEFF/, ''), source); }

function encryptKuwoParams(params) {
  const raw = Buffer.from(params, 'utf8');
  const key = Buffer.from('yeelion', 'ascii');
  const out = Buffer.alloc(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw[i] ^ key[i % key.length];
  return out.toString('base64');
}
function decryptKuwoPayload(buf) {
  if (!buf || !buf.length) return null;
  const head = buf.subarray(0, Math.min(buf.length, 256)).toString('latin1');
  if (!/^tp=content/i.test(head)) return null;
  const sep = buf.indexOf(Buffer.from('\r\n\r\n'));
  if (sep < 0) return null;
  let inflated;
  try { inflated = zlib.inflateSync(buf.subarray(sep + 4)); } catch { return null; }
  const decodeBytes = (bytes) => {
    const utf8 = bytes.toString('utf8');
    if (!utf8.includes('\uFFFD')) return utf8;
    try { return new TextDecoder('gb18030').decode(bytes); } catch { return utf8; }
  };
  let text = decodeBytes(inflated);
  const firstLine = (text.split(/\r?\n/)[0] || '');
  if (/\[kuwo:/i.test(text) || /^\[\d+:\d{2}(?:\.\d{1,3})?]/.test(firstLine)) return text;
  const compactText = text.trim().replace(/[\r\n]/g, '');
  let decoded;
  try { decoded = Buffer.from(compactText, 'base64'); } catch { return text; }
  const key = Buffer.from('yeelion', 'ascii');
  const plain = Buffer.alloc(decoded.length);
  for (let i = 0; i < decoded.length; i++) plain[i] = decoded[i] ^ key[i % key.length];
  return decodeBytes(plain);
}
function parseKuwoLrcx(text, source) {
  if (!text) return null;
  let k1 = 0, k2 = 0, offsetMs = 0;
  const lines = [];
  for (const rawLine of String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    let m = /^\[kuwo:(\d+)\]/i.exec(trimmed);
    if (m) { const v = parseInt(m[1], 8) || 0; k1 = Math.floor(v / 10); k2 = v % 10; continue; }
    m = /^\[offset:(-?\d+)\]/i.exec(trimmed);
    if (m) { offsetMs = parseInt(m[1], 10) || 0; continue; }
    m = /^\[(\d+):(\d{2})(?:\.(\d{1,3}))?](.*)$/.exec(trimmed);
    if (!m) continue;
    const frac = m[3] || '';
    const millis = frac.length === 1 ? +frac * 100 : frac.length === 2 ? +frac * 10 : frac.length ? +frac.slice(0, 3) : 0;
    const startMs = Math.max(0, (+m[1]) * 60000 + (+m[2]) * 1000 + millis + offsetMs);
    const body = m[4];
    const rawWords = [];
    const wre = /<(-?\d+),(-?\d+)>([^<]*)/g;
    let wm;
    while ((wm = wre.exec(body))) rawWords.push({ p1: +wm[1], p2: +wm[2], text: wm[3] });
    if (rawWords.length) {
      const fullText = rawWords.map((w) => w.text).join('').trim();
      if (!fullText) continue;
      let words = [];
      if (k1 > 0 && k2 > 0) {
        words = rawWords.filter((w) => w.text).map((w) => {
          const wordOffset = Math.floor((w.p1 + w.p2) / (2 * k1));
          const wordDuration = Math.floor((w.p1 - w.p2) / (2 * k2));
          const ws = Math.max(0, startMs + wordOffset);
          return { startMs: ws, endMs: Math.max(ws, ws + Math.max(0, wordDuration)), text: w.text };
        }).filter(Boolean);
        if (!validWords(words)) words = [];
      }
      lines.push({ startMs, endMs: words.length ? words[words.length - 1].endMs : null, text: fullText, words });
    } else if (body.trim()) {
      lines.push({ startMs, endMs: null, text: body.trim(), words: [] });
    }
  }
  if (!lines.length) return null;
  return { source, format: 'LRC', lines: finishLines(lines), metadata: {} };
}
function parseTtml(raw, source) {
  const xml = String(raw || '').replace(/^\uFEFF/, '');
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(xml);
  const body = bodyMatch ? bodyMatch[1] : xml;
  const pBlocks = [...body.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/gi)];
  const primary = [], trans = [], roman = [];
  function parseInner(inner) {
    // 轻量栈解析 span，支持嵌套与 ttm:role 辅助文本
    const tokens = inner.split(/(<[^>]+>)/g);
    const root = { tag: 'root', attrs: {}, children: [], text: '' };
    const stack = [root];
    for (const tok of tokens) {
      if (!tok) continue;
      if (tok.startsWith('<')) {
        if (/^<\s*br\s*\/?>/i.test(tok)) { stack[stack.length - 1].text += ' '; continue; }
        if (/^<\s*\//.test(tok)) { if (stack.length > 1) stack.pop(); continue; }
        const nm = /^<\s*([A-Za-z_][\w:.-]*)/.exec(tok);
        if (!nm) continue;
        const selfClose = /\/\s*>$/.test(tok);
        const node = { tag: nm[1].toLowerCase(), attrs: parseAttrs(tok.slice(nm[0].length)), children: [], text: '' };
        stack[stack.length - 1].children.push(node);
        if (!selfClose) stack.push(node);
      } else {
        stack[stack.length - 1].text += decodeEntities(tok);
      }
    }
    let words = [], plain = '', bgText = '', translation = '', romanization = '';
    function textOf(node) { return (node.text || '') + node.children.map(textOf).join(''); }
    function walk(node) {
      for (const child of node.children) {
        const role = String(child.attrs['ttm:role'] || child.attrs.role || '').toLowerCase();
        if (role === 'x-translation') { translation += textOf(child); continue; }
        if (role === 'x-roman' || role === 'x-romanization') { romanization += textOf(child); continue; }
        if (role === 'x-bg') { bgText += textOf(child); continue; }
        if (role === 'x-rt' || role === 'x-ruby') continue;
        const b = parseTimeMs(child.attrs.begin), e = parseTimeMs(child.attrs.end);
        if (b != null) {
          const t = textOf(child).trim();
          if (t) {
            words.push({ startMs: b, endMs: e != null ? e : b + 300, text: t });
            // TTML 的逐字 span 通常不携带空格（尤其中英文混排）；只在 ASCII 字母/数字相邻边界补空格，CJK 不加
            const prevCh = plain.slice(-1), nextCh = t.charAt(0);
            if (/[A-Za-z0-9]/.test(prevCh) && /[A-Za-z0-9]/.test(nextCh)) plain += ' ';
            plain += t;
          }
          walk(child);
        } else {
          if (child.text) plain += child.text;
          walk(child);
        }
      }
    }
    if (root.text) plain += root.text;
    walk(root);
    return { plain: plain.replace(/\s+/g, ' ').trim(), words, bgText: bgText.trim(), translation: translation.trim(), romanization: romanization.trim() };
  }
  const all = [];
  for (let i = 0; i < pBlocks.length; i++) {
    const attrs = parseAttrs(pBlocks[i][1]);
    const inner = parseInner(pBlocks[i][2]);
    const role = String(attrs['ttm:role'] || attrs.role || '').toLowerCase();
    let start = parseTimeMs(attrs.begin), end = parseTimeMs(attrs.end);
    if (start == null && inner.words.length) start = inner.words[0].startMs;
    if (end == null && inner.words.length) end = Math.max(...inner.words.map((w) => w.endMs));
    const text = inner.plain || (inner.words.length ? inner.words.map((w) => w.text).join('') : '');
    if (!text) continue;
    const line = { startMs: start, endMs: end, text, words: inner.words, translation: inner.translation || null, romanization: inner.romanization || null, background: role === 'x-bg', agent: attrs['ttm:agent'] || attrs.agent || null, bgText: inner.bgText };
    all.push(line);
    if (role === 'x-translation') trans.push({ startMs: start, text });
    else if (role === 'x-roman' || role === 'x-romanization') roman.push({ startMs: start, text });
    else primary.push(line);
  }
  // 没有 <p> 时降级：按带 begin 的 span 逐行解析
  if (!all.length) {
    const spanRe = /<span\b([^>]*)>([\s\S]*?)<\/span>/gi;
    let m;
    while ((m = spanRe.exec(body))) {
      const attrs = parseAttrs(m[1]);
      const t = decodeEntities(m[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
      const start = parseTimeMs(attrs.begin), end = parseTimeMs(attrs.end);
      if (t && start != null) primary.push({ startMs: start, endMs: end, text: t, words: [], translation: null, romanization: null, background: false, agent: attrs['ttm:agent'] || null });
    }
  }
  const out = primary.filter((l) => !l.background);
  const bg = primary.filter((l) => l.background);
  for (const x of bg) if (x.bgText) out.push({ startMs: x.startMs, endMs: x.endMs, text: x.bgText, words: [], background: true });
  for (const x of primary) if (!x.background && x.bgText && x.bgText.trim()) out.push({ startMs: x.startMs, endMs: x.endMs, text: x.bgText.trim(), words: [], background: true });
  const sorted = finishLines(out);
  // 把独立 translation / romanization 行按开始时间贴回最近主句（±1.2s）
  for (const sec of trans) {
    if (!sec.text || sec.startMs == null) continue;
    let best = null, bestD = Infinity;
    for (const l of sorted) if (l.startMs != null && Math.abs(l.startMs - sec.startMs) < bestD) { best = l; bestD = Math.abs(l.startMs - sec.startMs); }
    if (best && bestD <= 1200) best.translation = sec.text;
  }
  for (const sec of roman) {
    if (!sec.text || sec.startMs == null) continue;
    let best = null, bestD = Infinity;
    for (const l of sorted) if (l.startMs != null && Math.abs(l.startMs - sec.startMs) < bestD) { best = l; bestD = Math.abs(l.startMs - sec.startMs); }
    if (best && bestD <= 1200) best.romanization = sec.text;
  }
  return { source, format: 'TTML', lines: sorted, metadata: {}, rawTtml: xml };
}
function parsePetitWsyXml(xml, source) {
  const trimmed = String(xml || '').trim().replace(/^\uFEFF/, '');
  if (!trimmed.startsWith('<')) return null;
  const lineBlocks = [...trimmed.matchAll(/<line\b([^>]*)>([\s\S]*?)<\/line>/gi)];
  const lines = [];
  for (const lb of lineBlocks) {
    const attrs = parseAttrs(lb[1]), inner = lb[2];
    const words = [];
    for (const wm of inner.matchAll(/<word\b([^>]*)>([\s\S]*?)<\/word>/gi)) {
      const wa = parseAttrs(wm[1]), wi = wm[2];
      const child = (tag) => { const m = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(wi); return m ? decodeEntities(m[1]).trim() : ''; };
      const st = parseTimeMs(wa.starttime || child('starttime'));
      if (st == null) continue;
      const et = parseTimeMs(wa.endtime || child('endtime'));
      const wt = child('wordstring') || decodeEntities(wi.replace(/<[^>]+>/g, '')).trim();
      if (wt) words.push({ startMs: st, endMs: Math.max(st, et == null ? st : et), text: wt });
    }
    const child = (tag) => { const m = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(inner); return m ? decodeEntities(m[1]).trim() : ''; };
    const text = child('linestring') || words.map((w) => w.text).join('');
    if (!text) continue;
    const start = parseTimeMs(attrs.starttime) ?? (words[0] ? words[0].startMs : null);
    const end = parseTimeMs(attrs.endtime) ?? (words.length ? words[words.length - 1].endMs : null);
    lines.push({ startMs: start, endMs: end, text, words });
  }
  if (!lines.length) return null;
  return { source, format: 'LRC', lines: finishLines(lines), metadata: {} };
}
function decodeOnline(raw, source) {
  const text = String(raw || '').replace(/^\uFEFF/, '').trim();
  if (!text) throw new Error('empty lyrics');
  if (/<tt\b|<tt:tt\b|xmlns="http:\/\/www\.w3\.org\/ns\/ttml"/i.test(text)) return parseTtml(text, source);
  if (/^\[\d+,\d+\]</m.test(text) || /\[language:/i.test(text)) return parseSoda(text, source);
  if (/^\[\d+,\d+\]\(/m.test(text)) return parseYrc(text, source);
  return parseLrc(text, source);
}
function parseOnlineLyrics(raw, source) {
  const text = String(raw || '').replace(/^\uFEFF/, '').trim();
  if (!text) return null;
  if (/^<\?xml|<petitlyrics|<lyrics/i.test(text) && /<line\b/i.test(text)) return parsePetitWsyXml(text, source);
  if (/<tt\b|<tt:tt\b|<body\b/i.test(text)) return parseTtml(text, source);
  if (/^\[\d+,\d+\]</m.test(text) || /\[language:/i.test(text)) return parseSoda(text, source);
  if (/^\[\d+,\d+\]\(/m.test(text)) return parseYrc(text, source);
  return parseLrc(text, source);
}
function documentToLrc(doc, options) {
  const opts = options || {};
  const out = [];
  if (opts.withMeta !== false) {
    if (opts.title) out.push(`[ti:${opts.title}]`);
    if (opts.artist) out.push(`[ar:${opts.artist}]`);
    if (opts.album) out.push(`[al:${opts.album}]`);
  }
  const msToStamp = (ms) => {
    ms = Math.max(0, Math.round(ms));
    const m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 1000), cs = Math.floor((ms % 1000) / 10);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  };
  for (const l of doc.lines || []) {
    if (!l.text || !l.text.trim() || l.startMs == null) continue;
    if (l.background && !opts.withBackground) continue;
    out.push(`[${msToStamp(l.startMs)}]${l.background ? '（和声）' : ''}${l.text}`);
    if (l.translation && opts.withTranslation) out.push(`[${msToStamp(l.startMs)}]${l.translation}`);
  }
  return out.join('\n') + (out.length ? '\n' : '');
}

module.exports = {
  normalize, compact, removeVersionNoise, versionTokens, splitArtists, similarity, prepare, similarityPrepared,
  MATCH, scoreCandidate, decide, sameMetadata, compareScores,
  parseCredit, cleanContent, isInstrumental, validWords, classifyQuality, QUALITY_RANK, buildProfile, compareQuality, compareRanked, SOURCE_PRIORITY,
  decodeEntities, parseTimeMs, parseLrc, parseYrc, parseQrc, parseSoda, parseTtml, parseKrc, parseKrcText, decryptKrcBase64,
  parseKuwoLrcx, encryptKuwoParams, decryptKuwoPayload, parsePetitWsyXml, decodeOnline, parseOnlineLyrics,
  documentToLrc, finishLines
};