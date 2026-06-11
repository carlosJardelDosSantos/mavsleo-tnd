# 🌐 MAVSLEO TND — Tech Network Diagnostics (v2.1.0)

> **Design sem Fricção.** Um diagnosticador de rede residencial em tempo real com uma interface imersiva de alta tecnologia, construído em **Electron** e **Node.js**.

O **MAVSLEO TND** foi desenvolvido para transformar o diagnóstico de rede padrão em uma experiência visual intuitiva. Diferente de ferramentas web convencionais, o aplicativo roda nativamente no sistema operacional, disparando requisições assíncronas em sequência pelas camadas físicas e lógicas da sua conexão para entregar dados estatísticos 100% reais de hardware.

---

## 🚀 Funcionalidades Específicas

* **Análise de Rede em 4 Camadas Dinâmicas:**
  * **01 / Camada Local:** Mede o tempo de resposta real (Ping) até o seu gateway padrão (roteador).
  * **02 / Camada Provedor:** Analisa a latência direta até o backbone da sua operadora (ISP).
  * **03 / Camada Internet:** Mede a comunicação global e o delay de borda utilizando infraestruturas CDN (Cloudflare).
  * **04 / Estabilidade (Jitter):** Calcula a variação milimétrica e a consistência estatística na entrega de pacotes.
* **Velocímetros em Arco (Gauges):** Visualização fluida das taxas de Download e Upload calculadas através de vazão nativa em gráficos vetoriais (SVG).
* **Gráficos Sparkline:** Linhas de tendência de pacotes renderizadas dinamicamente dentro de cada card de diagnóstico.
* **Geolocalização de Rede Segura:** Reconhecimento automático do IP público e identificação limpa do nome do seu provedor (ISP) com sistema de redundância integrada (API Fallback).
* **Interface Imersiva Frameless:** Janela customizada sem barras de menus convencionais para priorizar a estética *cyberpunk/sci-fi*.

---

## 🛠️ Tecnologias Utilizadas

* [Electron](https://www.electronjs.org/) — Framework multiplataforma
* [Node.js](https://nodejs.org/) — Ambiente de execução backend
* [Systeminformation](https://systeminformation.io/) — Coleta de dados de hardware e placas de rede
* [Ping (Node Package)](https://github.com/danielgindi/node-ping) — Ferramenta nativa de probing de pacotes ICMP
* HTML5 / CSS3 (Variáveis CSS customizadas & Animações Shimmer) / JavaScript Vanilla (IPC)

---

## 📁 Estrutura do Projeto

* ├── main.js          # Processo Principal (Backend Node.js, controle de janelas e pings)
* ├── preload.js       # Context Isolation (Ponte segura de mensageria IPC)
* ├── tnd.html         # Processo de Renderização (Interface, CSS e animações dos velocímetros)
* ├── package.json     # Manifest do projeto e gerenciamento de dependências
* ├── tnd.png          # Logo e ícone do aplicativo para Linux
* └── favicon.ico      # Ícone compilado para Windows

---

## 💻 Instalação e Execução Local

### Pré-requisitos
Certifique-se de ter o [Node.js](https://nodejs.org/) instalado em sua máquina.

1. Clone o repositório para sua máquina local:
   git clone https://github.com/SEU_USUARIO/mavsleo-tnd.git

2. Acesse a pasta do projeto:
   cd mavsleo-tnd

3. Instale as dependências necessárias:
   npm install

4. Execute o aplicativo em modo de desenvolvimento:
   npm start

---

## 📦 Como Gerar os Instaladores (Produção)

O projeto utiliza o `electron-builder` para gerar pacotes independentes, dispensando a necessidade de o usuário final ter o Node.js instalado.

Recomenda-se gerar os pacotes a partir do seu respectivo sistema operacional alvo.

### Gerar instalador para Windows (`.exe`):
No ambiente Windows, execute:
npm run build:win

### Gerar pacotes para Linux (Mint, Ubuntu, Debian):
No ambiente Linux, execute:
npm run build:linux

---

## 🔒 Segurança e Isolamento

O projeto adota rigorosamente as melhores práticas de segurança exigidas pela arquitetura moderna do Electron:
* **Context Isolation Ativado:** O código da interface gráfica não possui acesso direto aos recursos do sistema operacional.
* **Node Integration Desativado:** Scripts externos ou injeções de código não conseguem executar rotinas no terminal da máquina.
* **Tratamento de Dados:** Dados recebidos de servidores web de terceiros (como IP e ISP) são renderizados via `textContent`, anulando riscos de ataques XSS (Cross-Site Scripting).

---

## 📝 Licença

Desenvolvido por **MAVSLEO**. Sinta-se livre para clonar, estudar e sugerir melhorias abrindo uma *Pull Request* ou *Issue*.
