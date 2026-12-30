// Correção automática de texto para atendentes escolhidos (CORRIGIR_TEXTO_DE no .env, nomes separados por vírgula).
// Leve e local: tira o "tudo em maiúsculo", corrige abreviações e acentos mais comuns e põe maiúscula no começo das frases.

const TROCAS = [
  ['vc', 'você'], ['vcs', 'vocês'], ['voce', 'você'], ['voces', 'vocês'], ['tbm', 'também'], ['tb', 'também'], ['tambem', 'também'],
  ['nao', 'não'], ['en', 'em'], ['necessario', 'necessário'], ['nesesario', 'necessário'], ['tambem', 'também'], ['eh', 'é'], ['q', 'que'], ['pq', 'porque'], ['porq', 'porque'], ['oq', 'o que'], ['blz', 'beleza'],
  ['obg', 'obrigado'], ['brigado', 'obrigado'], ['msg', 'mensagem'], ['msm', 'mesmo'], ['td', 'tudo'], ['tds', 'todos'], ['hj', 'hoje'],
  ['amanha', 'amanhã'], ['entao', 'então'], ['so', 'só'], ['ja', 'já'], ['ate', 'até'], ['esta', 'está'], ['estao', 'estão'],
  ['sao', 'são'], ['voces', 'vocês'], ['ai', 'aí'], ['la', 'lá'], ['tecnico', 'técnico'], ['tecnicos', 'técnicos'], ['servico', 'serviço'],
  ['conexao', 'conexão'], ['manutencao', 'manutenção'], ['instalacao', 'instalação'], ['endereco', 'endereço'], ['numero', 'número'],
  ['senha', 'senha'], ['roteador', 'roteador'], ['agua', 'água'], ['possivel', 'possível'], ['disponivel', 'disponível'],
  ['informacao', 'informação'], ['informacoes', 'informações'], ['solicitacao', 'solicitação'], ['atencao', 'atenção'],
  ['aguarde', 'aguarde'], ['minutinho', 'minutinho'], ['proximo', 'próximo'], ['ultimo', 'último'], ['codigo', 'código'],
  ['pagamento', 'pagamento'], ['ligacao', 'ligação'], ['previsao', 'previsão'], ['regiao', 'região'], ['vamo', 'vamos'],
].filter(([a, b]) => a !== b);
const MAPA = new Map(TROCAS);


