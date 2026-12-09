# Janela principal — contexto

- Escopo: redesenho visual STANDARD da janela de diagnóstico; preservar Electron, fluxo, dados e controles.
- Entrada: `tnd.html`, com marcação, tokens CSS e apresentação dos eventos no mesmo arquivo.
- Runtime: Electron; `main.js` e `preload.js` fornecem as medições e eventos existentes.
- Janela padrão: 1150 × 850. Sem biblioteca de interface ou fontes externas.
- Linguagem: pontos medidos em sequência e indicadores de estado; jitter e perda são propriedades das medições.
- Limites: o item chamado provedor mede um DNS público; upload é estimado e download tem fallback. Não representar a sequência como traceroute nem inventar causas.
- Evidências consultadas: `package.json`, `tnd.html`, `main.js`.
