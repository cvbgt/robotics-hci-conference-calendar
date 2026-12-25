// confcal — 학회 일정 대시보드 (data-driven, no build, file://-friendly)
// 데이터는 data/items.js 가 window.DATA 로 주입. 상태/D-day는 '오늘' 기준으로 매번 자동 계산.
// 보기 둘: 마감순 목록(학회마다 한 줄, 가까운 마감 먼저)과 개최 일정(날짜별 아젠다 표).
const search = document.getElementById('search');
const catBox = document.getElementById('category-filter');
const tagBox = document.getElementById('tag-filters');
const countEl = document.getElementById('count');
const todayEl = document.getElementById('today');
const hidePastEl = document.getElementById('hidePast');
const hideTbdEl = document.getElementById('hideTbd');
const tierOnlyEl = document.getElementById('tierOnly');
const agendaEl = document.getElementById('agenda');
const fieldEl = document.getElementById('field-filter');
const fieldChipsEl = document.getElementById('field-chips');
const listEl = document.getElementById('deadline-list');
const pastEl = document.getElementById('past-events');
const pastListEl = document.getElementById('past-list');
const noticeEl = document.getElementById('board-notice');
const searchModeEl = document.getElementById('search-mode');
const figureEl = document.getElementById('figure');

const DATA_LOADED = Array.isArray(window.DATA);   // 못 받은 것과 0건은 다르다
const DATA = (window.DATA || []).slice();

// 오늘(자정) — 브라우저에서 열 때마다 갱신되므로 D-day가 항상 최신
const TODAY = new Date();
TODAY.setHours(0, 0, 0, 0);

const CATEGORY_SLUGS = {
  "국제-로봇": "introbot", "국제-햅틱HCI": "inthaptic", "국내": "kr",
  "국제-센서·소자": "sensor", "국제-AI·비전": "ai", "국제-그래픽스": "graphics",
  "국제-의료·재활": "medical"
};
const CATS = Object.keys(CATEGORY_SLUGS);

// ── 향후 개최판을 별도 행으로 편다 ──────────────────────────
// 한 학회의 다음 판(예: ICRA 2029 밀라노)은 별도 열에 요약되는 게 아니라 **그 시기에
// 놓인 행**이어야 한다. 아젠다는 시간 축이고, 2029년 5월에 무엇이 있는지는 2029년 5월
// 자리를 봐야 안다. future[] 를 펴서 날짜가 파싱되는 것은 제 위치에, 연도만 아는 것은
// 미정 그룹으로 보낸다(없는 날짜를 지어내지 않는다).
function futureStart(f) {
  const m = String(f.dates || '').match(/(\d{4})\.(\d{2})\.(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}
function futureEnd(f, startISO) {
  // 축약 종료일은 우선 시작 연도를 물려받는다. 그 결과가 시작보다 앞서면 statusOf가
  // 연도를 추측하지 않고 미정으로 보낸다(예: "2027.12.30 – 01.02").
  const m = String(f.dates || '').match(/[–-]\s*(\d{2})\.(\d{2})/);
  return m && startISO ? `${startISO.slice(0, 4)}-${m[1]}-${m[2]}` : startISO;
}

const ROWS = [];
DATA.forEach((d, i) => {
  ROWS.push(Object.assign({}, d, { _idx: i }));
  (d.future || []).forEach(f => {
    if (!f || !f.year) return;
    const s = futureStart(f);
    ROWS.push(Object.assign({}, d, {
      _idx: i,                       // 검색·마감은 모학회 단위를 유지
      _edition: f.year,              // 이 행이 어느 판인지
      _tentative: f.confidence === 'tentative',
      start: s, end: futureEnd(f, s),
      dates: f.dates || `${f.year} (일정 미정)`,
      location: f.location || '미정',
      registration: '', regDeadline: null, abstractDeadline: null, paperDeadline: null, timezone: '',   // 아직 등록이 열리지 않은 판이다
      fullname: (d.fullname || '').replace(/\s*\([^)]*\b\d{4}\b[^)]*\)/g, '').replace(/\b\d{4}\b\s*(?:춘계|추계)?/g, '').replace(/\s+/g, ' ').trim(),
      paperProcess: [], keynotes: [], program: [], notes: '',
      keynotesNote: '해당 개최판 연사 미발표',
      website: f.source || '', sources: f.source ? [f.source] : [],
      future: []                     // 해당 판에 없는 이전 판의 정보는 상속하지 않음
    }));
  });
});
let activeCat = null;
let activeTiers = [];
let activeKeywords = [];
const FILTER_STORAGE_KEY = 'confcal.filters.v1';

// ── 상태 계산 ────────────────────────────────────────────
function parse(d) {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const [year, month, day] = d.split('-').map(Number);
  const parsed = new Date(d + "T00:00:00");
  if (!Number.isFinite(+parsed)
      || parsed.getFullYear() !== year
      || parsed.getMonth() + 1 !== month
      || parsed.getDate() !== day) return null;
  return parsed;
}
function scheduleRange(item) {
  const start = parse(item.start);
  if (!start) return null;
  const hasEnd = item.end !== null && item.end !== undefined && item.end !== '';
  const end = hasEnd ? parse(item.end) : start;
  return end && end >= start ? { start, end } : null;
}
function hasDatedSchedule(item) { return scheduleRange(item) !== null; }
function statusOf(item) {
  const range = scheduleRange(item);
  if (!range) return "tbd";
  if (range.end < TODAY) return "past";
  if (range.start <= TODAY && TODAY <= range.end) return "ongoing";
  return "upcoming";
}
function ddays(item) {
  const range = scheduleRange(item);
  if (!range) return null;
  return Math.round((range.start - TODAY) / 86400000);
}
const STATUS_LABEL = { upcoming: "예정", ongoing: "진행중", past: "종료", tbd: "미정" };
// 로컬 달력 날짜. toISOString 은 UTC 라서 KST 자정을 전날 15시로 바꿔 TODAY 를 하루 전날로 표시했다.
function ymd(dt) {
  const p = n => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}
const MONTH_KR = ['1월','2월','3월','4월','5월','6월','7월','8월','9월','10월','11월','12월'];

// 화면의 날짜 표기는 점(2026.10.16)으로 통일한다. regDeadline 은 ISO 로 저장되므로
// 표시 직전에만 바꾼다 — 저장 형식은 정렬·계산에 쓰이는 정본이라 건드리지 않는다.
function dotDate(iso) { return String(iso || '').replace(/-/g, '.'); }
function dateDisplay(iso) { return parse(iso) ? dotDate(iso) : null; }

