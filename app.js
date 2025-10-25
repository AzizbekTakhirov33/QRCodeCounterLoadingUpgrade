/* ===================== app.js ===================== */

/*
  Важное:
  - Теперь базы list-data.js нет.
  - Мы собираем базу из txt-файлов через input[type=file].
  - Мы сохраняем эту базу (массив уникальных кодов) в localStorage как allBaseCodes.
  - missingSet = allBaseCodes - уже отсканированное.
*/

const STORAGE_KEY = 'qr_app_state_v5'; // новая версия
const DUP_SOUND_PATH = 'static/beep_sound.mp3';

const GS = '\x1D';
const FIXED_PREFIX = '0104780069000147';

const SHEET_LIMIT  = 126;
const PALLET_LIMIT = 630;

/* Основное состояние */
let allBaseCodes   = new Set();    // вся база из файлов
let missingSet     = new Set();    // те, что ещё не пробиты
let scannedMap     = new Map();    // code -> count
let duplicateTotal = 0;

/* Счётчик блоков */
let blockSize  = 6;
let baseCount  = 0;
let cycleStart = 1; // не храним
let swapBig    = false;

/* учёт листов / поддонов */
let sheetCount        = 0;
let palletCount       = 0;
let fullSheetsTotal   = 0;
let fullPalletsTotal  = 0;

/* DOM */
const fileInput        = document.getElementById('fileInput');
const loadFilesBtn     = document.getElementById('loadFilesBtn');
const fileLoadInfo     = document.getElementById('fileLoadInfo');
const fileLoadErrors   = document.getElementById('fileLoadErrors');

const bulkTA           = document.getElementById('bulkTextarea');
const bulkAdd          = document.getElementById('bulkAdd');
const exportBtn        = document.getElementById('exportRemaining');
const exportScanned    = document.getElementById('exportScanned');
const resetBtn         = document.getElementById('resetAll');

const uploadInfo       = document.getElementById('uploadInfo');
const uploadErrors     = document.getElementById('uploadErrors');

const inputEl          = document.getElementById('inputData');
const scanBtn          = document.getElementById('scanButton');

const remainingListEl  = document.getElementById('remainingList');
const scannedListEl    = document.getElementById('scannedList');
const duplicatesListEl = document.getElementById('duplicatesList');

const remainingCountEl = document.getElementById('remainingCount');
const scannedCountEl   = document.getElementById('scannedCount');
const duplicateCountEl = document.getElementById('duplicateCount');

/* счётчик блоков DOM */
const baselineInput      = document.getElementById('baselineInput');
const baselineSetCurrent = document.getElementById('baselineSetCurrent');
const cycleStartInput    = document.getElementById('cycleStartInput');
const swapOrderBtn       = document.getElementById('swapOrderBtn');

const bigNowEl    = document.getElementById('bigNow');
const bigTargetEl = document.getElementById('bigTarget');
const cycleSeqEl  = document.getElementById('cycleSeq');
const blockVisual = document.getElementById('blockVisual');

/* Лист / Поддон DOM */
const sheetNowEl    = document.getElementById('sheetNow');
const palletNowEl   = document.getElementById('palletNow');
const sheetTotalEl  = document.getElementById('sheetTotal');
const palletTotalEl = document.getElementById('palletTotal');

/* пагинация оставшихся */
const REM_CHUNK = 500;
let remSorted = [];
let remRendered = 0;
let remMoreBtn = null;

