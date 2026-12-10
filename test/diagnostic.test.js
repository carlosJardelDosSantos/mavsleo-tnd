'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { summarize, icmp, httpMeasure, limited, runScan, publicNetwork, BYTES } = require('../diagnostic/engine');

test('estatísticas usam RTTs válidos, mediana, p95 nearest-rank e jitter', () => {
  const values = [10, 30, 20, 40].map(value => ({ value, status: 'ok' }));
  values.splice(2, 0, { value: null, status: 'no_response' });
  const s = summarize(values);
  assert.deepEqual([s.min, s.max, s.mean, s.median, s.p95, s.jitter, s.lossPercent], [10, 40, 25, 25, 40, 50 / 3, 20]);
  assert.equal(s.validCount, 4);
});
test('sem resposta, zero real e falha de execução são distintos', () => {
  let s = summarize([{value: 0, status: 'ok'}, {value: null, status: 'error'}, {value: null, status: 'no_response'}]);
  assert.equal(s.mean, 0); assert.equal(s.jitter, null); assert.equal(s.lossPercent, 50);
  s = summarize([{value: null, status: 'error'}]);
  assert.equal(s.mean, null); assert.equal(s.lossPercent, null);
});
test('ICMP limita concorrência, preserva ordem e separa indisponibilidade', async () => {
  let active = 0, peak = 0, n = 0;
  const result = await icmp('1.1.1.1', 'teste', async () => {
    const index = n++; active++; peak = Math.max(peak, active);
    await new Promise(r => setTimeout(r, (index % 3) + 1)); active--;
    return index === 2 ? { value: null, status: 'no_response' } : { value: index, status: 'ok' };
  });
  assert.equal(peak, 4); assert.equal(result.samples.requested, 20); assert.equal(result.samples.valid, 19);
  assert.equal(result.observations[3].value, 3); assert.equal(result.statistics.lossPercent, 5);
  assert.equal((await icmp(null, 'gateway')).value, null);
});
test('HTTP rejeitado, timeout e download incompleto não viram zero', async () => {
  const bad = await httpMeasure('download', async () => ({ok:false,status:403}));
  assert.equal(bad.status, 'error'); assert.equal(bad.value, null); assert.equal(bad.httpStatus, 403);
  const incomplete = await httpMeasure('download', async () => ({ok:true, body: [Buffer.alloc(10)]}));
  assert.equal(incomplete.value, null); assert.equal(incomplete.status, 'error');
  await assert.rejects(limited(new Promise(() => {}), 10), /Tempo limite/);
});
test('transferências independentes contam bytes e mantêm unidades fora do valor', async () => {
  let uploadOptions;
  const upload = await httpMeasure('upload', async (_url, options) => { uploadOptions = options; return {ok:true, body: []}; });
  assert.equal(uploadOptions.method, 'POST'); assert.equal(uploadOptions.body.length, BYTES); assert.equal(upload.bytes, BYTES); assert.equal(upload.unit, 'Mbps'); assert.ok(upload.value > 0);
  const download = await httpMeasure('download', async (_url, options) => { assert.notEqual(options.method, 'POST'); return {ok:true, body:[Buffer.alloc(BYTES)]}; });
  assert.equal(download.bytes, BYTES); assert.ok(download.value > 0);
});
test('falhas parciais não interrompem DNS, HTTPS, download ou upload', async () => {
  const calls = [];
  const result = await runScan(() => {}, {
    physical: async () => { throw Error('sem acesso'); },
    icmp: async (host) => { if (host === '8.8.8.8') throw Error('ping'); return {status:'unavailable',value:null}; },
    resolveDns: async () => ({status:'ok',value:1}),
    publicNetwork: async () => ({status:'unavailable',ip:null,provider:null}),
    httpMeasure: async kind => { calls.push(kind); if (kind === 'download') throw Error('bloqueado'); return {status:'ok',value:1}; },
  });
  assert.equal(result.physical.status, 'error'); assert.equal(result.dnsIcmp.status, 'error');
  assert.equal(result.dns.status, 'ok'); assert.equal(result.download.value, null); assert.equal(result.upload.status, 'ok');
  assert.deepEqual(calls, ['https', 'download', 'upload']);
});

