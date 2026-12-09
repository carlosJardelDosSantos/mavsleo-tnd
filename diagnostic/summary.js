'use strict';

(function expose(root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.diagnosticSummary = factory();
})(globalThis, () => {
  function summarizeMeasurements(result) {
    const cdn = result.cdnIcmp || {};
    const entries = [
      ['Ping ao roteador', result.router?.value],
      ['Ping ao DNS público', result.dnsIcmp?.value],
      ['Ping à Cloudflare', cdn.value],
      ['Jitter', cdn.statistics?.jitter],
      ['Sondagens sem resposta', cdn.statistics?.lossPercent],
      ['Consulta DNS', result.dns?.value],
      ['Requisição HTTPS', result.https?.value],
      ['Download', result.download?.value],
      ['Upload', result.upload?.value],
    ];
    const type = result.physical?.interface?.type;
    if (type === 'wifi') entries.unshift(['Sinal Wi-Fi', result.physical?.signal?.value]);
    if (type === 'ethernet') entries.unshift(['Velocidade do link', result.physical?.linkSpeed?.value]);
    const missing = entries.filter(([, value]) => !Number.isFinite(value)).map(([label]) => label);
    const count = entries.length - missing.length;
    return { status: count === 0 ? 'Nenhuma medição disponível' : missing.length ? 'Parcial' : 'Completa', missing, count, total: entries.length };
  }
  return { summarizeMeasurements };
});
