// Detecta queda em massa: vários clientes da mesma região dizendo que estão sem internet em poucos minutos.
// Fica só na memória (some quando o bot reinicia) e não guarda nome nem número, só a região (bairro - cidade).
const JANELA_MS = Number(process.env.QUEDA_JANELA_MIN || 20) * 60000;
const MINIMO = Number(process.env.QUEDA_MINIMO || 4);
const relatos = []; // { em, chatId, regiao, offline }
const avisados = new Map(); // regiao -> desde
let aoDetectar = () => {};

function limpar(agora = Date.now()) {
  while (relatos.length && agora - relatos[0].em > JANELA_MS) relatos.shift();
  for (const [r, desde] of avisados) if (!relatos.some((x) => x.regiao === r) && agora - desde > JANELA_MS) avisados.delete(r);
}

// Regiões com queda agora: [{ regiao, clientes, offline, desde }]
function ativas() {
  limpar();
  const por = new Map();
  for (const x of relatos) {
    const g = por.get(x.regiao) || { regiao: x.regiao, chats: new Set(), offline: 0, desde: x.em };
    if (!g.chats.has(x.chatId)) { g.chats.add(x.chatId); if (x.offline) g.offline++; }
    por.set(x.regiao, g);
  }
  return [...por.values()].filter((g) => g.chats.size >= MINIMO).map((g) => ({ regiao: g.regiao, clientes: g.chats.size, offline: g.offline, desde: g.desde }));
}

function registrar({ chatId, regiao, offline = null }) {
  if (!regiao || offline === true) return null; // online no SGP = problema dentro de casa, não conta
  regiao = String(regiao).trim();
  if (!relatos.some((x) => x.chatId === chatId && x.regiao === regiao)) relatos.push({ em: Date.now(), chatId, regiao, offline: offline === false });
  const q = ativas().find((g) => g.regiao === regiao) || null;
  if (q && !avisados.has(regiao)) { avisados.set(regiao, Date.now()); try { aoDetectar(q); } catch {} }
  return q;
}

const naRegiao = (regiao) => ativas().find((g) => g.regiao === String(regiao || '').trim()) || null;

// ----- Aviso geral (ligado à mão no painel): mensagem para quem reclamar que a internet caiu -----
const fs = require('fs');
const path = require('path');
const ARQ_AVISO = path.join(__dirname, '..', 'dados', 'aviso-geral.json');
const MSG_PADRAO = '⚠️ Estamos com uma *instabilidade geral* na rede e nossa equipe técnica *já está trabalhando* para normalizar o quanto antes. Pedimos desculpas pelo transtorno! 🙏';
let aviso = null;
try { aviso = JSON.parse(fs.readFileSync(ARQ_AVISO, 'utf-8')); } catch { aviso = null; }
const jaAvisou = new Set();
function avisoGeral() {
  if (aviso && aviso.ativo && aviso.ate && Date.now() > aviso.ate) definirAviso({ ativo: false }, 'tempo acabou');
  return aviso && aviso.ativo ? aviso : null;
}
function definirAviso({ ativo, mensagem, horas, por }) {
  aviso = ativo
    ? { ativo: true, id: Date.now(), mensagem: String(mensagem || '').trim().slice(0, 1000) || MSG_PADRAO, desde: Date.now(), ate: Number(horas) > 0 ? Date.now() + Number(horas) * 3600000 : null, por: por || '', enviados: 0 }
    : { ...(aviso || {}), ativo: false, desligadoEm: Date.now() };
  try { fs.mkdirSync(path.dirname(ARQ_AVISO), { recursive: true }); fs.writeFileSync(ARQ_AVISO, JSON.stringify(aviso, null, 2)); } catch {}
  return aviso;
}
// Fala de internet caída/sem sinal
const RECLAMA = /\b(caiu|cai(u|ndo) a (net|internet)|sem (internet|net|sinal|conexao)|(internet|net|wi-?fi) (caiu|parou|nao (funciona|pega|conecta|ta|esta))|nao (tem|to com|estou com) (internet|net)|parou de funcionar|ta off|esta off|luz vermelha|los vermelh)/;
// Mensagem a mandar para essa conversa agora (uma vez por aviso), ou null
function mensagemDoAviso(chatId, textoNormalizado, forcar = false) {
  const a = avisoGeral();
  if (!a) return null;
  if (!forcar && !RECLAMA.test(textoNormalizado || '')) return null;
  const k = `${a.id}:${chatId}`;
  if (jaAvisou.has(k)) return null;
  jaAvisou.add(k);
  a.enviados = (a.enviados || 0) + 1;
  try { fs.writeFileSync(ARQ_AVISO, JSON.stringify(a, null, 2)); } catch {}
  return a.mensagem;
}

// Deixa o texto do aviso claro para o cliente. Com ANTHROPIC_API_KEY usa a IA; sem ela, organiza aqui mesmo
// (corrige português, maiúsculas e monta a mensagem com o problema, a equipe trabalhando e o pedido de desculpas).
async function melhorarAviso(texto, empresa = '') {
  const bruto = String(texto || '').trim().slice(0, 1200);
  if (!bruto) throw new Error('escreva o que está acontecendo');
  const chave = process.env.ANTHROPIC_API_KEY;
  if (chave) {
    const prompt = `Você escreve avisos de WhatsApp para clientes de um provedor de internet${empresa ? ` (${empresa})` : ''}.
A equipe escreveu este rascunho sobre um problema que está afetando vários clientes:
«${bruto}»

Reescreva como uma mensagem curta e clara para o cliente: diga o que está acontecendo, quem é afetado (se o rascunho disser), que a equipe já está resolvendo e a previsão (só se o rascunho tiver). Peça desculpas.
Regras: português do Brasil simples, tom educado e humano, no máximo 4 frases, use *negrito* do WhatsApp em 1 ou 2 trechos importantes e no máximo 2 emojis. Não invente prazos, causas, regiões nem números que não estão no rascunho. Responda só com a mensagem, sem aspas.`;
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': chave, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: process.env.ANALISE_MODELO || 'claude-sonnet-5-5', max_tokens: 400, messages: [{ role: 'user', content: prompt }] }),
      signal: AbortSignal.timeout(30000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j.error && j.error.message) || `a IA respondeu com erro ${r.status}`);
    const out = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
    if (out) return { texto: out, ia: true };
  }
  let t = bruto;
  try { t = require('./corretor').corrigir(t); } catch {}
  t = t.replace(/\s+/g, ' ').replace(/^./, (x) => x.toUpperCase());
  if (!/[.!?]$/.test(t)) t += '.';
  const temEquipe = /equipe|t[eé]cnic|trabalhando|resolv|reparo/i.test(t);
  const temDesculpa = /desculp|transtorno|compreens/i.test(t);
  return { texto: `⚠️ *Aviso importante*\n\n${t}${temEquipe ? '' : '\n\nNossa equipe técnica *já está trabalhando* para resolver o quanto antes.'}${temDesculpa ? '' : ' Pedimos desculpas pelo transtorno! 🙏'}`, ia: false };
}

module.exports = { melhorarAviso, avisoGeral, definirAviso, mensagemDoAviso, MSG_PADRAO, registrar, ativas, naRegiao, aoDetectarQueda: (fn) => { aoDetectar = fn; }, MINIMO, JANELA_MS };
