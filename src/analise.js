// Copyright (c) 2026 Talles Oliveira (github.com/talles1x)
// Licença MIT: pode usar e modificar, mantendo este aviso de autoria. Veja o arquivo LICENSE.
// O que melhorar, a partir das avaliações dos clientes.
// 1) Análise automática local: temas dos comentários, tempo de espera x nota, atendentes, tipo de
//    atendimento e horário. Roda no próprio computador, nada sai dele.
// 2) Análise com IA (opcional, se ANTHROPIC_API_KEY estiver no .env): manda só notas, comentários sem
//    números, tipo e tempos, com os atendentes trocados por "Atendente A/B", e devolve sugestões em texto.

// Temas mais comuns nos comentários de provedor de internet
const TEMAS = [
  { chave: 'demora', nome: 'Demora para responder', re: /demor|lent[oa] (pra|para) respond|esper(ei|ando|ar)|ningu[eé]m respond|sem resposta|horas? (pra|para)|responder r[aá]pido|vacu/i, negativo: true },
  { chave: 'internet', nome: 'Internet caindo ou lenta', re: /ca(i|iu|indo)|queda|oscil|sem internet|sinal|lent[ao] a internet|internet lent|wi-?fi|n[aã]o pega/i, negativo: true },
  { chave: 'tecnico', nome: 'Visita técnica / instalação', re: /t[eé]cnic|visita|instala|agend|ningu[eé]m (veio|apareceu)|n[aã]o vieram/i, negativo: true },
  { chave: 'cobranca', nome: 'Boleto, cobrança e pagamento', re: /boleto|cobran|fatura|pagamento|pix|cobrad|valor|caro|multa|juros/i, negativo: true },
  { chave: 'naoresolveu', nome: 'Problema não resolvido', re: /n[aã]o resolv|continua|ainda (est[aá]|t[aá])|de novo|mesmo problema|voltou a/i, negativo: true },
  { chave: 'educacao', nome: 'Forma de falar com o cliente', re: /grosso|grosseir|mal[- ]educad|ignor|sem paci[eê]ncia|ironi|desrespeit/i, negativo: true },
  { chave: 'repetir', nome: 'Ter que repetir dados (CPF, problema)', re: /cpf (duas|de novo|outra)|repetir|mandar de novo|duas vezes|v[aá]rias vezes/i, negativo: true },
  { chave: 'elogio', nome: 'Elogios ao atendimento', re: /atencios|educad[ao]|simp[aá]tic|gentil|[oó]tim[oa]|excelente|r[aá]pid|resolv(eu|ido)|parab[eé]ns|muito bom|nota 10|top/i, negativo: false },
];

