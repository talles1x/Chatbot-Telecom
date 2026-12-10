// Copyright (c) 2026 Talles Oliveira (github.com/talles1x)
// Licença MIT: pode usar e modificar, mantendo este aviso de autoria. Veja o arquivo LICENSE.
// Login do painel: cada atendente com a própria senha. Enquanto ninguém tiver senha, o painel abre direto
// (como antes). As senhas ficam só em dados/acessos.json, embaralhadas (scrypt), nunca em texto puro.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ARQ = path.join(__dirname, '..', 'dados', 'acessos.json');
const DURACAO_SESSAO = 12 * 3600000; // um turno de trabalho
const INATIVIDADE = 2 * 3600000; // sem usar o painel por 2h: pede login de novo

const chave = (nome) => String(nome || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

function criarLogin({ senhaForte = () => false } = {}) {
  let dados = { usuarios: {}, sessoes: {}, papeis: {} };
  try { if (fs.existsSync(ARQ)) dados = { ...dados, ...JSON.parse(fs.readFileSync(ARQ, 'utf-8')) }; } catch {}
  const salvar = () => {
    try {
      fs.mkdirSync(path.dirname(ARQ), { recursive: true });
      fs.writeFileSync(`${ARQ}.tmp`, JSON.stringify(dados));
      fs.renameSync(`${ARQ}.tmp`, ARQ);
    } catch (e) { console.error(`[login] erro ao salvar: ${e.message}`); }
  };
  const embaralhar = (senha, sal) => crypto.scryptSync(String(senha), sal, 64).toString('hex');

  const ativo = () => Object.keys(dados.usuarios).length > 0;
  const comSenha = () => Object.values(dados.usuarios).map((u) => u.nome);

  function definirSenha(nome, senha) {
    const k = chave(nome);
    if (!k) throw new Error('escolha o atendente');
    if (!senha) {
      delete dados.usuarios[k];
      for (const [t, s] of Object.entries(dados.sessoes)) if (chave(s.nome) === k) delete dados.sessoes[t];
    } else {
      if (String(senha).length < 6) throw new Error('a senha precisa ter pelo menos 6 caracteres');
      // Painel aberto na rede: senha mais forte (8+ caracteres, com letras e números)
      if (senhaForte() && !(String(senha).length >= 8 && /[a-z]/i.test(senha) && /\d/.test(senha))) throw new Error('com o painel na rede, a senha precisa ter 8 caracteres ou mais, com letras e números');
      // Trocou a senha: derruba as sessões abertas dessa pessoa
      for (const [t, s] of Object.entries(dados.sessoes)) if (chave(s.nome) === k) delete dados.sessoes[t];
      const sal = crypto.randomBytes(16).toString('hex');
      dados.usuarios[k] = { nome: String(nome).trim().slice(0, 40), sal, hash: embaralhar(senha, sal), em: Date.now() };
    }
    salvar();
  }

  // Tentativas erradas: 5 em 10 minutos pelo mesmo IP, ou 10 no mesmo usuário (de qualquer IP), espera
  const erros = new Map();
  const errosUsuario = new Map();
  function entrar(nome, senha, ip = '') {
    const agora = Date.now();
    const e = (erros.get(ip) || []).filter((t) => agora - t < 10 * 60000);
    const k = chave(nome);
    const eu = (errosUsuario.get(k) || []).filter((t) => agora - t < 15 * 60000);
    if (e.length >= 5 || eu.length >= 10) return { erro: 'Muitas tentativas. Espere alguns minutos e tente de novo.', bloqueado: true };
    const u = dados.usuarios[k];
    // Mesmo com usuário que não existe, faz a conta (a resposta demora igual, não entrega quem existe)
    const calculado = Buffer.from(embaralhar(senha || '', u ? u.sal : 'x'.repeat(32)), 'hex');
    const certo = u && crypto.timingSafeEqual(Buffer.from(u.hash, 'hex'), calculado);
    if (!certo) { erros.set(ip, [...e, agora]); errosUsuario.set(k, [...eu, agora]); return { erro: 'Usuário ou senha incorretos.', tentativas: e.length + 1 }; }
    erros.delete(ip);
    errosUsuario.delete(k);
    const token = crypto.randomBytes(32).toString('hex');
    for (const [t, s] of Object.entries(dados.sessoes)) if (s.ate < agora) delete dados.sessoes[t];
    dados.sessoes[hashToken(token)] = { nome: u.nome, ate: agora + DURACAO_SESSAO, ip, uso: agora };
    salvar();
    return { token, nome: u.nome, duracao: DURACAO_SESSAO };
  }

  // Sessão só vale no mesmo IP em que foi feito o login (cookie copiado para outro PC não entra)
  // e cai depois de 2h sem uso
  let gravarUso = null;
  function quem(token, ip = '') {
    if (!token) return null;
    const s = dados.sessoes[hashToken(token)];
    const agora = Date.now();
    if (!s || s.ate < agora || !dados.usuarios[chave(s.nome)]) return null;
    if (s.ip && ip && s.ip !== ip) return null;
    if (s.uso && agora - s.uso > INATIVIDADE) { delete dados.sessoes[hashToken(token)]; salvar(); return null; }
    if (agora - (s.uso || 0) > 60000) { s.uso = agora; clearTimeout(gravarUso); gravarUso = setTimeout(salvar, 5000); }
    return dados.usuarios[chave(s.nome)].nome;
  }

  function sair(token) {
    if (!token) return;
    delete dados.sessoes[hashToken(token)];
    salvar();
  }

  // Papel de cada pessoa: "admin" (mexe em tudo no painel) ou "atendente" (atende e passa conversas)
  const papeis = () => dados.papeis || (dados.papeis = {});
  const temAdmin = () => Object.values(papeis()).includes('admin');
  const papel = (nome) => papeis()[chave(nome)] || (temAdmin() ? 'atendente' : '');
  function definirPapel(nome, p) {
    const k = chave(nome);
    if (!k) throw new Error('escolha o atendente');
    if (!['admin', 'atendente'].includes(p)) throw new Error('papel inválido');
    papeis()[k] = p;
    salvar();
  }
  const listaPapeis = () => ({ ...papeis() });

  return { ativo, comSenha, definirSenha, entrar, quem, sair, papel, temAdmin, definirPapel, listaPapeis, chave };
}

module.exports = { criarLogin };
