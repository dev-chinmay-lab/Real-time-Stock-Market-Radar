
const ALPHA_VANTAGE_KEY = 'R12XA0R2AJP7XXGX'; 
const MAX_CALLS_PER_MIN = 4; 

const callTimestamps = [];
function canMakeCall() {
  const now = Date.now();
  while (callTimestamps.length && now - callTimestamps[0] > 60000) callTimestamps.shift();
  return callTimestamps.length < MAX_CALLS_PER_MIN;
}
function noteCall() {
  callTimestamps.push(Date.now());
}

const apiStatusEl = document.getElementById('apiStatus');
const formMessage = document.getElementById('formMessage');
const activityList = document.getElementById('activityList');
const watchlistBody = document.getElementById('watchlistBody');
const newsList = document.getElementById('newsList');

const ovSymbol = document.getElementById('ovSymbol');
const ovPrice = document.getElementById('ovPrice');
const ovChange = document.getElementById('ovChange');
const ovVol = document.getElementById('ovVol');

const symbolInput = document.getElementById('symbolInput');
const intervalSelect = document.getElementById('intervalSelect');

function log(msg, isError=false) {
  const li = document.createElement('li');
  li.textContent = `${new Date().toLocaleTimeString()} — ${msg}`;
  if (isError) li.style.color = 'var(--danger)';
  activityList.prepend(li);
}

function buildAVUrl(params){
  const base = 'https://www.alphavantage.co/query?';
  params.apikey = ALPHA_VANTAGE_KEY;
  return base + new URLSearchParams(params).toString();
}

async function waitForRateSlot(){
  let checks = 0;
  while(!canMakeCall()){
    checks++;
    if(checks === 1) {
      const waitMsg = 'Local throttle: waiting to avoid rate-limit (try again in a moment).';
      formMessage.textContent = waitMsg;
      log(waitMsg, true);
    }
    await new Promise(r=>setTimeout(r, 1200));
  }
}

function symbolVariants(raw){
  const s = raw.trim();
  const base = s.replace(/\s+/g,'').toUpperCase();
  const variants = [base];
  if(!base.includes('.NS') && !base.includes('.BSE') && !base.includes('.BOM')){
    variants.push(base + '.NS', base + '.BSE', base + '.BOM');
  }
  variants.push('NSE:'+base, 'BSE:'+base);
  return [...new Set(variants)];
}

async function fetchJsonUrl(url){
  await waitForRateSlot();
  noteCall();
  const res = await fetch(url);
  if(!res.ok) throw new Error('Network response not OK');
  const data = await res.json();
  if(data.Note) throw new Error(data.Note);
  if(data['Error Message']) throw new Error(data['Error Message']);
  return data;
}

function findTimeSeriesKey(data){
  for(const k of Object.keys(data||{})){
    if(k.toLowerCase().includes('time series')) return k;
  }
  return null;
}

function seriesToArrays(tsObj, maxPoints=200){
  const entries = Object.entries(tsObj || {});
  entries.sort((a,b)=> new Date(a[0]) - new Date(b[0]));
  const sliced = entries.slice(-maxPoints);
  const labels = sliced.map(e=>e[0]);
  const data = sliced.map(e=> parseFloat(e[1]['4. close']));
  const volumes = sliced.map(e=> parseInt(e[1]['5. volume'] || 0,10));
  return {labels,data,volumes};
}

const ctx = document.getElementById('priceChart').getContext('2d');
const priceChart = new Chart(ctx, {
  type: 'line',
  data: {
    labels: [],
    datasets: [{ label: 'Price', data: [], borderColor: '#d32f2f', backgroundColor: 'rgba(211,47,47,0.06)', tension: 0.2 }]
  },
  options: {
    animation: false,
    maintainAspectRatio: false,
    scales: {
      x: { display: true, ticks: { maxRotation: 45, minRotation: 30 } },
      y: { display: true }
    },
    plugins: { legend: { display: true } }
  }
});

