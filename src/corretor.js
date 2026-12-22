// Correção automática de texto para atendentes escolhidos (CORRIGIR_TEXTO_DE no .env, nomes separados por vírgula).
// Leve e local: tira o "tudo em maiúsculo", corrige abreviações e acentos mais comuns e põe maiúscula no começo das frases.

const TROCAS = [
  ['vc', 'você'], ['vcs', 'vocês'], ['voce', 'você'], ['voces', 'vocês'], ['tbm', 'também'], ['tb', 'também'], ['tambem', 'também'],
  ['nao', 'não'], ['eh', 'é'], ['q', 'que'], ['pq', 'porque'], ['porq', 'porque'], ['oq', 'o que'], ['blz', 'beleza'],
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

function corrigir(texto) {
  let t = String(texto || '');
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
    const certo = MAPA.get(palavra.toLowerCase());
    if (!certo) return palavra;
    return /^[A-ZÀ-Þ]/.test(palavra) ? certo[0].toUpperCase() + certo.slice(1) : certo;
  });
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

module.exports = { corrigir, deveCorrigir, pessoas, definirPessoas, doEnv };
