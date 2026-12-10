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
  function connectionConclusion(result = {}) {
    const ok = measurement => measurement?.status === 'ok' && Number.isFinite(measurement.value);
    const responded = ping => Number.isFinite(ping?.value) || ping?.observations?.some(sample => sample.status === 'unquantified' || sample.status === 'ok');
    const failed = measurement => ['error', 'no_response'].includes(measurement?.status);
    if (ok(result.https)) {
      const download = ok(result.download), upload = ok(result.upload);
      return {
        title: 'Seu computador conseguiu acessar a internet.',
        support: download && upload ? 'O teste conseguiu baixar e enviar dados.'
          : download ? 'O teste baixou dados, mas não foi possível confirmar o envio.'
            : upload ? 'O teste enviou dados, mas não foi possível confirmar o download.'
              : 'Não foi possível confirmar o download nem o envio de dados.',
      };
    }
    if (result.physical?.status === 'disconnected' &&
        ![result.router, result.dnsIcmp, result.cdnIcmp].some(responded) &&
        ![result.dns, result.download, result.upload].some(ok)) {
      return { title: 'Nenhuma conexão de rede detectada.', support: 'Conecte-se ao Wi-Fi ou verifique o cabo.' };
    }
    const router = responded(result.router);
    const external = [result.dnsIcmp, result.cdnIcmp, result.dns, result.https, result.download, result.upload];
    if (router && external.every(failed)) {
      return {
        title: 'Seu roteador respondeu, mas os serviços testados ficaram inacessíveis.',
        support: result.physical?.interface?.type === 'ethernet'
          ? 'Confira o cabo e veja se outro aparelho conectado ao roteador também está sem acesso.'
          : result.physical?.interface?.type === 'wifi'
            ? 'Confira se outro aparelho no mesmo Wi-Fi também está sem acesso.'
            : 'Confira se outro aparelho conectado ao roteador também está sem acesso.',
      };
    }
    const worked = [];
    if (router) worked.push('o roteador respondeu');
    if (responded(result.dnsIcmp)) worked.push('o Google respondeu ao teste de tempo');
    if (responded(result.cdnIcmp)) worked.push('a Cloudflare respondeu ao teste de tempo');
    if (ok(result.dns)) worked.push('a consulta de nomes funcionou');
    if (ok(result.download)) worked.push('o download funcionou');
    if (ok(result.upload)) worked.push('o envio de dados funcionou');
    const missing = [];
    if (!router) missing.push('o teste do roteador');
    if (!responded(result.dnsIcmp)) missing.push('o teste de tempo até o Google');
    if (!responded(result.cdnIcmp)) missing.push('o teste de tempo até a Cloudflare');
    if (!ok(result.dns)) missing.push('a consulta de nomes');
    if (!ok(result.https)) missing.push('a verificação de acesso à internet');
    if (!ok(result.download)) missing.push('o download');
    if (!ok(result.upload)) missing.push('o envio de dados');
    return worked.length
      ? { title: 'O teste trouxe resultados parciais.', support: `${worked[0][0].toUpperCase() + worked[0].slice(1)}${worked.length > 1 ? '; ' + worked.slice(1).join('; ') : ''}. Não foi possível confirmar: ${missing.join(', ')}.` }
      : { title: 'Não foi possível concluir o teste.', support: 'As medições ficaram indisponíveis. Verifique a conexão e tente novamente.' };
  }
  return { summarizeMeasurements, connectionConclusion };
});
