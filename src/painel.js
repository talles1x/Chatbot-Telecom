// Copyright (c) 2026 Talles Oliveira (github.com/talles1x)
// Licença MIT: pode usar e modificar, mantendo este aviso de autoria. Veja o arquivo LICENSE.
// Painel do bot no navegador (só no próprio computador: http://localhost:3210).
// Usa a MESMA conexão do WhatsApp do bot: conversas, painel do dia, configurações e QR code.
// Sem dependências extras: servidor http do Node e eventos ao vivo (Server-Sent Events).
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const u = require('./util');
const ocr = require('./ocr');
const corretor = require('./corretor');
const { criarLogin } = require('./login');
const seg = require('./seguranca');
const analise = require('./analise');
const https = require('https');
const { htmlFechamento } = require('./relatorio');
const nomeBonito = (n) => require('./fluxo').nomeBonito(n);
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const ARQ_ENV = path.join(RAIZ, '.env');
const PASTA_LOGS = path.join(RAIZ, 'logs');

// Campos do .env que o painel deixa editar (o resto, como o token do SGP, fica só no arquivo)
const CAMPOS = [
  { chave: 'NUMERO_EQUIPE', rotulo: 'Número que recebe os avisos da equipe', ajuda: 'Resumos de suporte, fichas de cadastro e pedidos dos técnicos. Ex.: 5583999999999' },
  { chave: 'NUMERO_COMERCIAL', rotulo: 'Número que recebe os interessados em contratar', ajuda: 'Vazio = vai para o número da equipe' },
  { chave: 'ATENDENTE_NUMEROS', rotulo: 'Números da equipe (menu do caixa)', ajuda: 'Separados por vírgula' },
  { chave: 'TECNICO_NUMEROS', rotulo: 'Técnicos', ajuda: 'numero=Nome@usuario_do_sgp, separados por vírgula', lista: true },
  { chave: 'TECNICO_ADMINS', rotulo: 'Técnicos administradores', ajuda: 'Escolhem para qual técnico vai a O.S. Números separados por vírgula' },
  { chave: 'CAIXAS', rotulo: 'Caixas', ajuda: 'Nome|usuários do SGP|números, separados por ponto e vírgula', lista: true, separador: ';' },
  { chave: 'HORARIO_DIAS', rotulo: 'Dias de atendimento', ajuda: 'Ex.: 1-6 (segunda a sábado)' },
  { chave: 'HORARIO_TURNOS', rotulo: 'Horários de atendimento', ajuda: 'Ex.: 08:00-12:00,14:00-18:00' },
  { chave: 'HORARIO_TEXTO', rotulo: 'Horário (texto para o cliente)', ajuda: 'Ex.: segunda a sábado, das 8h às 18h' },
  { chave: 'PAUSA_HUMANO_HORAS', rotulo: 'Horas que o bot fica pausado quando o atendente assume', ajuda: 'Ex.: 3' },
];

const TIPOS = { image: '📷 Foto', audio: '🎤 Áudio', ptt: '🎤 Áudio', video: '🎬 Vídeo', document: '📄 Documento', sticker: '🙂 Figurinha', location: '📍 Localização', vcard: '👤 Contato', multi_vcard: '👤 Contatos', reaction: '👍 Reação', revoked: '🚫 Mensagem apagada', call_log: '📞 Ligação', poll_creation: '📊 Enquete', ciphertext: '⏳ Aguardando mensagem', gif: '🎬 GIF' };
// Linhas técnicas que só poluem o log do painel (status, grupos, chegada de cada mensagem)
const LOG_RUIDO = /\[ignorada\]|\[chegou\]|status@broadcast/;
const MIDIAS = ['image', 'video', 'sticker', 'ptt', 'audio', 'document', 'gif'];
const pareceBase64 = (t) => t.length > 120 && /^[A-Za-z0-9+/=\s]+$/.test(t.slice(0, 400));
// Texto que pode ser mostrado de uma mensagem (sem base64 de miniatura, sem VCARD cru)
function textoDaMensagem(m) {
  const corpo = String((m && m.body) || '');
  const tipo = m && m.type;
  if (/^BEGIN:VCARD/i.test(corpo)) {
    const nome = (corpo.match(/^FN:(.*)$/im) || [])[1];
    return `👤 Contato${nome ? `: ${nome.trim()}` : ''}`;
  }
  if (MIDIAS.includes(tipo) || pareceBase64(corpo)) {
    const legenda = tipo !== 'document' && !pareceBase64(corpo) && !['ptt', 'audio', 'sticker'].includes(tipo) ? corpo.trim() : '';
    return legenda;
  }
  return corpo;
}
function previa(m) {
  if (!m) return '';
  const texto = textoDaMensagem(m).replace(/\s+/g, ' ').trim();
  const rotulo = TIPOS[m.type] || (pareceBase64(String(m.body || '')) ? TIPOS.image : '');
  if (MIDIAS.includes(m.type) || /^👤/.test(texto)) return texto && !/^👤/.test(texto) ? `${rotulo} ${texto}`.slice(0, 90) : (texto || rotulo);
  return (texto || rotulo || '…').slice(0, 90);
}

function hojeArquivo() {
  const dia = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' });
  return path.join(PASTA_LOGS, `bot-${dia}.txt`);
}

// ---------- .env ----------
function lerEnv() {
  try { return fs.readFileSync(ARQ_ENV, 'utf-8'); } catch { return ''; }
}
function valorEnv(texto, chave) {
  const m = texto.match(new RegExp(`^${chave}=(.*)$`, 'm'));
  return m ? m[1].trim() : '';
}
function gravarEnv(novos) {
  let texto = lerEnv();
  fs.writeFileSync(`${ARQ_ENV}.bak`, texto); // cópia do anterior
  for (const [chave, valor] of Object.entries(novos)) {
    if (!CAMPOS.some((c) => c.chave === chave)) continue;
    const limpo = String(valor ?? '').replace(/[\r\n]+/g, ' ').trim();
    const re = new RegExp(`^${chave}=.*$`, 'm');
    texto = re.test(texto) ? texto.replace(re, `${chave}=${limpo}`) : `${texto.replace(/\s*$/, '')}\n${chave}=${limpo}\n`;
  }
  fs.writeFileSync(ARQ_ENV, texto);
}

// ---------- Painel do dia (contado no log de hoje) ----------
const METRICAS = [
  { chave: 'conversas', rotulo: 'Conversas novas', re: /\[entrada\].*etapa: \(nova conversa\)/ },
  { chave: 'boletos', rotulo: 'Boletos enviados', re: /\[bot →\].*Boleto com vencimento/ },
  { chave: 'liberacoes', rotulo: 'Liberações de confiança', re: /\[bot →\].*sua internet foi liberada/ },
  { chave: 'chamados', rotulo: 'Chamados de clientes', re: /\[bot →\].*Registrei seu chamado/ },
  { chave: 'atendente', rotulo: 'Passadas para atendente', re: /\[atendente\].*passou para o atendente|\[atendente assumiu\]/ },
  { chave: 'ocorrencias', rotulo: 'Ocorrências de técnicos', re: /\[técnico\].*abriu ocorrência/ },
  { chave: 'caixa', rotulo: 'Fechamentos de caixa', re: /\[caixa\].*\d+ pagamento\(s\), R\$/ },
  { chave: 'audios', rotulo: 'Áudios transcritos', re: /\[áudio\] [^:]+: (?!baixando|download|erro|mensagem sem)/ },
];
function painelDoDia() {
  let linhas = [];
  try { linhas = fs.readFileSync(hojeArquivo(), 'utf-8').split('\n'); } catch {}
  const contagem = METRICAS.map((m) => ({ chave: m.chave, rotulo: m.rotulo, valor: linhas.filter((l) => m.re.test(l)).length }));
  // Por hora: conversas novas de cada hora do dia
  const porHora = Array(24).fill(0);
  for (const l of linhas) if (METRICAS[0].re.test(l)) porHora[Number(l.slice(11, 13)) || 0]++;
  return { metricas: contagem, porHora, log: linhas.filter((l) => l && !LOG_RUIDO.test(l)).slice(-200) };
}

// Fotos de perfil dos clientes (guardadas na memória por 6h; sem foto/privada = iniciais no painel)
const FOTO_VALIDADE = 6 * 60 * 60 * 1000;
const fotos = new Map(); // chatId -> { em, foto: {tipo, dados} | null, promessa }
let fotosBuscando = 0;
const filaFotos = [];
function proximaFoto() {
  while (fotosBuscando < 3 && filaFotos.length) {
    const tarefa = filaFotos.shift();
    fotosBuscando++;
    tarefa().finally(() => { fotosBuscando--; proximaFoto(); });
  }
}
const GIF_VAZIO = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const midiasGuardadas = new Map(); // id da mensagem -> { tipo, dados }
let bytesMidias = 0;
function buscarFoto(client, chatId) {
  const salvo = fotos.get(chatId);
  if (salvo && salvo.promessa) return salvo.promessa;
  if (salvo && Date.now() - salvo.em < FOTO_VALIDADE) return Promise.resolve(salvo.foto);
  const promessa = new Promise((resolve) => {
    filaFotos.push(async () => {
      let foto = null;
      try {
        const link = await Promise.race([client.getProfilePicUrl(chatId), new Promise((r) => setTimeout(r, 8000))]);
        if (link) {
          const r = await fetch(link, { signal: AbortSignal.timeout(10000) });
          if (r.ok) foto = { tipo: r.headers.get('content-type') || 'image/jpeg', dados: Buffer.from(await r.arrayBuffer()) };
        }
      } catch {}
      if (fotos.size > 500) fotos.delete(fotos.keys().next().value);
      fotos.set(chatId, { em: Date.now(), foto });
      resolve(foto);
    });
    proximaFoto();
  });
  fotos.set(chatId, { em: Date.now(), foto: salvo ? salvo.foto : null, promessa });
  return promessa;
}

