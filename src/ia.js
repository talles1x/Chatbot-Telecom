// IA local (Ollama, no próprio computador do bot): sem internet e sem custo por uso.
// Só roda quando alguém pede (botão no painel) ou quando o bot não entendeu o cliente no menu.
// Uma pergunta por vez (fila), para não pesar no computador. Se o Ollama não estiver ligado, tudo segue sem IA.
const URL_OLLAMA = (process.env.IA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const MODELO = process.env.IA_MODELO || 'qwen2.5:3b';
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

async function descricaoOcorrencia(msgs, { empresa = '' } = {}) {
  const conversa = textoDaConversa(msgs.filter((m) => !m.deMim), 30); // só o que o cliente disse
  if (!conversa) throw new Error('a conversa está vazia');
  // Modelo pequeno inventa menos quando só EXTRAI campos; o texto final é montado aqui
  const prompt = `Extraia informações destas mensagens de um cliente de provedor de internet${empresa ? ` (${empresa})` : ''}.
Use SOMENTE o que o cliente escreveu. Se algo não foi dito, use null. Não deduza, não complete.

Mensagens do cliente:
${conversa}

Responda em JSON:
{"problema": "o problema em poucas palavras", "desde": "desde quando ou null", "ja_testou": "o que o cliente disse que já fez/viu (ex.: reiniciou, luz vermelha) ou null", "dados_pedidos": "senha/nome de Wi-Fi ou outros dados que o cliente informou, ou null", "visita": "dia/horário que o cliente pediu ou null", "referencia": "ponto de referência do endereço ou null"}`;
  const r = await gerar(prompt, { max: 220, temperatura: 0, formato: 'json' });
  let d = {};
  try { d = JSON.parse(r); } catch { throw new Error('a IA não devolveu um texto válido, tente de novo'); }
  const ok = (v) => v && !/^(null|nenhum\w*|nada\b.*|n[aã]o (informad|especificad|dit|mencionad)\w*.*|n\/a|-)$/i.test(String(v).trim());
  const linhas = [];
  if (ok(d.problema)) {
    const prob = String(d.problema).replace(/^./, (x) => x.toUpperCase()).replace(/\.$/, '');
    const desde = ok(d.desde) ? String(d.desde).replace(/^desde\s+/i, '') : '';
    linhas.push(`${prob}${desde && !prob.toLowerCase().includes(desde.toLowerCase()) ? ` desde ${desde}` : ''}.`);
  }
  if (ok(d.ja_testou)) linhas.push(`Cliente informou: ${String(d.ja_testou).replace(/\.$/, '')}.`);
  if (ok(d.dados_pedidos)) linhas.push(`Dados informados: ${String(d.dados_pedidos).replace(/\.$/, '')}.`);
  if (ok(d.visita)) linhas.push(`Visita: ${String(d.visita).replace(/\.$/, '')}.`);
  if (ok(d.referencia)) linhas.push(`Referência: ${String(d.referencia).replace(/\.$/, '')}.`);
  if (!linhas.length) throw new Error('não achei o problema na conversa');
  return linhas.join('\n');
}

async function sugerirResposta(msgs, { atendente = '', empresa = '', contexto = '' } = {}) {
  const conversa = textoDaConversa(msgs, 12);
  if (!conversa) throw new Error('a conversa está vazia');
  const prompt = `Você ajuda um atendente de provedor de internet${empresa ? ` (${empresa})` : ''} a responder clientes no WhatsApp.
Escreva uma sugestão da PRÓXIMA mensagem do atendente: português do Brasil, educada, 1 ou 2 frases curtas.

MUITO IMPORTANTE: o atendente ainda NÃO fez nada. Nunca diga que algo já foi feito, alterado, liberado ou agendado. Nunca invente horário, data, valor, prazo ou visita. Em vez disso, confirme que entendeu, diga o próximo passo de forma neutra ("vou verificar", "vou encaminhar para a equipe técnica") ou peça o que falta.

Exemplos:
Cliente: minha internet caiu, tem luz vermelha
Atendente: Entendi! Essa luz vermelha indica problema no sinal da fibra. Vou encaminhar para a equipe técnica; qual o melhor horário para a visita?
Cliente: quero trocar a senha do wifi para abc12345
Atendente: Certo! Vou fazer a troca da senha para você e te aviso assim que estiver pronta.
Cliente: paguei mas continua bloqueado
Atendente: Entendi. Pode me enviar o comprovante do pagamento para eu verificar?
${contexto ? `\nInformação do sistema: ${limpar(contexto)}\n` : ''}
Conversa:
${conversa}
Atendente:`;
  const r = await gerar(prompt, { max: 120, temperatura: 0.3 });
  // Às vezes o modelo repete a conversa antes de responder: fica só com o que vem depois do último "Atendente:"
  const so = r.includes('Atendente:') ? r.slice(r.lastIndexOf('Atendente:') + 10) : r;
  return so.split(/\n\s*Cliente\s*:/i)[0].replace(/^["“]|["”]$/g, '').replace(new RegExp(`^${(atendente || 'Atendente').split(/\s+/)[0]}\\s*:\\s*`, 'i'), '').replace(/^Atendente\s*:\s*/i, '').trim();
}

// Menu do bot: o cliente escreveu algo que as regras não entenderam. A IA escolhe uma das opções (ou "nenhuma").
async function classificar(texto, opcoes) {
  const lista = opcoes.map((o) => `${o.valor} = ${o.texto}`).join('\n');
  const prompt = `Classifique a mensagem de um cliente de provedor de internet em UMA categoria.
${lista}
0 = só cumprimento, risada ou não dá para saber o assunto

Exemplos:
"quero a segunda via" -> 1
"paguei e ainda ta bloqueado" -> 1
"me manda o pix" -> 1
"a net ta muito ruim" -> 2
"quero trocar a senha do wifi" -> 2
"vcs atendem no bairro centro?" -> 3
"quanto ta o plano" -> 3
"quero cancelar" -> 4
"o tecnico nao apareceu" -> 4
"vou mudar de endereço" -> 4
"boa tarde" -> 0

Mensagem: "${limpar(texto).slice(0, 300)}"
Responda em JSON: {"opcao": "número"}`;
  const r = await gerar(prompt, { max: 20, temperatura: 0, timeout: 15000, formato: 'json' });
  let v = '';
  try { v = String(JSON.parse(r).opcao || ''); } catch { v = (r.match(/\d/) || [''])[0]; }
  return opcoes.some((o) => String(o.valor) === v) ? v : null;
}

// Reescreve o texto que o ATENDENTE escreveu (ex.: descrição da ocorrência) mais claro, sem inventar nada
async function melhorarTexto(texto, tipo = 'ocorrencia') {
  const bruto = limpar(texto).trim().slice(0, 1200);
  if (!bruto) throw new Error('escreva o texto primeiro');
  const prompt = `Corrija e organize o texto de um atendente de provedor de internet, só deixando mais claro para o técnico.
Use apenas as informações do texto original. Não acrescente nada, não faça perguntas.

Exemplos:
Original: sem net desde ontem luz vermelha ja reiniciou
Corrigido: Cliente sem internet desde ontem. Luz vermelha acesa. Já reiniciou o roteador.
Original: trocar senha wifi p abc12345 nome Casa Silva
Corrigido: Trocar a senha do Wi-Fi para abc12345 e o nome da rede para Casa Silva.
Original: cliente ja reiniciou e nada
Corrigido: O cliente já reiniciou e não resolveu.
Original: onu esquentando e desligando
Corrigido: ONU esquentando e desligando sozinha.

Original: ${bruto}
Corrigido:`;
  const r = await gerar(prompt, { max: 220, temperatura: 0.2 });
  const out = r.split('\n')[0].replace(/^["“]|["”]$/g, '').replace(/^(corrigido|texto reescrito|descri[cç][aã]o)\s*:\s*/i, '').trim();
  // Conferência: a IA não pode trazer números nem fatos que não estavam no texto (senão volta o texto só corrigido)
  const semAc = (x) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const orig = semAc(bruto);
  const numerosNovos = (out.match(/\d+/g) || []).some((n) => !orig.includes(n));
  const inventou = ['desde', 'testei', 'testou', 'reinici', 'luz', 'visita', 'amanha', 'ontem', 'horario', '?'].some((w) => semAc(out).includes(w) && !orig.includes(w));
  if (!out || numerosNovos || inventou || out.length > bruto.length * 2.2 + 40) throw new Error('a IA acrescentou informação que não estava no texto');
  // Senhas, códigos e endereços com número ficam exatamente como o atendente escreveu (maiúsculas/minúsculas)
  let final = out;
  for (const tok of new Set(bruto.match(/[^\s,.;:!?]*\d[^\s,.;:!?]*/g) || [])) {
    final = final.replace(new RegExp(tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), tok);
  }
  return final;
}

module.exports = { melhorarTexto, disponivel, gerar, descricaoOcorrencia, sugerirResposta, classificar, MODELO };