/* ===================== Утилиты парсинга ===================== */
function cleanKeepGS(text){
  if(!text) return '';
  return String(text).replace(/[^\x1D\x20-\x7E]/g,'');
}
function isValidWithGS(s){
  return /^\d{16}\x1D.+\x1D.+$/.test(s);
}
function cutUntilNextPrefix(s, fromIdx){
  const next = s.indexOf(FIXED_PREFIX, fromIdx);
  return next===-1 ? s.slice(fromIdx) : s.slice(fromIdx, next);
}
function tryReconstructNoGS(line){
  const s = cleanKeepGS(line);
  const p0 = s.indexOf(FIXED_PREFIX); if (p0===-1) return null;
  const p215 = s.indexOf('215', p0+16); if (p215===-1) return null;
  const p93  = s.indexOf('93',  p215+3); if (p93 ===-1) return null;

  const part1 = s.slice(p0, p0+16);
  const part2 = s.slice(p215, p93);
  const part3 = cutUntilNextPrefix(s, p93).trim();
  const candidate = `${part1}${GS}${part2}${GS}${part3}`;
  return isValidWithGS(candidate) ? candidate : null;
}
function parseSmart(raw){
  if (!raw) return [];
  let text = cleanKeepGS(raw).replace(/\r\n?/g, '\n');

  const results = [];
  const bad = [];

  if (text.includes('\n')) {
    const lines = text.split('\n');
    for (let i=0;i<lines.length;i++){
      const ln = lines[i].trim();
      if (!ln) continue;

      if (ln.includes(GS)) {
        const s = cleanKeepGS(ln);
        if (isValidWithGS(s)) {
          results.push(s);
        } else {
          const fixed = tryReconstructNoGS(s);
          if (fixed) results.push(fixed);
          else bad.push({ line: i+1, sample: ln.slice(0,120) });
        }
        continue;
      }

      const fixed = tryReconstructNoGS(ln);
      if (fixed) results.push(fixed);
      else bad.push({ line: i+1, sample: ln.slice(0,120) });
    }
  } else {
    const reWithGS = new RegExp(
      '(0104780069000147)\\x1D([^\\x1D\\n]+)\\x1D(.+?)(?=0104780069000147|\\x1D|\\n|$)',
      'g'
    );
    let m;
    while ((m = reWithGS.exec(text)) !== null) {
      results.push(`${m[1]}${GS}${m[2]}${GS}${m[3]}`);
    }

    if (results.length === 0) {
      const reNoGS = new RegExp(
        '(0104780069000147)(215[^\\n]{1,80}?)(93[^\\n]{1,80}?)(?=0104780069000147|$)',
        'g'
      );
      while ((m = reNoGS.exec(text)) !== null) {
        results.push(`${m[1]}${GS}${m[2]}${GS}${m[3]}`);
      }
    }
  }

  if (bad.length) {
    console.warn('[parseSmart] Нераспознано строк:', bad.length, bad.slice(0,10));
  }

  return results;
}

/* ===================== Работа с UI списками ===================== */
function ensureMoreBtn() {
  if (remMoreBtn) return;
  remMoreBtn = document.createElement('button');
  remMoreBtn.textContent = 'Показать ещё';
  remMoreBtn.className = 'secondary';
  remMoreBtn.style.margin = '10px auto';
  remMoreBtn.style.display = 'none';
  remMoreBtn.onclick = () => renderRemainingAppend();
  remainingListEl.parentElement.appendChild(remMoreBtn);
}

function renderRemainingReset() {
  remSorted = Array.from(missingSet).sort();
  remRendered = 0;
  remainingListEl.innerHTML = '';
  ensureMoreBtn();
  renderRemainingAppend();
  remainingCountEl.textContent = `Оставшиеся QR-коды: ${missingSet.size}`;
}

function renderRemainingAppend() {
  const start = remRendered;
  const end = Math.min(remRendered + REM_CHUNK, remSorted.length);
  if (start >= end) {
    if (remMoreBtn) remMoreBtn.style.display = 'none';
    return;
  }

  const frag = document.createDocumentFragment();
  for (let i = start; i < end; i++) {
    const c = remSorted[i];
    const li = document.createElement('li');
    li.textContent = c;
    li.dataset.code = c;
    frag.appendChild(li);
  }
  remainingListEl.appendChild(frag);

  remRendered = end;
  if (remMoreBtn) {
    remMoreBtn.style.display = (remRendered < remSorted.length) ? 'inline-block' : 'none';
  }
}

