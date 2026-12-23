// Currency Converter - reference rates fetched from ExchangeRate-API
const API_URL = 'https://open.er-api.com/v6/latest/EGP';
// Backup source (free, no key, CC0). Used only when the main source fails.
const BACKUP_URLS = [
    'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/egp.json',
    'https://latest.currency-api.pages.dev/v1/currencies/egp.json'
];

const TEXT = {
    en: {
        title: 'Currency Converter', subtitle: 'Live Currency Exchange', reset: 'Reset 🔄', from: 'From', to: 'To',
        amount: 'Amount', converted: 'Converted Amount', convert: 'Convert', done: '✓ Converted', history: 'Recent Calculations',
        clear: 'Clear History', recent: 'Recent', empty: 'No calculations yet.', currency: 'Currency',
        search: 'Search: USD, yen, ين', tableSearch: 'Search currencies...', noResults: 'No results',
        retry: 'Retry', note: 'Indicative rates, updated once a day. Bank rates may differ.',
        loading: 'Loading exchange rates...', wait: 'Please wait', unavailable: 'Exchange rates are currently unavailable',
        press: 'Press Convert to see the result', invalid: 'Please enter a valid amount',
        loadError: 'Could not load live rates. Check your connection.',
        updated: d => `Rates updated: ${d}`, saved: d => `Offline: showing saved rates from ${d}`,
        tableTitle: c => `Exchange Rates Against ${c}`, rateHeader: c => `Exchange Rate (${c} per 1 unit)`
    },
    ar: {
        title: 'محول العملات', subtitle: 'تحويل العملات', reset: 'إعادة ضبط 🔄', from: 'من', to: 'إلى',
        amount: 'المبلغ', converted: 'المبلغ بعد التحويل', convert: 'تحويل', done: '✓ تم التحويل', history: 'آخر العمليات',
        clear: 'مسح السجل', recent: 'حديثًا', empty: 'لا توجد عمليات بعد.', currency: 'العملة',
        search: 'ابحث: USD، yen، ين', tableSearch: 'ابحث عن عملة...', noResults: 'لا توجد نتائج',
        retry: 'إعادة المحاولة', note: 'الأسعار استرشادية وتتحدث مرة يوميًا، وقد تختلف أسعار البنوك.',
        loading: 'جارٍ تحميل الأسعار...', wait: 'انتظر قليلًا', unavailable: 'الأسعار غير متاحة حاليًا',
        press: 'اضغط «تحويل» لعرض النتيجة', invalid: 'من فضلك أدخل مبلغًا صحيحًا',
        loadError: 'تعذر تحميل الأسعار. تأكد من الاتصال بالإنترنت.',
        updated: d => `آخر تحديث للأسعار: ${d}`, saved: d => `لا يوجد اتصال: أسعار محفوظة بتاريخ ${d}`,
        tableTitle: c => `أسعار العملات مقابل ${c}`, rateHeader: c => `السعر (${c} لكل وحدة)`
    }
};

const $ = id => document.getElementById(id);
const fromSelect = $('fromCurrency');
const toSelect = $('toCurrency');
const fromSearch = $('fromSearch');
const toSearch = $('toSearch');
const tableSearch = $('tableSearch');
const amountInput = $('amountInput');
const resultOutput = $('resultOutput');