// 초록·논문 마감은 하나의 timezone(예: 'UTC-12', 'AoE', 'Asia/Seoul')으로 함께 표기한다.
// 값이 있는 마감만 줄로 선다 — 데이터가 없는 칸을 '미정' 으로 세우면 모든 학회에 빈 줄이 붙는다.
// 등록 마감은 위 '사전등록' 줄이 이미 말한다.
function deadlineRows(d) {
  const tz = d.timezone ? ` <span class="tz">(${esc(d.timezone)})</span>` : '';
  return [['초록 마감', d.abstractDeadline], ['논문 마감', d.paperDeadline]]
    .map(([k, v]) => [k, dateDisplay(v)])
    .filter(([, v]) => v)
    .map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}${tz}</dd>`).join('');
}
function registrationCell(d, escape) {
  const hasDeadline = d.regDeadline !== null && d.regDeadline !== undefined && d.regDeadline !== '';
  if (hasDeadline) return escape(dateDisplay(d.regDeadline) || '확인 필요');
  return d.registration ? escape(d.registration) : '<span class="ag-dim">미정</span>';
}
function registrationSummary(d, escape) {
  const hasDeadline = d.regDeadline !== null && d.regDeadline !== undefined && d.regDeadline !== '';
  if (hasDeadline && !parse(d.regDeadline)) return escape('확인 필요');
  return escape(d.registration || '미정');
}

// ── 사전등록 마감 상태 ───────────────────────────────────
// regDeadline(ISO)가 있으면 오늘 기준 마감/D-n 자동 계산. 없으면 null(미정·미공개).
function regStatus(item) {
  const d = parse(item.regDeadline);
  if (!d) return null;
  const days = Math.round((d - TODAY) / 86400000);
  if (days < 0) return { state: "closed", label: "마감", days };
  if (days === 0) return { state: "today", label: "오늘 마감", days };
  if (days <= 7) return { state: "soon", label: `D-${days}`, days };   // 일주일 안 — 임박
  return { state: "open", label: `D-${days}`, days };
}

// ── 장소 → Google Maps 링크 ──────────────────────────────
const NO_LOC = /^미정/; // "미정", "미정 (…)" 등은 지도 링크 생략
function mapLink(loc) {
  if (!loc || NO_LOC.test(loc.trim())) return null;
  return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(loc);
}

// ── 국제학회 + 한국 개최 강조 ────────────────────────────
const KOREA_RE = /한국|대한민국|korea|seoul|서울|부산|busan|대전|daejeon|인천|incheon|대구|광주|gwangju|고양|kintex|평창|경주|gyeongju|수원|제주|jeju|코엑스|coex/i;
function isIntlInKorea(item) {
  return /^국제/.test(item.category || "") && KOREA_RE.test(item.location || "");
}

// ── 태그 → 포괄 키워드(umbrella) ─────────────────────────
// 항목별 세부 태그는 검색용으로 유지하고, 필터·표시에는 소수의 포괄 키워드만 노출.
const {UMBRELLAS, TIERS, umbrellasFor, tierFor, matchesTags, countTags} = ConferenceTags;

// ── 필터 버튼 ────────────────────────────────────────────
function btn(label, val, active, attr) {
  return `<button type="button" class="tag-btn ${active ? 'on' : ''}" aria-pressed="${active}" ${attr}="${val ?? ''}">${label}</button>`;
}
function renderCategoryOptions() {
  catBox.innerHTML = '<option value="">전체 분류</option>'
    + CATS.map(c => `<option value="${esc(c)}">${esc(c)} (${DATA.filter(d => d.category === c).length})</option>`).join('');
  catBox.value = activeCat || '';
}
function matchesSelectedTags(d) { return matchesTags(d, activeTiers, activeKeywords); }
function renderTagButtons(hits) {
  const scope = DATA.filter((d, idx) => (!hits || hits.has(idx))
    && (!activeCat || d.category === activeCat) && matchesReputationFilters(d));
  const counts = countTags(scope, activeTiers, activeKeywords);
  renderFieldOptions(counts);
  // 켜진 분야는 닫힌 필터에 숨지 않고 제목 옆에서 보이고 지워진다.
  fieldChipsEl.innerHTML = UMBRELLAS.filter(t => activeKeywords.includes(t))
    .map(t => `<button type="button" class="tag-btn on field-chip" data-drop-field="${esc(t)}" aria-label="${esc(t)} 분야 지우기">${esc(t)} ${ConfcalIcon('x')}</button>`).join('');
  tagBox.innerHTML = btn('전체 태그', '', !activeTiers.length && !activeKeywords.length, 'data-tag')
    + [...TIERS, ...UMBRELLAS].map(t => btn(`${esc(t)} <span class="n">${counts[t]}</span>`, t,
      (TIERS.includes(t) ? activeTiers : activeKeywords).includes(t), 'data-tag')).join('');
}
// 분야 하나 고르기. 태그바에서 둘 이상 골랐으면 그 사실을 말하고, 여기서 고르면 하나로 바꾼다.
function renderFieldOptions(counts) {
  const several = activeKeywords.length > 1;
  fieldEl.innerHTML = '<option value="">전체 분야</option>'
    + (several ? `<option value="*" hidden>여러 분야 ${activeKeywords.length}</option>` : '')
    + UMBRELLAS.map(t => `<option value="${esc(t)}">${esc(t)} (${counts[t]})</option>`).join('');
  fieldEl.value = several ? '*' : activeKeywords[0] || '';
}
function saveFilters() {
  try {
    localStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify(currentFilters()));
  } catch (_) { /* 저장이 차단되어도 현재 화면은 계속 동작한다. */ }
}
function restoreFilters() {
  let raw;
  try { raw = JSON.parse(localStorage.getItem(FILTER_STORAGE_KEY)); } catch (_) { raw = null; }
  useFilters(raw);
}
function useFilters(raw) {
  const state = ConferenceTags.cleanState(raw, CATS);
  activeCat = state.category; activeTiers = state.tiers; activeKeywords = state.keywords;
  hidePastEl.checked = state.hidePast; hideTbdEl.checked = state.hideTbd; tierOnlyEl.checked = state.tierOnly;
}
function selectTag(tag, toggle = true, focusTarget = null) {
  if (!tag) { activeTiers = []; activeKeywords = []; }
  else {
    const group = TIERS.includes(tag) ? activeTiers : activeKeywords;
    if (!TIERS.includes(tag) && !UMBRELLAS.includes(tag)) return;
    const index = group.indexOf(tag);
    if (index < 0) group.push(tag);
    else if (toggle) group.splice(index, 1);
  }
  filtersChanged();
  if (focusTarget) focusTarget().focus();
  else [...tagBox.querySelectorAll('button')].find(b => b.dataset.tag === tag)?.focus({preventScroll: true});
}
function keywordChips(d) {
  return umbrellasFor(d).map(t => `<button type="button" class="ag-tag" data-filter-tag="${esc(t)}" aria-pressed="${activeKeywords.includes(t)}" aria-label="${esc(t)} 태그 적용"><span>#${esc(t)}</span></button>`).join('');
}

// ── 필터 + 렌더 ──────────────────────────────────────────
// ── 검색 레이어 (static-derived-doc 블루프린트의 search = minisearch 7.2.0) ──
// 색인은 페이지가 이미 들고 있는 window.DATA 에서만 만든다(빌드된 색인 아티팩트 없음).
// http(표면 탭)에서는 접두어·오타 허용·관련도 순, file:// 에서는 기존 부분문자열로 자동 강등.
const placeAliases = location => window.PLACES ? PLACES.korean(location) : '';
const SEARCH = ConfcalSearch.create({
  documents: DATA,
  fields: ['acronym', 'fullname', 'location', 'dates', 'notes', 'tags', 'category', 'future', 'placeAliases'],
  boost: { acronym: 4, fullname: 2, location: 1.5 },
  extract: d => ({
    acronym: d.acronym, fullname: d.fullname, location: d.location,
    dates: d.dates, notes: d.notes, tags: d.tags, category: d.category,
    future: (d.future || []).map(f => [f.year, f.location, f.dates]),
    placeAliases: [d.location, ...(d.future || []).map(f => f.location)].map(placeAliases)
  }),
  onModeChange: (mode, note) => { showSearchMode(mode, note); render(); }
});

function showSearchMode(mode, note) {
  searchModeEl.textContent = mode === 'minisearch' ? '접두어·오타 허용' : '부분문자열';
  searchModeEl.className = 'search-mode ' + mode;
  searchModeEl.title = note;
}

// 숨김 토글에 걸린 행은 버리지 않고 센다 — 결과가 비었을 때 "왜 비었나"를 말하고
// 한 번에 되돌릴 수 있게 하려는 것이다(분류 '국내 10' 을 눌렀는데 10건이 전부 종료·미정이라
// 빈 표만 남던 막다른 길).
function getFiltered() {
  const hits = SEARCH.match(search.value);   // null = 질의 없음
  const hidePast = hidePastEl.checked;
  // 일정이 안 잡힌 학회는 시간 축 위에 놓을 자리가 없다 — 아젠다 맨 아래 별도 그룹으로
  // 쌓이므로, 훑는 데 방해되면 접는다. 종료와 같은 성질의 토글이라 나란히 둔다.
  const hideTbd = hideTbdEl.checked;
  const rows = [], hidden = { past: new Set(), tbd: new Set() };  // 학회 단위로 센다
  ROWS.forEach(d => {
    const matchesText = !hits || hits.has(d._idx);
    const matchesCat = !activeCat || d.category === activeCat;
    const matchesTag = matchesSelectedTags(d);
    if (!(matchesText && matchesCat && matchesTag) || !matchesReputationFilters(d)) return;
    const st = statusOf(d);
    if (hidePast && st === "past") { hidden.past.add(d._idx); return; }
    if (hideTbd && st === "tbd") { hidden.tbd.add(d._idx); return; }
    rows.push(d);
  });
  return { rows, hidden };
}

function render() {
  const hits = SEARCH.match(search.value);
  renderTagButtons(hits);
  renderFilterSummary();
  if (view === 'events') renderEvents(); else renderDeadlineList(hits);
  if (!performance.getEntriesByName('confcal-first-render').length) performance.mark('confcal-first-render');
}
// 조건이 바뀌면 목록은 처음부터 다시 읽는다.
function filtersChanged() { listShown = pastShown = PAGE; noticeEl.hidden = true; saveFilters(); render(); }

// 닫힌 필터도 몇 개가 켜졌는지 말한다.
function renderFilterSummary() {
  const active = [activeCat, ...TIERS.filter(t => activeTiers.includes(t)),
    ...UMBRELLAS.filter(t => activeKeywords.includes(t)), tierOnlyEl.checked && '평판 A 이상'].filter(Boolean);
  document.getElementById('filter-summary').textContent = active.length ? `필터 ${active.length} · ${active.join(' · ')}` : '필터';
}
function clearConditions() {
  search.value = ''; activeCat = null; activeTiers = []; activeKeywords = []; tierOnlyEl.checked = false;
  catBox.value = ''; filtersChanged(); search.focus();
}
const CLEAR_BUTTON = '<button type="button" class="quiet-btn" data-clear>검색어와 필터 지우기</button>';
const LOAD_FAILED = '<p class="empty">학회 일정을 불러오지 못했습니다. <button type="button" class="quiet-btn" data-reload>일정 다시 불러오기</button></p>';