function updateOverview(symbol, price, changePct, vol){
  ovSymbol.textContent = symbol;
  ovPrice.textContent = (price==null) ? '—' : price.toFixed(2);
  if(changePct==null) ovChange.textContent = '—';
  else {
    ovChange.textContent = (changePct>=0? '+' : '') + changePct.toFixed(2) + '%';
    ovChange.className = 'value ' + (changePct >= 0 ? 'positive' : 'negative');
  }
  ovVol.textContent = vol ? vol.toLocaleString() : '—';
}

function addToWatchlist(symbol, price, changePct, updated){
  if(watchlistBody.children.length===1 && watchlistBody.children[0].children.length===1){
    watchlistBody.innerHTML = '';
  }
  const tr = document.createElement('tr');
  tr.innerHTML = `<td>${symbol}</td><td>${price!=null?price.toFixed(2):'—'}</td><td class="small">${changePct!=null? (changePct>0? '+'+changePct.toFixed(2)+'%':changePct.toFixed(2)+'%') : '—'}</td><td class="small">${updated||'—'}</td><td><button class="btn btn-ghost remove">Remove</button></td>`;
  watchlistBody.prepend(tr);
  tr.querySelector('.remove').addEventListener('click', ()=> tr.remove());
}

function renderChart(labels, data){
  priceChart.data.labels = labels.map(l=> {
    const d = new Date(l);
    return isNaN(d.getTime()) ? l : d.toLocaleTimeString();
  });
  priceChart.data.datasets[0].data = data;
  if(data.length>1){
    const first = data[0], last = data[data.length-1];
    priceChart.data.datasets[0].borderColor = last < first ? '#d32f2f' : '#0b8f4a';
  }
  priceChart.update();
}

async function fetchGlobalQuoteFor(raw){
  const variants = symbolVariants(raw);
  let lastErr = null;
  for(const s of variants){
    try{
      const url = buildAVUrl({function:'GLOBAL_QUOTE', symbol: s});
      const data = await fetchJsonUrl(url);
      if(data && data['Global Quote'] && Object.keys(data['Global Quote']).length>0){
        return {symbolUsed: s, quote: data['Global Quote']};
      }
    }catch(e){ lastErr = e; await new Promise(r=>setTimeout(r,400)); }
  }
  throw lastErr || new Error('No global quote found');
}

async function fetchTimeSeriesFor(rawSymbol, interval){
  const variants = symbolVariants(rawSymbol);
  let lastErr = null;
  for(const s of variants){
    try{
      let fn, params = {};
      if(interval === 'DAILY'){
        fn = 'TIME_SERIES_DAILY_ADJUSTED';
        params = {function: fn, symbol: s, outputsize: 'compact'};
      } else {
        fn = 'TIME_SERIES_INTRADAY';
        params = {function: fn, symbol: s, interval: interval, outputsize: 'compact'};
      }
      const url = buildAVUrl(params);
      const data = await fetchJsonUrl(url);
      const key = findTimeSeriesKey(data);
      if(key){
        return {symbolUsed: s, timeSeries: data[key]};
      }
      lastErr = new Error('No time series for ' + s);
    }catch(e){
      lastErr = e;
      if(e.message && e.message.toLowerCase().includes('note')) {
        throw e;
      }
      await new Promise(r=>setTimeout(r,600));
    }
  }
  throw lastErr || new Error('No time series found for ' + rawSymbol);
}

