// Copyright (c) 2026 Talles Oliveira (github.com/talles1x)
// Licença MIT: pode usar e modificar, mantendo este aviso de autoria. Veja o arquivo LICENSE.
// Atendimento humano no painel: fila com protocolo, etiquetas, notas internas, respostas rápidas,
// mensagens agendadas e histórico de mensagens (para a busca). Tudo fica na pasta "dados" do bot.
const fs = require('fs');
const path = require('path');

const PASTA = path.join(__dirname, '..', 'dados');
const ARQ = path.join(PASTA, 'atendimento.json');
const ARQ_MSGS = path.join(PASTA, 'mensagens.jsonl');

const PADRAO = {
  seq: { dia: '', n: 0 },
  tickets: {}, // chatId -> atendimento aberto
  encerrados: [], // histórico para os relatórios
  etiquetasContato: {}, // chatId -> ['Instalação', ...]
  notas: {}, // chatId -> [{ texto, em }]
  etiquetas: [
    { nome: 'Financeiro', cor: 'green' },
    { nome: 'Suporte', cor: 'blue' },
    { nome: 'Instalação', cor: 'purple' },
    { nome: 'Comercial', cor: 'teal' },
    { nome: 'Urgente', cor: 'red' },
  ],
  respostas: [
    { atalho: 'aguarde', texto: 'Só um momento, por favor, que já verifico para você. 🙏' },
    { atalho: 'pix', texto: 'Pode pagar pelo PIX copia e cola do boleto. Assim que pagar, me manda o comprovante por aqui. 😊' },
    { atalho: 'tecnico', texto: 'Vou encaminhar um técnico para verificar. Assim que tiver o horário da visita, te aviso por aqui.' },
    { atalho: 'obrigado', texto: 'Obrigado pelo contato! Qualquer coisa, é só chamar. 😊' },
  ],
  textoEncerramento: '✅ Atendimento finalizado. Protocolo: {protocolo}. Se precisar de algo mais, é só chamar! 😊',
  agendadas: [],
  // Quem atende no painel (nomes cadastrados no próprio painel; ficam só em dados/, nunca no GitHub)
  atendentes: [],
  assinar: false,
  nomesSgp: {},     // chatId -> nome do cliente no SGP (achado pela ficha)
  transcricoes: {}, // id da mensagem de áudio -> texto transcrito
  comprovantes: {}, // chatId -> comprovantes lidos e conferidos com as faturas
  chamadas: [],     // ligações recebidas pelo WhatsApp: { id, chatId, em, video, retornadaEm, retornadaPor }
};