function addScannedToUI(code){
  const li = document.createElement('li');
  li.textContent = code;
  scannedListEl.appendChild(li);
  scannedCountEl.textContent = `Отсканированные QR-коды: ${scannedMap.size}`;
  updateBlockCounter();
}

function addDuplicateToUI(code){
  const existing = Array.from(duplicatesListEl.children)
    .find(i => i.dataset.code === code);

  if (existing) {
    const cnt = parseInt(existing.dataset.duplicates || '1', 10) + 1;
    existing.dataset.duplicates = String(cnt);
    existing.textContent = `${code} (Дубликаты: ${cnt})`;
  } else {
    const li = document.createElement('li');
    li.dataset.code = code;
    li.dataset.duplicates = '1';
    li.textContent = `${code} (Дубликаты: 1)`;
    duplicatesListEl.appendChild(li);
  }

  duplicateTotal += 1;
  duplicateCountEl.textContent = `Дубликаты QR-кодов: ${duplicateTotal}`;
}

/* ===================== Лист / Поддон ===================== */
function updatePalletUI() {
  if (sheetNowEl)    sheetNowEl.textContent    = String(sheetCount);
  if (palletNowEl)   palletNowEl.textContent   = String(palletCount);
  if (sheetTotalEl)  sheetTotalEl.textContent  = String(fullSheetsTotal);
  if (palletTotalEl) palletTotalEl.textContent = String(fullPalletsTotal);
}

function bumpPalletCounters() {
  sheetCount  += 1;
  palletCount += 1;

  if (sheetCount >= SHEET_LIMIT) {
    sheetCount = 0;
    fullSheetsTotal += 1;
  }
  if (palletCount >= PALLET_LIMIT) {
    palletCount = 0;
    fullPalletsTotal += 1;
  }
  updatePalletUI();
}

/* ===================== Звук на дубль ===================== */
function playDuplicate(){
  if (!DUP_SOUND_PATH) return;
  new Audio(DUP_SOUND_PATH).play().catch(()=>{});
}

/* ===================== LocalStorage ===================== */
/*
  В LS мы храним ВСЁ нужное для восстановления сессии:
   - вся база allBaseCodes (как массив)
   - scannedMap
   - прогресс лист/поддон
   - блоки
*/
function saveState(){
  const payload = {
    allBaseCodes: Array.from(allBaseCodes.values()),
    scanned: Array.from(scannedMap.entries()),
    duplicateTotal,
    blockSize,
    baseCount,
    swapBig,
    sheetCount,
    palletCount,
    fullSheetsTotal,
    fullPalletsTotal
  };

  clearTimeout(saveState._t);
  saveState._t = setTimeout(()=>{
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  },150);
}

function loadState(){
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return false;

  try {
    const d = JSON.parse(raw);

    allBaseCodes = new Set(Array.isArray(d.allBaseCodes) ? d.allBaseCodes : []);
    scannedMap   = new Map(Array.isArray(d.scanned) ? d.scanned : []);

    duplicateTotal = Number.isFinite(d.duplicateTotal) ? d.duplicateTotal : 0;

    if (Number.isFinite(d.blockSize) && d.blockSize > 0) blockSize = d.blockSize;
    if (Number.isFinite(d.baseCount) && d.baseCount >= 0) baseCount = d.baseCount;
    swapBig = !!d.swapBig;

    sheetCount        = Number.isFinite(d.sheetCount)        ? d.sheetCount        : 0;
    palletCount       = Number.isFinite(d.palletCount)       ? d.palletCount       : 0;
    fullSheetsTotal   = Number.isFinite(d.fullSheetsTotal)   ? d.fullSheetsTotal   : 0;
    fullPalletsTotal  = Number.isFinite(d.fullPalletsTotal)  ? d.fullPalletsTotal  : 0;

    return true;
  } catch {
    return false;
  }
}

