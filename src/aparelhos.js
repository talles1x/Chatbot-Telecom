// Liberação de aparelhos: com a opção ligada, cada celular ou computador que abre o painel pela rede fica
// "aguardando liberação" até um administrador liberar (Configurações › Acesso remoto › Aparelhos).
// Funciona como uma liberação por MAC, mas de um jeito que dá certo no iPhone (que troca o MAC por rede e
// não deixa o navegador ler o MAC): o aparelho recebe uma chave secreta só dele, guardada num cookie protegido.
// O computador do bot sempre entra. Tudo fica em dados/aparelhos.json (só no computador do bot).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ARQ = path.join(__dirname, '..', 'dados', 'aparelhos.json');
const COOKIE = 'painel_aparelho';
const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

function criarAparelhos(registrar = () => {}) {
  let dados = { ativo: false, aparelhos: {} };
  try { dados = { ...dados, ...JSON.parse(fs.readFileSync(ARQ, 'utf-8')) }; } catch {}
  let espera = null;
  const salvar = (agora = false) => {
    const fazer = () => { try { fs.mkdirSync(path.dirname(ARQ), { recursive: true }); fs.writeFileSync(ARQ, JSON.stringify(dados, null, 2)); } catch (e) { registrar(`[aparelhos] não salvou: ${e.message}`); } };
    clearTimeout(espera);
    if (agora) fazer(); else espera = setTimeout(fazer, 3000);
  };

  // "iPhone · Safari", "Android · Chrome", "Windows · Edge"...
  function descrever(ua = '') {
    const so = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Aparelho';
    const nav = /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
    return nav ? `${so} · ${nav}` : so;
  }
  const chaveDe = (req) => (String(req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).find(([k]) => k === COOKIE) || [])[1] || '';
  const novaChave = () => crypto.randomBytes(32).toString('base64url');
  const cookie = (valor, https) => `${COOKIE}=${valor}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${5 * 365 * 86400}${https ? '; Secure' : ''}`;
  const codigo = (h) => h.slice(0, 6).toUpperCase();

  // Confere o aparelho do pedido. Devolve { ok, id, novo, setCookie, aparelho }
  function conferir(req, { ip, eu, https }) {
    let chave = chaveDe(req);
    let setCookie = '';
    if (!/^[\w-]{20,64}$/.test(chave)) { chave = novaChave(); setCookie = cookie(chave, https); }
    const id = hash(chave);
    let a = dados.aparelhos[id];
    if (!a) {
      a = dados.aparelhos[id] = { status: 'pendente', nome: descrever(req.headers['user-agent']), ua: String(req.headers['user-agent'] || '').slice(0, 200), primeiroEm: Date.now(), ultimoEm: Date.now(), ip, usuario: eu || '' };
      if (dados.ativo) registrar(`[aparelhos] aparelho novo aguardando liberação: ${a.nome} (código ${codigo(id)}, IP ${ip})`);
      salvar(true);
    } else {
      // Atualiza "último acesso" no máximo a cada minuto
      if (Date.now() - (a.ultimoEm || 0) > 60000 || (eu && a.usuario !== eu) || a.ip !== ip) { a.ultimoEm = Date.now(); a.ip = ip; if (eu) a.usuario = eu; salvar(); }
    }
    return { ok: !dados.ativo || a.status === 'liberado', id, setCookie, aparelho: a, codigo: codigo(id) };
  }

  function lista() {
    return Object.entries(dados.aparelhos)
      .map(([id, a]) => ({ id, codigo: codigo(id), ...a, ua: undefined }))
      .sort((x, y) => (x.status === 'pendente') - (y.status === 'pendente') || 0)
      .sort((x, y) => (y.status === 'pendente') - (x.status === 'pendente') || (y.ultimoEm || 0) - (x.ultimoEm || 0));
  }
  function definirAtivo(ativo, idAtual, quem) {
    dados.ativo = Boolean(ativo);
    // Quem ligou pela rede não fica trancado do lado de fora: o aparelho dele já entra liberado
    if (dados.ativo && idAtual && dados.aparelhos[idAtual]) Object.assign(dados.aparelhos[idAtual], { status: 'liberado', liberadoPor: quem || '', liberadoEm: Date.now() });
    salvar(true);
    registrar(`[aparelhos] liberação de aparelhos ${dados.ativo ? 'LIGADA' : 'desligada'}${quem ? ` por ${quem}` : ''}`);
  }
  function mudar(id, acao, { nome, quem } = {}) {
    const a = dados.aparelhos[id];
    if (!a) throw new Error('aparelho não encontrado');
    if (acao === 'liberar') Object.assign(a, { status: 'liberado', liberadoPor: quem || '', liberadoEm: Date.now() });
    else if (acao === 'bloquear') Object.assign(a, { status: 'bloqueado', bloqueadoPor: quem || '', bloqueadoEm: Date.now() });
    else if (acao === 'remover') delete dados.aparelhos[id];
    else if (acao === 'renomear') a.nome = String(nome || '').trim().slice(0, 40) || a.nome;
    else throw new Error('ação inválida');
    salvar(true);
    registrar(`[aparelhos] ${quem || 'computador do bot'}: ${acao} ${a.nome} (código ${codigo(id)})`);
  }
  // Apaga pendentes antigos (30 dias) para a lista não crescer
  setInterval(() => {
    const corte = Date.now() - 30 * 86400000;
    let mudou = false;
    for (const [id, a] of Object.entries(dados.aparelhos)) if (a.status === 'pendente' && (a.ultimoEm || 0) < corte) { delete dados.aparelhos[id]; mudou = true; }
    if (mudou) salvar();
  }, 6 * 3600000).unref();

  return { conferir, lista, definirAtivo, mudar, ativo: () => dados.ativo };
}

module.exports = { criarAparelhos };