// Read/write localStorage safely (it can be blocked or hold bad data)
function loadSaved(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

const exchangeData = {};
const savedHistory = loadSaved('history', []);
let conversionHistory = Array.isArray(savedHistory) ? savedHistory.slice(0, 5) : [];
let lang = loadSaved('lang', 'en') === 'ar' ? 'ar' : 'en';
let ratesLoaded = false;
let ratesTime = '';
let status = 'loading'; // loading | live | saved | error
let hasResult = false;  // true only after the user presses Convert

const text = key => TEXT[lang][key];
const englishNames = new Intl.DisplayNames(['en'], { type: 'currency' });
const arabicNames = new Intl.DisplayNames(['ar'], { type: 'currency' });
const nameOf = code => (lang === 'ar' ? arabicNames : englishNames).of(code);

function flagFor(code) {
    if (code.startsWith('X') || code === 'ANG') return '🌐';
    return String.fromCodePoint(...[...code.slice(0, 2)].map(c => 127397 + c.charCodeAt(0)));
}

// Amounts below 1 keep 4 significant digits, so they never show as 0.00
function formatAmount(value, code, useGrouping = true) {
    let max = new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits;
    let min = max;
    if (value > 0 && value < 1) {
        max = Math.min(20, 3 - Math.floor(Math.log10(value)));
        min = Math.min(min, max);
    }
    return value.toLocaleString('en', { minimumFractionDigits: min, maximumFractionDigits: max, useGrouping });
}

function formatRate(value) {
    return value >= 1 ? value.toFixed(4) : value.toLocaleString('en', { maximumSignificantDigits: 4 });
}

function matches(code, query) {
    return `${code} ${englishNames.of(code)} ${arabicNames.of(code)}`.toLowerCase().includes(query.trim().toLowerCase());
}

// Fill a list according to its search box; show "No results" when nothing matches
function fillSelect(select, search, keep = select.value) {
    if (!ratesLoaded) return;
    const q = search.value.trim().toUpperCase();
    const codes = Object.keys(exchangeData)
        .filter(code => matches(code, search.value))
        .sort((a, b) => Number(b.startsWith(q)) - Number(a.startsWith(q)) || a.localeCompare(b));
    $(search.id + 'Empty').hidden = codes.length > 0;
    select.disabled = codes.length === 0;
    if (codes.length) {
        select.replaceChildren(...codes.map(code => new Option(`${code} - ${nameOf(code)}`, code)));
        select.value = codes.includes(keep) ? keep : codes[0];
    }
    $('convertBtn').disabled = fromSelect.disabled || toSelect.disabled;
}

function fillLists() {
    fillSelect(fromSelect, fromSearch);
    fillSelect(toSelect, toSearch);
}

function renderStatus() {
    const messages = {
        loading: text('loading'),
        error: text('loadError'),
        live: ratesTime && text('updated')(new Date(ratesTime).toLocaleString(lang === 'ar' ? 'ar-EG' : undefined)),
        saved: ratesTime && text('saved')(new Date(ratesTime).toLocaleString(lang === 'ar' ? 'ar-EG' : undefined))
    };
    $('lastUpdated').textContent = messages[status];
    $('retryBtn').hidden = status !== 'saved' && status !== 'error';
}

function renderResult() {
    renderResultText();
    renderConvertButton();
}

function renderResultText() {
    const rateText = $('exchangeRateText');
    const finalText = $('finalResultText');
    resultOutput.value = '';
    if (!ratesLoaded) {
        rateText.textContent = status === 'error' ? text('unavailable') : text('loading');
        finalText.textContent = status === 'error' ? '—' : text('wait');
        return;
    }
    const amount = Number.parseFloat(amountInput.value);
    if (!hasResult || !Number.isFinite(amount) || amount < 0) {
        rateText.textContent = hasResult ? text('invalid') : text('press');
        finalText.textContent = '—';
        return;
    }
    const from = fromSelect.value;
    const to = toSelect.value;
    if (!exchangeData[from] || !exchangeData[to]) return;
    const unitRate = exchangeData[to].rate / exchangeData[from].rate;
    const converted = amount * unitRate;
    resultOutput.value = formatAmount(converted, to, false);
    rateText.textContent = `1 ${from} = ${formatRate(unitRate)} ${to}`;
    finalText.textContent = `${formatAmount(converted, to)} ${to}`;
}

// The button says "Converted" while the shown result matches the inputs
function renderConvertButton() {
    const done = hasResult && resultOutput.value !== '';
    $('convertBtn').textContent = text(done ? 'done' : 'convert');
    $('convertBtn').classList.toggle('done', done);
}

function renderRatesTable() {
    const body = $('ratesTableBody');
    body.replaceChildren();
    if (!ratesLoaded) return;
    const base = fromSelect.value;
    $('tableTitle').textContent = text('tableTitle')(base);
    $('rateHeader').textContent = text('rateHeader')(base);
    const codes = Object.keys(exchangeData).filter(code => code !== base && matches(code, tableSearch.value));
    codes.forEach(code => {
        const row = body.insertRow();
        row.innerHTML = `<td><div class="currency-cell"><span>${flagFor(code)}</span><span></span></div></td>
            <td class="buy-rate">${formatRate(exchangeData[base].rate / exchangeData[code].rate)}</td>`;
        row.querySelector('.currency-cell span:last-child').textContent = `${code} - ${nameOf(code)}`;
    });
    if (!codes.length) {
        const cell = body.insertRow().insertCell();
        cell.colSpan = 2;
        cell.textContent = text('noResults');
    }
}

function renderHistory() {
    const list = $('historyList');
    list.replaceChildren();
    const items = conversionHistory.length ? conversionHistory : [null];
    items.forEach(item => {
        const li = document.createElement('li');
        li.className = item ? 'history-item' : 'empty-history';
        if (item) {
            li.innerHTML = '<span dir="ltr"></span><span style="opacity:0.6;"></span>';
            li.firstChild.textContent = item;
            li.lastChild.textContent = text('recent');
        } else {
            li.textContent = text('empty');
        }
        list.appendChild(li);
    });
}

function applyLanguage() {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.title = text('title');
    document.querySelectorAll('[data-text]').forEach(el => el.textContent = text(el.dataset.text));
    fromSearch.placeholder = toSearch.placeholder = text('search');
    tableSearch.placeholder = text('tableSearch');
    $('langBtn').textContent = lang === 'ar' ? 'EN' : 'عربي';
    fillLists();
    renderStatus();
    renderResult();
    renderRatesTable();
    renderHistory();
}

// Use a set of rates (from the API or from the saved copy)
function useRates(data) {
    Object.entries(data.rates).forEach(([code, rate]) => {
        if (typeof rate === 'number' && rate > 0) exchangeData[code] = { rate };
    });
    const firstTime = !ratesLoaded;
    ratesLoaded = true;
    ratesTime = data.time_last_update_utc;
    // On the first fill keep the choices already shown in the page
    if (firstTime) fillLists();
}

const FRESH_MS = 60 * 60 * 1000; // the provider updates once a day, so don't ask more than once an hour

async function fetchJson(url) {
    const options = typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(8000) } : {};
    const response = await fetch(url, options);
    if (!response.ok) throw new Error(`HTTP error: ${response.status}`);
    return response.json();
}

