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

module.exports = { registrar, ativas, naRegiao, aoDetectarQueda: (fn) => { aoDetectar = fn; }, MINIMO, JANELA_MS };
