// Copyright (c) 2026 Talles Oliveira (github.com/talles1x)
// Licença MIT: pode usar e modificar, mantendo este aviso de autoria. Veja o arquivo LICENSE.
// Dois WhatsApp no mesmo bot. A "linha 1" é o número de sempre (sessão em .sessao); a "linha 2" é opcional,
// ligada pelo painel (Configurações › WhatsApp), com sessão própria em .sessao/session-linha2.
// O resto do bot usa um objeto só ("zap") com a mesma cara do client do whatsapp-web.js:
// - eventos de mensagem chegam das duas linhas;
// - cada conversa lembra por qual linha o cliente falou por último, e a resposta sai por ela;
// - eventos de conexão (QR, pronto, caiu) são só da linha 1; a linha 2 cuida dos próprios.
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const { execFile } = require('child_process');

const EVENTOS_CONEXAO = new Set(['qr', 'authenticated', 'loading_screen', 'change_state', 'auth_failure', 'ready', 'disconnected']);

function criarLinhas({ Client, LocalAuth, dataPath, puppeteer, estado, registrar = () => {}, aoMudar = () => {} }) {
  const ARQ = path.join(__dirname, '..', 'dados', 'linhas.json');
  let config = { linha2: false, nome1: '', nome2: '', permissoes: {} };
  try { if (fs.existsSync(ARQ)) config = { ...config, ...JSON.parse(fs.readFileSync(ARQ, 'utf-8')) }; } catch {}
  const salvarConfig = () => { try { fs.mkdirSync(path.dirname(ARQ), { recursive: true }); fs.writeFileSync(ARQ, JSON.stringify(config, null, 2)); } catch {} };

  const ouvintes = []; // [evento, fn] registrados no zap (valem para as linhas que existirem)
  const linhas = new Map(); // '1' | '2' -> { id, client, estado, qr, desde }

  // Conversa -> linha por onde o cliente falou por último (fica salvo entre reinícios)
  const doChat = new Map(Object.entries(estado.ler('linhaDoChat', {})));
  let gravar = null;
  const lembrar = (chatId, linha) => {
    if (!chatId || String(chatId).endsWith('@g.us') || chatId === 'status@broadcast') return;
    if (doChat.get(chatId) === linha) return;
    doChat.set(chatId, linha);
    clearTimeout(gravar);
    gravar = setTimeout(() => estado.gravar('linhaDoChat', Object.fromEntries(doChat)), 3000);
  };

  // Conversas que são o outro WhatsApp da própria empresa (o @lid nem sempre revela o número):
  // quando uma linha manda mensagem e a outra recebe a mesma mensagem, quem mandou é o outro escritório
  const outrosEscritorios = new Set((estado.ler('chatsOutroEscritorio', []) || []).filter((c) => !/@(broadcast|g\.us|newsletter)$/.test(c)));
  const cacheChats = { valor: null, em: 0, pedido: null };
  const enviadasPor = new Map(); // id da mensagem -> linha que mandou (últimas 300)
  const marcarOutro = (chatId) => {
    if (!chatId || outrosEscritorios.has(chatId) || /@(broadcast|g\.us|newsletter)$/.test(chatId)) return;
    outrosEscritorios.add(chatId);
    estado.gravar('chatsOutroEscritorio', [...outrosEscritorios]);
    registrar(`[whatsapp] conversa ${chatId} reconhecida como o outro número da empresa (equipe)`);
  };
  const idCurto = (m) => (m && m.id && m.id.id) || '';
  const ehOutroEscritorio = (chatId) => outrosEscritorios.has(String(chatId || ''));

  function ligarOuvinte(l, evento, fn) {
    if (EVENTOS_CONEXAO.has(evento) && l.id !== '1') return;
    l.client.on(evento, (...args) => {
      const m = args[0];
      if (m && typeof m === 'object') { try { m._linha = l.id; } catch {} }
      return fn(...args);
    });
  }

  function criarCliente(id) {
    const client = new Client({
      authStrategy: new LocalAuth({ dataPath, ...(id === '1' ? {} : { clientId: `linha${id}` }) }),
      puppeteer,
      // O padrão é 30s para o WhatsApp Web carregar; sessão nova (sem QR lido ainda) com dois números no PC passava disso
      authTimeoutMs: 120000,
    });
    const l = { id, client, estado: 'iniciando', qr: '', desde: Date.now() };
    // Antes de tudo: anota por qual linha a conversa está
    client.on('message', (m) => {
      if (m.fromMe) return;
      lembrar(m.from, id);
      const outra = enviadasPor.get(idCurto(m));
      if (outra && outra !== id) marcarOutro(m.from);
    });
    client.on('message_create', (m) => {
      if (!m.fromMe || !m.to) return;
      lembrar(m.to, id);
      if (idCurto(m)) { enviadasPor.set(idCurto(m), id); if (enviadasPor.size > 300) enviadasPor.delete(enviadasPor.keys().next().value); }
    });
    // Ao conectar: o próprio @lid desta linha, para a outra linha reconhecer a conversa
    client.on('ready', async () => {
      try {
        const eu = client.info && client.info.wid && client.info.wid._serialized;
        const [r] = eu && client.getContactLidAndPhone ? await client.getContactLidAndPhone([eu]) : [];
        if (r && r.lid) l.lid = String(r.lid._serialized || r.lid);
        if (l.lid) for (const outra of linhas.values()) if (outra !== l) marcarOutro(l.lid);
      } catch { /* sem o lid: reconhece pela troca de mensagens */ }
    });
    client.on('call', (c) => { if (c && c.from) lembrar(c.from, id); });
    if (id !== '1') {
      const mudar = (e, qr = '') => { l.estado = e; l.qr = qr; l.desde = Date.now(); aoMudar(info()); };
      client.on('qr', async (qr) => {
        if (l.estado !== 'qr') registrar('[whatsapp] linha 2 aguardando a leitura do QR code (aba WhatsApp do painel, no computador do bot)');
        mudar('qr', await QRCode.toDataURL(qr, { width: 320 }).catch(() => ''));
      });
      // A tela de carregamento também aparece quando o WhatsApp Web ressincroniza já conectado: aí não muda o estado
      client.on('loading_screen', (pct) => { if (l.estado !== 'carregando' && l.estado !== 'conectado') mudar('carregando'); l.pct = pct; });
      client.on('change_state', (st) => { if (st === 'CONNECTED' && l.estado !== 'conectado') mudar('conectado'); });
      // Rede de segurança: se ficou em "Carregando" mas o WhatsApp já está conectado, corrige o status
      const conferir = setInterval(async () => {
        if (linhas.get(id) !== l) return clearInterval(conferir);
        if (['conectado', 'qr', 'desconectado'].includes(l.estado) || Date.now() - l.desde < 60000) return;
        const st = await Promise.race([client.getState().catch(() => null), new Promise((r) => setTimeout(() => r(null), 10000))]);
        if (st === 'CONNECTED') { mudar('conectado'); registrar('[whatsapp] linha 2 estava conectada (status corrigido)'); }
      }, 60000);
      client.on('authenticated', () => mudar('sincronizando'));
      client.on('ready', () => { mudar('conectado'); registrar(`[whatsapp] linha 2 conectada (${numeroDe(l)})`); });
      client.on('auth_failure', () => mudar('desconectado'));
      client.on('disconnected', (motivo) => {
        mudar('desconectado');
        registrar(`[whatsapp] linha 2 desconectada: ${motivo}`);
        if (!config.linha2 || linhas.get(id) !== l) return;
        // Sessão invalidada: fecha o navegador, apaga a sessão velha inteira e abre limpo (QR novo).
        // Reaproveitar a pasta antiga fazia o número cair de novo a cada reinício.
        if (motivo === 'LOGOUT') recomecarLinha2().catch((e) => registrar(`[whatsapp] não consegui reabrir a linha 2: ${e.message}`));
        else setTimeout(() => { if (linhas.get(id) === l) client.initialize().catch(() => {}); }, 15000);
      });
    }
    for (const [evento, fn] of ouvintes) ligarOuvinte(l, evento, fn);
    linhas.set(id, l);
    return l;
  }

  const numeroDe = (l) => (l && l.client.info && l.client.info.wid && l.client.info.wid.user) || '';
  const principal = () => linhas.get('1').client;
  const prontas = () => [...linhas.values()].filter((l) => l.id === '1' || l.estado === 'conectado');
  // Linha de uma conversa: a última por onde o cliente falou (se ela estiver conectada), senão a 1
  function linhaDo(chatId) {
    const id = doChat.get(String(chatId || ''));
    const l = id && linhas.get(id);
    return l && (l.id === '1' || l.estado === 'conectado') ? l : linhas.get('1');
  }
  const clientDo = (chatId) => linhaDo(chatId).client;
  // O WhatsApp Web às vezes recarrega a página sozinho e apaga as funções que o bot coloca nela
  // ("Cannot read properties of undefined (reading 'getChat')"). Nesse caso coloca de novo e repete uma vez.
  const SEM_FUNCOES = /WWebJS|reading '(getChat|sendMessage|getMessageModel|getChatModel|Chat|Msg|Contact|Cmd)'|window\.Store|WAWebCollections/;
  const reinjetando = new WeakMap();
  // Espera os módulos do WhatsApp Web voltarem; se não voltarem, recarrega a página (o whatsapp-web.js reinstala sozinho)
  async function reparar(client) {
    const pronto = () => client.pupPage.waitForFunction("(() => { try { return !!(window.require && window.require('WAWebCollections') && window.require('WAWebCollections').Chat); } catch { return false; } })()", { timeout: 20000 });
    try { await pronto(); }
    catch {
      registrar('[whatsapp] a página do WhatsApp Web travou carregando; recarregando…');
      await client.pupPage.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
      await pronto().catch(() => {});
    }
    const temUtils = await client.pupPage.evaluate(() => typeof window.WWebJS !== 'undefined').catch(() => false);
    if (!temUtils) await client.pupPage.evaluate(require('whatsapp-web.js/src/util/Injected/Utils').LoadUtils);
  }
  async function comReparo(client, fn) {
    try { return await fn(); } catch (e) {
      if (!SEM_FUNCOES.test(String((e && e.message) || e))) throw e;
      if (!reinjetando.has(client)) {
        registrar('[whatsapp] o WhatsApp Web recarregou e perdeu as funções do bot; reinstalando…');
        reinjetando.set(client, reparar(client)
          .then(() => registrar('[whatsapp] funções do bot reinstaladas'))
          .catch((er) => registrar(`[whatsapp] não consegui reinstalar: ${er.message}`))
          .finally(() => setTimeout(() => reinjetando.delete(client), 5000)));
      }
      await reinjetando.get(client);
      return fn();
    }
  }
  // ID de mensagem: "true_5583...@c.us_ABC" -> conversa
  const chatDaMensagem = (msgId) => { const p = String(msgId || '').split('_'); return p.length >= 3 ? p[1] : ''; };

  async function ligarLinha2() {
    config.linha2 = true;
    salvarConfig();
    if (linhas.has('2') && linhas.get('2').estado !== 'desconectado') return info();
    abrirLinha2();
    return info();
  }
  // Chrome da linha 2 que ficou aberto de uma tentativa anterior (ou de antes de reiniciar) segura a pasta
  // da sessão e o próximo não abre ("Não abriu"). Fecha esses Chrome antes de abrir de novo.
  function fecharChromeSobrando() {
    if (process.platform !== 'win32') return Promise.resolve();
    const pasta = pastaLinha2().replace(/'/g, "''");
    const ps = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${pasta}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
    return new Promise((r) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 20000, windowsHide: true }, () => r()))
      .then(() => new Promise((r) => setTimeout(r, 1500)))
      .then(() => fs.promises.rm(path.join(pastaLinha2(), 'lockfile'), { force: true }).catch(() => {}));
  }
  let abrindo2 = false;
  async function abrirLinha2(tentativa = 1) {
    if (abrindo2 && tentativa === 1) return;
    abrindo2 = true;
    try {
      const velha = linhas.get('2');
      if (velha) { linhas.delete('2'); try { await Promise.race([velha.client.destroy(), new Promise((r) => setTimeout(r, 8000))]); } catch {} }
      await fecharChromeSobrando();
      if (!config.linha2) return;
      const l = createLinha2();
      registrar(`[whatsapp] abrindo a linha 2${tentativa > 1 ? ' (tentando de novo)' : ''}…`);
      aoMudar(info());
      l.client.initialize().catch(async (e) => {
        if (linhas.get('2') !== l) return;
        registrar(`[whatsapp] linha 2 não abriu: ${(e && e.message) || String(e || 'o WhatsApp Web não carregou')}`);
        try { await Promise.race([l.client.destroy(), new Promise((r) => setTimeout(r, 8000))]); } catch {}
        if (tentativa < 2 && config.linha2) { abrindo2 = false; return abrirLinha2(tentativa + 1); }
        l.estado = 'desconectado';
        aoMudar(info());
      });
    } finally { abrindo2 = false; }
  }
  function createLinha2() { return criarCliente('2'); }
  const pastaLinha2 = () => path.join(dataPath, 'session-linha2');
  async function apagarSessao2() {
    try { await fs.promises.rm(pastaLinha2(), { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); return true; }
    catch (e) { registrar(`[whatsapp] não consegui apagar a sessão antiga da linha 2: ${e.message}`); return false; }
  }
  let recomecando = false;
  async function recomecarLinha2() {
    if (recomecando) return;
    recomecando = true;
    try {
      const l = linhas.get('2');
      if (l) {
        linhas.delete('2');
        try { await Promise.race([l.client.destroy(), new Promise((r) => setTimeout(r, 10000))]); } catch {}
      }
      await new Promise((r) => setTimeout(r, 1500)); // Windows solta os arquivos do Chrome
      const ok = await apagarSessao2();
      registrar(`[whatsapp] linha 2: sessão antiga ${ok ? 'apagada' : 'não apagada'}; abrindo de novo para um QR code limpo…`);
      if (!config.linha2) return;
      abrirLinha2();
    } finally { recomecando = false; }
  }
  async function desligarLinha2({ sair = false } = {}) {
    config.linha2 = false;
    salvarConfig();
    const l = linhas.get('2');
    if (!l) return info();
    linhas.delete('2');
    try { if (sair) await Promise.race([l.client.logout(), new Promise((r) => setTimeout(r, 8000))]); } catch {}
    try { await Promise.race([l.client.destroy(), new Promise((r) => setTimeout(r, 8000))]); } catch {}
    await fecharChromeSobrando();
    if (sair) { await new Promise((r) => setTimeout(r, 1500)); await apagarSessao2(); }
    registrar(`[whatsapp] linha 2 ${sair ? 'desconectada e esquecida' : 'desligada'}`);
    aoMudar(info());
    return info();
  }
  // Desconecta o número principal (sai dos aparelhos conectados) e mostra um QR novo para conectar outro
  async function sair1() {
    const c = principal();
    try { await Promise.race([c.logout(), new Promise((r) => setTimeout(r, 10000))]); } catch {}
    registrar('[whatsapp] linha 1 desconectada pelo painel; aguardando um novo QR code');
    setTimeout(() => c.initialize().catch((e) => registrar(`[whatsapp] linha 1 não reabriu: ${e.message}`)), 3000);
  }
  function nomear(linha, nome) {
    config[`nome${linha}`] = String(nome || '').replace(/[<>]/g, '').trim().slice(0, 24);
    salvarConfig();
    aoMudar(info());
  }
  // Por qual número cada atendente atende (sem nada marcado: os dois)
  const chaveNome = (n) => String(n || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  function definirPermissao(nome, ids) {
    const k = chaveNome(nome);
    if (!k) throw new Error('escolha o atendente');
    const validos = [...new Set((ids || []).map(String).filter((x) => ['1', '2'].includes(x)))];
    config.permissoes = config.permissoes || {};
    if (!validos.length || validos.length === 2) delete config.permissoes[k]; else config.permissoes[k] = validos;
    salvarConfig();
    aoMudar(info());
  }
  const linhasDe = (nome) => (config.permissoes || {})[chaveNome(nome)] || ['1', '2'];
  // Atendente pode ver/atender essa conversa? (só faz diferença com os dois números ligados)
  const pode = (nome, chatId) => !nome || linhas.size < 2 || linhasDe(nome).includes(linhaDo(chatId).id);
  function info() {
    return {
      linha2: config.linha2,
      permissoes: config.permissoes || {},
      linhas: [...linhas.values()].map((l) => ({ id: l.id, estado: l.id === '1' ? undefined : l.estado, qr: l.id === '1' ? undefined : l.qr, numero: numeroDe(l), nome: config[`nome${l.id}`] || '' })),
    };
  }
  const etiqueta = (chatId) => {
    if (linhas.size < 2) return null;
    const l = linhaDo(chatId);
    return { id: l.id, numero: numeroDe(l), nome: config[`nome${l.id}`] || '' };
  };

  // ---------- O "client" que o resto do bot usa ----------
  const zap = {
    on(evento, fn) { ouvintes.push([evento, fn]); for (const l of linhas.values()) ligarOuvinte(l, evento, fn); return zap; },
    // Um número de cada vez: a linha 2 só começa a abrir depois que a linha 1 terminou de carregar
    // (ou pediu QR, ou passaram 3 minutos), para não pesar o computador abrindo os dois juntos
    initialize() {
      const p = principal().initialize();
      let foi = false;
      const abrirOutras = (motivo) => {
        if (foi) return;
        foi = true;
        clearTimeout(limite);
        for (const l of linhas.values()) {
          if (l.id === '1') continue;
          registrar(`[whatsapp] número 1 ${motivo}; abrindo agora a linha ${l.id}…`);
          if (l.id === '2') abrirLinha2();
          else l.client.initialize().catch((e) => { l.estado = 'desconectado'; registrar(`[whatsapp] linha ${l.id} não abriu: ${e.message}`); aoMudar(info()); });
        }
      };
      const limite = setTimeout(() => abrirOutras('ainda carregando depois de 3 minutos'), 3 * 60000);
      principal().once('ready', () => setTimeout(() => abrirOutras('pronto'), 3000));
      principal().once('qr', () => abrirOutras('aguardando QR code'));
      principal().once('auth_failure', () => abrirOutras('com falha no login'));
      return p;
    },
    async destroy() { await Promise.all([...linhas.values()].map((l) => l.client.destroy().catch(() => {}))); },
    get info() { return principal().info; },
    get pupBrowser() { return principal().pupBrowser; },
    get pupPage() { return principal().pupPage; },
    getState() { return principal().getState(); },
    sendMessage(chatId, ...r) { const c = clientDo(chatId); return comReparo(c, () => c.sendMessage(chatId, ...r)); },
    getChatById(chatId) { const c = clientDo(chatId); return comReparo(c, () => c.getChatById(chatId)); },
    sendSeen(chatId) { const c = clientDo(chatId); return comReparo(c, () => c.sendSeen(chatId)); },
    // Marca como lida em todo número conectado que tenha essa conversa com mensagem não lida
    async marcarLida(chatId) {
      let feitas = 0;
      for (const l of prontas()) {
        const chat = await l.client.getChatById(chatId).catch(() => null);
        if (!chat || !chat.unreadCount) continue;
        if (await l.client.sendSeen(chatId).catch(() => false)) feitas++;
      }
      return feitas;
    },
    markChatUnread(chatId) { return clientDo(chatId).markChatUnread(chatId); },
    getProfilePicUrl(chatId) { return clientDo(chatId).getProfilePicUrl(chatId); },
    async getMessageById(msgId) {
      const primeira = clientDo(chatDaMensagem(msgId));
      const m = await primeira.getMessageById(msgId).catch(() => null);
      if (m) return m;
      for (const l of prontas()) if (l.client !== primeira) { const x = await l.client.getMessageById(msgId).catch(() => null); if (x) return x; }
      return null;
    },
    async getContactLidAndPhone(ids) {
      let r = await principal().getContactLidAndPhone(ids).catch(() => null);
      if (r && r[0] && r[0].pn) return r;
      for (const l of prontas()) if (l.id !== '1') { const x = await l.client.getContactLidAndPhone(ids).catch(() => null); if (x && x[0] && x[0].pn) return x; }
      return r || [];
    },
    // Conversas das duas linhas juntas (a mesma pessoa nas duas: fica a da linha por onde falou por último)
    // A lista de conversas é a consulta mais pesada no WhatsApp Web (serializa centenas de conversas) e cada painel
    // aberto pedia a sua a cada mensagem, deixando tudo lento (inclusive enviar). Agora pedidos ao mesmo tempo
    // compartilham a mesma consulta e o resultado vale por 4 segundos.
    getChats() {
      const agora = Date.now();
      if (cacheChats.pedido) return cacheChats.pedido;
      if (cacheChats.valor && agora - cacheChats.em < 4000) return Promise.resolve(cacheChats.valor);
      cacheChats.pedido = zap._getChats()
        .then((v) => { cacheChats.valor = v; cacheChats.em = Date.now(); return v; })
        .finally(() => { cacheChats.pedido = null; });
      return cacheChats.pedido;
    },
    async _getChats() {
      const listas = await Promise.all(prontas().map((l) => comReparo(l.client, () => l.client.getChats()).then((cs) => cs.map((c) => ({ c, l: l.id }))).catch(() => [])));
      const porId = new Map();
      for (const { c, l } of listas.flat()) {
        const id = c.id._serialized;
        const atual = porId.get(id);
        const preferida = doChat.get(id);
        if (!atual || (preferida ? l === preferida : (c.timestamp || 0) > (atual.c.timestamp || 0))) porId.set(id, { c, l });
      }
      // Conversa que só existe numa linha (ou ainda sem linha anotada): fica marcada com a linha de onde veio
      for (const [id, { l }] of porId) if (!doChat.has(id)) lembrar(id, l);
      return [...porId.values()].map(({ c }) => c);
    },
  };

  // Números da própria empresa (as duas linhas): para saber se uma mensagem citada é "minha"
  const meus = () => [...linhas.values()].map(numeroDe).filter(Boolean);

  criarCliente('1');
  if (config.linha2) createLinha2();

  // Passa a conversa para a outra linha: daqui em diante a resposta sai por ela
  function transferir(chatId, destino) {
    const l = linhas.get(String(destino));
    if (!l) throw new Error('esse número não está ligado');
    if (l.id !== '1' && l.estado !== 'conectado') throw new Error('esse número não está conectado agora');
    lembrar(chatId, l.id);
    estado.gravar('linhaDoChat', Object.fromEntries(doChat));
    return { id: l.id, numero: numeroDe(l), nome: config[`nome${l.id}`] || '' };
  }
  const clientDaLinha = (id) => { const l = linhas.get(String(id)); return l ? l.client : null; };
  const dadosLinha = (id) => { const l = linhas.get(String(id)); return l ? { id: l.id, numero: numeroDe(l), nome: config[`nome${l.id}`] || '', conectada: l.id === '1' || l.estado === 'conectado' } : null; };

  return { zap, sair1, transferir, clientDaLinha, dadosLinha, definirPermissao, linhasDe, pode, reconectar1: () => principal().initialize(), ligarLinha2, desligarLinha2, nomear, info, etiqueta, meus, ehOutroEscritorio, linhaDo: (id) => linhaDo(id).id };
}

module.exports = { criarLinhas };
