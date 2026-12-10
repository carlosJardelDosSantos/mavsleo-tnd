'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { summarizeMeasurements, connectionConclusion } = require('../diagnostic/summary');

const ping = value => ({ value, status: value === null ? 'unavailable' : 'ok', statistics: { validCount: value === null ? 0 : 20, attemptedCount: 20, jitter: value, lossPercent: value }, observations: value === null ? [] : [{ status: 'ok', value }] });
const measure = value => ({ value, status: value === null ? 'unavailable' : 'ok' });
function result(value, type = 'wifi') {
  return { physical: { interface: type ? { type, name: 'wlan-test', ip4: '192.0.2.1' } : null, signal: { ...measure(value), unit: 'dBm' }, linkSpeed: { ...measure(value), unit: 'Mbps' } }, publicNetwork: value === null ? { ip: null, provider: null } : { ip: '203.0.113.25', provider: 'Operadora Exemplo' }, router: ping(value), dnsIcmp: ping(value), cdnIcmp: ping(value), dns: measure(value), https: measure(value), download: measure(value), upload: measure(value) };
}

test('resumo considera aplicabilidade, zero e os três estados', () => {
  assert.equal(summarizeMeasurements(result(0)).status, 'Completa');
  const partial = result(0); partial.upload = measure(null); partial.dns.status = 'partial';
  assert.deepEqual(summarizeMeasurements(partial).missing, ['Upload']);
  assert.equal(summarizeMeasurements(partial).status, 'Parcial');
  assert.equal(summarizeMeasurements(result(null, null)).status, 'Nenhuma medição disponível');
  const unknownType = result(1, 'other'); unknownType.physical.signal = measure(null);
  assert.equal(summarizeMeasurements(unknownType).status, 'Completa');
});

function renderer() {
  const elements = new Map();
  class Element {
    constructor() { this._text = ''; this.children = []; this.style = {}; this.attributes = {}; this.nextElementSibling = { hidden: false }; this.hidden = false; const classes = new Set(); this.classList = { add: (...names) => names.forEach(name => classes.add(name)), remove: (...names) => names.forEach(name => classes.delete(name)), toggle: (name, active) => active ? classes.add(name) : classes.delete(name), contains: name => classes.has(name) }; }
    setAttribute(name, value) { this.attributes[name] = value; }
    set textContent(value) { this._text = String(value); this.children = []; }
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
    appendChild(child) { this.children.push(child); }
    append(child) { this.children.push(child); }
  }
  const el = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  let update, finish;
  const bars = Array.from({ length: 5 }, () => new Element());
  const context = { document: { getElementById: el, createElement: () => new Element(), createTextNode: text => ({ textContent: text }), querySelectorAll: selector => selector === '.signal-bars .bar' ? bars : [] }, window: { electronAPI: { startScan() {}, onScanUpdate(fn) { update = fn; }, onScanFinished(fn) { finish = fn; } } }, diagnosticSummary: { summarizeMeasurements, connectionConclusion }, setInterval() {}, setTimeout() {}, Date, Number, Math };
  vm.createContext(context);
  const html = fs.readFileSync('tnd.html', 'utf8');
  vm.runInContext(html.match(/<script>\s*([\s\S]*?)<\/script>/)[1], context);
  return { el, bars, start: () => vm.runInContext('startScan()', context), update: (...args) => update(...args), finish: data => finish(data) };
}

test('conectado → desconectado → reconectado limpa toda medição anterior', () => {
  const app = renderer();
  app.start(); app.finish(result(37));
  assert.equal(app.el('val-grade').textContent, 'Coleta: Completa');
  assert.equal(app.el('val-router').textContent, '37.0ms');
  assert.equal(app.el('ip-display').textContent, 'IP público: 203.0.113.25');
  assert.equal(app.el('isp-name').textContent, 'Provedor: Operadora Exemplo');
  assert.ok(!app.el('ip-display').textContent.includes('192.0.2.1'));
  app.start();
  assert.equal(app.el('conclusion-title').textContent, 'Testando sua conexão...');
  assert.ok(!app.el('txt-result').textContent.includes('baixar e enviar'));
  assert.ok(!app.el('val-router').textContent.includes('37.0'));
  assert.equal(app.el('signal-label').textContent, 'Aguardando teste');
  assert.equal(app.el('ip-display').textContent, 'IP público: aguardando teste');
  assert.equal(app.el('isp-name').textContent, 'Provedor: aguardando teste');
  app.finish(result(null, null));
  assert.equal(app.el('val-grade').textContent, 'Coleta: Nenhuma medição disponível');
  assert.equal(app.el('ip-display').textContent, 'IP público: Indisponível');
  assert.equal(app.el('isp-name').textContent, 'Provedor: Indisponível');
  for (const id of ['val-router', 'val-isp', 'val-servers', 'val-jitter', 'gauge-dl-num', 'gauge-ul-num', 'val-packet-loss', 'txt-result', 'ip-display', 'signal-label']) assert.ok(!app.el(id).textContent.includes('37.0'), id);
  app.start();
  const partial = result(0); partial.dns = measure(null); partial.https = measure(null);
  partial.publicNetwork = { ip: '2001:db8::1', provider: null };
  app.finish(partial);
  assert.equal(app.el('val-grade').textContent, 'Coleta: Parcial');
  assert.equal(app.el('val-router').textContent, '0.0ms');
  assert.match(app.el('technical-collection').textContent, /Consulta DNS, Requisição HTTPS/);
  assert.equal(app.el('signal-label').textContent, '0 dBm');
  assert.equal(app.el('ip-display').textContent, 'IP público: 2001:db8::1');
  assert.equal(app.el('isp-name').textContent, 'Provedor: Indisponível');
  app.start(); app.finish(result(5));
  assert.equal(app.el('val-grade').textContent, 'Coleta: Completa');
  assert.equal(app.el('val-router').textContent, '5.0ms');
  assert.ok(!app.el('txt-result').textContent.includes('Não disponível:'));
});