async function fetchNewsFor(symbol){
  newsList.innerHTML = '<li class="small">Loading news...</li>';
  try{
    const url = buildAVUrl({function: 'NEWS_SENTIMENT', tickers: symbol});
    const data = await fetchJsonUrl(url);
    const items = data.feed || data['feed'] || [];
    if(items && items.length){
      newsList.innerHTML = '';
      items.slice(0,8).forEach(it=>{
        const li = document.createElement('li');
        li.innerHTML = `<strong style="color:var(--accent)">${it.title || it.headline}</strong><div class="small">${it.time_published ? new Date(it.time_published).toLocaleString() : ''}</div>`;
        newsList.appendChild(li);
      });
      return;
    }
  }catch(e){
    log('News (AV) error: ' + (e.message || e), true);
  }

  try{
    const q = symbol.replace(/\..+$/,'');
    const fallback = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=5&newsCount=5`;
    const res = await fetch(fallback);
    const jd = await res.json();
    const news = jd.news || jd.quotes?.[0]?.news || [];
    newsList.innerHTML = '';
    news.slice(0,6).forEach(n=>{
      const li = document.createElement('li');
      li.innerHTML = `<strong style="color:var(--accent)">${n.title || n.headline}</strong><div class="small">${n.publisher||''} • ${n.providerPublishTime? new Date(n.providerPublishTime*1000).toLocaleString():''}</div>`;
      newsList.appendChild(li);
    });
    if(news.length===0) newsList.innerHTML = '<li class="small">No news found.</li>';
  }catch(e){
    newsList.innerHTML = '<li class="small">News fallback error: ' + (e.message || '') + '</li>';
    log('News fallback error: ' + (e.message || ''), true);
  }
}

document.getElementById('searchForm').addEventListener('submit', async (ev)=>{
  ev.preventDefault();
  const raw = symbolInput.value.trim();
  const interval = intervalSelect.value;
  if(!raw) { formMessage.textContent = 'Enter a symbol (e.g., RELIANCE or AAPL)'; return; }
  formMessage.textContent = 'Loading...';
  try{
    log('Trying time series for ' + raw);
    const tsResp = await fetchTimeSeriesFor(raw, interval);
    const {labels, data, volumes} = seriesToArrays(tsResp.timeSeries, 300);
    renderChart(labels, data);

    let price = null, prevClose = null, vol = null;
    try{
      const g = await fetchGlobalQuoteFor(tsResp.symbolUsed);
      const q = g.quote;
      price = parseFloat(q['05. price'] || Object.values(tsResp.timeSeries).slice(-1)[0]['4. close']);
      prevClose = parseFloat(q['08. previous close'] || 0);
      vol = q['06. volume'] || Object.values(tsResp.timeSeries).slice(-1)[0]['5. volume'];
    }catch(e){
      const last = data[data.length-1];
      price = last;
      vol = volumes[volumes.length-1];
      log('Global quote error (fallback): ' + (e.message||e), true);
    }

    const changePct = prevClose ? ((price - prevClose)/prevClose * 100) : null;
    updateOverview(tsResp.symbolUsed, price, changePct, vol);
    addToWatchlist(tsResp.symbolUsed, price, changePct, labels[labels.length-1]);
    fetchNewsFor(tsResp.symbolUsed).catch(()=>{});
    formMessage.textContent = 'Loaded';
    log('Loaded ' + tsResp.symbolUsed);
  }catch(e){
    formMessage.textContent = 'Error: ' + (e.message || e);
    log('Error fetching data: ' + (e.message || e), true);
  }
});

document.getElementById('clearBtn').addEventListener('click', ()=> {
  symbolInput.value = '';
  formMessage.textContent = '';
});

async function testApiKey(){
  if(!ALPHA_VANTAGE_KEY || ALPHA_VANTAGE_KEY === 'YOUR_API_KEY_GOES_HERE'){
    apiStatusEl.textContent = 'Missing API key';
    apiStatusEl.style.color = 'var(--danger)';
    log('API key is missing — paste your Alpha Vantage key into app.js', true);
    return;
  }
  try{
    const url = buildAVUrl({function:'GLOBAL_QUOTE', symbol:'IBM'});
    const data = await fetchJsonUrl(url);
    apiStatusEl.textContent = 'Connected';
    apiStatusEl.style.color = 'var(--accent)';
    log('Alpha Vantage connection OK');
  }catch(e){
    apiStatusEl.textContent = 'Connected (limited)';
    apiStatusEl.style.color = 'var(--accent)';
    log('API test warning: ' + (e.message || e), true);
  }
}

testApiKey();