/* ===================== База из файлов ===================== */
async function readSelectedFilesAndBuildBase() {
  fileLoadInfo.textContent = '';
  fileLoadErrors.textContent = '';

  if (!fileInput.files || fileInput.files.length === 0) {
    fileLoadErrors.textContent = 'Файлы не выбраны.';
    return;
  }

  // читаем все файлы .txt, парсим, собираем все QR
  let combined = [];
  for (const f of fileInput.files) {
    try {
      const text = await f.text();
      const parsed = parseSmart(text);
      combined.push(...parsed);
    } catch (e) {
      console.warn('Ошибка чтения файла', f.name, e);
      fileLoadErrors.textContent += `Проблема с файлом ${f.name}; `;
    }
  }

  // уникальные значения
  const unique = Array.from(new Set(combined));

  // allBaseCodes = вся база
  allBaseCodes = new Set(unique);

  // missingSet = вся база минус уже отсканированные
  const newMissing = new Set(unique);
  for (const [code] of scannedMap) {
    newMissing.delete(code);
  }
  missingSet = newMissing;

  // перерисовать списки
  renderRemainingReset();
  scannedListEl.innerHTML = '';
  for (const [code] of scannedMap) {
    addScannedToUI(code);
  }

  duplicateCountEl.textContent = `Дубликаты QR-кодов: ${duplicateTotal}`;
  scannedCountEl.textContent   = `Отсканированные QR-коды: ${scannedMap.size}`;
  remainingCountEl.textContent = `Оставшиеся QR-коды: ${missingSet.size}`;

  fileLoadInfo.textContent = `Загружено файлов: ${fileInput.files.length}. Уникальных QR в базе: ${allBaseCodes.size}.`;

  uploadInfo.textContent = `База обновлена. Уникальных QR сейчас: ${missingSet.size}`;

  saveState();
}

/* ===================== Сканирование (одиночное) ===================== */
function normalizeInputCode(codeRaw){
  const s = cleanKeepGS((codeRaw || '').trim());
  if (!s) return '';
  if (s.includes(GS) && isValidWithGS(s)) return s;
  const fixed = tryReconstructNoGS(s);
  return fixed || s;
}

function processScan(codeRaw){
  const qr = normalizeInputCode(codeRaw);
  if (!qr) { alert('Введите QR-код.'); return; }

  // если база ещё не загружена (allBaseCodes пустой) — мы не знаем, можно ли этот код считать валидным
  if (allBaseCodes.size === 0) {
    alert('Сначала загрузите базу QR-кодов (.txt файлы).');
    return;
  }

  if (scannedMap.has(qr)) {
    // повторный
    scannedMap.set(qr, scannedMap.get(qr) + 1);
    addDuplicateToUI(qr);
    playDuplicate();
    saveState();
    return;
  }

  if (missingSet.has(qr)) {
    // новый валидный код из базы
    scannedMap.set(qr, 1);
    missingSet.delete(qr);
    addScannedToUI(qr);

    bumpPalletCounters(); // учёт листов/поддонов

    // убрать из видимого списка "Оставшиеся", если есть
    const li = Array.from(remainingListEl.children)
      .find(x => x.dataset && x.dataset.code === qr);
    if (li) li.remove();

    remainingCountEl.textContent = `Оставшиеся QR-коды: ${missingSet.size}`;
    renderRemainingReset(); // перерисовать постраничный список
    saveState();
    return;
  }

  // не найден в missingSet.
  // Если код вообще не в базе — считаем "лишний", тоже как дубль.
  addDuplicateToUI(qr);
  playDuplicate();
  saveState();
}