test('barras Wi-Fi e medidores usam as leituras disponíveis e limpam ao reiniciar', () => {
  const app = renderer();
  const data = result(1);
  data.physical.signal = { value: -72, unit: 'dBm' };
  data.download = measure(100); data.upload = measure(25);
  app.start(); app.finish(data);
  assert.equal(app.el('signal-bars').style.display, 'flex');
  assert.equal(app.el('signal-label').hidden, true);
  assert.match(app.el('signal-bars').attributes['aria-label'], /3 de 5 barras.*-72 dBm/);
  assert.equal(app.bars.filter(bar => bar.classList.contains('lit')).length, 3);
  assert.ok(Math.abs(Number(app.el('gauge-dl').style.strokeDashoffset) - 62.8314) < 0.001);
  assert.ok(Math.abs(Number(app.el('gauge-ul').style.strokeDashoffset) - 204.2031) < 0.001);
  assert.match(app.el('gauge-scale').textContent, /não indicam o limite do plano/);
  app.start();
  assert.equal(app.el('signal-bars').style.display, 'none');
  assert.equal(app.el('signal-label').hidden, false);
  assert.equal(Number(app.el('gauge-dl').style.strokeDashoffset), 251.327);
  data.upload = measure(null); data.physical.signal = measure(null);
  app.finish(data);
  assert.equal(app.el('signal-label').textContent, 'Indisponível');
  assert.equal(Number(app.el('gauge-dl').style.strokeDashoffset), 251.327);
  assert.equal(app.el('gauge-ul-num').textContent, 'Indisponível');
  app.start();
  data.physical.signal = { value: 40, unit: '%' };
  data.download = measure(0); data.upload = measure(0);
  app.finish(data);
  assert.equal(app.bars.filter(bar => bar.classList.contains('lit')).length, 2);
  assert.match(app.el('gauge-scale').textContent, /0 Mbps/);
  app.start();
  data.physical.interface.type = 'ethernet';
  data.physical.linkSpeed = { value: 1000, unit: 'Mbps' };
  app.finish(data);
  assert.equal(app.el('signal-bars').style.display, 'none');
  assert.equal(app.el('signal-label').textContent, '1000 Mbps');
});

test('conclusão interrompida remove cartões em carregamento e valores da execução anterior', () => {
  const app = renderer(); app.start(); app.finish(result(23)); app.start(); app.finish({ error: 'timeout' });
  for (const id of ['val-router', 'val-isp', 'val-servers', 'val-jitter']) assert.ok(!app.el(id).textContent.includes('23.0'));
  assert.equal(app.el('val-grade').textContent, 'Coleta: Nenhuma medição disponível');
  assert.equal(app.el('conn-type').textContent, 'Indisponível');
});

test('HTTPS bem-sucedido confirma acesso mesmo sem resposta a ping', () => {
  const app = renderer(); const data = result(25);
  data.router = { value: null, status: 'no_response' };
  data.dnsIcmp = { value: null, status: 'no_response' };
  data.cdnIcmp = { value: null, status: 'no_response', statistics: {}, observations: [] };
  app.start(); app.finish(data);
  assert.equal(app.el('conclusion-title').textContent, 'Seu computador conseguiu acessar a internet.');
  assert.equal(app.el('txt-result').textContent, 'O teste conseguiu baixar e enviar dados.');
  assert.match(app.el('technical-https').textContent, /speed.cloudflare.com: 25.0 ms/);
  app.start();
  assert.equal(app.el('conclusion-title').textContent, 'Testando sua conexão...');
  assert.ok(!app.el('txt-result').textContent.includes('baixar e enviar dados'));
  data.upload = { value: null, status: 'error' };
  app.finish(data);
  assert.ok(!app.el('txt-result').textContent.includes('baixar e enviar dados'));
  data.physical.status = 'disconnected'; data.https = measure(25);
  app.start(); app.finish(data);
  assert.equal(app.el('conclusion-title').textContent, 'Seu computador conseguiu acessar a internet.');
});

