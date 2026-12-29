// IA local (Ollama, no próprio computador do bot): sem internet e sem custo por uso.
// Só roda quando alguém pede (botão no painel) ou quando o bot não entendeu o cliente no menu.
// Uma pergunta por vez (fila), para não pesar no computador. Se o Ollama não estiver ligado, tudo segue sem IA.
const URL_OLLAMA = (process.env.IA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const MODELO = process.env.IA_MODELO || 'qwen2.5:1.5b';
const DESLIGADA = process.env.IA_LOCAL === 'false';

let status = { em: 0, ok: false, motivo: 'ainda não verificado' };
async function disponivel() {
  if (DESLIGADA) return { ok: false, motivo: 'desligada no .env (IA_LOCAL=false)' };
  if (Date.now() - status.em < 60000) return status;
  try {
    const r = await fetch(`${URL_OLLAMA}/api/tags`, { signal: AbortSignal.timeout(2500) });
    const j = await r.json();
    const tem = (j.models || []).some((m) => m.name === MODELO || m.name === `${MODELO}:latest` || m.model === MODELO);
    status = { em: Date.now(), ok: tem, modelo: MODELO, motivo: tem ? '' : `o modelo ${MODELO} não está baixado (rode: ollama pull ${MODELO})` };
  } catch {
    status = { em: Date.now(), ok: false, modelo: MODELO, motivo: 'o Ollama não está instalado ou não está aberto neste computador' };
  }
  return status;
}

// Fila: uma geração por vez
let fila = Promise.resolve();
function gerar(prompt, { max = 300, temperatura = 0.3, timeout = 60000, formato } = {}) {
  const tarefa = fila.then(async () => {
    const r = await fetch(`${URL_OLLAMA}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODELO, prompt, stream: false, keep_alive: '10m', format: formato, options: { temperature: temperatura, num_predict: max, num_ctx: 4096 } }),
      signal: AbortSignal.timeout(timeout),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `a IA local respondeu com erro ${r.status}`);
    return String(j.response || '').trim();
  });
  fila = tarefa.catch(() => {});
  return tarefa;
}

// Tira dados pessoais antes de mandar para a IA (mesmo sendo local, não precisa deles)
const limpar = (t) => String(t || '')
  .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[CPF]')
  .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, '[CNPJ]')
  .replace(/000201\S{20,}/g, '[PIX]')
  .replace(/\b\d{40,}\b/g, '[código]');

function textoDaConversa(msgs, limite = 25) {
  return msgs.filter((m) => m.corpo && !m.apagada).slice(-limite)
    .map((m) => `${m.deMim ? 'Atendente/Bot' : 'Cliente'}: ${limpar(m.corpo).replace(/\s+/g, ' ').slice(0, 400)}`).join('\n');
}

async function descricaoOcorrencia(msgs, { empresa = '', endereco = '' } = {}) {
  const conversa = textoDaConversa(msgs, 30);
  if (!conversa) throw new Error('a conversa está vazia');
  const prompt = `Você ajuda a equipe de um provedor de internet por fibra${empresa ? ` (${empresa})` : ''} a abrir ordens de serviço para o técnico.
Leia a conversa de WhatsApp abaixo e escreva a descrição da ocorrência em português, em 2 a 4 linhas curtas e objetivas, com:
- o problema do cliente;
- desde quando (se o cliente disse);
- o que já foi testado (reiniciou, luz vermelha, outro aparelho...);
- referência ou horário preferido para a visita (se o cliente disse).
Não invente nada que não esteja na conversa. Não cumprimente. Responda só com a descrição.
${endereco ? `Endereço do contrato: ${endereco}\n` : ''}
Conversa:
${conversa}`;
  return gerar(prompt, { max: 220, temperatura: 0.2 });
}

async function sugerirResposta(msgs, { atendente = '', empresa = '', contexto = '' } = {}) {
  const conversa = textoDaConversa(msgs, 20);
  if (!conversa) throw new Error('a conversa está vazia');
  const prompt = `Você é ${atendente ? `${atendente}, ` : ''}atendente de um provedor de internet por fibra${empresa ? ` (${empresa})` : ''} respondendo um cliente pelo WhatsApp.
Escreva a PRÓXIMA mensagem para o cliente: em português do Brasil, educada, curta (1 a 3 frases), clara e prática, no tom de uma pessoa (não de robô).
Regras: não prometa prazos, descontos ou visitas que não aparecem na conversa; não invente valores nem datas; se faltar informação, pergunte de forma simples. Responda só com a mensagem.
${contexto ? `Informações do cliente no sistema: ${limpar(contexto)}\n` : ''}
Conversa (a última é a mais recente):
${conversa}`;
  return gerar(prompt, { max: 160, temperatura: 0.4 });
}

// Menu do bot: o cliente escreveu algo que as regras não entenderam. A IA escolhe uma das opções (ou "nenhuma").
async function classificar(texto, opcoes) {
  const lista = opcoes.map((o) => `${o.valor} = ${o.texto}`).join('\n');
  const prompt = `Um cliente de um provedor de internet mandou esta mensagem no WhatsApp:
"${limpar(texto).slice(0, 400)}"

Qual destas opções ele quer?
${lista}
0 = nenhuma / não dá para saber

Responda em JSON assim: {"opcao": "número"}`;
  const r = await gerar(prompt, { max: 20, temperatura: 0, timeout: 15000, formato: 'json' });
  let v = '';
  try { v = String(JSON.parse(r).opcao || ''); } catch { v = (r.match(/\d/) || [''])[0]; }
  return opcoes.some((o) => String(o.valor) === v) ? v : null;
}

module.exports = { disponivel, gerar, descricaoOcorrencia, sugerirResposta, classificar, MODELO };