// ----- Palavras escritas errado (s/z, m/n, ç/ss, x/ch, g/j, i/e no fim, acento...) -----
// Usa uma lista de ~190 mil palavras do português (carrega em ~0,1s, uma vez). Só troca quando acha a
// palavra certa com 1 ou 2 desses erros; se não achar, deixa como está (não inventa).
let dic;
function dicionario() {
  if (dic !== undefined) return dic;
  try { dic = new Set(require('an-array-of-portuguese-words')); } catch { dic = null; }
  return dic;
}
const ACENTOS = { a: ['á', 'â', 'ã', 'à'], e: ['é', 'ê'], i: ['í'], o: ['ó', 'ô', 'õ'], u: ['ú'], c: ['ç'] };
function variantes(w) {
  const out = new Set();
  const troca = (re, por) => { let m; const r = new RegExp(re, 'g'); while ((m = r.exec(w))) out.add(w.slice(0, m.index) + por + w.slice(m.index + m[0].length)); };
  troca('(?<=[aeiouáéíóú])s(?=[aeiouáéíóú])', 'ss'); troca('z', 's'); troca('s', 'z'); troca('ss', 's'); troca('ss', 'ç'); troca('ç', 'ss'); troca('ç', 's'); troca('s', 'ç');
  troca('c(?=[ei])', 's'); troca('s(?=[ei])', 'c'); troca('sc', 's'); troca('s(?=[ei])', 'sc');
  troca('n(?=[pb])', 'm'); troca('m(?=[^pb\\s])', 'n'); troca('n$', 'm'); troca('m$', 'n');
  troca('x', 'ch'); troca('ch', 'x'); troca('j(?=[ei])', 'g'); troca('g(?=[ei])', 'j');
  troca('i$', 'e'); troca('u$', 'o'); troca('l$', 'u'); troca('u$', 'l');
  if (/^h/.test(w)) out.add(w.slice(1)); else out.add('h' + w);
  troca('rr', 'r'); troca('(?<=[aeiou])r(?=[aeiou])', 'rr');
  troca('ao$', 'ão'); troca('oes$', 'ões'); troca('aes$', 'ães');
  for (let i = 0; i < w.length; i++) for (const a of ACENTOS[w[i]] || []) out.add(w.slice(0, i) + a + w.slice(i + 1));
  out.delete(w);
  return [...out];
}
// Palavras que o dicionário aceita sem acento (ele traz as duas formas), mas que no atendimento quase sempre
// são a forma acentuada. Lista fechada de propósito: troca automática só onde não há dúvida.
const ACENTO = new Map(Object.entries({
  nao: 'não', voce: 'você', voces: 'vocês', tambem: 'também', ja: 'já', so: 'só', la: 'lá', ai: 'aí', ta: 'tá', ate: 'até', apos: 'após',
  entao: 'então', sao: 'são', estao: 'estão', tao: 'tão', alem: 'além', porem: 'porém', ninguem: 'ninguém', alguem: 'alguém', atras: 'atrás',
  tres: 'três', mes: 'mês', amanha: 'amanhã', manha: 'manhã', ola: 'olá', sabado: 'sábado', horario: 'horário', necessario: 'necessário',
  numero: 'número', dificil: 'difícil', facil: 'fácil', video: 'vídeo', videos: 'vídeos', possivel: 'possível', disponivel: 'disponível',
  agua: 'água', ultimo: 'último', ultima: 'última', proximo: 'próximo', proxima: 'próxima', unico: 'único', rapido: 'rápido', area: 'área',
  inicio: 'início', codigo: 'código', pagina: 'página', credito: 'crédito', debito: 'débito', historico: 'histórico', titulo: 'título',
  tecnico: 'técnico', tecnicos: 'técnicos', eletrica: 'elétrica', fisica: 'física', usuario: 'usuário', sitio: 'sítio', obrigatorio: 'obrigatório',
  metodo: 'método', periodo: 'período', valido: 'válido', invalido: 'inválido', publica: 'pública', saude: 'saúde', ja_: 'já',
}));