test('roteador responde e todos os testes externos falham: orientação depende do meio', () => {
  for (const type of ['wifi', 'ethernet']) {
    const app = renderer(); const data = result(2, type);
    for (const key of ['dnsIcmp', 'cdnIcmp', 'dns', 'https', 'download', 'upload']) data[key] = { value: null, status: 'no_response' };
    app.start(); app.finish(data);
    assert.equal(app.el('conclusion-title').textContent, 'Seu roteador respondeu, mas os serviços testados ficaram inacessíveis.');
    assert.match(app.el('txt-result').textContent, type === 'wifi' ? /mesmo Wi-Fi/ : /cabo/);
  }
});

test('desconexão confirmada, erro de interface e resultados mistos são distintos', () => {
  const app = renderer();
  const offline = result(null, null); offline.physical.status = 'disconnected';
  app.start(); app.finish(offline);
  assert.equal(app.el('conclusion-title').textContent, 'Nenhuma conexão de rede detectada.');
  assert.match(app.el('txt-result').textContent, /Wi-Fi ou verifique o cabo/);
  const unknown = result(null, null); unknown.physical.status = 'error';
  app.start(); app.finish(unknown);
  assert.equal(app.el('conclusion-title').textContent, 'Não foi possível concluir o teste.');
  assert.doesNotMatch(app.el('conclusion-title').textContent, /Nenhuma conexão/);
  const mixed = result(null, null); mixed.router = ping(0); mixed.dns = measure(3); mixed.https = { value: null, status: 'error' };
  app.start(); app.finish(mixed);
  assert.equal(app.el('conclusion-title').textContent, 'O teste trouxe resultados parciais.');
  assert.match(app.el('txt-result').textContent, /roteador respondeu/);
  assert.match(app.el('txt-result').textContent, /consulta de nomes funcionou/);
  assert.match(app.el('txt-result').textContent, /Não foi possível confirmar/);
  assert.doesNotMatch(app.el('conclusion-title').textContent, /inacessíveis/);
});

test('estrutura apresenta conclusão antes dos gráficos e detalhes nativos expansíveis', () => {
  const html = fs.readFileSync('tnd.html', 'utf8');
  assert.ok(html.indexOf('id="result-card"') < html.indexOf('id="spark-router"'));
  assert.match(html, /<details class="technical-details">\s*<summary>Ver detalhes técnicos<\/summary>/);
  assert.equal((html.match(/<button\b/g) || []).length, 1);
  for (const label of ['Tempo até o roteador', 'Tempo até o Google', 'Tempo até a Cloudflare', 'Variação do tempo de resposta']) assert.ok(html.includes(label));
  assert.ok(!html.includes('id="val-result"'));
  assert.match(html, /Sem resposta nos pings à Cloudflare \(1\.1\.1\.1\)/);
});

test('falhas incompletas e ping sem resposta não confirmam ausência de internet', () => {
  const data = result(null, 'wifi'); data.router = ping(2);
  data.https = { value: null, status: 'no_response' };
  data.download = { value: null, status: 'error' };
  data.dns = { value: null, status: 'error' };
  data.dnsIcmp = { value: null, status: 'no_response' };
  data.cdnIcmp = { value: null, status: 'no_response' };
  data.upload = { value: null, status: 'unavailable' };
  const conclusion = connectionConclusion(data);
  assert.equal(conclusion.title, 'O teste trouxe resultados parciais.');
  assert.match(conclusion.support, /roteador respondeu/);
  assert.match(conclusion.support, /verificação de acesso à internet/);
  assert.match(conclusion.support, /envio de dados/);
  assert.doesNotMatch(conclusion.title, /inacessíveis/);
});

test('interface mostra Wi-Fi confirmado no Windows mesmo sem leitura de sinal', async () => {
  const { physical } = require('../diagnostic/engine');
  const physicalResult = await physical({
    platform: 'win32',
    defaultRoute: async () => ({ interfaceIndex: 4, interfaceName: 'Wi-Fi', adapter: { name: 'Wi-Fi', mediaType: 'Native 802.11', physicalMediaType: 'Native 802.11' } }),
    osNetworkInterfaces: () => ({}),
    networkInterfaces: async () => [{ iface: 'Wi-Fi', ifaceName: 'Intel(R) Wi-Fi 6E AX211 160MHz', type: 'wired', virtual: false }],
    wifiConnections: async () => [],
  });
  const app = renderer(); app.start(); app.update({ step: 'physical', data: physicalResult });
  assert.equal(app.el('conn-type').textContent, 'WI-FI');
  assert.equal(app.el('signal-heading').textContent, 'Sinal Wi-Fi');
  assert.equal(app.el('signal-label').textContent, 'Indisponível');
  assert.equal(app.el('signal-bars').style.display, 'none');
});
