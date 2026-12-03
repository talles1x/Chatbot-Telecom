// Copyright (c) 2026 Talles Oliveira (github.com/talles1x)
// Licença MIT: pode usar e modificar, mantendo este aviso de autoria. Veja o arquivo LICENSE.
// Login do painel: cada atendente com a própria senha. Enquanto ninguém tiver senha, o painel abre direto
// (como antes). As senhas ficam só em dados/acessos.json, embaralhadas (scrypt), nunca em texto puro.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ARQ = path.join(__dirname, '..', 'dados', 'acessos.json');
const DURACAO_SESSAO = 12 * 3600000; // um turno de trabalho

const chave = (nome) => String(nome || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

function criarLogin() {
  let dados = { usuarios: {}, sessoes: {} };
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
      const sal = crypto.randomBytes(16).toString('hex');
      dados.usuarios[k] = { nome: String(nome).trim().slice(0, 40), sal, hash: embaralhar(senha, sal), em: Date.now() };
    }
    salvar();
  }

  // Tentativas erradas: depois de 5 em 10 minutos, espera
  const erros = new Map();
  function entrar(nome, senha, ip = '') {
    const agora = Date.now();
    const e = (erros.get(ip) || []).filter((t) => agora - t < 10 * 60000);
    if (e.length >= 5) return { erro: 'Muitas tentativas. Espere alguns minutos e tente de novo.' };
    const u = dados.usuarios[chave(nome)];
    const certo = u && crypto.timingSafeEqual(Buffer.from(u.hash, 'hex'), Buffer.from(embaralhar(senha || '', u.sal), 'hex'));
    if (!certo) { erros.set(ip, [...e, agora]); return { erro: 'Usuário ou senha incorretos.' }; }
    erros.delete(ip);
    const token = crypto.randomBytes(32).toString('hex');
    for (const [t, s] of Object.entries(dados.sessoes)) if (s.ate < agora) delete dados.sessoes[t];
    dados.sessoes[hashToken(token)] = { nome: u.nome, ate: agora + DURACAO_SESSAO };
    salvar();
    return { token, nome: u.nome, duracao: DURACAO_SESSAO };
  }

  function quem(token) {
    if (!token) return null;
    const s = dados.sessoes[hashToken(token)];
    if (!s || s.ate < Date.now() || !dados.usuarios[chave(s.nome)]) return null;
    return dados.usuarios[chave(s.nome)].nome;
  }

  function sair(token) {
    if (!token) return;
    delete dados.sessoes[hashToken(token)];
    salvar();
  }

  return { ativo, comSenha, definirSenha, entrar, quem, sair };
}

module.exports = { criarLogin };