test('sinal Linux usa leitura real em dBm e alternativa iwconfig', async () => {
  const { linuxWifiSignal } = require('../diagnostic/engine');
  const calls = [];
  const result = await linuxWifiSignal('wlan0', async (file) => {
    calls.push(file);
    if (file === 'iw') throw new Error('não instalado');
    return 'Link Quality=69/70  Signal level=-41 dBm';
  });
  assert.deepEqual(result, { value: -41, source: 'iwconfig' });
  assert.deepEqual(calls, ['iw', 'iwconfig']);
  assert.equal((await linuxWifiSignal('wlan0', async () => 'Not connected.')).value, null);
  assert.deepEqual(await linuxWifiSignal('wlan0', async () => 'signal: -53.5 dBm'), { value: -53.5, source: 'iw dev link' });
});

test('gateway acessível com serviços externos indisponíveis conserva o resultado local', async () => {
  const local = { value: 0, status: 'ok' };
  const unavailable = { value: null, status: 'no_response' };
  const result = await runScan(() => {}, {
    physical: async () => ({ status: 'ok', route: { gateway: '192.0.2.1' }, interface: { type: 'wifi' }, signal: { value: -41 } }),
    icmp: async host => host === '192.0.2.1' ? local : unavailable,
    resolveDns: async () => unavailable,
    publicNetwork: async () => ({status:'unavailable',ip:null,provider:null}),
    httpMeasure: async () => unavailable,
  });
  assert.equal(result.router.value, 0);
  assert.equal(result.cdnIcmp.value, null);
  assert.equal(result.upload.value, null);
  const { summarizeMeasurements } = require('../diagnostic/summary');
  const summary = summarizeMeasurements(result);
  assert.equal(summary.status, 'Parcial');
  assert.ok(summary.missing.includes('Ping à Cloudflare'));
  assert.ok(!summary.missing.includes('Ping ao roteador'));
});

test('IP público e provedor vêm da mesma resposta; aceita resultado parcial', async () => {
  let requests = 0;
  const get = data => async (url, options) => {
    requests++;
    assert.equal(url, 'https://ipwho.is/');
    assert.equal(options.redirect, 'error');
    return { ok: true, json: async () => data };
  };
  const full = await publicNetwork(get({ success: true, ip: '203.0.113.25', connection: { isp: 'Operadora Exemplo', org: 'Outra organização' } }));
  assert.equal(requests, 1);
  assert.equal(full.ip, '203.0.113.25');
  assert.equal(full.provider, 'Operadora Exemplo');
  assert.equal(full.status, 'ok');
  const partial = await publicNetwork(get({ ip: '2001:db8::1' }));
  assert.equal(partial.ip, '2001:db8::1');
  assert.equal(partial.provider, null);
  assert.equal(partial.status, 'partial');
  assert.equal((await publicNetwork(get({ success: true, ip: 'invalid', connection: { isp: 'Exemplo' } }))).ip, null);
  assert.equal((await publicNetwork(get({ success: false, ip: '203.0.113.25' }))).provider, null);
  const offline = await publicNetwork(async () => { throw new Error('offline'); });
  assert.equal(offline.ip, null);
  assert.equal(offline.provider, null);
  assert.equal(offline.status, 'unavailable');
  assert.equal((await publicNetwork(async () => ({ ok: false, status: 429 }))).ip, null);
});