/* ===================== Пакетный ввод ("Уже пробитые") ===================== */
bulkAdd.addEventListener('click', () => {
  const raw = bulkTA.value || '';
  if (!raw.trim()) { alert('Поле пустое.'); return; }

  if (allBaseCodes.size === 0) {
    alert('Сначала загрузите базу QR-кодов (.txt файлы).');
    return;
  }

  const codes = parseSmart(raw);
  if (!codes.length) { alert('Коды не распознаны.'); return; }

  let ok = 0;
  let missOrDup = 0;

  for (const code of codes) {
    const c = normalizeInputCode(code);

    if (scannedMap.has(c)) {
      // уже есть -> дубликат
      scannedMap.set(c, scannedMap.get(c) + 1);
      addDuplicateToUI(c);
      playDuplicate();
      missOrDup++;
      continue;
    }

    if (missingSet.has(c)) {
      // новый уникальный именно из базы
      scannedMap.set(c, 1);
      missingSet.delete(c);
      addScannedToUI(c);

      bumpPalletCounters();

      ok++;
    } else {
      // код не числится среди ожидаемых
      addDuplicateToUI(c);
      playDuplicate();
      missOrDup++;
    }
  }

  remainingCountEl.textContent = `Оставшиеся QR-коды: ${missingSet.size}`;
  renderRemainingReset();
  scannedCountEl.textContent   = `Отсканированные QR-коды: ${scannedMap.size}`;
  uploadInfo.textContent = `Пакет: отмечено ${ok}, как дубликаты/лишние ${missOrDup}. Уникальных QR сейчас: ${missingSet.size}`;
  saveState();
});

