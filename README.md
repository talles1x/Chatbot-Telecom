# Chatbot Telecom (WhatsApp por QR code + SGP)

<p align="center"><img src="assets/readme/capa.jpg" alt="Capa do case do Chatbot Telecom: painel de atendimento" width="520"></p>

> Desenvolvido por **Talles Oliveira** ([github.com/talles1x](https://github.com/talles1x)). Licença MIT, veja [Autor e licença](#autor-e-licença).

## Objetivo

Automatizar o atendimento de um provedor de internet pelo WhatsApp: o cliente resolve sozinho, a qualquer hora, o que é mais comum no dia a dia (2ª via de boleto, liberação de confiança, triagem de suporte e interesse em contratar), e a equipe recebe só o que precisa de uma pessoa, já com o resumo pronto. O bot é integrado à API URA do SGP, então consulta contratos, faturas e conexão em tempo real, e também atende a equipe interna (caixa e técnicos) com menus próprios.

## Atendimento ao cliente

O menu tem as opções **Boleto e liberação da internet** (2ª via e liberação de confiança), **Problema na internet** (triagem e resumo da ocorrência), **Quero ser cliente**, **Falar com um atendente** e **Finalizar atendimento**, com linguagem simples e sem termos técnicos. Se a primeira mensagem já disser o que o cliente quer ("preciso do boleto", "vocês instalam em...", "minha internet caiu"), o bot vai direto ao assunto.

**Financeiro**: a 2ª via sai com link do boleto, PIX copia e cola e linha digitável. Pedidos como "me manda a chave pix", "qr code" ou "quero pagar" já levam direto ao boleto. Contratos com fatura em atraso podem receber a liberação de confiança pelo próprio bot.

**Escolha do contrato**: quando o CPF tem mais de um contrato, a lista mostra rua, bairro, cidade e ponto de referência de cada um, com os ativos primeiro. O cliente também pode escolher digitando o **número do contrato** (ex.: 4684) ou parte do **endereço/referência** ("rua das flores", "perto da igreja").

**Suporte**: o bot consulta no SGP se a conexão do cliente está online e conduz a triagem: tipo do problema, luz vermelha (LOS), reinício do roteador e uma descrição (texto, áudio ou foto). No fim, manda o resumo para o cliente, passa a conversa para o atendente e envia para a equipe (`NUMERO_EQUIPE`) o resumo com nome, CPF, contrato, endereço e ponto de referência, pronto para abrir a ocorrência. Se o cliente avisa que a internet voltou, o bot encerra o atendimento.

**Acordo**: quando a fatura mais antiga do contrato tem 75 dias ou mais de atraso (`ACORDO_MIN_DIAS`), o bot oferece um acordo com condições especiais e, se o cliente aceitar, a equipe recebe o resumo com faturas em aberto, total e dias de atraso.

**Quero contratar**: o bot pega cidade/bairro, nome e tipo de uso, indica o plano mais adequado e manda a arte dos planos (`midia/planos.jpg`). Os dados do interessado vão para `NUMERO_COMERCIAL` (ou `NUMERO_EQUIPE`). Os planos indicados ficam em `INDICACAO`, no começo de `src/fluxo.js`.

**Áudios**: o bot transcreve o áudio no próprio computador (Whisper local, sem custo e sem enviar nada para fora) e segue como se o cliente tivesse digitado. No suporte, a descrição falada vai transcrita para o técnico. O modelo (~80 MB no `whisper-base`) é baixado na primeira vez para a pasta `modelos`.

**Conversa natural**: mensagens seguidas ("oi" / "bom dia" / "tudo bem?") são respondidas uma vez só; "obrigado", "ok", 👍 ou figurinha recebem um "Por nada!"; reclamações sérias vão direto para uma pessoa; CPF mandado logo de cara é aproveitado; e, se o cliente para no meio do fluxo, o bot manda um lembrete (`LEMBRETE_MIN`).

**Palavras-chave**: o que o bot entende de texto livre (intenção, agradecimento, pedido de atendente e respostas para cada pergunta) fica em `src/entender.js` e nas `chave` das opções em `src/fluxo.js`. Gírias e abreviações comuns (vc, net, tô, obg, vlw, pfv, 2ª via...) são normalizadas. O `npm test` confere mais de 100 frases reais.

## Menu da equipe

Os números em `ATENDENTE_NUMEROS` ou em algum caixa de `CAIXAS` (por exemplo, o atendente de um ponto de recebimento) recebem um menu próprio:

- **Fechar o caixa**: puxa do SGP os pagamentos do dia baixados pelos usuários daquele caixa e manda um **PDF** com o total, a quantidade, o total por forma de pagamento (dinheiro, PIX, cartão...) e a lista para conferência (hora, contrato, nome completo, CPF/CNPJ, forma de pagamento e valor), com o resumo na legenda. Cada caixa (`CAIXAS=Nome|usuários do SGP|números`) tem seus próprios usuários; quem cuida de mais de um caixa escolhe qual fechar. Como a API do SGP não informa o ponto de recebimento, quando dois caixas usam o mesmo usuário do SGP o bot lista os pagamentos do dia e quem fecha responde quais são daquele caixa (ex.: *1, 3, 5*, *1-4* ou *todos*).
- **Cadastrar cliente**: a equipe cola a ficha (nome, CPF, endereço com referência, telefone, vencimento e plano), o bot confere os dados (CPF válido, telefone com DDD, dia do vencimento), mostra o resumo para confirmar ou corrigir e cria o pré-cadastro no SGP (`PRECADASTRO_SGP=true`). Se o SGP recusar, mostra o motivo e avisa a equipe para cadastrar manualmente. Os ids de plano, vencimento, POP e portador saem do `diagnostico-precadastro.bat`.
- **Falar com atendente**: passa a conversa para uma pessoa.

## Menu dos técnicos

Os números em `TECNICO_NUMEROS` recebem outro menu, com o técnico cumprimentado pelo nome (`5583999999999=Fulano`):

- **Consultar cliente**: pelo ID do SGP (número do contrato) ou CPF/CNPJ, mostra nome completo, endereço com número, ponto de referência, plano, telefones e se a conexão está online.
- **Ver se está online**: mostra 🟢 online / 🔴 offline de cada contrato do cliente.
- **Criar ocorrência**: pede o ID do SGP ou o CPF e a descrição, abre o chamado direto no SGP e responde com o protocolo. A ocorrência e a ordem de serviço já saem com o técnico que pediu como **responsável** (campos `responsaveloc` e `responsavel` da API): o bot procura o técnico pelo nome na lista de técnicos do SGP, ou usa o usuário informado em `TECNICO_NUMEROS` (`5583999999999=Fulano@usuario.sgp`). Antes da descrição, o bot pergunta quem foi o **técnico auxiliar** (os outros técnicos, ou nenhum), que vai na O.S. pelo campo `tecnicos`. Os técnicos administradores (`TECNICO_ADMINS`) escolhem para qual técnico vai a O.S., e o bot manda a O.S. com a ficha do cliente e a descrição no WhatsApp desse técnico.
- **Ocorrência pela foto da ficha**: o técnico manda o print da ficha do cliente (do app do SGP) e o bot lê a imagem no próprio computador (OCR com `tesseract.js`, ampliando fotos pequenas com `jimp`), acha o cliente no SGP conferindo o nome com cada número da ficha (ou pelo CPF), mostra a ficha e pergunta se é para abrir ocorrência (ou ver se está online, atualizar telefone/referência ou passar para a equipe). Depois pede a descrição por texto ou áudio para abrir a ocorrência. Um áudio só com "abre essa OS aí" não vira descrição: o bot pergunta qual é o problema. Só o print da ficha do app do SGP é lido assim; outras fotos (documento, casa), mensagens encaminhadas e respostas que não têm a ver com a pergunta vão direto para a equipe.
- **Atualizar telefone ou referência**: pelo ID ou CPF, mostra a referência e os telefones atuais. O telefone novo é adicionado ao contrato no SGP (a API só permite adicionar). O ponto de referência fica registrado como anotação com aviso no cadastro e no contrato, e a equipe é avisada para trocar o campo, porque a API do SGP não altera endereço.
- **Falar com atendente**: passa a conversa para uma pessoa.

Em qualquer passo, *0* volta ao menu.

## Painel no navegador

Com o bot ligado, abra `painel.bat` (ou acesse `http://localhost:3210` no computador do bot). Também abre pela rede interna por HTTPS, com login por atendente, e funciona no celular.

<p align="center"><img src="assets/readme/painel-visao-geral.jpg" alt="Visão geral do painel: fila, conversas do dia, aviso de problema geral e resumo do bot" width="860"></p>

**Visão geral**: quem está aguardando, maior espera, conversas por hora, resumo do bot no dia e o cartão **Problema geral na rede** (veja abaixo).

**Conversas**
- Lista com filtros (Fila, Equipe, Atendendo, Todas) e busca por nome, número ou qualquer palavra já trocada nas mensagens.
- **Fila com protocolo**: quando o cliente pede atendente, a conversa entra em *Aguardando* com um número de protocolo; quando alguém responde, vira *Em atendimento*. **Assumir** pausa o bot e **Encerrar** religa o bot, com ou sem a mensagem de encerramento e a pesquisa de satisfação.
- **Respostas rápidas** em botões e pelo atalho `/` (busca por qualquer parte do atalho ou do texto; `{nome}`, `{saudacao}`, `{protocolo}`, `{atendente}`).
- Fotos, áudios (com transcrição), vídeos e PDFs na conversa; envio de arquivos, **áudio gravado no painel** e mensagens **agendadas**.
- **Ficha do cliente no SGP** ao lado: contrato, situação, online/offline, plano, endereço, faturas em aberto (com envio de boleto e PIX), **ocorrências abertas** e **atendimentos anteriores**, além de etiquetas e notas internas.
- **Abrir ocorrência** direto da conversa, com botão para melhorar o texto antes de enviar ao SGP.
- **Corretor**: corrige maiúsculas, abreviações, acentos e erros de digitação das mensagens de quem estiver marcado em Configurações; o **corretor do teclado** sugere palavras e corrige ao apertar espaço, como no celular.

<p align="center"><img src="assets/readme/painel-conversa.jpg" alt="Conversa aberta com a ficha do cliente no SGP e o aviso de visita técnica concluída" width="860"></p>

**Atendimentos**: visão do supervisor, com quem está aguardando (aviso com som depois do tempo escolhido), clientes **sem resposta** em atendimento, mensagens agendadas e as **visitas técnicas concluídas** esperando confirmação da pesquisa.

<p align="center"><img src="assets/readme/painel-atendimentos.jpg" alt="Atendimentos: visitas técnicas concluídas esperando confirmação e fila de espera" width="860"></p>

**Relatórios**: atendimentos encerrados, tempo até a primeira resposta, tempo de atendimento, satisfação (com nota semana a semana por atendente) e o que melhorar a partir dos comentários.

<p align="center"><img src="assets/readme/painel-relatorio.jpg" alt="Relatório de atendimento no tema claro: indicadores, atendimentos por dia e o que melhorar" width="860"></p>

**Rotinas automáticas** (Configurações › Lembretes e pós-visita):
- **Lembrete de vencimento**: alguns dias antes, manda o lembrete com PIX e código de barras para clientes que já falaram com o bot. Começa desligado, tem prévia de quem recebe, limite por dia, intervalo entre envios e só roda no horário de atendimento.
- **Pesquisa pós-visita**: quando uma ocorrência é fechada no SGP, ela aparece em amarelo para um atendente **confirmar** o envio da pergunta "o problema foi resolvido?". Se não foi, a conversa volta para a fila.

<p align="center"><img src="assets/readme/painel-lembretes.jpg" alt="Configurações do lembrete de vencimento e da pesquisa pós-visita" width="860"></p>

**Problema geral e queda em massa**: um botão liga um aviso (com modelos prontos e mensagem livre) que o bot manda uma vez para quem reclamar que a internet caiu. Sozinho, o bot também detecta vários clientes da mesma região sem internet em poucos minutos e mostra uma faixa no topo do painel.

**No celular**: o painel se adapta à tela, com menu lateral, ficha do cliente em painel próprio e botões grandes.

<p align="center"><img src="assets/readme/painel-celular.jpg" alt="Painel no celular: visão geral, atendimentos e conversa" width="860"></p>

**Avisos**: o sino liga som e notificação quando um cliente entra na fila, manda mensagem estando na fila ou fica muito tempo sem resposta.

**WhatsApp**: mostra as duas linhas (conectada, carregando ou QR code) e reconecta sozinho quando a página do WhatsApp Web trava.

Os atendimentos, etiquetas, notas, respostas e agendadas ficam em `dados/atendimento.json`, as rotinas em `dados/rotinas.json`, o histórico da busca em `dados/mensagens.jsonl` e os textos editados em `dados/textos.json`, tudo no computador do bot. `PAINEL=false` desliga o painel e `PAINEL_PORTA` troca a porta.

> As imagens acima usam dados fictícios (empresa "Minha Telecom" e clientes de exemplo).

## Como o atendente usa

- Quando o cliente pede atendente (ou manda foto ou comprovante), o bot avisa o cliente, deixa a conversa como **não lida** e fica em silêncio nessa conversa por 3h (`PAUSA_HUMANO_HORAS`).
- Quando o atendente responde uma conversa pelo celular, o bot sai dela automaticamente.
- Quando o atendente encerra o atendimento com uma mensagem como "atendimento finalizado", "vou encerrar seu atendimento" ou "agradecemos o contato" (ou manda `#fim`), o bot volta a atender aquele cliente na próxima mensagem dele. A despedida enviada logo em seguida ("tenha um bom dia") não pausa o bot de novo.
- `#bot` enviado pelo atendente na conversa religa o bot para aquele cliente; `#pausa` desliga. Os comandos são apagados da conversa sozinhos.
- Fora do horário de atendimento (`HORARIO_DIAS`, `HORARIO_TURNOS` e `HORARIO_TEXTO`), quem pede atendente recebe a mensagem com o horário.

## Segurança e LGPD

- **Identidade do titular**: nome, rua e ponto de referência só aparecem quando o WhatsApp é do titular (o número bate com um telefone do cadastro no SGP) ou quando a pessoa informa os 4 últimos dígitos de um telefone cadastrado ou o nome da rua/sítio do endereço. Sem isso, o atendimento segue mostrando só bairro e cidade.
- O cliente vê só o necessário: nome abreviado (Maria S. S.) e endereço sem número, complemento e CEP. O CPF aparece mascarado nas mensagens, na janela e no log.
- Um mesmo WhatsApp consulta até 3 CPFs/CNPJs diferentes por dia (`LIMITE_CPFS_DIA`).
- Os dados completos ficam só no resumo interno enviado para a equipe.
- O bot lembra o CPF/contrato de cada número e, na próxima vez, só pede confirmação. Esses dados e as conversas em andamento ficam em `dados/estado.json`, no próprio computador do bot.
- Não vão para o repositório (estão no `.gitignore`): `.env`, `.sessao`, `.wwebjs_cache`, `dados`, `logs`, `modelos`, `midia` e `qrcode.png`.

## Boas práticas de envio

O bot mostra "digitando…" com tempo variável antes de cada resposta, responde apenas a quem mandou mensagem, ignora grupos, status e avisos automáticos do WhatsApp, e não faz disparos em massa.

## Tecnologias

Node.js, [whatsapp-web.js](https://github.com/wwebjs/whatsapp-web.js) (conexão por QR code), API URA do SGP, Whisper local via `@huggingface/transformers` (transcrição de áudio), `tesseract.js` (leitura de imagens), `ffmpeg-static` (conversão de áudio) e o navegador do próprio WhatsApp Web para gerar os PDFs.

## Instalar

1. Instale o **Node.js 20 ou mais novo** (nodejs.org, versão LTS).
2. Clone este repositório (ou baixe o ZIP) no computador do bot.
3. Copie `.env.example` para `.env` e preencha `SGP_URL`, `SGP_TOKEN` e `SGP_APP` (gerados no SGP em Administração > Integrações > Tokens). As outras opções estão explicadas no próprio arquivo.
4. Dê dois cliques em `instalar.bat` (ou rode `npm install`).
5. Coloque a arte dos planos em `midia/planos.jpg`.

## Testar sem WhatsApp (simulador)

- `npm run simular:mock` testa o fluxo com dados de exemplo. CPF de teste: `100.000.098-22` (2 contratos, um com fatura atrasada). Quando o bot pedir os 4 últimos dígitos do telefone, responda `0000`, ou defina `SIMULADOR_NUMERO=5583999990000` para simular o WhatsApp do titular.
- `npm run simular` (ou `simular.bat`) usa o SGP de verdade. Com `DEBUG=true` no `.env`, a janela mostra as respostas do SGP.
- Para testar os menus da equipe e dos técnicos, use o mesmo número em `SIMULADOR_NUMERO` e em `ATENDENTE_NUMEROS` ou `TECNICO_NUMEROS` (usuário de caixa de teste: `caixa.teste`). O PDF do fechamento fica salvo na pasta `dados`.

Comandos no simulador: `#humano` (atendente assume), `#bot` (religa), `#foto` (cliente manda imagem), `#audio C:\caminho\do\audio.ogg` (cliente manda áudio), `sair`.

## Rodar no WhatsApp

1. No `.env`, coloque seu número em `TESTE_NUMEROS` (ex.: `5583999999999`) para o bot responder só você enquanto testa.
2. Dê dois cliques em `iniciar.bat` (ou rode `npm start`).
3. No celular: WhatsApp > Aparelhos conectados > Conectar um aparelho > leia o QR (ele também fica salvo em `qrcode.png`).
4. A sessão fica salva na pasta `.sessao`, então o QR só é pedido uma vez.
5. Para atender todos os clientes, deixe `TESTE_NUMEROS` vazio.

## Deixar rodando direto

O `iniciar.bat` mantém o bot sempre ligado: se ele reiniciar, volta sozinho e responde o que chegou nesse intervalo. Para ele abrir junto com o computador:

1. Clique com o botão direito em `iniciar.bat` > **Criar atalho**.
2. Aperte `Windows + R`, digite `shell:startup` e dê Enter.
3. Mova o atalho criado para essa pasta.

## Log

Cada mensagem aparece na janela e fica salva em `logs/bot-AAAA-MM-DD.txt`: `[entrada]` (o que chegou e em que etapa), `[áudio]` (texto transcrito), `[entendi]` (intenção detectada), `[bot →]` (o que respondeu) e `[etapa]` (para onde a conversa foi). CPF e números longos aparecem mascarados, e os logs ficam só no computador do bot.

## Autor e licença

Projeto desenvolvido por **Talles Oliveira** ([github.com/talles1x](https://github.com/talles1x)).

© 2026 Talles Oliveira. Distribuído sob a **licença MIT**: você pode usar, copiar, modificar e distribuir este código, inclusive em projetos comerciais, desde que mantenha o aviso de copyright e a licença em todas as cópias ou partes substanciais. Os termos completos estão no arquivo [LICENSE](LICENSE).