test('cada varredura consulta e publica a identificação de saída novamente', async () => {
  let calls = 0;
  const updates = [];
  const deps = {
    physical: async () => ({ route: null }),
    icmp: async () => ({ value: null, status: 'unavailable' }),
    resolveDns: async () => ({ value: null, status: 'unavailable' }),
    httpMeasure: async () => ({ value: null, status: 'unavailable' }),
    publicNetwork: async () => ++calls === 1
      ? { ip: '203.0.113.25', provider: 'Operadora Exemplo', status: 'ok' }
      : { ip: null, provider: null, status: 'unavailable' },
  };
  const first = await runScan(update => updates.push(update), deps);
  const second = await runScan(update => updates.push(update), deps);
  assert.equal(calls, 2);
  assert.equal(first.publicNetwork.ip, '203.0.113.25');
  assert.equal(second.publicNetwork.ip, null);
  assert.deepEqual(updates.filter(update => update.step === 'publicNetwork').map(update => update.data.ip), ['203.0.113.25', null]);
});

test('Windows associa a rota atual ao adaptador pelo índice e reconhece mídia Wi-Fi', async () => {
  const { defaultRoute, physical, windowsConnectionType } = require('../diagnostic/engine');
  const routes = [
    { interfaceIndex: 12, interfaceName: 'Cabo', gateway: '192.0.2.1', adapterName: 'Cabo', mediaType: '802.3', physicalMediaType: '802.3' },
    { interfaceIndex: 4, interfaceName: 'Wi-Fi', gateway: '192.0.2.1', adapterName: 'Wi-Fi', mediaType: 'Native 802.11', physicalMediaType: 'Native 802.11' },
    { interfaceIndex: 9, interfaceName: 'Conexão pessoal', gateway: '192.0.2.1', adapterName: 'Conexão pessoal', mediaType: '802.3', physicalMediaType: 'Native 802.11' },
  ];
  let current = 0;
  const routeReader = platform => defaultRoute(platform, async (file, args) => {
    assert.equal(file, 'powershell.exe');
    assert.match(args[3], /Find-NetRoute -RemoteIPAddress '1\.1\.1\.1'/);
    assert.match(args[3], /Get-NetAdapter -InterfaceIndex \$r\.InterfaceIndex/);
    return JSON.stringify(routes[current]);
  });
  const deps = {
    platform: 'win32', defaultRoute: routeReader, osNetworkInterfaces: () => ({}),
    networkInterfaces: async () => [
      { iface: 'Cabo', ifaceName: 'Ethernet', type: 'wired', speed: 1000, virtual: false },
      { iface: 'Wi-Fi', ifaceName: 'Intel(R) Wi-Fi 6E AX211 160MHz', type: 'wired', virtual: false },
      { iface: 'Conexão pessoal', ifaceName: 'Adaptador renomeado', type: 'wired', virtual: false },
    ],
    wifiConnections: async () => [],
  };
  const ethernet = await physical(deps);
  assert.equal(ethernet.route.interfaceIndex, 12);
  assert.equal(ethernet.interface.type, 'ethernet');
  assert.equal(ethernet.linkSpeed.value, 1000);
  current = 1;
  const wifi = await physical(deps);
  assert.equal(wifi.route.interfaceIndex, 4);
  assert.equal(wifi.interface.type, 'wifi');
  assert.equal(wifi.signal.value, null);
  assert.equal(wifi.signal.status, 'unavailable');
  assert.equal(wifi.signal.unit, '%');
  current = 2;
  const renamed = await physical({ ...deps, wifiConnections: async () => [{ iface: 'Conexão pessoal', quality: 63, signalLevel: -62 }] });
  assert.equal(renamed.route.interfaceIndex, 9);
  assert.equal(renamed.interface.name, 'Conexão pessoal');
  assert.equal(renamed.interface.type, 'wifi');
  assert.equal(renamed.signal.value, 63);
  assert.equal(renamed.signal.unit, '%');
  assert.equal(windowsConnectionType({ mediaType: 'Unspecified', physicalMediaType: 'Unspecified' }, 'wired'), 'other');
  assert.equal(windowsConnectionType(null, 'wireless'), 'wifi');
});