function iniciarPainel({ client, linhas = null, fluxo, cfg, registrar, conexao, numeroDeChat, atendimento, sgp, estado, MessageMedia, enviarComoBot }) {
  // Lembrete de vencimento e pesquisa pós-visita técnica
  const rotinas = require('./rotinas').criarRotinas({ client, fluxo, sgp, estado, atendimento, registrar, enviarComoBot, empresa: cfg.empresa });
  const nomes = new Map(); // chatId -> nome do contato (para a busca e a fila)
  // Números da equipe (técnicos, caixas, atendentes, avisos): ficam no filtro "Equipe", fora dos clientes
  const numerosEquipe = new Set([
    ...cfg.tecnicos.map((t) => t.numero), ...(cfg.tecnicoAdmins || []), ...(cfg.atendentesNumeros || []),
    ...(cfg.caixas || []).flatMap((c) => c.numeros || []), cfg.numeroEquipe, cfg.numeroComercial,
  ].map((n) => String(n || '').replace(/\D/g, '').slice(-8)).filter((n) => n.length === 8));
  // Quem é cada número da equipe, para destacar na lista: técnicos e caixas primeiro
  const ult8 = (n) => String(n || '').replace(/\D/g, '').slice(-8);
  const papeis = new Map();
  const cap = (t) => String(t || '').replace(/\b\w/g, (l) => l.toUpperCase());
  for (const t of cfg.tecnicos) if (ult8(t.numero).length === 8) papeis.set(ult8(t.numero), { papel: 'Técnico', nome: t.nome, prioridade: 1 });
  for (const c of cfg.caixas || []) for (const n of c.numeros || []) {
    if (ult8(n).length !== 8 || papeis.has(ult8(n))) continue;
    papeis.set(ult8(n), { papel: 'Caixa', nome: (c.usuarios || []).length === 1 ? cap(c.usuarios[0]) : c.nome, prioridade: 1 });
  }
  for (const n of [...(cfg.atendentesNumeros || []), ...(cfg.tecnicoAdmins || [])]) if (ult8(n).length === 8 && !papeis.has(ult8(n))) papeis.set(ult8(n), { papel: 'Equipe', nome: '', prioridade: 2 });
  const papelDe = (numero) => papeis.get(ult8(numero)) || null;
  const numeroDaEquipe = new Map(); // chatId -> bool (o número real do @lid é resolvido uma vez)
  function ehEquipe(id) {
    if (numeroDaEquipe.has(id)) return numeroDaEquipe.get(id);
    const direto = String(id).endsWith('@c.us') ? String(id).split('@')[0] : '';
    if (direto) { const r = numerosEquipe.has(direto.slice(-8)); numeroDaEquipe.set(id, r); return r; }
    Promise.resolve(numeroDeChat(id)).then((n) => numeroDaEquipe.set(id, numerosEquipe.has(String(n || '').replace(/\D/g, '').slice(-8)))).catch(() => {});
    return false;
  }
  const porta = Number(process.env.PAINEL_PORTA || 3210);
  const fotoDe = (id) => (id && /@(c\.us|lid)$/.test(id) ? buscarFoto(client, id) : Promise.resolve(null));
  if (/^(0|false|nao|não)$/i.test(process.env.PAINEL || '')) return null;
  const html = () => fs.readFileSync(path.join(__dirname, 'painel.html'));
  // Cores e logo da empresa (do .env) entram no painel sem mudar o código
  function htmlComMarca() {
    const m = cfg.marca || {};
    const clarear = (hex, p) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) + (255 - parseInt(hex.slice(i, i + 2), 16)) * p).toString(16).padStart(2, '0')).join('');
    const escurecer = (hex, p) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - p)).toString(16).padStart(2, '0')).join('');
    const vars = [];
    if (m.cor) vars.push(`--azul:${m.cor}`, `--azul-2:${clarear(m.cor, 0.3)}`, `--azul-claro:${clarear(m.cor, 0.9)}`, `--azul-mclaro:${clarear(m.cor, 0.95)}`, `--azul-texto:${escurecer(m.cor, 0.15)}`, `--info:${m.cor}`, `--c-blue:${m.cor}`);
    if (m.corEscura) vars.push(`--marca:${m.corEscura}`, `--marca-2:${clarear(m.corEscura, 0.12)}`, `--balao-mim:${clarear(m.corEscura, 0.88)}`);
    const logo = m.logo && fs.existsSync(path.resolve(__dirname, '..', m.logo));
    let h = html().toString();
    if (vars.length) h = h.replace('</head>', `<style id="marca">:root:not([data-tema="escuro"]){${vars.join(';')}}:root[data-tema="escuro"]{${m.corEscura ? `--marca:${m.corEscura}` : ''}}</style></head>`);
    if (logo) h = h.replace('<html lang="pt-BR">', '<html lang="pt-BR" data-logo="1">');
    return h;
  }

  // ---------- Eventos ao vivo ----------
  const clientes = new Set();
  // Envio pelo painel: evita duplicar e mantém a ordem por conversa
  const enviosFeitos = new Set();
  const ultimosEnvios = new Map();
  const filaEnvio = new Map();
  // Info das linhas sem o QR code (vai para todos os painéis abertos; o QR só sai por /api/status no PC do bot)
  const semQr = (info, manter = false) => (manter || !info ? info : { ...info, linhas: info.linhas.map((l) => ({ ...l, qr: l.qr ? 'oculto' : l.qr })) });
  const cacheConversas = new Map(); // mensagens de cada conversa já buscadas no WhatsApp: id -> { em, nome, numero, msgs }
  function emitir(tipo, dados) {
    if (tipo === 'linhas') dados = semQr(dados);
    const linha = `event: ${tipo}\ndata: ${JSON.stringify(dados)}\n\n`;
    for (const res of clientes) res.write(linha);
  }
  // Novas linhas do log de hoje
  let tamanho = 0;
  let arquivoAtual = '';
  setInterval(() => {
    if (!clientes.size) return;
    const arq = hojeArquivo();
    if (arq !== arquivoAtual) { arquivoAtual = arq; tamanho = 0; }
    fs.stat(arq, (e, st) => {
      if (e || st.size <= tamanho) return;
      if (!tamanho) { tamanho = st.size; return; }
      const fluxoArq = fs.createReadStream(arq, { start: tamanho, end: st.size - 1, encoding: 'utf-8' });
      let novo = '';
      fluxoArq.on('data', (c) => { novo += c; });
      fluxoArq.on('end', () => { novo.split('\n').filter((l) => l && !LOG_RUIDO.test(l)).forEach((l) => emitir('log', l)); });
      tamanho = st.size;
    });
  }, 1000);
  client.on('message_create', (m) => { if (!m.isStatus && !String(m.from || '').endsWith('@g.us')) emitir('mensagem', { chat: m.fromMe ? m.to : m.from }); });
  // Ligação recebida no WhatsApp: entra no histórico e avisa o painel na hora
  const chamadasVistas = new Set();
  function anotarChamada({ id, chatId, em, video, origem }) {
    const chave = `${chatId}|${Math.floor((em || Date.now()) / 60000)}`; // a mesma ligação pode chegar pelos dois caminhos
    if (chamadasVistas.has(chave) || chamadasVistas.has(id)) return;
    chamadasVistas.add(chave); if (id) chamadasVistas.add(id);
    if (chamadasVistas.size > 400) chamadasVistas.delete(chamadasVistas.values().next().value);
    atendimento.registrarChamada({ id: id || chave, chatId, em: em || Date.now(), video: Boolean(video) });
    registrar(`[ligação] ${video ? 'chamada de vídeo' : 'ligação'} recebida pelo WhatsApp${origem ? ` (${origem})` : ''}`);
    emitir('chamada', { chat: chatId, nome: nomes.get(chatId) || '', video: Boolean(video) });
  }
  // O aviso direto de ligação do WhatsApp Web parou de chegar nas versões novas. Toda ligação também deixa
  // um registro na conversa ("Ligação de voz perdida", tipo call_log): usamos esse registro como garantia.
  client.on('message', (m) => {
    try {
      if (!m || m.type !== 'call_log' || m.fromMe || String(m.from || '').endsWith('@g.us')) return;
      const video = /video/i.test(String((m._data && (m._data.callType || m._data.subtype)) || m.body || ''));
      anotarChamada({ id: m.id && m.id._serialized, chatId: m.from, em: (m.timestamp ? m.timestamp * 1000 : Date.now()), video, origem: 'registro na conversa' });
    } catch (e) { registrar(`[ligação] erro ao registrar: ${e.message}`); }
  });
  client.on('call', (call) => {
    try {
      const chatId = call.from;
      if (!chatId || call.isGroup || call.fromMe) return;
      return anotarChamada({ id: call.id, chatId, em: (call.timestamp ? call.timestamp * 1000 : Date.now()), video: call.isVideo });
      atendimento.registrarChamada({ id: call.id, chatId, em: (call.timestamp ? call.timestamp * 1000 : Date.now()), video: call.isVideo });
      registrar(`[ligação] ${call.isVideo ? 'chamada de vídeo' : 'ligação'} recebida pelo WhatsApp`);
      emitir('chamada', { chat: chatId, nome: nomes.get(chatId) || '', video: Boolean(call.isVideo) });
    } catch (e) { registrar(`[ligação] erro ao registrar: ${e.message}`); }
  });
  client.on('message', (m) => { if (!m.isStatus && !String(m.from || '').endsWith('@g.us')) emitir('mensagem', { chat: m.from, cliente: true, naFila: Boolean(atendimento.ticket(m.from)) }); });

  // Conversa com o outro WhatsApp da própria empresa (os dois escritórios): conta como equipe
  const outroEscritorio = (numero, id) => {
    if (!linhas) return false;
    if (id && linhas.ehOutroEscritorio && linhas.ehOutroEscritorio(id)) return true;
    if (!numero) return false;
    const n = String(numero).replace(/\D/g, '').slice(-8);
    return n.length === 8 && linhas.meus().some((m) => String(m).replace(/\D/g, '').slice(-8) === n);
  };
  // Marca a conversa como lida no WhatsApp (tira o alerta de mensagem nova)
  // O painel também guarda até quando a conversa foi lida: mesmo se o WhatsApp demorar a atualizar, o alerta não volta
  const lidaAte = new Map(Object.entries(estado.ler('painelLidaAte', {}) || {}));
  async function marcarLida(id) {
    lidaAte.set(id, Math.floor(Date.now() / 1000));
    if (lidaAte.size > 2000) lidaAte.delete(lidaAte.keys().next().value);
    estado.gravar('painelLidaAte', Object.fromEntries(lidaAte));
    try { if (client.marcarLida) await client.marcarLida(id); else await client.sendSeen(id); }
    catch (e) { registrar(`[painel] não marquei como lida: ${e.message}`); }
  }
  const jaLida = (c) => (lidaAte.get(c.id._serialized) || 0) >= (c.timestamp || 0);
  // ---------- Conversas ----------
  // Conversas da equipe já reconhecidas (fica salvo: a aba Equipe mostra todo mundo mesmo depois de reiniciar)
  const equipeIds = new Set(estado.ler('equipeIds', []) || []);
  let gravarEquipe = null;
  function lembrarEquipe(id, eh) {
    if (eh && !equipeIds.has(id)) {
      equipeIds.add(id);
      clearTimeout(gravarEquipe);
      gravarEquipe = setTimeout(() => estado.gravar('equipeIds', [...equipeIds]), 2000);
    }
    return eh;
  }
  const lidVerificado = new Set();
  let descobrindo = false;
  async function descobrirEquipe(chats) {
    if (descobrindo) return;
    descobrindo = true;
    try {
      let n = 0;
      for (const c of chats) {
        const id = c.id._serialized;
        if (!id.endsWith('@lid') || lidVerificado.has(id) || equipeIds.has(id)) continue;
        lidVerificado.add(id);
        const numero = await Promise.resolve(numeroDeChat(id)).catch(() => '');
        if (numero && (papelDe(numero) || numerosEquipe.has(String(numero).replace(/\D/g, '').slice(-8)))) lembrarEquipe(id, true);
        if (++n >= 40) break; // aos poucos, para não pesar
      }
    } finally { descobrindo = false; }
  }
  async function listarConversas() {
    const chats = await client.getChats();
    const todas = chats
      .filter((c) => !c.isGroup && !String(c.id._serialized).includes('status') && !String(c.id._serialized).endsWith('@newsletter'))
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    const lista = todas.slice(0, 80);
    // A equipe aparece toda na aba Equipe, mesmo quem não conversa há tempo (antes só entrava quem estava entre as 80 mais recentes)
    // (conversas @lid não trazem o número: quem já foi reconhecido como equipe fica guardado em equipeIds)
    const daEquipe = (c) => {
      const id = c.id._serialized;
      const direto = id.endsWith('@c.us') ? id.split('@')[0] : '';
      return equipeIds.has(id) || ehEquipe(id) || outroEscritorio('', id) || Boolean(direto && papelDe(direto));
    };
    for (const c of todas.slice(80, 600)) if (daEquipe(c)) lista.push(c);
    descobrirEquipe(todas.slice(80, 600)); // em segundo plano: acha o número das conversas @lid antigas
    // Quem está na fila aparece mesmo se a conversa for antiga
    for (const t of atendimento.fila()) {
      if (!lista.some((c) => c.id._serialized === t.chatId)) {
        const c = chats.find((x) => x.id._serialized === t.chatId);
        if (c) lista.push(c);
      }
    }
    return Promise.all(lista.map(async (c) => {
      const id = c.id._serialized;
      const ultima = c.lastMessage || {};
      if (c.name) nomes.set(id, c.name);
      const numero = await Promise.resolve(numeroDeChat(id)).catch(() => '');
      if (numero) numeroDaEquipe.set(id, numerosEquipe.has(String(numero).replace(/\D/g, '').slice(-8)));
      return {
        id,
        nome: c.name || '',
        ticket: atendimento.ticket(id),
        etiquetas: atendimento.etiquetasDe(id),
        numero,
        ultima: previa(ultima),
        deMim: Boolean(ultima.fromMe),
        hora: c.timestamp || 0,
        naoLidas: jaLida(c) ? 0 : Math.max(0, c.unreadCount || 0), // o WhatsApp usa -1 para "marcada como não lida"
        marcadaNaoLida: !jaLida(c) && (c.unreadCount || 0) < 0,
        // Já reconhecido antes (fica salvo) ou número da equipe: não some da aba Equipe depois de reiniciar
        equipe: lembrarEquipe(id, daEquipe(c) || numerosEquipe.has(ult8(numero)) || Boolean(papelDe(numero)) || outroEscritorio(numero, id)),
        papel: papelDe(numero) || (outroEscritorio(numero, id) ? { papel: 'Escritório', nome: '', prioridade: 2 } : undefined),
        nomeSgp: atendimento.nomeSgp(id),
        pausado: fluxo.estaPausado(id),
        linha: linhas ? linhas.etiqueta(id) : null,
      };
    }));
  }
  // Mensagem respondida (citada): texto curto e de quem é
  function citadaDe(m) {
    const q = m.hasQuotedMsg && m._data && m._data.quotedMsg;
    if (!q) return undefined;
    const eu = client.info && client.info.wid && client.info.wid._serialized;
    const meus = linhas ? linhas.meus() : [String(eu || '').split('@')[0]];
    const autor = m._data.quotedParticipant && (m._data.quotedParticipant._serialized || m._data.quotedParticipant);
    return { id: m._data.quotedStanzaID || '', corpo: previa(q) || TIPOS[q.type] || 'Mensagem', deMim: Boolean(autor && meus.includes(String(autor).split('@')[0])) };
  }
  // Cache das mensagens de cada conversa: abrir de novo (ou atualizar sem nada novo) não pede tudo ao WhatsApp outra vez.
  // Some quando chega, sai, muda de visto, é apagada ou editada uma mensagem da conversa, ou depois de 2 minutos.
  function esquecerConversa(id) { if (id) cacheConversas.delete(String(id)); }
  // Mensagem nova ou visto: atualiza o cache na hora (sem perguntar de novo ao WhatsApp).
  // Assim, quando o painel redesenha a conversa aberta, a resposta sai da memória em milissegundos.
  const mapearMsg = (m) => ({
    id: m.id && m.id._serialized,
    apagada: m.type === 'revoked',
    editada: Boolean(m.latestEditMsgKey || (m._data && (m._data.latestEditMsgKey || m._data.latestEditSenderTimestampMs))),
    citada: citadaDe(m),
    midia: Boolean(m.hasMedia),
    arquivo: m._data && (m._data.filename || ''),
    mime: m._data && (m._data.mimetype || ''),
    deMim: m.fromMe,
    corpo: textoDaMensagem(m),
    tipo: m.type,
    hora: m.timestamp,
    ack: m.ack,
  });
  const IGNORAR_TIPO = new Set(['e2e_notification', 'notification_template']);
  function anotarNova(m) {
    if (!m || IGNORAR_TIPO.has(m.type)) return;
    const chat = m.fromMe ? m.to : m.from;
    const c = cacheConversas.get(chat);
    if (!c) return;
    try {
      const nova = mapearMsg(m);
      if (!nova.id || c.msgs.some((x) => x.id === nova.id)) return;
      c.msgs.push(nova);
      if (c.msgs.length > 60) c.msgs.splice(0, c.msgs.length - 60);
      c.em = Date.now();
    } catch { esquecerConversa(chat); }
  }
  client.on('message_create', anotarNova); // pega as recebidas e as enviadas (painel, bot e celular)
  client.on('message_ack', (m, ack) => {
    const c = m && cacheConversas.get(m.fromMe ? m.to : m.from);
    const x = c && c.msgs.find((y) => y.id === (m.id && m.id._serialized));
    if (x) x.ack = ack;
  });
  for (const ev of ['message_revoke_everyone', 'message_edit']) {
    client.on(ev, (m) => { if (m) { esquecerConversa(m.from); esquecerConversa(m.to); } });
  }
  async function mensagensDoWhatsApp(id) {
    const guardada = cacheConversas.get(id);
    if (guardada && Date.now() - guardada.em < 300000) return guardada;
    const inicio = Date.now();
    const [chat, numero] = await Promise.all([client.getChatById(id), Promise.resolve(numeroDeChat(id)).catch(() => '')]);
    const msgs = await chat.fetchMessages({ limit: 30 }) // 30 em vez de 50: menos idas ao celular para buscar mensagens antigas;
    const pronta = {
      em: Date.now(),
      nome: chat.name || '',
      numero,
      msgs: msgs.filter((m) => !IGNORAR_TIPO.has(m.type)).map(mapearMsg),
    };
    cacheConversas.set(id, pronta);
    if (cacheConversas.size > 60) cacheConversas.delete(cacheConversas.keys().next().value);
    const demorou = Date.now() - inicio;
    if (demorou > 3000) registrar(`[painel] conversa demorou ${(demorou / 1000).toFixed(1)}s para carregar do WhatsApp`);
    return pronta;
  }
  async function mensagensDe(id) {
    const { nome, numero, msgs } = await mensagensDoWhatsApp(id);
    return {
      id,
      nome,
      numero,
      pausado: fluxo.estaPausado(id),
      linha: linhas ? linhas.etiqueta(id) : null,
      pausaAte: fluxo.estaPausado(id) ? estado.pausaAte(id) : null,
      equipe: ehEquipe(id) || outroEscritorio('', id),
      nomeSgp: atendimento.nomeSgp(id),
      ticket: atendimento.ticket(id),
      etiquetas: atendimento.etiquetasDe(id),
      notas: atendimento.notasDe(id),
      chamadas: atendimento.chamadasDe(id),
      comprovantes: atendimento.comprovantesDe(id),
      // Última nota que o cliente deu ao atendimento (aparece no topo da conversa)
      avaliacao: (() => { const t = atendimento.ultimoEncerrado(id); return t && t.nota ? { nota: t.nota, comentario: t.comentario || '', em: t.avaliadoEm, atendente: t.atendente || '' } : null; })(),
      mensagens: msgs.map((m) => (['ptt', 'audio'].includes(m.tipo) && m.id ? { ...m, transcricao: atendimento.transcricao(m.id) } : m)),
    };
  }

  // ---------- Ficha do cliente no SGP ----------
  const ipAvisado = new Set();
  async function ficha(id, docInformado, contratoPedido) {
    const lembrado = estado.cliente(id) || {};
    const busca = String(docInformado || '').replace(/\D/g, '');
    let contratos = [];
    let peloTelefone = false;
    let escolhaId = String(contratoPedido || '').replace(/\D/g, '');
    if (busca && busca.length <= 7) {
      // Busca pelo ID do SGP: traz também os outros contratos do mesmo titular, para poder trocar
      contratos = await sgp.consultarContrato(busca);
      if (contratos[0] && contratos[0].doc) {
        const doTitular = await sgp.consultarCliente(contratos[0].doc).catch(() => []);
        if (doTitular.length > contratos.length) contratos = doTitular;
      }
      if (!escolhaId) escolhaId = busca;
    } else if (busca || lembrado.doc) contratos = await sgp.consultarCliente(busca || lembrado.doc);
    // Sem CPF: tenta achar pelo número do WhatsApp (só aceita se o telefone estiver no cadastro)
    if (!contratos.length && !busca) {
      const numero = await Promise.resolve(numeroDeChat(id)).catch(() => '');
      contratos = await sgp.consultarTelefone(numero).catch(() => []);
      peloTelefone = contratos.length > 0;
    }
    if (!contratos.length) return { encontrado: false, doc: busca || lembrado.doc || '', tentouTelefone: !busca };
    const escolhido = contratos.find((c) => String(c.id) === escolhaId) || contratos.find((c) => String(c.id) === String(lembrado.contrato)) || contratos[0];
    // Lembra o contrato escolhido nessa conversa (abre direto nele da próxima vez)
    if (escolhaId && String(escolhido.id) === escolhaId && estado.lembrar) estado.lembrar(id, { contrato: escolhido.id, doc: escolhido.doc || lembrado.doc || '' });
    const [faturas, online, ip, ocorrencias] = await Promise.all([
      sgp.titulosAbertos(busca.length > 7 ? busca : (escolhido.doc || lembrado.doc || ''), escolhido.id).catch(() => []),
      sgp.verificarAcesso(escolhido.id).catch(() => null),
      escolhido.ip ? escolhido.ip : Promise.race([sgp.ipDoContrato(escolhido.id), new Promise((r) => setTimeout(() => r(''), 8000))]).catch((e) => { registrar(`[painel] não consegui buscar o IP do contrato ${escolhido.id} no SGP: ${e.message}`); return ''; }),
      Promise.race([sgp.ocorrenciasAbertas(escolhido.id), new Promise((r) => setTimeout(() => r(null), 8000))]).catch(() => null),
    ]);
    if (ocorrencias && ocorrencias.length) rotinas.acompanhar(id, escolhido.id, ocorrencias);
    if (ip) escolhido.ip = ip;
    else if (!ipAvisado.has(escolhido.id)) { ipAvisado.add(escolhido.id); registrar(`[painel] o SGP não devolveu IP para o contrato ${escolhido.id}`); }
    atendimento.lembrarNomeSgp(id, escolhido.nome);
    return {
      encontrado: true,
      peloTelefone,
      doc: busca || lembrado.doc || '',
      contrato: escolhido,
      outros: contratos.filter((c) => c !== escolhido).map((c) => ({ id: c.id, status: c.status, endereco: c.endereco, referencia: c.referencia })),
      faturas: faturas.slice(0, 100).map((f) => ({ vencimento: f.vencimento, valor: f.valor, link: f.link, pix: f.pix, linha: f.linha, acordo: Boolean(f.acordo) })),
      hoje: u.agoraLocal().hojeISO,
      online,
      ocorrencias,
      historico: atendimento.historico ? atendimento.historico(id) : [],
      posvisita: rotinas.pendenteDe(id),
    };
  }

  // ---------- Servidor ----------
  const responder = (res, codigo, dados, tipo = 'application/json; charset=utf-8') => {
    res.writeHead(codigo, { 'Content-Type': tipo, 'Cache-Control': 'no-store' });
    res.end(tipo.startsWith('application/json') ? JSON.stringify(dados) : dados);
  };
  // ---------- Login (usuário e senha por atendente) ----------
  const rede = cfg.painelRede || { ativo: false };
  let certRede = null;
  // Consultas a dados de clientes (SGP e busca no histórico): até 40 por minuto por atendente (impede "varrer" a base)
  const limitadorConsultas = seg.criarLimitador({ porMinuto: 40, bloqueioMin: 5, log: registrar });
  const login = criarLogin({ senhaForte: () => rede.ativo });
  const aparelhos = require('./aparelhos').criarAparelhos(registrar);
  // App (PWA): ícone, manifesto e service worker. O ícone usa midia/app-icone.png (se existir) ou o logo da empresa
  const arqIcone = () => { const a = path.join(__dirname, '..', 'midia', 'app-icone.png'); if (fs.existsSync(a)) return a; const l = cfg.marca && cfg.marca.logo ? path.resolve(__dirname, '..', cfg.marca.logo) : ''; return l && fs.existsSync(l) ? l : ''; };
  const SW = `// Service worker do app do painel: NÃO guarda dados de clientes. Só deixa o app instalável e mostra um aviso sem conexão.
self.addEventListener('install', (e) => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:-apple-system,system-ui;background:#0B1730;color:#E8EEF9;display:grid;place-items:center;height:100vh;margin:0;text-align:center"><div><h2 style="margin:0 0 8px">Sem conexão com o painel</h2><p style="opacity:.7;margin:0">Confira se está na rede da empresa e tente de novo.</p></div>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});`;
  const limitador = seg.criarLimitador({ porMinuto: rede.limite || 600, log: registrar });
  const COOKIE = 'painel_sessao';
  const tokenDe = (req) => (String(req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).find(([k]) => k === COOKIE) || [])[1] || '';
  function htmlLogin() {
    const m = cfg.marca || {};
    const logo = m.logo && fs.existsSync(path.resolve(__dirname, '..', m.logo));
    return fs.readFileSync(path.join(__dirname, 'login.html'), 'utf-8')
      .replace(/\{\{EMPRESA\}\}/g, String(cfg.empresa || 'Central de atendimento').replace(/[<>&"]/g, ''))
      .replace('{{COR}}', m.cor || '#2563EB').replace('{{COR_ESCURA}}', m.corEscura || '#14294F')
      .replace('{{LOGO}}', logo ? '<img src="/api/logo" alt="">' : String(cfg.empresa || 'C').slice(0, 1));
  }

  // Corpo do pedido: até 2 MB (fotos e arquivos anexados só nas rotas de envio, até ~25 MB)
  const ROTAS_GRANDES = new Set(['/api/enviar', '/api/encaminhar']);
  const corpo = (req) => new Promise((ok, falha) => {
    const maximo = ROTAS_GRANDES.has(String(req.url || '').split('?')[0]) ? 25e6 : 2e6;
    let t = '';
    req.on('data', (c) => { t += c; if (t.length > maximo) { falha(new Error('pedido grande demais')); req.destroy(); } });
    req.on('end', () => { try { ok(t ? seg.jsonSeguro(t) : {}); } catch (e) { falha(e); } });
  });

  // Endereços aceitos no cabeçalho Host (evita "DNS rebinding": site de fora apontando para o painel)
  let enderecos = seg.enderecosDaMaquina();
  setInterval(() => { enderecos = seg.enderecosDaMaquina(); }, 5 * 60000).unref();
  const hostAceito = (host, local) => ['localhost', '127.0.0.1'].includes(host) || (!local && rede.ativo && (enderecos.ips.includes(host) || (rede.enderecos || []).includes(host) || host === enderecos.nome || host === `${enderecos.nome}.local`));
  const sseAbertas = new Map(); // ip -> quantas conexões ao vivo
  const avisosIp = new Map();
  // Certificado não instalado repete o dia todo (o navegador tenta de novo sozinho): avisa a cada 6h, o resto a cada 10 min
  const avisarIp = (ip, motivo) => { if (Date.now() - (avisosIp.get(ip + motivo) || 0) > (/CERTIFICATE_UNKNOWN/.test(motivo) ? 21600000 : 600000)) { avisosIp.set(ip + motivo, Date.now()); registrar(`[segurança] acesso recusado de ${ip}: ${motivo}`); } };

  // Acesso remoto: IPs liberados à mão em Configurações › Acesso remoto (só no computador do bot)
  const ipsLib = seg.criarIpsLiberados(registrar);
  // Últimos IPs recusados (para achar o IP de quem está tentando entrar e liberar com um clique)
  const recusados = new Map();
  const anotarRecusado = (ip) => {
    const r = recusados.get(ip) || { ip, vezes: 0 };
    r.vezes += 1; r.ultimo = Date.now();
    recusados.delete(ip); recusados.set(ip, r);
    while (recusados.size > 30) recusados.delete(recusados.keys().next().value);
  };
  // Atualiza a regra do firewall do Windows com os IPs liberados (só funciona se o bot rodar como administrador;
  // se não, o liberar-painel-na-rede.bat faz isso). IPs já conferidos no formato, sem passar por shell.
  function atualizarFirewall() {
    return new Promise((ok) => {
      if (process.platform !== 'win32' || !rede.ativo) return ok(false);
      const remotos = ['localsubnet', ...(rede.ipsExtras || []).filter(seg.ipValido), ...ipsLib.lista()].join(',');
      require('child_process').execFile('netsh', ['advfirewall', 'firewall', 'set', 'rule', 'name=Chatbot Painel (rede interna)', 'new', `remoteip=${remotos}`], { windowsHide: true, timeout: 15000 }, (e) => ok(!e));
    });
  }

  // Desligamento pedido pelo próprio bot novo (iniciar.bat aberto de novo): fecha os WhatsApp direitinho antes de sair.
  // Só no próprio computador (127.0.0.1, porta sem HTTPS) e com o código guardado em dados/encerrar.token.
  const tokenEncerrar = crypto.randomBytes(24).toString('hex');
  try { fs.mkdirSync(path.join(__dirname, '..', 'dados'), { recursive: true }); fs.writeFileSync(path.join(__dirname, '..', 'dados', 'encerrar.token'), tokenEncerrar); } catch {}
  async function tratar(req, res) {
    try {
      const ip = seg.limparIp(req.socket.remoteAddress);
      const local = seg.ehLocal(ip);
      const emHttps = Boolean(req.socket.encrypted);
      if (!emHttps && local && req.method === 'POST' && req.url === '/interno/encerrar') {
        const t = String(req.headers['x-token'] || '');
        if (t.length !== tokenEncerrar.length || !crypto.timingSafeEqual(Buffer.from(t), Buffer.from(tokenEncerrar))) { res.writeHead(403); return res.end(); }
        registrar('[início] o bot novo pediu para este fechar: fechando os WhatsApp direitinho');
        res.writeHead(200); res.end('ok');
        Promise.race([Promise.resolve().then(() => client.destroy()), new Promise((r) => setTimeout(r, 10000))]).catch(() => {}).finally(() => process.exit(0));
        return undefined;
      }
      seg.cabecalhos(res, emHttps);
      // 1) Só rede privada (e só as faixas configuradas); internet nunca
      if (!local && (!rede.ativo || !seg.ipPermitido(ip, rede.ips, rede.ipsExtras || [], ipsLib.lista()))) {
        avisarIp(ip, 'IP fora da rede permitida');
        if (rede.ativo && seg.ipValido(ip)) anotarRecusado(ip);
        // Mostra a quem tentou o próprio IP (para pedir a liberação); nada sobre o painel
        if (rede.ativo && req.method === 'GET' && String(req.url || '').split('?')[0] === '/') {
          res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="font-family:system-ui;padding:40px 20px;max-width:520px;margin:auto;color:#0F172A"><h2>Acesso não liberado</h2><p>Este aparelho ainda não tem permissão.</p><p>Seu IP: <b style="font-size:20px">${ip}</b></p><p style="color:#475569">Passe esse número para o responsável liberar.</p></body>`);
        }
        res.writeHead(403); return res.end();
      }
      // 2) Pela rede, só com HTTPS (tudo criptografado)
      if (!local && !emHttps) { res.writeHead(403); return res.end(); }
      // 3) Limite de pedidos por computador (excesso / ataque): segura e, se insistir, bloqueia o IP por um tempo
      if (!local && !limitador.permitir(ip, req.method === 'POST' ? 3 : 1)) { res.writeHead(429, { 'Retry-After': '30' }); return res.end('Muitos pedidos. Espere um pouco.'); }
      // 4) Host conhecido
      const host = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
      if (!hostAceito(host, local)) return responder(res, 403, { erro: 'endereço não reconhecido' });
      const url = new URL(req.url, 'http://localhost');
      const rota = `${req.method} ${url.pathname}`;
      // 5) Parâmetros do endereço conferidos (formato e tamanho): nada de código, caminho de arquivo ou texto gigante
      const invalido = seg.parametroInvalido(url.searchParams);
      if (invalido) { avisarIp(ip, `parâmetro inválido (${invalido})`); return responder(res, 400, { erro: 'pedido inválido' }); }
      // Dados de clientes não ficam guardados no cache do navegador (computador compartilhado)
      if (url.pathname.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
      // 6) Pedidos que mudam algo: só da própria página do painel (contra sites de fora mandando comandos)
      if (req.method === 'POST') {
        if (req.headers['x-painel'] !== '1') return responder(res, 403, { erro: 'pedido sem a marca do painel' });
        const origem = String(req.headers.origin || '');
        if (origem && origem.replace(/^https?:\/\//, '').toLowerCase() !== String(req.headers.host || '').toLowerCase()) return responder(res, 403, { erro: 'origem não permitida' });
      } else if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); return res.end(); }

      // Login: com alguma senha cadastrada, só entra quem fez login (o nome do atendente vem da sessão)
      const eu = login.quem(tokenDe(req), ip);
      const cookie = (valor, maxAge) => `${COOKIE}=${valor}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${emHttps ? '; Secure' : ''}`;
      // App (PWA): arquivos públicos, sem dado nenhum de cliente
      if (rota === 'GET /manifest.webmanifest') {
        const nome = String(cfg.empresa || 'Central de atendimento').replace(/[<>&"]/g, '');
        return responder(res, 200, JSON.stringify({ name: `${nome} · Atendimento`, short_name: nome, start_url: '/', scope: '/', display: 'standalone', background_color: '#0B1730', theme_color: '#0B1730', icons: [{ src: '/app/icone.png', sizes: '512x512', type: 'image/png', purpose: 'any' }, { src: '/app/icone.png', sizes: '192x192', type: 'image/png', purpose: 'any' }] }), 'application/manifest+json');
      }
      if (rota === 'GET /sw.js') { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' }); return res.end(SW); }
      if (rota === 'GET /app/icone.png') {
        const arq = arqIcone();
        if (!arq) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': /\.png$/i.test(arq) ? 'image/png' : /\.svg$/i.test(arq) ? 'image/svg+xml' : 'image/jpeg', 'Cache-Control': 'max-age=86400' });
        return res.end(fs.readFileSync(arq));
      }
      // Liberação de aparelhos: pela rede, só entra aparelho liberado (o computador do bot sempre entra)
      const aparelho = local ? null : aparelhos.conferir(req, { ip, eu, https: emHttps });
      if (aparelho && aparelho.setCookie) res.setHeader('Set-Cookie', aparelho.setCookie);
      const rotaLivre = ['GET /instalar-certificado.bat', 'GET /certificado-painel.cer', 'GET /api/logo'].includes(rota);
      if (aparelho && !aparelho.ok && !rotaLivre) {
        if (rota === 'GET /') {
          const bloqueado = aparelho.aparelho.status === 'bloqueado';
          return responder(res, 403, `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#0B1730"><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/app/icone.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">${bloqueado ? '' : '<meta http-equiv="refresh" content="10">'}<title>Aparelho ${bloqueado ? 'bloqueado' : 'aguardando liberação'}</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(1200px 600px at 20% -10%,#1E3A8A55,transparent),#0B1730;color:#E8EEF9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;padding:24px;box-sizing:border-box"><main style="max-width:420px;width:100%;background:#ffffff0d;border:1px solid #ffffff1f;border-radius:22px;padding:28px 24px;text-align:center;backdrop-filter:blur(20px)"><div style="width:52px;height:52px;border-radius:15px;margin:0 auto 14px;display:grid;place-items:center;background:${bloqueado ? '#FF453A22' : '#FFB02022'};color:${bloqueado ? '#FF453A' : '#FFB020'};">${bloqueado ? '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>' : '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2h12M6 22h12M7 2v4a5 5 0 0 0 10 0V2M7 22v-4a5 5 0 0 1 10 0v4"/></svg>'}</div><h1 style="margin:0 0 6px;font-size:21px;letter-spacing:-.01em">${bloqueado ? 'Aparelho bloqueado' : 'Aguardando liberação'}</h1><p style="margin:0 0 20px;color:#AFC0DA;font-size:14.5px;line-height:1.5">${bloqueado ? 'Este aparelho não tem permissão para abrir o painel.' : 'Este aparelho ainda não foi liberado. Passe o código abaixo para o responsável liberar em Configurações › Acesso remoto.'}</p><div style="font:700 30px/1 ui-monospace,'SF Mono',Menlo,monospace;letter-spacing:.18em;padding:16px;border-radius:14px;background:#ffffff10;border:1px solid #ffffff1f">${aparelho.codigo}</div><p style="margin:16px 0 0;color:#8496B5;font-size:12.5px">${String(aparelho.aparelho.nome).replace(/[<>&"]/g, '')}${bloqueado ? '' : ' · esta tela atualiza sozinha'}</p></main></body></html>`, 'text/html; charset=utf-8');
        }
        return responder(res, 403, { erro: aparelho.aparelho.status === 'bloqueado' ? 'aparelho bloqueado' : 'aparelho aguardando liberação', aparelho: true });
      }
      if (rota === 'POST /api/login') {
        const { nome, senha } = await corpo(req);
        const r = login.entrar(nome, senha, ip);
        if (r.erro) {
          registrar(`[segurança] login recusado para "${String(nome || '').slice(0, 30)}" (IP ${ip})`);
          if (r.bloqueado && !local) limitador.bloquear(ip, 15, 'muitas senhas erradas');
          await new Promise((ok) => setTimeout(ok, 800)); // atrasa quem tenta adivinhar senha
          return responder(res, 401, { erro: r.erro });
        }
        registrar(`[painel] ${r.nome} entrou no painel (${local ? 'neste computador' : `IP ${ip}`})`);
        res.setHeader('Set-Cookie', [cookie(r.token, Math.round(r.duracao / 1000)), ...(aparelho && aparelho.setCookie ? [aparelho.setCookie] : [])]);
        return responder(res, 200, { ok: true, nome: r.nome });
      }
      if (rota === 'POST /api/sair') {
        login.sair(tokenDe(req));
        res.setHeader('Set-Cookie', cookie('', 0));
        return responder(res, 200, { ok: true });
      }
      // Instalador do certificado (para o navegador confiar no painel): público, só tem a parte pública da CA
      if (rota === 'GET /instalar-certificado.bat' || rota === 'GET /certificado-painel.cer') {
        if (!certRede) return responder(res, 404, { erro: 'o acesso pela rede não está ligado' });
        // .cer em DER (formato que iPhone, iPad, Mac e Android instalam direto)
        if (rota.endsWith('.cer')) { res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert', 'Content-Disposition': 'attachment; filename="certificado-painel.cer"' }); return res.end(new crypto.X509Certificate(certRede.ca).raw); }
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="instalar-certificado.bat"' });
        return res.end(seg.instaladorCA(certRede.ca));
      }
      // Pela rede, o login é obrigatório: sem nenhuma senha criada, só o computador do bot abre o painel
      if (!local && !login.ativo()) {
        if (rota === 'GET /') return responder(res, 403, '<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;padding:40px;max-width:560px"><h2>Painel bloqueado pela rede</h2><p>Para abrir o painel em outro computador, primeiro crie as senhas dos atendentes no computador do bot, em <b>Configurações › Atendentes</b>.</p></body>', 'text/html; charset=utf-8');
        return responder(res, 403, { erro: 'crie as senhas no computador do bot para liberar o acesso pela rede' });
      }
      if (login.ativo() && !eu && rota !== 'GET /api/logo') {
        if (rota === 'GET /') return responder(res, 200, htmlLogin(), 'text/html; charset=utf-8');
        return responder(res, 401, { erro: 'faça login no painel', login: true });
      }
      // Ações que mexem na segurança e na configuração do bot: só no computador do bot
      // "Computador do bot": aberto por localhost ou pelo endereço de rede do próprio PC (o IP de origem é dele mesmo;
      // não dá para falsificar o IP de origem numa conexão TCP). O login continua valendo normalmente.
      const noPc = local || enderecos.ips.includes(ip);
      // Administrador: com papéis definidos (Configurações › Atendentes), vale o papel de quem entrou, de qualquer
      // computador. Sem nenhum administrador definido, continua como antes: só no computador do bot.
      const ehAdmin = eu && login.temAdmin() ? login.papel(eu) === 'admin' : noPc;
      if (!ehAdmin && ['POST /api/senha', 'POST /api/config', 'GET /api/config', 'POST /api/reiniciar', 'GET /api/acesso-remoto', 'POST /api/acesso-remoto', 'GET /api/aparelhos', 'POST /api/aparelhos', 'GET /api/aparelhos/pendentes', 'GET /api/corretor', 'POST /api/corretor', 'POST /api/whatsapp', 'POST /api/papel',
        // Relatórios e fechamento de caixa: só administradores
        'GET /api/relatorio', 'POST /api/analise-ia', 'GET /api/caixas', 'GET /api/caixa/pagamentos'].includes(rota)) {
        return responder(res, 403, { erro: login.temAdmin() ? 'só administradores podem fazer isso' : 'isso só pode ser feito no computador do bot' });
      }
      if (rota === 'POST /api/papel') {
        const { nome, papel } = await corpo(req);
        // Quem está mudando não pode tirar o próprio acesso de administrador
        const futuro = { ...login.listaPapeis(), [login.chave(nome)]: papel };
        if (eu && Object.values(futuro).includes('admin') && futuro[login.chave(eu)] !== 'admin') return responder(res, 400, { erro: 'marque você mesmo como administrador antes, para não perder o acesso' });
        try { login.definirPapel(nome, papel); } catch (e) { return responder(res, 400, { erro: e.message }); }
        registrar(`[painel] ${eu || 'computador do bot'} definiu ${String(nome).trim()} como ${papel === 'admin' ? 'administrador' : 'atendente'}`);
        return responder(res, 200, { ok: true, papeis: login.listaPapeis() });
      }
      // Segundo WhatsApp: ligar (mostra o QR no painel), desligar, desconectar de vez e dar nome às linhas
      if (rota === 'POST /api/whatsapp') {
        if (!linhas) return responder(res, 400, { erro: 'indisponível' });
        const { acao, linha, nome } = await corpo(req);
        const QUEM_FEZ = { ligar: 'ligou a linha 2', desligar: 'desligou a linha 2', esquecer: 'desconectou e esqueceu a linha 2 (vai precisar de QR code de novo)', sair1: 'desconectou o número 1' };
        if (QUEM_FEZ[acao]) registrar(`[painel] ${eu || 'computador do bot'} ${QUEM_FEZ[acao]}`);
        if (acao === 'ligar') return responder(res, 200, await linhas.ligarLinha2());
        if (acao === 'desligar') return responder(res, 200, await linhas.desligarLinha2());
        if (acao === 'esquecer') return responder(res, 200, await linhas.desligarLinha2({ sair: true }));
        if (acao === 'sair1') { linhas.sair1().catch(() => {}); return responder(res, 200, linhas.info()); }
        if (acao === 'nomear' && ['1', '2'].includes(String(linha))) { linhas.nomear(String(linha), nome); return responder(res, 200, linhas.info()); }
        if (acao === 'permissao') {
          const atendenteNome = nome, ids = linha;
          try { linhas.definirPermissao(atendenteNome, Array.isArray(ids) ? ids : []); } catch (e) { return responder(res, 400, { erro: e.message }); }
          registrar(`[painel] números de ${String(atendenteNome).trim()}: ${(Array.isArray(ids) && ids.length === 1) ? `só a linha ${ids[0]}` : 'os dois'}`);
          return responder(res, 200, linhas.info());
        }
        return responder(res, 400, { erro: 'ação inválida' });
      }
      if (rota === 'GET /api/corretor') return responder(res, 200, { pessoas: corretor.pessoas(), teclado: corretor.teclado(), doEnv: corretor.doEnv(), usuarios: login.comSenha() });
      if (rota === 'GET /api/teclado') return responder(res, 200, { ativo: corretor.temTeclado(eu) });
      if (rota === 'GET /api/palavras') {
        const ps = String(url.searchParams.get('p') || '').split(',').slice(0, 20);
        return responder(res, 200, Object.fromEntries(ps.map((p) => [p, corretor.sugerir(p)])));
      }
      if (rota === 'POST /api/corretor') {
        const { pessoas, teclado } = await corpo(req);
        if (Array.isArray(teclado)) corretor.definirTeclado(teclado);
        const lista = Array.isArray(pessoas) ? corretor.definirPessoas(pessoas) : corretor.pessoas();
        registrar(`[painel] ${eu || 'computador do bot'} mudou quem tem correção de texto (${lista.length} pessoa(s))`);
        return responder(res, 200, { ok: true, pessoas: lista });
      }
      if (rota === 'GET /api/acesso-remoto') {
        return responder(res, 200, {
          rede: rede.ativo, porta: rede.porta, liberados: ipsLib.itens(),
          recusados: [...recusados.values()].filter((r) => !ipsLib.lista().includes(r.ip)).reverse().map((r) => ({ ...r, tipo: seg.tipoIp(r.ip) })),
        });
      }
      if (rota === 'POST /api/acesso-remoto') {
        const { acao, ip: alvo, nome } = await corpo(req);
        try {
          if (acao === 'adicionar') ipsLib.adicionar(alvo, nome, eu || 'computador do bot');
          else if (acao === 'remover') ipsLib.remover(String(alvo || ''));
          else return responder(res, 400, { erro: 'ação inválida' });
        } catch (e) { return responder(res, 400, { erro: e.message }); }
        const firewall = await atualizarFirewall();
        return responder(res, 200, { ok: true, firewall, liberados: ipsLib.itens() });
      }
      if (rota === 'GET /api/eu') return responder(res, 200, { login: login.ativo(), nome: eu || '', comSenha: login.comSenha(), admin: ehAdmin, papel: eu ? login.papel(eu) : '', papeis: ehAdmin ? login.listaPapeis() : {} });
      if (rota === 'POST /api/senha') {
        const { nome, senha } = await corpo(req);
        if (!atendimento.atendentes().some((a) => a.toLowerCase() === String(nome || '').trim().toLowerCase())) return responder(res, 400, { erro: 'cadastre o atendente antes de criar a senha' });
        try { login.definirSenha(nome, senha); } catch (e) { return responder(res, 400, { erro: e.message }); }
        registrar(`[painel] senha ${senha ? 'definida' : 'removida'} para ${String(nome).trim()}${eu ? ` por ${eu}` : ''}`);
        return responder(res, 200, { ok: true, comSenha: login.comSenha() });
      }
      // Logado: tudo que o painel faz fica no nome de quem entrou (não dá para agir como outro atendente)
      const corpoDe = async (r) => { const b = await corpo(r); if (eu && b && typeof b === 'object' && !Array.isArray(b)) b.atendente = eu; return b; };

      if (rota === 'GET /') return responder(res, 200, htmlComMarca(), 'text/html; charset=utf-8');
      // ---------- Aparelhos liberados ----------
      if (rota === 'GET /api/aparelhos/pendentes') return responder(res, 200, { ativo: aparelhos.ativo(), pendentes: aparelhos.ativo() ? aparelhos.lista().filter((a) => a.status === 'pendente').map(({ id, codigo, nome, primeiroEm, ip }) => ({ id, codigo, nome, primeiroEm, ip })) : [] });
      if (rota === 'GET /api/aparelhos') return responder(res, 200, { ativo: aparelhos.ativo(), lista: aparelhos.lista(), atual: aparelho ? aparelho.id : null, noPc });
      if (rota === 'POST /api/aparelhos') {
        const { acao, id, nome, ativo } = await corpo(req);
        try {
          if (acao === 'ativar') {
            if (ativo && !noPc && !aparelho) return responder(res, 400, { erro: 'não consegui identificar este aparelho' });
            aparelhos.definirAtivo(ativo, aparelho ? aparelho.id : null, eu);
          } else {
            if (aparelho && id === aparelho.id && ['bloquear', 'remover'].includes(acao)) return responder(res, 400, { erro: 'não dá para bloquear o aparelho que você está usando agora' });
            aparelhos.mudar(id, acao, { nome, quem: eu });
          }
          return responder(res, 200, { ativo: aparelhos.ativo(), lista: aparelhos.lista(), atual: aparelho ? aparelho.id : null, noPc });
        } catch (e) { return responder(res, 400, { erro: e.message }); }
      }
      if (rota === 'GET /api/logo') {
        const arq = cfg.marca && cfg.marca.logo ? path.resolve(__dirname, '..', cfg.marca.logo) : '';
        if (!arq || !fs.existsSync(arq)) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': /\.svg$/i.test(arq) ? 'image/svg+xml' : /\.png$/i.test(arq) ? 'image/png' : /\.webp$/i.test(arq) ? 'image/webp' : 'image/jpeg', 'Cache-Control': 'max-age=3600' });
        return res.end(fs.readFileSync(arq));
      }
      if (rota === 'GET /api/status') {
        return responder(res, 200, {
          // QR code só aparece no computador do bot (quem lê o QR conecta o número da empresa)
          estado: conexao.estado, qr: noPc ? conexao.qr : '', desde: conexao.desde, empresa: cfg.empresa,
          numero: (client.info && client.info.wid && client.info.wid.user) || '',
          mock: cfg.sgp.mock,
          linhas: linhas ? semQr(linhas.info(), noPc) : null,
        });
      }
      if (rota === 'GET /api/eventos') {
        // Até 6 conexões ao vivo por computador (conferido antes de abrir)
        if ((sseAbertas.get(ip) || 0) >= 6) { res.writeHead(429); return res.end(); }
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        sseAbertas.set(ip, (sseAbertas.get(ip) || 0) + 1);
        req.on('close', () => sseAbertas.set(ip, Math.max(0, (sseAbertas.get(ip) || 1) - 1)));
        res.write('retry: 3000\n\n');
        clientes.add(res);
        const pulso = setInterval(() => res.write(': ok\n\n'), 25000);
        req.on('close', () => { clearInterval(pulso); clientes.delete(res); });
        return undefined;
      }
      if (rota === 'GET /api/dia') return responder(res, 200, painelDoDia());
      if (rota === 'GET /api/conversas') {
        if (conexao.estado !== 'conectado') return responder(res, 200, []);
        const todas = await listarConversas();
        // Atendente logado só vê as conversas dos números que ele atende (Configurações › Atendentes)
        return responder(res, 200, linhas && eu ? todas.filter((c) => linhas.pode(eu, c.id)) : todas);
      }
      if (rota === 'GET /api/conversa') {
        if (linhas && eu && !linhas.pode(eu, url.searchParams.get('id'))) return responder(res, 403, { erro: 'você não atende esse número' });
        return responder(res, 200, await mensagensDe(url.searchParams.get('id')));
      }
      if (rota === 'POST /api/enviar') {
        const pedido = await corpoDe(req);
        // Mesmo pedido chegando duas vezes (clique duplo, rede lenta): manda uma vez só
        const repetido = `${pedido.id}|${pedido.texto || ''}|${pedido.arquivo ? pedido.arquivo.nome : ''}`;
        if ((pedido.chave && enviosFeitos.has(pedido.chave)) || Date.now() - (ultimosEnvios.get(repetido) || 0) < 10000) return responder(res, 200, { ok: true, repetido: true });
        if (pedido.chave) { enviosFeitos.add(pedido.chave); if (enviosFeitos.size > 500) enviosFeitos.delete(enviosFeitos.values().next().value); }
        ultimosEnvios.set(repetido, Date.now());
        for (const [k, q] of ultimosEnvios) if (Date.now() - q > 60000) ultimosEnvios.delete(k);
        const { id, arquivo, atendente, responder: citar } = pedido;
        if (linhas && eu && !linhas.pode(eu, id)) return responder(res, 403, { erro: 'você não atende esse número' });
        let { texto } = pedido;
        if (!id || (!String(texto || '').trim() && !arquivo)) return responder(res, 400, { erro: 'faltou a conversa ou o texto' });
        // Assinatura com o nome de quem está atendendo (opção em Configurações › Atendentes)
        // Correção automática de português para quem está em CORRIGIR_TEXTO_DE (.env)
        if (String(texto || '').trim() && corretor.deveCorrigir(atendente, eu)) texto = corretor.corrigir(texto, { manter: Array.isArray(pedido.manter) ? pedido.manter.slice(0, 200) : [] });
        if (atendente && atendimento.assinar() && String(texto || '').trim()) texto = `*${String(atendente).trim()}:*\n${String(texto).trim()}`;
        // Mensagem do atendente: o bot sai de cena nessa conversa (igual responder pelo celular)
        // Uma conversa de cada vez, na ordem em que o atendente mandou (várias mensagens seguidas não trocam de ordem)
        const mandar = async () => {
          if (arquivo && arquivo.voz && arquivo.base64) {
            // Áudio gravado no painel: vai como mensagem de voz (o microfone azul do WhatsApp)
            const ogg = await require('./audio').paraVoz(Buffer.from(arquivo.base64, 'base64'));
            const media = new MessageMedia('audio/ogg; codecs=opus', ogg.toString('base64'), 'audio.ogg');
            await client.sendMessage(id, media, { sendAudioAsVoice: true, ...(citar ? { quotedMessageId: citar } : {}) });
            if (String(texto || '').trim()) await client.sendMessage(id, String(texto).trim());
          } else if (arquivo && arquivo.base64) {
            const media = new MessageMedia(arquivo.tipo || 'application/octet-stream', arquivo.base64, arquivo.nome || 'arquivo');
            const ehDoc = !/^image\/|^video\/|^audio\//.test(arquivo.tipo || '');
            const ehAudio = /^audio\//.test(arquivo.tipo || ''); // áudio não leva legenda: o texto vai logo depois
            await client.sendMessage(id, media, { caption: (!ehAudio && String(texto || '').trim()) || undefined, sendMediaAsDocument: ehDoc, ...(citar ? { quotedMessageId: citar } : {}) });
            if (ehAudio && String(texto || '').trim()) await client.sendMessage(id, String(texto).trim());
          } else {
            await client.sendMessage(id, String(texto).trim(), { sendSeen: false, ...(citar ? { quotedMessageId: citar } : {}) }); // sem marcar visto antes: uma ida a menos ao WhatsApp
          }
        };
        const anterior = filaEnvio.get(id) || Promise.resolve();
        const agora = anterior.catch(() => {}).then(mandar);
        filaEnvio.set(id, agora);
        try { await agora; } catch (e) { ultimosEnvios.delete(repetido); if (pedido.chave) enviosFeitos.delete(pedido.chave); throw e; } finally { if (filaEnvio.get(id) === agora) filaEnvio.delete(id); }
        if (atendente && atendimento.ticket(id)) atendimento.respondeu(id, { atendente });
        registrar(`[painel] ${atendente ? String(atendente).trim() : 'atendente'} respondeu pelo painel`);
        atendimento.retornarChamadas(id, atendente ? String(atendente).trim() : '');
        return responder(res, 200, { ok: true });
      }
      // Passar a conversa para o outro WhatsApp da empresa (ex.: do Financeiro para o Suporte)
      if (rota === 'POST /api/transferir-numero') {
        if (!linhas) return responder(res, 400, { erro: 'indisponível' });
        const { id, para, avisar = true, atendente } = await corpoDe(req);
        if (!id || !['1', '2'].includes(String(para))) return responder(res, 400, { erro: 'faltou a conversa ou o número' });
        if (eu && !linhas.pode(eu, id)) return responder(res, 403, { erro: 'você não atende esse número' });
        const de = linhas.dadosLinha(linhas.linhaDo(id));
        const destino = linhas.dadosLinha(para);
        if (!destino || !destino.conectada) return responder(res, 400, { erro: 'esse número não está conectado agora' });
        if (de && de.id === destino.id) return responder(res, 400, { erro: 'a conversa já está nesse número' });
        const foneBR = (n) => { const d = String(n || '').replace(/\D/g, '').replace(/^55/, ''); return d.length >= 10 ? `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}` : d; };
        const numeroCliente = await Promise.resolve(numeroDeChat(id)).catch(() => '');
        // 1) Pelo número antigo: avisa o cliente de onde vai continuar
        if (avisar && de) {
          await linhas.clientDaLinha(de.id).sendMessage(id, `Vou transferir o seu atendimento para ${destino.nome ? `o *${destino.nome}*, no WhatsApp *${foneBR(destino.numero)}*` : `o nosso outro WhatsApp: *${foneBR(destino.numero)}*`}. Já vamos te chamar por lá! 😊`).catch((e) => registrar(`[painel] aviso de transferência não saiu: ${e.message}`));
        }
        // 2) Muda a linha da conversa e chama o cliente pelo número novo
        linhas.transferir(id, destino.id);
        let destinoId = id;
        const cli = linhas.clientDaLinha(destino.id);
        const oi = `Olá! Aqui é ${cfg.empresa ? `a ${cfg.empresa}` : 'a equipe'}${destino.nome ? `, *${destino.nome}*` : ''}. O seu atendimento foi transferido${de && de.nome ? ` do ${de.nome}` : ''} e vai continuar por aqui. 😊`;
        try {
          await cli.sendMessage(id, oi);
        } catch (e) {
          // Conversa @lid que esse número ainda não tem: chama pelo número de telefone
          const n = String(numeroCliente || '').replace(/\D/g, '');
          if (!n) return responder(res, 500, { erro: `não consegui chamar o cliente pelo outro número: ${e.message}` });
          destinoId = `${n}@c.us`;
          linhas.transferir(destinoId, destino.id);
          await cli.sendMessage(destinoId, oi);
        }
        atendimento.anotar(destinoId, `Conversa passada do ${de ? (de.nome || foneBR(de.numero)) : 'outro número'} para o ${destino.nome || foneBR(destino.numero)}${atendente ? ` por ${String(atendente).trim()}` : ''}.`, atendente ? String(atendente).trim() : '');
        registrar(`[painel] ${atendente ? String(atendente).trim() : 'atendente'} passou uma conversa para a linha ${destino.id}`);
        emitir('mensagem', { chat: id });
        if (destinoId !== id) emitir('mensagem', { chat: destinoId });
        return responder(res, 200, { ok: true, id: destinoId, linha: linhas.etiqueta(destinoId) });
      }
      if (rota === 'POST /api/pausar' || rota === 'POST /api/assumir') {
        const { id, atendente } = await corpoDe(req);
        if (linhas && eu && !linhas.pode(eu, id)) return responder(res, 403, { erro: 'você não atende esse número' });
        fluxo.pausar(id);
        atendimento.assumir(id, { numero: await Promise.resolve(numeroDeChat(id)).catch(() => ''), nome: nomes.get(id) || '', atendente });
        registrar(`[painel] ${atendente ? String(atendente).trim() : 'atendente'} assumiu uma conversa pelo painel`);
        emitir('mensagem', { chat: id });
        return responder(res, 200, { ok: true });
      }
      if (rota === 'POST /api/lida') {
        const { id } = await corpoDe(req);
        if (!id) return responder(res, 400, { erro: 'conversa inválida' });
        if (linhas && eu && !linhas.pode(eu, id)) return responder(res, 403, { erro: 'você não atende esse número' });
        await marcarLida(id);
        return responder(res, 200, { ok: true });
      }
      if (rota === 'POST /api/religar' || rota === 'POST /api/encerrar') {
        const { id, avisar, atendente } = await corpoDe(req);
        const t = atendimento.ticket(id);
        if (avisar && t) {
          await enviarComoBot(id, atendimento.textoEncerramento().replace(/\{protocolo\}/g, t.protocolo)).catch(() => {});
        }
        fluxo.retomar(id);
        if (rota.endsWith('encerrar')) marcarLida(id);
        const fim = atendimento.encerrar(id, rota.endsWith('encerrar') ? 'encerrado no painel' : 'bot religado no painel', atendente);
        // Pesquisa de satisfação só quando o atendente encerrou avisando o cliente e chegou a responder
        // e um atendente identificado assumiu a conversa (a nota é do atendente, não do bot)
        const quemAtendeu = fim && (fim.atendente || atendente);
        if (fim && avisar && rota.endsWith('encerrar') && fim.primeiraRespostaEm && quemAtendeu && fluxo.pesquisar) setTimeout(() => fluxo.pesquisar(id, quemAtendeu).catch(() => {}), 4000);
        registrar(`[painel] atendimento ${t ? t.protocolo : ''} encerrado pelo painel${atendente ? ` por ${String(atendente).trim()}` : ''}, bot religado`);
        emitir('mensagem', { chat: id });
        return responder(res, 200, { ok: true });
      }
      if (rota === 'GET /api/midia') {
        const idMsg = url.searchParams.get('id');
        // Mídia já baixada fica guardada (até ~60 MB): reabrir a conversa não baixa tudo de novo do WhatsApp
        let media = midiasGuardadas.get(idMsg);
        if (!media) {
          const m = await client.getMessageById(idMsg);
          const baixada = m && (await m.downloadMedia().catch(() => null));
          if (baixada && baixada.data) {
            media = { tipo: baixada.mimetype || 'application/octet-stream', dados: Buffer.from(baixada.data, 'base64') };
            midiasGuardadas.set(idMsg, media);
            bytesMidias += media.dados.length;
            while (bytesMidias > 60 * 1024 * 1024 && midiasGuardadas.size > 1) {
              const [k, v] = midiasGuardadas.entries().next().value;
              midiasGuardadas.delete(k); bytesMidias -= v.dados.length;
            }
          }
        }
        if (!media) return responder(res, 404, { erro: 'mídia não disponível' });
        res.writeHead(200, { 'Content-Type': media.tipo, 'Cache-Control': 'private, max-age=86400' });
        return res.end(media.dados);
      }
      if (rota === 'GET /api/foto') {
        // Não segura a conexão esperando o WhatsApp: o navegador só abre ~6 conexões por vez e,
        // com várias fotos esperando, a conversa clicada ficava na fila. Sem a foto pronta em 1,2s,
        // devolve uma imagem vazia e o painel tenta de novo daqui a pouco.
        const pendente = Symbol('pendente');
        const foto = await Promise.race([fotoDe(url.searchParams.get('id')), new Promise((r) => setTimeout(() => r(pendente), 1200))]);
        if (foto === pendente) { res.writeHead(200, { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store' }); return res.end(GIF_VAZIO); }
        if (!foto) { res.writeHead(404, { 'Cache-Control': 'private, max-age=3600' }); return res.end(); }
        res.writeHead(200, { 'Content-Type': foto.tipo, 'Cache-Control': 'private, max-age=21600' });
        return res.end(foto.dados);
      }
      if (rota === 'POST /api/etiquetas') {
        const { id, etiquetas } = await corpoDe(req);
        atendimento.etiquetar(id, etiquetas || []);
        return responder(res, 200, { ok: true });
      }
      if (rota === 'POST /api/nota') {
        const { id, texto, apagar, atendente } = await corpoDe(req);
        if (apagar) atendimento.apagarNota(id, apagar);
        else if (String(texto || '').trim()) atendimento.anotar(id, texto.trim(), atendente);
        return responder(res, 200, { notas: atendimento.notasDe(id) });
      }
      if (rota === 'GET /api/ficha') {
        // Consulta manual por CPF/CNPJ no SGP: fica registrada (quem consultou) e tem limite por atendente
        const docBusca = url.searchParams.get('doc');
        if (docBusca) {
          const quem = eu || (local ? 'computador do bot' : ip);
          if (!limitadorConsultas.permitir(`ficha:${quem}`)) return responder(res, 429, { erro: 'muitas consultas seguidas no SGP, espere um minuto' });
          registrar(`[auditoria] ${quem} consultou um CPF/CNPJ no SGP (…${String(docBusca).replace(/\D/g, '').slice(-3)})`);
        }
        return responder(res, 200, await ficha(url.searchParams.get('id'), url.searchParams.get('doc'), url.searchParams.get('contrato')).catch((e) => ({ encontrado: false, erro: e.message })));
      }
      // Ações do atendente na ficha (cliente já identificado)
      // Boleto do cliente: igual o bot manda (texto + PIX copia e cola + código de barras, cada um sozinho para copiar)
      // ---------- Encaminhar: várias mensagens para várias conversas ----------
      // Fotos, vídeos, áudios e documentos são baixados e enviados de novo (o "encaminhar" do WhatsApp Web
      // falha com mídia); texto vai pelo encaminhar normal e, se falhar, como mensagem nova.
      if (rota === 'POST /api/encaminhar') {
        const { msgIds, para, atendente } = await corpoDe(req);
        const ids = [].concat(msgIds || []).filter(Boolean).slice(0, 30);
        const destinos = [].concat(para || []).filter(Boolean).slice(0, 20);
        if (!ids.length || !destinos.length) return responder(res, 400, { erro: 'escolha as mensagens e para quem encaminhar' });
        const msgs = [];
        for (const id of ids) { const m = await client.getMessageById(id).catch(() => null); if (m) msgs.push(m); }
        if (!msgs.length) return responder(res, 404, { erro: 'mensagens não encontradas (podem ser antigas demais)' });
        msgs.sort((a, b) => a.timestamp - b.timestamp);
        const midias = new Map();
        let enviadas = 0; const falhas = [];
        for (const destino of destinos) {
          for (const m of msgs) {
            try {
              if (m.hasMedia) {
                if (!midias.has(m.id._serialized)) midias.set(m.id._serialized, await m.downloadMedia());
                const media = midias.get(m.id._serialized);
                if (!media) throw new Error('não consegui baixar a mídia');
                const doc = m.type === 'document';
                await client.sendMessage(destino, new MessageMedia(media.mimetype, media.data, media.filename || undefined), { caption: m.body && !doc ? m.body : undefined, sendMediaAsDocument: doc, sendAudioAsVoice: m.type === 'ptt' });
              } else if (String(m.body || '').trim()) {
                try { await m.forward(destino); } catch { await client.sendMessage(destino, m.body); }
              } else continue;
              enviadas++;
              await new Promise((r) => setTimeout(r, 500));
            } catch (e) { falhas.push(e.message); }
          }
        }
        registrar(`[painel] ${enviadas} mensagem(ns) encaminhada(s) para ${destinos.length} conversa(s)${atendente ? ` por ${String(atendente).trim()}` : ''}${falhas.length ? ` (${falhas.length} falharam: ${falhas[0]})` : ''}`);
        if (!enviadas) return responder(res, 500, { erro: falhas[0] || 'nada foi encaminhado' });
        return responder(res, 200, { ok: true, enviadas, falhas: falhas.length });
      }
      // ---------- Ações nas mensagens (iguais às do WhatsApp) ----------
      if (rota === 'POST /api/mensagem') {
        const { msgId, acao, texto, para, atendente } = await corpoDe(req);
        const msg = msgId ? await client.getMessageById(msgId).catch(() => null) : null;
        if (!msg) return responder(res, 404, { erro: 'mensagem não encontrada (pode ser antiga demais)' });
        const quem = atendente ? ` por ${String(atendente).trim()}` : '';
        if (acao === 'editar') {
          if (!msg.fromMe) return responder(res, 400, { erro: 'só dá para editar mensagens enviadas por nós' });
          if (!String(texto || '').trim()) return responder(res, 400, { erro: 'o texto ficou vazio' });
          if (Date.now() / 1000 - msg.timestamp > 15 * 60) return responder(res, 400, { erro: 'o WhatsApp só deixa editar até 15 minutos depois de enviar' });
          const r = await msg.edit(String(texto).trim());
          if (!r) return responder(res, 400, { erro: 'o WhatsApp não aceitou a edição' });
          registrar(`[painel] mensagem editada${quem}`);
          return responder(res, 200, { ok: true });
        }
        if (acao === 'apagar') {
          if (!msg.fromMe) return responder(res, 400, { erro: 'só dá para apagar para todos as mensagens enviadas por nós' });
          await msg.delete(true);
          registrar(`[painel] mensagem apagada para todos${quem}`);
          return responder(res, 200, { ok: true });
        }
        if (acao === 'encaminhar') {
          if (!para) return responder(res, 400, { erro: 'escolha para quem encaminhar' });
          await msg.forward(para);
          registrar(`[painel] mensagem encaminhada${quem}`);
          return responder(res, 200, { ok: true });
        }
        return responder(res, 400, { erro: 'ação desconhecida' });
      }
      if (rota === 'POST /api/enviar-boleto') {
        const { id, fatura, atendente } = await corpoDe(req);
        if (!id || !fatura) return responder(res, 400, { erro: 'faltou a conversa ou o boleto' });
        const moeda = (v) => Number(String(v ?? 0).replace(',', '.')).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        const data = (d) => { const m = String(d || '').match(/(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : String(d || ''); };
        const msgs = [`📄 *Boleto com vencimento em ${data(fatura.vencimento)}*\nValor: *${moeda(fatura.valor)}*${fatura.link ? `\n\nBoleto em PDF: ${fatura.link}` : ''}`];
        if (fatura.pix) msgs.push('💠 *PIX copia e cola* (toque e segure a próxima mensagem para copiar):', String(fatura.pix));
        if (fatura.linha) msgs.push('🔢 *Código de barras* (para pagar no app do banco ou na lotérica):', String(fatura.linha));
        for (const m of msgs) {
          await client.sendMessage(id, m);
          await new Promise((r) => setTimeout(r, 700));
        }
        if (atendimento.ticket(id)) atendimento.respondeu(id, { atendente });
        registrar(`[painel] boleto (venc. ${data(fatura.vencimento)}${fatura.pix ? ' + PIX' : ''}${fatura.linha ? ' + código de barras' : ''}) enviado${atendente ? ` por ${String(atendente).trim()}` : ''}`);
        return responder(res, 200, { ok: true, enviadas: msgs.length });
      }
      // ---------- Fechamento de caixa pelo painel ----------
      if (rota === 'GET /api/caixas') {
        return responder(res, 200, { hoje: u.agoraLocal().hojeISO, caixas: cfg.caixas.map((c, i) => ({ i, nome: c.nome || `Caixa ${i + 1}`, usuarios: c.usuarios || [] })) });
      }
      if (rota === 'GET /api/caixa/pagamentos') {
        const caixa = cfg.caixas[Number(url.searchParams.get('caixa'))];
        const data = String(url.searchParams.get('data') || '').slice(0, 10);
        if (!caixa) return responder(res, 400, { erro: 'escolha o caixa' });
        if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return responder(res, 400, { erro: 'data inválida' });
        if (!(caixa.usuarios || []).length) return responder(res, 400, { erro: `o caixa "${caixa.nome}" está sem usuário do SGP no .env (CAIXAS)` });
        const pagos = await sgp.titulosPagos(data);
        const usuarios = caixa.usuarios.map((x) => x.toLowerCase());
        const lista = pagos.filter((p) => usuarios.includes(String(p.usuario).toLowerCase()))
          .sort((a, b) => a.data.localeCompare(b.data) || String(a.id).localeCompare(String(b.id)))
          .map((p) => ({ id: p.id, hora: (p.data.match(/(\d{2}:\d{2})/) || [])[1] || '', contrato: p.contrato, cliente: nomeBonito(p.cliente || ''), cpf: p.cpf ? u.formatarDoc(p.cpf) : '', forma: p.forma, portador: p.portador, usuario: p.usuario, valor: p.valor }));
        const compartilhado = cfg.caixas.some((c) => c !== caixa && (c.usuarios || []).some((x) => usuarios.includes(String(x).toLowerCase())));
        return responder(res, 200, { caixa: caixa.nome, usuarios: caixa.usuarios, data, compartilhado, pagamentos: lista });
      }
      if (rota === 'POST /api/caixa/fechamento') {
        const { caixa: ci, data, pagamentos, atendente } = await corpoDe(req);
        const caixa = cfg.caixas[Number(ci)];
        if (!caixa || !Array.isArray(pagamentos)) return responder(res, 400, { erro: 'faltou o caixa ou os pagamentos' });
        const agrupar = (campo, vazio) => {
          const m = {};
          for (const p of pagamentos) { const k = p[campo] || vazio; m[k] = m[k] || { nome: k, n: 0, v: 0 }; m[k].n++; m[k].v += Number(p.valor) || 0; }
          return Object.values(m).sort((a, b) => b.v - a.v);
        };
        const porPortador = agrupar('portador', 'Sem portador');
        const hojeISO = u.agoraLocal().hojeISO;
        const hora = new Date().toLocaleTimeString('pt-BR', { timeZone: cfg.fuso, hour: '2-digit', minute: '2-digit' });
        const html = htmlFechamento({
          empresa: cfg.empresa, local: caixa.nome, data: u.dataBR(data), hora: data === hojeISO ? hora : 'dia inteiro', usuarios: caixa.usuarios,
          pagamentos, total: pagamentos.reduce((s2, p) => s2 + (Number(p.valor) || 0), 0),
          porForma: agrupar('forma', 'Não informada'), porPortador: porPortador.length > 1 ? porPortador : [],
          geradoEm: `${u.dataBR(hojeISO)} às ${hora}${atendente ? ` por ${String(atendente).trim()}` : ''} (painel)`,
        });
        registrar(`[caixa] fechamento pelo painel: ${caixa.nome} ${u.dataBR(data)} - ${pagamentos.length} pagamento(s)${atendente ? ` por ${String(atendente).trim()}` : ''}`);
        return responder(res, 200, { html });
      }
      if (rota === 'POST /api/liberar') {
        const { contrato, atendente } = await corpoDe(req);
        if (!contrato) return responder(res, 400, { erro: 'faltou o contrato' });
        const r = await sgp.liberarPromessa(contrato);
        registrar(`[painel] liberação de confiança do contrato ${contrato} pedida${atendente ? ` por ${String(atendente).trim()}` : ''}: ${r.ok ? 'liberada' : `negada ${r.mensagem || ''}`}`);
        return responder(res, 200, r);
      }
      if (rota === 'GET /api/tecnicos') {
        // Técnicos do SGP (para escolher responsável e auxiliar da ocorrência)
        const lista = await sgp.listarTecnicos().catch(() => []);
        return responder(res, 200, lista.map((t) => ({ username: t.username, nome: t.nome || t.username })));
      }
      // O.S./ocorrências ainda abertas do contrato (aviso antes de abrir outra)
      if (rota === 'GET /api/os-abertas') {
        const contrato = url.searchParams.get('contrato') || '';
        if (!contrato) return responder(res, 400, { erro: 'faltou o contrato' });
        const abertas = await Promise.race([sgp.ocorrenciasAbertas(contrato), new Promise((r) => setTimeout(() => r(null), 8000))]).catch(() => null);
        return responder(res, 200, { abertas: (abertas || []).slice(0, 5), consultou: abertas !== null });
      }
      if (rota === 'POST /api/chamado') {
        const { id, contrato, texto, atendente, responsavel, auxiliares, agendamento, forcar } = await corpoDe(req);
        if (!contrato || !String(texto || '').trim()) return responder(res, 400, { erro: 'faltou o contrato ou a descrição' });
        // Já tem O.S. aberta nesse contrato? Não abre outra sem o atendente confirmar
        if (!forcar) {
          const abertas = await Promise.race([sgp.ocorrenciasAbertas(contrato), new Promise((r) => setTimeout(() => r([]), 8000))]).catch(() => []);
          if (abertas.length) return responder(res, 200, { ok: false, jaAberta: true, abertas: abertas.slice(0, 5) });
        }
        // Técnicos só da lista do SGP (nada inventado)
        const tecnicos = await sgp.listarTecnicos().catch(() => []);
        const valido = (u) => tecnicos.some((t) => t.username === u);
        const resp = responsavel && valido(responsavel) ? responsavel : '';
        const aux = [].concat(auxiliares || []).filter((u) => valido(u) && u !== resp).slice(0, 5);
        const quando = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(agendamento || '')) ? new Date(`${agendamento}:00-03:00`) : new Date();
        const numero = await Promise.resolve(numeroDeChat(id)).catch(() => '');
        const conteudo = `${String(texto).trim()}\n\nAberto pelo painel${atendente ? ` por ${String(atendente).trim()}` : ''}.`;
        const r = await sgp.criarChamado(contrato, conteudo, { contatoNome: atendimento.nomeSgp(id) || nomes.get(id) || '', contatoTelefone: numero, responsavel: resp, auxiliares: aux, agendamento: quando });
        registrar(`[painel] ocorrência no contrato ${contrato}${atendente ? ` por ${String(atendente).trim()}` : ''}${resp ? ` · técnico ${resp}` : ''}${aux.length ? ` · auxiliar ${aux.join(', ')}` : ''}: ${r.ok ? `aberta ${r.protocolo || ''}` : `não abriu ${r.mensagem || ''}`}${r.agendamento ? ` · ${r.agendamento}` : ''}`);
        const nomeTec = (u) => (tecnicos.find((t) => t.username === u) || {}).nome || u;
        if (r.ok) rotinas.acompanhar(id, contrato, r.protocolo ? [{ numero: r.protocolo, tipo: '', data: '' }] : []);
        if (r.ok) atendimento.anotar(id, `Ocorrência aberta no SGP${r.protocolo ? ` (protocolo ${r.protocolo})` : ''}${resp ? ` · técnico ${nomeTec(resp)}` : ''}${aux.length ? ` · auxiliar ${aux.map(nomeTec).join(', ')}` : ''} · agendada para ${quando.toLocaleString('pt-BR', { timeZone: 'America/Fortaleza', dateStyle: 'short', timeStyle: 'short' })}: ${String(texto).trim()}`, atendente);
        return responder(res, 200, r);
      }
      if (rota === 'GET /api/busca') {
        const quem = eu || (local ? 'computador do bot' : ip);
        if (!limitadorConsultas.permitir(`busca:${quem}`)) return responder(res, 429, { erro: 'muitas buscas seguidas, espere um minuto' });
        const achados = atendimento.buscar(url.searchParams.get('q') || '');
        return responder(res, 200, achados.map((a) => ({ ...a, nome: nomes.get(a.chatId) || '' })));
      }
      // ---------- Rotinas: lembrete de vencimento e pós-visita ----------
      if (rota === 'GET /api/rotinas') return responder(res, 200, { ...rotinas.config(), historico: rotinas.historicoLembretes() });
      if (rota === 'POST /api/rotinas') {
        if (!ehAdmin) return responder(res, 403, { erro: 'só administradores podem mudar as rotinas' });
        const r = rotinas.definir(await corpo(req));
        registrar(`[painel] ${eu || 'computador do bot'} mudou as rotinas (lembrete ${r.lembrete.ativo ? 'ligado' : 'desligado'}, pós-visita ${r.posvisita.ativo ? 'ligado' : 'desligado'})`);
        return responder(res, 200, r);
      }
      if (rota === 'POST /api/rotinas/lembrete/previa') {
        if (!ehAdmin) return responder(res, 403, { erro: 'só administradores' });
        const { alvo, lista } = await rotinas.candidatosLembrete();
        return responder(res, 200, { alvo, lista: lista.map(({ fatura, ...x }) => ({ ...x, temPix: Boolean(fatura.pix), temLinha: Boolean(fatura.linha) })) });
      }
      if (rota === 'POST /api/rotinas/lembrete/rodar') {
        if (!ehAdmin) return responder(res, 403, { erro: 'só administradores' });
        if (!u.dentroDoHorario()) return responder(res, 400, { erro: 'fora do horário de atendimento: os lembretes só saem no horário' });
        rotinas.rodarLembretes({ manual: true, quem: eu || 'computador do bot' }).catch((e) => registrar(`[lembrete] erro: ${e.message}`));
        return responder(res, 200, { ok: true });
      }
      if (rota === 'GET /api/posvisita') return responder(res, 200, { ativo: rotinas.config().posvisita.ativo, pendentes: rotinas.pendentes() });
      if (rota === 'POST /api/posvisita') {
        const { id, acao, atendente } = await corpo(req);
        try {
          const quem = String(atendente || eu || '').trim();
          const p = acao === 'enviar' ? await rotinas.confirmarPosVisita(id, quem) : rotinas.descartarPosVisita(id, quem);
          return responder(res, 200, { ok: true, pendente: p });
        } catch (e) { return responder(res, 400, { erro: e.message }); }
      }
      // Melhorar o texto que o atendente escreveu (ocorrência): corrige o português e organiza as frases
      if (rota === 'POST /api/melhorar-texto') {
        const { texto } = await corpo(req);
        if (!String(texto || '').trim()) return responder(res, 400, { erro: 'escreva o texto primeiro' });
        let t = String(texto).trim();
        try { t = corretor.corrigir(t); } catch {}
        t = t.replace(/\s+/g, ' ').replace(/(^|[.!?]\s+)([a-zà-ÿ])/g, (_, a, l) => a + l.toUpperCase());
        if (!/[.!?]$/.test(t)) t += '.';
        return responder(res, 200, { texto: t });
      }
      if (rota === 'GET /api/quedas') return responder(res, 200, require('./queda').ativas());
      if (rota === 'GET /api/aviso-geral') { const q = require('./queda'); return responder(res, 200, { aviso: q.avisoGeral(), padrao: q.MSG_PADRAO, regioes: q.ativas() }); }
      if (rota === 'POST /api/aviso-geral/melhorar') {
        const { texto } = await corpo(req);
        try { return responder(res, 200, await require('./queda').melhorarAviso(texto)); }
        catch (e) { return responder(res, 400, { erro: e.message }); }
      }
      if (rota === 'POST /api/aviso-geral') {
        const q = require('./queda');
        const { ativo, mensagem, horas } = await corpo(req);
        const a = q.definirAviso({ ativo: Boolean(ativo), mensagem, horas, por: eu || 'computador do bot' });
        registrar(`[painel] ${eu || 'computador do bot'} ${a.ativo ? 'LIGOU' : 'desligou'} o aviso de problema geral`);
        return responder(res, 200, { ok: true, aviso: a.ativo ? a : null });
      }
      if (rota === 'GET /api/fila') {
        return responder(res, 200, atendimento.fila().map((t) => ({ ...t, nome: t.nome || nomes.get(t.chatId) || atendimento.nomeSgp(t.chatId) || '', etiquetas: atendimento.etiquetasDe(t.chatId) })));
      }
      if (rota === 'GET /api/chamadas') {
        const dias = Math.min(365, Math.max(1, Number(url.searchParams.get('dias')) || 30));
        const lista = atendimento.chamadas(dias);
        const numeros = new Map();
        for (const c of lista) if (!numeros.has(c.chatId)) numeros.set(c.chatId, await Promise.resolve(numeroDeChat(c.chatId)).catch(() => ''));
        return responder(res, 200, lista.map((c) => ({ ...c, nome: nomes.get(c.chatId) || atendimento.nomeSgp(c.chatId) || '', numero: numeros.get(c.chatId) || '' })));
      }
      if (rota === 'POST /api/chamada/retornar') {
        const { id, atendente } = await corpoDe(req);
        atendimento.retornarChamadas(id, atendente);
        registrar(`[painel] ${atendente || 'atendente'} retornou a ligação`);
        return responder(res, 200, { ok: true });
      }
      if (rota === 'GET /api/relatorio') {
        const dias = Math.min(365, Math.max(1, Number(url.searchParams.get('dias')) || 7));
        const quemRel = url.searchParams.get('atendente') || '';
        const r = atendimento.relatorio(dias, quemRel);
        // O que melhorar (análise local, nada sai do computador). Usa pelo menos 30 dias para ter base.
        r.melhorias = analise.analisar(atendimento.avaliacoesDetalhadas(Math.max(dias, 30), quemRel === '-' ? '' : quemRel));
        r.melhorias.diasBase = Math.max(dias, 30);
        r.melhorias.iaDisponivel = Boolean(process.env.ANTHROPIC_API_KEY);
        return responder(res, 200, r);
      }
      if (rota === 'POST /api/analise-ia') {
        const { dias, atendente: quemRel } = await corpoDe(req);
        const quem = eu || (local ? 'computador do bot' : ip);
        if (!limitadorConsultas.permitir(`ia:${quem}`, 10)) return responder(res, 429, { erro: 'espere um pouco antes de pedir outra análise' });
        try {
          const r = await analise.analisarComIA(atendimento.avaliacoesDetalhadas(Math.min(365, Math.max(30, Number(dias) || 30)), quemRel && quemRel !== '-' ? String(quemRel) : ''));
          registrar(`[painel] análise de satisfação com IA pedida por ${quem}${r.doCache ? ' (resultado guardado)' : ''}`);
          return responder(res, 200, r);
        } catch (e) { return responder(res, 400, { erro: e.message }); }
      }
      if (rota === 'GET /api/agendadas') return responder(res, 200, atendimento.agendadas().map((a) => ({ ...a, nome: a.nome || nomes.get(a.chatId) || '' })));
      if (rota === 'POST /api/agendadas') {
        const { id, texto, quando, cancelar } = await corpoDe(req);
        if (cancelar) { atendimento.cancelarAgendada(cancelar); return responder(res, 200, { ok: true }); }
        if (!id || !String(texto || '').trim() || !(Number(quando) > Date.now())) return responder(res, 400, { erro: 'escolha a conversa, o texto e uma data no futuro' });
        return responder(res, 200, atendimento.agendar({ chatId: id, nome: nomes.get(id) || '', texto: texto.trim(), quando }));
      }
      if (rota === 'GET /api/atendimento-config') {
        return responder(res, 200, { respostas: atendimento.respostas(), etiquetas: atendimento.etiquetas(), textoEncerramento: atendimento.textoEncerramento(), atendentes: atendimento.atendentes(), assinar: atendimento.assinar() });
      }
      if (rota === 'POST /api/atendimento-config') {
        atendimento.configurar(await corpoDe(req));
        return responder(res, 200, { ok: true });
      }
      if (rota === 'GET /api/textos') return responder(res, 200, require('./fluxo').listarTextos());
      if (rota === 'POST /api/textos') {
        require('./fluxo').salvarTextos(await corpoDe(req));
        registrar('[painel] textos do bot alterados pelo painel');
        return responder(res, 200, { ok: true });
      }
      if (rota === 'GET /api/config') {
        const texto = lerEnv();
        return responder(res, 200, CAMPOS.map((c) => ({ ...c, valor: valorEnv(texto, c.chave) })));
      }
      if (rota === 'POST /api/config') {
        gravarEnv(await corpoDe(req));
        registrar('[painel] configurações alteradas pelo painel (valem depois de reiniciar)');
        return responder(res, 200, { ok: true });
      }
      if (rota === 'POST /api/reiniciar') {
        registrar('[painel] reiniciando o bot pelo painel');
        responder(res, 200, { ok: true });
        // Fecha o Chrome do WhatsApp direitinho e sai; o iniciar.bat liga o bot de novo sozinho
        setTimeout(() => {
          Promise.race([Promise.resolve().then(() => client.destroy()), new Promise((r) => setTimeout(r, 6000))])
            .catch(() => {})
            .finally(() => process.exit(0));
        }, 500);
        return undefined;
      }
      return responder(res, 404, { erro: 'não encontrado' });
    } catch (e) {
      if (res.headersSent) return res.end();
      // Pedido malformado (JSON quebrado, grande ou aninhado demais): 400 sem detalhes internos
      if (e instanceof SyntaxError || /pedido (inválido|grande demais)/.test(e.message)) return responder(res, 400, { erro: 'pedido inválido' });
      return responder(res, 500, { erro: e.message });
    }
  }
  // Tempo máximo para mandar o pedido (contra conexões lentas que prendem o servidor)
  const endurecer = (s) => { s.headersTimeout = 15000; s.requestTimeout = 120000; s.keepAliveTimeout = 5000; s.maxHeadersCount = 60; s.maxConnections = 300; return s; };
  // Confere a cada 2 s as conexões que estouraram o tempo (o padrão do Node é 30 s): conexão lenta cai rápido
  const OPC_SERVIDOR = { connectionsCheckingInterval: 2000 };
  const servidor = endurecer(http.createServer(OPC_SERVIDOR, tratar));
  // Painel na rede interna: servidor HTTPS separado, com certificado gerado neste computador
  if (rede.ativo) {
    try {
      const c = seg.certificado(registrar, rede.enderecos || []);
      certRede = c;
      // Instalador do certificado também na pasta do bot (para rodar neste computador)
      try { fs.writeFileSync(path.join(__dirname, '..', 'instalar-certificado.bat'), seg.instaladorCA(c.ca)); } catch {}
      const servidorRede = endurecer(https.createServer({ ...OPC_SERVIDOR, key: c.key, cert: c.cert, minVersion: 'TLSv1.2', handshakeTimeout: 10000 }, tratar));
      servidorRede.on('error', (e) => registrar(`[painel] não abriu o acesso pela rede na porta ${rede.porta}: ${e.message}`));
      // Falha na conexão segura (ex.: navegador que não aceitou o certificado): fica no log para achar o motivo
      servidorRede.on('tlsClientError', (e, sock) => {
        const ip = seg.limparIp((sock && sock.remoteAddress) || '');
        if (ip && seg.ipValido(ip)) avisarIp(ip, `conexão HTTPS não completou (${String(e.code || e.message || 'erro').slice(0, 80)})${/CERTIFICATE_UNKNOWN/.test(String(e.code || e.message)) ? ' - esse aparelho ainda não instalou o certificado do painel' : ''}`);
      });
      servidorRede.listen(rede.porta, '0.0.0.0', () => {
        const principais = (seg.enderecosDaMaquina().principais || c.ips);
        const ends = principais.length ? principais.map((i) => `https://${i}:${rede.porta}`).join('  ') : `https://localhost:${rede.porta}`;
        console.log(`🔒 Painel na rede interna: ${ends}`);
        console.log('   Em cada computador, abra o endereço acima e baixe "instalar-certificado.bat" na tela de login (uma vez só).');
        registrar(`[painel] acesso pela rede interna ligado (HTTPS, porta ${rede.porta}${rede.ips.length ? `, IPs ${rede.ips.join(', ')}` : ', só IPs de rede privada'})`);
        if (!login.ativo()) console.log('   ⚠️  Crie as senhas dos atendentes no painel deste computador para liberar o acesso dos outros.');
      });
    } catch (e) { registrar(`[painel] não consegui ligar o acesso pela rede: ${e.message}`); }
  }
  let tentouLiberar = false;
  servidor.on('error', (e) => {
    if (e.code === 'EADDRINUSE' && !tentouLiberar) {
      tentouLiberar = true;
      if (require('./instancia').liberarPorta(porta, registrar)) { servidor.listen(porta, '127.0.0.1'); return; }
    }
    if (e.code === 'EADDRINUSE') {
      registrar(`[painel] a porta ${porta} já está em uso: provavelmente OUTRO BOT já está aberto`);
      console.error(`\n⚠️  Parece que já tem outro bot aberto (o painel dele está usando a porta ${porta}).`);
      console.error('   Dois bots no mesmo WhatsApp respondem o cliente em dobro. Feche TODAS as janelas "Chatbot Telecom"');
      console.error('   (ou finalize o "Node.js" no Gerenciador de Tarefas) e abra o iniciar.bat uma vez só.\n');
    } else {
      console.error(`[painel] não abriu na porta ${porta}: ${e.message}`);
    }
  });
  servidor.listen(porta, '127.0.0.1', () => console.log(`🖥️  Painel do bot: http://localhost:${porta}`));
  // ---------- Comprovante: lê a imagem e confere com as faturas em aberto do cliente ----------
  // Não dá baixa sozinho: mostra para o atendente se o valor bate, para ele conferir e baixar no SGP.
  const normalizar = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  async function conferirComprovante(chatId, { lerImagem, msgId, doc }) {
    const texto = await lerImagem();
    if (!texto) return;
    const c = ocr.dadosComprovante(texto);
    const r = { msgId, valor: c.valor, data: c.data, status: 'nao_lido' };
    if (!c.valor) {
      atendimento.registrarComprovante(chatId, r);
      registrar('[comprovante] não achei o valor na imagem');
      return emitir('mensagem', { chat: chatId });
    }
    // Recebedor: o nome da empresa (ou os nomes em COMPROVANTE_RECEBEDOR) aparece no comprovante?
    const nomesRecebedor = [cfg.empresa, ...String(process.env.COMPROVANTE_RECEBEDOR || '').split('|')].map(normalizar).filter((n) => n.length >= 4);
    const textoN = normalizar(c.texto);
    // Só avisa "recebedor não é a empresa" se o nome certo (razão social) estiver configurado no .env
    r.recebedor = nomesRecebedor.some((n) => textoN.includes(n)) ? true : (String(process.env.COMPROVANTE_RECEBEDOR || '').trim() ? false : null);
    const f = await ficha(chatId, doc || '').catch(() => null);
    const faturas = (f && f.encontrado && f.faturas) || [];
    const valorDe = (x) => Number(String(x ?? 0).replace(',', '.'));
    const exata = faturas.find((x) => Math.abs(valorDe(x.valor) - c.valor) < 0.01);
    // Pago com juros/multa: até 15% acima de uma fatura vencida
    const comJuros = !exata && faturas.find((x) => c.valor > valorDe(x.valor) && c.valor <= valorDe(x.valor) * 1.15);
    // Pagou mais de uma fatura junto
    const soma = faturas.reduce((a, x) => a + valorDe(x.valor), 0);
    if (!f || !f.encontrado) r.status = 'sem_cadastro';
    else if (!faturas.length) r.status = 'sem_fatura';
    else if (exata) { r.status = 'confere'; r.fatura = { vencimento: exata.vencimento, valor: valorDe(exata.valor) }; }
    else if (faturas.length > 1 && Math.abs(soma - c.valor) < 0.01) { r.status = 'confere'; r.varias = faturas.length; }
    else if (comJuros) { r.status = 'proximo'; r.fatura = { vencimento: comJuros.vencimento, valor: valorDe(comJuros.valor) }; }
    else r.status = 'diferente';
    if (f && f.contrato) r.contrato = f.contrato.id;
    atendimento.registrarComprovante(chatId, r);
    registrar(`[comprovante] valor ${c.valor.toFixed(2)} lido · ${({ confere: 'confere com a fatura', proximo: 'próximo de uma fatura (juros?)', diferente: 'não bate com nenhuma fatura', sem_fatura: 'cliente sem fatura em aberto', sem_cadastro: 'cliente não achado no SGP' })[r.status]}${r.recebedor === false ? ' · recebedor não reconhecido' : ''}`);
    emitir('mensagem', { chat: chatId });
  }

  return { emitir, conferirComprovante };
}

module.exports = { iniciarPainel, painelDoDia, CAMPOS };