function criarAtendimento({ aoMudar = () => {} } = {}) {
  let dados = JSON.parse(JSON.stringify(PADRAO));
  try {
    if (fs.existsSync(ARQ)) dados = { ...dados, ...JSON.parse(fs.readFileSync(ARQ, 'utf-8')) };
  } catch (e) {
    console.error(`[atendimento] não consegui ler ${ARQ}: ${e.message}`);
  }
  // Correção de notas da pesquisa feita à mão: dados/corrigir-notas.json = { "protocolo": nota }.
  // Aplica ao ligar o bot (com ele desligado nada sobrescreve) e apaga o arquivo.
  const ARQ_NOTAS = path.join(path.dirname(ARQ), 'corrigir-notas.json');
  try {
    if (fs.existsSync(ARQ_NOTAS)) {
      const fix = JSON.parse(fs.readFileSync(ARQ_NOTAS, 'utf-8'));
      let n = 0;
      for (const t of dados.encerrados || []) {
        const nota = fix[t.protocolo];
        if (nota >= 1 && nota <= 5) { t.nota = nota; if (/^[1-5]$/.test(String(t.comentario || '').trim())) delete t.comentario; n++; }
        else if (nota === 0 && t.nota) { delete t.nota; delete t.comentario; n++; } // 0 = não era nota: tira da pesquisa
      }
      fs.writeFileSync(ARQ, JSON.stringify(dados));
      fs.rmSync(ARQ_NOTAS, { force: true });
      console.log(`[atendimento] ${n} nota(s) de pesquisa corrigida(s)`);
    }
  } catch (e) { console.error(`[atendimento] não consegui corrigir as notas: ${e.message}`); }
  let timerSalvar = null;
  function salvar(evento) {
    clearTimeout(timerSalvar);
    timerSalvar = setTimeout(() => {
      try {
        fs.mkdirSync(PASTA, { recursive: true });
        fs.writeFileSync(`${ARQ}.tmp`, JSON.stringify(dados));
        fs.renameSync(`${ARQ}.tmp`, ARQ);
      } catch (e) { console.error(`[atendimento] erro ao salvar: ${e.message}`); }
    }, 300);
    if (evento) aoMudar(evento);
  }

  function protocolo() {
    const dia = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' }).replace(/-/g, '');
    if (dados.seq.dia !== dia) dados.seq = { dia, n: 0 };
    dados.seq.n++;
    return `${dia}${String(dados.seq.n).padStart(4, '0')}`;
  }

  // ---------- Fila ----------
  // Cliente passou para o atendente (pelo bot ou porque o atendente assumiu)
  // Etiqueta automática pelo caminho que o cliente fez no bot (só se a etiqueta existir)
  const sem = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const ETIQUETA_DA_CATEGORIA = { financeiro: ['financeiro'], suporte: ['suporte'], contratar: ['comercial', 'instalacao'], instalacao: ['instalacao', 'comercial'] };
  function etiquetarPelaCategoria(chatId, categoria) {
    const alvos = ETIQUETA_DA_CATEGORIA[categoria] || [];
    const etq = alvos.map((a) => dados.etiquetas.find((e) => sem(e.nome) === a)).find(Boolean);
    if (!etq) return;
    const atuais = dados.etiquetasContato[chatId] || [];
    if (!atuais.includes(etq.nome)) dados.etiquetasContato[chatId] = [...atuais, etq.nome];
  }
  function abrir(chatId, { motivo = '', nome = '', numero = '', categoria = '' } = {}) {
    if (dados.tickets[chatId]) return dados.tickets[chatId];
    const t = { protocolo: protocolo(), chatId, nome, numero, status: 'aguardando', motivo, categoria: categoria || undefined, abertoEm: Date.now(), primeiraRespostaEm: null, ultimaClienteEm: Date.now() };
    dados.tickets[chatId] = t;
    if (categoria) etiquetarPelaCategoria(chatId, categoria);
    salvar({ tipo: 'fila', chat: chatId, novo: true });
    return t;
  }
  // O atendente respondeu (celular, WhatsApp Web ou painel)
  const nomeAtendente = (n) => String(n || '').trim().slice(0, 40);
  function respondeu(chatId, info = {}) {
    const { atendente, ...resto } = info;
    const t = dados.tickets[chatId] || abrir(chatId, { motivo: 'atendente iniciou', ...resto });
    if (!t.primeiraRespostaEm) t.primeiraRespostaEm = Date.now();
    t.ultimaAtendenteEm = Date.now();
    if (nomeAtendente(atendente) && !t.atendente) t.atendente = nomeAtendente(atendente);
    if (t.status !== 'atendimento') t.status = 'atendimento';
    salvar({ tipo: 'fila', chat: chatId });
    return t;
  }
  function assumir(chatId, info = {}) {
    const { atendente, ...resto } = info;
    const t = dados.tickets[chatId] || abrir(chatId, { motivo: 'assumido no painel', ...resto });
    t.status = 'atendimento';
    if (nomeAtendente(atendente)) t.atendente = nomeAtendente(atendente); // quem clicou em Assumir fica com o atendimento
    salvar({ tipo: 'fila', chat: chatId });
    return t;
  }
  function clienteFalou(chatId) {
    const t = dados.tickets[chatId];
    if (t) { t.ultimaClienteEm = Date.now(); salvar({ tipo: 'fila', chat: chatId, cliente: true }); }
  }
  function encerrar(chatId, como = 'painel', atendente = '') {
    const t = dados.tickets[chatId];
    if (!t) return null;
    delete dados.tickets[chatId];
    const fim = { ...t, encerradoEm: Date.now(), como, atendente: t.atendente || nomeAtendente(atendente) || undefined, encerradoPor: nomeAtendente(atendente) || undefined, etiquetas: [...(dados.etiquetasContato[chatId] || [])] };
    dados.encerrados.push(fim);
    if (dados.encerrados.length > 20000) dados.encerrados = dados.encerrados.slice(-20000);
    salvar({ tipo: 'fila', chat: chatId });
    return fim;
  }
  const ticket = (chatId) => dados.tickets[chatId] || null;
  // Último atendimento encerrado dessa conversa (para o bot não mandar o menu no meio de uma conversa com o atendente)
  function ultimoEncerrado(chatId) {
    for (let i = dados.encerrados.length - 1; i >= 0; i--) if (dados.encerrados[i].chatId === chatId) return dados.encerrados[i];
    return null;
  }

  // ---------- Nome do SGP e transcrição dos áudios ----------
  function limitar(obj, max) {
    const chaves = Object.keys(obj);
    for (let i = 0; i < chaves.length - max; i++) delete obj[chaves[i]];
  }
  function lembrarNomeSgp(chatId, nome) {
    nome = String(nome || '').trim();
    if (!chatId || !nome || (dados.nomesSgp || {})[chatId] === nome) return;
    dados.nomesSgp = dados.nomesSgp || {};
    delete dados.nomesSgp[chatId];
    dados.nomesSgp[chatId] = nome.slice(0, 80);
    limitar(dados.nomesSgp, 5000);
    salvar();
  }
  function guardarTranscricao(msgId, texto) {
    if (!msgId || !texto) return;
    dados.transcricoes = dados.transcricoes || {};
    dados.transcricoes[msgId] = String(texto).slice(0, 4000);
    limitar(dados.transcricoes, 3000);
    salvar();
  }
  const fila = () => Object.values(dados.tickets).sort((a, b) => a.abertoEm - b.abertoEm);

  // ---------- Etiquetas e notas ----------
  function etiquetar(chatId, nomes) {
    dados.etiquetasContato[chatId] = [...new Set(nomes)].filter((n) => dados.etiquetas.some((e) => e.nome === n));
    if (!dados.etiquetasContato[chatId].length) delete dados.etiquetasContato[chatId];
    salvar({ tipo: 'contato', chat: chatId });
  }
  function anotar(chatId, texto, autor = '') {
    const nota = { texto: String(texto).slice(0, 2000), em: Date.now(), ...(nomeAtendente(autor) ? { autor: nomeAtendente(autor) } : {}) };
    (dados.notas[chatId] = dados.notas[chatId] || []).push(nota);
    salvar({ tipo: 'contato', chat: chatId });
    return nota;
  }
  function apagarNota(chatId, em) {
    dados.notas[chatId] = (dados.notas[chatId] || []).filter((n) => n.em !== Number(em));
    salvar({ tipo: 'contato', chat: chatId });
  }

  // ---------- Configuração (respostas rápidas, etiquetas, texto de encerramento) ----------
  function configurar({ respostas, etiquetas, textoEncerramento, atendentes, assinar }) {
    if (Array.isArray(atendentes)) dados.atendentes = [...new Set(atendentes.map(nomeAtendente).filter(Boolean))].slice(0, 30);
    if (typeof assinar === 'boolean') dados.assinar = assinar;
    if (Array.isArray(respostas)) {
      dados.respostas = respostas
        .map((r) => ({ atalho: String(r.atalho || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 30), texto: String(r.texto || '').slice(0, 2000) }))
        .filter((r) => r.atalho && r.texto);
    }
    if (Array.isArray(etiquetas)) {
      dados.etiquetas = etiquetas.map((e) => ({ nome: String(e.nome || '').trim().slice(0, 30), cor: String(e.cor || 'gray') })).filter((e) => e.nome);
    }
    if (typeof textoEncerramento === 'string') dados.textoEncerramento = textoEncerramento.slice(0, 1000);
    salvar({ tipo: 'config' });
  }

  // ---------- Mensagens agendadas ----------
  function agendar({ chatId, nome, texto, quando }) {
    const item = { id: `ag${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, chatId, nome: nome || '', texto: String(texto).slice(0, 4000), quando: Number(quando), status: 'pendente', criadoEm: Date.now() };
    dados.agendadas.push(item);
    salvar({ tipo: 'agendadas' });
    return item;
  }
  function cancelarAgendada(id) {
    dados.agendadas = dados.agendadas.filter((a) => !(a.id === id && a.status === 'pendente'));
    salvar({ tipo: 'agendadas' });
  }
  // Chamado a cada 30s: envia as que já passaram da hora
  async function processarAgendadas(enviar) {
    const agora = Date.now();
    for (const a of dados.agendadas.filter((x) => x.status === 'pendente' && x.quando <= agora)) {
      a.status = 'enviando';
      try {
        await enviar(a.chatId, a.texto);
        a.status = 'enviada';
        a.enviadaEm = Date.now();
      } catch (e) {
        a.status = 'erro';
        a.erro = e.message;
      }
      salvar({ tipo: 'agendadas', chat: a.chatId });
    }
    // Guarda só as dos últimos 30 dias
    const limite = agora - 30 * 86400000;
    dados.agendadas = dados.agendadas.filter((a) => a.status === 'pendente' || a.quando > limite);
  }

  // ---------- Histórico de mensagens (busca) ----------
  function registrarMensagem(chatId, { deMim, texto, tipo, hora, id }) {
    if (!chatId || chatId.endsWith('@g.us') || chatId.includes('broadcast')) return;
    const linha = JSON.stringify({ c: chatId, m: deMim ? 1 : 0, t: String(texto || '').slice(0, 2000), y: tipo || 'chat', h: hora || Math.floor(Date.now() / 1000), i: id || '' });
    fs.mkdirSync(PASTA, { recursive: true });
    fs.appendFile(ARQ_MSGS, `${linha}\n`, () => {});
  }
  function buscar(termo, limite = 80) {
    const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const q = norm(termo).trim();
    if (q.length < 2) return [];
    let texto = '';
    try { texto = fs.readFileSync(ARQ_MSGS, 'utf-8'); } catch { return []; }
    const achados = [];
    const linhas = texto.split('\n');
    for (let i = linhas.length - 1; i >= 0 && achados.length < limite; i--) {
      if (!linhas[i]) continue;
      if (!norm(linhas[i]).includes(q)) continue;
      try {
        const m = JSON.parse(linhas[i]);
        if (norm(m.t).includes(q)) achados.push({ chatId: m.c, deMim: !!m.m, texto: m.t, hora: m.h });
      } catch {}
    }
    return achados;
  }

  // ---------- Relatórios ----------
  // Avaliações com os tempos do atendimento (para a análise do que melhorar)
  function avaliacoesDetalhadas(dias = 30, atendente = '') {
    const desde = Date.now() - dias * 86400000;
    return dados.encerrados
      .filter((t) => t.nota && t.atendente && t.encerradoEm >= desde && (!atendente || t.atendente === atendente))
      .map((t) => ({
        nota: t.nota, comentario: t.comentario || '', atendente: t.atendente, categoria: t.categoria || '', motivo: t.motivo || '',
        esperaMin: t.primeiraRespostaEm ? Math.round((t.primeiraRespostaEm - t.abertoEm) / 60000) : null,
        duracaoMin: Math.round((t.encerradoEm - t.abertoEm) / 60000), abertoEm: t.abertoEm,
      }));
  }

  function relatorio(dias = 7, atendente = '') {
    const fuso = { timeZone: 'America/Fortaleza' };
    const diaDe = (ms) => new Date(ms).toLocaleDateString('sv-SE', fuso);
    const desde = Date.now() - dias * 86400000;
    const todosPeriodo = dados.encerrados.filter((t) => t.encerradoEm >= desde);
    const atendentesPeriodo = [...new Set(todosPeriodo.map((t) => t.atendente).filter(Boolean))].sort();
    const lista = atendente ? todosPeriodo.filter((t) => (atendente === '-' ? !t.atendente : t.atendente === atendente)) : todosPeriodo;
    const media = (vals) => (vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length / 60000) : null);
    const porDia = {};
    for (let i = dias - 1; i >= 0; i--) porDia[diaDe(Date.now() - i * 86400000)] = { atendimentos: 0, primeira: [], total: [] };
    for (const t of lista) {
      const d = porDia[diaDe(t.abertoEm)] || porDia[diaDe(t.encerradoEm)];
      if (!d) continue;
      d.atendimentos++;
      if (t.primeiraRespostaEm) d.primeira.push(t.primeiraRespostaEm - t.abertoEm);
      d.total.push(t.encerradoEm - t.abertoEm);
    }
    const porEtiqueta = {};
    for (const t of lista) for (const e of t.etiquetas || []) porEtiqueta[e] = (porEtiqueta[e] || 0) + 1;
    const porAtendente = {};
    for (const t of lista) { const a = t.atendente || 'Sem atendente definido'; porAtendente[a] = (porAtendente[a] || 0) + 1; }
    const porMotivo = {};
    for (const t of lista) { const m = t.motivo || 'outro'; porMotivo[m] = (porMotivo[m] || 0) + 1; }
    const primeiras = lista.filter((t) => t.primeiraRespostaEm).map((t) => t.primeiraRespostaEm - t.abertoEm);
    // Satisfação (pesquisa de 1 a 5 depois do atendimento)
    // Só conta nota de atendimento feito por um atendente (nunca nota do bot)
    const avaliados = lista.filter((t) => t.nota && t.atendente);
    const mediaNota = (ts) => (ts.length ? Math.round((ts.reduce((a, t) => a + t.nota, 0) / ts.length) * 10) / 10 : null);
    const notaPorAtendente = {};
    for (const t of avaliados) { const a = t.atendente || 'Sem atendente definido'; (notaPorAtendente[a] = notaPorAtendente[a] || []).push(t); }
    // Nota de cada atendente semana a semana (últimas 8 semanas, independe do período escolhido)
    const SEM = 7 * 86400000, agora = Date.now();
    const semanas = [...Array(8)].map((_, i) => { const fim = agora - i * SEM; return { de: fim - SEM, ate: fim }; }).reverse();
    const evol = {};
    for (const t of dados.encerrados) {
      if (!t.nota || !t.atendente) continue;
      const em = t.avaliadoEm || t.encerradoEm;
      const i = semanas.findIndex((w) => em > w.de && em <= w.ate);
      if (i < 0) continue;
      const a = (evol[t.atendente] = evol[t.atendente] || semanas.map(() => []));
      a[i].push(t.nota);
    }
    const evolucao = {
      semanas: semanas.map((w) => w.de),
      atendentes: Object.entries(evol).map(([nome, ws]) => ({ nome, medias: ws.map((v) => (v.length ? Math.round((v.reduce((x, y) => x + y, 0) / v.length) * 10) / 10 : null)), qtd: ws.map((v) => v.length) })).sort((a, b) => a.nome.localeCompare(b.nome)),
    };
    return {
      evolucao,
      satisfacao: {
        media: mediaNota(avaliados), respostas: avaliados.length,
        notas: [1, 2, 3, 4, 5].map((n) => avaliados.filter((t) => t.nota === n).length),
        porAtendente: Object.entries(notaPorAtendente).map(([nome, ts]) => ({ nome, media: mediaNota(ts), respostas: ts.length })).sort((a, b) => b.media - a.media),
        comentarios: avaliados.filter((t) => t.comentario).slice(-30).reverse().map((t) => ({ nota: t.nota, comentario: t.comentario, nome: t.nome || (dados.nomesSgp || {})[t.chatId] || '', atendente: t.atendente || '', em: t.avaliadoEm, chatId: t.chatId })),
        // Todas as avaliações do período (mais recentes primeiro), para abrir a conversa de quem avaliou
        avaliacoes: avaliados.slice(-300).reverse().map((t) => ({ nota: t.nota, comentario: t.comentario || '', nome: t.nome || (dados.nomesSgp || {})[t.chatId] || '', numero: t.numero || '', atendente: t.atendente || '', em: t.avaliadoEm || t.encerradoEm, chatId: t.chatId, protocolo: t.protocolo, motivo: t.motivo || '' })),
      },
      dias,
      total: lista.length,
      semResposta: lista.filter((t) => !t.primeiraRespostaEm).length,
      mediaPrimeiraMin: media(primeiras),
      mediaTotalMin: media(lista.map((t) => t.encerradoEm - t.abertoEm)),
      porDia: Object.entries(porDia).map(([dia, d]) => ({ dia, atendimentos: d.atendimentos, primeiraMin: media(d.primeira), totalMin: media(d.total) })),
      porEtiqueta: Object.entries(porEtiqueta).sort((a, b) => b[1] - a[1]).map(([nome, n]) => ({ nome, n })),
      porAtendente: Object.entries(porAtendente).sort((a, b) => b[1] - a[1]).map(([nome, n]) => ({ nome, n })),
      porMotivo: Object.entries(porMotivo).sort((a, b) => b[1] - a[1]).map(([nome, n]) => ({ nome, n })),
      abertosAgora: Object.keys(dados.tickets).length,
      atendentes: atendentesPeriodo,
      // Lista dos atendimentos encerrados (mais recentes primeiro)
      atendimentos: lista.slice(-500).reverse().map((t) => ({
        protocolo: t.protocolo, chatId: t.chatId, nome: t.nome || (dados.nomesSgp || {})[t.chatId] || '', numero: t.numero || '',
        atendente: t.atendente || '', motivo: t.motivo || '', como: t.como || '', etiquetas: t.etiquetas || [],
        abertoEm: t.abertoEm, primeiraRespostaEm: t.primeiraRespostaEm, encerradoEm: t.encerradoEm, nota: t.nota || null,
      })),
    };
  }

  // ---------- Comprovantes conferidos ----------
  function registrarComprovante(chatId, r) {
    dados.comprovantes = dados.comprovantes || {};
    const lista = (dados.comprovantes[chatId] = (dados.comprovantes[chatId] || []).filter((c) => c.msgId !== r.msgId));
    lista.push({ ...r, em: Date.now() });
    if (lista.length > 10) lista.splice(0, lista.length - 10);
    limitar(dados.comprovantes, 3000);
    salvar({ tipo: 'comprovante', chat: chatId, status: r.status });
  }
  const comprovantesDe = (chatId) => ((dados.comprovantes || {})[chatId] || []);

  // ---------- Pesquisa de satisfação ----------
  // A nota vai para o último atendimento encerrado dessa conversa (até 24h depois)
  function avaliar(chatId, { nota, comentario }) {
    const t = ultimoEncerrado(chatId);
    if (!t || Date.now() - t.encerradoEm > 24 * 3600000) return null;
    if (nota) { t.nota = nota; t.avaliadoEm = Date.now(); }
    if (comentario) t.comentario = comentario;
    salvar({ tipo: 'avaliacao', chat: chatId, nota: t.nota, comentario: Boolean(comentario) });
    return t;
  }

  // ---------- Ligações (histórico) ----------
  function registrarChamada({ id, chatId, em, video }) {
    if (!chatId || (id && dados.chamadas.some((c) => c.id === id))) return;
    dados.chamadas.push({ id: id || `${chatId}-${em}`, chatId, em: em || Date.now(), video: Boolean(video) });
    if (dados.chamadas.length > 3000) dados.chamadas.splice(0, dados.chamadas.length - 3000);
    salvar('chamada');
  }
  // Atendente ligou de volta (pelo botão do painel) ou respondeu a conversa depois da ligação
  function retornarChamadas(chatId, quem) {
    let mudou = false;
    for (const c of dados.chamadas) if (c.chatId === chatId && !c.retornadaEm) { c.retornadaEm = Date.now(); c.retornadaPor = quem || ''; mudou = true; }
    if (mudou) salvar('chamada');
  }
  const chamadas = (dias = 30) => dados.chamadas.filter((c) => c.em >= Date.now() - dias * 86400000).slice().reverse();
  const chamadasDe = (chatId) => dados.chamadas.filter((c) => c.chatId === chatId).slice(-20).reverse();

  return {
    registrarChamada, retornarChamadas, chamadas, chamadasDe, avaliar, avaliacoesDetalhadas, registrarComprovante, comprovantesDe,
    abrir, respondeu, assumir, clienteFalou, encerrar, ticket, ultimoEncerrado, fila,
    etiquetar, anotar, apagarNota, configurar, agendar, cancelarAgendada, processarAgendadas,
    registrarMensagem, buscar, relatorio,
    etiquetasDe: (chatId) => dados.etiquetasContato[chatId] || [],
    notasDe: (chatId) => dados.notas[chatId] || [],
    etiquetas: () => dados.etiquetas,
    respostas: () => dados.respostas,
    textoEncerramento: () => dados.textoEncerramento,
    lembrarNomeSgp, guardarTranscricao,
    nomeSgp: (chatId) => (dados.nomesSgp || {})[chatId] || '',
    // Últimos atendimentos encerrados desse cliente (para a ficha do painel)
    historico: (chatId, n = 6) => dados.encerrados.filter((t) => t.chatId === chatId).slice(-n).reverse()
      .map((t) => ({ protocolo: t.protocolo, encerradoEm: t.encerradoEm, atendente: t.atendente || '', motivo: t.motivo || '', nota: t.nota || null })),
    transcricao: (msgId) => (dados.transcricoes || {})[msgId] || '',
    atendentes: () => dados.atendentes || [],
    assinar: () => !!dados.assinar,
    agendadas: () => [...dados.agendadas].sort((a, b) => a.quando - b.quando),
    todasEtiquetasContato: () => dados.etiquetasContato,
  };
}

module.exports = { criarAtendimento };
