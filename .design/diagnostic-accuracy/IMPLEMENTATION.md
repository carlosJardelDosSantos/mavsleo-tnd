# Diagnostic accuracy — implementação

## Problemas encontrados

- A interface escolhida era a primeira com IPv4, sem comprovar a rota padrão; sinal e velocidade de upload eram inventados.
- Falhas ICMP geravam média zero; ausência de gateway interrompia a varredura e deixava o botão bloqueado.
- O suposto teste de download usava o tempo de uma pequena resposta, um numerador fixo e um fallback de 350 Mbps. O upload era 35% desse valor.
- Média de destinos distintos e limites arbitrários produziam uma conclusão sem evidência de causa. A interface confundia o DNS público com um salto do provedor.

## Correções e metodologia

- A rota IPv4 padrão de menor métrica é consultada no Linux por `ip -j -4 route show default` e no Windows por `Get-NetRoute` e `Get-NetIPInterface`. A interface correspondente é selecionada pelo nome; uma VPN realmente escolhida pela rota é identificada como virtual quando o sistema a reporta, sem substituição arbitrária. Sem rota ou associação segura, o estado é indisponível.
- Wi-Fi: Linux usa RSSI em dBm reportado por `iw dev <interface> link` ou, se indisponível, `iwconfig <interface>`; Windows usa qualidade percentual reportada por `netsh`, via systeminformation. O dBm que a biblioteca infere de qualidade não é usado. Ethernet: velocidade negociada reportada pelo sistema, em Mbps. Sem ferramenta, permissão, associação ou valor confiável, retorna nulo.
- ICMP: 20 processos de sonda por destino (gateway, 8.8.8.8 e 1.1.1.1), até 4 por destino em paralelo, timeout de 2,2 s mais 0,8 s de tolerância por processo. Cada amostra conserva estado e valor. Respostas como `time<1ms` são classificadas como não quantificadas, sem inventar um RTT exato. A concorrência pode afetar o jitter.
- Estatísticas sobre RTTs válidos: mínimo, máximo, média, mediana, p95 pelo método nearest-rank e jitter como média das diferenças absolutas entre RTTs válidos consecutivos na ordem de emissão. A perda exibida é a proporção de sondas sem resposta entre sondas observáveis, não uma medida universal de perda de pacotes. Falhas de execução não integram o denominador; respostas não quantificadas contam como observáveis. Com nenhuma sonda observável a porcentagem é nula. Jitter requer dois RTTs válidos.
- DNS: uma consulta A real de `cloudflare.com` com o resolvedor configurado no sistema; tempo monotônico desde início da consulta até resposta. É separada do RTT ICMP para 8.8.8.8. Cache e resolvedor local influenciam o valor.
- HTTPS: `GET https://speed.cloudflare.com/__down?bytes=0`; o tempo monotônico vai do início do pedido à conclusão da resposta e pode incluir DNS, estabelecimento da conexão, TLS, processamento e resposta. Não é um RTT de rede puro.
- Download: `GET /__down?bytes=5000000`; conta os bytes efetivamente recebidos e só retorna velocidade se o corpo tiver os 5.000.000 bytes esperados e o HTTP for bem-sucedido. Upload: `POST /__up?bytes=5000000` com 5.000.000 bytes e exige resposta HTTP de sucesso. Em cada direção Mbps = bytes × 8 / duração monotônica / 1.000.000, desde o início do pedido até a resposta completa; conexão, TLS e servidor estão incluídos. São transferências independentes, com tempo máximo de 8 s cada, que consomem até 10 MB de dados de aplicação. Não representam necessariamente a capacidade máxima de um plano.
- Endpoints correspondem à [documentação oficial de measurement endpoints](https://developers.cloudflare.com/network-quality/reference/measurement-endpoints/) e ao [cliente oficial](https://github.com/cloudflare/speedtest). A documentação atual informa uso de token; o serviço pode exigir autorização, bloquear ou limitar pedidos. Uma recusa é erro explícito e nunca vira velocidade fictícia.
- Métricas carregam valor numérico ou nulo, unidade separada, fonte, método, amostragem e estado; cada estatística também possui esses metadados. Falhas parciais prosseguem. O processo principal possui limite externo de 55 s; limites individuais controlam processos, DNS e requisições. IPC aceita solicitações apenas da janela principal e bloqueia execuções simultâneas. Módulo incluído no Electron Builder.
- O resumo mostra RTT médio de 1.1.1.1, DNS e HTTPS identificados e estado de conclusão; não calcula média entre destinos nem afirma causa ou saúde geral.
- O estado geral conta os valores numéricos efetivamente presentes, inclusive zero e valores de amostras parciais. Ping dos três destinos, jitter, percentual de sondas sem resposta, DNS, HTTPS, download e upload são considerados; sinal Wi-Fi ou velocidade Ethernet entra quando o tipo da interface é conhecido. A identificação da interface não conta como medição. Em estado parcial, a interface lista os valores ausentes. Uma taxa observada de 100% sem resposta é um resultado, ainda que nenhum RTT esteja disponível.
- Cada nova varredura limpa os valores, gráficos e identificação da execução anterior; a finalização também atualiza os cartões que não receberam evento intermediário, inclusive no caso de erro ou timeout.

## Limitações técnicas

- Windows não foi testado neste ambiente; nomes de interface, localização do `netsh`, permissões do PowerShell e disponibilidade dos comandos precisam de validação nativa. Linux requer `ip`, `ping` e, para RSSI Wi-Fi, `iw` ou `iwconfig`; permissões e rede podem impedir medições. IPv6-only não é coberto pela seleção da rota IPv4.
- Os prazos DNS/HTTPS usam cancelamento e limites de tempo; os limites da biblioteca de enumeração do sistema são tratados com timeout externo, mas chamadas nativas síncronas podem bloquear o event loop do processo principal. Em timeout geral, uma operação subjacente poderá terminar depois, mas seus eventos atrasados não são enviados à janela.
- 20 pings × 3 destinos podem ser filtrados, tratados com prioridade baixa ou não refletir perda de tráfego de aplicação. P95 e jitter são amostras pequenas, não garantias. `ping` pode não fornecer RTT numérico para respostas abaixo da resolução do sistema.
- Serviço externo, política de autorização, proxy, latência, buffering e velocidade do host influenciam transferências. Upload contabiliza o corpo enviado somente após resposta HTTP bem-sucedida; não mede bytes confirmados pelo destino final além da aceitação do endpoint. Sem uma resposta completa, não retorna taxa.
- DNS de sistema pode consultar cache. O cabeçalho consulta `https://ipwho.is/` a cada varredura e exibe o IP de origem e o campo `connection.isp` da mesma resposta; sem operadora mostra “Indisponível”. O serviço recebe o IP público da conexão e pode estar indisponível ou sujeito a limite de consultas; VPN ou proxy podem alterar o endereço observado. O IP local não é exibido. Nenhuma classificação automática de causa é produzida.

## Testes realizados

- `npm test`: estatísticas, zero versus indisponível, perda, concorrência e ordem de sondas, respostas HTTP recusadas ou incompletas, limite de tempo, bytes e direções independentes e falhas parciais simuladas exclusivamente nos testes.
- Varredura real no Linux, fora do isolamento de rede: interface, DNS, ICMP, HTTPS, download e upload reportaram sucesso; término em aproximadamente cinco segundos. Isto não valida Windows nem garante disponibilidade futura dos endpoints.
- No sandbox sem acesso de rede, a varredura terminou com estados explícitos de erro/indisponibilidade e sem fallback numérico.
- Renderização da janela em 1150 × 850 no Firefox headless com dados simulados de teste, incluindo uma transferência com falha; não substitui validação integrada no Electron.
- Linux: na interface Wi-Fi da rota padrão, `iw` estava ausente; `iwconfig` reportou −41 dBm e, em consulta posterior, o motor leu −40 dBm a partir de `iwconfig`. Valores são amostras distintas e podem variar.
- Testes automatizados de apresentação cobrem Completa, Parcial, Nenhuma medição disponível, zero válido e a sequência simulada conectado → desconectado → reconectado, além de conclusão interrompida. Gateway acessível com serviços externos indisponíveis foi testado com dados simulados. A renderização do estado parcial foi conferida no Firefox headless.
- O usuário confirmou a validação manual do ciclo conectado → desconectado → reconectado no Electron em Linux. Essa confirmação é distinta do teste automatizado com estados simulados.

## Pendências para integração visual

- Exibir mínimo, máximo, mediana, p95, contagem de sondas e estados individuais, além da metodologia, origem e intervalos em detalhes da interface.
- Apresentar diferenças entre resposta ICMP, resolução DNS e duração HTTPS e entre velocidade de link e throughput; indicar casos de amostra parcial e testes de transferência recusados.
- Permanecem pendentes a validação manual no Windows e o teste físico com roteador acessível e internet indisponível.
