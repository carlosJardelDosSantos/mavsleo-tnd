# MAVSLEO TND — Tech Network Diagnostics

Aplicativo Electron para medições pontuais de rede, com interface escura e responsiva. O TND apresenta os resultados disponíveis sem atribuir automaticamente uma causa à falha.

## Medições

- **Ping ao roteador:** RTT ICMP para o próximo salto da rota selecionada; no Windows, a rota usada é a que o sistema escolhe para `1.1.1.1`.
- **Ping ao DNS público:** RTT ICMP para `8.8.8.8`; é distinto de uma consulta de resolução DNS.
- **Ping à Cloudflare:** RTT ICMP para `1.1.1.1`. O jitter é a média das diferenças entre RTTs válidos consecutivos; a porcentagem de sondagens sem resposta refere-se a esse destino.
- **Consulta DNS:** tempo de resolução A de `cloudflare.com` pelo resolvedor configurado no sistema.
- **Requisição HTTPS:** tempo do pedido até o fim da resposta de `speed.cloudflare.com`, incluindo eventuais custos de DNS, conexão, TLS e servidor.
- **Download e upload:** transferências independentes de até 5 MB cada para os endpoints de medição da Cloudflare. A duração inclui conexão e resposta; resultados não representam necessariamente a capacidade máxima contratada. Uma recusa do serviço é exibida como indisponibilidade ou falha.
- **Interface ativa:** selecionada pela rota IPv4 padrão no Linux e pela rota para `1.1.1.1` no Windows. No Linux, sinal Wi-Fi é lido em dBm por `iw` ou `iwconfig`; no Windows, qualidade percentual via sistema. Para Ethernet, mostra a velocidade de link reportada pelo sistema. Sem leitura confiável, mostra “Indisponível”.
- As barras Wi-Fi são faixas aproximadas da leitura: em dBm, cinco barras a partir de −60, quatro de −67, três de −75, duas de −85 e uma abaixo disso; em percentual, cada faixa de 20 pontos acende uma barra. O valor original fica disponível na descrição acessível e ao passar o cursor.
- Os arcos de download e upload comparam os dois resultados: o maior corresponde ao arco completo. Eles não indicam o limite do plano e ficam neutros quando falta uma das medições.
- **IP público e provedor:** a cada varredura, uma consulta HTTPS a `ipwho.is` retorna o endereço de saída e a operadora associada, quando disponível. O serviço recebe o IP de origem da conexão; uma VPN ou proxy pode alterar o endereço e a operadora apresentados. Se a consulta falhar, os campos ficam indisponíveis.

Cada destino ICMP recebe 20 sondagens, com concorrência e tempo limitados. O motor calcula mínimo, máximo, média, mediana, percentil 95, jitter e porcentagem de sondagens sem resposta. Falhas de execução são distintas de zero medido e não entram no denominador de sondagens observáveis.

O resumo informa **Completa** quando todas as medições aplicáveis têm resultado, **Parcial** quando apenas algumas têm resultado, com uma lista do que faltou, ou **Nenhuma medição disponível**. A interface do sistema não é, por si só, uma medição numérica; sinal Wi-Fi ou velocidade Ethernet entram no resumo quando o tipo de interface é conhecido. Zero é um resultado válido.

## Requisitos e execução

São necessários Node.js e as dependências do projeto. No Linux, `ip` e `ping` devem estar disponíveis; para RSSI Wi-Fi, instale `iw` ou `iwconfig`. Permissões, bloqueios de ICMP, proxies e acesso aos serviços externos podem afetar as medições. A rota utilizada é IPv4.

```sh
npm install
npm start
```

Para executar os testes automatizados:

```sh
npm test
```

Para empacotar no sistema de destino:

```sh
npm run build:linux
npm run build:win
```

## Estrutura

- `main.js` e `preload.js`: janela Electron e comunicação IPC com isolamento de contexto.
- `diagnostic/engine.js`: coleta, tempos, estatísticas e estados das medições.
- `diagnostic/summary.js`: classificação das medições disponíveis.
- `tnd.html`: apresentação e controles.
- `test/`: testes automatizados de cálculos, falhas e ciclos de apresentação.
- `.design/diagnostic-accuracy/IMPLEMENTATION.md`: metodologia, validações e limitações.

O motor foi executado em Linux, e o ciclo conectado → desconectado → reconectado foi validado manualmente pelo usuário no Electron em Linux. A validação manual no Windows e o teste físico com roteador acessível e internet indisponível permanecem pendentes. A disponibilidade futura dos endpoints da Cloudflare não é garantida.