function renderEvents() {
  const { rows, hidden } = getFiltered();
  renderAgenda(rows, hidden);
  renderMonthChart(rows);
  // 행 수가 아니라 학회 수를 센다 — 향후 개최판 행(ICRA 2027 …)은 같은 학회의 다른 판이다.
  const confs = new Set(rows.map(d => d._idx)).size;
  const editions = rows.filter(d => d._edition).length;
  listSummaryEl.textContent = DATA_LOADED ? `${confs}개 학회 · 개최일순` : '';
  countEl.textContent = `${confs} / ${DATA.length} 개 학회` + (editions ? ` · 향후 개최판 ${editions}행` : '');
}

// 같은 해 안의 기간은 끝 연도를 되풀이하지 않는다(2027.01.04 – 01.08). 다른 표기는 원문 그대로다.
function shortRange(dates) { return String(dates || '').replace(/^(\d{4})(\.\d{2}\.\d{2}\s*[–-]\s*)\1\./, '$1$2'); }

// ── 명시된 제출 절차를 행동별 마감으로 편다 ───────────────────
// 정본 문자열을 바꾸지 않는다. 통보/개시를 제외하며 시각·트랙은 상세 원문에 남긴다.
function actionDeadlines(d) {
  const result = [];
  const process = d.paperProcess || [];
  const timeIn = text => (text.match(/\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M\b)?(?:\s*(?:AoE|UTC(?:[+-]\d{1,2})?|PST|PDT|PT|HST|KST))?|\b\d{1,2}시|(?:자정|정오)(?:\s*(?:AoE|UTC(?:[+-]\d{1,2})?|PST|PDT|PT|HST|KST))?|\b(?:AoE|UTC(?:[+-]\d{1,2})?|PST|PDT|PT|HST|KST)\b/gi) || []).join(' ');
  const globalTime = timeIn(process.find(text => /모든 마감/.test(text)) || '');
  // timezone 필드는 구조화된 초록·논문 마감의 것이다. 다른 행동의 마감에 옮겨 적지 않는다.
  const zoneOf = date => [d.abstractDeadline, d.paperDeadline].includes(date) && d.timezone || '';
  const add = (date, label, kind, detail, time = '') => {
    const parsed = parse(date);
    if (!parsed || ymd(parsed) !== date) return;
    if (result.some(item => item.date === date && item.kind === kind && (kind === '등록' || item.label === label))) return;
    result.push({date, label, kind, detail, time});
  };
  // Full dates accept ISO, dot and slash notation. Short range ends inherit only
  // the explicit year/month in the same clause; invalid/reversed dates stay raw.
  const datePattern = /(?:(\d{4})[-./])?(\d{1,2})[-./](\d{1,2})/g;
  const isoDate = (year, month, day) => {
    const iso = `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
    const parsed = parse(iso);
    return parsed && ymd(parsed) === iso ? iso : null;
  };
  const action = /마감|기한|제출|초록|최종본|최종논문|수정본|회신|등록|얼리버드|제안|의향서|발표 신청|영상 미리보기|Papers?|Posters?|TMECH|보충자료|E-Rights|본문|rebuttal|리뷰털|Late[- ]Breaking|camera-ready/i;
  const excluded = /통보|통지|공지|리뷰 공개|최종 리뷰|접수 개시|오픈|결정|조건부 채택|최종 채택|초청 및/;
  const kindOf = label => /등록|얼리버드/.test(label) ? '등록' : /회신/.test(label) ? '회신' : /최종|수정본|camera-ready/i.test(label) ? '최종·수정' : /제안|의향서/.test(label) ? '제안' : '제출';
  for (const text of process) {
    // Unspaced dots separate clauses only AFTER a dated action. Compound track
    // names such as Workshops·Tutorials must remain a single label.
    const parts = text.replace(/([0-9][^·;；\n]*?)·(?=[^·]*\d{4}[-./])/g, '$1;').split(/\s+·\s+|[;；\n]/);
    for (const part of parts) {
      const dates = [...part.matchAll(datePattern)];
      if (!dates.length || !dates[0][1]) continue;
      let baseLabel = part.slice(0, dates[0].index).replace(/[:：]\s*$/, '').trim();
      if (!baseLabel) baseLabel = part.slice(dates[0].index + dates[0][0].length).trim();
      if (excluded.test(baseLabel)) continue;
      let year = dates[0][1];
      for (let i = 0; i < dates.length; i++) {
        const token = dates[i];
        year = token[1] || year;
        let date = isoDate(year, token[2], token[3]);
        let label = i === 0 ? baseLabel : part.slice(dates[i-1].index + dates[i-1][0].length, token.index).replace(/^[\s(),및]+|[:：]\s*$/g, '').trim();
        if (i > 0 && !token[1]) {
          if (!/및/.test(part.slice(dates[i-1].index, token.index))) continue;
          label = baseLabel;
        }
        // Parenthetical exceptions inherit the action, retaining their track.
        if (i > 0 && !action.test(label) && /^\s*\(/.test(part.slice(dates[i-1].index + dates[i-1][0].length, token.index))) label = `${baseLabel} · ${label.replace(/는\s*$/, '')}`;
        const next = dates[i+1];
        if (next && /^\s*[~–—-]\s*$/.test(part.slice(token.index + token[0].length, next.index))) {
          const end = isoDate(next[1] || year, next[2], next[3]);
          if (!date || !end || end < date) continue;
          date = end;
          i++;
        }
        if (!date || excluded.test(label) || !action.test(label)) continue;
        const last = dates[i];
        const time = timeIn(part.slice(last.index + last[0].length, dates[i+1]?.index)) || globalTime || zoneOf(date);
        add(date, label, kindOf(label), text, time);
      }
    }
  }
  // An explicit same-record reference is safe only when its target is unique.
  const finals = [...new Set(result.filter(x => x.kind === '최종·수정').map(x => x.date))];
  if (finals.length === 1) {
    for (const text of process.filter(text => /최종본 마감까지\s*사전등록/.test(text))) {
      add(finals[0], '저자 사전등록 (최종본 마감)', '등록', text);
    }
  }
  for (const [date,label,kind] of [[d.abstractDeadline,'초록 마감','제출'], [d.paperDeadline,'논문 마감','제출']]) {
    if (date && !result.some(item => item.date === date && item.kind === kind)) add(date,label,kind,label,d.timezone);
  }
  add(d.regDeadline, '사전등록', '등록', d.registration || '사전등록');
  return result;
}

// ── 마감순 목록 ─────────────────────────────────────────
// 학회마다 한 줄이고, 줄의 자리는 아직 남은 마감 가운데 가장 이른 것이 정한다.
const PAGE = 20;
let listShown = PAGE, pastShown = PAGE;
const listSummaryEl = document.getElementById('list-summary');

const dayLabel = days => days === 0 ? '오늘' : `D-${days}`;
// 이름만으로 무엇을 하는 마감인지 모르는 원문(예: 'E-Rights', '얼리버드')에는 종류를 붙인다.
const KIND_WORDS = {'제출': /제출|마감|기한|신청/, '등록': /등록/};
function actionText(label, kind) { return KIND_WORDS[kind] && !KIND_WORDS[kind].test(label) ? `${label} ${kind}` : label; }
// 정확한 날짜와 공지된 시각. 시간대만 있으면 시각은 모른다고 적고, 원문에 시각이 있는데
// 이 마감의 것인지 확실하지 않으면 미공개라고 단정하지 않고 원문을 가리킨다.
const CLOCK = /\d{1,2}:\d{2}|\d{1,2}시(?!스)|자정|정오/;
function exactText({date, time, detail}) {
  const unknown = CLOCK.test(time || '') ? '' : CLOCK.test(detail || '') ? '시각은 상세 원문에서 확인' : '시각 미공개';
  return [dotDate(date), time, unknown].filter(Boolean).join(' · ');
}
// AoE 는 한국보다 21시간 늦다. 시각 하나가 분명할 때만 한국 시각을 적고, 자정처럼 날이 모호한 말은 옮기지 않는다.
function koreanTime(date, time) {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?\s*AoE$/i.exec(time);
  if (!m || +m[2] > 59 || (m[3] ? +m[1] < 1 || +m[1] > 12 : +m[1] > 23)) return '';
  const hour = m[3] ? +m[1] % 12 + (/p/i.test(m[3]) ? 12 : 0) : +m[1];
  const [year, month, day] = date.split('-').map(Number);
  const [on, at] = new Date(Date.UTC(year, month - 1, day, hour + 21, +m[2])).toISOString().split('T');
  return `${dotDate(on)} ${at.slice(0, 5)}`;
}
function exactHtml(item) {
  const korea = koreanTime(item.date, item.time || '');
  return esc(exactText(item)) + (/\bAoE\b/i.test(item.time || '')
    ? ` <span class="cf-zone">AoE는 지구에서 가장 늦은 시간대${korea ? ` · 한국 시각 ${korea}` : ''}</span>` : '');
}
function datedDeadlines(d) {
  return actionDeadlines(d).map(item => ({...item, days: Math.round((parse(item.date) - TODAY) / 86400000)}))
    .sort((a, b) => a.days - b.days);
}
const byName = (a, b) => a.d.acronym.localeCompare(b.d.acronym);
function matchingConferences(hits) {
  return DATA.flatMap((d, idx) => (hits && !hits.has(idx)) || (activeCat && d.category !== activeCat)
    || !matchesSelectedTags(d) || !matchesReputationFilters(d) ? [] : [{d, idx, all: datedDeadlines(d)}]);
}
function groupConferences(hits) {
  const groups = {open: [], unknown: [], past: []};
  for (const item of matchingConferences(hits)) {
    item.open = item.all.filter(x => x.days >= 0);
    item.last = item.all.filter(x => x.days < 0).pop();
    item.status = statusOf(item.d);
    groups[item.open.length ? 'open' : item.last || item.status === 'past' ? 'past' : 'unknown'].push(item);
  }
  groups.open.sort((a, b) => a.open[0].days - b.open[0].days || byName(a, b));
  const start = item => hasDatedSchedule(item.d) ? +parse(item.d.start) : Infinity;
  groups.unknown.sort((a, b) => (start(a) === start(b) ? 0 : start(a) - start(b)) || byName(a, b));
  const ended = item => Math.max(item.last ? +parse(item.last.date) : 0, item.status === 'past' ? +scheduleRange(item.d).end : 0);
  groups.past.sort((a, b) => ended(b) - ended(a) || byName(a, b));
  return groups;
}
// 마감이 공지됐지만 연도가 없거나 출처가 엇갈려 날짜로 읽지 못한 것은 '미공개'가 아니다.
const UNREAD_DATE = /(?:마감|제출|제안)[^·]*(?:확인필요|\d{1,2}월\s*\d{1,2}일|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2})/;
function needsDateCheck(d) { return !!(d.regDeadline && !parse(d.regDeadline)) || (d.paperProcess || []).some(text => UNREAD_DATE.test(text)); }
function dueHtml({d, open, last, status}) {
  const due = (head, what, rest = '', cls = '') => `<div class="cf-due"><span class="cf-dday ${cls}">${head}</span>${what}${rest}</div>`;
  const regInvalid = d.regDeadline && !parse(d.regDeadline);
  if (open.length) {
    const [next, after] = open;
    return due(dayLabel(next.days), `<span class="cf-what" title="${esc(next.detail)}">${esc(actionText(next.label, next.kind))}${umbrellasFor(d).includes('확인필요') ? ' · 확인필요' : ''}</span>
      <span class="cf-exact">${exactHtml(next)}</span>`,
      after ? `<span class="cf-more">마감 ${open.length - 1}건 더 · 다음 ${dotDate(after.date)}</span>` : '', next.days <= 7 ? 'soon' : '');
  }
  const reg = status !== 'past' && !regStatus(d) ? `<span class="cf-more">사전등록 ${regInvalid ? '확인 필요' : '미공개'}</span>` : '';
  if (last || status === 'past') return due(status === 'past' ? '종료' : '마감 지남',
    last ? `<span class="cf-what">${esc(actionText(last.label, last.kind))}</span><span class="cf-exact">${dotDate(last.date)}</span>` : '', reg, 'quiet');
  return needsDateCheck(d) ? due('마감일 확인 필요', '<span class="cf-more">상세 원문에서 확인</span>', '', 'quiet') : due('마감 미공개', '', '', 'quiet');
}
// 향후 개최판 때문에 찾은 학회는 그 판을 적어 왜 나왔는지 보이게 한다.
function matchedEdition(d) {
  const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return '';
  const has = parts => { const text = parts.join(' ').toLowerCase(); return terms.every(t => text.includes(t)); };
  if (has([d.acronym, d.fullname, d.dates, d.location, placeAliases(d.location)])) return '';
  const f = (d.future || []).find(f => f && f.year && has([f.year, f.dates, f.location, placeAliases(f.location), d.acronym]));
  return f ? `<p class="cf-when">향후 개최 ${esc([f.year, f.dates, f.location].filter(Boolean).join(' · '))}</p>` : '';
}
function deadlineRow(item) {
  const {d, idx, open} = item, next = open[0];
  const site = safeUrl(d.website) ? dataLink(d.website, ConfcalIcon('external-link'), `class="ag-site" title="공식 웹페이지" aria-label="${esc(d.acronym)} 공식 웹페이지"`) : '';
  return `<article class="cf-row${item.nearest ? ' nearest' : ''}" data-idx="${idx}" data-acronym="${esc(d.acronym)}"${next ? ` data-date="${next.date}" data-kind="${next.kind}"` : ''}>
    <div class="cf-head"><button type="button" class="cf-name" title="${esc(d.fullname || '')}" aria-label="${esc(d.acronym)} 상세 보기">${esc(d.acronym)}</button>${isIntlInKorea(d) ? '<span class="krflag" title="한국 개최">🇰🇷</span>' : ''}${gradeMark(d)}${site}</div>
    <div class="cf-info"><p class="cf-when">${['past', 'ongoing'].includes(item.status) ? `<strong class="cf-state">${item.status === 'past' ? '학회 종료' : '진행중'}</strong> · ` : ''}<span class="cf-dates">${esc(shortRange(d.dates) || '기간 미정')}</span> · <span class="cf-loc">${esc(d.location || '장소 미정')}</span></p>${matchedEdition(d)}</div>
    ${dueHtml(item)}
    <div class="cf-tags">${keywordChips(d)}</div>
  </article>`;
}
function moreButton(total, shown, key) {
  const left = total - shown;
  return left > 0 ? `<button type="button" class="quiet-btn more-btn" data-more="${key}">학회 ${Math.min(PAGE, left)}개 더 보기 <span class="list-summary">남은 ${left}개</span></button>` : '';
}
function renderDeadlineList(hits) {
  const {open, unknown, past} = groupConferences(hits);
  const total = open.length + unknown.length + past.length;
  open.forEach(item => { item.nearest = item.open[0].days === open[0].open[0].days; });   // 가장 가까운 날의 학회 묶음
  const soon = open.reduce((n, item) => n + item.open.filter(x => x.days <= 30).length, 0);
  listSummaryEl.textContent = DATA_LOADED ? `30일 안 ${soon}건 · ${total}개 학회` : '';
  countEl.textContent = `${total} / ${DATA.length} 개 학회`;
  const rows = [...open, ...unknown];
  const unknownHead = `<h3 class="cf-group">마감 미공개·확인 필요 ${unknown.length}개</h3>`;
  if (!DATA_LOADED) listEl.innerHTML = LOAD_FAILED;
  else if (!total) listEl.innerHTML = `<p class="empty">조건에 맞는 학회가 없습니다. ${CLEAR_BUTTON}</p>`;
  else if (!rows.length) listEl.innerHTML = `<p class="empty">조건에 맞는 학회는 모두 마감이 지났습니다. ${pastEl.open ? '' : `<button type="button" class="quiet-btn" data-show-past>지난 마감·종료 ${past.length}개 보기</button>`}</p>`;
  else listEl.innerHTML = (open.length ? '' : '<p class="empty">조건에 맞는 학회 가운데 공개된 남은 마감이 없습니다.</p>')
    + rows.slice(0, listShown).map((item, i) => (i === open.length ? unknownHead : '') + deadlineRow(item)).join('') + moreButton(rows.length, listShown, 'list');
  pastEl.hidden = !past.length;
  document.getElementById('past-count').textContent = `${past.length}개`;
  pastListEl.innerHTML = pastEl.open ? past.slice(0, pastShown).map(deadlineRow).join('') + moreButton(past.length, pastShown, 'past') : '';
}
function showMore(key) {
  const box = key === 'past' ? pastListEl : listEl;
  const from = box.querySelectorAll('.cf-row').length;
  if (key === 'past') pastShown = from + PAGE; else listShown = from + PAGE;
  render();
  box.querySelectorAll('.cf-name')[from]?.focus({preventScroll: true});
}
function deadlineClick(e) {
  if (applyItemTag(e)) return;
  const hit = selector => e.target.closest(selector);
  if (hit('[data-more]')) showMore(hit('[data-more]').dataset.more);
  else if (hit('[data-show-past]')) { pastEl.open = true; render(); pastListEl.querySelector('.cf-name')?.focus(); }
  else if (!recoverClick(e)) rowToModal(e);
}
function recoverClick(e) {
  if (e.target.closest('[data-clear]')) clearConditions();
  else if (e.target.closest('[data-reload]')) location.reload();
  else return false;
  return true;
}

// ── 날짜별 아젠다 표 (월 그룹 · 열 정렬) ─────────────────────
// 세로 카드 목록에서 표로 바꿨다. 학회 목록에서 눈이 하는 일은 "이 학회가 언제인가"가
// 아니라 **행끼리 비교**다 — 어느 게 먼저인지, 어느 게 아직 등록이 열려 있는지, 어느 게
// 국내인지. 카드는 항목마다 값을 다른 위치에 놓아 그 비교를 매번 다시 하게 만든다.
// 열이 고정되면 같은 값이 늘 같은 x 좌표에 서므로 훑는 비용이 사라진다.
//
// 월 그룹과 TODAY 경계는 유지한다(이 화면의 정체성은 아젠다다). 표 머리는 스크롤 중
// 고정되고, 월 머리는 그 바로 아래에 고정된다 — 두 층이 겹치지 않도록 오프셋을 CSS
// 변수 하나(--thead-h)로 묶어 둔다.
const COLUMNS = [
  { key: "when",  label: "기간" },
  { key: "state", label: "상태" },
  { key: "reg",   label: "사전등록" },   // 상태 옆 — 개최 D-day 와 등록 D-day 를 나란히 읽는다
  { key: "conf",  label: "학회" },
  { key: "loc",   label: "장소" },
  { key: "tags",  label: "키워드" },
];

function renderAgenda(rows, hidden) {
  const dated = rows.filter(hasDatedSchedule)
    .sort((a, b) => parse(a.start) - parse(b.start));
  const undated = rows.filter(d => !hasDatedSchedule(d));

  if (!DATA_LOADED) { agendaEl.innerHTML = LOAD_FAILED; return; }
  if (!dated.length && !undated.length) {
    const why = [hidden.past.size && `종료 ${hidden.past.size}`, hidden.tbd.size && `미정 ${hidden.tbd.size}`].filter(Boolean).join(' · ');
    agendaEl.innerHTML = why
      ? `<p class="empty">조건에 맞는 학회가 없습니다 — ${why}건이 숨겨져 있습니다.
           <button type="button" class="quiet-btn" data-reveal>숨긴 항목 보기</button></p>`
      : `<p class="empty">조건에 맞는 학회가 없습니다. ${CLEAR_BUTTON}</p>`;
    return;
  }

  const span = COLUMNS.length;
  const groupRow = (cls, id, inner) =>
    `<tr role="row" class="ag-group ${cls}"${id ? ` id="${id}"` : ""}><th colspan="${span}" scope="colgroup">${inner}</th></tr>`;

  let todayInserted = false;
  const firstFutureIdx = dated.findIndex(d => statusOf(d) !== 'past');

  let body = '', curKey = '';
  dated.forEach((d, i) => {
    if (!todayInserted && i === firstFutureIdx && firstFutureIdx !== -1) {
      body += groupRow("ag-today", "ag-today", `<span>TODAY · ${ymd(TODAY)}</span>`);
      todayInserted = true;
    }
    const s = parse(d.start);
    const key = `${s.getFullYear()}.${s.getMonth() + 1}`;
    if (key !== curKey) {
      curKey = key;
      body += groupRow("ag-month", `m-${key}`, `${s.getFullYear()}.${MONTH_KR[s.getMonth()]}`);
    }
    body += agendaRow(d);
  });
  if (!todayInserted && firstFutureIdx === -1 && dated.length) {
    body += groupRow("ag-today", "ag-today", `<span>TODAY · ${ymd(TODAY)} (이후 일정 없음)</span>`);
  }
  if (undated.length) {
    body += groupRow("ag-month ag-tbd", "", `${ConfcalIcon("pin")} 일정 미정 (${undated.length})`);
    body += undated.map(agendaRow).join('');
  }

  agendaEl.innerHTML =
    `<div class="ag-scroll"><table class="ag-table t-dense" role="table">
       <thead role="rowgroup"><tr role="row">${COLUMNS.map(c => `<th scope="col" class="col-${c.key}">${c.label}</th>`).join('')}</tr></thead>
       <tbody role="rowgroup">${body}</tbody>
     </table></div>`;
}

function safeUrl(value) {
  if (typeof value !== 'string' || /[\u0000-\u0020\u007f]/.test(value)) return null;
  if (!/^https?:\/\//i.test(value)) return null;
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && url.hostname ? esc(value) : null; }
  catch { return null; }
}
function dataLink(url, label, attrs = '') {
  const safe = safeUrl(url);
  return safe ? `<a href="${safe}" target="_blank" rel="noopener" ${attrs}>${label}</a>` : label;
}

function agendaRow(d) {
  const st = statusOf(d), dd = ddays(d);
  const dlabel = st === 'upcoming' && dd !== null ? `D-${dd}`
    : st === 'ongoing' ? 'NOW' : STATUS_LABEL[st];
  const rs = regStatus(d);
  const kr = isIntlInKorea(d) ? `<span class="krflag" title="한국 개최">🇰🇷</span>` : '';

  // 장소 — 지도 링크가 되는 곳만 링크로
  const ml = mapLink(d.location);
  const loc = d.location
    ? (ml ? dataLink(ml, `${ConfcalIcon("map-pin")} ${esc(d.location)}`, 'class="ag-loc maplink" title="Google Maps"')
          : `<span class="ag-loc">${esc(d.location)}</span>`)
    : '<span class="ag-dim">—</span>';

  // 비고·공식 링크·키노트 수는 학회 이름과 겨루지 않게 행 오른쪽 끝에 모은다(전문은 상세 패널에 있다).
  const knN = (d.keynotes || []).filter(k => k && k.name).length;
  const knMark = knN ? `<span class="ag-kn">키노트 ${knN}명</span>` : '';
  const noteMark = d.notes ? `<span class="ag-note" title="${esc(d.notes)}">${ConfcalIcon("info")}</span>` : '';
  const site = d.website ? dataLink(d.website, safeUrl(d.website) ? ConfcalIcon("external-link") : esc(d.website), 'class="ag-site" title="공식 웹페이지"') : '';

  // 사전등록 칸은 상태 칸처럼 언제나 점과 글자 하나로 읽힌다 — D-n·오늘·마감·미공개.
  // 마감일이 없는 학회의 긴 등록 안내는 칸에 펼치지 않고 툴팁·상세 패널에 둔다.
  const regBad = !rs && d.regDeadline;
  const regChip = rs ? `<span class="reg-chip ${rs.state}">${esc(rs.label)}</span>`
    : `<span class="reg-chip unknown">${regBad ? '확인 필요' : '미공개'}</span>`;
  const regText = rs ? registrationCell(d, esc) : '';
  const tags = keywordChips(d);

  const edition = d._edition
    ? `<span class="ag-ed${d._tentative ? ' tent' : ''}" title="${d._edition}년 개최판${d._tentative ? ' (잠정)' : ''}">${d._edition}</span>`
    : '';
  return `<tr class="ag-row s-${st}${d._edition ? ' is-edition' : ''} cat-${catSlug(d.category)}" data-idx="${d._idx}" data-row="${ROWS.indexOf(d)}" role="row">
    <td role="cell" class="col-when t-datecol"><span class="ag-dates">${esc(d.dates || '미정')}</span></td>
    <td role="cell" class="col-state"><span class="ag-status s-${st}">${esc(dlabel)}</span></td>
    <td role="cell" class="col-reg" title="${esc(d.registration || '')}">${regChip}${regText ? `<span class="reg-text">${regText}</span>` : ''}</td>
    <td role="cell" class="col-conf">
      <span class="ag-head"><button type="button" class="ag-acr ag-detail" aria-label="${esc(d.acronym)}${d._edition ? ' ' + d._edition : ''} 상세 보기">${esc(d.acronym)}</button>${edition}${kr}${gradeMark(d)}</span>
      ${d.fullname ? `<span class="ag-full" title="${esc(d.fullname)}">${esc(d.fullname)}</span>` : ''}
    </td>
    <td role="cell" class="col-loc">${loc}</td>
    <td role="cell" class="col-tags"><span class="ag-end"><span class="ag-tags">${tags}</span><span class="ag-tools">${noteMark}${site}${knMark}</span></span></td>
  </tr>`;
}

function catSlug(c) { return CATEGORY_SLUGS[c] || "x"; }

// ── 상세 모달 (향후 개최 · 키노트 · 프로그램 · 논문 등록 절차) ──
const modal = document.getElementById('modal');
const modalBody = document.getElementById('modal-body');

function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// 학회 시리즈의 등급·h5와 연도를 명시한 공식 채택률만 표시한다.
function isExcellent(d) { return ['최우수', '우수'].includes(d.kiise) || d.bk21 === true; }
// 목록·등급·분야별 신호로 화면에서 파생한다. 데이터에는 tier를 저장하지 않는다.
function reputationTier(d) {
  return ['A*', 'A'].includes(d.core) || isExcellent(d) || d.csrankings === true || d.scholarTop20 ? 'A 이상' : null;
}
function matchesReputationFilters(d) {
  return !tierOnlyEl.checked || reputationTier(d) === 'A 이상';
}
function excellentBadge(d, interactive = false) {
  if (!isExcellent(d)) return '';
  const tag = interactive ? 'button' : 'span';
  const attr = interactive ? ` type="button" data-filter-tier="${tierFor(d)}" aria-pressed="${activeTiers.includes(tierFor(d))}" aria-label="${tierFor(d)} 태그 적용"` : '';
  return `<${tag}${attr} class="excellent-badge" title="정보과학회·BK21 공인 우수학술대회 목록${d.bk21 ? ' · BK21 등재' : ''}"><span>${esc(tierFor(d))}${d.kiise ? '' : ' · BK21'}</span></${tag}>`;
}
function excellentDetail(d) {
  if (!isExcellent(d)) return '';
  return `<dt>우수학회</dt><dd class="m-excellent">${excellentBadge(d)}
    <span class="excellent-note">정보과학회·BK21 공인 우수학술대회 목록</span>
    <span class="excellent-sources">${(d.excellentSources || []).map(source => `${dataLink(source.url, `${esc(source.document)} (${esc(source.year)})`)} · ${esc(source.identity)}`).join('<br>')}</span></dd>`;
}

function reputationChip(d) {
  const parts = [];
  const tier = reputationTier(d);
  if (tier) parts.push(tier);
  if (d.core) parts.push(`CORE ${d.core}`);
  if (d.h5) parts.push(`h5 ${d.h5}`);
  if (d.acceptRate) parts.push(`채택률 ${d.acceptRate.value}% (${d.acceptRate.year})`);
  const title = d.repAsOf ? `평판 정보 확인 ${d.repAsOf}` : '평판 정보';
  return `<span class="rep-chip${parts.length ? '' : ' rep-unknown'}" title="${esc(title)}">${esc(parts.join(' · ') || '등급 정보 없음')}</span>`;
}

// 표의 행에는 등급 하나만 둔다. h5·채택률 같은 지표는 상세의 평판 줄이 갖는다.
function gradeMark(d) {
  if (isExcellent(d)) return excellentBadge(d, true);
  const grade = reputationTier(d) || (d.core ? `CORE ${d.core}` : '');
  return grade ? `<span class="rep-chip" title="평판 등급">${esc(grade)}</span>` : '';
}

// 목록의 한 줄은 가장 이른 마감만 말하므로, 남은 마감 전부는 상세가 날짜순으로 갖는다.
function remainingDeadlines(d) {
  const open = datedDeadlines(d).filter(x => x.days >= 0);
  return `<section class="m-due"><h3>남은 마감</h3>${open.length ? `<ul class="dl-list">${open.map(x =>
    `<li class="dl-item" data-date="${x.date}" data-kind="${x.kind}"><span class="cf-dday ${x.days <= 7 ? 'soon' : ''}">${dayLabel(x.days)}</span><span>${esc(actionText(x.label, x.kind))}</span><span class="cf-exact">${exactHtml(x)}</span></li>`).join('')}</ul>`
    : `<p class="dim-note">${needsDateCheck(d) ? '마감일 확인이 필요합니다. 아래 원문을 확인하세요.' : '공개된 남은 마감이 없습니다.'}</p>`}</section>`;
}

function detailHtml(d) {
  const st = statusOf(d), dd = ddays(d);
  let badge = `<span class="badge ${st}">${STATUS_LABEL[st]}</span>`;
  if (st === "upcoming" && dd !== null) badge += ` <span class="dday">D-${dd}</span>`;
  if (st === "ongoing") badge += ` <span class="dday now">NOW</span>`;
  if (isIntlInKorea(d)) badge += ` <span class="krflag">🇰🇷 한국 개최</span>`;

  const ml = mapLink(d.location);
  const locHtml = ml
    ? dataLink(ml, `${esc(d.location)} <span class="mappin">${ConfcalIcon("map-pin")}</span>`, 'class="maplink"')
    : esc(d.location || '미정');
  const rs = regStatus(d);
  const regChip = rs ? ` <span class="reg-chip ${rs.state}">${rs.label}</span>` : '';

  // 키노트
  const kn = (d.keynotes || []).filter(k => k && k.name);
  const knHtml = kn.length
    ? `<ul class="kn-list">${kn.map(k => `
        <li><span class="kn-name">${esc(k.name)}</span>${k.affiliation ? `<span class="kn-aff">${esc(k.affiliation)}</span>` : ''}${k.topic ? `<span class="kn-topic">“${esc(k.topic)}”</span>` : ''}</li>`).join('')}</ul>`
    : `<p class="dim-note">${esc(d.keynotesNote || '키노트 연사 미발표 (공개 예정)')}</p>`;

  // 프로그램
  const prog = d.program || [];
  const progHtml = prog.length
    ? `<ul class="prog-list">${prog.map(p => `<li>${esc(p)}</li>`).join('')}</ul>`
    : `<p class="dim-note">프로그램 구성 정보 준비 중 — 공식 페이지 참고.</p>`;

  // 논문 등록(제출) 절차
  const pp = d.paperProcess || [];
  const ppHtml = pp.length
    ? `<ol class="pp-list">${pp.map(p => `<li>${esc(p)}</li>`).join('')}</ol>`
    : `<p class="dim-note">논문 등록 절차 상세 미정 — 등록/마감 요약: ${registrationSummary(d, esc)}</p>`;

  const site = d.website
    ? dataLink(d.website, safeUrl(d.website) ? "공식 웹페이지 ↗" : esc(d.website), 'class="site"') : '';
  const srcHtml = (d.sources || []).length
    ? `<p class="src">출처: ${d.sources.map(s => dataLink(s, esc(shortUrl(s)))).join(', ')}</p>` : '';

  // 향후 개최 (공식 확정/잠정된 차기 에디션)
  const fut = (d.future || []).filter(f => f && f.year);
  const futHtml = fut.length
    ? `<ul class="fut-list">${fut.map(f => `
        <li><span class="fut-year">${esc(String(f.year))}</span><span class="fut-loc">${esc(f.location)}</span>${f.dates ? `<span class="fut-dates">${esc(f.dates)}</span>` : ''}${f.confidence === 'tentative' ? ` <span class="fut-tent">잠정</span>` : ''}${f.source ? ` ${dataLink(f.source, safeUrl(f.source) ? "↗" : esc(f.source), 'class="fut-src" title="출처 ↗"')}` : ''}</li>`).join('')}</ul>`
    : '';
  const futSec = fut.length
    ? `<section class="m-sec"><h3>${ConfcalIcon("calendar")} 향후 개최 (예정)</h3>${futHtml}</section>` : '';

  return `
    <div class="m-top">
      <h2>${esc(d.acronym)}${d._edition ? ' ' + d._edition : ''}</h2>
      <div class="m-badges">${badge}${d._tentative ? ' <span class="fut-tent">잠정</span>' : ''}</div>
    </div>
    <p class="m-full">${esc(d.fullname || '')}</p>
    ${remainingDeadlines(d)}
    <dl class="m-fields">
      <dt>분류</dt><dd><span class="cat-chip">${esc(d.category)}</span></dd>
      ${excellentDetail(d)}
      <dt>분야 태그</dt><dd class="ag-tags m-tags">${keywordChips(d)}</dd>
      <dt>평판</dt><dd class="m-reputation">${reputationChip(d)}
        ${d.csrankings || d.scholarTop20 ? `<span class="rep-signals">${[d.csrankings && 'CSRankings 집계 학회', d.scholarTop20 && `Google Scholar ${d.scholarTop20} 상위 20`].filter(Boolean).map(esc).join(' · ')}</span>` : ''}
        ${d.repAsOf ? `<span class="rep-asof">확인 ${esc(d.repAsOf)}</span>` : ''}
        ${(d.repSources || []).length ? `<span class="rep-sources">${d.repSources.map((url, i) => dataLink(url, `지표 출처 ${i + 1}`)).join(' · ')}</span>` : ''}
      </dd>
      <dt>기간</dt><dd class="when">${esc(d.dates || '미정')}</dd>
      <dt>장소</dt><dd>${locHtml}</dd>
      <dt>사전등록</dt><dd class="reg">${registrationSummary(d, esc)}${regChip}</dd>
      ${deadlineRows(d)}
    </dl>
    ${d.notes ? `<p class="notes">${esc(d.notes)}</p>` : ''}

    <section class="m-sec"><h3>${ConfcalIcon("file-text")} 논문 등록 절차</h3>${ppHtml}</section>
    ${futSec}
    <section class="m-sec"><h3>${ConfcalIcon("mic")} 키노트 · 초청 연사</h3>${knHtml}</section>
    <section class="m-sec"><h3>${ConfcalIcon("calendar-days")} 프로그램 구성</h3>${progHtml}</section>

    <div class="m-foot">${site}${srcHtml}</div>`;
}
function shortUrl(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } }

// 키보드 사용자는 포커스가 곧 위치다. 열 때 패널로 옮기고, 열린 동안 Tab 을 패널 안에 가두고,
// 닫으면 연 자리(행·마감 항목)로 돌려준다 — 안 그러면 Tab 이 가려진 배경 링크를 돌아다닌다.
let modalOpener = null, modalOpenerRow = null;
let modalBackground = [];
function openModal(d, addToHistory = true) {
  modalOpener = document.activeElement;
  const row = modalOpener.closest?.('.cf-row, .ag-row');
  modalOpenerRow = row && (row.matches('.cf-row') ? `.cf-row[data-idx="${row.dataset.idx}"] .cf-name` : `.ag-row[data-row="${row.dataset.row}"] .ag-detail`);
  modalBody.innerHTML = detailHtml(d);
  modalBody.className = 'cat-' + catSlug(d.category);  // 분류 색상 테마 적용
  modal.setAttribute('aria-label', `${d.acronym}${d._edition ? ' ' + d._edition : ''} 상세`);
  modal.hidden = false;
  modal.querySelector('.modal-panel').scrollTop = 0;
  modalBackground = [...document.body.children].filter(el => el !== modal && !el.inert);
  modalBackground.forEach(el => { el.inert = true; });
  document.body.style.overflow = 'hidden';
  if (addToHistory) pushRoute({view, conf: d.acronym, year: d._edition}, {detail: true});
  // 다음 프레임에 옮긴다 — Space 로 연 경우 keyup 이 닫기 버튼을 눌러 곧바로 닫는 브라우저가 있다
  requestAnimationFrame(() => { if (!modal.hidden) modal.querySelector('.modal-x').focus(); });
}
function hideModal() {
  modal.hidden = true;
  modalBackground.forEach(el => { el.inert = false; });
  modalBackground = [];
  document.body.style.overflow = '';
  // 열린 동안 목록이 다시 그려졌으면 같은 학회의 새 줄로 돌아간다.
  const back = modalOpener?.isConnected ? modalOpener : modalOpenerRow && document.querySelector(modalOpenerRow);
  back?.focus({preventScroll: true});
  modalOpener = null;
}
function closeModal() { hideModal(); leaveDetailRoute(); }
function trapTab(e) {
  const f = [...modal.querySelectorAll('a[href], button')].filter(el => el.offsetParent !== null);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  else if (!modal.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
}
// closest — 닫기 버튼 한가운데를 누르면 target 은 버튼이 아니라 안쪽 SVG 라서 닫히지 않았다.
modal.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeModal(); });
document.addEventListener('keydown', e => {
  if (modal.hidden) return;
  if (e.key === 'Escape') closeModal();
  else if (e.key === 'Tab') trapTab(e);
});

// ── 이벤트 ──────────────────────────────────────────────
catBox.addEventListener('change', () => { activeCat = catBox.value || null; filtersChanged(); });
fieldEl.addEventListener('change', () => { activeKeywords = fieldEl.value ? [fieldEl.value] : []; filtersChanged(); });
const filterDoor = document.querySelector('#filters > summary');
fieldChipsEl.addEventListener('click', e => {
  const b = e.target.closest('[data-drop-field]');
  if (b) selectTag(b.dataset.dropField, true, () => fieldChipsEl.firstElementChild || filterDoor);
});
tagBox.addEventListener('click', e => {
  const b = e.target.closest('[data-tag]'); if (!b) return;
  selectTag(b.dataset.tag);
});
function applyItemTag(e) {
  const chip = e.target.closest('[data-filter-tag], [data-filter-tier]');
  if (!chip) return false;
  if (!modal.hidden) closeModal();
  // 고른 조건이 보이는 자리로 간다 — 분야는 제목 옆 칩, 등급은 필터 입구.
  const field = chip.dataset.filterTag;
  selectTag(field || chip.dataset.filterTier, false, () => [...fieldChipsEl.children].find(b => b.dataset.dropField === field) || filterDoor);
  return true;
}
modalBody.addEventListener('click', applyItemTag);

// 아젠다 행 → 상세 모달 (행 내부 링크 클릭은 그대로 둠)
function rowToModal(e) {
  if (e.target.closest('a') || e.target.closest('[data-filter-tag], [data-filter-tier]')) return;
  const el = e.target.closest('[data-idx]'); if (!el) return;
  const d = el.dataset.row !== undefined ? ROWS[+el.dataset.row] : DATA[+el.dataset.idx];
  if (d) {
    const opener = el.querySelector('.ag-detail, .cf-name');
    if (opener) opener.focus({preventScroll:true});
    openModal(d);
  }
}
agendaEl.addEventListener('click', e => {
  if (applyItemTag(e)) return;
  if (e.target.closest('[data-reveal]')) { revealHidden(); return; }
  if (recoverClick(e)) return;
  rowToModal(e);
});
// 빈 결과의 복구 버튼 — 지금 결과를 0으로 만든 숨김 토글만 끈다. 나머지 필터는 그대로다.
function revealHidden() {
  const { hidden } = getFiltered();
  if (hidden.past.size) hidePastEl.checked = false;
  if (hidden.tbd.size) hideTbdEl.checked = false;
  saveFilters(); render();
  const first = agendaEl.querySelector('.ag-detail');
  if (first) first.focus();
}
agendaEl.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset && e.target.dataset.idx !== undefined) {
    e.preventDefault(); rowToModal(e);
  }
});
listEl.addEventListener('click', deadlineClick);
pastListEl.addEventListener('click', deadlineClick);
pastEl.addEventListener('toggle', () => { if (!pastEl.open || !pastListEl.childElementCount) render(); });

search.addEventListener('input', filtersChanged);
[hidePastEl, hideTbdEl, tierOnlyEl].forEach(el => el.addEventListener('change', filtersChanged));

// ── 보기와 주소 ─────────────────────────────────────────
// 마감순(주소 없음) · #events 개최 일정 · #usage 쓰는 법 · conf=<약칭>[&year=<판>] 상세.
// 뒤로 가면 검색어·펼친 줄 수·스크롤 자리까지 떠난 그대로 돌아온다.
let view = 'list';
let lastSchedule = 'list';
let closingDetail = false, queuedRoute = null;
history.scrollRestoration = 'manual';

function readRoute() {
  const parts = location.hash.slice(1).split('&');
  const value = key => {
    const part = parts.find(p => p.startsWith(key + '='));
    try { return part ? decodeURIComponent(part.slice(key.length + 1)) : null; } catch (_) { return ''; }
  };
  // 쓰는 법 안의 앵커(#as-…)는 쓰는 법에 머문다.
  return {view: parts.includes('usage') || /^as-/.test(parts[0]) ? 'usage' : parts.includes('events') ? 'events' : 'list', conf: value('conf'), year: value('year')};
}
function routeUrl({view, conf, year}) {
  const hash = [view !== 'list' && view, conf && 'conf=' + encodeURIComponent(conf), conf && year && 'year=' + year].filter(Boolean).join('&');
  return location.pathname + location.search + (hash ? '#' + hash : '');
}
const currentFilters = () => ({category: activeCat, tiers: activeTiers, keywords: activeKeywords, hidePast: hidePastEl.checked, hideTbd: hideTbdEl.checked, tierOnly: tierOnlyEl.checked});
function snapshot() { return {...history.state, y: scrollY, filters: currentFilters(), q: search.value, listShown, pastShown, pastOpen: pastEl.open}; }
function rememberPlace() { if (!closingDetail) history.replaceState(snapshot(), ''); }
function pushRoute(route, state = {}) {
  if (closingDetail) { queuedRoute = [route, state]; return; }   // 앞 상세를 닫는 뒤로 가기가 끝난 뒤에 넣는다
  rememberPlace();
  history.pushState({...snapshot(), detail: false, ...state}, '', routeUrl(route));
}
function leaveDetailRoute() {
  if (queuedRoute) { queuedRoute = null; return; }
  if (closingDetail || !readRoute().conf) return;
  if (history.state?.detail) { closingDetail = true; history.back(); }
  else history.replaceState(history.state, '', routeUrl({view}));
}
function showView(next) {
  view = next;
  if (view !== 'usage') lastSchedule = view;
  for (const [id, on] of [['schedule-panel', view !== 'usage'], ['usage-panel', view === 'usage'], ['deadline-view', view === 'list'], ['events-view', view === 'events'], ['legend', view === 'events']])
    document.getElementById(id).hidden = !on;
  document.querySelector('.footer-status').hidden = view === 'usage';
  document.getElementById('list-title').textContent = view === 'events' ? '개최 일정' : '다가오는 마감';
  for (const [id, on] of [['schedule-tab', view !== 'usage'], ['usage-tab', view === 'usage']]) {
    const tab = document.getElementById(id);
    tab.setAttribute('aria-selected', String(on)); tab.tabIndex = on ? 0 : -1;
  }
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
  if (view === 'usage') document.dispatchEvent(new Event('confcal:usage')); else render();
}
function goView(next) {
  if (next === view) return;
  pushRoute({view: next});
  noticeEl.hidden = true;
  showView(next);
  scrollTo(0, 0);
}
function applyRoute(returning = false) {
  const route = readRoute(), state = history.state;
  if (state && 'q' in state) {
    search.value = state.q; ({listShown, pastShown} = state); pastEl.open = state.pastOpen;
    // 처음 여는 쪽은 저장된 필터를, 되돌아온 자리는 떠날 때의 필터를 쓴다.
    if (returning && state.filters) { useFilters(state.filters); catBox.value = activeCat || ''; saveFilters(); }
  }
  noticeEl.hidden = true;
  showView(route.view);
  if (state && 'y' in state) scrollTo(0, state.y);
  if (route.conf === null || !DATA_LOADED) return;
  const found = ROWS.find(d => d.acronym === route.conf && (route.year ? String(d._edition) === route.year : !d._edition));
  if (found) { openModal(found, false); return; }
  noticeEl.textContent = '이 주소의 학회를 찾지 못했습니다. 아래 목록에서 학회를 골라 주세요.';
  noticeEl.hidden = false;
}
document.querySelector('.view-switch').addEventListener('click', e => {
  const b = e.target.closest('[data-view]');
  if (b) goView(b.dataset.view);
});
addEventListener('popstate', () => {
  if (closingDetail) {
    closingDetail = false;
    if (queuedRoute) { const route = queuedRoute; queuedRoute = null; pushRoute(...route); }
    return;
  }
  const wasOpen = !modal.hidden, route = readRoute();
  if (wasOpen) hideModal();
  if (wasOpen && route.conf === null && route.view === view) return;   // 상세만 닫으면 뒤의 목록은 그대로다
  applyRoute(true);
});
addEventListener('pagehide', rememberPlace);
// 새로고침은 pagehide 때 적은 자리를 버리므로, 움직임이나 조건이 멎을 때마다 적어 둔다.
let placeTimer = 0;
function rememberSoon() { clearTimeout(placeTimer); placeTimer = setTimeout(rememberPlace, 150); }
for (const type of ['scroll', 'input', 'change', 'click', 'toggle']) document.addEventListener(type, rememberSoon, {capture: true, passive: true});

// 밤을 넘겨 열어 둔 화면이 어제의 D-day 를 말하지 않게 한다.
document.addEventListener('visibilitychange', () => {
  const now = new Date();
  if (document.hidden || ymd(now) === ymd(TODAY)) return;
  TODAY.setTime(now.setHours(0, 0, 0, 0));
  todayEl.textContent = ymd(TODAY);
  if (view !== 'usage') render();
});


// ── 월별 개최 분포 (chart 레이어 = chart-js 4.5.1) ──────────
// 값은 전부 현재 필터 결과에서 나온다 — 페이지 밖 데이터를 가져오지 않는다는
// static-derived-doc 의 "No transport record" 규약 그대로. 색은 팔레트 레이어가
// 화면과 같은 open-color 토큰을 넘겨주므로 범례와 행 색이 항상 일치한다.
let monthChart = null;
let chartLoading = false;
function loadMonthChart() {
  if (chartLoading) return;
  chartLoading = true;
  figureEl.querySelector('.figure-note').textContent = '월별 분포 준비 중…';
  const script = document.createElement('script');
  script.src = 'vendor/chart-js/4.5.1/chart.umd.js';
  script.addEventListener('load', () => renderMonthChart(getFiltered().rows));
  script.addEventListener('error', () => {
    chartLoading = false;
    script.remove();
    figureEl.querySelector('.figure-note').textContent = '분포를 불러오지 못했습니다. 다시 펼치면 재시도합니다.';
  });
  document.head.append(script);
}
function renderMonthChart(rows) {
  if (view !== 'events') return;
  const dated = rows.filter(hasDatedSchedule);
  if (!dated.length) { figureEl.hidden = true; return; }
  figureEl.hidden = false;
  if (!figureEl.open) return;
  if (typeof Chart === 'undefined') { loadMonthChart(); return; }

  // 창(窓)은 **오늘부터 12개월**로 고정한다. 향후 개최판을 행으로 펴면서 표는 2029년까지
  // 뻗지만, 그 전체를 막대로 세우면 34개월 중 대부분이 0인 축이 되어 "언제 몰려 있나"라는
  // 이 그림의 유일한 질문을 오히려 가린다. 먼 미래는 표가 답한다.
  // 빈 달은 그대로 그린다 — 간격을 압축하면 밀집도가 왜곡된다.
  const keys = [];
  const from = new Date(TODAY.getFullYear(), TODAY.getMonth(), 1);
  for (let i = 0; i < 12; i++) {
    const m = new Date(from.getFullYear(), from.getMonth() + i, 1);
    keys.push(`${m.getFullYear()}.${m.getMonth() + 1}`);
  }
  const inWindow = new Set(keys);

  const counts = {};                    // key → category → n
  let outside = 0;
  dated.forEach(d => {
    const s = parse(d.start), k = `${s.getFullYear()}.${s.getMonth() + 1}`;
    if (!inWindow.has(k)) { outside++; return; }   // 창 밖은 세지 않는다(표가 갖는다)
    const bucket = counts[k] || (counts[k] = {});
    bucket[d.category] = (bucket[d.category] || 0) + 1;
  });
  // 창 밖으로 밀린 개수를 캡션이 말한다 — 그림이 조용히 일부만 보여주면 안 된다.
  const noteEl = figureEl.querySelector('.figure-note');
  if (noteEl) {
    noteEl.textContent = `현재 필터 기준 · 향후 12개월 · 분류별 누적 · 막대를 누르면 그 달로`
      + (outside ? ` · 창 밖 ${outside}건은 표에` : '');
  }

  const inks = CATS.map(c => ConfcalPalette.token(`--c-${catSlug(c)}`) || undefined);
  const datasets = CATS.map((c, i) => ({
    label: c,
    data: keys.map(k => (counts[k] && counts[k][c]) || 0),
    backgroundColor: inks[i],
    borderWidth: 0,
    borderRadius: 2
  }));

  const grid = ConfcalPalette.token('--hairline');
  const ink = ConfcalPalette.token('--ink-subtle');
  const labels = keys.map(k => {
    const [y, m] = k.split('.');
    return m === '1' ? `${y}.1월` : `${MONTH_KR[+m - 1]}`;
  });

  if (monthChart) { monthChart.destroy(); monthChart = null; }
  monthChart = new Chart(document.getElementById('monthChart'), {
    type: 'bar',
    data: { labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false,
      animation: false,
      onClick: (_evt, els) => {
        if (!els.length) return;
        const target = document.getElementById('m-' + keys[els[0].index]);
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      },
      scales: {
        x: { stacked: true, grid: { display: false }, ticks: { color: ink, font: { size: 10 } } },
        y: { stacked: true, beginAtZero: true, grid: { color: grid },
             ticks: { color: ink, precision: 0, font: { size: 10 } } }
      },
      plugins: {
        legend: { labels: { color: ink, boxWidth: 10, boxHeight: 10, font: { size: 11 } } },
        tooltip: {
          backgroundColor: ConfcalPalette.token('--panel'),
          titleColor: ConfcalPalette.token('--ink'),
          bodyColor: ConfcalPalette.token('--ink'),
          borderColor: grid, borderWidth: 1,
          callbacks: { title: items => keys[items[0].dataIndex].replace('.', '년 ') + '월' }
        }
      }
    }
  });
}

// 정적 마크업의 [data-icon] 자리를 인라인 SVG 로 채운다 — index.html 에 SVG 를
// 붙여넣지 않고도 같은 아이콘 소스 하나를 쓰기 위해서다.
document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = ConfcalIcon(el.dataset.icon); });

showSearchMode(SEARCH.mode, SEARCH.note);
restoreFilters();
renderCategoryOptions();
todayEl.textContent = ymd(TODAY);
applyRoute();

// CSS updates the DOM automatically; the canvas needs its colours read again.
new MutationObserver(() => renderMonthChart(getFiltered().rows)).observe(document.documentElement, {
  attributes: true, attributeFilter: ['data-theme', 'data-theme-pref']
});
const themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
const refreshChartTheme = () => renderMonthChart(getFiltered().rows);
if (themeMedia.addEventListener) themeMedia.addEventListener('change', refreshChartTheme);
else if (themeMedia.addListener) themeMedia.addListener(refreshChartTheme);

// 분포를 처음 펼칠 때만 로컬 Chart.js 핀을 읽는다. 핵심 마감·개최 표시와 경쟁하지 않는다.
figureEl.addEventListener('toggle', () => { if (figureEl.open) renderMonthChart(getFiltered().rows); });