/* ===================== Экспорт TXT ===================== */
function exportTxt(filename, title, lines){
  const header = `${title}: ${lines.length}\n`;
  const body   = lines.join('\n');
  const txt    = header + body + (body.endsWith('\n') ? '' : '\n');

  const blob = new Blob([txt], { type:'text/plain;charset=utf-8' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

exportBtn.addEventListener('click', () => {
  exportTxt(
    'Оставшиеся_QR-коды.txt',
    'Оставшиеся QR-коды',
    Array.from(missingSet).sort()
  );
});

exportScanned.addEventListener('click', () => {
  exportTxt(
    'Отсканированные_QR-коды.txt',
    'Отсканированные QR-коды',
    Array.from(scannedMap.keys()).sort()
  );
});

/* ===================== Сброс ===================== */
resetBtn.addEventListener('click', () => {
  if (!confirm('Точно сбросить всё (включая базу)?')) return;

  localStorage.removeItem(STORAGE_KEY);

  allBaseCodes.clear();
  missingSet.clear();
  scannedMap.clear();
  duplicateTotal = 0;

  blockSize  = 6;
  baseCount  = 0;
  cycleStart = 1;
  swapBig    = false;

  sheetCount        = 0;
  palletCount       = 0;
  fullSheetsTotal   = 0;
  fullPalletsTotal  = 0;

  remainingListEl.innerHTML = '';
  scannedListEl.innerHTML   = '';
  duplicatesListEl.innerHTML = '';

  remainingCountEl.textContent = 'Оставшиеся QR-коды';
  scannedCountEl.textContent   = 'Отсканированные QR-коды';
  duplicateCountEl.textContent = 'Дубликаты QR-кодов';

  uploadInfo.textContent = '';
  uploadErrors.textContent = '';
  fileLoadInfo.textContent = '';
  fileLoadErrors.textContent = '';
  inputEl.value = '';
  bulkTA.value  = '';
  fileInput.value = '';

  applySwapClass();
  syncCounterInputs();
  updateBlockCounter();
  updatePalletUI();
  saveState();
});

/* ===================== Автоскан по вводу ===================== */
let inputTimeout;
inputEl?.addEventListener('input', () => {
  clearTimeout(inputTimeout);
  inputTimeout = setTimeout(() => {
    scanBtn.click();
    inputEl.value = '';
  }, 300);
});

scanBtn?.addEventListener('click', () => {
  const qr = inputEl.value.trim();
  processScan(qr);
  inputEl.value = '';
});

/* ===================== Логика счётчика блоков ===================== */
function syncCounterInputs(){
  if (baselineInput) baselineInput.value = String(baseCount);
  if (cycleStartInput){
    cycleStartInput.min = '1';
    cycleStartInput.max = String(Math.max(1, blockSize));
    cycleStartInput.value = String(cycleStart);
  }
}
function renderCycle(scanned){
  if (!cycleSeqEl) return;
  const n = Math.max(1, blockSize);

  const seq = [];
  for (let i=0;i<n;i++) {
    seq.push(((cycleStart-1+i)%n)+1);
  }

  const doneInBlock = Math.max(0, scanned - baseCount) % n;
  const lastDoneIdx = (doneInBlock + n - 1) % n;

  cycleSeqEl.innerHTML = '';
  seq.forEach((num, idx) => {
    const span = document.createElement('span');
    span.className = 'num';
    if (scanned > baseCount && idx === lastDoneIdx) {
      span.classList.add('active');
    }
    span.textContent = String(num);
    cycleSeqEl.appendChild(span);
  });
}
function applySwapClass(){
  if (!blockVisual) return;
  blockVisual.classList.toggle('swapped', !!swapBig);
}
function updateBigBoxes(){
  const scanned = scannedMap.size;
  const target  = baseCount + blockSize;
  if (bigNowEl)    bigNowEl.textContent    = `Сейчас: ${scanned}`;
  if (bigTargetEl) bigTargetEl.textContent = `Должно: ${target}`;
}
function updateBlockCounter(){
  const scanned = scannedMap.size;
  if (blockSize < 1) blockSize = 1;
  while (scanned >= baseCount + blockSize) {
    baseCount += blockSize;
  }
  updateBigBoxes();
  renderCycle(scanned);
  syncCounterInputs();
  saveState();
}
baselineInput?.addEventListener('change', () => {
  const v = parseInt(baselineInput.value,10);
  baseCount = Number.isFinite(v) && v >= 0 ? v : 0;
  updateBlockCounter();
});
baselineSetCurrent?.addEventListener('click', () => {
  baseCount = scannedMap.size;
  updateBlockCounter();
});
cycleStartInput?.addEventListener('change', () => {
  const v = parseInt(cycleStartInput.value,10);
  const n = Math.max(1, blockSize);
  cycleStart = Number.isFinite(v) ? Math.min(Math.max(1, v), n) : 1;
  updateBlockCounter();
});
swapOrderBtn?.addEventListener('click', () => {
  swapBig = !swapBig;
  applySwapClass();
  saveState();
});

/* ===================== Инициализация ===================== */
(function init(){
  // восстановить состояние из localStorage
  const hadState = loadState();

  // если уже были загружены файлы раньше, значит allBaseCodes не пустой
  // пересчитаем missingSet на всякий
  if (allBaseCodes.size > 0) {
    const tmpMissing = new Set(allBaseCodes);
    for (const [code] of scannedMap) {
      tmpMissing.delete(code);
    }
    missingSet = tmpMissing;
  } else {
    missingSet.clear();
  }

  // отрисовать списки
  remainingListEl.innerHTML = '';
  scannedListEl.innerHTML   = '';
  duplicatesListEl.innerHTML = '';

  renderRemainingReset();
  for (const [code] of scannedMap) {
    addScannedToUI(code);
  }

  duplicateCountEl.textContent = `Дубликаты QR-кодов: ${duplicateTotal}`;
  scannedCountEl.textContent   = `Отсканированные QR-коды: ${scannedMap.size}`;
  remainingCountEl.textContent = `Оставшиеся QR-коды: ${missingSet.size}`;

  uploadInfo.textContent = hadState
    ? `Сессия восстановлена. Уникальных QR сейчас: ${missingSet.size}`
    : `Загрузите .txt файлы, чтобы создать базу QR-кодов`;

  cycleStart = 1;
  applySwapClass();
  syncCounterInputs();
  updateBlockCounter();
  updatePalletUI();
  saveState();
})();

/* ===================== Обраб. кнопки "Загрузить файлы" ===================== */
loadFilesBtn.addEventListener('click', () => {
  readSelectedFilesAndBuildBase();
});