const media = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
const umaCasa = (n) => (n === null ? null : Math.round(n * 10) / 10);
const fmtMin = (m) => (m === null ? '–' : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)}h${String(Math.round(m % 60)).padStart(2, '0')}`);
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

function analisar(avaliacoes) {
  const total = avaliacoes.length;
  if (total < 3) return { suficiente: false, total, sugestoes: [], temas: [] };
  const baixas = avaliacoes.filter((a) => a.nota <= 3);
  const altas = avaliacoes.filter((a) => a.nota >= 4);
  const sugestoes = [];
  const add = (prioridade, tipo, titulo, texto) => sugestoes.push({ prioridade, tipo, titulo, texto });

  // ---- Temas dos comentários ----
  const comComent = avaliacoes.filter((a) => a.comentario);
  const temas = TEMAS.map((t) => {
    const achados = comComent.filter((a) => t.re.test(a.comentario));
    return { chave: t.chave, nome: t.nome, negativo: t.negativo, total: achados.length, mediaNota: umaCasa(media(achados.map((a) => a.nota))), exemplos: achados.slice(-2).map((a) => a.comentario.slice(0, 120)) };
  }).filter((t) => t.total > 0).sort((a, b) => b.total - a.total);
  const piorTema = temas.find((t) => t.negativo && t.total >= 2);
  if (piorTema) {
    const dica = {
      demora: 'Combinar um tempo máximo para a primeira resposta (ex.: 10 min) e usar o alerta da Fila. Quando for demorar, mandar uma mensagem rápida avisando.',
      internet: 'Reclamações de queda pesam na nota mesmo com bom atendimento. Vale abrir ocorrência já no atendimento e avisar o cliente do prazo da visita.',
      tecnico: 'Confirmar com o cliente o dia e o horário da visita e avisar quando o técnico estiver a caminho.',
      cobranca: 'Mandar boleto e PIX juntos, explicar juros/multa quando houver e conferir o comprovante na hora.',
      naoresolveu: 'Antes de encerrar, perguntar "ficou tudo certo?" e só encerrar quando o cliente confirmar.',
      educacao: 'Revisar essas conversas com a equipe e padronizar as respostas rápidas com um tom acolhedor.',
      repetir: 'Usar a ficha do cliente no painel (já vem pelo telefone) para não pedir o CPF de novo.',
    }[piorTema.chave];
    add(1, 'alerta', `Assunto que mais aparece nas notas baixas: ${piorTema.nome.toLowerCase()}`, `${piorTema.total} comentário${piorTema.total > 1 ? 's' : ''} falam disso (nota média ${String(piorTema.mediaNota).replace('.', ',')}). ${dica}`);
  }

  // ---- Tempo de espera x nota ----
  const espBaixas = media(baixas.map((a) => a.esperaMin).filter((v) => v !== null));
  const espAltas = media(altas.map((a) => a.esperaMin).filter((v) => v !== null));
  if (espBaixas !== null && espAltas !== null && baixas.length >= 2 && espBaixas > espAltas * 1.4 && espBaixas - espAltas >= 3) {
    add(1, 'alerta', 'Quem esperou mais deu nota pior', `Clientes com nota de 1 a 3 esperaram em média ${fmtMin(espBaixas)} pela primeira resposta; os que deram 4 ou 5, ${fmtMin(espAltas)}. Responder mais rápido é o que mais pode subir a nota.`);
  } else if (espAltas !== null && espBaixas !== null) {
    add(3, 'info', 'Tempo de espera não é o que derruba a nota', `Espera média: ${fmtMin(espBaixas)} nas notas baixas e ${fmtMin(espAltas)} nas altas. O foco deve ser no que é resolvido, não só na rapidez.`);
  }

  // ---- Atendentes ----
  const porAtendente = {};
  for (const a of avaliacoes) (porAtendente[a.atendente] = porAtendente[a.atendente] || []).push(a);
  const atendentes = Object.entries(porAtendente).map(([nome, l]) => ({ nome, media: umaCasa(media(l.map((x) => x.nota))), total: l.length, baixas: l.filter((x) => x.nota <= 3).length, espera: media(l.map((x) => x.esperaMin).filter((v) => v !== null)) }));
  const mediaGeral = media(avaliacoes.map((a) => a.nota));
  for (const at of atendentes) {
    if (at.total >= 3 && at.media < mediaGeral - 0.5) {
      add(2, 'atencao', `${at.nome} está abaixo da média da equipe`, `Nota ${String(at.media).replace('.', ',')} contra ${String(umaCasa(mediaGeral)).replace('.', ',')} da equipe (${at.baixas} de ${at.total} avaliações foram de 1 a 3${at.espera !== null ? `, espera média ${fmtMin(at.espera)}` : ''}). Vale olhar juntos as conversas com nota baixa.`);
    }
  }
  const melhor = atendentes.filter((a) => a.total >= 3).sort((a, b) => b.media - a.media)[0];
  if (melhor && atendentes.length > 1 && melhor.media >= 4.5) add(4, 'ok', `${melhor.nome} tem a melhor nota (${String(melhor.media).replace('.', ',')})`, 'Vale compartilhar com a equipe como essa pessoa conduz o atendimento.');

  // ---- Tipo de atendimento ----
  const NOMES_CAT = { financeiro: 'financeiro (boleto, pagamento)', suporte: 'suporte técnico', contratar: 'vendas / instalação', outros: 'outros assuntos' };
  const porCat = {};
  for (const a of avaliacoes) { const c = a.categoria || 'outros'; (porCat[c] = porCat[c] || []).push(a.nota); }
  const cats = Object.entries(porCat).filter(([, n]) => n.length >= 3).map(([c, n]) => ({ c, m: media(n), n: n.length })).sort((a, b) => a.m - b.m);
  if (cats.length >= 2 && cats[0].m < cats[cats.length - 1].m - 0.6) {
    add(2, 'atencao', `Atendimentos de ${NOMES_CAT[cats[0].c] || cats[0].c} têm a pior nota`, `Média ${String(umaCasa(cats[0].m)).replace('.', ',')} em ${cats[0].n} avaliações, contra ${String(umaCasa(cats[cats.length - 1].m)).replace('.', ',')} em ${NOMES_CAT[cats[cats.length - 1].c] || cats[cats.length - 1].c}.`);
  }

  // ---- Horário ----
  const hora = (ms) => Number(new Date(ms).toLocaleString('en-US', { timeZone: 'America/Fortaleza', hour: 'numeric', hour12: false }));
  const fora = avaliacoes.filter((a) => { const h = hora(a.abertoEm); return h < 8 || h >= 17 || h === 12; });
  const dentro = avaliacoes.filter((a) => !fora.includes(a));
  if (fora.length >= 3 && dentro.length >= 3 && media(fora.map((a) => a.nota)) < media(dentro.map((a) => a.nota)) - 0.6) {
    add(2, 'atencao', 'Nota cai em quem chama fora do horário ou no almoço', `Média ${String(umaCasa(media(fora.map((a) => a.nota)))).replace('.', ',')} fora do horário contra ${String(umaCasa(media(dentro.map((a) => a.nota)))).replace('.', ',')} no horário. Deixar claro na mensagem automática quando o cliente vai ser atendido ajuda.`);
  }

  // ---- Poucos comentários ----
  if (pct(comComent.length, total) < 25) add(4, 'info', 'Poucos clientes explicam a nota', `Só ${pct(comComent.length, total)}% deixaram comentário. Quanto mais comentários, mais certeira fica esta análise.`);
  // ---- Tudo bem ----
  if (!sugestoes.some((s) => s.prioridade <= 2) && mediaGeral >= 4.3) add(3, 'ok', 'Clientes satisfeitos', `Nota média ${String(umaCasa(mediaGeral)).replace('.', ',')} e ${pct(baixas.length, total)}% de notas de 1 a 3. Manter o ritmo.`);

  sugestoes.sort((a, b) => a.prioridade - b.prioridade);
  return { suficiente: true, total, mediaGeral: umaCasa(mediaGeral), baixas: baixas.length, sugestoes: sugestoes.slice(0, 6), temas };
}

// ---------- Análise com IA (opcional) ----------
const cacheIA = new Map();
async function analisarComIA(avaliacoes, { chave = process.env.ANTHROPIC_API_KEY, modelo = process.env.ANALISE_MODELO || 'claude-sonnet-5-5' } = {}) {
  if (!chave) throw new Error('análise com IA desligada (falta ANTHROPIC_API_KEY no .env)');
  if (avaliacoes.length < 3) throw new Error('poucas avaliações para analisar');
  // Anonimiza: atendentes viram letras, números (telefone, CPF, protocolo) somem dos comentários
  const letras = new Map();
  const apelido = (n) => { if (!letras.has(n)) letras.set(n, `Atendente ${String.fromCharCode(65 + letras.size)}`); return letras.get(n); };
  const linhas = avaliacoes.slice(-150).map((a) => ({ nota: a.nota, atendente: apelido(a.atendente), tipo: a.categoria || 'outros', espera_min: a.esperaMin, duracao_min: a.duracaoMin, comentario: String(a.comentario || '').replace(/\d[\d.\-/ ]{3,}\d/g, '[número]').slice(0, 300) }));
  const chaveCache = JSON.stringify(linhas);
  const guardado = cacheIA.get(chaveCache);
  if (guardado && Date.now() - guardado.em < 3600000) return { ...guardado.r, doCache: true };
  const prompt = `Você é consultor de atendimento ao cliente de um provedor de internet (fibra) no interior da Paraíba.
Abaixo estão avaliações de 1 a 5 que clientes deram ao atendimento HUMANO pelo WhatsApp, com o tipo de atendimento, tempo até a primeira resposta, duração e o comentário (quando houver).

${JSON.stringify(linhas)}

Escreva em português do Brasil, direto e prático, para a equipe do escritório ler:
1. Um resumo de 2 frases de como está a satisfação.
2. Os 3 principais problemas, cada um com o que os dados mostram (cite números) e uma ação concreta para a equipe.
3. O que está funcionando bem e deve continuar.
Não invente dados que não estão na lista. Use no máximo 220 palavras. Use títulos curtos e listas.`;
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': chave, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: modelo, max_tokens: 900, messages: [{ role: 'user', content: prompt }] }),
    signal: AbortSignal.timeout(60000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || `a IA respondeu com erro ${r.status}`);
  const texto = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
  const resultado = { texto, atendentes: Object.fromEntries([...letras].map(([nome, letra]) => [letra, nome])), em: Date.now(), total: linhas.length };
  cacheIA.set(chaveCache, { em: Date.now(), r: resultado });
  return resultado;
}

module.exports = { analisar, analisarComIA, TEMAS };
