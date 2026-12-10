'use strict';

const { execFile, spawn } = require('node:child_process');
const dns = require('node:dns');
const net = require('node:net');
const os = require('node:os');
const { performance } = require('node:perf_hooks');
const si = require('systeminformation');

const SAMPLE_COUNT = 20;
const PROBE_CONCURRENCY = 4;
const PROBE_TIMEOUT_MS = 2200;
const OP_TIMEOUT_MS = 8000;
const BYTES = 5_000_000;
const BASE = 'https://speed.cloudflare.com';
const PUBLIC_IP_URL = 'https://ipwho.is/';

function metric(value, unit, source, method, status = value === null ? 'unavailable' : 'ok', samples = null, extra = {}) {
  return { value, unit, source, method, samples, status, ...extra };
}
function limited(promise, ms, message = 'Tempo limite excedido') {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
}
function runFile(file, args, timeout = 4000) {
  return new Promise((resolve, reject) => execFile(file, args, { timeout, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout) => error ? reject(error) : resolve(stdout)));
}
async function linuxWifiSignal(iface, command = runFile) {
  for (const [file, args, pattern] of [
    ['iw', ['dev', iface, 'link'], /signal:\s*(-?\d+(?:\.\d+)?)\s*dBm/i],
    ['iwconfig', [iface], /signal\s+level[=:]\s*(-?\d+(?:\.\d+)?)\s*dBm/i],
  ]) {
    try {
      const match = (await command(file, args)).match(pattern);
      if (match) return { value: Number(match[1]), source: file === 'iw' ? 'iw dev link' : 'iwconfig' };
    } catch { /* Try the next OS-provided source. */ }
  }
  return { value: null, source: 'iw / iwconfig' };
}
async function windowsWifiQuality(iface, command = runFile) {
  const script = '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding; netsh wlan show interfaces';
  const output = await command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], 3500);
  let selected = false;
  for (const line of output.split(/\r?\n/)) {
    const name = line.match(/^\s*(?:Name|Nome)\s*:\s*(.*?)\s*$/i);
    if (name) selected = name[1].toLocaleLowerCase() === iface.toLocaleLowerCase();
    const signal = line.match(/^\s*(?:Signal|Sinal)\s*:\s*(\d{1,3})\s*%\s*$/i);
    if (selected && signal) {
      const value = Number(signal[1]);
      return value <= 100 ? value : null;
    }
  }
  return null;
}
async function defaultRoute(platform = process.platform, command = runFile) {
  if (platform === 'linux') {
    const routes = JSON.parse(await command('ip', ['-j', '-4', 'route', 'show', 'default']));
    const route = routes.filter(r => r.dev).sort((a, b) => (a.metric ?? 0) - (b.metric ?? 0))[0];
    return route ? { interfaceName: route.dev, gateway: net.isIP(route.gateway) ? route.gateway : null, source: 'ip -j -4 route show default' } : null;
  }
  if (platform === 'win32') {
    const script = "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding; $r=Find-NetRoute -RemoteIPAddress '1.1.1.1' -ErrorAction SilentlyContinue | Where-Object {$null -ne $_.NextHop -and $null -ne $_.InterfaceIndex} | Select-Object -First 1; if ($r) { $a=$null; try { $a=Get-NetAdapter -InterfaceIndex $r.InterfaceIndex -IncludeHidden -ErrorAction Stop } catch {} ; [pscustomobject]@{interfaceIndex=[int]$r.InterfaceIndex;interfaceName=[string]$r.InterfaceAlias;gateway=[string]$r.NextHop;adapterName=if ($a) {[string]$a.Name} else {$null};mediaType=if ($a) {[string]$a.MediaType} else {$null};physicalMediaType=if ($a) {[string]$a.PhysicalMediaType} else {$null}} | ConvertTo-Json -Compress }";
    const output = await command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], 6000);
    if (!output.trim()) return null;
    const r = JSON.parse(output);
    return { interfaceName: r.interfaceName, interfaceIndex: r.interfaceIndex, gateway: net.isIP(r.gateway) && r.gateway !== '0.0.0.0' ? r.gateway : null, adapter: r.adapterName ? { name: r.adapterName, mediaType: r.mediaType || null, physicalMediaType: r.physicalMediaType || null } : null, source: 'Find-NetRoute 1.1.1.1 / Get-NetAdapter' };
  }
  return null;
}
function windowsConnectionType(adapter, fallbackType) {
  const media = [adapter?.mediaType, adapter?.physicalMediaType].filter(value => typeof value === 'string' && value.trim());
  if (media.some(value => /802[.\s_-]*11/i.test(value))) return 'wifi';
  if (media.some(value => /802[.\s_-]*3(?:\D|$)|ethernet/i.test(value))) return 'ethernet';
  if (media.length) return 'other';
  return fallbackType === 'wireless' ? 'wifi' : fallbackType === 'wired' ? 'ethernet' : 'other';
}
async function physical(deps = {}) {
  const source = 'rota padrão do sistema operacional';
  const platform = deps.platform || process.platform;
  let route = null;
  try {
    route = await limited((deps.defaultRoute || defaultRoute)(platform), platform === 'win32' ? 7000 : 5000);
    if (!route) return { status: 'unavailable', route: null, interface: null, signal: metric(null, '%', source, 'qualidade reportada pelo sistema'), linkSpeed: metric(null, 'Mbps', source, 'velocidade negociada') };
    // systeminformation calls os.networkInterfaces() inside nextTick; preflight
    // prevents an uncaught exception on systems where enumeration is forbidden.
    let interfaces;
    try {
      (deps.osNetworkInterfaces || os.networkInterfaces)();
      interfaces = await limited((deps.networkInterfaces || si.networkInterfaces)(), 6000);
    } catch (error) {
      if (platform !== 'win32' || !route.adapter) throw error;
      interfaces = [];
    }
    const names = [route.adapter?.name, route.interfaceName].filter(Boolean);
    let nic = interfaces.find(i => names.includes(i.iface) || names.includes(i.ifaceName));
    if (!nic && platform === 'win32' && route.adapter) nic = { iface: route.adapter.name, ifaceName: route.adapter.name, virtual: null };
    if (!nic) return { status: 'partial', route, interface: null, signal: metric(null, '%', source, 'qualidade reportada pelo sistema'), linkSpeed: metric(null, 'Mbps', source, 'velocidade negociada') };
    const type = platform === 'win32' ? windowsConnectionType(route.adapter, nic.type) : nic.type === 'wireless' ? 'wifi' : nic.type === 'wired' ? 'ethernet' : 'other';
    let quality = null, signalDbm = null, signalSource = 'iw / iwconfig', windowsSignalSource = 'netsh via systeminformation';
    if (type === 'wifi') {
      try {
        if (platform === 'linux') {
          const signal = await limited(linuxWifiSignal(nic.iface), 5000);
          signalDbm = signal.value;
          signalSource = signal.source;
        } else if (platform === 'win32') {
          const signal = await limited((async () => {
            try {
              const connections = await (deps.wifiConnections || si.wifiConnections)();
              const wifi = connections.find(c => [nic.iface, nic.ifaceName, route.adapter?.name, route.interfaceName].includes(c.iface));
              if (wifi && Number.isFinite(wifi.quality) && wifi.quality >= 0 && wifi.quality <= 100) return { value: wifi.quality, source: 'netsh via systeminformation' };
            } catch { /* Try the localized Windows output. */ }
            const value = await (deps.windowsWifiQuality || windowsWifiQuality)(route.adapter?.name || route.interfaceName);
            return { value, source: 'netsh wlan show interfaces' };
          })(), 4000);
          quality = Number.isFinite(signal.value) && signal.value >= 0 && signal.value <= 100 ? signal.value : null;
          windowsSignalSource = signal.source;
        }
      } catch { /* unavailable */ }
    }
    const speed = type === 'ethernet' && Number.isFinite(nic.speed) && nic.speed > 0 ? nic.speed : null;
    const signal = platform === 'linux'
      ? metric(signalDbm, 'dBm', signalSource, 'RSSI reportado pelo sistema', undefined, signalDbm === null ? 0 : 1)
      : metric(quality, '%', windowsSignalSource, 'qualidade Wi-Fi reportada pelo sistema', undefined, quality === null ? 0 : 1);
    return { status: 'ok', route, interface: { name: nic.iface, type, virtual: platform === 'win32' && nic.virtual == null ? null : !!nic.virtual, ip4: nic.ip4 || null }, signal, linkSpeed: metric(speed, 'Mbps', 'systeminformation / sistema operacional', 'velocidade negociada da interface Ethernet', undefined, speed === null ? 0 : 1) };
  } catch (error) {
    return { status: route ? 'partial' : 'unavailable', reason: error.message, route, interface: null, signal: metric(null, '%', source, 'qualidade Wi-Fi'), linkSpeed: metric(null, 'Mbps', source, 'velocidade negociada') };
  }
}
function summarize(samples) {
  const valid = samples.filter(s => s.status === 'ok' && Number.isFinite(s.value) && s.value >= 0).map(s => s.value);
  const sorted = [...valid].sort((a, b) => a - b);
  const n = sorted.length;
  const median = n ? (n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2) : null;
  const jitter = valid.length > 1 ? valid.slice(1).reduce((sum, v, i) => sum + Math.abs(v - valid[i]), 0) / (valid.length - 1) : null;
  const unanswered = samples.filter(s => s.status === 'no_response').length;
  const observed = samples.filter(s => s.status === 'ok' || s.status === 'no_response' || s.status === 'unquantified').length;
  return { min: n ? sorted[0] : null, max: n ? sorted[n - 1] : null, mean: n ? valid.reduce((a, b) => a + b, 0) / n : null, median, p95: n ? sorted[Math.ceil(.95 * n) - 1] : null, jitter, lossPercent: observed ? unanswered / observed * 100 : null, validCount: n, attemptedCount: samples.length, observedCount: observed, unansweredCount: unanswered };
}
function probe(host, timeout = PROBE_TIMEOUT_MS, platform = process.platform) {
  return new Promise(resolve => {
    if (!net.isIP(host) || !['linux', 'win32'].includes(platform)) return resolve({ value: null, status: 'unavailable' });
    const args = platform === 'win32' ? ['-n', '1', '-w', String(timeout), host] : ['-n', '-c', '1', '-W', String(Math.ceil(timeout / 1000)), host];
    let proc, done = false, output = '';
    const finish = result => { if (done) return; done = true; clearTimeout(timer); resolve(result); };
    const timer = setTimeout(() => { if (proc) proc.kill(); finish({ value: null, status: 'no_response' }); }, timeout + 800);
    try { proc = spawn('ping', args, { windowsHide: true, env: { ...process.env, LC_ALL: 'C' } }); } catch { return finish({ value: null, status: 'error' }); }
    proc.stdout.on('data', chunk => { output += chunk; });
    proc.on('error', () => finish({ value: null, status: 'error' }));
    proc.on('close', code => {
      const match = output.match(/(?:time|tempo|zeit|temps)\s*[=<]\s*([\d.,]+)\s*ms/i);
      if (match && /(?:time|tempo|zeit|temps)\s*</i.test(match[0])) return finish({ value: null, status: 'unquantified' });
      if (match) return finish({ value: Number(match[1].replace(',', '.')), status: 'ok' });
      if (code === 0) return finish({ value: null, status: 'unquantified' });
      if (/100%\s*(?:packet loss|loss)|100%\s*(?:perda|verloren)|timed out|unreachable|esgotado|inacess[ií]vel/i.test(output) || (platform === 'linux' && code === 1)) return finish({ value: null, status: 'no_response' });
      finish({ value: null, status: 'error' });
    });
  });
}
async function icmp(host, label, probeFn = probe) {
  const source = `ICMP ${host || label}`;
  if (!host) {
    const samples = { requested: SAMPLE_COUNT, valid: 0, observed: 0 };
    const metrics = {};
    for (const key of ['min', 'max', 'mean', 'median', 'p95', 'jitter', 'lossPercent']) {
      metrics[key] = metric(null, key === 'lossPercent' ? '%' : 'ms', source, 'destino indisponível', 'unavailable', samples);
    }
    return { ...metric(null, 'ms', source, '20 sondagens ICMP; RTT', 'unavailable', samples), observations: [], statistics: summarize([]), metrics };
  }
  const observations = Array(SAMPLE_COUNT);
  let next = 0;
  async function worker() { while (next < SAMPLE_COUNT) { const index = next++; try { observations[index] = await probeFn(host); } catch { observations[index] = { value: null, status: 'error' }; } } }
  await Promise.all(Array.from({ length: PROBE_CONCURRENCY }, worker));
  const stats = summarize(observations);
  const status = stats.validCount ? (stats.validCount === SAMPLE_COUNT ? 'ok' : 'partial') : stats.unansweredCount === SAMPLE_COUNT ? 'no_response' : 'unavailable';
  const sampleInfo = { requested: SAMPLE_COUNT, valid: stats.validCount, observed: stats.observedCount };
  const values = {};
  for (const key of ['min', 'max', 'mean', 'median', 'p95', 'jitter']) {
    values[key] = metric(stats[key], 'ms', source, key === 'jitter' ? 'média das diferenças absolutas entre RTTs válidos consecutivos' : `estatística ${key} dos RTTs válidos; p95 por nearest-rank`, stats[key] === null ? 'unavailable' : status, sampleInfo);
  }
  values.lossPercent = metric(stats.lossPercent, '%', source, 'sondagens sem resposta / sondagens observáveis', stats.lossPercent === null ? 'unavailable' : stats.observedCount < SAMPLE_COUNT ? 'partial' : 'ok', sampleInfo);
  return { ...metric(stats.mean, 'ms', source, '20 sondagens ICMP; RTT; concorrência 4', status, sampleInfo), observations, statistics: stats, metrics: values };
}
async function resolveDns(host = 'cloudflare.com') {
  const resolver = new dns.promises.Resolver({ timeout: 2000, tries: 1 });
  const start = performance.now();
  try {
    const addresses = await limited(resolver.resolve4(host), 4500);
    if (!addresses.length) return metric(null, 'ms', host, 'consulta DNS A via resolvedores configurados', 'no_response', 0);
    return metric(performance.now() - start, 'ms', host, 'consulta DNS A via resolvedores configurados; início da consulta até resposta', 'ok', 1, { addresses });
  } catch (error) { resolver.cancel(); return metric(null, 'ms', host, 'consulta DNS A via resolvedores configurados', error.code === 'ETIMEOUT' ? 'no_response' : 'error', 0, { reason: error.code || error.message }); }
}
async function publicNetwork(fetchFn = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  const unavailable = { ip: null, provider: null, status: 'unavailable', source: PUBLIC_IP_URL };
  try {
    const response = await limited(fetchFn(PUBLIC_IP_URL, {
      signal: controller.signal, redirect: 'error', cache: 'no-store',
      headers: { accept: 'application/json' },
    }), 5500);
    if (!response.ok) return { ...unavailable, httpStatus: response.status };
    const data = await limited(response.json(), 5500);
    if (!data || data.success === false || typeof data.ip !== 'string' || !net.isIP(data.ip.trim())) return unavailable;
    const ip = data.ip.trim();
    const provider = typeof data.connection?.isp === 'string' ? data.connection.isp.trim() || null : null;
    return { ip, provider, status: provider ? 'ok' : 'partial', source: PUBLIC_IP_URL };
  } catch {
    return unavailable;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
async function httpMeasure(kind, fetchFn = fetch) {
  const size = kind === 'https' ? 0 : BYTES;
  const url = `${BASE}/${kind === 'upload' ? '__up' : '__down'}?bytes=${size}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OP_TIMEOUT_MS);
  const start = performance.now();
  try {
    const options = { signal: controller.signal, redirect: 'error', cache: 'no-store' };
    if (kind === 'upload') Object.assign(options, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: Buffer.alloc(size) });
    const response = await limited(fetchFn(url, options), OP_TIMEOUT_MS + 500);
    if (!response.ok) return metric(null, kind === 'https' ? 'ms' : 'Mbps', url, 'transferência HTTPS', 'error', 0, { httpStatus: response.status });
    let received = 0;
    if (response.body) for await (const chunk of response.body) { received += chunk.byteLength; if (received > size && kind !== 'upload') throw new Error('Resposta excedeu o limite'); }
    const durationMs = performance.now() - start;
    if (kind === 'download' && received !== size) throw new Error('Resposta incompleta');
    if (!(durationMs > 0)) throw new Error('Duração inválida');
    const transferred = kind === 'upload' ? size : received;
    const value = kind === 'https' ? durationMs : transferred * 8 / (durationMs / 1000) / 1_000_000;
    return metric(value, kind === 'https' ? 'ms' : 'Mbps', url, kind === 'https' ? 'requisição HTTPS completa, incluindo DNS, conexão, TLS, servidor e resposta' : 'bytes completos / duração monotônica, incluindo conexão e resposta do servidor', 'ok', 1, { bytes: transferred, durationMs });
  } catch (error) { controller.abort(); return metric(null, kind === 'https' ? 'ms' : 'Mbps', url, 'requisição HTTPS limitada', error.name === 'AbortError' ? 'no_response' : 'error', 0, { reason: error.message }); }
  finally { clearTimeout(timer); }
}
async function runScan(onUpdate = () => {}, deps = {}) {
  const result = {};
  try {
    const readPhysical = deps.physical || physical, readIcmp = deps.icmp || icmp, readDns = deps.resolveDns || resolveDns, readHttp = deps.httpMeasure || httpMeasure, readPublicNetwork = deps.publicNetwork || publicNetwork;
    try { result.physical = await limited(readPhysical(), process.platform === 'win32' ? 18000 : 16000); } catch (e) { result.physical = { status: 'error', route: null, interface: null, reason: e.message }; }
    onUpdate({ step: 'physical', data: result.physical });
    const jobs = [ ['router', () => readIcmp(result.physical.route?.gateway, 'gateway')], ['dnsIcmp', () => readIcmp('8.8.8.8', 'DNS público')], ['cdnIcmp', () => readIcmp('1.1.1.1', 'Cloudflare')], ['dns', readDns], ['https', () => readHttp('https')], ['publicNetwork', readPublicNetwork] ];
    await Promise.all(jobs.map(async ([name, fn]) => { try { result[name] = await limited(fn(), 17000); } catch (e) { result[name] = metric(null, 'ms', name, 'medição limitada', 'error', 0, { reason: e.message }); } onUpdate({ step: name, data: result[name] }); }));
    for (const name of ['download', 'upload']) { try { result[name] = await limited(readHttp(name), 9000); } catch (e) { result[name] = metric(null, 'Mbps', name, 'transferência HTTPS', 'error', 0, { reason: e.message }); } onUpdate({ step: name, data: result[name] }); }
  } catch (error) { result.error = error.message; }
  return result;
}
module.exports = { SAMPLE_COUNT, BYTES, metric, limited, defaultRoute, linuxWifiSignal, windowsWifiQuality, windowsConnectionType, physical, summarize, probe, icmp, resolveDns, publicNetwork, httpMeasure, runScan };