test('Windows preserva interfaces virtuais e mantém Wi-Fi quando faltam detalhes da biblioteca', async () => {
  const { physical } = require('../diagnostic/engine');
  const wifiRoute = { interfaceIndex: 44, interfaceName: 'Corporativa', adapter: { name: 'Corporativa', mediaType: 'Native 802.11', physicalMediaType: 'Native 802.11' } };
  const base = { platform: 'win32', defaultRoute: async () => wifiRoute, osNetworkInterfaces: () => ({}), wifiConnections: async () => [] };
  const virtual = await physical({ ...base, networkInterfaces: async () => [{ iface: 'Corporativa', type: 'wired', virtual: true }] });
  assert.equal(virtual.interface.type, 'wifi');
  assert.equal(virtual.interface.virtual, true);
  const noLibraryData = await physical({ ...base, networkInterfaces: async () => { throw Error('sem acesso'); } });
  assert.equal(noLibraryData.interface.type, 'wifi');
  assert.equal(noLibraryData.interface.virtual, null);
  assert.equal(noLibraryData.signal.value, null);
});

test('Windows lê o sinal localizado apenas da interface da rota', async () => {
  const { windowsWifiQuality, physical } = require('../diagnostic/engine');
  const output = `Há 2 interfaces no sistema:\r\n\r\n    Nome : Outra rede\r\n    Sinal : 15%\r\n\r\n    Nome : Wi-Fi\r\n    Descrição : Intel(R) Wi-Fi 6E AX211 160MHz\r\n    Estado : Conectado\r\n    AP BSSID : 00:00:00:00:00:00\r\n    Sinal : 99%\r\n    Rssi : -31\r\n`;
  const command = async (file, args) => {
    assert.equal(file, 'powershell.exe');
    assert.match(args[3], /netsh wlan show interfaces/);
    return output;
  };
  assert.equal(await windowsWifiQuality('Wi-Fi', command), 99);
  assert.equal(await windowsWifiQuality('Outra rede', command), 15);
  assert.equal(await windowsWifiQuality('ausente', command), null);
  assert.equal(await windowsWifiQuality('Renomeada', async () => 'Name : Renomeada\nSignal : 0%'), 0);
  assert.equal(await windowsWifiQuality('Wi-Fi', async () => 'Nome : Wi-Fi\nSinal : 101%'), null);
  const base = {
    platform: 'win32',
    defaultRoute: async () => ({ interfaceName: 'Wi-Fi', adapter: { name: 'Wi-Fi', mediaType: 'Native 802.11' } }),
    osNetworkInterfaces: () => ({}), networkInterfaces: async () => [{ iface: 'Wi-Fi', type: 'wireless' }],
    wifiConnections: async () => [{ iface: 'Wi-Fi', quality: null }],
    windowsWifiQuality: name => windowsWifiQuality(name, command),
  };
  const result = await physical(base);
  assert.equal(result.signal.value, 99);
  assert.equal(result.signal.unit, '%');
  assert.equal(result.signal.source, 'netsh wlan show interfaces');
  const unavailable = await physical({ ...base, windowsWifiQuality: async () => { throw Error('indisponível'); } });
  assert.equal(unavailable.interface.type, 'wifi');
  assert.equal(unavailable.signal.value, null);
  assert.equal(unavailable.signal.status, 'unavailable');
});

test('classificação Linux continua usando o tipo informado para a interface da rota', async () => {
  const { physical } = require('../diagnostic/engine');
  const result = await physical({
    platform: 'linux', defaultRoute: async () => ({ interfaceName: 'eth0', gateway: '192.0.2.1' }),
    osNetworkInterfaces: () => ({}),
    networkInterfaces: async () => [{ iface: 'eth0', type: 'wired', speed: 1000, virtual: false }],
  });
  assert.equal(result.interface.type, 'ethernet');
  assert.equal(result.interface.virtual, false);
  assert.equal(result.linkSpeed.value, 1000);
});