function corrigirPalavra(p) {
  const w = p.toLowerCase();
  const S = dicionario();
  if (!S) return p;
  if (ACENTO.has(w)) { const ac = ACENTO.get(w); return p[0] === p[0].toUpperCase() ? ac[0].toUpperCase() + ac.slice(1) : ac; }
  if (S.has(w)) return p;
  if (w.length < 3) return p;
  let achou = variantes(w).filter((v) => S.has(v));
  if (!achou.length) { // dois erros na mesma palavra (ex.: "nesesario")
    const dois = new Set();
    for (const v of variantes(w)) for (const v2 of variantes(v)) if (S.has(v2)) dois.add(v2);
    achou = [...dois];
  }
  if (!achou.length) return p;
  const semAcento = (x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  // Várias opções que só diferem no acento: fica a acentuada. Senão, a primeira pela ordem dos erros mais comuns
  const base = semAcento(achou[0]);
  const c = achou.filter((x) => semAcento(x) === base).sort((a, b) => (b !== semAcento(b)) - (a !== semAcento(a)))[0];
  return p[0] === p[0].toUpperCase() ? c[0].toUpperCase() + c.slice(1) : c;
}

// Vírgulas e ponto final nos casos sem dúvida (frase a frase, por linha):
//  "Bom dia Maria" → "Bom dia, Maria" · "Certo vou verificar" → "Certo, vou verificar"
//  "... no local por favor" → "... no local, por favor." · "pode sim mas preciso" → "pode sim, mas preciso"
const INICIO = /^(ol[aá]|oi|bom dia|boa tarde|boa noite|certo|ok|perfeito|entendi|beleza|combinado|tudo bem|sim|pronto|obrigad[oa]|desculpe|claro)(?=\s+[a-zà-ÿ])(?!\s+(que|de|da|do|pela|pelo|por|e)\b)/i;
const PERGUNTA = /^(qual|quais|quando|onde|como|quem|quanto|quantos|quantas|por que|poderia|consegue|conseguiria|voc[eê] (pode|poderia|consegue|tem|sabe)|tem como|teria|j[aá] (tentou|reiniciou|pagou|fez)|est[aá] (tudo|funcionando)|ficou)\b/i;
function pontuar(texto) {
  return texto.split('\n').map((linha) => {
    let l = linha;
    if (!/[a-zà-ÿ]/i.test(l) || /https?:\/\//.test(l)) return l;
    l = l.replace(INICIO, '$1,');
    l = l.replace(/([a-zà-ÿ0-9])\s+(mas|por[eé]m|pois|ent[aã]o vou)\s+/gi, '$1, $2 ');
    l = l.replace(/([a-zà-ÿ0-9])\s+(por favor)(\s*[.!?]?\s*)$/i, '$1, $2$3');
    l = l.replace(/([a-zà-ÿ0-9])(?<!\b(ficou|esta|está|ta|tá|deu|foi|era|fica|seria|vai ficar))\s+(tudo bem|tudo certo|td bem)\s*$/i, '$1, $3');
    l = l.replace(/([a-zà-ÿ0-9])\s+(como (posso|podemos) (te |lhe |o |a )?ajudar)/i, '$1, $2');
    if (l.trim().split(/\s+/).length >= 4) l = l.replace(/([a-zà-ÿ0-9])(?<!\b(tudo|esta|está|ta|tá|ficou|deu))\s+(certo|pode ser|combinado)\s*$/i, '$1, $3');
    // Nome logo depois do cumprimento ("Bom dia, maria") em maiúscula
    l = l.replace(/^((?:ol[aá]|oi|bom dia|boa tarde|boa noite),\s+)([a-zà-ÿ]{3,})\b/i, (m, a, n) => (/^(tudo|como|aqui|td|sua|seu|sr|sra|senhor|senhora|pessoal|gente|amigo|amiga|cliente)$/i.test(n) ? m : a + n[0].toUpperCase() + n.slice(1)));
    // Ponto final em mensagem com 4+ palavras que termina sem pontuação. Nunca põe interrogação:
    // se parece pergunta, deixa como o atendente escreveu (sem ponto também).
    // (não põe ponto depois de senha, código, número ou link: o cliente copiaria o ponto junto)
    const ultima = l.trim().split(/\s+/).pop();
    if (/[a-zà-ÿ]$/i.test(l.trim()) && !/\d/.test(ultima) && !/:/.test(l) && l.trim().split(/\s+/).length >= 4) {
      const pergunta = PERGUNTA.test(l.trim()) || /\b(voc[eê] (j[aá]|pode|poderia|consegue|tem|sabe|prefere|quer)|j[aá] (tentou|reiniciou|pagou|fez|testou)|tem como|consegue|poderia|qual|quais|quando|onde|quanto)\b/i.test(l) || /(como (posso|podemos) (te |lhe |o |a )?ajudar|pode ser|combinado|certo|algo mais|mais alguma coisa)$/i.test(l.trim());
      if (!pergunta && !/(tudo bem|tudo certo|td bem)$/i.test(l.trim())) l = l.replace(/\s*$/, '.');
    }
    return l;
  }).join('\n');
}

function corrigir(texto, { manter = [] } = {}) {
  let t = String(texto || '');
  const fica = new Set(manter.map((w) => String(w).toLowerCase())); // palavras que o atendente desfez no teclado: ficam como ele escreveu
  if (!t.trim()) return t;
  // Tudo (ou quase tudo) em maiúsculo: passa para minúsculo; as maiúsculas certas voltam abaixo
  const letras = t.replace(/[^A-Za-zÀ-ÿ]/g, '');
  const maiusc = t.replace(/[^A-ZÀ-Þ]/g, '').length;
  // Código Pix copia-e-cola, linha digitável ou só números: não mexe em nada (mudar uma letra estraga o código)
  if (/^\s*000201/.test(t) || /^[\d\s.,/-]+$/.test(t)) return t;
  // Só palavras de letras viram minúsculas; códigos, siglas com número e textos longos sem espaço ficam iguais
  if (letras.length >= 4 && maiusc / letras.length > 0.7) {
    t = t.replace(/\S+/g, (w) => (/^[A-Za-zÀ-ÿ]{1,19}[,.!?:;]*$/.test(w) ? w.toLocaleLowerCase('pt-BR') : w));
  }
  // Palavra a palavra (não mexe em links, e-mails, números e protocolos)
  t = t.replace(/(https?:\/\/\S+|\S+@\S+)|([A-Za-zÀ-ÿ]+)/g, (tudo, link, palavra) => {
    if (link) return link;
    if (fica.has(palavra.toLowerCase())) return palavra;
    const certo = MAPA.get(palavra.toLowerCase());
    if (!certo) return corrigirPalavra(palavra);
    return /^[A-ZÀ-Þ]/.test(palavra) ? certo[0].toUpperCase() + certo.slice(1) : certo;
  });
  t = pontuar(t);
  // "eu" sozinho e começo de cada frase/linha em maiúscula
  t = t.replace(/(^|[.!?]\s+|\n\s*)([a-zà-ÿ])/g, (_, antes, l) => antes + l.toLocaleUpperCase('pt-BR'));
  // Espaço sobrando e pontuação repetida
  t = t.replace(/[ \t]{2,}/g, ' ').replace(/\s+([,.!?])/g, '$1').replace(/([!?]){3,}/g, '$1$1');
  return t;
}

// Quem tem a correção ligada: escolhido em Configurações › Correção de texto e salvo em dados/corretor.json
// (fica só no PC; a pasta dados/ não vai para o GitHub). CORRIGIR_TEXTO_DE no .env continua valendo.
const fs = require('fs');
const path = require('path');
const ARQ = path.join(__dirname, '..', 'dados', 'corretor.json');
let salvos = null;
function lerSalvos() {
  if (salvos) return salvos;
  try { salvos = JSON.parse(fs.readFileSync(ARQ, 'utf-8')); } catch { salvos = {}; }
  if (!Array.isArray(salvos.pessoas)) salvos.pessoas = [];
  return salvos;
}
const doEnv = () => String(process.env.CORRIGIR_TEXTO_DE || '').split(',').map((n) => n.trim().toLowerCase()).filter(Boolean);
const pessoas = () => [...new Set([...doEnv(), ...lerSalvos().pessoas.map((n) => String(n).trim().toLowerCase())])];
function definirPessoas(lista) {
  salvos = { ...lerSalvos(), pessoas: [...new Set((lista || []).map((n) => String(n).trim().toLowerCase()).filter(Boolean))].slice(0, 50) };
  fs.mkdirSync(path.dirname(ARQ), { recursive: true });
  fs.writeFileSync(ARQ, JSON.stringify(salvos, null, 2));
  return pessoas();
}
const deveCorrigir = (...quem) => { const l = pessoas(); return quem.some((q) => q && l.includes(String(q).trim().toLowerCase())); };


const LETRAS = 'abcdefghijklmnopqrstuvwxyzáâãàéêíóôõúç';
function edicoes1(w) {
  const out = new Set();
  for (let i = 0; i <= w.length; i++) {
    const a = w.slice(0, i), b = w.slice(i);
    if (b) out.add(a + b.slice(1));
    if (b.length > 1) out.add(a + b[1] + b[0] + b.slice(2));
    for (const l of LETRAS) { if (b) out.add(a + l + b.slice(1)); out.add(a + l + b); }
  }
  out.delete(w);
  return out;
}
const semAc = (x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
// Palavras comuns no atendimento: quando a palavra errada está a até 2 letras de uma delas, ela ganha
const COMUNS = ('internet técnico tecnico carregador roteador visita amanhã hoje conexão conexao instalação instalacao ' +
  'boleto pagamento comprovante fatura vencimento contrato endereço endereco cancelamento mudança mudanca senha wifi ' +
  'aparelho cabo fibra sinal velocidade lenta caiu reiniciar religar ligado desligado obrigado obrigada atendimento ' +
  'aguarde momento verificar verificando problema resolvido cliente sistema protocolo ocorrência ocorrencia ordem serviço servico ' +
  'necessário necessario necessidade possível possivel disponível disponivel agendamento agendado manhã manha tarde semana ' +
  'segunda terça terca quarta quinta sexta sábado sabado domingo valor plano mega upgrade desconto multa juros promessa ' +
  'equipamento modem onu poste rua casa número numero telefone whatsapp mensagem informação informacao favor desculpa').split(' ');
function distancia(a, b) {
  const m = a.length, n = b.length; if (Math.abs(m - n) > 2) return 9;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
function porEdicao(w, S) {
  const perto = COMUNS.map((c) => [c, distancia(w, semAc(c))]).filter(([, d]) => d <= (w.length >= 6 ? 2 : 1)).sort((a, b) => a[1] - b[1]);
  if (perto.length) {
    // Prefere a forma acentuada que existe no dicionário
    const melhor = perto[0][0]; const ac = COMUNS.find((c) => semAc(c) === semAc(melhor) && c !== semAc(c) && S.has(c));
    return [...new Set([ac || melhor, ...perto.slice(1, 3).map(([c]) => c)])];
  }
  const e1 = edicoes1(w);
  let achou = [...e1].filter((v) => S.has(v));
  if (!achou.length && w.length >= 6) { const d = new Set(); for (const v of e1) for (const v2 of edicoes1(v)) if (S.has(v2)) d.add(v2); achou = [...d]; }
  // Mais parecida primeiro: mesma primeira letra, tamanho mais próximo, mais letras em comum no começo
  const comeco = (x) => { let i = 0; while (i < x.length && semAc(x[i]) === w[i]) i++; return i; };
  return achou.filter((x) => x[0] === w[0] || semAc(x[0]) === w[0]).sort((a, b) => comeco(b) - comeco(a) || Math.abs(a.length - w.length) - Math.abs(b.length - w.length)).slice(0, 3);
}

// Corretor do teclado (estilo celular) no painel: sugestões para a palavra que está sendo digitada
function sugerir(p) {
  const w = String(p || '').toLowerCase();
  if (!/^[a-zà-ÿç]{2,30}$/i.test(w)) return { certa: true, correcao: null, sugestoes: [] };
  const S = dicionario();
  const capital = (x) => (p[0] === p[0].toUpperCase() ? x[0].toUpperCase() + x.slice(1) : x);
  // Palavra que existe ("esta", "e", "so"): nunca troca sozinha, só sugere a outra forma
  if (MAPA.has(w)) { const c = capital(MAPA.get(w)); return S && S.has(w) ? { certa: true, correcao: null, sugestoes: [c] } : { certa: false, correcao: c, sugestoes: [c] }; }
  if (ACENTO.has(w)) { const ac = capital(ACENTO.get(w)); return { certa: false, correcao: ac, sugestoes: [ac] }; }
  if (!S || S.has(w)) return { certa: true, correcao: null, sugestoes: [] };
  let achou = variantes(w).filter((v) => S.has(v));
  if (!achou.length) { const d = new Set(); for (const v of variantes(w)) for (const v2 of variantes(v)) if (S.has(v2)) d.add(v2); achou = [...d]; }
  // Letra a mais, a menos, trocada ou invertida (ex.: "carreagor" → "carregador"): até 2 edições
  if (!achou.length && w.length >= 4) achou = porEdicao(w, S);
  let c = corrigirPalavra(p);
  if (c === p && achou.length) c = capital(achou[0]);
  const sug = [...new Set([c !== p ? c : null, ...achou.map(capital)].filter(Boolean))].slice(0, 3);
  return { certa: false, correcao: c !== p ? c : null, sugestoes: sug };
}
const teclado = () => (lerSalvos().teclado || []).map((n) => String(n).trim().toLowerCase());
function definirTeclado(lista) {
  salvos = { ...lerSalvos(), teclado: [...new Set((lista || []).map((n) => String(n).trim().toLowerCase()).filter(Boolean))].slice(0, 50) };
  fs.mkdirSync(path.dirname(ARQ), { recursive: true });
  fs.writeFileSync(ARQ, JSON.stringify(salvos, null, 2));
  return teclado();
}
const temTeclado = (...quem) => { const l = teclado(); return quem.some((q) => q && l.includes(String(q).trim().toLowerCase())); };

module.exports = { corrigir, deveCorrigir, pessoas, definirPessoas, doEnv, sugerir, teclado, definirTeclado, temTeclado };
