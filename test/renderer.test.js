'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { summarizeMeasurements } = require('../diagnostic/summary');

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
    constructor() { this._text = ''; this.children = []; this.style = {}; this.nextElementSibling = { hidden: false }; this.hidden = false; this.classList = { add() {}, remove() {}, toggle() {} }; }
    set textContent(value) { this._text = String(value); this.children = []; }
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
    appendChild(child) { this.children.push(child); }
    append(child) { this.children.push(child); }
  }
  const el = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  let update, finish;
  const context = { document: { getElementById: el, createElement: () => new Element(), createTextNode: text => ({ textContent: text }), querySelectorAll: () => [] }, window: { electronAPI: { startScan() {}, onScanUpdate(fn) { update = fn; }, onScanFinished(fn) { finish = fn; } } }, diagnosticSummary: { summarizeMeasurements }, setInterval() {}, setTimeout() {}, Date, Number, Math };
  vm.createContext(context);
  const html = fs.readFileSync('tnd.html', 'utf8');
  vm.runInContext(html.match(/<script>\s*([\s\S]*?)<\/script>/)[1], context);
  return { el, start: () => vm.runInContext('startScan()', context), update: (...args) => update(...args), finish: data => finish(data) };
}

test('conectado → desconectado → reconectado limpa toda medição anterior', () => {
  const app = renderer();
  app.start(); app.finish(result(37));
  assert.equal(app.el('val-grade').textContent, 'Completa');
  assert.equal(app.el('val-router').textContent, '37.0ms');
  assert.equal(app.el('ip-display').textContent, 'IP público: 203.0.113.25');
  assert.equal(app.el('isp-name').textContent, 'Provedor: Operadora Exemplo');
  assert.ok(!app.el('ip-display').textContent.includes('192.0.2.1'));
  app.start();
  assert.ok(!app.el('val-router').textContent.includes('37.0'));
  assert.equal(app.el('signal-label').textContent, 'Aguardando teste');
  assert.equal(app.el('ip-display').textContent, 'IP público: aguardando teste');
  assert.equal(app.el('isp-name').textContent, 'Provedor: aguardando teste');
  app.finish(result(null, null));
  assert.equal(app.el('val-grade').textContent, 'Nenhuma medição disponível');
  assert.equal(app.el('ip-display').textContent, 'IP público: Indisponível');
  assert.equal(app.el('isp-name').textContent, 'Provedor: Indisponível');
  for (const id of ['val-router', 'val-isp', 'val-servers', 'val-jitter', 'val-result', 'gauge-dl-num', 'gauge-ul-num', 'val-packet-loss', 'txt-result', 'ip-display', 'signal-label']) assert.ok(!app.el(id).textContent.includes('37.0'), id);
  app.start();
  const partial = result(0); partial.dns = measure(null); partial.https = measure(null);
  partial.publicNetwork = { ip: '2001:db8::1', provider: null };
  app.finish(partial);
  assert.equal(app.el('val-grade').textContent, 'Parcial');
  assert.equal(app.el('val-router').textContent, '0.0ms');
  assert.match(app.el('txt-result').textContent, /Consulta DNS, Requisição HTTPS/);
  assert.equal(app.el('signal-label').textContent, '0 dBm');
  assert.equal(app.el('ip-display').textContent, 'IP público: 2001:db8::1');
  assert.equal(app.el('isp-name').textContent, 'Provedor: Indisponível');
  app.start(); app.finish(result(5));
  assert.equal(app.el('val-grade').textContent, 'Completa');
  assert.equal(app.el('val-router').textContent, '5.0ms');
  assert.ok(!app.el('txt-result').textContent.includes('Não disponível:'));
});

test('conclusão interrompida remove cartões em carregamento e valores da execução anterior', () => {
  const app = renderer(); app.start(); app.finish(result(23)); app.start(); app.finish({ error: 'timeout' });
  for (const id of ['val-router', 'val-isp', 'val-servers', 'val-jitter', 'val-result']) assert.ok(!app.el(id).textContent.includes('23.0'));
  assert.equal(app.el('val-grade').textContent, 'Nenhuma medição disponível');
  assert.equal(app.el('conn-type').textContent, 'Indisponível');
});
