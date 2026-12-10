// Конфигуратор КП «Система Арт»: каталог из зашифрованного прайса → настройка модели → КП → PDF.
(() => {
  'use strict';

  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* приватный режим */ } },
    del(k) { try { localStorage.removeItem(k); } catch { } },
  };
  const uid = () => Math.random().toString(36).slice(2, 10);
  const today = () => new Date().toISOString().slice(0, 10);
  const fmt = n => n == null || !isFinite(n) ? '—' : Math.round(n).toLocaleString('ru-RU').replace(/,/g, ' ');
  const fmtDate = s => s ? s.split('-').reverse().join('.') : '';

  let DATA = null;
  let PROD = {};

  const DEFAULT_TERMS = [
    'Отгрузка со склада в г. Владивостоке.',
    'Доставка оптовых партий по РФ до региона заказчика авто/ж-д — за счёт поставщика.',
    'В гарантию входит запас 3 % от количества поставки за счёт поставщика.',
    'Проектирование засчитывается в сумму договора поставки.',
  ].join('\n');

  const S = Object.assign({
    rate: null, vat: true, adjust: 0, round: 1,
    manager: { name: 'Антон Андреевич Лабухин', title: 'Директор по развитию', phone: '+7 914 970-40-00', email: 'info@sysart.ru' },
    company: 'ООО «Светотехническая компания «Система Арт», Санкт-Петербург',
    terms: DEFAULT_TERMS,
  }, store.get('kp.settings', {}));
  S.round = 1; // Старые настройки до 10/50/100 ₽ больше не применяются.
  const saveSettings = () => store.set('kp.settings', S);

  // ---------- Расшифровка прайса ----------
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function decrypt(pass) {
    const enc = await (await fetch('data.enc.json', { cache: 'no-cache' })).json();
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64(enc.salt), iterations: enc.iter, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(enc.iv) }, key, b64(enc.ct));
    return JSON.parse(new TextDecoder().decode(plain));
  }

  // Фото, добавленные после сборки прайса: photos.json { "маркировка" | "категория:id": "файл.webp" }
  const slug = s => s.toLowerCase().replace(/[^a-zа-я0-9]+/gi, '-').replace(/^-|-$/g, '');
  // Чертежи для паспортов: drawings.json { id модели: [файлы в drw/] } — собирает _kp-tools/build-drawings.js
  let DRAWINGS = {};
  async function loadDrawings() {
    try { DRAWINGS = await (await fetch('drawings.json', { cache: 'no-cache' })).json(); } catch { DRAWINGS = {}; }
  }

  async function applyPhotoOverrides() {
    loadDrawings();
    let map = {};
    try { map = await (await fetch('photos.json', { cache: 'no-cache' })).json(); } catch { return; }
    for (const [key, file] of Object.entries(map)) {
      if (PROD[key]) PROD[key].photo = file;
      else DATA.products.filter(p => slug(p.sku) === key).forEach(p => { p.photo = file; });
    }
  }

  function restoreLwl3740(data) {
    const normalize = value => String(value || '').replace(/[\s-]/g, '').toUpperCase();
    const current = data.products.find(p => p.cat === 'washer' && (p.id === 'washer:sa-lwl-3740' || normalize(p.sku) === 'SALWL4266'));
    if (!current) return;
    // Keep the historical ID of 4266 so saved quotes retain their model.
    current.sku = 'SA-LWL4266';
    let restored = data.products.find(p => p.id === 'washer:sa-lwl-3740-restored');
    if (!restored) {
      restored = {
        ...structuredClone(current), id: 'washer:sa-lwl-3740-restored', sku: 'SA-LWL 3740',
        size: '37*40', weight: 0.9, photo: 'c9b9f78360df.webp',
        params: String(current.params || '').replace(/Размер корпуса:\s*[\d.*xх×]+/i, 'Размер корпуса: 37*40'),
        note: 'Кабель-канал обеспечивает возможность исполнения 220В со встроенным блоком',
        markups: { ...current.markups, v220: 500 },
      };
    }
    data.products = data.products.filter(p => p !== restored);
    data.products.splice(data.products.indexOf(current), 0, restored);
  }

  async function unlock(pass, remember) {
    try {
      DATA = await decrypt(pass);
    } catch {
      return false;
    }
    if (remember) store.set('kp.pass', pass);
    try { sessionStorage.setItem('kp.pass', pass); } catch { }
    restoreLwl3740(DATA);
    DATA.products.forEach(p => {
      addWasher15Angle(p);
      if (isWpl60105(p)) {
        p.power = 9;
        p.standardAngles = (p.angles || []).map(String).filter(a => a !== '3' && a !== '4');
        p.angles = [...new Set(['3', ...p.standardAngles, ...WPL60105_9W_ANGLES])].sort((a, b) => Number(a) - Number(b));
        p.markups = { ...p.markups, visor: 200, swivelBracket: 200 };
        p.note = '8 Вт — только 3°; 9 Вт — 10°, 25°, 30°, 45°, 60°, 90°, 120°';
        p.params = String(p.params || '')
          .replace(/Мощность:[\s\S]*?(?=Напряжение)/i, 'Мощность: 3, 6, 9 Вт; 8 Вт — только 3° ')
          .replace(/Угол свечения:[\s\S]*?(?=Размер)/i, 'Угол свечения: 8 Вт — 3°; 9 Вт — 10, 25, 30, 45, 60, 90, 120°; 3 и 6 Вт — ' + p.standardAngles.join(', ') + '° ')
          .replace(/Крепление:\s*неповоротное/i, 'Крепление: стандартное или поворотный кронштейн');
      }
      PROD[p.id] = p;
    });
    // Снятые с предложения модели сохраняем только для ранее созданных КП.
    const discontinued = new Set([
      'sa-sftl-1515-single-3d-led-neon',
      'sa-sftl-1010-single-led-neon',
    ]);
    DATA.products = DATA.products.filter(p => !discontinued.has(slug(p.sku)));

    await applyPhotoOverrides();
    // Убираем только дубль SA-LCL3050 без фото; основную карточку с фото оставляем.
    DATA.products = DATA.products.filter(p =>
      !(slug(p.sku).replace(/-/g, '') === 'salcl3050' && !p.photo));

    if (!S.rate) S.rate = DATA.general.rate;
    start();
    return true;
  }

  $('#lockForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.textContent = 'Открываю…';
    const ok = await unlock($('#lockPass').value, $('#lockRemember').checked);
    btn.textContent = 'Открыть';
    $('#lockErr').hidden = ok;
  });

  (async () => {
    let saved = null;
    try { saved = sessionStorage.getItem('kp.pass'); } catch { }
    saved = saved || store.get('kp.pass', null);
    if (saved && !(await unlock(saved, false))) store.del('kp.pass');
  })();

  // ---------- Расчёт цены ----------
  const isFlex = p => p.perMeter && (/SFTL/i.test(p.sku) || /гибк/i.test(p.group));
  const isRigid = p => p.perMeter && !isFlex(p);
  const isSimple = p => p.cat === 'control';
  const catOf = p => DATA.categories.find(c => c.id === p.cat);
  const coef = () => DATA.general.baseCoef * (S.vat ? DATA.general.vatCoef : 1);
  const rub = usd => usd * workRate() * coef();

  // ---------- Курс $ ----------
  // Автокурс = курс ЦБ на сегодня + 1 ₽. Данные ЦБ берём с cbr-xml-daily.ru (зеркало ЦБ: сайт ЦБ браузеру их не отдаёт).
  // Ручной курс действует до конца дня и подсвечивается. Каждое КП запоминает курс при первой позиции (KP.rate),
  // поэтому старые КП сами не пересчитываются — только кнопкой.
  const RATE_PLUS = 1;
  let CBR = store.get('kp.cbr', null); // { usd, date: дата курса ЦБ, got: день загрузки }
  const round2 = n => Math.round(n * 100) / 100;
  const fmtRate = n => (+n).toFixed(2).replace('.', ',');
  const manualToday = () => (S.rateManual && S.rateManual.day === today() ? S.rateManual.value : null);
  const cbrRate = () => (CBR ? round2(CBR.usd + RATE_PLUS) : null);
  const todayRate = () => manualToday() ?? cbrRate() ?? (S.rate || DATA.general.rate);
  const workRate = () => (KP && KP.rate) || todayRate();
  const todayKind = () => (manualToday() != null ? 'manual' : CBR ? 'cbr' : 'price');
  const rateNote = (kind, rate) => kind === 'manual' ? `ручной курс ${fmtRate(rate)}`
    : kind === 'cbr' ? `ЦБ ${fmtRate(CBR.usd)} + ${RATE_PLUS} ₽ на ${fmtDate(CBR.date)}` : `курс прайса ${fmtRate(rate)}`;

  async function loadCbr() {
    try {
      const j = await (await fetch('https://www.cbr-xml-daily.ru/daily_json.js', { cache: 'no-cache' })).json();
      if (!(Number.isFinite(j?.Valute?.USD?.Value) && j.Valute.USD.Value > 0) || !j.Date) throw Error('Invalid rate');
      CBR = { usd: j.Valute.USD.Value, date: String(j.Date).slice(0, 10), got: today() };
      store.set('kp.cbr', CBR);
    } catch { return false; /* нет сети — остаётся последний полученный курс */ }
    if (DATA) { renderGrid(); updateCount(); if (!$('#kp').hidden) renderKp(); if (!$('#cfg').hidden) renderCfg(); }
    return true;
  }

  // КП запоминает курс, когда в него попадает первая позиция
  function freezeRate() {
    if (KP.rate) return;
    const kind = todayKind();
    KP.rate = todayRate();
    KP.rateKind = kind;
    KP.rateNote = rateNote(kind, KP.rate);
  }

  // 'update' — у КП курс не сегодняшний; 'cbr' — стоит ручной курс, а ЦБ доступен; '' — всё актуально
  function rateAction() {
    const tr = todayRate();
    if (KP && KP.rate && KP.lines.length && Math.abs(KP.rate - tr) >= 0.01) return 'update';
    const manualNow = (KP && KP.rate && KP.lines.length) ? KP.rateKind === 'manual' : todayKind() === 'manual';
    return manualNow && cbrRate() ? 'cbr' : '';
  }

  function renderRate() {
    const inp = $('#setRate'), info = $('#rateInfo'), btn = $('#rateAction');
    if (!inp || !DATA) return;
    if (document.activeElement !== inp) inp.value = fmtRate(workRate()).replace(',', '.');
    const tr = todayRate();
    let note, manual;
    if (KP && KP.rate) {
      manual = KP.rateKind === 'manual';
      note = 'курс этого КП: ' + (KP.rateNote || fmtRate(KP.rate));
    } else {
      manual = todayKind() === 'manual';
      note = rateNote(todayKind(), tr) + (manual ? ' · до конца дня' : '');
    }
    const act = rateAction();
    const action = act === 'update' ? `обновить до ${fmtRate(tr)}` : act === 'cbr' ? `вернуть ЦБ + 1 = ${fmtRate(cbrRate())}` : '';
    if (todayKind() === 'price' && !manual) note = 'курс ЦБ не загрузился — проверьте курс';
    else if (CBR && CBR.got !== today() && !manual) note += ' · нет связи, курс не свежий';
    inp.closest('.rate-box').classList.toggle('manual', manual || todayKind() === 'price');
    info.textContent = note;
    btn.textContent = action;
    btn.hidden = !action;
    const stale = todayKind() === 'price' || (!manual && CBR && CBR.got !== today());
    inp.closest('.rate-box').classList.toggle('needs-update', !!stale || act === 'update');
    $('#rateStatus').textContent = stale ? 'Проверьте курс' : act === 'update' ? 'КП по старому курсу' : manual ? 'Введён вручную' : 'ЦБ + 1 ₽';
  }
  const roundTo = n => Math.round(n);
  const adjusted = n => roundTo(n * (1 + (+S.adjust || 0) / 100));

  // Коэффициент к цене 1 м для линейных (правило от 26.10.2026):
  // до 300 мм ×0,55; 301–512 мм ×0,75; 513–1010 мм ×1 (1004 и 1008,6 из таблицы длин — как метр);
  // длиннее — длина в метрах с округлением вверх до 0,1 (1100 → 1,1; 1120 → 1,2; 1220 → 1,3);
  // 1501–1510 мм (1500,9 из таблицы) — как 1,5 м
  function lengthFactor(mm) {
    if (mm <= 300) return 0.55;
    if (mm <= 512) return 0.75;
    if (mm <= 1010) return 1;
    if (mm > 1500 && mm <= 1510) return 1.5;
    return Math.ceil(Math.round(mm) / 100) / 10;
  }
  const fmtK = f => String(f).replace('.', ',');

  function priceCol(p, c) {
    if (c.color === 'RGB') return 'dmx';
    if (c.color === 'RGBW') return 'rgbw';
    return c.dmx ? 'dmx' : (p.usd.mono != null ? 'mono' : 'dmx');
  }

  // Допустимые длины жёстких линейных светильников, мм — таблица производства (26.10.2026).
  // Контурные — все жёсткие, кроме гибкого неона и ленты; заливающие — все жёсткие.
  const LENGTHS = {
    contour: {
      24: [143, 163.5, 184, 204.5, 225, 245.5, 266, 286.5, 307, 327.5, 348, 368.5, 389, 409.5, 430, 450.5, 471, 491.5, 512, 532.5,
        553, 573.5, 594, 614.5, 635, 655.5, 676, 696.5, 717, 737.5, 758, 778.5, 799, 819.5, 840, 860.5, 881, 901.5, 922, 942.5,
        963, 983.5, 1004, 1024.5, 1045, 1065.5, 1086, 1106.5, 1127, 1147.5, 1168, 1188.5, 1209, 1229.5, 1250, 1270.5, 1291, 1311.5,
        1332, 1352.5, 1373, 1393.5, 1414, 1434.5, 1455, 1475.5, 1496],
      48: [143, 184, 225, 266, 307, 348, 389, 430, 471, 512, 553, 594, 635, 676, 717, 758, 799, 840, 881, 922, 963, 1004, 1045,
        1086, 1127, 1168, 1209, 1250, 1291, 1332, 1373, 1414, 1455, 1496],
    },
    washer: {
      24: [188.1, 215.5, 242.8, 270.2, 297.5, 324.9, 352.2, 379.6, 406.9, 434.3, 461.6, 489, 516.3, 543.7, 571, 598.4, 625.7, 653.1,
        680.4, 707.8, 735.1, 762.5, 789.8, 817.2, 844.5, 871.9, 899.2, 926.6, 953.9, 981.3, 1008.6, 1036, 1063.3, 1090.7, 1118,
        1145.4, 1172.7, 1200.1, 1227.4, 1254.8, 1282.1, 1309.5, 1336.8, 1364.2, 1391.5, 1418.9, 1446.2, 1473.6, 1500.9],
      48: [188.1, 242.8, 297.5, 352.2, 406.9, 461.6, 516.3, 571, 625.7, 680.4, 735.1, 789.8, 844.5, 899.2, 953.9, 1008.6, 1063.3,
        1118, 1172.7, 1227.4, 1282.1, 1336.8, 1391.5, 1446.2, 1500.9],
    },
  };
  // Список длин для выбранного напряжения или null — тогда длины из прайса и «другая»
  const lengthTable = (p, v) => (isRigid(p) && LENGTHS[p.cat] && LENGTHS[p.cat][v]) || null;
  const nearest = (list, x) => list.reduce((a, b) => Math.abs(b - x) < Math.abs(a - x) ? b : a);
  const fmtLen = l => String(l).replace('.', ',');

  // Текст «Параметры» из прайса без 36 В в строке «Напряжение питания 24/36/48/220 В»
  const paramsText = p => String(p.params || '').replace(/(Напряжение питания[:\s]*)([\d\/\s,DCВ]+)/i, (m, a, b) =>
    a + b.replace(/(^|\/)\s*36\s*(?=\/|\s|В|$)/g, '$1').replace(/\/{2,}/g, '/').replace(/^\//, '').replace(/\/(\s*В)/, '$1'));

  function voltagesOf(p) {
    if (p.markups.v220 === 'only220') return [220];
    // 36 В не предлагаем (решение 26.10.2026) — ни в выборе, ни в тексте характеристик (paramsText)
    const v = (p.voltages || []).filter(x => x !== 36);
    // По таблице длин у жёстких контурных и заливающих есть исполнение 48 В
    if (lengthTable(p, 48) && v.includes(24) && !v.includes(48)) v.splice(v.indexOf(24) + 1, 0, 48);
    if (typeof p.markups.v220 === 'number' && !v.includes(220)) v.push(220);
    return v;
  }

  function colorsOf(p) {
    if (isSimple(p)) return { temps: [], mono: [], rgb: [] };
    const list = p.temps && p.temps.length >= 2 ? p.temps : (p.cat === 'landscape' ? [] : DATA.general.stdTemps);
    const hasMono = p.usd.mono != null || p.usd.dmx != null;
    const white = p.onlyWhite || p.cat === 'landscape';
    return {
      temps: hasMono ? list : [],
      mono: hasMono && !white ? ['R', 'G', 'B', 'Cyan'] : [],
      rgb: white ? [] : [p.usd.dmx != null ? 'RGB' : null, p.usd.rgbw != null ? 'RGBW' : null].filter(Boolean),
    };
  }

  const WPL60105_9W_ANGLES = ['10', '25', '30', '45', '60', '90', '120'];
  function wpl60105Angles(p, power) {
    if (power === 8) return ['3'];
    if (power === 9) return WPL60105_9W_ANGLES;
    return p.standardAngles || p.angles.filter(a => String(a) !== '3');
  }
  const isWpl60105 = p => p?.id === 'accent:sa-wpl-60105';
  function normalizeWpl60105(p, c) {
    if (!isWpl60105(p)) return;
    if (![3, 6, 8, 9].includes(c.power)) c.power = 9;
    const available = wpl60105Angles(p, c.power);
    if (!available.includes(String(c.angle))) c.angle = available[0];
    c.angle = String(c.angle);
  }
  const POWER_STEPS = [1, 3, 5, 6, 9, 12, 15, 18, 24, 30, 36, 48, 54, 60, 72, 90, 100, 120, 150, 200, 300, 400];
  function powersOf(p) {
    if (isWpl60105(p)) return [3, 6, 9, 8];
    if (!p.power) return [];
    const list = POWER_STEPS.filter(v => v < p.power);
    return [...list.slice(-5), p.power];
  }

  function extendedBracketOf(p) {
    const sku = String(p.sku || '').replace(/\s+/g, '').toUpperCase();
    if (p.cat === 'contour' && ['SA-LCL3754', 'SA-LCL2820'].includes(sku)) return { length: 120, price: 200 };
    if (p.cat === 'washer') return sku === 'SA-LWL2820' ? { length: 120, price: 200 } : { length: 150, price: 400 };
    return null;
  }

  function addWasher15Angle(p) {
    if (p.cat !== 'washer' || String(p.sku || '').replace(/\s+/g, '').toUpperCase() === 'SA-LWL2820') return;
    p.defaultAngle ??= p.angles?.[0] ?? null;
    p.angles = [...new Set([...(p.angles || []).map(String), '15'])];
    p.angles.sort((a, b) => {
      const x = Number(a), y = Number(b);
      return Number.isFinite(x) && Number.isFinite(y) ? x - y : Number.isFinite(x) ? -1 : Number.isFinite(y) ? 1 : 0;
    });
    p.params = String(p.params || '').replace(/Угол свечения:\s*[\d\s,.*×xх°–-]+(?:град\.?|гр\.?|°)?\s*/i, 'Угол свечения: ' + p.angles.join(', ') + ' гр ');
  }

  function defaults(p) {
    const cat = catOf(p);
    const col = colorsOf(p);
    const v = voltagesOf(p);
    const tbl = lengthTable(p, v[0]);
    return {
      length: !isRigid(p) ? null : tbl ? nearest(tbl, 1000) : (cat.lengths?.includes(1000) ? 1000 : cat.lengths?.[0] || 1000),
      color: col.temps.includes(3000) ? 3000 : (col.temps[0] ?? col.rgb[0] ?? null),
      dmx: p.usd.mono == null && p.usd.dmx != null,
      angle: p.defaultAngle ?? p.angles?.[0] ?? null,
      power: p.power ?? null,
      voltage: v[0] ?? null,
      paint: false, ral: '',
      visor: false, extendedBracket: false,
    };
  }

  function basePrice(p, c) {
    const usd = p.usd[priceCol(p, c)];
    if (usd == null) return null;
    let r = rub(usd);
    if (isRigid(p) && c.length) r *= lengthFactor(c.length);
    const m = p.markups;
    if (c.voltage === 220 && typeof m.v220 === 'number') r += m.v220;
    if (c.paint && typeof m.paint === 'number') r += m.paint;
    if (c.visor && typeof m.visor === 'number') r += m.visor;
    if (c.swivelBracket && typeof m.swivelBracket === 'number') r += m.swivelBracket;
    const bracket = extendedBracketOf(p);
    if (c.extendedBracket && bracket) r += bracket.price;
    return r;
  }

  const COLOR_NAMES = { R: 'красный', G: 'зелёный', B: 'синий', Cyan: 'циан' };
  function lineName(p, c) {
    if (isSimple(p)) return `${p.type} ${p.sku}`.replace(/\s+/g, ' ');
    const parts = [`Светильник светодиодный ${p.sku}`];
    if (c.power) {
      if (isRigid(p) && c.length) parts.push(`до ${Math.round(c.power * c.length / 1000)}Вт`);
      else parts.push(`до ${c.power}${p.powerUnit === 'Вт/м' ? 'Вт/м' : 'Вт'}`);
    }
    if (c.angle) parts.push(`${c.angle}град`);
    if (c.color != null) parts.push(typeof c.color === 'number' ? `${c.color}К` : (COLOR_NAMES[c.color] || c.color));
    const col = priceCol(p, c);
    if (col !== 'mono') parts.push(/PWM/i.test(p.sku) ? 'PWM' : 'DMX');
    if (c.voltage) parts.push(`${c.voltage}В`);
    if (isRigid(p) && c.length) parts.push(`${fmtLen(c.length)}мм`);
    if (p.ip) parts.push(p.ip);
    if (c.paint) parts.push(`окраска RAL ${c.ral || '(по согласованию)'}`);
    if (c.visor) parts.push('с козырьком');
    if (c.swivelBracket) parts.push('с поворотным кронштейном');
    const bracket = extendedBracketOf(p);
    if (c.extendedBracket && bracket) parts.push(`удлинённый кронштейн ${bracket.length} мм (комплект)`);
    return parts.join(', ');
  }

  function fromPrice(p) {
    const c = defaults(p);
    c.dmx = p.usd.mono == null;
    c.color = null;
    c.voltage = voltagesOf(p).find(v => v !== 220) ?? c.voltage;
    if (isRigid(p)) c.length = 1000;
    const b = basePrice(p, c);
    return b == null ? null : adjusted(isRigid(p) ? rub(p.usd[priceCol(p, c)]) : b);
  }

  // ---------- КП: хранение ----------
  let KP = null;
  const allKp = () => store.get('kp.saved', {});
  function newKp() {
    const d = new Date();
    const num = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
    return {
      id: uid(), created: Date.now(), updated: Date.now(),
      warrantyYears: 3,
      meta: { client: '', object: '', number: num, date: today(), delivery: 'от 40 дней до склада во Владивостоке', warranty: '3 года', payment: 'предоплата 70 %, 30 % перед отгрузкой', terms: S.terms, note: '' },
      lines: [],
    };
  }
  function saveKp() {
    KP.updated = Date.now();
    const all = allKp();
    all[KP.id] = KP;
    store.set('kp.saved', all);
    store.set('kp.currentId', KP.id);
  }
  function loadKp() {
    const all = allKp();
    KP = all[store.get('kp.currentId', '')] || newKp();
    migrateRate(KP);
  }
  // КП, собранные до автокурса, запоминают курс, по которому их считали (раньше он хранился в настройках)
  function migrateRate(k) {
    if (k) {
      k.warrantyYears = k.warrantyYears === 5 ? 5 : 3;
      k.meta.warranty = k.warrantyYears === 5 ? '5 лет' : '3 года';
    }
    if (k && k.lines.length && !k.rate) { k.rate = S.rate || DATA.general.rate; k.rateKind = 'manual'; k.rateNote = `курс ${fmtRate(k.rate)} (до автокурса)`; }
  }

  function lineWeight(l) {
    const p = PROD[l.pid];
    if (!p || !(+p.weight > 0)) return null;
    return isRigid(p) && l.cfg.length ? p.weight * l.cfg.length / 1000 : +p.weight;
  }
  const kaliningradExtra = l => KP.kaliningrad ? Math.round((lineWeight(l) || 0) * 150 * 100) / 100 : 0;
  function lineBasePrice(l) {
    if (l.manual != null && l.manual !== '') return +l.manual;
    const p = PROD[l.pid];
    if (!p) return 0;
    const b = basePrice(p, l.cfg);
    return b == null ? 0 : adjusted(b);
  }
  const warrantyFactor = () => KP.warrantyYears === 5 ? 1.15 : 1;
  const lineUnitPrice = l => roundTo((lineBasePrice(l) + kaliningradExtra(l)) * warrantyFactor());
  const lineTitle = l => (l.nameEdited || !PROD[l.pid]) ? l.name : lineName(PROD[l.pid], l.cfg);
  const lineSum = l => roundTo(lineUnitPrice(l) * (+l.qty || 0));
  const kpTotal = () => KP.lines.reduce((s, l) => s + lineSum(l), 0);
  const kpWeight = () => KP.lines.reduce((s, l) => {
    return s + (lineWeight(l) || 0) * (+l.qty || 0);
  }, 0);

  // ---------- Каталог ----------
  let curCat = 'all';
  let query = '';

  function start() {
    $('#lock').hidden = true;
    $('#app').hidden = false;
    $('#priceDate').textContent = 'Прайс с 01.05.2026 · ' + DATA.products.length + ' моделей';
    $('#setVat').checked = S.vat;
    $('#setAdjust').value = S.adjust;
    loadKp();
    const returnId = location.hash.startsWith('#contract-return=') ? location.hash.slice('#contract-return='.length) : null;
    if (returnId !== null) {
      const saved = allKp()[returnId];
      if (saved) { KP = saved; migrateRate(KP); store.set('kp.currentId', KP.id); }
      history.replaceState(null, '', location.pathname + location.search);
      renderKp(); openSheet('#kp');
    }
    loadCbr();
    renderCats();
    renderGrid();
    updateCount();
    if (!S.profileDone) askProfile();
  }

  // ---------- Кто собирает КП ----------
  // Поля пустые: на чужом устройстве не должно стоять подписи Антона по умолчанию
  function askProfile() {
    $('#profile').hidden = false;
    document.body.style.overflow = 'hidden';
    setTimeout(() => $('#profileForm').name.focus(), 50);
  }
  $('#profileForm').addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target;
    const v = k => f[k].value.trim();
    S.manager = { name: v('name'), title: v('title'), phone: v('phone'), email: v('email') };
    S.company = v('company');
    S.profileDone = true;
    saveSettings();
    $('#profile').hidden = true;
    document.body.style.overflow = '';
    toast(`Готово, ${S.manager.name.split(' ')[0]}! Можно собирать КП`);
  });

  function renderCats() {
    const count = id => DATA.products.filter(p => p.cat === id).length;
    $('#cats').innerHTML = [`<button data-cat="all" class="${curCat === 'all' ? 'active' : ''}">Все<i>${DATA.products.length}</i></button>`]
      .concat(DATA.categories.map(c => `<button data-cat="${c.id}" class="${curCat === c.id ? 'active' : ''}">${esc(c.name)}<i>${count(c.id)}</i></button>`)).join('');
  }

  function tagsOf(p) {
    const t = [];
    const col = colorsOf(p);
    if (p.power) t.push(`${p.power} ${p.powerUnit}`);
    t.push(...col.rgb);
    if (!col.rgb.length && p.usd.dmx != null) t.push('DMX');
    if (p.ip) t.push(p.ip);
    if (p.angles?.length) t.push(p.angles.length > 1 ? `${p.angles[0]}–${p.angles[p.angles.length - 1]}°` : `${p.angles[0]}°`);
    return t;
  }

  function renderGrid() {
    const q = query.trim().toLowerCase();
    const list = DATA.products.filter(p => (curCat === 'all' || p.cat === curCat) &&
      (!q || `${p.sku} ${p.type} ${p.group} ${p.params} ${p.note}`.toLowerCase().includes(q)));
    $('#found').textContent = q ? `найдено: ${list.length}` : '';
    let html = '';
    let lastGroup = null;
    for (const p of list) {
      const g = (curCat === 'all' ? catOf(p).name : '') + (p.group ? (curCat === 'all' ? ' · ' : '') + p.group : '');
      if (g !== lastGroup && (g || lastGroup)) { html += `<div class="group-title">${esc(g || catOf(p).name)}</div>`; lastGroup = g; }
      const fp = fromPrice(p);
      html += `<button class="card" data-pid="${esc(p.id)}">
        <div class="card-img">${p.photo ? `<img src="img/${p.photo}" alt="" loading="lazy">` : '<span class="noimg">нет фото</span>'}</div>
        <div class="card-body">
          <div class="card-sku">${esc(p.sku)}</div>
          <div class="card-type">${esc(p.type)}</div>
          <div class="tags">${tagsOf(p).map(t => `<span>${esc(t)}</span>`).join('')}</div>
          <div class="card-price"><b>${fp == null ? '—' : 'от ' + fmt(fp) + ' ₽'}</b><small>${isRigid(p) || isFlex(p) ? 'за 1 м' : 'за шт.'}</small></div>
        </div>
        <span class="card-add">+</span>
      </button>`;
    }
    $('#grid').innerHTML = html || '<div class="empty">Ничего не найдено</div>';
  }

  $('#cats').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    curCat = b.dataset.cat;
    renderCats();
    renderGrid();
    window.scrollTo({ top: 0 });
  });
  let searchT;
  $('#search').addEventListener('input', e => {
    clearTimeout(searchT);
    searchT = setTimeout(() => { query = e.target.value; renderGrid(); }, 120);
  });
  $('#grid').addEventListener('click', e => {
    const c = e.target.closest('.card');
    if (c) openCfg(c.dataset.pid);
  });

  // Настройки расчёта в шапке
  // Ввод курса вручную: действует до конца дня; если в КП уже есть позиции — становится курсом этого КП
  $('#setRate').addEventListener('change', e => {
    const v = round2(+String(e.target.value).replace(',', '.'));
    if (!(v > 0)) { renderRate(); return; }
    S.rateManual = { value: v, day: today() };
    saveSettings();
    if (KP.lines.length) { KP.rate = v; KP.rateKind = 'manual'; KP.rateNote = rateNote('manual', v); saveKp(); }
    refreshPrices();
  });
  // Кнопка у курса: «обновить до …» — старое КП на сегодняшний курс; «вернуть ЦБ + 1» — убрать ручной курс
  $('#rateAction').addEventListener('click', () => {
    if (rateAction() === 'cbr') { S.rateManual = null; saveSettings(); }
    if (KP.lines.length) { KP.rate = null; freezeRate(); saveKp(); }
    refreshPrices();
  });
  $('#rateRefresh').addEventListener('click', async () => {
    const btn = $('#rateRefresh');
    btn.disabled = true;
    btn.textContent = 'Обновляю…';
    try {
      if (!(await loadCbr())) { renderRate(); toast('Курс не загрузился. Проверьте интернет или введите курс вручную.'); return; }
      S.rateManual = null;
      saveSettings();
      if (KP.lines.length) { KP.rate = null; freezeRate(); saveKp(); }
      refreshPrices();
    } finally { btn.disabled = false; btn.textContent = '↻ Обновить курс'; }
  });
  $('#setVat').addEventListener('change', e => { S.vat = e.target.checked; saveSettings(); refreshPrices(); });
  $('#setAdjust').addEventListener('change', e => { S.adjust = Math.max(-100, +e.target.value || 0); e.target.value = S.adjust; saveSettings(); refreshPrices(); });
  function refreshPrices() {
    renderGrid();
    updateCount();
    if (!$('#kp').hidden) renderKp();
    if (!$('#cfg').hidden) renderCfg();
    toast(`Курс ${fmtRate(workRate())} · ${S.vat ? 'с НДС' : 'без НДС'} · ${S.adjust > 0 ? '+' : ''}${S.adjust} %`);
  }

  // ---------- Панели ----------
  function openSheet(id) { if (id === '#kp' && insertion) clearInsertion(); $(id).hidden = false; document.body.style.overflow = 'hidden'; }
  function closeSheet(el) {
    el.hidden = true;
    if ([...document.querySelectorAll('.sheet')].every(s => s.hidden)) document.body.style.overflow = '';
  }
  document.querySelectorAll('.sheet').forEach(s => s.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheet(s); }));
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const open = [...document.querySelectorAll('.sheet')].filter(s => !s.hidden && s.id !== 'profile').pop();
    if (open) closeSheet(open);
  });

  // ---------- Конфигуратор ----------
  let insertion = null;
  const insertNotice = document.createElement('div');
  insertNotice.className = 'kp-insert-notice';
  insertNotice.hidden = true;
  $('#grid').before(insertNotice);
  function clearInsertion() { insertion = null; insertNotice.hidden = true; }
  insertNotice.addEventListener('click', e => {
    if (e.target.closest('button')) { clearInsertion(); renderKp(); openSheet('#kp'); }
  });
  let CFG = null; // { p, c, qty, editIndex }

  function openCfg(pid, editIndex = null) {
    const p = PROD[pid];
    if (!p) return;
    const line = editIndex != null ? KP.lines[editIndex] : null;
    CFG = { p, c: line ? { ...line.cfg } : defaults(p), qty: line ? line.qty : (isFlex(p) ? 100 : 1), editIndex };
    renderCfg();
    openSheet('#cfg');
    $('#cfg .sheet-panel').scrollTop = 0;
  }

  function chip(key, val, label, on, extra = '', disabled = false) {
    return `<button data-k="${key}" data-v="${esc(JSON.stringify(val))}" class="${on ? 'on' : ''}" ${disabled ? 'disabled' : ''}>${label}${extra ? `<small>${extra}</small>` : ''}</button>`;
  }

  function renderCfg() {
    const { p, c } = CFG;
    addWasher15Angle(p);
    normalizeWpl60105(p, c);
    const cat = catOf(p);
    const cols = colorsOf(p);
    const rows = [];

    // У жёстких линейных напряжение идёт перед длиной: от него зависит список длин
    const vs = voltagesOf(p);
    const voltageRow = ['Напряжение', `<div class="chips">${vs.map(v => chip('voltage', v, v + ' В', c.voltage === v,
      v === 220 && typeof p.markups.v220 === 'number' ? '+' + fmt(p.markups.v220) + ' ₽' : '')).join('')}</div>`];
    if (isRigid(p)) {
      if (vs.length) rows.push(voltageRow);
      const tbl = lengthTable(p, c.voltage);
      if (tbl) {
        rows.push(['Длина, мм', `<div class="len-pick"><select data-sel="length" aria-label="Длина светильника">${tbl.map(l =>
          `<option value="${l}" ${l === c.length ? 'selected' : ''}>${fmtLen(l)} мм · ×${fmtK(lengthFactor(l))}</option>`).join('')}</select>
          <small class="muted">${tbl.length} вариантов для ${c.voltage} В, от ${fmtLen(tbl[0])} до ${fmtLen(tbl[tbl.length - 1])} мм</small></div>`]);
      } else {
        const lens = cat.lengths || [];
        rows.push(['Длина, мм', `<div class="chips">${lens.map(l => chip('length', l, l, c.length === l, '×' + fmtK(lengthFactor(l)))).join('')}
          <span class="chip-sep"></span><input type="number" data-in="length" min="50" max="3000" step="1" placeholder="другая" value="${lens.includes(c.length) ? '' : c.length}"></div>`]);
      }
    }
    if (cols.temps.length || cols.mono.length || cols.rgb.length) {
      rows.push(['Цвет свечения', `<div class="chips">${cols.temps.map(t => chip('color', t, t + 'K', c.color === t)).join('')}
        ${cols.mono.length ? '<span class="chip-sep"></span>' + cols.mono.map(t => chip('color', t, COLOR_NAMES[t], c.color === t)).join('') : ''}
        ${cols.rgb.length ? '<span class="chip-sep"></span>' + cols.rgb.map(t => chip('color', t, t, c.color === t, 'DMX')).join('') : ''}</div>`]);
    }
    const rgbChosen = c.color === 'RGB' || c.color === 'RGBW';
    if (!isSimple(p) && p.usd.dmx != null && !rgbChosen) {
      rows.push(['Управление', `<div class="chips">${chip('dmx', false, 'Без управления', !c.dmx, '', p.usd.mono == null)}${chip('dmx', true, 'DMX', c.dmx)}</div>`]);
    }
    if (p.angles?.length) rows.push(['Угол, °', `<div class="chips">${p.angles.map(a => chip('angle', a, a, c.angle === a, '', isWpl60105(p) && !wpl60105Angles(p, c.power).includes(String(a)))).join('')}</div>`]);
    const pw = powersOf(p);
    if (isWpl60105(p)) {
      rows.push(['Мощность, Вт', `<div class="chips">${[3,6,9].map(w => chip('power', w, w + ' Вт', c.power === w)).join('')}</div>`]);
      rows.push(['Узкий луч 3°', `<div class="chips">${chip('power', 8, '8 Вт · только 3°', c.power === 8)}</div><small class="muted">У 3, 6 и 9 Вт угол 3° недоступен.</small>`]);
    } else if (pw.length) {
      rows.push([`Мощность, ${p.powerUnit}`, `<div class="chips">${pw.map(w => chip('power', w, 'до ' + w, c.power === w,
        isRigid(p) && c.length ? `≈${Math.round(w * c.length / 1000)} Вт` : '')).join('')}</div>`]);
    }
    if (vs.length && !isRigid(p)) rows.push(voltageRow);
    if (typeof p.markups.paint === 'number') {
      rows.push(['Окраска', `<div class="chips">${chip('paint', false, 'Стандартная', !c.paint)}${chip('paint', true, 'RAL', c.paint, '+' + fmt(p.markups.paint) + ' ₽')}
        ${c.paint ? `<input type="text" data-in="ral" placeholder="№ RAL" value="${esc(c.ral)}">` : ''}</div>`]);
    }
    if (typeof p.markups.visor === 'number') {
      rows.push(['Козырёк', `<div class="chips">${chip('visor', false, 'Без козырька', !c.visor)}${chip('visor', true, 'С козырьком', c.visor, '+' + fmt(p.markups.visor) + ' ₽')}</div>`]);
    } else if (p.markups.visor === 'included') {
      rows.push(['Козырёк', '<div class="chips muted" style="padding-top:8px">в комплекте</div>']);
    }

    if (typeof p.markups.swivelBracket === 'number') {
      rows.push(['Кронштейн', `<div class="chips">${chip('swivelBracket', false, 'Стандартный', !c.swivelBracket)}${chip('swivelBracket', true, 'Поворотный', !!c.swivelBracket, '+' + fmt(p.markups.swivelBracket) + ' ₽')}</div>`]);
    }
    const bracket = extendedBracketOf(p);
    if (bracket) {
      rows.push(['Удлинённый кронштейн', `<div class="chips">${chip('extendedBracket', false, 'Стандартный', !c.extendedBracket)}${chip('extendedBracket', true, bracket.length + ' мм · комплект', !!c.extendedBracket, '+' + fmt(bracket.price) + ' ₽/компл.')}</div><small class="muted">Доплата за комплект; не зависит от длины светильника.</small>`]);
    }
    const base = basePrice(p, c);
    const unit = base == null ? null : adjusted(base);
    const unitName = isFlex(p) ? 'м' : 'шт.';
    const lenNote = isRigid(p) && c.length ? `<div class="cfg-note muted">Длина ${fmtLen(c.length)} мм → ×${fmtK(lengthFactor(c.length))} от цены 1 м</div>` : '';
    const minNote = isFlex(p) ? '<div class="cfg-note">Гибкие светильники — заказ от 100 метров.</div>' : '';

    $('#cfgBody').innerHTML = `
      <div class="cfg-top">
        <div class="cfg-img">${p.photo ? `<img src="img/${p.photo}" alt="">` : ''}</div>
        <div>
          <span class="eyebrow">${esc(cat.name)}${p.group ? ' · ' + esc(p.group) : ''}</span>
          <h2>${esc(p.sku)}</h2>
          <div class="muted">${esc(p.type)}</div>
          ${ppAvailable(p) ? '<div class="pp-btns"><button class="btn btn-line pp-btn" id="cfgPassportCfg" type="button">Паспорт по параметрам</button><button class="btn btn-line pp-btn" id="cfgPassport" type="button">Общий паспорт</button></div>' : ''}
          ${p.note ? `<div class="cfg-note">${esc(p.note)}</div>` : ''}
          <details class="cfg-params" ${innerWidth > 600 ? 'open' : ''}><summary>Характеристики</summary>${esc(paramsText(p))}</details>
        </div>
      </div>
      ${rows.map(([t, h]) => `<div class="opt"><b>${t}</b>${h}</div>`).join('')}
      ${lenNote}${minNote}
      <div class="cfg-sum">
        <div class="cfg-name">${esc(lineName(p, c))}</div>
        <div class="cfg-price"><b>${unit == null ? 'нет цены' : fmt(unit) + ' ₽'}</b><small>за ${unitName} · ${S.vat ? 'с НДС' : 'без НДС'}${S.adjust ? ` · ${S.adjust > 0 ? '+' : ''}${S.adjust} %` : ''}</small></div>
        <div class="cfg-buy">
          <div class="qty"><button data-step="-1" aria-label="Меньше">−</button><input type="number" inputmode="numeric" data-in="qty" min="1" step="1" value="${CFG.qty}" aria-label="Количество"><button data-step="1" aria-label="Больше">+</button></div>
          <button class="btn btn-main" id="cfgAdd" ${unit == null ? 'disabled' : ''}>${CFG.editIndex != null ? 'Сохранить' : 'В КП'}</button>
        </div>
      </div>`;
  }

  $('#cfgBody').addEventListener('click', e => {
    const b = e.target.closest('button[data-k]');
    if (b) {
      const k = b.dataset.k;
      const v = JSON.parse(b.dataset.v);
      CFG.c[k] = v;
      normalizeWpl60105(CFG.p, CFG.c);
      if (k === 'color' && (v === 'RGB' || v === 'RGBW')) CFG.c.dmx = true;
      // Сменили напряжение — длину переводим на ближайшую допустимую для него
      if (k === 'voltage') {
        const tbl = lengthTable(CFG.p, v);
        if (tbl && !tbl.includes(CFG.c.length)) {
          const was = CFG.c.length;
          CFG.c.length = nearest(tbl, was || 1000);
          if (was) toast(`Для ${v} В длина ${fmtLen(was)} мм недоступна — выбрана ${fmtLen(CFG.c.length)} мм`);
        }
      }
      renderCfg();
      return;
    }
    const st = e.target.closest('[data-step]');
    if (st) {
      const q = $('#cfgBody [data-in="qty"]');
      CFG.qty = Math.max(1, (+q.value || 0) + +st.dataset.step * (isFlex(CFG.p) && CFG.qty >= 100 ? 10 : 1));
      q.value = CFG.qty;
      return;
    }
    if (e.target.id === 'cfgAdd') addToKp();
    if (e.target.id === 'cfgPassport') printPassports([[CFG.p, null]], 'Паспорт ' + CFG.p.sku);
    // Паспорт ровно с выбранными параметрами — без добавления в КП
    if (e.target.id === 'cfgPassportCfg') {
      const q = $('#cfgBody [data-in="qty"]');
      const line = { pid: CFG.p.id, cfg: { ...CFG.c }, qty: Math.max(1, +(q && q.value) || CFG.qty || 1), unit: isFlex(CFG.p) ? 'м' : 'шт.', fromCfg: true };
      printPassports([[CFG.p, line]], 'Паспорт ' + CFG.p.sku);
    }
  });
  $('#cfgBody').addEventListener('input', e => {
    if (e.target.dataset.in === 'qty') CFG.qty = Math.max(1, +e.target.value || 1);
  });
  $('#cfgBody').addEventListener('change', e => {
    const k = e.target.dataset.in;
    if (!k) return;
    if (k === 'length') { const v = Math.round(+e.target.value); if (v > 0) CFG.c.length = v; renderCfg(); }
    if (k === 'ral') { CFG.c.ral = e.target.value.trim(); renderCfg(); }
    if (k === 'qty') CFG.qty = Math.max(1, +e.target.value || 1);
  });
  $('#cfgBody').addEventListener('change', e => {
    if (e.target.dataset.sel === 'length' && +e.target.value > 0) { CFG.c.length = +e.target.value; renderCfg(); }
  });

  function addToKp() {
    const qtyIn = $('#cfgBody [data-in="qty"]');
    CFG.qty = Math.max(1, +qtyIn.value || 1);
    const { p, c, qty, editIndex } = CFG;
    const line = { id: uid(), pid: p.id, cfg: { ...c }, name: lineName(p, c), nameEdited: false, unit: isFlex(p) ? 'м' : 'шт.', qty, manual: null };
    if (editIndex != null) {
      const old = KP.lines[editIndex];
      KP.lines[editIndex] = { ...line, id: old.id, manual: old.manual };
      toast('Позиция обновлена');
      closeSheet($('#cfg'));
      renderKp();
    } else {
      if (insertion && insertion.kpId === KP.id) {
        const index = insertion.beforeId == null ? KP.lines.length : KP.lines.findIndex(l => l.id === insertion.beforeId);
        if (index < 0) { clearInsertion(); toast('Список изменился. Выберите место вставки ещё раз.'); return; }
        freezeRate();
        KP.lines.splice(index, 0, line);
        clearInsertion();
        closeSheet($('#cfg'));
        saveKp(); updateCount(); renderKp(); openSheet('#kp');
        requestAnimationFrame(() => $('#kpLines [data-i="' + index + '"]')?.scrollIntoView({ block: 'center' }));
        toast('Позиция вставлена');
        return;
      }
      clearInsertion();
      // Каждое добавление — отдельная позиция; объединение только по кнопке.
      freezeRate(); KP.lines.push(line);
      toast(`Добавлено в КП: ${p.sku} × ${qty}`);
      closeSheet($('#cfg'));
    }
    saveKp();
    updateCount();
  }

  function updateCount() {
    renderRate();
    $('#kpCount').textContent = KP.lines.length;
    // Панель КП внизу (на телефоне)
    const n = KP.lines.length;
    $('#dock').hidden = !n;
    document.body.classList.toggle('has-dock', !!n);
    if (n) {
      $('#dockSum').textContent = fmt(kpTotal()) + ' ₽';
      $('#dockInfo').textContent = `позиций: ${n} · ${S.vat ? 'с НДС' : 'без НДС'}`;
    }
  }
  $('#dock').addEventListener('click', e => { if (e.target.closest('button')) { renderKp(); openSheet('#kp'); } });

  // ---------- Экран КП ----------
  // Фото живут только в памяти вкладки; в saveKp/localStorage они не попадают.
  const quotePhotos = new Map();
  const photoRequests = new Map();
  const photoKey = l => KP.id + ':' + (l.id || (l.id = uid()));
  const quotePhoto = l => quotePhotos.get(photoKey(l)) || (PROD[l.pid]?.photo ? 'img/' + PROD[l.pid].photo : '');
  const cfgKey = c => JSON.stringify(Object.entries(c || {}).sort(([a], [b]) => a.localeCompare(b)));
  function mergeTarget(index) {
    const source = KP.lines[index];
    if (!source?.pid) return -1;
    return KP.lines.findIndex((target, j) => j !== index && target.pid === source.pid &&
      cfgKey(target.cfg) === cfgKey(source.cfg) && target.unit === source.unit &&
      lineTitle(target) === lineTitle(source) &&
      (target.manual == null || target.manual === '' ? null : +target.manual) === (source.manual == null || source.manual === '' ? null : +source.manual) &&
      quotePhoto(target) === quotePhoto(source) && lineUnitPrice(target) === lineUnitPrice(source) &&
      roundTo(lineUnitPrice(target) * ((+target.qty || 0) + (+source.qty || 0))) === lineSum(target) + lineSum(source));
  }
  function mergeButton(index) {
    const target = mergeTarget(index);
    return target < 0 ? '' : `<button type="button" class="merge-row" data-act="merge" title="Объединить с позицией ${target + 1}" aria-label="Объединить позицию ${index + 1} с позицией ${target + 1}">⊕</button>`;
  }
  function refreshMergeButtons() {
    document.querySelectorAll('#kpLines .kp-row[data-i]').forEach(row => {
      row.querySelector('[data-act="merge"]')?.remove();
      row.querySelector('.tools').insertAdjacentHTML('afterbegin', mergeButton(+row.dataset.i));
    });
  }
  const photoInput = document.createElement('input');
  photoInput.type = 'file'; photoInput.accept = 'image/jpeg,image/png,image/webp'; photoInput.hidden = true;
  document.body.append(photoInput);
  let photoTarget = null;
  async function compactQuotePhoto(file) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Выберите JPG, PNG или WebP.');
    if (file.size > 15 * 1024 * 1024) throw new Error('Фото должно быть не больше 15 МБ.');
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url; await img.decode();
      const scale = Math.min(1, 800 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', .85);
    } finally { URL.revokeObjectURL(url); }
  }
  photoInput.addEventListener('change', async () => {
    const file = photoInput.files[0], target = photoTarget;
    photoInput.value = '';
    if (!file || !target) return;
    const request = {}; photoRequests.set(target.key, request);
    toast('Подготавливаем фото…');
    try {
      const photo = await compactQuotePhoto(file);
      if (photoRequests.get(target.key) !== request) return;
      if (KP.id !== target.kpId || !KP.lines.some(l => l.id === target.lineId)) return;
      quotePhotos.set(target.key, photo);
      saveKp(); renderKp(); toast('Фото добавлено до закрытия страницы');
    } catch (e) { toast(e.message || 'Не удалось прочитать фото.'); }
    finally { if (photoRequests.get(target.key) === request) photoRequests.delete(target.key); }
  });
  $('#openKp').addEventListener('click', () => { renderKp(); openSheet('#kp'); });

  // Полноэкранный договор сохраняет живую вкладку КП и загруженные фото.
  const contractFrames = new Map();
  let contractPanel;
  function contractSnapshot() {
    return {
      id: KP.id, meta: { ...KP.meta }, vat: !!S.vat, vatCoef: DATA.general.vatCoef,
      warrantyYears: KP.warrantyYears === 5 ? 5 : 3, rate: workRate(), total: kpTotal(),
      items: KP.lines.map(l => ({ name: lineTitle(l), unit: l.unit, qty: +l.qty || 0, price: lineUnitPrice(l), sum: lineSum(l) })),
    };
  }
  $('#kpContract').addEventListener('click', () => {
    if (!KP.lines.length) { toast('Сначала добавьте позиции в КП.'); return; }
    saveKp();
    if (!contractPanel) {
      contractPanel = document.createElement('dialog');
      contractPanel.setAttribute('aria-label', 'Подготовка договора');
      contractPanel.style.cssText = 'position:fixed;inset:0;margin:0;padding:0;border:0;max-width:none;max-height:none;width:100%;height:100%;background:#0b0b0c;';
      contractPanel.addEventListener('cancel', e => e.preventDefault());
      document.body.append(contractPanel);
    }
    let entry = [...contractFrames.values()].find(e => e.kpId === KP.id);
    for (const item of contractFrames.values()) item.frame.hidden = item !== entry;
    if (entry) { entry.frame.hidden = false; contractPanel.showModal(); return; }
    const channel = uid() + uid();
    const frame = document.createElement('iframe');
    frame.title = 'Подготовить договор';
    frame.style.cssText = 'display:block;width:100%;height:100%;border:0;';
    contractFrames.set(channel, { frame, kpId: KP.id });
    contractPanel.append(frame);
    contractPanel.showModal();
    frame.src = 'contract.html?v=2026111802#' + channel;
  });
  window.addEventListener('message', event => {
    if (event.origin !== location.origin || !['sysart:contract:ready', 'sysart:contract:check', 'sysart:contract:back'].includes(event.data?.type)) return;
    const entry = contractFrames.get(event.data.channel);
    if (!entry || event.source !== entry.frame.contentWindow) return;
    if (event.data.type === 'sysart:contract:back') {
      contractPanel.close(); renderKp(); openSheet('#kp'); $('#kpContract').focus(); return;
    }
    const message = { type: 'sysart:contract:data', channel: event.data.channel, requestId: event.data.requestId };
    if (KP.id !== entry.kpId) message.error = 'В конструкторе открыто другое КП. Откройте договор заново из нужного КП.';
    else message.quote = contractSnapshot();
    event.source.postMessage(message, event.origin);
  });

  $('#kpKaliningrad').addEventListener('change', e => {
    KP.kaliningrad = e.target.checked;
    saveKp();
    renderKp();
  });

  const META_FIELDS = [
    ['client', 'Заказчик', 'wide', 'Компания или ФИО'],
    ['object', 'Объект', 'wide', 'Название объекта'],
    ['number', '№ КП', '', ''],
    ['date', 'Дата', '', '', 'date'],
    ['delivery', 'Срок поставки', 'wide', ''],
    ['warranty', 'Гарантия', '', ''],
    ['payment', 'Оплата', '', ''],
  ];

  function renderKp() {
    const m = KP.meta;
    $('#kpKaliningrad').checked = !!KP.kaliningrad;
    $('#kpPassports').checked = !!KP.passports;
    $('#kpPassportsPdf').hidden = !KP.passports;
    $('#kpTitle').innerHTML = esc(m.client || 'Новое КП') + (m.object ? ` <em>· ${esc(m.object)}</em>` : '');
    $('#kpMeta').innerHTML = META_FIELDS.map(([k, label, cls, ph, type]) => k === 'warranty' ?
      `<div class="field warranty-field"><span>Гарантия</span><div class="warranty-options" role="group" aria-label="Гарантия КП"><button type="button" data-warranty="3" aria-pressed="${KP.warrantyYears !== 5}">3 года</button><button type="button" data-warranty="5" aria-pressed="${KP.warrantyYears === 5}">5 лет <small>+15%</small></button></div></div>` :
      `<label class="field ${cls}"><span>${label}</span><input type="${type || 'text'}" data-meta="${k}" value="${esc(m[k])}" placeholder="${ph}"></label>`).join('') +
      `<label class="field wide"><span>Условия (каждое с новой строки)</span><textarea data-meta="terms" rows="4">${esc(m.terms)}</textarea></label>
       <label class="field wide"><span>Примечание к КП</span><textarea data-meta="note" rows="4" placeholder="Например: цены действительны 14 дней">${esc(m.note)}</textarea></label>`;

    if (!KP.lines.length) {
      $('#kpLines').innerHTML = '<div class="kp-empty">Пока пусто. Выберите светильники в каталоге и нажмите «В КП».</div>';
    } else {
      $('#kpLines').innerHTML = `<div class="kp-row head"><span>№</span><span></span><span>Наименование</span><span class="unit">Ед.</span><span>Кол-во</span><span>Цена, ₽</span><span class="sum">Сумма, ₽</span><span></span></div>` +
        KP.lines.map((l, i) => {
          const p = PROD[l.pid];
          const manual = l.manual != null && l.manual !== '';
          return `<div class="kp-row" data-i="${i}">
            <span class="n">${i + 1}</span>
            <div class="quote-photo"><button type="button" class="ph ${quotePhoto(l) ? '' : 'none'}" data-act="photo" title="Загрузить фото для этой позиции" aria-label="Загрузить фото позиции ${i + 1}">${quotePhoto(l) ? `<img src="${quotePhoto(l)}" alt="">` : '<span>+ Фото</span>'}</button>${quotePhotos.has(photoKey(l)) ? '<button type="button" class="photo-reset" data-act="photo-reset" title="Вернуть исходное фото">Убрать</button>' : ''}</div>
            <textarea class="name" data-f="name" rows="3">${esc(lineTitle(l))}</textarea>
            <input class="unit" type="text" data-f="unit" value="${esc(l.unit)}" style="text-align:center">
            <input class="qty" data-f="qty" type="number" min="0" step="1" value="${l.qty}">
            <div class="price-cell ${manual ? 'manual' : ''}"><input data-f="manual" type="number" min="0" step="10" value="${lineUnitPrice(l)}">${manual && p ? '<small data-act="reset" title="Вернуть цену по прайсу">по прайсу ↺</small>' : ''}</div>
            <span class="sum">${fmt(lineSum(l))}</span>
            <div class="tools">
              ${mergeButton(i)}
              ${p ? '<button data-act="edit" title="Изменить параметры">✎</button>' : ''}
              ${ppAvailable(p) ? '<button data-act="pp" title="Паспорт этой позиции (PDF)" class="pp-row">паспорт</button>' : ''}
              <button data-act="up" title="Выше">↑</button>
              <button data-act="del" title="Удалить">×</button>
            </div>
          </div><div class="kp-insert"><button type="button" data-insert="${i + 1}" aria-label="Вставить позицию после ${i + 1}">+</button></div>`;
        }).join('');
    }
    renderTotal();
  }

  function renderTotal() {
    updateCount();
    const t = kpTotal();
    const w = kpWeight();
    $('#kpTotal').innerHTML = `<div class="big">${fmt(t)} ₽</div>
      <div class="sub">${S.vat ? `в т.ч. НДС 22 %: ${fmt(t * 22 / 122)} ₽` : 'без НДС'} · позиций: ${KP.lines.length}${w ? ` · вес ≈ ${fmt(w)} кг` : ''}<br>
      курс $ ${fmtRate(workRate())}${S.adjust ? ` · ${S.adjust > 0 ? 'наценка' : 'скидка'} ${Math.abs(S.adjust)} %` : ''}</div>`;
  }

  $('#kpMeta').addEventListener('input', e => {
    const k = e.target.dataset.meta;
    if (!k) return;
    KP.meta[k] = e.target.value;
    if (k === 'client' || k === 'object') $('#kpTitle').innerHTML = esc(KP.meta.client || 'Новое КП') + (KP.meta.object ? ` <em>· ${esc(KP.meta.object)}</em>` : '');
    saveKp();
  });
  $('#kpMeta').addEventListener('click', e => {
    const button = e.target.closest('[data-warranty]');
    if (!button) return;
    KP.warrantyYears = +button.dataset.warranty === 5 ? 5 : 3;
    KP.meta.warranty = KP.warrantyYears === 5 ? '5 лет' : '3 года';
    saveKp(); renderKp();
  });

  $('#kpLines').addEventListener('input', e => {
    const row = e.target.closest('.kp-row');
    const f = e.target.dataset.f;
    if (!row || !f) return;
    const l = KP.lines[+row.dataset.i];
    if (f === 'name') { l.name = e.target.value; l.nameEdited = true; }
    if (f === 'unit') l.unit = e.target.value;
    if (f === 'qty') l.qty = e.target.value;
    if (f === 'manual') l.manual = e.target.value === '' ? null : Math.max(0, +e.target.value / warrantyFactor() - kaliningradExtra(l));
    row.querySelector('.sum').textContent = fmt(lineSum(l));
    renderTotal();
    saveKp();
    refreshMergeButtons();
  });
  $('#kpLines').addEventListener('change', e => {
    if (e.target.dataset.f === 'manual') renderKp();
  });
  $('#kpLines').addEventListener('click', e => {
    const insert = e.target.closest('[data-insert]');
    if (insert) {
      const index = +insert.dataset.insert;
      KP.lines.forEach(l => { if (!l.id) l.id = uid(); });
      saveKp();
      insertion = { kpId: KP.id, beforeId: KP.lines[index]?.id ?? null };
      insertNotice.innerHTML = `<span>Выберите светильник · после позиции ${index}</span><button type="button">Отмена</button>`;
      insertNotice.hidden = false;
      closeSheet($('#kp'));
      return;
    }
    const a = e.target.closest('[data-act]');
    if (!a) return;
    const i = +a.closest('.kp-row').dataset.i;
    const act = a.dataset.act;
    if (act === 'merge') {
      const targetIndex = mergeTarget(i);
      if (targetIndex < 0) { renderKp(); toast('Для объединения нужны одинаковые параметры, цена, название и фото.'); return; }
      const source = KP.lines[i], target = KP.lines[targetIndex];
      target.qty = (+target.qty || 0) + (+source.qty || 0);
      const key = photoKey(source); quotePhotos.delete(key); photoRequests.delete(key);
      KP.lines.splice(i, 1);
      saveKp(); renderKp(); toast('Позиции объединены, количество сложено'); return;
    }
    if (act === 'photo') {
      const l = KP.lines[i];
      photoTarget = { kpId: KP.id, lineId: l.id, key: photoKey(l) };
      photoInput.click(); return;
    }
    if (act === 'photo-reset') {
      const key = photoKey(KP.lines[i]); quotePhotos.delete(key); photoRequests.delete(key); renderKp(); return;
    }
    if (act === 'del') KP.lines.splice(i, 1);
    if (act === 'up' && i > 0) [KP.lines[i - 1], KP.lines[i]] = [KP.lines[i], KP.lines[i - 1]];
    if (act === 'reset') KP.lines[i].manual = null;
    if (act === 'edit') { openCfg(KP.lines[i].pid, i); return; }
    if (act === 'pp') { const l = KP.lines[i]; printPassports([[PROD[l.pid], l]], 'Паспорт ' + PROD[l.pid].sku); return; }
    saveKp();
    updateCount();
    renderKp();
  });

  $('#kpAddCustom').addEventListener('click', () => {
    freezeRate();
    KP.lines.push({ id: uid(), pid: null, cfg: null, name: 'Пусконаладочные работы', nameEdited: true, unit: 'компл.', qty: 1, manual: 0 });
    saveKp();
    updateCount();
    renderKp();
    const last = [...document.querySelectorAll('#kpLines textarea')].pop();
    last?.focus();
    last?.select();
  });

  $('#kpNew').addEventListener('click', () => {
    KP = newKp();
    saveKp();
    updateCount();
    renderKp();
    toast('Создано новое КП, прошлое — в «Сохранённых»');
  });

  // ---------- Сохранённые ----------
  $('#kpSaved').addEventListener('click', () => { renderSaved(); openSheet('#saved'); });
  function renderSaved() {
    const list = Object.values(allKp()).sort((a, b) => b.updated - a.updated);
    $('#savedBody').innerHTML = list.length ? list.map(k => `<div class="saved-item" data-id="${k.id}">
      <div><b>${esc(k.meta.client || 'Без названия')}${k.meta.object ? ' · ' + esc(k.meta.object) : ''}</b>
      <small>№ ${esc(k.meta.number)} · ${fmtDate(k.meta.date)} · позиций: ${k.lines.length}${k.id === KP.id ? ' · открыто' : ''}</small></div>
      <button data-act="open">Открыть</button><button data-act="copy">Копия</button><button data-act="del">×</button></div>`).join('')
      : '<p class="muted">Сохранённых КП нет.</p>';
  }
  $('#savedBody').addEventListener('click', e => {
    const a = e.target.closest('[data-act]');
    if (!a) return;
    const id = a.closest('.saved-item').dataset.id;
    const all = allKp();
    if (a.dataset.act === 'open') { KP = all[id]; migrateRate(KP); store.set('kp.currentId', id); closeSheet($('#saved')); renderKp(); updateCount(); }
    if (a.dataset.act === 'copy') {
      const c = JSON.parse(JSON.stringify(all[id]));
      const fresh = newKp();
      Object.assign(c, { id: fresh.id, created: Date.now() });
      c.meta.number = fresh.meta.number;
      c.meta.date = today();
      // копия — новое КП сегодняшним числом, поэтому и курс сегодняшний
      c.rate = null;
      KP = c;
      if (KP.lines.length) freezeRate();
      saveKp(); closeSheet($('#saved')); renderKp(); updateCount();
      toast('Копия КП открыта');
    }
    if (a.dataset.act === 'del') {
      if (!confirm('Удалить это КП с устройства?')) return;
      delete all[id];
      store.set('kp.saved', all);
      if (id === KP.id) { KP = newKp(); saveKp(); renderKp(); updateCount(); }
      renderSaved();
    }
  });

  // ---------- Настройки ----------
  $('#openSettings').addEventListener('click', () => { renderSettings(); openSheet('#settings'); });
  function renderSettings() {
    const f = (k, label, v, type = 'text') => `<label class="field"><span>${label}</span><input type="${type}" data-s="${k}" value="${esc(v)}"></label>`;
    $('#settingsBody').innerHTML = `<div class="settings-grid">
      <label class="field"><span>Округление цены</span><select data-s="round"><option value="1">до 1 ₽</option></select></label>
      <p class="muted" style="font-size:12px;margin:0">Цена = цена в $ × курс × 1,1${S.vat ? ' × 1,22 (НДС)' : ''} × длина по правилу прайса + наценки, затем ± % из шапки и округление.</p>
      <h3>Подпись в КП</h3>
      ${f('manager.name', 'ФИО', S.manager.name)}
      ${f('manager.title', 'Должность', S.manager.title)}
      ${f('manager.phone', 'Телефон', S.manager.phone)}
      ${f('manager.email', 'E-mail', S.manager.email)}
      ${f('company', 'Компания', S.company)}
      <label class="field"><span>Условия по умолчанию для новых КП</span><textarea data-s="terms" rows="5">${esc(S.terms)}</textarea></label>
      <button class="btn btn-line" id="logout" type="button">Выйти и забыть пароль</button>
    </div>`;
  }
  $('#settingsBody').addEventListener('change', e => {
    const k = e.target.dataset.s;
    if (!k) return;
    let v = e.target.value;
    if (k === 'rate' || k === 'round') v = +v || (k === 'rate' ? DATA.general.rate : 1);
    if (k.startsWith('manager.')) S.manager[k.split('.')[1]] = v; else S[k] = v;
    saveSettings();
    refreshPrices();
  });
  $('#settingsBody').addEventListener('click', e => {
    if (e.target.id !== 'logout') return;
    store.del('kp.pass');
    try { sessionStorage.removeItem('kp.pass'); } catch { }
    location.reload();
  });

  // ---------- Excel ----------
  // ExcelJS грузим только по нажатию: библиотека ~1 МБ
  function loadExcelJS() {
    if (window.ExcelJS) return Promise.resolve();
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js';
      s.onload = res;
      s.onerror = rej;
      document.head.appendChild(s);
    });
  }

  // Excel не читает webp — перерисовываем фото в png через canvas
  function photoPng(file, size = 160) {
    return new Promise(res => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = c.height = size;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size);
        const scale = Math.min(size / img.naturalWidth, size / img.naturalHeight);
        const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        res(c.toDataURL('image/png'));
      };
      img.onerror = () => res(null);
      img.src = /^(data:|blob:|img\/)/.test(file) ? file : 'img/' + file;
    });
  }

  function kpFileName(ext, prefix = 'КП Система Арт') {
    const m = KP.meta;
    return [prefix, m.client, m.object, fmtDate(m.date)].filter(Boolean).join(' — ').replace(/[\\/:*?"<>|]/g, '') + ext;
  }

  async function buildXlsx() {
    await loadExcelJS();
    const m = KP.meta;
    const mg = S.manager;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('КП', { pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } } });
    ws.columns = [{ width: 5 }, { width: 11 }, { width: 58 }, { width: 8 }, { width: 9 }, { width: 13 }, { width: 15 }];
    const font = { name: 'Arial', size: 10 };
    const red = 'FFEF3B36', ink = 'FF0A0A0A', grey = 'FF8C8B86', line = 'FFE6E4DF';
    const money = '#,##0';

    // Шапка: тёмная полоса с логотипом и контактами
    ws.mergeCells('A1:G1');
    ws.getRow(1).height = 46;
    ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ink } };
    ws.getCell('A1').value = [mg.phone, mg.email, 'sysartspb.com'].filter(Boolean).join('   ·   ');
    ws.getCell('A1').font = { ...font, size: 9, color: { argb: 'FFCFCBC3' } };
    ws.getCell('A1').alignment = { horizontal: 'right', vertical: 'middle', indent: 1 };
    const logo = await fetch('logo.png').then(r => r.arrayBuffer()).catch(() => null);
    if (logo) ws.addImage(wb.addImage({ buffer: logo, extension: 'png' }), { tl: { col: 0.15, row: 0.12 }, ext: { width: 120, height: 54 } });
    ws.getRow(1).height = 48;

    ws.mergeCells('A2:G2');
    ws.getCell('A2').value = 'Коммерческое предложение';
    ws.getCell('A2').font = { ...font, size: 18, bold: true };
    ws.getRow(2).height = 34;
    ws.getCell('A2').alignment = { vertical: 'middle' };

    let r = 3;
    const info = [['Заказчик', m.client || '—'], ['Объект', m.object || '—'], ['№ КП', m.number], ['Дата', fmtDate(m.date)]];
    for (const [k, v] of info) {
      ws.mergeCells(`A${r}:B${r}`);
      ws.mergeCells(`C${r}:G${r}`);
      ws.getCell(`A${r}`).value = k;
      ws.getCell(`A${r}`).font = { ...font, size: 9, color: { argb: grey } };
      ws.getCell(`C${r}`).value = v;
      ws.getCell(`C${r}`).font = { ...font, bold: true };
      r++;
    }
    r++;

    // Таблица позиций
    const head = ['№', '', 'Наименование', 'Ед.', 'Кол-во', 'Цена, ₽', S.vat ? 'Стоимость, ₽ с НДС' : 'Стоимость, ₽'];
    ws.getRow(r).values = head;
    ws.getRow(r).height = 28;
    ws.getRow(r).eachCell(c => {
      c.font = { ...font, size: 9, bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ink } };
      c.alignment = { vertical: 'middle', horizontal: c.col >= 4 ? 'center' : 'left', wrapText: true };
    });
    const first = r + 1;
    for (let i = 0; i < KP.lines.length; i++) {
      const l = KP.lines[i];
      r++;
      const row = ws.getRow(r);
      row.values = [i + 1, '', lineTitle(l), l.unit, +l.qty || 0, lineUnitPrice(l), { formula: `ROUND(E${r}*F${r},0)`, result: lineSum(l) }];
      row.height = 50;
      row.eachCell({ includeEmpty: true }, c => {
        c.font = font;
        c.alignment = { vertical: 'middle', wrapText: c.col === 3, horizontal: c.col === 1 || c.col === 4 ? 'center' : undefined };
        c.border = { bottom: { style: 'thin', color: { argb: line } } };
      });
      row.getCell(6).numFmt = money;
      row.getCell(7).numFmt = money;
      row.getCell(7).font = { ...font, bold: true };
      const p = PROD[l.pid];
      const src = quotePhoto(l);
      const png = src ? await photoPng(src) : null;
      if (png) ws.addImage(wb.addImage({ base64: png, extension: 'png' }), { tl: { col: 1.08, row: r - 1 + 0.06 }, ext: { width: 60, height: 60 } });
    }
    const last = r;
    r += 2;
    const total = kpTotal();
    if (S.vat) {
      ws.mergeCells(`C${r}:F${r}`);
      ws.getCell(`C${r}`).value = 'В том числе НДС 22 %';
      ws.getCell(`C${r}`).alignment = { horizontal: 'right' };
      ws.getCell(`C${r}`).font = font;
      ws.getCell(`G${r}`).value = { formula: `ROUND(G${r + 1}*22/122,0)`, result: Math.round(total * 22 / 122) };
      ws.getCell(`G${r}`).numFmt = money;
      ws.getCell(`G${r}`).font = font;
      r++;
    }
    ws.mergeCells(`C${r}:F${r}`);
    ws.getCell(`C${r}`).value = 'ИТОГО';
    ws.getCell(`C${r}`).alignment = { horizontal: 'right' };
    ws.getCell(`C${r}`).font = { ...font, size: 13, bold: true };
    ws.getCell(`G${r}`).value = { formula: `SUM(G${first}:G${last})`, result: total };
    ws.getCell(`G${r}`).numFmt = money;
    ws.getCell(`G${r}`).font = { ...font, size: 13, bold: true, color: { argb: red } };
    ws.getCell(`G${r}`).border = { top: { style: 'medium', color: { argb: ink } } };

    // Условия, примечание, подпись
    r += 2;
    const block = (title, rows) => {
      ws.getCell(`A${r}`).value = title;
      ws.getCell(`A${r}`).font = { ...font, size: 9, bold: true, color: { argb: red } };
      r++;
      for (const t of rows) {
        ws.mergeCells(`A${r}:G${r}`);
        ws.getCell(`A${r}`).value = t;
        ws.getCell(`A${r}`).font = font;
        ws.getCell(`A${r}`).alignment = { wrapText: true, vertical: 'top' };
        r++;
      }
      r++;
    };
    block('УСЛОВИЯ', docTerms().map(t => '• ' + t));
    if (m.note) block('ПРИМЕЧАНИЕ', [m.note]);
    block('С УВАЖЕНИЕМ', [mg.name, mg.title, S.company, [mg.phone, mg.email].filter(Boolean).join(' · ')].filter(Boolean));

    const buf = await wb.xlsx.writeBuffer();
    return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // The cabinet replaces this hook with a confirmed cloud save.
  async function prepareQuoteExport() { saveKp(); return true; }

  $('#kpXlsx').addEventListener('click', async e => {
    if (!KP.lines.length) { toast('В КП нет позиций'); return; }
    const b = e.currentTarget;
    b.disabled = true;
    b.textContent = 'Готовлю…';
    // Скачивание может оборвать ещё не завершённую отправку письма (браузер показывает ошибку,
    // хотя письмо дошло) — поэтому сначала ждём ответ почты, но не дольше 6 секунд
    try {
      if (!await prepareQuoteExport()) return;
      const mail = sendKpMail();
      const blob = await buildXlsx();
      await Promise.race([mail, new Promise(r => setTimeout(r, 6000))]);
      download(blob, kpFileName('.xlsx'));
    } catch (err) {
      console.error(err);
      toast('Не удалось собрать Excel, проверьте интернет');
    } finally {
      b.disabled = false;
      b.textContent = 'Скачать Excel';
    }
  });

  // ---------- PDF ----------
  // Печать того, что лежит в #print (КП или паспорта); title — имя PDF-файла по умолчанию
  async function printPrepared(title) {
    const imgs = [...document.querySelectorAll('#print img')];
    await Promise.all(imgs.map(i => i.complete ? null : new Promise(r => { i.onload = i.onerror = r; })));
    await document.fonts?.ready;
    const old = document.title;
    document.title = title;
    window.print();
    document.title = old;
  }

  $('#kpPdf').addEventListener('click', async () => {
    if (!KP.lines.length) { toast('В КП нет позиций'); return; }
    if (!await prepareQuoteExport()) return;
    await sendKpMail();
    buildDoc();
    const m = KP.meta;
    await printPrepared(['КП Система Арт', m.client, m.object, fmtDate(m.date)].filter(Boolean).join(' — '));
  });

  // ---------- Паспорт изделия ----------
  // Всё строится из прайса: колонка «Параметры», цены (какое управление есть), вес, чертежи справа от цен.
  // Юрлицо и декларация — как в декларации ЕАЭС (согласовано 27.10.2026). Завод-изготовитель не называем.
  const PP_COMPANY = { name: 'ООО СТК «Система Арт»', inn: '2543125743', ogrn: '1182536016948', addr: '690089, г. Владивосток, ул. Днепровская, 29, офис 1', phone: '+7 914 970-40-00', email: 'info@sysart.ru', site: 'sysartspb.com' };
  const PP_DECL = 'Декларация о соответствии ЕАЭС N RU Д-CN.PA02.B.14453/23 от 02.03.2023, действует до 01.03.2028. ТР ТС 004/2011, ТР ТС 020/2011, ТР ЕАЭС 037/2016. Светильники признаны годными к эксплуатации.';
  // Декларация покрывает серии SA, SA-LCL, SA-LWL, SA-WPL, SA-INL, SA-UWL, SA-LSCPL, SA-LSTRL, SA-SEFL, SA-SFTL
  const ppDeclared = p => /^SA[\s-]/i.test(p.sku);
  const PP_KIND = {
    contour: 'Светильник светодиодный линейный контурный', washer: 'Светильник светодиодный линейный заливающий',
    accent: 'Светильник светодиодный акцентный', flood: 'Прожектор светодиодный', window: 'Светильник светодиодный для подсветки проёмов',
    points: 'Светильник светодиодный точечный', inground: 'Светильник светодиодный грунтовый', landscape: 'Светильник светодиодный ландшафтный',
  };
  const PP_LEAD = {
    contour: 'Линейный светильник для контурной подсветки фасадов, карнизов, парапетов и архитектурных линий.',
    washer: 'Линейный светильник для заливающей подсветки фасадов, карнизов, ниш и протяжённых поверхностей.',
    accent: 'Светильник для акцентной подсветки архитектурных элементов: колонн, пилястр, деталей фасада, деревьев и малых форм.',
    flood: 'Прожектор для заливающей подсветки фасадов, крупных объектов и территорий.',
    window: 'Светильник для подсветки оконных проёмов, откосов и простенков.',
    points: 'Точечный светильник для декоративной и динамической подсветки фасадов.',
    inground: 'Встраиваемый грунтовый светильник для подсветки фасадов, деревьев и пешеходных зон снизу.',
    landscape: 'Светильник для ландшафтной подсветки садов, дорожек, лестниц и малых архитектурных форм.',
  };
  const ppKind = p => /спецэффект|шоу/i.test(p.group) ? 'Световой прибор для спецэффектов' : (PP_KIND[p.cat] || 'Светильник светодиодный');
  const ppLead = p => /спецэффект|шоу/i.test(p.group) ? 'Световой прибор для создания динамических световых эффектов на фасадах и территориях.' : (PP_LEAD[p.cat] || '');
  // Гарантия: 3 года, но у ряда групп прайс прямо пишет «2 года гарантии от производителя»
  const ppWarrantyYears = p => /2 года гарантии/i.test(p.group + ' ' + (catOf(p).notes || []).join(' ')) ? 2 : 3;

  // Значение поля из текста «Параметры»: «Рассеиватель: стекло Крепление: …» → «стекло»
  const PP_LABELS = ['Светодиоды', 'Мощность', 'Напряжение питания', 'Угол свечения', 'Угол света', 'Размер корпуса', 'Цвет корпуса',
    'Рассеиватель', 'Исполнение рассеивателя', 'Крепление', 'Материал корпуса', 'Материал', 'Длина отрезков', 'Кратность резки',
    'Варианты изгиба', 'Варианты выхода кабеля', 'Температура света', 'Световой поток', 'Индекс цветопередачи', 'Дополнительные цвета свечения', 'LED', 'IP',
    'Материал корпуса и рассеивателя', 'Подключение питания', 'Степень защиты', 'Эффекты', 'Управление', 'Модель', 'Креплление'];
  // Граница поля — следующая подпись; «IP67» пишется слитно, поэтому для IP ждём цифру
  const ppLabelRe = l => l === 'IP' ? 'IP\\s?\\d' : l.replace(/\s/g, '\\s') + '(?=\\s|[:：])';
  function ppField(text, label) {
    const others = PP_LABELS.filter(l => l !== label && !l.startsWith(label + ' ') && !(label === 'Светодиоды' && l === 'LED')).map(ppLabelRe);
    const m = String(text || '').match(new RegExp(label.replace(/\s/g, '\\s') + '\\s*[:：]?\\s*(.+?)(?=\\s*(?:' + others.join('|') + ')|$)', 'i'));
    return m ? m[1].replace(/[\s,;.]+$/, '').replace(/\s*,\s*/g, ', ').replace(/\s*\/\s*/g, '/').trim() : '';
  }
  // Материал: «Материал корпуса и рассеивателя экструдированный силикон» — у гибкого неона одной строкой
  function ppHousing(t) {
    const both = ppField(t, 'Материал корпуса и рассеивателя');
    return both ? ['Корпус и рассеиватель', both] : ['Корпус', ppField(t, 'Материал корпуса') || ppField(t, 'Материал')];
  }
  const ppLeds = t => ppField(t, 'Светодиоды').replace(/(\bLED\b).*$/i, '$1').replace(/[\s,]+$/, '');
  const ppNum = n => String(n).replace('.', ',');
  const ppAngle = a => String(a).replace('*', '×') + '°';
  const ppVolt = list => list.length ? list.join(' / ') + ' В' : '';
  const ppTemps = list => !list.length ? '' : list.length > 4 ? `${list[0]}–${list[list.length - 1]} K` : list.join(' / ') + ' K';

  // Типовая кривая силы света: I(θ) = cosⁿθ, n подобран так, чтобы на половине угла было 50 %
  function ppKss(angle) {
    const parts = String(angle || 60).split('*').map(Number).filter(Boolean);
    const curve = (deg, cls) => {
      const half = Math.min(Math.max(deg, 2), 170) / 2 * Math.PI / 180;
      const n = Math.log(0.5) / Math.log(Math.cos(half));
      const pts = [];
      for (let t = -90; t <= 90; t += 1) {
        const th = t * Math.PI / 180;
        const r = 122 * Math.pow(Math.max(Math.cos(th), 0), n);
        pts.push(`${(130 + r * Math.sin(th)).toFixed(1)},${(10 + r * Math.cos(th)).toFixed(1)}`);
      }
      return `<polygon points="${pts.join(' ')}" class="${cls}"/>`;
    };
    const legend = parts.length > 1
      ? `<g font-family="DM Mono, monospace" font-size="7"><text x="186" y="128" fill="#e6332e">— C0 ${parts[0]}°</text><text x="186" y="138" fill="#8c8b86">- - C90 ${parts[1]}°</text></g>` : '';
    return `<svg class="pp-ksp" viewBox="0 0 260 150"><g fill="none" stroke="#d9d5ce" stroke-width=".8">
      <path d="M10 10 A120 120 0 0 0 250 10"/><path d="M50 10 A80 80 0 0 0 210 10"/><path d="M90 10 A40 40 0 0 0 170 10"/>
      <line x1="130" y1="10" x2="130" y2="140"/><line x1="130" y1="10" x2="45" y2="95"/><line x1="130" y1="10" x2="215" y2="95"/><line x1="10" y1="10" x2="250" y2="10"/></g>
      ${parts[1] ? curve(parts[1], 'c90') : ''}${curve(parts[0], 'c0')}
      <g font-family="DM Mono, monospace" font-size="7" fill="#8c8b86"><text x="134" y="146">0°</text><text x="30" y="104">45°</text><text x="214" y="104">45°</text><text x="2" y="20">90°</text><text x="240" y="20">90°</text></g>${legend}</svg>`;
  }

  // Данные паспорта. execs — исполнения модели (строки прайса с той же маркировкой); line — позиция КП или null
  function ppData(p, line) {
    addWasher15Angle(p);
    const execs = line ? [p] : DATA.products.filter(x => x.cat === p.cat && slug(x.sku) === slug(p.sku));
    const t = p.params || '';
    const c = line && line.cfg;
    const col = colorsOf(p);
    const leds = [...new Set(execs.map(x => ppLeds(x.params)).filter(Boolean))];
    const control = [];
    if (execs.some(x => x.usd.mono != null)) control.push('без управления');
    if (execs.some(x => x.usd.dmx != null || x.usd.rgbw != null)) control.push('DMX512');
    const angles = [...new Set(execs.flatMap(x => x.angles || []))];
    const temps = [...new Set(execs.flatMap(x => colorsOf(x).temps))].sort((a, b) => a - b);
    const colorNames = [...new Set(execs.flatMap(x => [...colorsOf(x).mono.map(m => COLOR_NAMES[m]), ...colorsOf(x).rgb]))];
    const weight = p.weight ? (p.perMeter ? `${String(p.weight).replace('.', ',')} кг/м` : `${String(p.weight).replace('.', ',')} кг`) : '';
    const unitW = p.powerUnit === 'Вт/м' ? 'Вт/м' : 'Вт';
    let left, right, chips;
    if (c) {
      // Исполнение по КП — ровно выбранные параметры
      const ctrl = priceCol(p, c) === 'mono' ? 'без управления' : (/PWM/i.test(p.sku) ? 'PWM' : 'DMX512');
      const color = c.color == null ? '' : typeof c.color === 'number' ? `${c.color} K` : (COLOR_NAMES[c.color] || c.color);
      const powerTxt = !c.power ? '' : isRigid(p) && c.length ? `до ${Math.round(c.power * c.length / 1000)} Вт (${ppNum(c.power)} Вт/м)` : `до ${ppNum(c.power)} ${unitW}`;
      left = [['Светодиоды', ppLeds(t)], ['Мощность', powerTxt], ['Напряжение питания', c.voltage ? c.voltage + ' В' : ''],
        ['Цвет свечения', color], ['Угол свечения', c.angle ? ppAngle(c.angle) : ''], ['Управление', ctrl],
        ['Длина', isRigid(p) && c.length ? fmtLen(c.length) + ' мм' : ''], ['Количество', `${fmt(+line.qty || 0)} ${line.unit}`]];
      right = [ppHousing(t), ['Цвет корпуса', c.paint ? `RAL ${c.ral || '(по согласованию)'}` : ppField(t, 'Цвет корпуса')],
        ['Рассеиватель', ppField(t, 'Рассеиватель') || ppField(t, 'Исполнение рассеивателя')], ['Размер корпуса', p.size ? p.size.replace(/\*/g, ' × ') + ' мм' : ''],
        ['Крепление', c.extendedBracket && extendedBracketOf(p) ? `Удлинённый кронштейн ${extendedBracketOf(p).length} мм (комплект)` : c.swivelBracket ? 'Поворотный кронштейн' : ppField(t, 'Крепление')], ['Козырёк', c.visor ? 'есть' : (p.markups.visor === 'included' ? 'в комплекте' : '')],
        ['Степень защиты', p.ip || ''], ['Вес', isRigid(p) && c.length && p.weight ? `≈ ${String(Math.round(p.weight * c.length / 100) / 10).replace('.', ',')} кг` : weight]];
      chips = [powerTxt.replace(/ \(.*\)/, ''), c.voltage && c.voltage + ' В', p.ip, c.angle && ppAngle(c.angle), color, ctrl === 'без управления' ? '' : ctrl, isRigid(p) && c.length && fmtLen(c.length) + ' мм'];
    } else {
      const colorTxt = [ppTemps(temps), colorNames.join(', ')].filter(Boolean).join('; ');
      left = [['Светодиоды', leds.join(' · или ')], ['Мощность', p.power ? `до ${ppNum(p.power)} ${unitW}` : ''], ['Напряжение питания', ppVolt(voltagesOf(p))],
        ['Цвет свечения', colorTxt], ['Угол свечения', angles.map(ppAngle).join(', ')], ['Управление', control.join(' / ')],
        ['Длина', lengthTable(p, 24) ? `по заказу, ${fmtLen(lengthTable(p, 24)[0])}–${fmtLen(lengthTable(p, 24).slice(-1)[0])} мм` : (isFlex(p) ? ppField(t, 'Длина отрезков') : '')]];
      right = [ppHousing(t), ['Цвет корпуса', ppField(t, 'Цвет корпуса')],
        ['Рассеиватель', ppField(t, 'Рассеиватель') || ppField(t, 'Исполнение рассеивателя')], ['Размер корпуса', p.size ? p.size.replace(/\*/g, ' × ') + ' мм' : ''],
        ['Крепление', ppField(t, 'Крепление')], ['Степень защиты', p.ip || ''], ['Вес', weight]];
      const angleNums = angles.flatMap(a => String(a).split('*').map(Number)).filter(Boolean);
      const angleRange = angles.length > 1 ? `${Math.min(...angleNums)}–${Math.max(...angleNums)}°` : (angles[0] ? ppAngle(angles[0]) : '');
      chips = [p.power && `до ${ppNum(p.power)} ${unitW}`, ppVolt(voltagesOf(p)), p.ip, angleRange, ppTemps(temps), '−40…+40 °C'];
    }
    const drawings = [...new Set(execs.flatMap(x => DRAWINGS[x.id] || []))].slice(0, 4);
    return {
      p, line, kind: ppKind(p), lead: ppLead(p), note: p.note && p.note !== p.note.toUpperCase() ? p.note : '',
      left: left.filter(r => r[1]), right: right.filter(r => r[1]), chips: chips.filter(Boolean),
      drawings, angle: c ? c.angle : (angles[0] || null), warranty: ppWarrantyYears(p), declared: ppDeclared(p), execs: execs.length,
    };
  }

  function ppPages(d) {
    const p = d.p, m = KP.meta;
    const rows = list => `<table class="pp-table">${list.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>`;
    const head = sub => `<div class="pp-head"><img src="logo-dark.jpg" alt="Система Арт"><span class="pp-mono">${esc(sub)}</span></div>`;
    const footShort = `<div class="pp-foot"><span><b>${PP_COMPANY.name}</b> · ИНН ${PP_COMPANY.inn} · ${PP_COMPANY.addr.replace(/^\d+, /, '')} · ${PP_COMPANY.phone} · ${PP_COMPANY.email} · ${PP_COMPANY.site}</span><span class="pp-mono">1 / 2</span></div>`;
    const footFull = `<div class="pp-foot"><span><b>${PP_COMPANY.name}</b> · ИНН ${PP_COMPANY.inn} · ОГРН ${PP_COMPANY.ogrn} · ${PP_COMPANY.addr}<br>${PP_COMPANY.phone} · ${PP_COMPANY.email} · ${PP_COMPANY.site}</span><span class="pp-mono">2 / 2</span></div>`;
    const kpbox = d.line ? `<div class="pp-kpbox"><b>${d.line.fromCfg ? 'Исполнение по заказу' : `Исполнение по КП № ${esc(m.number)}${m.object ? ' · объект: ' + esc(m.object) : ''}`}</b><span>${esc(d.chips.join(' · '))} · ${esc(fmt(+d.line.qty || 0) + ' ' + d.line.unit)} — паспорт собран под эти параметры.</span></div>` : '';
    const draws = d.drawings.length
      ? `<div class="pp-draws n${d.drawings.length}">${d.drawings.map(f => `<div><img src="drw/${f}" alt=""></div>`).join('')}</div>`
      : `<p>Габаритные размеры корпуса: ${esc(p.size ? p.size.replace(/\*/g, ' × ') + ' мм' : 'по запросу')}. Чертёж с вариантами крепления — по запросу.</p>`;
    let n = 0;
    const h = title => `<h2 class="pp-h"><i>${String(++n).padStart(2, '0')}</i> ${title}</h2>`;
    const page1 = `<section class="pp-page">
      ${head(!d.line ? 'Паспорт изделия · общий' : d.line.fromCfg ? 'Паспорт изделия · по заказу' : 'Паспорт изделия · по КП')}
      <div class="pp-title">
        <div>
          <div class="pp-kind pp-mono">${esc(d.kind)}</div>
          <h1 class="${p.sku.length > 16 ? 'long' : ''}">${esc(p.sku)}</h1>
          <p class="pp-lead">${esc(d.lead)}${d.note ? ' ' + esc(d.note) + (/[.!]$/.test(d.note) ? '' : '.') : ''}${d.execs > 1 ? ` Выпускается в ${d.execs} исполнениях.` : ''}</p>
          <div class="pp-chips">${d.chips.map(c => `<span>${esc(c)}</span>`).join('')}</div>
        </div>
        <div class="pp-photo">${p.photo ? `<img src="img/${p.photo}" alt="">` : ''}</div>
      </div>
      ${kpbox}
      <div class="pp-block">${h('Технические характеристики')}<div class="pp-two">${rows(d.left)}${rows(d.right)}</div></div>
      <div class="pp-block">${h('Размеры и варианты крепления')}${draws}</div>
      ${footShort}
    </section>`;
    const y = d.warranty;
    const page2 = `<section class="pp-page">
      ${head(p.sku + ' · паспорт изделия')}
      <div class="pp-two" style="margin-top:22px">
        <div>${h('Фотометрия')}${ppKss(d.angle)}<div class="pp-note">Типовая кривая силы света для угла ${esc(d.angle ? ppAngle(d.angle) : '—')}. Фактическая зависит от выбранной оптики.</div></div>
        <div>${h('Эксплуатация')}${rows([['Срок службы', '50 000 ч'], ['Коэффициент мощности', '≥ 0,9'], ['Температура работы', '−40…+40 °C'], ['Климатическое исполнение', 'М1'], ['Гарантия', y === 2 ? '2 года' : '3 года']])}</div>
      </div>
      <div class="pp-block" style="margin-top:20px">${h('Монтаж и подключение')}<p>Кронштейны устанавливайте в 100–120 мм от торцевых крышек. При управлении по DMX512 расстояние от порта конвертера до последнего светильника в линии — не более 100 м; на большей длине ставьте усилитель сигнала через 60–80 м. Кабель в виниловой изоляции монтируйте при температуре выше 0 °C или прогрейте его перед монтажом.</p></div>
      <div class="pp-two pp-block">
        <div>${h('Безопасность')}<p>Монтаж и обслуживание — только при обесточенной сети. Подключение к сети с параметрами, отличными от указанных в паспорте, запрещено. Не эксплуатировать в химически активной среде.</p></div>
        <div>${h('Хранение и комплектность')}<p>Хранить в сухих помещениях без паров кислот и щелочей. В комплекте: светильник — 1 шт., упаковка — 1 шт., паспорт — 1 шт. на партию до 100 шт.</p></div>
      </div>
      ${d.declared ? `<div class="pp-block">${h('Соответствие')}<p class="pp-eacrow"><span class="pp-eac">EAC</span><span>${PP_DECL}</span></p></div>` : ''}
      <div class="pp-block">${h('Гарантийные обязательства')}<p>Гарантия — ${y * 12} месяцев со дня продажи при соблюдении правил монтажа, эксплуатации и хранения. В течение гарантийного срока неисправный светильник ремонтируется или заменяется бесплатно (кроме расходов на доставку). Гарантия не действует при самостоятельной разборке или ремонте, механических повреждениях, нарушении правил электропитания и отсутствии паспорта.</p>
        <div class="pp-sign"><div>С условиями гарантии согласен (подпись, расшифровка)</div><div>Дата продажи</div><div>М.П.</div></div></div>
      ${footFull}
    </section>`;
    return page1 + page2;
  }

  const ppAvailable = p => p && p.cat !== 'control';

  // Safari (iPhone, iPad, Mac) добавляет к листу свои поля и колонтитулы — там лист делаем ниже и плотнее
  const ppSafeMode = () => { const ua = navigator.userAgent; return /iP(hone|ad|od)/.test(ua) || (/Safari/.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|YaBrowser/.test(ua)); };
  const ppFileTitle = s => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();

  async function printPassports(items, title) {
    if (!items.length) { toast('Нет светильников для паспорта'); return; }
    $('#print').innerHTML = `<div class="pp${ppSafeMode() ? ' safe' : ''}">${items.map(([p, line]) => ppPages(ppData(p, line))).join('')}</div>`;
    await printPrepared(ppFileTitle(title));
  }

  // Паспорта по КП: по одному на каждую позицию-светильник, с выбранными параметрами
  function kpPassportItems() {
    return KP.lines.filter(l => ppAvailable(PROD[l.pid])).map(l => [PROD[l.pid], l]);
  }
  $('#kpPassports').addEventListener('change', e => {
    KP.passports = e.target.checked;
    saveKp();
    $('#kpPassportsPdf').hidden = !KP.passports;
  });
  $('#kpPassportsPdf').addEventListener('click', () => {
    const m = KP.meta;
    printPassports(kpPassportItems(), ['Паспорта к КП', m.number, m.client, m.object].filter(Boolean).join(' — '));
  });

  // ---------- Копия КП на почту ----------
  // Web3Forms, те же ключи, что у формы заявки на сайте: antonlabukhin@gmail.com и info@sysart.ru
  // (третий ключ сайта — zayavki@ для лидов Bitrix24 — сюда не подключаем).
  const MAIL_KEYS = ['77dab5cc-b9f0-42d1-8365-e3fca0012b0c', 'bc2f0043-368f-439b-8681-7884b82a4c61'];

  function kpText() {
    const m = KP.meta;
    const t = kpTotal();
    const mg = S.manager;
    const lines = KP.lines.map((l, i) =>
      `${i + 1}. ${lineTitle(l)}\n   ${fmt(+l.qty || 0)} ${l.unit} × ${fmt(lineUnitPrice(l))} ₽ = ${fmt(lineSum(l))} ₽${l.manual != null && l.manual !== '' ? ' (цена изменена вручную)' : ''}`);
    return [
      'Источник: конструктор сайта (вне личного кабинета)',
      `КП № ${m.number} от ${fmtDate(m.date)}`,
      `Заказчик: ${m.client || '—'}`,
      `Объект: ${m.object || '—'}`,
      '',
      `Подготовил: ${[mg.name, mg.title, S.company].filter(Boolean).join(', ')}`,
      `Контакты: ${[mg.phone, mg.email].filter(Boolean).join(', ') || '—'}`,
      `Расчёт: курс $ ${fmtRate(workRate())}${KP.rateNote ? ' (' + KP.rateNote + ')' : ''}, ${S.vat ? 'с НДС' : 'без НДС'}, ${S.adjust ? (S.adjust > 0 ? 'наценка ' : 'скидка ') + Math.abs(S.adjust) + ' %' : 'по прайсу'}`,
      '',
      'Позиции:',
      ...lines,
      '',
      `ИТОГО: ${fmt(t)} ₽${S.vat ? ` (в т.ч. НДС 22 %: ${fmt(t * 22 / 122)} ₽)` : ' (без НДС)'}`,
      kpWeight() ? `Вес ≈ ${fmt(kpWeight())} кг` : '',
      '',
      `Срок поставки: ${m.delivery || '—'}`,
      `Гарантия: ${m.warranty || '—'}`,
      `Оплата: ${m.payment || '—'}`,
      m.terms ? 'Условия:\n' + m.terms : '',
      m.note ? 'Примечание: ' + m.note : '',
    ].join('\n').replace(/\n{3,}/g, '\n\n');
  }

  // Отправляем при скачивании PDF; повторно — только если КП изменилось
  async function sendKpMail() {
    const text = kpText();
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
    const quote = KP;
    const confirmed = quote.mailedRecipients || {};
    const pending = MAIL_KEYS.filter(key => confirmed[key] !== h);
    if (!pending.length) return true;
    const m = KP.meta;
    const subject = `КП с сайта (${S.company || S.manager.name || 'без подписи'}): ${m.client || 'без заказчика'}${m.object ? ' — ' + m.object : ''} — ${fmt(kpTotal())} ₽`;
    const results = await Promise.allSettled(pending.map(key => fetch('https://api.web3forms.com/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      keepalive: true,
      signal: AbortSignal.timeout(12000),
      // Пустой email не передаём: сервис может счесть его ошибкой
      body: JSON.stringify(Object.assign({ access_key: key, subject, from_name: 'Конфигуратор КП sysartspb.com', name: S.manager.name, message: text }, S.manager.email ? { email: S.manager.email } : {})),
    }).then(r => r.json())));
    results.forEach((result, index) => {
      if (result.status === 'fulfilled' && result.value?.success === true) confirmed[pending[index]] = h;
    });
    quote.mailedRecipients = confirmed;
    const ok = MAIL_KEYS.every(key => confirmed[key] === h);
    if (ok) quote.mailedHash = h;
    else delete quote.mailedHash;
    if (KP === quote) saveKp();
    if (ok) toast('Почтовый сервис принял копию КП для обоих адресов');
    else toast('Отправка копии КП на почту не подтверждена для всех адресов. Повторите выгрузку — неподтверждённые письма будут отправлены снова.');
    return ok;
  }

  function docTerms() {
    const m = KP.meta;
    return [
      `Курс доллара для расчёта КП: 1 USD = ${fmtRate(workRate())} ₽`,
      m.delivery && `Срок поставки: ${m.delivery}`,
      m.warranty && `Гарантия: ${m.warranty}`,
      m.payment && `Оплата: ${m.payment}`,
      ...String(m.terms || '').split('\n').map(s => s.trim()).filter(Boolean),
    ].filter(Boolean);
  }

  function buildDoc({ partner = false, signature } = {}) {
    const m = KP.meta;
    const t = kpTotal();
    const terms = docTerms();
    const mg = S.manager;
    $('#print').innerHTML = `<div class="doc">
      <div class="doc-head">
        <div class="doc-head-row">
          <img src="logo.png" alt="Система Арт">
          <div class="doc-contacts">${[mg.phone, mg.email, 'sysartspb.com'].filter(Boolean).map(esc).join('<br>')}</div>
        </div>
        <div class="doc-kicker">Архитектурное освещение · с 2009 года</div>
        <h1>Коммерческое <em>предложение</em></h1>
      </div>
      <div class="doc-info">
        <div><span>Заказчик</span><b>${esc(m.client || '—')}</b></div>
        <div><span>Объект</span><b>${esc(m.object || '—')}</b></div>
        <div><span>№ КП</span><b>${esc(m.number)}</b></div>
        <div><span>Дата</span><b>${fmtDate(m.date)}</b></div>
      </div>
      <div class="doc-body">
        <table>
          <thead><tr><th>№</th><th></th><th>Наименование</th><th class="c">Ед.</th><th class="num">Кол-во</th><th class="num">Цена, ₽</th><th class="num">Сумма, ₽</th></tr></thead>
          <tbody>${KP.lines.map((l, i) => {
            const p = PROD[l.pid];
            return `<tr>
              <td class="i">${i + 1}</td>
              <td class="ph">${quotePhoto(l) ? `<div><img src="${quotePhoto(l)}" alt=""></div>` : ''}</td>
              <td class="nm">${esc(lineTitle(l))}</td>
              <td class="c">${esc(l.unit)}</td>
              <td class="num">${fmt(+l.qty || 0)}</td>
              <td class="num">${fmt(lineUnitPrice(l))}</td>
              <td class="num sum">${fmt(lineSum(l))}</td></tr>`;
          }).join('')}</tbody>
        </table>
        <div class="doc-total"><table>
          ${S.vat ? `<tr><td>В том числе НДС 22 %</td><td class="num">${fmt(t * 22 / 122)} ₽</td></tr>` : '<tr><td>НДС</td><td class="num">не облагается</td></tr>'}
          <tr class="grand"><td>Итого</td><td class="num">${fmt(t)} ₽</td></tr>
        </table></div>
        <div class="doc-terms ${m.note ? '' : 'single'}">
          <div><h4>Условия</h4><ul>${terms.map(s => `<li>${esc(s)}</li>`).join('')}</ul></div>
          <div>${m.note ? `<h4>Примечание</h4><p>${esc(m.note)}</p>` : ''}</div>
        </div>
        <div class="doc-sign">
          <p>С уважением,<br>${partner ? signature.map(esc).join('<br>') : [`<b>${esc(mg.name)}</b>`, esc(mg.title), esc(S.company), [mg.phone, mg.email].filter(Boolean).map(esc).join(' · ')].filter(x => x && x !== '<b></b>').join('<br>')}</p>
          ${partner ? '' : '<span class="site">Портфолио объектов: sysartspb.com</span>'}
        </div>
      </div>
    </div>`;
  }

  // ---------- Полное КП ----------
  const fullDrafts = new Map();
  let albumProjects;
  let albumLoading;
  let fullExporting = false;

  function fullDraft() {
    if (!fullDrafts.has(KP.id)) fullDrafts.set(KP.id, { visuals: [], selected: new Set(), partner: false });
    const draft = fullDrafts.get(KP.id);
    if (!Array.isArray(draft.visuals)) draft.visuals = draft.visual ? [draft.visual] : [];
    return draft;
  }

  // Every gallery card is available, including unnamed gobo projects and additional photos.
  async function loadAlbumProjects() {
    const response = await fetch('../index.html', { cache: 'no-cache' });
    if (!response.ok) throw new Error('Портфолио недоступно');
    const html = await response.text();
    const literal = html.match(/const photoCaptions = (\{[\s\S]*?\n        \});/);
    if (!literal) throw new Error('Подписи объектов не найдены');
    const captions = Function('"use strict"; return (' + literal[1] + ');')();
    const page = new DOMParser().parseFromString(html, 'text/html');
    return Array.from(page.querySelectorAll('.project-panel img[data-full]'), image => {
      const id = image.dataset.full.split('/').pop().replace(/\.\w+$/, '');
      const caption = captions[id];
      const gobo = image.closest('.project-panel').dataset.panel === 'gobo';
      return {
        id,
        name: caption?.[0] || (gobo ? 'Гобо-проекция ' + (id.match(/\d+/)?.[0] || '') : 'Архитектурное освещение'),
        city: caption?.[1] || '', year: caption?.[2] || '',
        photo: new URL(image.dataset.full, response.url).href,
        thumbnail: new URL(image.getAttribute('src'), response.url).href,
      };
    });
  }

  function renderFullProjects() {
    const selected = fullDraft().selected;
    const query = $('#fullSearch').value.trim().toLocaleLowerCase('ru');
    const filtered = (albumProjects || []).filter(p => (p.name + ' ' + p.city + ' ' + p.year + ' ' + p.id).toLocaleLowerCase('ru').includes(query));
    $('#fullProjects').innerHTML = filtered.map(p => `<label class="full-project"><img src="${esc(p.thumbnail || p.photo)}" alt="" loading="lazy">
      <span><input type="checkbox" value="${esc(p.id)}" ${selected.has(p.id) ? 'checked' : ''}>${esc(p.name)}
      <br><small>${esc([p.city, p.year].filter(Boolean).join(' · '))}</small></span></label>`).join('') ||
      '<p class="muted">Объекты не найдены.</p>';
    $('#fullCount').textContent = 'Выбрано: ' + selected.size + ' из ' + (albumProjects?.length || 0);
  }

  let visualLoading = false;
  function renderFullVisual() {
    const visuals = fullDraft().visuals;
    $('#fullVisual').innerHTML = visuals.length ? visuals.map((url, index) =>
      `<figure class="full-visual-item"><img src="${esc(url)}" alt="Визуализация ${index + 1}">
      <figcaption>${index + 1} / 3<button type="button" data-remove-visual="${index}" aria-label="Удалить визуализацию ${index + 1}" ${fullExporting || visualLoading ? 'disabled' : ''}>Удалить</button></figcaption></figure>`).join('') :
      'Загрузите до трёх визуализаций объекта';
    $('#fullRemove').hidden = !visuals.length;
    $('#fullFile').disabled = fullExporting || visualLoading || visuals.length >= 3;
    $('#fullRemove').disabled = fullExporting || visualLoading;
  }

  function renderFullPartner() {
    const partner = fullDraft().partner;
    $('#fullPartner').checked = partner;
    const label = $('#fullPartnerCompany');
    label.hidden = !partner;
    label.textContent = KP.meta.client?.trim() || 'Введите название компании в поле «Заказчик» обычного КП.';
  }
  $('#fullPartner').addEventListener('change', e => {
    fullDraft().partner = e.target.checked;
    renderFullPartner();
    $('#fullStatus').textContent = '';
  });

  $('#kpFull').addEventListener('click', async () => {
    if (!KP.lines.length) { toast('В КП нет позиций'); return; }
    $('#fullSearch').value = '';
    $('#fullStatus').textContent = '';
    $('#fullSpec').textContent = `Позиций: ${KP.lines.length} · итого ${fmt(kpTotal())} ₽`;
    renderFullVisual();
    renderFullPartner();
    openSheet('#fullKp');
    if (!albumProjects) {
      $('#fullProjects').textContent = 'Загружаем проекты…';
      try {
        albumLoading ||= loadAlbumProjects();
        albumProjects = await albumLoading;
      } catch {
        $('#fullProjects').textContent = 'Альбом недоступен. Откройте полное КП ещё раз, чтобы повторить.';
        return;
      } finally { albumLoading = null; }
    }
    renderFullProjects();
  });
  $('#fullSearch').addEventListener('input', () => { if (albumProjects) renderFullProjects(); });
  $('#fullProjects').addEventListener('change', e => {
    const input = e.target;
    if (!input.matches('input[type=checkbox]')) return;
    const selected = fullDraft().selected;
    if (input.checked) selected.add(input.value);
    else selected.delete(input.value);
    $('#fullCount').textContent = 'Выбрано: ' + selected.size + ' из ' + (albumProjects?.length || 0);
  });
  let visualRequest = 0;
  $('#fullFile').addEventListener('change', async e => {
    const files = Array.from(e.target.files);
    e.target.value = '';
    if (!files.length || fullExporting || visualLoading) return;
    const draft = fullDraft();
    if (draft.visuals.length + files.length > 3) {
      $('#fullStatus').textContent = 'Можно добавить не более трёх фото. Сейчас загружено: ' + draft.visuals.length + '.';
      return;
    }
    const request = ++visualRequest;
    const urls = [];
    visualLoading = true;
    renderFullVisual();
    $('#fullStatus').textContent = 'Загружаем визуализации…';
    try {
      for (const file of files) {
        if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 25 * 1024 * 1024)
          throw new Error('Выберите JPG или PNG размером до 25 МБ каждый.');
        const url = URL.createObjectURL(file);
        urls.push(url);
        const img = new Image();
        img.src = url;
        await img.decode();
      }
      if (request !== visualRequest || draft !== fullDraft()) return;
      draft.visuals.push(...urls);
      urls.length = 0;
      $('#fullStatus').textContent = '';
    } catch (error) {
      if (request === visualRequest && draft === fullDraft())
        $('#fullStatus').textContent = error.message || 'Не удалось открыть изображение.';
    } finally {
      urls.forEach(url => URL.revokeObjectURL(url));
      visualLoading = false;
      renderFullVisual();
    }
  });
  $('#fullVisual').addEventListener('click', e => {
    const button = e.target.closest('[data-remove-visual]');
    if (!button || fullExporting || visualLoading) return;
    const index = Number(button.dataset.removeVisual);
    const removed = fullDraft().visuals.splice(index, 1);
    removed.forEach(url => URL.revokeObjectURL(url));
    renderFullVisual();
  });
  $('#fullRemove').addEventListener('click', () => {
    if (fullExporting || visualLoading) return;
    visualRequest++;
    fullDraft().visuals.forEach(url => URL.revokeObjectURL(url));
    fullDraft().visuals = [];
    renderFullVisual();
  });

  function fullQuoteData() {
    const m = KP.meta;
    const draft = fullDraft();
    const manager = S.manager;
    const company = (draft.partner ? m.client : S.company)?.trim() || '';
    const houseBrand = /система[\s«»"-]*арт|sysart(?:spb)?\.(?:ru|com)/iu;
    if (draft.partner && !company) {
      throw new Error('Введите название компании в поле «Заказчик» обычного КП.');
    }
    const signature = [manager.name, manager.title, company, manager.phone, manager.email].filter(Boolean);
    return {
      ...m, date: fmtDate(m.date), visual: draft.visuals[0] || '', visuals: [...draft.visuals],
      contacts: [manager.phone, manager.email].filter(value => value && (!draft.partner || !houseBrand.test(value))),
      partner: draft.partner, company,
      projects: (albumProjects || []).filter(p => draft.selected.has(p.id)),
      items: KP.lines.map(l => ({
        name: lineTitle(l), unit: l.unit, qty: l.qty, price: fmt(lineUnitPrice(l)), sum: fmt(lineSum(l)),
        photo: quotePhoto(l),
      })),
      total: fmt(kpTotal()), tax: S.vat ? 'В том числе НДС 22 %: ' + fmt(kpTotal() * 22 / 122) + ' ₽' : 'Без НДС',
      terms: docTerms(), signature: draft.partner ? signature.filter(value => !houseBrand.test(value)) : signature,
    };
  }

  function buildFullPdf(data) {
    buildDoc(data);
    const doc = $('#print .doc');
    doc.classList.add('full-print');
    const spec = document.createElement('section');
    spec.className = 'doc-spec';
    spec.innerHTML = '<header class="full-spec-head"><div class="doc-kicker">02 / Оборудование</div><h2>Спецификация светильников</h2></header>';
    spec.append(doc.querySelector('.doc-body'));
    const visuals = data.visuals || (data.visual ? [data.visual] : []);
    const heading = doc.querySelector('.doc-head');
    if (data.partner) {
      heading.querySelector('.doc-head-row').innerHTML = `<strong class="full-brand">${esc(data.company)}</strong><div class="doc-contacts">${data.contacts.map(esc).join('<br>')}</div>`;
      heading.querySelector('.doc-kicker').textContent = 'Оборудование для архитектурного освещения';
    }
    const header = heading.outerHTML;
    const info = doc.querySelector('.doc-info').outerHTML;
    const visualTitle = data.object?.trim() ? 'Визуализация: ' + data.object.trim() : 'Визуализация';
    doc.innerHTML = (visuals.length ? visuals : ['']).map((visual, index) => `<section class="full-cover">
      ${header}${info}<div class="full-cover-body">
      <div class="full-cover-label"><h3 class="full-visual-title">${esc(visualTitle)}</h3>${visuals.length > 1 ? `<span>${index + 1} / ${visuals.length}</span>` : ''}</div>
      ${visual ? `<img class="full-cover-image" src="${esc(visual)}" alt="Визуализация объекта ${index + 1}">` : '<div class="full-cover-placeholder">Место для визуализации объекта</div>'}
      </div><footer class="full-cover-footer"><b>${esc(data.company)}</b><span>КП № ${esc(data.number)} · ${esc(data.date)}</span></footer>
      </section>`).join('');
    doc.append(spec);
    if (data.projects.length) doc.insertAdjacentHTML('beforeend', `<section class="full-portfolio">
      <div class="doc-kicker">03 / Портфолио</div><h2>Примеры выполненных работ</h2>
      ${data.projects.map(p => `<article class="full-case"><img src="${esc(p.photo)}" alt="">
        <p><b>${esc(p.name)}</b></p><p>${esc([p.city, p.year].filter(Boolean).join(' · '))}</p></article>`).join('')}
      </section>`);
  }

  async function exportFullQuote(format) {
    if (fullExporting || visualLoading || !KP.lines.length) return;
    fullExporting = true;
    const controls = [$('#fullPdf'), $('#fullWord'), $('#fullFile'), $('#fullRemove'), $('#fullPartner')];
    controls.forEach(control => { control.disabled = true; });
    renderFullVisual();
    $('#fullStatus').textContent = 'Готовим документ…';
    try {
      if (!await prepareQuoteExport()) return;
      await sendKpMail();
      const data = fullQuoteData();
      const name = 'Полное ' + kpFileName('', data.partner ? 'КП ' + data.company : undefined);
      if (format === 'pdf') {
        buildFullPdf(data);
        await printPrepared(name);
      } else {
        const { buildFullWord } = await import('./full-word.mjs?v=2026111201');
        download(await buildFullWord(data), name + '.docx');
      }
      $('#fullStatus').textContent = '';
    } catch (error) {
      $('#fullStatus').textContent = 'Не удалось сформировать документ. ' + (error.message || 'Попробуйте ещё раз.');
    } finally {
      fullExporting = false;
      controls.forEach(control => { control.disabled = false; });
      renderFullVisual();
    }
  }
  $('#fullPdf').addEventListener('click', () => exportFullQuote('pdf'));
  $('#fullWord').addEventListener('click', () => exportFullQuote('word'));

  // ---------- Уведомления ----------
  let toastT;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('show'), 2200);
  }
})();