// Main source: open.er-api.com
async function fetchMainRates() {
    const data = await fetchJson(API_URL);
    if (data.result !== 'success' || !data.rates || !(data.rates.USD > 0)) throw new Error('Invalid API response');
    return { rates: data.rates, time_last_update_utc: data.time_last_update_utc };
}

// Backup source: same meaning (how much of each currency 1 EGP buys), different format
async function fetchBackupRates() {
    let lastError;
    for (const url of BACKUP_URLS) {
        try {
            const data = await fetchJson(url);
            const table = data && data.egp;
            if (!table || !(table.usd > 0) || Number.isNaN(Date.parse(data.date))) throw new Error('Invalid backup response');
            const known = typeof Intl.supportedValuesOf === 'function' ? new Set(Intl.supportedValuesOf('currency')) : null;
            const rates = { EGP: 1 };
            Object.entries(table).forEach(([code, rate]) => {
                const upper = code.toUpperCase();
                // The backup also has crypto and old currencies; keep real ISO currencies only
                const isCurrency = /^[A-Z]{3}$/.test(upper) && (known ? known.has(upper) : englishNames.of(upper) !== upper);
                if (isCurrency && typeof rate === 'number' && rate > 0) rates[upper] = rate;
            });
            return { rates, time_last_update_utc: new Date(`${data.date}T00:00:00Z`).toUTCString() };
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError;
}

async function loadExchangeRates(force = true) {
    // Recent saved rates are enough; this also avoids the provider's 20-minute block after too many requests
    const fetchedAt = loadSaved('ratesFetchedAt', 0);
    if (!force && ratesLoaded && Date.now() - fetchedAt < FRESH_MS) {
        status = 'live';
        renderStatus();
        return;
    }
    try {
        let data;
        try {
            data = await fetchMainRates();
        } catch (mainError) {
            console.warn('Main rates source failed, trying the backup:', mainError);
            data = await fetchBackupRates();
        }
        useRates(data);
        status = 'live';
        save('ratesFetchedAt', Date.now());
        save('rates', data);
        fillLists();
    } catch (error) {
        console.error('Could not load exchange rates:', error);
        status = ratesLoaded ? 'saved' : 'error';
    }
    renderStatus();
    renderResult();
    renderRatesTable();
}

function clearResult() {
    hasResult = false;
    renderResult();
}

function selectionChanged() {
    clearResult();
    renderRatesTable();
}

function convert() {
    if (!ratesLoaded || $('convertBtn').disabled) return;
    hasResult = true;
    renderResult();
    const amount = Number.parseFloat(amountInput.value);
    if (!(amount > 0) || !resultOutput.value) return;
    const record = `${amount} ${fromSelect.value} ➔ ${resultOutput.value} ${toSelect.value}`;
    if (conversionHistory[0] === record) return;
    conversionHistory = [record, ...conversionHistory].slice(0, 5);
    save('history', conversionHistory);
    renderHistory();
}

// Show the full lists again
function resetSearches() {
    fromSearch.value = toSearch.value = '';
    fillLists();
}

$('convertBtn').addEventListener('click', convert);
$('retryBtn').addEventListener('click', () => loadExchangeRates(true));
$('swapBtn').addEventListener('click', () => {
    resetSearches();
    [fromSelect.value, toSelect.value] = [toSelect.value, fromSelect.value];
    selectionChanged();
});
$('resetBtn').addEventListener('click', () => {
    resetSearches();
    amountInput.value = 1000;
    fromSelect.value = 'EGP';
    toSelect.value = 'USD';
    selectionChanged();
});
$('langBtn').addEventListener('click', () => {
    lang = lang === 'ar' ? 'en' : 'ar';
    save('lang', lang);
    applyLanguage();
});
$('themeToggleBtn').addEventListener('click', () => {
    const isDark = document.body.classList.toggle('dark-mode');
    $('themeToggleBtn').textContent = isDark ? '☀️' : '🌙';
    save('darkMode', isDark);
});
$('copyBtn').addEventListener('click', async () => {
    if (!resultOutput.value) return;
    try {
        await navigator.clipboard.writeText(resultOutput.value);
        $('copyBtn').textContent = '✅';
        setTimeout(() => $('copyBtn').textContent = '📋', 1200);
    } catch (error) {
        console.error('Copy failed:', error);
    }
});
$('clearHistoryBtn').addEventListener('click', () => {
    conversionHistory = [];
    save('history', conversionHistory);
    renderHistory();
});
fromSelect.addEventListener('change', selectionChanged);
toSelect.addEventListener('change', clearResult);
fromSearch.addEventListener('input', () => { fillSelect(fromSelect, fromSearch); selectionChanged(); });
toSearch.addEventListener('input', () => { fillSelect(toSelect, toSearch); clearResult(); });
tableSearch.addEventListener('input', renderRatesTable);
amountInput.addEventListener('input', clearResult);
amountInput.addEventListener('keydown', event => { if (event.key === 'Enter') convert(); });
// Stop the mouse wheel from silently changing the amount
amountInput.addEventListener('wheel', () => amountInput.blur(), { passive: true });

if (loadSaved('darkMode', false) === true) {
    document.body.classList.add('dark-mode');
    $('themeToggleBtn').textContent = '☀️';
}

// Show the saved rates first (works offline), then ask for the latest ones
const cached = loadSaved('rates', null);
if (cached?.rates?.EGP) useRates(cached);
applyLanguage();
loadExchangeRates(false);
setInterval(() => loadExchangeRates(false), 6 * 60 * 60 * 1000);
