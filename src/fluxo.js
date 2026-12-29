// Copyright (c) 2026 Talles Oliveira (github.com/talles1x)
// Licença MIT: pode usar e modificar, mantendo este aviso de autoria. Veja o arquivo LICENSE.
// Lógica da conversa. Não sabe nada de WhatsApp: recebe texto e chama enviar().
// Assim o mesmo fluxo roda no WhatsApp (index.js) e no simulador (simulador.js).
const cfg = require('./config');
const sgp = require('./sgp');
const ocr = require('./ocr');
const u = require('./util');
const { criarEstado } = require('./estado');
const ent = require('./entender');
const { registrar, resumo } = require('./log');
const { htmlFechamento } = require('./relatorio');

const MSG = {
  saudacao: () => `Olá! 👋 Aqui é o assistente virtual da *${cfg.empresa}*.`,
  pedirDoc: (inicio = 'Certo!') => `${inicio} Me manda o *CPF de quem está no nome do boleto* (só os números). Se for empresa, pode mandar o CNPJ.\n\n_Se quiser voltar, digite *voltar*._`,
  docInvalido: 'Esse CPF não parece certo 🤔 Confere e manda de novo (só os números), ou digite *9* para falar com um atendente.',
  // Mandou o nome ou outro texto no lugar do CPF
  docSemNumero: 'Para encontrarmos seu cadastro, envie-nos o *CPF do titular* (quem está no nome do boleto), por favor. Só os números 🙂\n\n_Se for empresa, pode mandar o CNPJ. Para falar com um atendente, digite *9*._',
  naoEncontrado: 'Não achei nenhum cadastro com esse CPF 🤔 Confere se é o CPF de quem está no nome do boleto e manda de novo, ou digite *9* para falar com um atendente.',
  // Para o cliente confirmar que é ele: nome completo e só parte do endereço (sem número, sem referência)
  contratoInfo: (c) =>
    [
      `📋 *Contrato ${c.id}*`,
      c.nome ? `👤 Titular: ${nomeBonito(c.nome)}` : null,
      c.endereco ? `📍 Endereço: ${enderecoLGPD(c.endereco)}` : null,
      c.status ? `📌 Situação: ${c.status}` : null,
    ].filter(Boolean).join('\n'),
  pedirVerificacao: (comRua) => comRua
    ? 'Pra sua segurança 🔒, me responde *uma* destas:\n\n' +
      '• os *4 últimos números do telefone* do seu cadastro (ex.: *1234*), ou\n' +
      '• o *nome da rua ou do sítio* onde a internet está instalada.\n\n' +
      '_Se não souber, digite *pular*._'
    : 'Pra sua segurança 🔒, me manda os *4 últimos números do telefone* que está no seu cadastro com a gente.\n\n' +
      '_Ex.: se o número é (83) 99999-1234, mande *1234*. Se não souber, digite *pular*._',
  semBoleto: () => 'Você não tem nenhum boleto em aberto. Está tudo em dia! 🎉',
  erroSistema: 'Não consegui consultar seu cadastro agora. 😕 Vou te passar para um atendente.',
  atendenteDentro: 'Certo! Já avisei nossa equipe e em instantes um atendente vai falar com você por aqui. 😊',
  // Foto ou documento fora do suporte (geralmente comprovante de pagamento)
  comprovanteDentro: 'Recebi seu comprovante 📄✅ Já passei para a equipe conferir e dar baixa. Em instantes alguém confirma por aqui. 😊',
  comprovanteFora: () =>
    'Recebi seu comprovante 📄✅ Já passei para a equipe conferir e dar baixa. ' +
    `Nosso horário de atendimento é de ${cfg.horario.texto}; assim que possível alguém confirma por aqui. 🙏`,
  // Foto que não parece comprovante
  imagemDentro: 'Recebi sua imagem 👍 Já passei para a equipe e em instantes alguém fala com você por aqui. 😊',
  imagemFora: () =>
    `Recebi sua imagem 👍 Já passei para a equipe. Nosso horário de atendimento é de ${cfg.horario.texto}; assim que possível alguém fala com você por aqui. 🙏`,
  atendenteFora: () =>
    `Nosso horário de atendimento é de ${cfg.horario.texto}, mas pode deixar sua mensagem por aqui ` +
    'que alguém da equipe vai te responder assim que possível. Por favor, aguarde. 🙏',
};

// ---------- Textos editáveis pelo painel ----------
// Ficam em dados/textos.json. {empresa} e {horario} viram o nome da empresa e o horário de atendimento.
const fs = require('fs');
const path = require('path');
const ARQ_TEXTOS = path.join(__dirname, '..', 'dados', 'textos.json');
const NOMES_TEXTOS = {
  saudacao: 'Saudação (primeira mensagem)',
  docInvalido: 'CPF inválido',
  naoEncontrado: 'CPF não encontrado no SGP',
  semBoleto: 'Cliente sem boleto em aberto',
  erroSistema: 'SGP fora do ar',
  atendenteDentro: 'Passou para o atendente (dentro do horário)',
  atendenteFora: 'Passou para o atendente (fora do horário)',
  comprovanteDentro: 'Recebeu comprovante (dentro do horário)',
  comprovanteFora: 'Recebeu comprovante (fora do horário)',
  imagemDentro: 'Recebeu outra imagem (dentro do horário)',
  imagemFora: 'Recebeu outra imagem (fora do horário)',
};
const MSG_PADRAO = { ...MSG };
const preencher = (t) => String(t).replace(/\{empresa\}/g, cfg.empresa).replace(/\{horario\}/g, cfg.horario.texto);
// Texto padrão de cada mensagem editável (as funções viram texto com {empresa}/{horario})
function textoPadrao(chave) {
  const v = MSG_PADRAO[chave];
  if (typeof v === 'string') return v;
  return v().split(cfg.horario.texto).join('{horario}').split(cfg.empresa).join('{empresa}');
}
function aplicarTextos() {
  let salvos = {};
  try { salvos = JSON.parse(fs.readFileSync(ARQ_TEXTOS, 'utf-8')); } catch {}
  for (const chave of Object.keys(NOMES_TEXTOS)) {
    const novo = typeof salvos[chave] === 'string' && salvos[chave].trim() ? salvos[chave] : null;
    if (!novo) MSG[chave] = MSG_PADRAO[chave];
    else MSG[chave] = typeof MSG_PADRAO[chave] === 'string' ? preencher(novo) : () => preencher(novo);
  }
}
function listarTextos() {
  let salvos = {};
  try { salvos = JSON.parse(fs.readFileSync(ARQ_TEXTOS, 'utf-8')); } catch {}
  return Object.entries(NOMES_TEXTOS).map(([chave, nome]) => ({ chave, nome, padrao: textoPadrao(chave), valor: salvos[chave] || '' }));
}
// Vale na hora, sem reiniciar o bot
function salvarTextos(novos) {
  const limpo = {};
  for (const chave of Object.keys(NOMES_TEXTOS)) {
    const v = String((novos || {})[chave] || '').trim();
    if (v && v !== textoPadrao(chave)) limpo[chave] = v.slice(0, 2000);
  }
  fs.mkdirSync(path.dirname(ARQ_TEXTOS), { recursive: true });
  fs.writeFileSync(ARQ_TEXTOS, JSON.stringify(limpo, null, 2));
  aplicarTextos();
}
aplicarTextos();

// Legenda de imagem: propaganda (ignorada) e pagamento (vira comprovante)
const RE_PROPAGANDA = /\b(black friday|promocao|promo|mega promo|desconto|oferta|ofertas|aproveite|cupom|liquidacao|frete gratis|so hoje|compre)\b|\d+ ?% ?(off|de desconto)/;
const RE_PAGAMENTO = /\b(comprovante|paguei|pago|paga|pagamento|pix|transferencia|transferi|deposito|boleto|fatura|mensalidade)\b/;

// ---------- Ficha de cadastro de cliente ----------
const FICHA_MODELO = [
  '📌 Nome completo:',
  '📌 CPF:',
  '📌 Endereço com ponto de referência:',
  '📌 Telefone para contato:',
  '📌 Data de vencimento desejada para o boleto:',
  '📌 Plano:',
].join('\n');
// Cada campo pelo rótulo da linha ("Nome completo: ...")
const CAMPOS_FICHA = [
  ['nome', /\bnome\b/],
  ['cpf', /\b(cpf|cnpj|documento)\b/],
  ['referencia', /^(ponto de )?referencia\b/],
  ['endereco', /\b(endereco|rua|localizacao|local)\b/],
  ['telefone', /\b(telefone|fone|celular|cel|contato|whatsapp|zap|numero|tel)\b/],
  ['vencimento', /\b(vencimento|vence|dia)\b/],
  ['plano', /\b(plano|velocidade|mega|internet)\b/],
];
function lerFicha(texto) {
  const lido = {};
  for (const linha of String(texto || '').split(/\n/)) {
    const m = linha.match(/^[^:]{2,60}?:\s*(.*)$/);
    if (!m) {
      // Sem os dois-pontos: "Telefone 83999999999", "CPF 000.000.000-00", "Vencimento dia 10"
      const sem = linha.replace(/^[\s📌•*-]+/u, '').match(/^(telefone|fone|celular|cel|tel|whatsapp|zap|cpf|cnpj|vencimento|plano)\b\s*[-–=]?\s*(.*\d.*)$/i);
      if (sem) {
        const campo = CAMPOS_FICHA.find(([, re]) => re.test(u.normalizar(sem[1])));
        if (campo && !lido[campo[0]]) lido[campo[0]] = sem[2].trim().slice(0, 200);
      }
      continue;
    }
    const rotulo = u.normalizar(linha.slice(0, linha.indexOf(':'))).replace(/[^a-z ]/g, ' ').trim();
    const valor = m[1].trim();
    const campo = CAMPOS_FICHA.find(([, re]) => re.test(rotulo));
    if (campo && valor && !lido[campo[0]]) lido[campo[0]] = valor.slice(0, 200);
  }
  return lido;
}
// Pedaço solto da ficha, sem rótulo (equipe manda em várias mensagens):
// CPF válido, telefone, ou ponto de referência ("perto da caixa d'água...")
function lerFichaSolta(texto, pc) {
  const lido = {};
  const bruto = String(texto || '').trim();
  const doc = ent.extrairDoc(bruto);
  if (doc && !pc.cpf) lido.cpf = doc;
  const semDoc = doc ? bruto.replace(/\d[\d.\-\/ ]{9,20}\d/g, (x) => (u.soDigitos(x) === doc ? ' ' : x)) : bruto;
  const tel = (semDoc.match(/(?:\+?55\s?)?\(?\d{2}\)?\s?9?\s?\d{4}[\s-]?\d{4}|\b9\d{4}[\s-]?\d{4}\b/) || [])[0];
  if (tel && !pc.telefone) lido.telefone = tel;
  const n = u.normalizar(bruto);
  if (!Object.keys(lido).length && !/\d{5}/.test(bruto) && /\b(perto|proximo|ao lado|vizinh|depois d|antes d|em frente|frente|atras|esquina|caixa d|igreja|escola|posto|mercad|sitio|rua|avenida|travessa|vila|bairro|comunidade)/.test(n)) {
    if (pc.endereco && !pc.referencia) lido.referencia = bruto.slice(0, 200);
    else if (!pc.endereco) lido.endereco = bruto.slice(0, 200);
  }
  return lido;
}
// Parece uma ficha: pelo menos `min` campos reconhecidos (para a ficha inteira, nome e CPF)
function ehFicha(texto, min) {
  const lido = lerFicha(texto);
  return min ? Object.keys(lido).length >= min : Boolean(lido.nome && lido.cpf);
}
// O que falta ou está errado na ficha: { campo, msg } ou null
function conferirFicha(pc) {
  if (!pc.nome || pc.nome.trim().split(/\s+/).length < 2) return { campo: 'nome', msg: 'Qual o *nome completo* do cliente?' };
  const doc = u.soDigitos(pc.cpf);
  if (!((doc.length === 11 && u.cpfValido(doc)) || (doc.length === 14 && u.cnpjValido(doc)))) {
    pc.cpf = '';
    return { campo: 'cpf', msg: 'Esse *CPF* não está válido 🤔 Me manda o CPF (ou CNPJ) certinho.' };
  }
  pc.cpf = doc;
  if (!pc.endereco || pc.endereco.length < 4) return { campo: 'endereco', msg: 'Qual o *endereço* (com ponto de referência)?' };
  let tel = u.soDigitos(pc.telefone);
  if (tel.length > 11 && tel.startsWith('55')) tel = tel.slice(2);
  if (tel.length < 10 || tel.length > 11) { pc.telefone = ''; return { campo: 'telefone', msg: 'Qual o *telefone para contato* com DDD? (ex.: 83999999999)' }; }
  pc.telefone = tel;
  const dia = Number((String(pc.vencimento || '').match(/\d{1,2}/) || [])[0]);
  if (!(dia >= 1 && dia <= 31)) { pc.vencimento = ''; return { campo: 'vencimento', msg: 'Qual o *dia do vencimento* do boleto? (ex.: *15*)' }; }
  pc.vencimento = String(dia);
  if (!pc.plano && !cfg.precadastro.planoId) return { campo: 'plano', msg: 'Qual o *plano*? (ex.: *300 MB*)' };
  return null;
}
function resumoFicha(pc) {
  const tel = pc.telefone.length === 11 ? pc.telefone.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3') : pc.telefone.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3');
  return [
    `👤 Nome: ${pc.nome}`,
    `🪪 ${pc.cpf.length === 14 ? 'CNPJ' : 'CPF'}: ${u.formatarDoc(pc.cpf)}`,
    `📍 Endereço: ${pc.endereco}`,
    pc.referencia ? `🧭 Referência: ${pc.referencia}` : null,
    `📞 Telefone: ${tel}`,
    `📅 Vencimento: dia ${pc.vencimento}`,
    pc.plano ? `📶 Plano: ${pc.plano}` : null,
  ].filter(Boolean).join('\n');
}

// Opções clicáveis (no WhatsApp viram enquete). "valor" é o que o fluxo entende;
// o cliente também pode digitar o número.
// "Finalizar atendimento": aparece nos menus e também vale digitando "finalizar"/"encerrar" em qualquer etapa
const FINALIZAR = { valor: 'f', texto: '✅ Finalizar atendimento', chave: /\b(finaliz|encerr|era so isso|so isso mesmo|nada mais)/ };
const QUER_FINALIZAR = /^(f|finalizar|finaliza|finalizado|encerrar|encerra|encerrado|pode (finalizar|encerrar)|(finalizar|encerrar) (o )?atendimento)$/;

const OP = {
  menu: [
    { valor: '1', texto: '💰 Boleto e liberação da internet' },
    { valor: '2', texto: '🛠️ Problema na internet' },
    { valor: '3', texto: '🚀 Quero ser cliente' },
    { valor: '4', texto: '👤 Falar com um atendente' },
    FINALIZAR,
  ],
  pesquisa: [
    // Em ordem crescente: quem responde com o número digita a própria nota ("5" = Ótimo)
    { valor: 'nota1', texto: 'Péssimo 😞' },
    { valor: 'nota2', texto: 'Ruim 😕' },
    { valor: 'nota3', texto: 'Regular 😐' },
    { valor: 'nota4', texto: 'Bom 🙂' },
    { valor: 'nota5', texto: 'Ótimo 🤩' },
  ],
  confirmarDoc: [
    { valor: 's', texto: '✅ Sim, é esse', chave: /^(sim|isso|sou eu|e eu|pode|pode sim|pode usar|esse mesmo|esse|mesmo|correto|exato|confirmo|ok)\b/ },
    { valor: 'o', texto: '🔄 Não, usar outro CPF', chave: /\b(outro|outra|diferente|trocar|mudar|nao sou|nao e)\b|^nao\b/, prioridade: -1 },
    { valor: 'v', texto: '⬅️ Voltar' },
  ],
  uso: [
    { valor: '1', texto: '🏠 Casa (redes sociais, vídeos, estudo)', chave: /\b(casa|familia|redes? socia|instagram|whats|youtube|video|estud|escola|basic|normal|simples|celular)/ },
    { valor: '2', texto: '🎮 Jogos e streaming pesado', chave: /\b(jog|game|gamer|stream|netflix|filme|serie|live|twitch|iptv|download)/ },
    { valor: '3', texto: '💼 Trabalho / empresa', chave: /\b(trabalh|empresa|escritorio|home office|loja|comercio|negocio|camera|maquininha)/ },
    { valor: '4', texto: '🤷 Ainda não sei', chave: /\b(nao sei|sei la|tanto faz|qualquer|depende)\b/, prioridade: -1 },
  ],
  problema: [
    { valor: '1', texto: '🚫 Estou sem internet', chave: /\b(sem internet|nao (funciona|pega|conecta|esta funcionando|tem internet)|caiu|parou|sem sinal|nada funciona|apagou|sem conexao)/ },
    { valor: '2', texto: '🐢 Internet lenta', chave: /\b(lent|devagar|travando|trava|ruim|fraca|demora|nao carrega|velocidade)/ },
    { valor: '3', texto: '📶 Internet caindo / oscilando', chave: /\b(caindo|cai toda|cai (direto|muito|toda hora|de vez em quando)|oscil|instavel|desconect|vai e volta|volta e cai|cai e volta|cai mas volta)/, prioridade: -1 },
    { valor: '4', texto: '🔑 Trocar nome ou senha do Wi-Fi', chave: /\b(senha|nome da rede|nome do wifi|trocar (o )?wifi)\b/, prioridade: -2 },
    { valor: '5', texto: '🔧 Outro problema', chave: /\b(outro|outra coisa|diferente|nenhum desses|nenhuma dessas)\b/ },
    { valor: 'v', texto: '⬅️ Voltar' },
    FINALIZAR,
  ],
  luz: [
    { valor: 's', texto: '🔴 Sim, tem luz vermelha', chave: /^(sim|tem|tem sim|esta vermelh|vermelh)|\bvermelh|\blos\b.*\b(acesa|aceso|piscando)/ },
    { valor: 'n', texto: '🟢 Não, está tudo verde', chave: /^(nao|nenhuma|tudo verde|verde|normal|tudo normal|esta normal|nao tem)\b|^(?!.*vermelh).*\bverd(e|es|inho|inha|inhos|inhas)\b|\b(nenhuma|nao tem( nenhuma)?|sem) (luz )?vermelh/, prioridade: -0.5 },
    { valor: 'd', texto: '⚫ O aparelho está desligado', chave: /\b(deslig|apagad|nao liga|nao acende|sem luz(?! vermelh)|nenhuma luz(?! vermelh)|luz nenhuma|tudo apagado|sem energia|faltou energia)/, prioridade: -1 },
    { valor: 'x', texto: '🤷 Não sei ver', chave: /\b(nao sei|sei la|nao entendi|como (eu )?(vejo|sei|olho)|onde (fica|vejo)|nao consigo ver|nao achei)/, prioridade: -2 },
  ],
  reiniciou: [
    { valor: 's', texto: '✅ Já fiz e não resolveu', chave: /^(sim|ja|reiniciei|desliguei|fiz|varias vezes)\b|\bja (reiniciei|desliguei|fiz|tentei|tirei)\b/, prioridade: -1 },
    { valor: 'n', texto: '🔌 Ainda não fiz', chave: /^(nao|ainda nao|nunca)\b|\bcomo (faz|faco|reinicia)\b|\bvou (fazer|reiniciar|tentar|testar|desligar)\b/ },
  ],
  resolveu: [
    { valor: 's', texto: '✅ Voltou', chave: /^(sim|voltou|funcionou|resolveu|resolvido|deu certo|esta funcionando|funcionando|normalizou|ja voltou|ja esta|agora (sim|foi|voltou|funcionou|esta))\b/ },
    { valor: 'n', texto: '❌ Não voltou', chave: /^(nao|ainda nao|continua|nada|nem|mesma coisa|piorou)\b|\bnao (voltou|funcionou|resolveu|deu certo)\b|\bcontinua\b/, prioridade: -1 },
  ],
  osAberta: [
    { valor: 'a', texto: '📋 Quero falar sobre esse chamado', chave: /\b(esse|mesmo|acompanh|andamento|quando|previs|demora|vem|vai vir|vira|tecnico|ainda|continua|nada)\b/ },
    { valor: 'o', texto: '🆕 É outro problema', chave: /\b(outro|outra|diferente|novo|nova)\b/, prioridade: 1 },
    { valor: 'v', texto: '⬅️ Voltar' },
  ],
  bloqueado: [
    { valor: 'p', texto: '🔓 Liberar minha internet (liberação de confiança)', chave: /\b(liber|confianca|promessa|desbloq)/ },
    { valor: 'b', texto: '📄 Receber o boleto', chave: /\b(boleto|fatura|pagar|pix|segunda via)\b/ },
    { valor: 'c', texto: '🛠️ Não é isso, continuar o suporte', chave: /\b(suporte|continuar|tecnico|nao e isso|outro problema)\b/ },
    FINALIZAR,
  ],
  acordo: [
    { valor: 'a', texto: '🤝 Quero negociar', chave: /\b(sim|quero|acordo|negoci|parcel|proposta|desconto|voltar|aceito|pode ser|bora)\b/ },
    { valor: 'b', texto: '📄 Só quero ver meus boletos', chave: /\b(boletos?|faturas?|segunda via|ver|pix|pagar tudo)\b/, prioridade: -0.5 },
    { valor: 'n', texto: '⏭️ Agora não', chave: /^(nao|agora nao|depois|outra hora|nao quero|mais tarde)\b/, prioridade: -1 },
  ],
  financeiro: [
    { valor: '1', texto: '📄 Receber o boleto (2ª via)', chave: /\b(boleto|fatura|segunda via|pix|chave|qr ?code|copia e cola|codigo|linha digitavel|pagar)\b/ },
    { valor: '2', texto: '🔓 Liberar minha internet (liberação de confiança)', chave: /\b(liber|confianca|promessa|desbloq)/ },
    { valor: 'v', texto: '⬅️ Voltar' },
    { valor: '9', texto: '👤 Falar com um atendente' },
    { valor: '0', texto: '↩️ Menu inicial' },
    FINALIZAR,
  ],
  // Menu dos técnicos (números em TECNICO_NUMEROS)
  tecnico: [
    { valor: 'c', texto: '🔎 Consultar cliente', chave: /\b(consult|cliente|cadastro|dados|endereco)/ },
    { valor: 'o', texto: '📶 Ver se está online', chave: /\b(online|offline|conexao|conectad|caiu|acesso|sinal)\b/ },
    { valor: 'r', texto: '🛠️ Criar ocorrência', chave: /\b(ocorrencia|chamado|os|ordem de servico|abrir)\b/ },
    { valor: 'u', texto: '✏️ Atualizar telefone ou referência', chave: /\b(atualiz|alter|mudar|muda|trocar|troca|corrig)\w*|\b(telefone|referencia)\b/ },
    { valor: 'a', texto: '👤 Falar com atendente', chave: /\b(atendente|falar|pessoa|humano|ajuda)\b/ },
  ],
  // Menu da equipe (números em ATENDENTE_NUMEROS)
  equipe: [
    { valor: 'c', texto: '💰 Fechar o caixa', chave: /\b(caixa|fechar|fechamento|relatorio|recebi(dos|mentos)?|pagamentos)\b/ },
    { valor: 'p', texto: '📝 Cadastrar cliente', chave: /\b(pre ?-?cadastro|cadastr\w*|cliente novo|novo cliente)\b/ },
    { valor: 'a', texto: '👤 Falar com atendente', chave: /\b(atendente|falar|pessoa|humano|ajuda)\b/ },
  ],
};

// Arte com os planos e a indicação de plano conforme o uso que o cliente escolheu
const PLANOS_IMAGEM = require('path').join(__dirname, '..', 'midia', 'planos.jpg');
const INDICACAO = {
  1: { plano: '300 MB', preco: 'R$ 49,90', texto: 'Para redes sociais, vídeos e estudo, o *300 MB* dá conta de tudo com folga, e é o nosso plano *mais popular*! 💙' },
  2: { plano: '500 MB', preco: 'R$ 69,90', texto: 'Para jogos e streaming, o ideal é o *500 MB*: menos travadas, ping mais baixo e filme em alta qualidade sem carregar. 🎮🍿 Se a casa tiver muita gente conectada ao mesmo tempo, o *600 MB* é ainda melhor.' },
  3: { plano: '600 MB', preco: 'R$ 79,90', texto: 'Para trabalho e empresa, o *600 MB* garante estabilidade em reuniões, envio de arquivos e vários aparelhos ligados ao mesmo tempo. 💼' },
  4: { plano: '300 MB', preco: 'R$ 49,90', texto: 'Sem problema! Para começar, o *300 MB* é o nosso plano *mais popular* e atende muito bem o dia a dia. Nossa equipe te ajuda a escolher o ideal. 😉' },
};

// Sem suporte a enquete (ex.: simulador), vira lista numerada
function perguntarComoTexto(enviar) {
  return (chatId, pergunta, opcoes) =>
    enviar(
      chatId,
      `${pergunta.replace(/Toque (em uma opção|em uma das opções|no contrato desejado|no problema que mais parece com o seu)/, 'Responda com o número')}\n\n` +
        opcoes.map((o, i) => `*${i + 1}* - ${o.texto}`).join('\n')
    );
}

const queda = require('./queda');
function criarFluxo({
  enviar, enviarImagem, perguntar, aoTransferir = async () => {}, aoOcorrencia = async () => {}, aoPendencia = async () => {}, log = console.log, estado = criarEstado(),
  // Número de telefone real da conversa (no WhatsApp, IDs @lid precisam ser convertidos)
  numeroDoChat = async (chatId) => String(chatId).split('@')[0].replace(/\D/g, ''),
  // Conversa com o outro WhatsApp da própria empresa: conta como equipe (pode fechar qualquer caixa)
  daEmpresa = () => false,
  // (opcional) Transforma um HTML em PDF e envia como documento: (chatId, html, nomeArquivo, legenda)
  enviarPdf = null,
  // (opcional) Último atendimento humano encerrado dessa conversa: { encerradoEm, como } ou null
  ultimoAtendimento = () => null,
  // (opcional) Cliente avaliou o atendimento: (chatId, { nota, comentario })
  aoAvaliar = () => {},
  // (opcional) Chegou foto de comprovante: (chatId, { lerImagem, msgId, doc, contrato }) para conferir com as faturas
  aoComprovante = () => {},
}) {
  const perguntarBase = perguntar || perguntarComoTexto(enviar);
  // Guarda as opções da última pergunta, para entender respostas escritas/faladas ("já reiniciei", "sim")
  perguntar = (chatId, pergunta, opcoes) => {
    const ss = sessoes.get(chatId);
    if (ss) { ss.opcoes = opcoes; ss.opcoesEtapa = ss.etapa; }
    return perguntarBase(chatId, pergunta, opcoes);
  };
  const menu = async (chatId, pergunta = 'Como posso te ajudar? Toque em uma opção 👇') => perguntar(chatId, pergunta, OP.menu);
  const menuFin = async (chatId, pergunta = 'O que você precisa? 👇') => perguntar(chatId, pergunta, OP.financeiro);
  // Conversas em andamento: ficam salvas em arquivo para continuar de onde pararam se o bot reiniciar
  const sessoes = new Map(Object.entries(estado.ler('sessoes', {})).map(([id, ss]) => [id, restaurarSessao(ss)]));
  function salvarSessoes() {
    const lista = {};
    for (const [id, ss] of sessoes) lista[id] = { ...ss, opcoes: ss.opcoes && ss.opcoes.map(({ valor, texto }) => ({ valor, texto })) };
    estado.gravar('sessoes', lista);
  }

  // ---- LGPD: controle de consultas por WhatsApp ----
  function podeConsultar(chatId, doc) {
    const hoje = u.agoraLocal().hojeISO;
    const reg = estado.ler('consultas', {});
    const r = reg[chatId] && reg[chatId].dia === hoje ? reg[chatId] : { dia: hoje, docs: [] };
    if (!r.docs.includes(doc)) {
      if (r.docs.length >= cfg.limiteDocsDia) return false;
      r.docs.push(doc);
    }
    // guarda só o dia de hoje (limpa os antigos)
    const novo = {};
    for (const [id, v] of Object.entries(reg)) if (v.dia === hoje) novo[id] = v;
    novo[chatId] = r;
    estado.gravar('consultas', novo);
    return true;
  }

  // ---- pausa (atendente humano) ----
  function pausar(chatId, horas = cfg.pausaHumanoHoras) {
    estado.setPausa(chatId, Date.now() + horas * 3600000);
    sessoes.delete(chatId);
    cancelarLembrete(chatId);
    salvarSessoes();
  }

  // ---- lembrete quando o cliente some no meio do fluxo ----
  const lembretes = new Map(); // chatId -> timer
  const TEXTO_LEMBRETE = {
    doc: 'É só me mandar o *CPF de quem está no nome do boleto* que eu continuo. 😊',
    contrato: 'É só responder com o número do contrato que eu continuo. 😊',
    verificar: 'É só me mandar os *4 últimos números do telefone* ou o *nome da rua/sítio* do seu cadastro (ou digite *pular*) que eu continuo. 😊',
    confirmar_doc: 'É só responder com o número de uma das opções acima que eu continuo. 😊',
    suporte_desc: 'É só me contar o que está acontecendo (pode ser áudio) que eu registro seu chamado. 😊',
    venda_local: 'É só me dizer sua cidade e bairro que eu continuo seu cadastro. 😊',
    venda_nome: 'É só me dizer seu nome que eu continuo seu cadastro. 😊',
  };
  function cancelarLembrete(chatId) {
    clearTimeout(lembretes.get(chatId));
    lembretes.delete(chatId);
  }
  function agendarLembrete(chatId) {
    cancelarLembrete(chatId);
    const s = sessoes.get(chatId);
    // Só no meio de um fluxo (não no menu nem no "precisa de mais alguma coisa?")
    if (!s || !cfg.lembreteMin || s.etapa === 'menu' || s.etapa === 'financeiro' || s.etapa.startsWith('equipe_') || s.etapa.startsWith('tec_')) return;
    const etapa = s.etapa;
    const timer = setTimeout(async () => {
      const atual = sessoes.get(chatId);
      if (!atual || atual.etapa !== etapa || estaPausado(chatId)) return;
      try {
        if (!atual.lembrado) {
          atual.lembrado = true;
          await enviar(chatId, `Ainda está por aí? ${TEXTO_LEMBRETE[etapa] || 'É só responder com o número de uma das opções acima que eu continuo. 😊'}`);
          agendarLembrete(chatId);
        } else {
          sessoes.delete(chatId);
          lembretes.delete(chatId);
          salvarSessoes();
          await enviar(chatId, 'Como não tive resposta, vou encerrar por aqui. Quando precisar, é só mandar uma mensagem! 👋');
        }
      } catch (e) {
        log(`[lembrete] ${e.message}`);
      }
    }, cfg.lembreteMin * 60000);
    if (timer.unref) timer.unref();
    lembretes.set(chatId, timer);
  }
  function retomar(chatId) {
    estado.tirarPausa(chatId);
    sessoes.delete(chatId);
  }
  function estaPausado(chatId) {
    const ate = estado.pausaAte(chatId);
    if (!ate) return false;
    if (Date.now() > ate) {
      estado.tirarPausa(chatId);
      return false;
    }
    return true;
  }

  // Por que a conversa foi para o atendente (aparece no painel e nos relatórios)
  function categoriaDe(s) {
    const e = (s && (s.destino || s.etapa)) || '';
    if (/financeiro|contrato|doc|verificar|confirmar_doc|promessa|acordo/.test(e)) return 'financeiro';
    if (/suporte/.test(e)) return 'suporte';
    if (/venda|contratar/.test(e)) return 'contratar';
    return undefined;
  }
  async function transferir(chatId, avisar = true, info = {}) {
    if (avisar) await enviar(chatId, u.dentroDoHorario() ? MSG.atendenteDentro : MSG.atendenteFora());
    const s = sessoes.get(chatId);
    const motivo = `${info.motivo || 'pediu atendente'}${u.dentroDoHorario() ? '' : ' (fora do horário)'}`;
    pausar(chatId);
    log(`[atendente] conversa ${chatId} transferida para humano`);
    registrar(`[atendente] ${chatId} passou para o atendente (motivo: ${motivo})`);
    await aoTransferir(chatId, { motivo, categoria: info.categoria || categoriaDe(s) });
    // Cliente que já tem O.S. aberta: a equipe vê nas notas qual é (para não abrir outra)
    if (s && s.etapa === 'os_aberta' && (s.osAbertas || []).length) {
      await aoPendencia(chatId, `Cliente já tem chamado aberto no SGP (não foi aberto outro):\n${s.osAbertas.map((o) => `Nº ${o.numero}${o.status ? ` (${o.status})` : ''}${o.data ? ` - aberto em ${u.dataBR(o.data)}` : ''}${o.conteudo ? ` - ${o.conteudo}` : ''}`).join('\n')}`, 'cliente com O.S. já aberta').catch(() => {});
    }
  }

  // Conversa com atendente encerrada há pouco (ou que nunca foi encerrada, só venceu a pausa)?
  // Devolve um texto curto ("8 min depois") ou null. "#bot" e "religar bot" no painel não contam: ali a equipe quis o bot.
  async function continuaComAtendente(chatId) {
    const ult = await Promise.resolve(ultimoAtendimento(chatId)).catch(() => null);
    if (!ult || !ult.encerradoEm || ['#bot', 'bot religado no painel'].includes(ult.como)) return null;
    // Pausa venceu sem nenhum atendente ter respondido: aí o bot pode ajudar normalmente
    if (ult.como === 'bot voltou' && !ult.primeiraRespostaEm) return null;
    const horas = ult.como === 'bot voltou' ? cfg.voltaAtendenteAbertoHoras : cfg.voltaAtendenteHoras;
    const passou = Date.now() - ult.encerradoEm;
    if (!horas || passou > horas * 3600000) return null;
    const min = Math.round(passou / 60000);
    return min < 90 ? `${min} min depois` : `${Math.round(min / 60)}h depois`;
  }

  // ---------- Pesquisa de satisfação ----------
  // A nota é do ATENDENTE (pessoa), não do bot: só vai quando um atendente assumiu e conversou
  // Quando o cliente mandou a última mensagem (para não mandar a pesquisa por cima de uma mensagem nova)
  const chegadas = new Map();
  const marcarChegada = (chatId) => { chegadas.set(chatId, Date.now()); if (chegadas.size > 5000) chegadas.delete(chegadas.keys().next().value); };
  // Pesquisas esperando nota (1 hora): a nota vale mesmo se chegar depois de outra mensagem do cliente
  const pesquisasAbertas = new Map();
  async function pesquisar(chatId, nomeAtendente = '') {
    if (!cfg.pesquisa || estaPausado(chatId) || !String(nomeAtendente).trim()) return;
    // O cliente escreveu logo depois do encerramento ("paguei", comprovante...): a conversa não acabou, sem pesquisa
    // (a pesquisa sai 4-5s depois do encerramento; mensagem chegada nesse intervalo = depois de encerrar)
    if (Date.now() - (chegadas.get(chatId) || 0) < 3500) { registrar(`[pesquisa] ${chatId}: não enviada, o cliente mandou mensagem logo depois do encerramento`); return; }
    if ((await ehTecnico(chatId)) || (await ehEquipe(chatId))) return;
    const s = novaSessao(chatId);
    s.etapa = 'pesquisa';
    s.pesquisaEm = Date.now();
    salvarSessoes();
    pesquisasAbertas.set(chatId, Date.now());
    registrar(`[pesquisa] ${chatId}: pesquisa de satisfação enviada`);
    const quem = String(nomeAtendente).trim().split(/\s+/)[0];
    await perguntar(chatId, `⭐ *Como foi o seu atendimento com ${quem}?*\nResponda com uma nota de *1 a 5*. Leva só um segundo e ajuda a gente a melhorar! 💙\n\n✍️ Se quiser, escreva junto o que achou. Ex.: *5 resolveu rápido* ou *3 demorou pra responder*`, OP.pesquisa);
  }
  // ---------- Pesquisa pós-visita técnica ----------
  const OP_POSVISITA = [
    { valor: '1', texto: '✅ Sim, ficou resolvido', chave: /^(1|sim|s|resolv|funcionando|ta funcionando|esta funcionando|ok|tudo certo|ficou bom|otimo|beleza|show|perfeito)\b/ },
    { valor: '2', texto: '❌ Não, o problema continua', chave: /^(2|nao|n)\b|continua|ainda nao|nao resolv|nao funciona|piorou|mesmo problema|caindo/ },
  ];
  async function iniciarPosVisita(chatId, { protocolo, texto }) {
    const s = novaSessao(chatId);
    s.etapa = 'posvisita';
    s.posVisita = { protocolo };
    s.posVisitaEm = Date.now();
    salvarSessoes();
    registrar(`[pós-visita] ${chatId}: pesquisa enviada (ocorrência ${protocolo})`);
    await perguntar(chatId, texto, OP_POSVISITA);
  }
  async function etapaPosVisita(chatId, s, texto, { naoTexto, audioFalhou }) {
    if (naoTexto || audioFalhou) return 'nao_era';
    const t = u.normalizar(texto);
    const protocolo = (s.posVisita || {}).protocolo || '';
    if (s.etapa === 'posvisita') {
      const nao = OP_POSVISITA[1].chave.test(t);
      const sim = !nao && OP_POSVISITA[0].chave.test(t);
      if (nao) {
        sessoes.delete(chatId);
        require('./rotinas').registrarResposta(chatId, { protocolo, resolveu: false, comentario: String(texto).slice(0, 300) });
        registrar(`[pós-visita] ${chatId}: problema NÃO resolvido depois da visita (ocorrência ${protocolo})`);
        await enviar(chatId, 'Poxa, sinto muito! 😔 Já vou passar para a nossa equipe ver o que aconteceu e resolver com você.');
        await transferir(chatId, !u.dentroDoHorario(), { motivo: `problema continua depois da visita técnica (ocorrência ${protocolo})` });
        return;
      }
      if (sim) {
        s.etapa = 'posvisita_nota';
        await enviar(chatId, 'Que bom! 🎉 De *1 a 5*, que nota você dá para a visita do nosso técnico? (pode escrever junto o que achou)');
        return;
      }
      return 'nao_era';
    }
    if (s.etapa === 'posvisita_nota') {
      const lido = notaDe(texto);
      if (!lido) return 'nao_era';
      sessoes.delete(chatId);
      require('./rotinas').registrarResposta(chatId, { protocolo, resolveu: true, nota: lido.nota, comentario: lido.resto || '' });
      registrar(`[pós-visita] ${chatId}: nota ${lido.nota} para a visita (ocorrência ${protocolo})`);
      await enviar(chatId, lido.nota >= 4 ? 'Obrigado pela avaliação! 💙 Qualquer coisa, é só chamar.' : 'Obrigado por avaliar. 🙏 Vamos passar seu retorno para a equipe melhorar.');
      return;
    }
    return 'nao_era';
  }
  // Lê a nota e, se veio junto, o comentário ("5 muito rápido", "3, demorou pra responder", "⭐⭐⭐⭐ bom")
  function notaDe(texto) {
    const bruto = String(texto || '').trim();
    const v = bruto.match(/^nota([1-5])$/);
    if (v) return { nota: Number(v[1]), resto: '' };
    const estrelas = (bruto.match(/⭐/g) || []).length;
    if (estrelas >= 1 && estrelas <= 5 && !/\d/.test(bruto)) return { nota: estrelas, resto: bruto.replace(/⭐/g, '').trim() };
    const t = u.normalizar(bruto);
    // Número no começo: "5", "nota 4", "4 estrelas", "dou 5", e o que vier depois é comentário
    const n = bruto.match(/^\s*(?:nota\s*|dou\s*(?:um|uma|nota)?\s*|daria\s*(?:um|uma)?\s*)?([1-5])(?![\d,.]\d)(?:\s*(?:estrelas?|de\s*5|\/\s*5))?\s*[-–—,.:!;)]*\s*([\s\S]*)$/i);
    if (n) return { nota: Number(n[1]), resto: n[2].trim() };
    const palavras = [
      [5, /^(otimo|excelente|perfeito|maravilhoso|nota (dez|10)|10|top|muito bom|show)\b/],
      [4, /^(bom|boa|gostei|legal)\b/], [3, /^(regular|mais ou menos|razoavel)\b/],
      [2, /^(ruim|demorado|demorou)\b/], [1, /^(pessimo|horrivel|muito ruim)\b/],
    ];
    // Nota por palavra só em resposta curta e que não seja agradecimento/despedida
    // ("Ok eu que agradeço", "bom dia, obrigado" não são nota: antes viravam 3 e 4)
    if (t.split(' ').length > 3 || /\b(agradec\w*|obrigad\w*|valeu|vlw|tchau|ate mais|bom dia|boa tarde|boa noite|de nada|amem|deus)\b/.test(t)) return null;
    for (const [nota, re] of palavras) if (re.test(t)) return { nota, resto: '' };
    return null;
  }
  const comentarioValido = (t) => String(t || '').replace(/[^\p{L}\p{N}]/gu, '').length >= 4;
  async function etapaPesquisa(chatId, s, texto, { naoTexto, audioFalhou }) {
    if (s.etapa === 'pesquisa_coment') {
      const t = String(texto || '').trim();
      // Corrigiu a nota logo depois (mandou "1", apagou e mandou "5"): vale a nota nova, não vira comentário
      const outra = !naoTexto && !audioFalhou && t.length <= 12 ? notaDe(t) : null;
      if (outra && !outra.resto && Date.now() - (s.visto || 0) < 3 * 60000) {
        registrar(`[pesquisa] ${chatId}: corrigiu a nota de ${s.nota} para ${outra.nota}`);
        s.etapa = 'pesquisa';
        return etapaPesquisa(chatId, s, t, { naoTexto, audioFalhou });
      }
      sessoes.delete(chatId);
      if (naoTexto || audioFalhou || !t) return 'nao_era_nota';
      // Comentário opcional (nota 4 ou 5): pedido, agradecimento ou outro assunto não vira comentário
      if (s.comentOpcional && (ent.detectarIntencao(t) || ent.querAtendente(t) || ent.ehAgradecimento(t) || ent.ehCumprimento(t) || !comentarioValido(t))) {
        if (ent.ehAgradecimento(t)) return undefined; // "obrigado": encerra sem mandar mais nada
        return 'nao_era_nota';
      }
      aoAvaliar(chatId, { nota: s.nota, comentario: t.slice(0, 500) });
      registrar(`[pesquisa] ${chatId}: comentário recebido`);
      await enviar(chatId, 'Recebido! 🙏 Obrigado por contar pra gente: seu comentário vai direto para a equipe.');
      // Nota baixa e já pedindo algo ("quero falar com alguém"): segue o atendimento normal
      if (!s.comentOpcional && (ent.querAtendente(t) || ent.detectarIntencao(t))) return 'nao_era_nota';
      return undefined;
    }
    const lido = naoTexto || audioFalhou ? null : notaDe(texto);
    if (!lido) return 'nao_era_nota';
    const { nota } = lido;
    const comentario = comentarioValido(lido.resto) ? lido.resto.slice(0, 500) : '';
    pesquisasAbertas.delete(chatId);
    aoAvaliar(chatId, { nota, comentario });
    registrar(`[pesquisa] ${chatId}: nota ${nota}${comentario ? ' com comentário' : ''}`);
    if (comentario) {
      sessoes.delete(chatId);
      return enviar(chatId, nota >= 4 ? `Obrigado pela nota ${nota} e pelo comentário! 💙 Conte sempre com a gente.` : 'Obrigado pela nota e por explicar o que aconteceu. 🙏 Sua mensagem vai direto para a equipe.');
    }
    s.etapa = 'pesquisa_coment';
    s.nota = nota;
    s.comentOpcional = nota >= 4;
    s.visto = Date.now();
    salvarSessoes();
    if (nota <= 3) return enviar(chatId, 'Obrigado pela sinceridade. 🙏\n\n✍️ *Conta pra gente o que não foi bom?* É só escrever aqui embaixo ou mandar um áudio. Sua resposta vai direto para a equipe.');
    return enviar(chatId, `${nota === 5 ? 'Que bom! Obrigado pela nota 5 ⭐' : 'Obrigado pela avaliação! 😊'}\n\n✍️ Quer deixar um comentário? É só escrever aqui embaixo o que achou _(opcional)_.`);
  }

  function novaSessao(chatId) {
    const s = { etapa: 'menu', tentativas: 0, visto: Date.now() };
    sessoes.set(chatId, s);
    return s;
  }

  // ---- entrada principal ----
  async function receber(chatId, texto, opcoes = {}) {
    if (estaPausado(chatId)) return;
    cancelarLembrete(chatId);
    const antes = sessoes.get(chatId);
    const etapaAntes = antes ? antes.etapa : '(nova conversa)';
    const tipo = opcoes.audio ? 'áudio transcrito' : opcoes.audioFalhou ? 'áudio NÃO entendido' : opcoes.naoTexto ? 'mídia' : 'texto';
    registrar(`[entrada] ${chatId} | etapa: ${etapaAntes} | ${tipo}: "${resumo(texto)}"`);
    if (!opcoes.naoTexto && !opcoes.audioFalhou && texto) {
      registrar(`[entendi] intenção: ${ent.detectarIntencao(texto) || '-'} | pede atendente: ${ent.querAtendente(texto) ? 'sim' : 'não'} | irritado: ${ent.ehIrritado(texto) ? 'sim' : 'não'} | agradecimento: ${ent.ehAgradecimento(texto) ? 'sim' : 'não'}`);
    }
    try {
      await receberInterno(chatId, texto, opcoes);
    } catch (e) {
      log(`[erro] ${chatId}: ${e.message}`);
      await enviar(chatId, MSG.erroSistema);
      await transferir(chatId, false, { motivo: 'erro no sistema do bot' });
    }
    if (!estaPausado(chatId)) agendarLembrete(chatId);
    salvarSessoes();
    const depois = sessoes.get(chatId);
    registrar(`[etapa] ${chatId} | ${etapaAntes} → ${estaPausado(chatId) ? 'COM O ATENDENTE (bot pausado)' : depois ? depois.etapa : '(conversa encerrada)'}`);
  }

  async function receberInterno(chatId, texto, { naoTexto = false, audio = false, audioFalhou = false, tipo = '', encaminhada = false, lerImagem = null, msgId = '' } = {}) {
    let s = sessoes.get(chatId);
    const expirou = s && Date.now() - s.visto > cfg.sessaoMin * 60000;

    // Técnico: menu próprio (consultar cliente, online, ocorrência, atendente)
    if (await ehTecnico(chatId)) return receberTecnico(chatId, s && !expirou ? s : null, texto, { naoTexto, audioFalhou, tipo, lerImagem, encaminhada });
    // Número da equipe: menu próprio (fechar caixa, pré-cadastro, atendente), nunca o de cliente
    if (await ehEquipe(chatId)) return receberEquipe(chatId, s && !expirou ? s : null, texto, { naoTexto, audioFalhou });

    // Aviso geral ligado no painel: quem reclamar que a internet caiu recebe a mensagem (uma vez) e o atendimento segue
    if (!naoTexto && !audioFalhou && texto) {
      const aviso = queda.mensagemDoAviso(chatId, u.normalizar(texto));
      if (aviso) { log(`[aviso geral] ${chatId}: recebeu o aviso de problema geral`); await enviar(chatId, aviso); }
    }

    // Pesquisa depois da visita técnica (enviada pelo painel com confirmação do atendente): vale por 2 dias
    if (s && String(s.etapa || '').startsWith('posvisita') && Date.now() - (s.posVisitaEm || 0) < 2 * 86400000) {
      const r = await etapaPosVisita(chatId, s, texto, { naoTexto, audioFalhou });
      if (r !== 'nao_era') return;
      sessoes.delete(chatId);
      s = null;
    }

    // Pesquisa de satisfação depois do atendimento: espera a nota por 1 hora
    if (s && (s.etapa === 'pesquisa' || s.etapa === 'pesquisa_coment') && Date.now() - (s.pesquisaEm || 0) < 3600000) {
      const r = await etapaPesquisa(chatId, s, texto, { naoTexto, audioFalhou });
      if (r !== 'nao_era_nota') return;
      sessoes.delete(chatId); // não respondeu a pesquisa: segue como conversa normal
      s = null;
    }

    // Nota que chegou depois de outra mensagem (ex.: "paguei" e logo depois "4"): ainda vale como nota por 1 hora
    if ((!s || expirou || !String(s.etapa || '').startsWith('pesquisa')) && !naoTexto && !audioFalhou && Date.now() - (pesquisasAbertas.get(chatId) || 0) < 3600000) {
      const lido = notaDe(texto);
      if (lido && !lido.resto && String(texto).trim().length <= 12) {
        const ss = novaSessao(chatId);
        ss.etapa = 'pesquisa';
        ss.pesquisaEm = pesquisasAbertas.get(chatId);
        await etapaPesquisa(chatId, ss, texto, { naoTexto, audioFalhou });
        return;
      }
    }

    // Cliente que acabou de falar com um atendente e continua a conversa ("já foram?", "fico no aguardo"):
    // não recebe o menu do robô no meio do atendimento; volta para a pessoa que estava atendendo
    if (!s || expirou) {
      const volta = await continuaComAtendente(chatId);
      if (volta) {
        // Só "obrigado"/"bom dia"/"tchau": o bot não responde. Com um assunto junto ("bom dia, paguei o mês 12"), volta para o atendente
        if (!naoTexto && !audioFalhou && (ent.ehAgradecimento(texto) || u.ehDespedida(texto)) && !ent.detectarIntencao(texto)) {
          registrar(`[pós-atendimento] ${chatId}: agradeceu depois do atendimento, bot não respondeu`);
          return;
        }
        registrar(`[pós-atendimento] ${chatId}: continuou a conversa ${volta}, voltou para o atendente sem o menu do bot`);
        return transferir(chatId, !u.dentroDoHorario(), { motivo: 'cliente continuou a conversa depois do atendimento' });
      }
    }

    // Áudio que o bot não conseguiu ouvir: no chamado de suporte vale como descrição;
    // fora dele, pede para escrever (na 2ª vez seguida, passa para o atendente)
    if (audioFalhou) {
      if (s && !expirou && s.etapa === 'suporte_desc') {
        s.visto = Date.now();
        return finalizarSuporte(chatId, s, '(cliente enviou áudio, ouça na conversa)');
      }
      if (!s || expirou) {
        s = novaSessao(chatId);
        await enviar(chatId, MSG.saudacao());
      }
      s.visto = Date.now();
      s.audiosFalhos = (s.audiosFalhos || 0) + 1;
      if (s.audiosFalhos >= 2) return transferir(chatId, true, { motivo: 'áudio que o bot não entendeu' });
      await enviar(chatId, 'Não consegui ouvir seu áudio por aqui. 😕 Pode me escrever o que precisa?');
      if (s.etapa === 'menu') await menu(chatId);
      return;
    }
    let t = u.normalizar(texto).replace(/[.!?]+$/, '');
    if (s && !expirou) s.lembrado = false;

    // Cliente irritado ou reclamação séria: direto para uma pessoa
    if (!naoTexto && ent.ehIrritado(texto) && !(s && !expirou && s.etapa === 'suporte_desc')) {
      await enviar(chatId, 'Sinto muito pelo transtorno. 😔 Já estou te passando para uma pessoa da nossa equipe.');
      return transferir(chatId, false, { motivo: 'cliente irritado ou reclamação' });
    }

    // "Obrigado", "ok", "👍" sem nada em andamento: só agradece, sem mandar menu de novo
    const fimDeConversa = !s || expirou || s.etapa === 'financeiro';
    if (!naoTexto && fimDeConversa && ent.ehAgradecimento(texto)) {
      sessoes.delete(chatId);
      return enviar(chatId, 'Por nada! 😊 Quando precisar, é só chamar.');
    }

    // Cliente de suporte avisa que a internet voltou ("já voltou, obrigado"): encerra em qualquer etapa
    if (!naoTexto && s && !expirou && (s.destino === 'suporte' || s.etapa.startsWith('suporte_')) && ent.ehResolvido(texto)) {
      log(`[suporte] ${chatId}: cliente avisou que resolveu`);
      sessoes.delete(chatId);
      return enviar(chatId, 'Que ótimo que voltou! 🎉 Se precisar de algo mais, é só mandar mensagem.');
    }

    // No suporte, áudio/foto valem como descrição do problema
    if (naoTexto && s && !expirou && s.etapa === 'suporte_desc') {
      s.visto = Date.now();
      return finalizarSuporte(chatId, s, '(cliente enviou áudio/foto, veja na conversa)');
    }
    // Foto ou documento
    if (naoTexto && ['image', 'document'].includes(tipo)) {
      const legenda = u.normalizar(texto);
      // Propaganda (de fornecedor, loja...): não responde e não chama o atendente
      if (RE_PROPAGANDA.test(legenda)) {
        registrar(`[ignorada] ${chatId}: imagem de propaganda ("${resumo(texto, 60)}")`);
        return;
      }
      // Tem cara de comprovante: legenda de pagamento, PDF, cliente no meio do boleto ou foto sem legenda que não foi encaminhada
      const noFinanceiro = s && !expirou && (s.destino === 'financeiro' || ['financeiro', 'contrato', 'doc', 'verificar', 'confirmar_doc'].includes(s.etapa));
      // Legenda de pagamento ou PDF: é comprovante. Foto sem legenda: lê o texto da imagem antes de decidir
      // (antes toda foto sem legenda virava "comprovante", até selfie e foto do roteador)
      let comprovante = RE_PAGAMENTO.test(legenda) || tipo === 'document';
      if (!comprovante && tipo === 'image' && lerImagem && !encaminhada) {
        const texto = await Promise.race([Promise.resolve(lerImagem()).catch(() => null), new Promise((r) => setTimeout(() => r(undefined), 20000))]);
        if (texto === undefined) comprovante = noFinanceiro; // leitura demorou: no meio do financeiro, trata como comprovante
        else {
          const c = ocr.dadosComprovante(texto || '');
          comprovante = c.pareceComprovante && (Boolean(c.valor) || noFinanceiro);
          registrar(`[imagem] ${chatId}: ${comprovante ? 'parece comprovante' : 'não parece comprovante'}${c.valor ? ` (valor ${c.valor})` : ''}`);
        }
      } else if (!comprovante && tipo === 'image' && !lerImagem) comprovante = noFinanceiro;
      if (comprovante) await enviar(chatId, u.dentroDoHorario() ? MSG.comprovanteDentro : MSG.comprovanteFora());
      // Confere o comprovante com as faturas em segundo plano (o resultado aparece no painel para o atendente)
      if (comprovante && tipo === 'image' && lerImagem) {
        Promise.resolve(aoComprovante(chatId, { lerImagem, msgId, doc: s && !expirou ? s.doc : '', contrato: s && !expirou && s.contrato ? s.contrato.id || s.contrato : '' })).catch((e) => registrar(`[comprovante] erro ao conferir: ${e.message}`));
      }
      else await enviar(chatId, u.dentroDoHorario() ? MSG.imagemDentro : MSG.imagemFora());
      return transferir(chatId, false, { motivo: comprovante ? 'mandou comprovante' : 'mandou foto', categoria: comprovante ? 'financeiro' : undefined });
    }
    // Outras mídias (vídeo, localização, contato): manda para o atendente
    if (naoTexto) {
      await transferir(chatId, true, { motivo: 'mandou vídeo, contato ou localização' });
      return;
    }

    if (!s || expirou) {
      s = novaSessao(chatId);
      await enviar(chatId, MSG.saudacao());
      // CPF/CNPJ já na primeira mensagem: guarda para não pedir de novo
      const doc = ent.extrairDoc(texto);
      if (doc) s.docPendente = doc;
      // Se a primeira mensagem já diz o que quer, pula o menu
      const intencao = ent.querAtendente(texto) ? 'atendente' : ent.detectarIntencao(texto);
      if (intencao) return comecar(chatId, s, intencao, texto);
      // Já começou com o número de uma opção do menu (cliente que já conhece o menu)
      if (/^[1-4]$/.test(t)) return etapaMenu(chatId, s, t);
      await menu(chatId, doc ? 'Recebi seu CPF/CNPJ ✅ Agora me diz: o que você precisa? 👇' : undefined);
      return;
    }
    s.visto = Date.now();

    // Número digitado = posição da opção na enquete ("3" = terceira opção)
    if (s.opcoes && s.opcoesEtapa === s.etapa && /^\d{1,2}$/.test(t) && s.opcoes[Number(t) - 1]) {
      t = s.opcoes[Number(t) - 1].valor;
    }
    // Número no meio de um texto curto ("Sim 1", "opção 2", "quero o 3")
    else if (s.opcoes && s.opcoesEtapa === s.etapa && ent.numeroDaOpcao(texto, s.opcoes.length)) {
      t = s.opcoes[ent.numeroDaOpcao(texto, s.opcoes.length) - 1].valor;
    }
    // Resposta escrita ou falada em vez de tocar na enquete
    else if (s.opcoes && s.opcoesEtapa === s.etapa && s.etapa !== 'menu' && !s.opcoes.some((o) => o.valor === t)) {
      const casou = ent.casarOpcao(texto, s.opcoes);
      if (casou) t = casou;
    }

    // Atalhos que valem em qualquer etapa
    if (['v', 'voltar', 'anterior', 'errei'].includes(t)) {
      await voltar(chatId, s);
      return;
    }
    if (['0', 'menu', 'inicio', 'comeco'].includes(t)) {
      s = novaSessao(chatId);
      await menu(chatId);
      return;
    }
    if (QUER_FINALIZAR.test(t)) return finalizar(chatId);
    // Pediu uma pessoa, ou algo que só uma pessoa resolve ("já paguei", "mudar de plano")
    const etapaDeTexto = ['suporte_desc', 'suporte_wifi', 'venda_local', 'venda_nome'].includes(s.etapa);
    if (t === '9' || ent.querAtendente(texto) || (!etapaDeTexto && ent.detectarIntencao(texto) === 'atendente')) {
      await transferir(chatId, true, { motivo: 'pediu atendente no meio do atendimento', categoria: categoriaDe(s) });
      return;
    }

    try {
      switch (s.etapa) {
        case 'menu':
          return await etapaMenu(chatId, s, t);
        case 'doc':
          return await etapaDoc(chatId, s, texto);
        case 'confirmar_doc':
          return await etapaConfirmarDoc(chatId, s, t);
        case 'venda_local':
          return await etapaVendaLocal(chatId, s, texto);
        case 'venda_nome':
          return await etapaVendaNome(chatId, s, texto);
        case 'venda_uso':
          return await etapaVendaUso(chatId, s, t);
        case 'verificar':
          return await etapaVerificar(chatId, s, t, texto);
        case 'contrato':
          return await etapaContrato(chatId, s, t, texto);
        case 'financeiro':
          return await etapaFinanceiro(chatId, s, t, texto);
        case 'acordo':
          return await etapaAcordo(chatId, s, t);
        case 'os_aberta':
          return await etapaOsAberta(chatId, s, t);
        case 'suporte_bloqueado':
          return await etapaSuporteBloqueado(chatId, s, t);
        case 'suporte_tipo':
          return await etapaSuporteTipo(chatId, s, t);
        case 'suporte_luz':
          return await etapaSuporteLuz(chatId, s, t);
        case 'suporte_reiniciou':
          return await etapaSuporteReiniciou(chatId, s, t);
        case 'suporte_resolveu':
          return await etapaSuporteResolveu(chatId, s, t);
        case 'suporte_wifi':
          return await etapaSuporteWifi(chatId, s, texto);
        case 'suporte_desc':
          // Resposta curta demais ("2", "ok"): pede para explicar melhor uma vez
          if (!audio && String(texto).trim().length < 6 && !s.pediuMais) {
            s.pediuMais = true;
            return enviar(chatId, 'Pode me contar um pouco mais? Ex.: "sem internet desde ontem à noite em todos os aparelhos". Também pode mandar um áudio. 🎤');
          }
          return await finalizarSuporte(chatId, s, audio ? `🎤 (áudio transcrito) ${texto}` : texto);
        default:
          novaSessao(chatId);
          return await menu(chatId);
      }
    } catch (e) {
      log(`[erro] ${chatId}: ${e.message}`);
      await enviar(chatId, MSG.erroSistema);
      await transferir(chatId, false, { motivo: 'erro no sistema do bot' });
    }
  }

  // ---------- Técnicos (TECNICO_NUMEROS) ----------
  const cacheTecnico = new Map(); // chatId -> { numero, nome } ou null
  async function tecnicoDe(chatId) {
    if (!cfg.tecnicos.length) return null;
    if (!cacheTecnico.has(chatId)) {
      const numero = await Promise.resolve(numeroDoChat(chatId)).catch(() => '');
      cacheTecnico.set(chatId, cfg.tecnicos.find((t) => u.mesmoNumero(t.numero, numero)) || null);
    }
    return cacheTecnico.get(chatId);
  }
  const ehTecnico = async (chatId) => !!(await tecnicoDe(chatId));

  const menuTecnico = async (chatId, pergunta) => {
    if (!pergunta) {
      const tec = await tecnicoDe(chatId);
      pergunta = `Olá${tec && tec.nome ? `, ${tec.nome}` : ''}! 👋 O que você precisa? 👇`;
    }
    return perguntar(chatId, pergunta, OP.tecnico);
  };
  const PEDIR_CLIENTE = 'Me manda o *ID do SGP* do cliente (ou o CPF/CNPJ).\n\n_Para voltar ao menu, digite *0*._';

  // Mensagem do técnico que é para a equipe, não para o bot: cancela o que estava fazendo e passa para uma pessoa
  async function tecParaEquipe(chatId, s, motivo) {
    if (s) { s.etapa = 'tec_menu'; delete s.tecOcorrencia; delete s.tecAlt; delete s.tecAuxOpcoes; delete s.tecRespOpcoes; }
    registrar(`[técnico] ${chatId}: ${motivo} - passou para a equipe`);
    await enviar(chatId, 'Recebi 👍 Passei para a equipe, em instantes alguém vê por aqui.');
    return transferir(chatId, false, { motivo: `técnico: ${motivo}` });
  }

  async function receberTecnico(chatId, s, texto, { naoTexto, audioFalhou, tipo, lerImagem, encaminhada }) {
    const t = u.normalizar(texto);
    // Encaminhada (dados de instalação, recado de cliente...): é para a equipe
    if (encaminhada) return tecParaEquipe(chatId, s, 'mensagem encaminhada');
    // Print/foto da ficha do cliente: lê a imagem, acha o cliente no SGP e já pede a descrição da ocorrência
    if (naoTexto && tipo === 'image' && lerImagem) {
      if (!s) { s = { etapa: 'tec_menu', tentativas: 0, visto: Date.now() }; sessoes.set(chatId, s); }
      s.visto = Date.now();
      return tecFichaPorImagem(chatId, s, lerImagem);
    }
    if (!s) {
      s = { etapa: 'tec_menu', tentativas: 0, visto: Date.now() };
      sessoes.set(chatId, s);
      const direto = !naoTexto && (/^\d$/.test(t) && OP.tecnico[Number(t) - 1] ? OP.tecnico[Number(t) - 1].valor : ent.casarOpcao(texto, OP.tecnico));
      return direto ? opcaoTecnico(chatId, s, direto) : menuTecnico(chatId);
    }
    s.visto = Date.now();
    // Na pergunta do auxiliar, "0" quer dizer "nenhum" (não volta ao menu)
    if (s.etapa === 'tec_oc_aux' && t === '0') return etapaAuxiliar(chatId, s, texto);
    if (s.etapa === 'tec_oc_resp' && !['0', 'menu', 'cancelar', 'voltar', 'v'].includes(t)) {
      if (naoTexto || audioFalhou) return enviar(chatId, 'Me responde com o *número* do técnico. 🙂');
      return etapaResponsavel(chatId, s, texto);
    }
    if (['0', 'menu', 'cancelar', 'voltar', 'v'].includes(t)) {
      s.etapa = 'tec_menu';
      return menuTecnico(chatId, 'Certo. O que você precisa? 👇');
    }
    if (s.etapa === 'tec_oc_aux') {
      if (naoTexto || audioFalhou) return enviar(chatId, 'Me responde com o *número* do auxiliar, ou *0* se foi sozinho. 🙂');
      return etapaAuxiliar(chatId, s, texto);
    }
    if (s.etapa === 'tec_oc_desc') {
      if (naoTexto || audioFalhou) return enviar(chatId, 'Me descreve o problema ou o serviço *por texto* ou *áudio*, por favor. 🙂');
      // Só "abre essa OS aí" não diz o problema: pede a descrição
      if (soPedidoDeAbrir(texto)) return enviar(chatId, `Certo, vou abrir no ID *${(s.tecOcorrencia || {}).contrato}*. 👍 Qual é o *problema ou serviço*? (texto ou áudio)`);
      return criarOcorrenciaTecnico(chatId, s, String(texto).trim());
    }
    if (naoTexto || audioFalhou) return menuTecnico(chatId, 'Recebi. 👍 O que você precisa? 👇');
    if (s.etapa === 'tec_consultar') return tecConsultar(chatId, s, texto);
    if (s.etapa === 'tec_online') return tecOnline(chatId, s, texto);
    if (s.etapa === 'tec_oc_contrato') return tecEscolherContratoOcorrencia(chatId, s, texto);
    if (s.etapa === 'tec_img_acao') return tecAcaoImagem(chatId, s, texto);
    if (s.etapa === 'tec_oc_existe') {
      const c = s.tecOcExiste;
      delete s.tecOcExiste;
      if (c && /^(1|s|sim|pode|abre|abrir|outra|quero)\b/.test(t)) { s.tecOcConfirmada = c.id; return pedirAuxiliar(chatId, s, c); }
      s.etapa = 'tec_menu';
      return menuTecnico(chatId, 'Certo, não abri outra. O que você precisa? 👇');
    }
    if (s.etapa === 'tec_alt_contrato') return tecAltContrato(chatId, s, texto);
    if (s.etapa === 'tec_alt_campo') return tecAltCampo(chatId, s, texto);
    if (s.etapa === 'tec_alt_ref') return tecAltReferencia(chatId, s, texto);
    if (s.etapa === 'tec_alt_tel') return tecAltTelefone(chatId, s, texto);
    const op = /^\d$/.test(t) && OP.tecnico[Number(t) - 1] ? OP.tecnico[Number(t) - 1].valor : ent.casarOpcao(texto, OP.tecnico) || t;
    return opcaoTecnico(chatId, s, op);
  }

  async function opcaoTecnico(chatId, s, t) {
    if (t === 'c') { s.etapa = 'tec_consultar'; return enviar(chatId, `🔎 *Consultar cliente*\n${PEDIR_CLIENTE}`); }
    if (t === 'o') { s.etapa = 'tec_online'; return enviar(chatId, `📶 *Ver se está online*\n${PEDIR_CLIENTE}`); }
    if (t === 'r') { s.etapa = 'tec_oc_contrato'; delete s.tecContratos; return enviar(chatId, `🛠️ *Criar ocorrência*\n${PEDIR_CLIENTE}`); }
    if (t === 'u') { s.etapa = 'tec_alt_contrato'; delete s.tecContratos; return enviar(chatId, `✏️ *Atualizar telefone ou ponto de referência*\n${PEDIR_CLIENTE}`); }
    if (t === 'a') {
      await enviar(chatId, 'Certo! Já avisei a equipe, em instantes alguém fala com você por aqui. 😊');
      return transferir(chatId, false, { motivo: 'técnico pediu a equipe' });
    }
    return menuTecnico(chatId, 'Não entendi 😅 Escolha uma das opções 👇');
  }

  // ID do SGP (número do contrato) ou CPF/CNPJ -> lista de contratos (null = entrada inválida)
  async function buscarContratos(texto) {
    const d = u.soDigitos(texto);
    if ((d.length === 11 && u.cpfValido(d)) || (d.length === 14 && u.cnpjValido(d))) return sgp.consultarCliente(d);
    if (d.length >= 1 && d.length <= 8) return sgp.consultarContrato(d);
    return null;
  }

  // Busca e trata erro/entrada inválida/nada encontrado. Retorna os contratos ou null (já respondeu).
  async function contratosDoTecnico(chatId, texto) {
    let lista;
    try {
      lista = await buscarContratos(texto);
    } catch (e) {
      registrar(`[técnico] erro ao consultar o SGP: ${e.message}`);
      await enviar(chatId, 'Não consegui consultar o SGP agora. 😕 Tente de novo em instantes.');
      return null;
    }
    if (lista === null) {
      await enviar(chatId, `Não reconheci. ${PEDIR_CLIENTE}`);
      return null;
    }
    if (!lista.length) {
      await enviar(chatId, `Não encontrei nenhum cliente com esse ID/CPF. 🤔 ${PEDIR_CLIENTE}`);
      return null;
    }
    return lista;
  }

  const fone = (t) => {
    const d = u.soDigitos(t).replace(/^55(?=\d{10,11}$)/, '');
    return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : t;
  };
  const textoOnline = (o) => (o === true ? '🟢 *Online*' : o === false ? '🔴 *Offline*' : '⚪ Não consegui verificar');

  // Dados completos para o técnico (é da equipe: vê endereço com número, referência e telefones)
  function fichaTecnico(c, online) {
    return [
      `📋 *ID ${c.id}*${c.status ? ` (${c.status})` : ''}`,
      c.nome ? `👤 ${nomeBonito(c.nome)}` : null,
      c.endereco ? `📍 ${c.endereco}` : null,
      c.referencia ? `🧭 Ref: ${c.referencia}` : null,
      c.plano ? `📶 Plano: ${c.plano}` : null,
      c.telefones && c.telefones.length ? `📞 ${c.telefones.map(fone).join(' / ')}` : null,
      online !== undefined ? `Conexão: ${textoOnline(online)}` : null,
    ].filter(Boolean).join('\n');
  }

  const online = (id) => sgp.verificarAcesso(id).catch((e) => { registrar(`[técnico] verificaacesso ${id}: ${e.message}`); return null; });

  async function tecConsultar(chatId, s, texto) {
    const lista = await contratosDoTecnico(chatId, texto);
    if (!lista) return;
    registrar(`[técnico] consulta: ${lista.length} contrato(s)`);
    const mostrar = ordenarContratos(lista).slice(0, 5);
    const status = await Promise.all(mostrar.map((c) => online(c.id)));
    await enviar(chatId, mostrar.map((c, i) => fichaTecnico(c, status[i])).join('\n\n'));
    if (lista.length > mostrar.length) await enviar(chatId, `Esse CPF tem ${lista.length} contratos; mostrei ${mostrar.length}. Para ver outro, mande o ID do SGP dele.`);
    return enviar(chatId, `Pode mandar outro ID/CPF para consultar, ou *0* para o menu.`);
  }

  async function tecOnline(chatId, s, texto) {
    const lista = await contratosDoTecnico(chatId, texto);
    if (!lista) return;
    const mostrar = ordenarContratos(lista).slice(0, 10);
    const status = await Promise.all(mostrar.map((c) => online(c.id)));
    registrar(`[técnico] verificou conexão de ${mostrar.length} contrato(s)`);
    await enviar(chatId, mostrar.map((c, i) => `${textoOnline(status[i])} - ID ${c.id}${c.nome ? ` - ${nomeLGPD(c.nome)}` : ''}${c.endereco ? `\n   ${enderecoLGPD(c.endereco)}` : ''}`).join('\n'));
    return enviar(chatId, 'Pode mandar outro ID/CPF para verificar, ou *0* para o menu.');
  }

  async function tecEscolherContratoOcorrencia(chatId, s, texto) {
    // Já listou os contratos de um CPF: aceita a posição (1, 2...) ou o ID do SGP
    if (s.tecContratos) {
      const t = u.soDigitos(texto);
      const c = s.tecContratos[Number(t) - 1] && t.length <= 2 ? s.tecContratos[Number(t) - 1] : s.tecContratos.find((x) => String(x.id) === t);
      if (c) return pedirDescricaoOcorrencia(chatId, s, c);
      delete s.tecContratos;
    }
    const lista = await contratosDoTecnico(chatId, texto);
    if (!lista) return;
    if (lista.length === 1) return pedirDescricaoOcorrencia(chatId, s, lista[0]);
    s.tecContratos = ordenarContratos(lista).slice(0, 10).map((c) => ({ id: c.id, nome: c.nome, endereco: c.endereco, status: c.status }));
    return enviar(chatId, 'Esse CPF tem mais de um contrato. Qual deles?\n\n' +
      s.tecContratos.map((c, i) => `*${i + 1}* - ID ${c.id}${c.endereco ? ` · ${enderecoLGPD(c.endereco)}` : ''}${c.status && !/^ativo$/i.test(c.status) ? ` · ${c.status}` : ''}`).join('\n'));
  }

  // Lê a ficha do cliente na imagem e procura no SGP: CPF, ou cada número conferindo o nome
  async function tecFichaPorImagem(chatId, s, lerImagem) {
    const texto = await lerImagem().catch(() => null);
    const pareceFicha = texto !== null && ocr.ehFichaSgp(texto);
    const pedirId = (msg) => {
      s.etapa = 'tec_oc_contrato';
      delete s.tecContratos;
      return enviar(chatId, `${msg}\n${PEDIR_CLIENTE}`);
    };
    if (texto === null) return pedirId('Não consegui ler a imagem por aqui. 😕');
    const { nome, numeros, doc } = ocr.dadosDaFicha(texto);
    // Sem cara de ficha e sem nome para conferir: é outra foto (casa, equipamento...), vai para a equipe
    if (!pareceFicha && !nome) return tecParaEquipe(chatId, s, 'imagem que não é ficha do SGP');
    registrar(`[técnico] imagem lida: nome "${nomeLGPD(nome)}", ${numeros.length} número(s)${doc ? ', com CPF/CNPJ' : ''}`);
    const bate = (c) => !nome || nomesParecidos(c.nome, nome);
    let achado = null;
    try {
      if (doc && ((doc.length === 11 && u.cpfValido(doc)) || (doc.length === 14 && u.cnpjValido(doc)))) {
        const lista = await sgp.consultarCliente(doc);
        if (lista.length === 1) achado = lista[0];
        else if (lista.length > 1) achado = lista.find((c) => numeros.includes(String(c.id))) || null;
      }
      // Sem nome lido, só aceita o número se for o único que existe no SGP (e só em print de ficha)
      const encontrados = [];
      if (!pareceFicha && !nome) numeros.length = 0;
      for (const n of achado ? [] : numeros) {
        const lista = await sgp.consultarContrato(n).catch(() => []);
        const c = lista.find((x) => String(x.id) === n) || lista[0];
        if (c && bate(c)) encontrados.push(c);
        if (c && nome && bate(c)) break;
      }
      if (!achado && (nome ? encontrados.length >= 1 : pareceFicha && encontrados.length === 1)) achado = encontrados[0];
    } catch (e) {
      registrar(`[técnico] erro ao consultar o SGP pela imagem: ${e.message}`);
      return pedirId('Não consegui consultar o SGP agora. 😕');
    }
    if (!achado) {
      // Foto que não é ficha e cujo nome não está no SGP: é para a equipe
      if (!pareceFicha) return tecParaEquipe(chatId, s, 'imagem que não é ficha do SGP');
      return pedirId(`Não consegui identificar o cliente nessa imagem${nome ? ` (li "${nomeBonito(nome)}")` : ''}. 🤔`);
    }
    registrar(`[técnico] cliente identificado pela imagem: ID ${achado.id}`);
    // Na maioria das vezes é para abrir ocorrência: pergunta para confirmar, já com essa opção primeiro
    s.etapa = 'tec_img_acao';
    s.tecImgCliente = achado;
    return enviar(chatId, `Identifiquei o cliente ✅\n\n${fichaTecnico(achado)}\n\nQuer abrir uma *ocorrência* para esse cliente? 👇\n\n` +
      '*1* - ✅ Sim, abrir ocorrência\n*2* - 📶 Ver se está online\n*3* - ✏️ Atualizar telefone ou referência\n*4* - 👤 Não, passar para a equipe');
  }

  async function tecAcaoImagem(chatId, s, texto) {
    const c = s.tecImgCliente;
    const t = u.normalizar(texto);
    if (!c) { s.etapa = 'tec_menu'; return menuTecnico(chatId); }
    if (/^(1|s|sim|isso|ok|pode|abre|abrir|os|o s|ocorrencia|abrir ocorrencia|quero|confirmo|isso mesmo|exato|uhum|positivo)\b/.test(t) || /\b(abr\w*|ocorrencia|os)\b/.test(t)) {
      delete s.tecImgCliente;
      return pedirAuxiliar(chatId, s, c);
    }
    if (/^2\b|online|offline|conexao/.test(t)) { delete s.tecImgCliente; s.etapa = 'tec_online'; return tecOnline(chatId, s, String(c.id)); }
    if (/^3\b|telefone|referencia|atualiz/.test(t)) { delete s.tecImgCliente; s.etapa = 'tec_alt_contrato'; return tecAltContrato(chatId, s, String(c.id)); }
    if (/^4\b|^(n|nao|não)\b|equipe|atendente/.test(t)) { delete s.tecImgCliente; return tecParaEquipe(chatId, s, 'pediu para passar para a equipe'); }
    if (t.split(/\s+/).length >= 4) { delete s.tecImgCliente; return tecParaEquipe(chatId, s, 'respondeu outra coisa depois da ficha'); }
    return enviar(chatId, 'Responda *1* para abrir ocorrência, *2* para ver se está online, *3* para atualizar telefone/referência ou *4* para passar para a equipe.');
  }

  function pedirDescricaoOcorrencia(chatId, s, c) {
    return enviar(chatId, `ID *${c.id}*${c.nome ? ` - ${nomeBonito(c.nome)}` : ''} ✅`).then(() => pedirAuxiliar(chatId, s, c));
  }

  // Antes da descrição: quem foi o técnico auxiliar (os outros técnicos do bot, ou nenhum)
  async function pedirAuxiliar(chatId, s, c) {
    // Já tem ocorrência aberta nesse contrato? Avisa ANTES de pedir técnico, auxiliar e descrição
    if (!s.tecOcConfirmada || String(s.tecOcConfirmada) !== String(c.id)) {
      const abertas = await Promise.race([sgp.ocorrenciasAbertas(c.id), new Promise((r) => setTimeout(() => r([]), 8000))]).catch(() => []);
      if (abertas.length) {
        s.etapa = 'tec_oc_existe';
        s.tecOcExiste = c;
        registrar(`[técnico] ${chatId}: ID ${c.id} já tem ${abertas.length} ocorrência(s) aberta(s) - perguntando se abre outra`);
        return enviar(chatId, `⚠️ O ID *${c.id}*${c.nome ? ` - ${nomeBonito(c.nome)}` : ''} já tem ocorrência aberta:\n\n` +
          abertas.slice(0, 3).map((o) => `• Nº *${o.numero}*${o.status ? ` (${o.status})` : ''}${o.data ? ` - aberta em ${u.dataBR(o.data)}` : ''}${o.conteudo ? `\n  _${o.conteudo}_` : ''}`).join('\n') +
          '\n\nQuer abrir *outra* mesmo assim? 👇\n\n*1* - Sim, abrir outra\n*2* - Não, voltar ao menu');
      }
    }
    delete s.tecOcConfirmada;
    const eu = (await tecnicoDe(chatId)) || {};
    s.tecOcorrencia = {
      contrato: c.id, nome: c.nome || '', auxiliares: [],
      ficha: { id: c.id, nome: c.nome, status: c.status, endereco: c.endereco, referencia: c.referencia, plano: c.plano, telefones: c.telefones },
    };
    delete s.tecContratos;
    // Administrador (TECNICO_ADMINS): primeiro escolhe para qual técnico vai a O.S.
    if (cfg.tecnicoAdmins.some((n) => u.mesmoNumero(n, eu.numero)) && !s.tecOcorrencia.responsavelNome) {
      s.etapa = 'tec_oc_resp';
      s.tecRespOpcoes = cfg.tecnicos.filter((t) => t.nome && t.numero !== eu.numero).map((t) => t.nome);
      return enviar(chatId, '📤 Para qual *técnico* vai essa O.S.? Responda com o número 👇\n\n' +
        s.tecRespOpcoes.map((n, i) => `*${i + 1}* - ${n}${(cfg.tecnicos.find((t) => t.nome === n) || {}).usuario ? '' : ' _(não está no SGP)_'}`).join('\n'));
    }
    return perguntarAuxiliar(chatId, s, [eu.numero]);
  }

  async function etapaResponsavel(chatId, s, texto) {
    const t = u.normalizar(texto);
    const opcoes = s.tecRespOpcoes || [];
    const n = Number((t.match(/^\d+$/) || [])[0]);
    const nome = opcoes[n - 1] || opcoes.find((x) => new RegExp(`\\b${u.normalizar(x)}\\b`).test(t));
    if (!nome) return enviar(chatId, 'Não entendi 😅 Responda com o *número* do técnico que vai fazer a O.S.');
    s.tecOcorrencia.responsavelNome = nome;
    delete s.tecRespOpcoes;
    const eu = (await tecnicoDe(chatId)) || {};
    const escolhido = cfg.tecnicos.find((x) => x.nome === nome) || {};
    await enviar(chatId, `O.S. para *${nome}* ✅`);
    return perguntarAuxiliar(chatId, s, [eu.numero, escolhido.numero]);
  }

  async function perguntarAuxiliar(chatId, s, tirar) {
    s.etapa = 'tec_oc_aux';
    s.tecAuxOpcoes = cfg.tecnicos.filter((t) => t.nome && !tirar.includes(t.numero)).map((t) => t.nome);
    return enviar(chatId, '👷 Quem foi o *técnico auxiliar*? Responda com o número (pode mais de um, ex.: *1, 3*) 👇\n\n' +
      [...s.tecAuxOpcoes.map((n, i) => `*${i + 1}* - ${n}`), `*0* - Nenhum`].join('\n'));
  }

  async function etapaAuxiliar(chatId, s, texto) {
    const t = u.normalizar(texto);
    const opcoes = s.tecAuxOpcoes || [];
    let escolhidos = [];
    if (/^(0|nenhum|ninguem|sozinho|so eu|nao|sem auxiliar|sem)$/.test(t)) escolhidos = [];
    else {
      for (const n of (t.match(/\d+/g) || [])) if (opcoes[Number(n) - 1]) escolhidos.push(opcoes[Number(n) - 1]);
      // Pelo nome ("foi o Diogo", também por áudio)
      for (const nome of opcoes) if (new RegExp(`\\b${u.normalizar(nome)}\\b`).test(t)) escolhidos.push(nome);
      escolhidos = [...new Set(escolhidos)];
      if (!escolhidos.length) {
        // Frase que não responde a pergunta (ex.: "Instalação pra amanhã"): é para a equipe
        if (t.split(/\s+/).length >= 3 || s.tecAuxErrou) return tecParaEquipe(chatId, s, 'respondeu outra coisa na pergunta do auxiliar');
        s.tecAuxErrou = true;
        return enviar(chatId, 'Não entendi 😅 Responda com o *número* do auxiliar (ex.: *1* ou *1, 3*), ou *0* se foi sozinho.');
      }
    }
    s.tecOcorrencia.auxiliares = escolhidos;
    delete s.tecAuxOpcoes;
    delete s.tecAuxErrou;
    s.etapa = 'tec_oc_desc';
    return enviar(chatId, `${escolhidos.length ? `Auxiliar: *${escolhidos.join(', ')}* ✅\n` : ''}🛠️ Agora me descreve a *ocorrência* (o problema ou o serviço), por texto ou áudio, que eu abro no SGP.`);
  }

  // ---------- Técnico: atualizar telefone ou ponto de referência ----------
  async function tecAltContrato(chatId, s, texto) {
    let c = null;
    if (s.tecContratos) {
      const t = u.soDigitos(texto);
      c = s.tecContratos[Number(t) - 1] && t.length <= 2 ? s.tecContratos[Number(t) - 1] : s.tecContratos.find((x) => String(x.id) === t);
      if (!c) delete s.tecContratos;
    }
    if (!c) {
      const lista = await contratosDoTecnico(chatId, texto);
      if (!lista) return;
      if (lista.length > 1) {
        s.tecContratos = ordenarContratos(lista).slice(0, 10);
        return enviar(chatId, 'Esse CPF tem mais de um contrato. Qual deles?\n\n' +
          s.tecContratos.map((x, i) => `*${i + 1}* - ID ${x.id}${x.endereco ? ` · ${enderecoLGPD(x.endereco)}` : ''}`).join('\n'));
      }
      c = lista[0];
    }
    delete s.tecContratos;
    s.tecAlt = { contrato: c.id, clienteId: c.clienteId, nome: c.nome || '' };
    s.etapa = 'tec_alt_campo';
    return enviar(chatId, [
      `📋 *ID ${c.id}*${c.nome ? ` - ${nomeBonito(c.nome)}` : ''}`,
      `🧭 Referência atual: ${c.referencia || '_(sem referência)_'}`,
      `📞 Telefones: ${c.telefones && c.telefones.length ? c.telefones.map(fone).join(' / ') : '_(nenhum)_'}`,
      '',
      'O que você quer atualizar? 👇',
      '*1* - 🧭 Ponto de referência',
      '*2* - 📞 Telefone',
    ].join('\n'));
  }

  async function tecAltCampo(chatId, s, texto) {
    const t = u.normalizar(texto);
    if (t === '1' || /refer/.test(t)) { s.etapa = 'tec_alt_ref'; return enviar(chatId, 'Me manda o *novo ponto de referência* (texto ou áudio).'); }
    if (t === '2' || /tel|fone|celular|numero/.test(t)) { s.etapa = 'tec_alt_tel'; return enviar(chatId, 'Me manda o *novo telefone* com DDD (ex.: 83999999999).'); }
    return enviar(chatId, 'Responda *1* para ponto de referência ou *2* para telefone (ou *0* para o menu).');
  }

  async function tecAltReferencia(chatId, s, texto) {
    const ref = String(texto || '').trim();
    if (ref.length < 5) return enviar(chatId, 'Me descreve um pouco mais o ponto de referência, por favor.');
    const alt = s.tecAlt || {};
    s.etapa = 'tec_menu';
    delete s.tecAlt;
    const tec = (await tecnicoDe(chatId)) || {};
    const r = await sgp.adicionarAnotacao(alt.clienteId, alt.contrato, `Novo ponto de referência informado pelo técnico ${tec.nome || ''} (WhatsApp): ${ref.slice(0, 500)}`);
    registrar(`[técnico] ${tec.nome || ''} informou nova referência do contrato ${alt.contrato}: ${r.ok ? 'anotação registrada no SGP' : `anotação não registrada (${r.mensagem})`}`);
    // O SGP não deixa alterar o endereço pela API: avisa a equipe para atualizar o campo
    await aoOcorrencia(chatId, ['🧭 *Atualizar ponto de referência no SGP*', `ID SGP: ${alt.contrato}${alt.nome ? ` - ${alt.nome}` : ''}`, `Nova referência: ${ref.slice(0, 500)}`, `Técnico: ${tec.nome || chatId}`].join('\n'), 'tecnico')
      .catch((e) => log(`[erro ao avisar equipe] ${e.message}`));
    await enviar(chatId, `${r.ok ? 'Registrei a nova referência no SGP como aviso no *cadastro* e no *contrato* do cliente ✅' : 'Não consegui registrar no SGP agora 😕'}\nAvisei a equipe para trocar o ponto de referência no cadastro e no contrato (o SGP não deixa o bot alterar esse campo).`);
    return menuTecnico(chatId, 'Precisa de mais alguma coisa? 👇');
  }

  async function tecAltTelefone(chatId, s, texto) {
    let tel = u.soDigitos(texto);
    if (tel.length > 11 && tel.startsWith('55')) tel = tel.slice(2);
    if (tel.length < 10 || tel.length > 11) return enviar(chatId, 'Não reconheci o número 😅 Me manda com DDD, ex.: *83999999999*.');
    const alt = s.tecAlt || {};
    s.etapa = 'tec_menu';
    delete s.tecAlt;
    const tec = (await tecnicoDe(chatId)) || {};
    const r = await sgp.adicionarContato(alt.contrato, tel, tel.length === 11 ? 'CELULAR_PESSOAL' : 'TELEFONE_FIXO_RESIDENCIAL');
    registrar(`[técnico] ${tec.nome || ''} adicionou telefone no contrato ${alt.contrato}: ${r.ok ? 'ok' : `falhou (${r.mensagem})`}`);
    if (r.ok) {
      await enviar(chatId, `Telefone *${fone(tel)}* adicionado no cadastro ✅\n_O SGP não deixa apagar o antigo por aqui: se ele não for mais usado, peça para a equipe remover._`);
    } else {
      await aoOcorrencia(chatId, ['📞 *Adicionar telefone no SGP*', `ID SGP: ${alt.contrato}${alt.nome ? ` - ${alt.nome}` : ''}`, `Novo telefone: ${fone(tel)}`, `Técnico: ${tec.nome || chatId}`].join('\n'), 'tecnico')
        .catch((e) => log(`[erro ao avisar equipe] ${e.message}`));
      await enviar(chatId, `Não consegui adicionar no SGP agora${r.mensagem ? ` (_${r.mensagem}_)` : ''} 😕\nAvisei a equipe para cadastrar o telefone *${fone(tel)}*.`);
    }
    return menuTecnico(chatId, 'Precisa de mais alguma coisa? 👇');
  }

  // Usuário do técnico no SGP: o @usuario do TECNICO_NUMEROS, ou o técnico do SGP com o mesmo nome
  async function usuarioSgpDoTecnico(tec) {
    let lista = [];
    try { lista = await sgp.listarTecnicos(); } catch (e) { registrar(`[técnico] não consegui listar os técnicos do SGP: ${e.message}`); }
    if (tec.usuario) return lista.find((t) => t.username.toLowerCase() === tec.usuario.toLowerCase()) || { username: tec.usuario, nome: tec.nome };
    if (!tec.nome) return null;
    const alvo = u.normalizar(tec.nome).split(/\s+/);
    const iguais = lista.filter((t) => {
      const nome = u.normalizar(t.nome).split(/\s+/);
      const user = u.normalizar(t.username);
      // "Ronaldo" bate com "RONALDO SILVA" ou com o usuário "ronaldo"/"ronaldo.silva"
      return alvo.every((p) => nome.includes(p)) || user.split(/[^a-z0-9]+/).includes(alvo[0]);
    });
    return iguais.length === 1 ? iguais[0] : null;
  }

  async function criarOcorrenciaTecnico(chatId, s, descricao) {
    if (descricao.length < 5) return enviar(chatId, 'Me descreve um pouco mais a ocorrência, por favor.');
    const oc = s.tecOcorrencia || {};
    s.etapa = 'tec_menu';
    delete s.tecOcorrencia;
    const numero = await Promise.resolve(numeroDoChat(chatId)).catch(() => '');
    const tec = (await tecnicoDe(chatId)) || {};
    const quem = tec.nome ? `técnico ${tec.nome}` : 'técnico';
    const comAux = (oc.auxiliares || []).length ? `, auxiliar: ${oc.auxiliares.join(', ')}` : '';
    const paraQuem = oc.responsavelNome ? `, para ${oc.responsavelNome}` : '';
    const conteudo = `${descricao.slice(0, 1500)}\n\n(Aberta pelo ${quem} via WhatsApp${numero ? ` - ${fone(numero)}` : ''}${paraQuem}${comAux})`;
    // O.S. para o técnico escolhido pelo administrador, ou para quem pediu
    const tecResp = oc.responsavelNome ? cfg.tecnicos.find((x) => x.nome === oc.responsavelNome) || { nome: oc.responsavelNome } : tec;
    const responsavel = await usuarioSgpDoTecnico(tecResp);
    const auxiliares = [];
    for (const nome of oc.auxiliares || []) {
      const t = cfg.tecnicos.find((x) => x.nome === nome) || { nome };
      auxiliares.push({ nome, sgp: await usuarioSgpDoTecnico(t) });
    }
    const auxSgp = auxiliares.filter((a) => a.sgp).map((a) => a.sgp.username);
    let r;
    try {
      r = await sgp.criarChamado(oc.contrato, conteudo, { contatoNome: tec.nome ? `${tec.nome} (técnico)` : 'Técnico (WhatsApp)', contatoTelefone: numero, responsavel: responsavel && responsavel.username, auxiliares: auxSgp });
    } catch (e) {
      r = { ok: false, mensagem: e.message };
    }
    if (r.ok) {
      registrar(`[técnico] ${tec.nome || ''} abriu ocorrência no contrato ${oc.contrato}, protocolo ${r.protocolo || '-'}, O.S. para ${responsavel ? `${responsavel.nome || responsavel.username} (${responsavel.username})` : 'ninguém (técnico não achado no SGP)'}, auxiliar: ${auxiliares.map((a) => `${a.nome}${a.sgp ? ` (${a.sgp.username})` : ' (não achado no SGP)'}`).join(', ') || 'nenhum'}`);
      await enviar(chatId, `Ocorrência aberta no SGP! ✅\n📋 ID ${oc.contrato}${r.protocolo ? `\n🔖 Protocolo: *${r.protocolo}*` : ''}${responsavel ? `\n👷 Ocorrência e O.S. encaminhadas para: *${tecResp.nome || nomeBonito(responsavel.nome) || responsavel.username}*` : `\n⚠️ Não achei ${tecResp === tec ? 'você' : tecResp.nome} na lista de técnicos do SGP, então a O.S. ficou sem técnico responsável.`}${auxiliares.length ? `\n🤝 Auxiliar: ${auxiliares.map((a) => `*${a.nome}*${a.sgp ? '' : ' (não está no SGP)'}`).join(', ')}` : ''}`);
      // Administrador mandou a O.S. para outro técnico: avisa esse técnico no WhatsApp dele
      if (tecResp !== tec && tecResp.numero) {
        const aviso = [
          `📥 *Nova O.S. para você*${tec.nome ? ` (enviada por ${tec.nome})` : ''}`,
          r.protocolo ? `🔖 Protocolo: *${r.protocolo}*` : null,
          '',
          fichaTecnico(oc.ficha || { id: oc.contrato, nome: oc.nome }),
          '',
          `🛠️ ${descricao.slice(0, 1000)}`,
          auxiliares.length ? `🤝 Auxiliar: ${auxiliares.map((a) => a.nome).join(', ')}` : null,
        ].filter((x) => x !== null).join('\n');
        await enviar(`${tecResp.numero}@c.us`, aviso)
          .then(() => registrar(`[técnico] O.S. avisada no WhatsApp de ${tecResp.nome}`))
          .catch((e) => registrar(`[técnico] não consegui avisar ${tecResp.nome} no WhatsApp: ${e.message}`));
        await enviar(chatId, `📲 Mandei a O.S. no WhatsApp do ${tecResp.nome}.`);
      }
      return menuTecnico(chatId, 'Precisa de mais alguma coisa? 👇');
    }
    // Não deu para abrir no SGP: avisa a equipe com o resumo para abrirem manualmente
    registrar(`[técnico] não consegui abrir ocorrência no SGP (contrato ${oc.contrato}): ${r.mensagem || 'sem detalhe'}`);
    const resumo = ['🛠️ *Ocorrência do técnico (abrir no SGP)*', `ID SGP: ${oc.contrato}${oc.nome ? ` - ${oc.nome}` : ''}`, `Descrição: ${descricao.slice(0, 1000)}`, `Técnico: ${[tec.nome, numero ? fone(numero) : ''].filter(Boolean).join(' - ') || chatId}`].join('\n');
    await aoOcorrencia(chatId, resumo, 'tecnico').catch((e) => log(`[erro ao avisar equipe] ${e.message}`));
    await aoPendencia(chatId, `${resumo}\nMotivo do SGP: ${r.mensagem || 'sem detalhe'}`, 'ocorrência para abrir manualmente no SGP').catch(() => {});
    await enviar(chatId, `Não consegui abrir a ocorrência direto no SGP agora${r.mensagem ? ` (_${r.mensagem}_)` : ''}. 😕\nDeixei o resumo registrado aqui para a equipe abrir manualmente:\n\n${resumo}`);
    return menuTecnico(chatId, 'Precisa de mais alguma coisa? 👇');
  }

  // ---------- Equipe (ATENDENTE_NUMEROS) ----------
  const cacheEquipe = new Map();
  // Número da equipe: está em ATENDENTE_NUMEROS ou em algum caixa de CAIXAS
  async function ehEquipe(chatId) {
    if (daEmpresa(chatId)) return true;
    const numerosCaixas = cfg.caixas.flatMap((c) => c.numeros);
    if (!cfg.atendentesNumeros.length && !numerosCaixas.length) return false;
    if (!cacheEquipe.has(chatId)) {
      const numero = await Promise.resolve(numeroDoChat(chatId)).catch(() => '');
      cacheEquipe.set(chatId, [...cfg.atendentesNumeros, ...numerosCaixas].some((n) => u.mesmoNumero(n, numero)));
    }
    return cacheEquipe.get(chatId);
  }

  // Caixas que este número pode fechar (caixa sem números = qualquer pessoa da equipe)
  async function caixasDe(chatId) {
    if (daEmpresa(chatId)) return cfg.caixas;
    const numero = await Promise.resolve(numeroDoChat(chatId)).catch(() => '');
    return cfg.caixas.filter((c) => !c.numeros.length || c.numeros.some((n) => u.mesmoNumero(n, numero)));
  }

  const menuEquipe = (chatId, pergunta = 'Olá! 👋 O que você precisa? 👇') => perguntar(chatId, pergunta, OP.equipe);

  async function receberEquipe(chatId, s, texto, { naoTexto, audioFalhou }) {
    if (!s) {
      s = { etapa: 'equipe_menu', tentativas: 0, visto: Date.now() };
      sessoes.set(chatId, s);
      // Colou a ficha de cadastro direto
      if (!naoTexto && ehFicha(texto)) return iniciarCadastro(chatId, s, texto);
      // Já escreveu o que quer na primeira mensagem ("fechar o caixa")
      const num = u.normalizar(texto);
      const direto = !naoTexto && (/^\d$/.test(num) && OP.equipe[Number(num) - 1] ? OP.equipe[Number(num) - 1].valor : ent.casarOpcao(texto, OP.equipe));
      if (direto) return opcaoEquipe(chatId, s, direto);
      return menuEquipe(chatId);
    }
    s.visto = Date.now();
    if (s.etapa.startsWith('equipe_pc_')) return etapaPreCadastro(chatId, s, texto, naoTexto || audioFalhou);
    if (s.etapa === 'equipe_caixa') return etapaEscolherCaixa(chatId, s, texto);
    if (s.etapa === 'equipe_caixa_sel') return etapaSelecionarPagamentos(chatId, s, texto);
    if (naoTexto || audioFalhou) return menuEquipe(chatId, 'Recebi. 👍 O que você precisa? 👇');
    if (ehFicha(texto)) return iniciarCadastro(chatId, s, texto);
    let t = u.normalizar(texto);
    if (/^\d{1,2}$/.test(t) && OP.equipe[Number(t) - 1]) t = OP.equipe[Number(t) - 1].valor;
    else t = ent.casarOpcao(texto, OP.equipe) || t;
    return opcaoEquipe(chatId, s, t);
  }

  async function opcaoEquipe(chatId, s, t) {
    if (t === 'c') {
      s.etapa = 'equipe_menu';
      const caixas = await caixasDe(chatId);
      if (caixas.length > 1) {
        // Mais de um caixa: pergunta qual fechar
        s.etapa = 'equipe_caixa';
        s.caixasOpcoes = caixas.map((c) => c.nome);
        return perguntar(chatId, 'Qual caixa você quer fechar? 👇', [
          ...caixas.map((c, i) => ({ valor: String(i + 1), texto: `💰 ${c.nome || `Caixa ${i + 1}`}` })),
          { valor: '0', texto: '↩️ Voltar' },
        ]);
      }
      if (await fecharCaixa(chatId, caixas[0]) === 'selecionar') return;
      return menuEquipe(chatId, 'Precisa de mais alguma coisa? 👇');
    }
    if (t === 'p') {
      s.etapa = 'equipe_pc_ficha';
      s.preCadastro = {};
      return enviar(chatId, 'Certo! Me manda a ficha do cliente assim (pode copiar e preencher) 👇\n\n' + FICHA_MODELO + '\n\n_Para cancelar, digite *0*._');
    }
    if (t === 'a') {
      await enviar(chatId, 'Certo! Já avisei a equipe, em instantes alguém fala com você por aqui. 😊');
      return transferir(chatId, false, { motivo: 'equipe pediu atendente' });
    }
    return menuEquipe(chatId, 'Não entendi 😅 Escolha uma das opções 👇');
  }

  async function etapaEscolherCaixa(chatId, s, texto) {
    const t = u.normalizar(texto);
    const caixas = await caixasDe(chatId);
    // "Voltar" é a última opção da lista (número logo depois dos caixas) ou 0
    if (['0', 'voltar', 'v', 'menu', 'cancelar', String(caixas.length + 1)].includes(t)) {
      s.etapa = 'equipe_menu';
      return menuEquipe(chatId, 'Certo. O que você precisa? 👇');
    }
    let c = /^\d{1,2}$/.test(t) ? caixas[Number(t) - 1] : null;
    if (!c) c = caixas.find((x) => x.nome && (t.includes(u.normalizar(x.nome)) || u.normalizar(x.nome).includes(t)) && t.length >= 3);
    if (!c) return enviar(chatId, `Não entendi 😅 Responda com o número do caixa, ou *${caixas.length + 1}* para voltar.`);
    s.etapa = 'equipe_menu';
    if (await fecharCaixa(chatId, c) === 'selecionar') return;
    return menuEquipe(chatId, 'Precisa de mais alguma coisa? 👇');
  }

  // Ícone de cada forma de pagamento no resumo
  function iconeForma(nome) {
    const n = u.normalizar(nome);
    if (/pix/.test(n)) return '📱';
    if (/cartao|credito|debito/.test(n)) return '💳';
    if (/dinheiro|especie/.test(n)) return '💵';
    if (/boleto|banc|transfer|deposito/.test(n)) return '🏦';
    return '▫️';
  }

  // Caixa que divide usuário do SGP com outro caixa: o SGP não diz em qual ponto foi a baixa,
  // então quem fecha diz quais pagamentos da lista são desse caixa
  function caixaCompartilhado(caixa) {
    return cfg.caixas.some((c) => c !== caixa && c.usuarios.some((x) => (caixa.usuarios || []).includes(x)));
  }

  // Lê "1, 3, 5", "1-4", "1 2 3" ou "todos" -> índices (base 0) ou null se não entendeu
  function lerSelecao(texto, total) {
    const t = u.normalizar(texto);
    if (/^(todos|todas|tudo)$/.test(t)) return [...Array(total).keys()];
    if (!/^[\d\s,;e\-a]+$/.test(t) || !/\d/.test(t)) return null;
    const escolhidos = new Set();
    for (const parte of t.split(/[\s,;]+|\be\b/).filter(Boolean)) {
      const m = parte.match(/^(\d+)(?:-|a)(\d+)$/);
      const [ini, fim] = m ? [Number(m[1]), Number(m[2])] : [Number(parte), Number(parte)];
      if (!ini || !fim) continue;
      for (let i = Math.min(ini, fim); i <= Math.max(ini, fim); i++) if (i >= 1 && i <= total) escolhidos.add(i - 1);
    }
    return escolhidos.size ? [...escolhidos].sort((a, b) => a - b) : null;
  }

  async function etapaSelecionarPagamentos(chatId, s, texto) {
    const sel = s.caixaSel || {};
    const t = u.normalizar(texto);
    if (['0', 'cancelar', 'voltar', 'menu', 'sair'].includes(t)) {
      s.etapa = 'equipe_menu';
      delete s.caixaSel;
      return menuEquipe(chatId, 'Certo, cancelei o fechamento. O que você precisa? 👇');
    }
    const idx = lerSelecao(texto, (sel.ids || []).length);
    if (!idx) return enviar(chatId, 'Não entendi 😅 Mande os *números* dos pagamentos deste caixa (ex.: *1, 3, 5* ou *1-4*), *todos*, ou *0* para cancelar.');
    const caixa = cfg.caixas.find((c) => c.nome === sel.nome);
    s.etapa = 'equipe_menu';
    delete s.caixaSel;
    if (!caixa) return menuEquipe(chatId, 'Esse caixa não está mais configurado. 😕 O que você precisa? 👇');
    await fecharCaixa(chatId, caixa, idx.map((i) => sel.ids[i]));
    return menuEquipe(chatId, 'Precisa de mais alguma coisa? 👇');
  }

  // selecionados: ids das faturas escolhidas (caixa compartilhado). Retorna 'selecionar' quando ficou esperando a escolha.
  async function fecharCaixa(chatId, caixa, selecionados = null) {
    const usuarios = (caixa && caixa.usuarios) || [];
    const nomeCaixa = (caixa && caixa.nome) || '';
    // Sem usuário configurado, não mostra nada (senão sairiam os pagamentos da empresa inteira)
    if (!usuarios.length) {
      log(`[caixa] caixa "${nomeCaixa}" sem usuário do SGP no .env: fechamento não configurado`);
      return enviar(chatId, 'O fechamento de caixa ainda não está configurado (falta informar o usuário do SGP deste caixa). Avise o administrador do bot. 🙏');
    }
    const hoje = u.agoraLocal().hojeISO;
    let pagos;
    try {
      pagos = await sgp.titulosPagos(hoje);
    } catch (e) {
      log(`[caixa] erro ao consultar o SGP: ${e.message}`);
      return enviar(chatId, 'Não consegui puxar os pagamentos do SGP agora. 😕 Tente de novo em alguns minutos ou confira o relatório direto no SGP.');
    }
    let meus = pagos
      .filter((p) => usuarios.includes(p.usuario.toLowerCase()))
      .sort((a, b) => a.data.localeCompare(b.data) || String(a.id).localeCompare(String(b.id))); // em ordem de horário
    if (selecionados) {
      meus = meus.filter((p) => selecionados.map(String).includes(String(p.id)));
    } else if (meus.length && caixaCompartilhado(caixa)) {
      // Mostra a lista para quem fecha dizer quais pagamentos são deste caixa
      const s = sessoes.get(chatId);
      s.etapa = 'equipe_caixa_sel';
      s.caixaSel = { nome: caixa.nome, ids: meus.map((p) => p.id) };
      const lista = meus.map((p, i) => `*${i + 1}* - ${nomeBonito(p.cliente) || 'Cliente'}${p.contrato ? ` (contrato ${p.contrato})` : ''} - ${u.moeda(p.valor)}${p.forma ? ` - ${p.forma}` : ''}`);
      registrar(`[caixa] ${chatId}: ${meus.length} pagamento(s) para escolher (${nomeCaixa})`);
      await enviar(chatId, `💰 *Fechamento - ${nomeCaixa}*\n\nPagamentos de hoje (${usuarios.join(', ')}):\n\n${lista.join('\n')}`);
      await enviar(chatId, `Quais desses são do *${nomeCaixa}*? 👇\nMande os números (ex.: *1, 3, 5* ou *1-4*), *todos*, ou *0* para cancelar.`);
      return 'selecionar';
    }
    const total = meus.reduce((soma, p) => soma + p.valor, 0);
    const hora = new Date().toLocaleTimeString('pt-BR', { timeZone: cfg.fuso, hour: '2-digit', minute: '2-digit' });
    const titulo = `💰 *Fechamento de caixa${nomeCaixa ? ` - ${nomeCaixa}` : ''}*`;
    const cab = [titulo, `📅 ${u.dataBR(hoje)} (até ${hora})`, `👤 Usuário SGP: ${usuarios.join(', ')}`].join('\n');
    registrar(`[caixa] ${chatId}: ${meus.length} pagamento(s), ${u.moeda(total)} (usuários: ${usuarios.join(', ')})`);
    if (!meus.length) return enviar(chatId, `${cab}\n\nNenhum pagamento recebido hoje por esse usuário.`);

    // Soma por forma de pagamento (Dinheiro, PIX, Cartão...) e por portador (conta onde caiu), do maior para o menor
    const agrupar = (campo, vazio) => {
      const m = {};
      for (const p of meus) {
        const k = p[campo] || vazio;
        m[k] = m[k] || { n: 0, v: 0 };
        m[k].n++;
        m[k].v += p.valor;
      }
      return Object.entries(m).map(([nome, v]) => ({ nome, n: v.n, v: v.v })).sort((a, b) => b.v - a.v);
    };
    const porForma = agrupar('forma', 'Não informada');
    const porPortador = agrupar('portador', 'Sem portador');
    const linha = (x) => `• ${iconeForma(x.nome)} ${x.nome}: ${x.n} - ${u.moeda(x.v)}`;
    const resumoTxt = [
      cab,
      '',
      `Pagamentos: *${meus.length}*`,
      `Total recebido: *${u.moeda(total)}*`,
      '',
      '*Por forma de pagamento:*',
      ...porForma.map(linha),
      // Portador só aparece quando há mais de um (com um só, não diferencia nada)
      ...(porPortador.length > 1 ? ['', '*Por portador:*', ...porPortador.map((x) => `• ${x.nome}: ${x.n} - ${u.moeda(x.v)}`)] : []),
    ].join('\n');
    const horaDe = (p) => (p.data.match(/(\d{2}:\d{2})/) || [])[1] || '';

    // PDF com o mesmo conteúdo (resumo na legenda). Se não der, manda tudo em texto.
    if (enviarPdf) {
      const html = htmlFechamento({
        empresa: cfg.empresa,
        local: nomeCaixa,
        data: u.dataBR(hoje),
        hora,
        usuarios,
        pagamentos: meus.map((p) => ({ hora: horaDe(p), contrato: p.contrato, cliente: nomeBonito(p.cliente), cpf: p.cpf ? u.formatarDoc(p.cpf) : '', forma: p.forma, valor: p.valor })),
        total,
        porForma,
        porPortador: porPortador.length > 1 ? porPortador : [],
        geradoEm: `${u.dataBR(hoje)} às ${hora}`,
      });
      const nome = `fechamento-caixa${nomeCaixa ? `-${u.normalizar(nomeCaixa).replace(/[^a-z0-9]+/g, '-')}` : ''}-${hoje}.pdf`;
      try {
        await enviarPdf(chatId, html, nome, resumoTxt);
        return;
      } catch (e) {
        // Vai para o arquivo de log (o log() comum só aparece na janela)
        registrar(`[caixa] não consegui gerar/enviar o PDF, mandando em texto: ${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e}`);
      }
    }
    await enviar(chatId, resumoTxt);

    // Lista para conferência (até 60 por mensagem)
    const linhas = meus.map((p, i) => {
      const h = horaDe(p);
      return `${i + 1}. ${p.contrato ? `Contrato ${p.contrato} - ` : ''}${nomeBonito(p.cliente) || 'Cliente'}${p.cpf ? ` (CPF ${u.formatarDoc(p.cpf)})` : ''} - ${u.moeda(p.valor)}${p.forma ? ` - ${p.forma}` : ''}${h ? ` (${h})` : ''}`;
    });
    for (let i = 0; i < linhas.length; i += 60) {
      await enviar(chatId, `${i === 0 ? '*Lista de pagamentos:*\n' : ''}${linhas.slice(i, i + 60).join('\n')}`);
    }
  }

  // ---------- Cadastro de cliente (ficha colada pela equipe) ----------
  async function iniciarCadastro(chatId, s, texto) {
    s.etapa = 'equipe_pc_ficha';
    s.preCadastro = {};
    return etapaPreCadastro(chatId, s, texto, false);
  }

  async function etapaPreCadastro(chatId, s, texto, naoTexto) {
    let t = u.normalizar(texto);
    // Na confirmação, o número da lista (ou o texto da opção/voto da enquete) vira o valor da opção
    if (s.etapa === 'equipe_pc_confirmar' && s.opcoes) {
      if (/^\d$/.test(t) && s.opcoes[Number(t) - 1]) t = s.opcoes[Number(t) - 1].valor;
      else t = (s.opcoes.find((o) => u.normalizar(o.texto) === t) || {}).valor || t;
    }
    if (['0', 'cancelar', 'cancela', 'menu', 'sair'].includes(t)) {
      s.etapa = 'equipe_menu';
      delete s.preCadastro;
      return menuEquipe(chatId, 'Certo, cancelei. O que você precisa? 👇');
    }
    if (naoTexto || !String(texto || '').trim()) return enviar(chatId, 'Me manda por texto, por favor. 🙂');
    const pc = (s.preCadastro = s.preCadastro || {});

    // Escolha do plano do SGP (quando a ficha tinha mais de um plano possível)
    if (s.etapa === 'equipe_pc_plano') {
      const lista = (s.preCadastro && s.preCadastro.planosOpcoes) || [];
      const n = Number(t);
      const escolhido = Number.isInteger(n) && n >= 1 && n <= lista.length ? lista[n - 1] : lista.find((x) => u.normalizar(x.descricao) === t);
      if (!escolhido) return enviar(chatId, `Responda com o número do plano (1 a ${lista.length}) ou *0* para cancelar.`);
      s.preCadastro.planoId = escolhido.id;
      s.preCadastro.planoNome = escolhido.descricao;
      delete s.preCadastro.planosOpcoes;
      return cadastrarCliente(chatId, s);
    }
    if (s.etapa === 'equipe_pc_confirmar') {
      if (['1', 'sim', 's', 'confirmar', 'confirmo', 'ok', 'pode', 'cadastrar'].includes(t)) return cadastrarCliente(chatId, s);
      if (['2', 'corrigir', 'corrige', 'alterar', 'editar'].includes(t)) {
        s.etapa = 'equipe_pc_ficha';
        return enviar(chatId, 'Me manda só o que quer corrigir, no mesmo formato. Ex.:\n\n📌 Telefone para contato: 83999999999\n\n_Para cancelar, digite *0*._');
      }
      // Mandou a correção direto, no formato da ficha
      if (!ehFicha(texto, 1)) return enviar(chatId, 'Responda *1* para cadastrar, *2* para corrigir ou *0* para cancelar.');
    }

    // Junta o que veio (ficha inteira, só alguns campos, ou a resposta solta do campo que faltava)
    const lido = lerFicha(texto);
    const solto = Object.keys(lido).length || pc.faltando ? {} : lerFichaSolta(texto, pc);
    if (Object.keys(lido).length) Object.assign(pc, lido);
    else if (pc.faltando) pc[pc.faltando] = String(texto).trim().slice(0, 200);
    else if (Object.keys(solto).length) Object.assign(pc, solto);
    else return enviar(chatId, 'Não reconheci a ficha 😅 Me manda neste formato 👇\n\n' + FICHA_MODELO);

    const problema = conferirFicha(pc);
    if (problema) {
      pc.faltando = problema.campo;
      s.etapa = 'equipe_pc_ficha';
      return enviar(chatId, problema.msg);
    }
    delete pc.faltando;
    s.etapa = 'equipe_pc_confirmar';
    return perguntar(chatId, `Confere os dados 👇\n\n${resumoFicha(pc)}`, [
      { valor: '1', texto: cfg.precadastro.ativo ? '✅ Confirmar e cadastrar no SGP' : '✅ Confirmar e avisar a equipe' },
      { valor: '2', texto: '✏️ Corrigir' },
      { valor: '0', texto: '❌ Cancelar' },
    ]);
  }

  // Plano e vencimento do SGP: primeiro o que estiver no .env; senão, a lista do próprio SGP.
  // Se mais de um plano bater com a ficha (ex.: vários de 300 megas), pergunta qual.
  async function resolverPlanoEVencimento(chatId, s) {
    const pc = s.preCadastro;
    const p = cfg.precadastro;
    const dia = String(Number(pc.vencimento));
    if (!pc.vencimentoId) {
      const venc = p.vencimentos.find(([d]) => String(Number(d)) === dia);
      if (venc) pc.vencimentoId = venc[1];
      else {
        const lista = await sgp.listaPreCadastro('vencimento').catch(() => []);
        const achado = lista.find((v) => String(Number((v.descricao.match(/\d+/) || [])[0])) === dia);
        if (achado) pc.vencimentoId = achado.id;
      }
    }
    if (!pc.planoId) {
      const doEnv = pc.plano && p.planos.find(([chave]) => u.normalizar(pc.plano).includes(u.normalizar(chave)));
      if (doEnv) pc.planoId = doEnv[1];
      else {
        const lista = await sgp.listaPreCadastro('plano').catch(() => []);
        if (lista.length) {
          const megas = (String(pc.plano || '').match(/\d+/) || [])[0];
          const bate = megas ? lista.filter((x) => new RegExp(`(^|\\D)${megas}(\\D|$)`).test(x.descricao) && !/inadimpl|inadepl|teste/i.test(x.descricao)) : [];
          if (bate.length === 1) { pc.planoId = bate[0].id; pc.planoNome = bate[0].descricao; }
          else {
            const opcoes = (bate.length ? bate : lista.filter((x) => !/inadimpl|inadepl|teste/i.test(x.descricao))).slice(0, 30);
            pc.planosOpcoes = opcoes;
            s.etapa = 'equipe_pc_plano';
            await enviar(chatId, `Qual plano do SGP? ${bate.length ? `Achei ${bate.length} planos de *${megas} megas*` : 'Não achei o plano da ficha na lista'} 👇\n\n` +
              opcoes.map((x, i) => `*${i + 1}* - ${x.descricao}`).join('\n') + '\n\n_Responda com o número, ou *0* para cancelar._');
            return false;
          }
        } else if (p.planoId) pc.planoId = p.planoId;
      }
    }
    return true;
  }

  async function cadastrarCliente(chatId, s) {
    if (cfg.precadastro.ativo && s.preCadastro && !(await resolverPlanoEVencimento(chatId, s))) return; // perguntou o plano
    const pc = s.preCadastro || {};
    s.etapa = 'equipe_menu';
    delete s.preCadastro;
    const numero = await Promise.resolve(numeroDoChat(chatId)).catch(() => '');
    const resumo = resumoFicha(pc) + (pc.planoNome ? `\n📶 Plano no SGP: ${pc.planoNome}` : '');
    let resultado = null;
    if (cfg.precadastro.ativo) {
      const p = cfg.precadastro;
      const dia = String(Number(pc.vencimento));
      await enviar(chatId, 'Cadastrando no SGP... ⏳');
      resultado = await sgp.criarPreCadastro({
        nome: pc.nome,
        cpfcnpj: pc.cpf,
        celular: pc.telefone,
        endereco: pc.endereco,
        referencia: pc.referencia,
        vencimentoId: pc.vencimentoId || '',
        planoId: pc.planoId || p.planoId,
        popId: p.popId,
        portadorId: p.portadorId,
        cidade: p.cidade,
        uf: p.uf,
        observacao: [`Cadastro feito pelo WhatsApp (bot) por ${numero || 'equipe'}.`, `Vencimento: dia ${dia}.`, pc.plano ? `Plano: ${pc.plano}.` : '']
          .filter(Boolean).join(' '),
      }).catch((e) => ({ ok: false, mensagem: e.message }));
      registrar(`[cadastro] ${chatId}: ${resultado.ok ? `pré-cadastro criado no SGP${resultado.id ? ` (nº ${resultado.id})` : ''}` : `SGP recusou: ${resultado.mensagem}`}`);
    } else {
      registrar(`[cadastro] ${chatId}: ficha recebida (PRECADASTRO_SGP desligado, só avisa a equipe)`);
    }

    const titulo = !resultado ? '📝 *Cliente novo para cadastrar*'
      : resultado.ok ? `📝 *Pré-cadastro criado no SGP*${resultado.id ? ` (nº ${resultado.id})` : ''}`
        : '⚠️ *Cliente novo: o SGP não aceitou o cadastro automático, cadastre manualmente*';
    await aoOcorrencia(chatId, [titulo, resumo, resultado && !resultado.ok && resultado.mensagem ? `Motivo: ${resultado.mensagem}` : '', `Enviado por: ${numero || chatId}`]
      .filter(Boolean).join('\n'), 'precadastro').catch((e) => log(`[erro ao avisar equipe] ${e.message}`));

    if (!resultado) await enviar(chatId, `${cfg.numeroEquipe ? 'Ficha recebida e equipe avisada! ✅' : 'Ficha registrada ✅ (ainda não há número da equipe configurado para receber o aviso)'}\n\n${resumo}`);
    else if (resultado.ok) await enviar(chatId, `Cliente cadastrado no SGP! ✅${resultado.id ? `\nPré-cadastro nº *${resultado.id}*` : ''}\n\n${resumo}`);
    else await enviar(chatId, `Não consegui cadastrar no SGP 😕${resultado.mensagem ? `\nMotivo: ${resultado.mensagem}` : ''}\n\nJá avisei a equipe para cadastrar manualmente.`);
    return menuEquipe(chatId, 'Precisa de mais alguma coisa? 👇');
  }

  // Volta um passo no fluxo
  async function voltar(chatId, s) {
    s.tentativas = 0;
    if (s.etapa.startsWith('suporte_') && s.etapa !== 'suporte_tipo' && s.etapa !== 'suporte_bloqueado') {
      s.etapa = 'suporte_tipo';
      return perguntar(chatId, 'Sem problema! Qual é o problema? 👇', OP.problema);
    }
    if ((s.etapa === 'financeiro' || s.etapa.startsWith('suporte_')) && s.contratos && (s.contratosTodos || s.contratos).length > 1) {
      if (s.contratosTodos) s.contratos = ordenarContratos(s.contratosTodos);
      s.etapa = 'contrato';
      return perguntarContrato(chatId, s, 'Sem problema! Qual contrato? 👇');
    }
    if (['financeiro', 'contrato', 'acordo', 'verificar'].includes(s.etapa) || s.etapa.startsWith('suporte_')) {
      s.etapa = 'doc';
      s.doc = s.contratos = s.contrato = undefined;
      return enviar(chatId, MSG.pedirDoc('Sem problema!'));
    }
    if (s.etapa === 'venda_nome') {
      s.etapa = 'venda_local';
      return enviar(chatId, 'Sem problema! Me diga de novo sua *cidade e bairro* (ou sítio/comunidade).');
    }
    if (s.etapa === 'venda_uso') {
      s.etapa = 'venda_nome';
      return enviar(chatId, 'Sem problema! Qual é o seu nome?');
    }
    s.etapa = 'menu';
    return menu(chatId, 'Sem problema! Como posso te ajudar? 👇');
  }

  async function comecar(chatId, s, intencao, texto) {
    s.tentativas = 0;
    if (intencao === 'atendente') return transferir(chatId, true, { motivo: texto ? 'pediu atendente' : 'escolheu atendente no menu' });
    if (intencao === 'contratar') {
      s.etapa = 'venda_local';
      s.venda = { mensagem: String(texto || '').slice(0, 300) };
      return enviar(chatId, 'Que bom que quer ser cliente! 🚀 Para eu ver a cobertura, me diga sua *cidade e bairro* (ou sítio/comunidade).');
    }
    s.destino = intencao;
    // Pediu o boleto com todas as letras: depois de achar o cadastro já manda
    // Quem pede chave PIX, QR code, copia e cola ou "quero pagar" recebe o boleto direto (já vai com o PIX)
    if (intencao === 'financeiro' && /boleto|fatura|segunda via|2a via|\bpix\b|\bchave\b|\bqr ?code\b|copia e cola|\bpagar\b|\bcodigo (de barras|pra pagar|para pagar)\b/.test(u.normalizar(texto))) s.acaoDireta = 'boleto';
    // CPF já veio numa mensagem anterior
    if (s.docPendente) {
      const doc = s.docPendente;
      delete s.docPendente;
      return carregarCadastro(chatId, s, doc);
    }
    // Já conhece esse número: confirma o cadastro em vez de pedir CPF de novo
    const lembrado = estado.cliente(chatId);
    if (lembrado && lembrado.doc) {
      s.etapa = 'confirmar_doc';
      return perguntar(chatId, `É o mesmo CPF de antes (${mascarar(lembrado.doc)})? 👇`, OP.confirmarDoc);
    }
    s.etapa = 'doc';
    return enviar(chatId, MSG.pedirDoc(intencao === 'suporte' ? 'Vamos resolver isso! 🛠️' : 'Certo!'));
  }

  async function etapaConfirmarDoc(chatId, s, t) {
    if (t === 's') {
      const lembrado = estado.cliente(chatId) || {};
      return carregarCadastro(chatId, s, lembrado.doc, lembrado.contrato);
    }
    if (t === 'o') {
      s.etapa = 'doc';
      return enviar(chatId, MSG.pedirDoc('Certo!'));
    }
    // Já mandou outro CPF direto
    const outroDoc = ent.extrairDoc(t);
    if (outroDoc) return carregarCadastro(chatId, s, outroDoc);
    s.tentativas++;
    if (s.tentativas >= 2) return transferir(chatId, true, { motivo: 'bot não entendeu a resposta (confirmar CPF)', categoria: categoriaDe(s) });
    return perguntar(chatId, 'Só para eu continuar: responda *1* para usar o CPF que já temos, ou *2* para mandar outro CPF 👇', OP.confirmarDoc);
  }

  // ---------- Quero contratar ----------
  async function etapaVendaLocal(chatId, s, texto) {
    if (String(texto).trim().length < 3) return enviar(chatId, 'Me diga sua *cidade e bairro* (ou sítio/comunidade), por favor.');
    s.venda.local = String(texto).trim().slice(0, 300);
    s.etapa = 'venda_nome';
    return enviar(chatId, 'Anotado! 📍 E qual é o seu nome?');
  }

  async function etapaVendaNome(chatId, s, texto) {
    if (String(texto).trim().length < 2) return enviar(chatId, 'Qual é o seu nome?');
    s.venda.nome = String(texto).trim().slice(0, 100);
    s.etapa = 'venda_uso';
    return perguntar(chatId, `Prazer, ${capitalizar(s.venda.nome.split(' ')[0])}! 😊 Me conta: como você mais utiliza a internet no dia a dia? 👇`, OP.uso);
  }

  async function etapaVendaUso(chatId, s, t) {
    const op = OP.uso.find((o) => o.valor === t);
    if (!op) return perguntar(chatId, 'Toque em uma das opções 👇', OP.uso);
    const v = s.venda;
    v.uso = op.texto.replace(/^\S+\s/, '');

    // Indica o plano ideal e manda a arte dos planos
    const ind = INDICACAO[t] || INDICACAO['4'];
    v.planoIndicado = ind.plano;
    const legenda =
      `${ind.texto}\n\n` +
      `👉 Nossa indicação para você: *${ind.plano}* por *${ind.preco}/mês*\n\n` +
      'E o melhor: a *instalação é grátis*! 🚀\n' +
      '_Os valores podem variar de acordo com a localização._';
    const enviarFoto = enviarImagem || ((id, _arq, txt) => enviar(id, txt));
    await enviarFoto(chatId, PLANOS_IMAGEM, legenda);

    await enviar(
      chatId,
      'Já passei seus dados para nossa equipe comercial, que vai confirmar a cobertura no seu endereço e tirar qualquer dúvida sobre os planos. ✅\n\n' +
        (u.dentroDoHorario()
          ? 'Em instantes alguém fala com você por aqui. 😊'
          : `Estamos fora do horário (${cfg.horario.texto}), mas já está registrado e te respondemos assim que possível. 🙏`)
    );
    const resumo = [
      '🚀 *Novo interessado (bot)*',
      `Nome: ${v.nome}`,
      `Local: ${v.local}`,
      `Uso: ${v.uso}`,
      `Plano indicado pelo bot: ${v.planoIndicado}`,
      v.mensagem ? `Primeira mensagem: ${v.mensagem}` : null,
    ].filter(Boolean).join('\n');
    log(`[venda] ${chatId}\n${resumo}`);
    await aoOcorrencia(chatId, resumo, 'venda').catch((e) => log(`[erro ao avisar equipe] ${e.message}`));
    return transferir(chatId, false, { motivo: 'quer contratar', categoria: 'contratar' });
  }

  async function finalizar(chatId) {
    log(`[fim] ${chatId}: cliente finalizou o atendimento`);
    sessoes.delete(chatId);
    salvarSessoes();
    return enviar(chatId, 'Atendimento finalizado ✅ Obrigado por falar com a gente! Se precisar, é só mandar mensagem. 😊');
  }

  // IA local só para ENTENDER o que o cliente escreveu (escolhe uma das opções do menu). Ela nunca escreve
  // para o cliente: quem responde continua sendo o bot, com as mensagens dele.
  async function entenderComIA(chatId, t, opcoes) {
    if (!t || t.split(' ').length < 2 || t.length > 400) return null;
    const ia = require('./ia');
    if (!(await ia.disponivel()).ok) return null;
    const v = await ia.classificar(t, opcoes).catch((e) => { log(`[ia] não respondeu: ${e.message}`); return null; });
    if (v) registrar(`[ia] ${chatId}: entendeu "${resumo(t, 60)}" como opção ${v}`);
    return v;
  }

  async function etapaMenu(chatId, s, t) {
    const docMenu = ent.extrairDoc(t);
    if (docMenu) s.docPendente = docMenu;
    const escolha = { 1: 'financeiro', 2: 'suporte', 3: 'contratar', 4: 'atendente' }[t] || ent.detectarIntencao(t);
    if (!escolha && docMenu) return menu(chatId, 'Recebi seu CPF/CNPJ ✅ Agora me diz: o que você precisa? 👇');
    if (escolha) return comecar(chatId, s, escolha, t.length > 2 ? t : '');
    if (t === '4') return transferir(chatId, true, { motivo: 'escolheu falar com atendente' });
    // Só cumprimentou ("bom dia", "boa noite!!"): responde e mostra o menu, sem contar como erro
    if (ent.ehCumprimento(t)) return menu(chatId, 'Olá! 😊 Me diz o que você precisa, é só responder com o número da opção 👇');

    // Cliente escreveu outra coisa: a IA local (se estiver ligada) tenta entender antes de dizer "não entendi"
    const v = await entenderComIA(chatId, t, [
      { valor: '1', texto: 'financeiro: boleto, fatura, pagamento, PIX, segunda via, internet bloqueada por falta de pagamento, comprovante' },
      { valor: '2', texto: 'suporte técnico: internet sem funcionar, lenta, caindo, sem sinal, Wi-Fi, senha do Wi-Fi, roteador, luz vermelha' },
      { valor: '3', texto: 'quer contratar: virar cliente, planos, preço, instalação em endereço novo' },
      { valor: '4', texto: 'quer falar com uma pessoa/atendente, reclamação, cancelamento, mudança de endereço ou outro assunto' },
    ]);
    if (v === '4') return transferir(chatId, true, { motivo: 'IA: quer falar com atendente' });
    if (v) return comecar(chatId, s, { 1: 'financeiro', 2: 'suporte', 3: 'contratar' }[v], t);
    s.tentativas++;
    if (s.tentativas >= 2) return transferir(chatId, true, { motivo: 'bot não entendeu a resposta' });
    return menu(chatId, 'Não entendi 😅 Responda com o *número* de uma das opções abaixo (ex.: *2* para problema na internet), ou *4* para falar com um atendente 👇');
  }

  async function etapaDoc(chatId, s, texto) {
    const doc = ent.extrairDoc(texto) || u.soDigitos(texto);
    const valido = (doc.length === 11 && u.cpfValido(doc)) || (doc.length === 14 && u.cnpjValido(doc));
    if (!valido) {
      s.tentativas++;
      if (s.tentativas >= 3) return transferir(chatId, true, { motivo: 'CPF/CNPJ inválido 3 vezes' });
      // Sem número nenhum (mandou o nome, "só um segundo", "do meu boleto"...): pede o CPF com educação
      if (!/\d{3}/.test(String(texto))) return enviar(chatId, MSG.docSemNumero);
      return enviar(chatId, MSG.docInvalido);
    }
    return carregarCadastro(chatId, s, doc);
  }

  // Busca o cadastro no SGP. Se já souber o contrato (cliente lembrado), pula a escolha.
  async function carregarCadastro(chatId, s, doc, contratoPreferido) {
    // LGPD: limita quantos CPFs diferentes um mesmo WhatsApp pode consultar por dia
    if (!podeConsultar(chatId, doc)) {
      log(`[lgpd] ${chatId} passou do limite de ${cfg.limiteDocsDia} CPFs/CNPJs diferentes no dia`);
      await enviar(chatId, 'Por segurança, não consigo consultar mais cadastros por aqui hoje. Vou te passar para um atendente. 🔒');
      return transferir(chatId, false, { motivo: 'limite de consultas de CPF no dia' });
    }
    const contratos = await sgp.consultarCliente(doc);
    if (!contratos.length) {
      s.etapa = 'doc';
      s.tentativas++;
      if (s.tentativas >= 3) return transferir(chatId, true, { motivo: 'CPF/CNPJ não encontrado no SGP' });
      return enviar(chatId, MSG.naoEncontrado);
    }

    s.doc = doc;
    s.contratosTodos = contratos;
    s.contratos = ordenarContratos(contratos);
    s.tentativas = 0;
    estado.lembrar(chatId, { doc });
    s.contratoPreferido = contratoPreferido;

    // Não pede mais telefone/rua para confirmar (os clientes se enrolavam): o bot mostra o nome
    // completo e parte do endereço para o cliente conferir. Só anota para a equipe se o WhatsApp é do titular.
    s.verificado = await identidadeConfirmada(chatId, doc, contratos);
    return mostrarContratos(chatId, s);
  }

  async function identidadeConfirmada(chatId, doc, contratos) {
    const lembrado = estado.cliente(chatId);
    if (lembrado && lembrado.verificadoDoc === doc) return true;
    const numero = await Promise.resolve(numeroDoChat(chatId)).catch(() => '');
    const final = String(numero || '').replace(/\D/g, '').slice(-8);
    if (final.length < 8) return false;
    // Compara os 8 últimos dígitos: funciona com ou sem 55, DDD e o 9 extra do celular
    const ok = telefonesDe(contratos).some((tel) => tel.slice(-8) === final);
    if (ok) estado.lembrar(chatId, { verificadoDoc: doc });
    return ok;
  }

  async function etapaVerificar(chatId, s, t, texto) {
    if (/^(pular|pula|nao sei|nao lembro|nao tenho|nao tem|sei la)\b|^nao$/.test(t)) return seguirSemVerificar(chatId, s, 'Sem problema!');
    const todos = s.contratosTodos || s.contratos;
    const digitos = u.soDigitos(texto);
    const comRua = ruasDe(todos).length > 0;
    const telefoneOk = digitos.length >= 4 && telefonesDe(todos).some((tel) => tel.endsWith(digitos.slice(-4)));
    const ruaOk = !telefoneOk && digitos.length < 4 && ruaConfere(texto, todos);
    if (telefoneOk || ruaOk) {
      s.verificado = true;
      estado.lembrar(chatId, { verificadoDoc: s.doc });
      log(`[lgpd] ${chatId}: identidade confirmada pelo ${telefoneOk ? 'telefone' : 'nome da rua'}`);
      await enviar(chatId, 'Confirmado! ✅');
      return mostrarContratos(chatId, s);
    }
    // Sem rua no cadastro, texto sem números não conta como tentativa errada: só lembra o que precisa
    if (!digitos.length && !comRua) return enviar(chatId, 'Pra continuar, me manda só os *4 últimos números do telefone* que está no seu cadastro.\n\n_Se não souber, digite *pular*._');
    s.tentativasVerif = (s.tentativasVerif || 0) + 1;
    const naoBate = comRua ? 'Não bateu com o seu cadastro' : 'Esses números não batem com o telefone do seu cadastro';
    if (s.tentativasVerif >= 2) return seguirSemVerificar(chatId, s, `${naoBate}.`);
    return enviar(chatId, comRua
      ? `${naoBate} 🤔 Tenta de novo com os *4 últimos números do telefone* ou o *nome da rua/sítio*, ou digite *pular*.`
      : `${naoBate} 🤔 Tenta de novo, ou digite *pular*.`);
  }

  // Segue o atendimento (boleto, suporte...) sem mostrar nome, rua e referência
  async function seguirSemVerificar(chatId, s, inicio) {
    s.verificado = false;
    log(`[lgpd] ${chatId}: identidade não confirmada, seguindo sem mostrar dados do cadastro`);
    await enviar(chatId, `${inicio} Vou continuar, mas pra sua segurança não vou mostrar nome e endereço. 🔒`);
    return mostrarContratos(chatId, s);
  }

  async function mostrarContratos(chatId, s) {
    const todos = s.contratosTodos || s.contratos;
    const preferido = s.contratoPreferido !== undefined && todos.find((c) => String(c.id) === String(s.contratoPreferido));
    delete s.contratoPreferido;
    if (todos.length === 1 || preferido) {
      s.contrato = preferido || todos[0];
      estado.lembrar(chatId, { contrato: s.contrato.id });
      const nome = (s.contrato.nome || '').split(' ')[0];
      const saud = nome ? `Encontrei seu cadastro, ${capitalizar(nome)}! ✅\n\n` : 'Encontrei o cadastro! ✅\n\n';
      await enviar(chatId, saud + MSG.contratoInfo(s.contrato));
      return aposContrato(chatId, s);
    }

    s.etapa = 'contrato';
    return perguntarContrato(chatId, s, `Encontrei ${todos.length} contratos no seu nome. Qual deles? 👇`);
  }

  // Aceita a opção da lista, o número do contrato (ex.: 4684) ou parte do endereço/referência
  async function etapaContrato(chatId, s, t, texto) {
    const todos = s.contratosTodos || s.contratos;
    let c = /^\d{1,2}$/.test(t) ? s.contratos.slice(0, MAX_LISTA)[Number(t) - 1] : null;
    if (!c) {
      const numero = u.soDigitos(texto);
      if (numero) c = todos.find((x) => String(x.id) === numero);
    }
    if (!c) {
      // Busca por palavras: "rua das flores" acha "R. Flores, 10"; ignora rua/av/da/de...
      const palavras = u.normalizar(texto).split(/[^a-z0-9]+/).filter((p) => p.length >= 3 && !PALAVRAS_VAZIAS.has(p));
      if (palavras.length) {
        const achados = todos.filter((x) => {
          const onde = u.normalizar(`${x.endereco || ''} ${x.referencia || ''}`);
          return palavras.every((p) => onde.includes(p));
        });
        if (achados.length === 1) c = achados[0];
        else if (achados.length > 1) {
          s.contratos = achados;
          return perguntarContrato(chatId, s, `Achei ${achados.length} contratos com "${String(texto).trim().slice(0, 40)}". Qual deles? 👇`);
        }
      }
    }
    if (!c) return perguntarContrato(chatId, s, 'Não encontrei esse contrato 🤔 Escolha uma das opções 👇');
    s.contrato = c;
    estado.lembrar(chatId, { contrato: s.contrato.id });
    await enviar(chatId, MSG.contratoInfo(s.contrato));
    return aposContrato(chatId, s);
  }

  // Depois de achar o contrato: segue para financeiro ou suporte
  async function aposContrato(chatId, s) {
    // Débito antigo (2,5 meses ou mais): oferece acordo antes de qualquer coisa
    if (!s.acordoVisto && (await oferecerAcordo(chatId, s))) return;
    return seguirFluxo(chatId, s);
  }

  async function seguirFluxo(chatId, s) {
    if (s.destino !== 'suporte') {
      s.etapa = 'financeiro';
      if (s.acaoDireta === 'boleto') {
        delete s.acaoDireta;
        return segundaVia(chatId, s);
      }
      return menuFin(chatId);
    }
    s.ocorrencia = {};
    // Já tem O.S./chamado aberto nesse contrato? Não registra outro igual: avisa o cliente e pergunta
    if (String(s.osVista) !== String(s.contrato.id)) {
      s.osVista = s.contrato.id;
      delete s.osOutroProblema;
      const abertas = await Promise.race([sgp.ocorrenciasAbertas(s.contrato.id), new Promise((r) => setTimeout(() => r([]), 8000))]).catch(() => []);
      if (abertas.length) {
        require('./rotinas').acompanhar(chatId, s.contrato.id, abertas);
        s.osAbertas = abertas.slice(0, 3);
        s.etapa = 'os_aberta';
        registrar(`[suporte] ${chatId}: contrato ${s.contrato.id} já tem ${abertas.length} chamado(s) aberto(s) - não abriu outro`);
        const o = abertas[0];
        return perguntar(chatId,
          `Vi aqui que você já tem um *chamado aberto* com a nossa equipe técnica 🛠️\n\n` +
          `Protocolo: *${o.numero}*${o.data ? `\nAberto em: ${u.dataBR(o.data)}` : ''}${o.tipo ? `\nAssunto: ${o.tipo}` : ''}\n\n` +
          'Ele já está na fila do técnico, não precisa abrir outro. 😊 O que você precisa? 👇', OP.osAberta);
      }
    }
    return continuarSuporte(chatId, s);
  }

  async function continuarSuporte(chatId, s) {
    // Contrato bloqueado por falta de pagamento: oferece o financeiro antes
    if (/suspen|bloq|reduz/i.test(String(s.contrato.status))) {
      s.etapa = 'suporte_bloqueado';
      return perguntar(
        chatId,
        /reduz/i.test(String(s.contrato.status))
          ? 'Vi aqui que sua internet está com a *velocidade reduzida* por boleto em aberto, e esse pode ser o motivo. O que você prefere? 👇'
          : 'Vi aqui que sua internet está *bloqueada* por boleto em aberto, e esse pode ser o motivo. O que você prefere? 👇',
        OP.bloqueado
      );
    }
    s.etapa = 'suporte_tipo';
    return perguntar(chatId, 'Qual é o problema? 👇', OP.problema);
  }

  // ---------- Acordo (débito de 2,5 meses ou mais) ----------
  // Retorna true se ofereceu o acordo
  async function oferecerAcordo(chatId, s, titulosJa) {
    s.acordoVisto = true;
    let titulos = titulosJa;
    if (!titulos) {
      try {
        titulos = await sgp.titulosAbertos(s.doc, s.contrato.id);
      } catch (e) {
        log(`[acordo] não consegui consultar títulos: ${e.message}`);
        return false;
      }
    }
    if (!titulos || !titulos.length) return false;
    const atraso = u.diasDeAtraso(titulos[0].vencimento);
    if (atraso === null || atraso < cfg.acordoMinDias) return false;

    const total = titulos.reduce((soma, t) => soma + (Number(String(t.valor ?? '').replace(',', '.')) || 0), 0);
    s.acordoInfo = { qtd: titulos.length, total, atraso, desde: titulos[0].vencimento };
    s.etapa = 'acordo';
    await enviar(
      chatId,
      `Vi aqui que você tem *${titulos.length} ${titulos.length > 1 ? 'boletos' : 'boleto'} em aberto* desde *${u.dataBR(titulos[0].vencimento)}*.\n\n` +
        `Sentimos sua falta! 💙 Temos *condições especiais* para você colocar tudo em dia e voltar a usar a internet da ${cfg.empresa}.`
    );
    await perguntar(chatId, 'Quer que nossa equipe te mande uma proposta de acordo? 👇', OP.acordo);
    return true;
  }

  async function etapaAcordo(chatId, s, t) {
    if (t === 'a') {
      const a = s.acordoInfo || {};
      await enviar(
        chatId,
        'Ótimo! 🤝 Já passei seus dados para nossa equipe financeira, que vai te apresentar a proposta de acordo por aqui.\n\n' +
          (u.dentroDoHorario()
            ? 'Em instantes alguém fala com você. 😊'
            : `Estamos fora do horário (${cfg.horario.texto}), mas já está registrado e te respondemos assim que possível. 🙏`)
      );
      const resumo = [
        '🤝 *Pedido de acordo (bot)*',
        `Cliente: ${s.contrato.nome || '-'}`,
        `CPF/CNPJ: ${s.doc}`,
        `WhatsApp do titular: ${s.verificado ? 'sim (telefone do cadastro)' : '⚠️ não (número fora do cadastro)'}`,
        `Contrato: ${s.contrato.id}${s.contrato.status ? ` (${s.contrato.status})` : ''}`,
        `Faturas em aberto: ${a.qtd || '-'}`,
        `Total em aberto: ${a.total ? u.moeda(a.total) : '-'} (sem juros/multa)`,
        `Mais antiga: ${u.dataBR(a.desde)} (${a.atraso} dias)`,
      ].join('\n');
      log(`[acordo] ${chatId}\n${resumo}`);
      await aoOcorrencia(chatId, resumo, 'acordo').catch((e) => log(`[erro ao avisar equipe] ${e.message}`));
      return transferir(chatId, false, { motivo: 'pediu acordo de débitos', categoria: 'financeiro' });
    }
    if (t === 'b') {
      s.etapa = 'financeiro';
      return segundaVia(chatId, s);
    }
    if (t === 'n') {
      await enviar(chatId, 'Tudo bem! Quando quiser negociar, é só me chamar e escolher *Boleto e liberação da internet*. 😉');
      return seguirFluxo(chatId, s);
    }
    return perguntar(chatId, 'Responda com o número da opção 👇', OP.acordo);
  }

  // ---------- Suporte técnico ----------
  // Cliente que já tem O.S. aberta: fala sobre ela com a equipe (sem abrir outra) ou segue para um problema diferente
  async function etapaOsAberta(chatId, s, t) {
    const abertas = s.osAbertas || [];
    if (t === 'o') { s.osOutroProblema = true; return continuarSuporte(chatId, s); }
    if (t === 'v') { delete s.osVista; s.etapa = 'suporte_tipo'; return voltar(chatId, s); }
    if (t !== 'a') return perguntar(chatId, 'Toque em uma das opções 👇', OP.osAberta);
    await enviar(chatId, u.dentroDoHorario()
      ? `Certo! Vou passar para a equipe, que vai te dar notícias do chamado *${abertas[0] ? abertas[0].numero : ''}* por aqui. 😊`
      : `Certo! Estamos fora do horário (${cfg.horario.texto}), mas a equipe vai te dar notícias do chamado *${abertas[0] ? abertas[0].numero : ''}* assim que possível. 🙏`);
    await transferir(chatId, false, { motivo: 'cliente com O.S. já aberta', categoria: 'suporte' });
  }

  async function etapaSuporteBloqueado(chatId, s, t) {
    if (t === 'p') { s.etapa = 'financeiro'; return promessa(chatId, s); }
    if (t === 'b') { s.etapa = 'financeiro'; return segundaVia(chatId, s); }
    if (t === 'c') { s.etapa = 'suporte_tipo'; return perguntar(chatId, 'Certo! Qual é o problema? 👇', OP.problema); }
    return perguntar(chatId, 'Toque em uma das opções 👇', OP.bloqueado);
  }

  async function etapaSuporteTipo(chatId, s, t) {
    let op = OP.problema.find((o) => o.valor === t);
    // Escreveu com as palavras dele ("o wifi some quando liga o microondas"): a IA escolhe o problema da lista
    if (!op) {
      const v = await entenderComIA(chatId, t, OP.problema.filter((o) => /^[1-5]$/.test(o.valor)).map((o) => ({ valor: o.valor, texto: o.texto.replace(/^\S+\s/, '') })));
      if (v) { op = OP.problema.find((o) => o.valor === v); t = v; }
    }
    if (!op || op.valor === 'v') return perguntar(chatId, 'Toque no problema que mais parece com o seu 👇', OP.problema);
    s.ocorrencia = { problema: op.texto.replace(/^\S+\s/, '') };

    // Consulta no SGP se a conexão do cliente está online
    let online = null;
    if (['1', '2', '3'].includes(t)) {
      online = await sgp.verificarAcesso(s.contrato.id).catch((e) => { log(`[verificaacesso] ${e.message}`); return null; });
      if (online !== null) s.ocorrencia.conexao = online ? 'Online no SGP' : 'Offline no SGP';
    }
    // Aviso geral ligado no painel: quem escolheu "sem internet" também recebe
    if (t === '1' && online !== true) {
      const aviso = queda.mensagemDoAviso(chatId, '', true);
      if (aviso) { log(`[aviso geral] ${chatId}: recebeu o aviso de problema geral`); s.ocorrencia.queda = 'Problema geral (aviso ligado no painel)'; await enviar(chatId, aviso); }
    }
    // Queda em massa: vários clientes da mesma região sem internet ao mesmo tempo
    if (t === '1' && online !== true && !queda.avisoGeral()) {
      const regiao = regiaoLGPD((s.contrato || {}).endereco);
      const q = queda.registrar({ chatId, regiao, offline: online });
      if (q) {
        log(`[queda] ${q.regiao}: ${q.clientes} clientes sem internet em poucos minutos`);
        s.ocorrencia.queda = `Possível queda na região (${q.clientes} clientes)`;
        await enviar(chatId, `⚠️ Identificamos uma *instabilidade na sua região* e nossa equipe técnica *já está trabalhando* para normalizar o quanto antes. Pedimos desculpas pelo transtorno! 🙏\n\nSe quiser, continuo seu atendimento abaixo para registrar o seu caso também.`);
      }
    }
    if (t === '1' && online === true) {
      // Conexão chega até a casa: problema provavelmente no Wi-Fi ou no aparelho
      await enviar(
        chatId,
        'Verifiquei aqui e a internet está *chegando normalmente* na sua casa. ✅ ' +
          'Então o problema deve ser no Wi-Fi ou no aparelho que você está usando.\n\n' +
          'Testa a internet em *outro celular* e confere se ele está conectado no Wi-Fi certo.'
      );
      s.ocorrencia.orientacao = 'Conexão online: orientado a testar Wi-Fi/outro aparelho';
      s.etapa = 'suporte_resolveu';
      return perguntar(chatId, 'Fez o teste? A internet voltou?', OP.resolveu);
    }
    if (t === '1') {
      s.etapa = 'suporte_luz';
      return perguntar(chatId, 'Dá uma olhada no aparelho da internet (o que tem o fio fino da fibra). Tem alguma luz *vermelha*, acesa ou piscando?', OP.luz);
    }
    if (t === '4') {
      // Troca de nome/senha do Wi-Fi: pede logo os dados novos (não é defeito, não precisa da descrição)
      s.etapa = 'suporte_wifi';
      return enviar(
        chatId,
        'Certo! 🔑 Me manda como você quer que fique:\n\n' +
          '*Nova senha* do Wi-Fi (no mínimo *8 caracteres*)\n' +
          '*Novo nome* da rede (se quiser trocar também)\n\n' +
          'Ex.: _senha: casa2026 / nome: Wi-Fi da Maria_'
      );
    }
    if (t === '2' || t === '3') {
      s.etapa = 'suporte_reiniciou';
      return perguntar(chatId, 'Você já tirou o aparelho da internet da tomada, esperou *30 segundos* e ligou de novo?', OP.reiniciou);
    }
    return pedirDescricao(chatId, s);
  }

  async function etapaSuporteWifi(chatId, s, texto) {
    const bruto = String(texto || '').trim();
    // Senha é o maior "pedaço" sem espaço depois de "senha", ou a mensagem inteira quando vem só a senha
    const senha = (bruto.match(/senha\s*(?:nova)?\s*[:=-]?\s*(\S+)/i) || [])[1] || (!/\s/.test(bruto) ? bruto : '');
    if (senha && senha.length < 8 && !s.avisouSenhaCurta) {
      s.avisouSenhaCurta = true;
      return enviar(chatId, 'A senha do Wi-Fi precisa ter *no mínimo 8 caracteres* 🔒 Me manda outra, por favor.');
    }
    if (!senha && !s.pediuSenha) {
      s.pediuSenha = true;
      return enviar(chatId, 'Qual vai ser a *nova senha*? 🔑 Pode mandar só ela (e o novo nome da rede, se quiser trocar).');
    }
    s.ocorrencia.orientacao = 'Troca de nome/senha do Wi-Fi';
    return finalizarSuporte(chatId, s, `Dados novos do Wi-Fi: ${bruto}`);
  }

  async function etapaSuporteLuz(chatId, s, t) {
    const op = OP.luz.find((o) => o.valor === t);
    if (!op) return perguntar(chatId, 'Toque em uma das opções 👇', OP.luz);
    s.ocorrencia.luz = op.texto.replace(/^\S+\s/, '');
    if (t === 's') {
      // Luz vermelha = problema na fibra, reiniciar não resolve: direto para o técnico
      await enviar(chatId, 'Obrigado! Luz vermelha geralmente é problema no cabo da fibra, então vou passar para nossa equipe técnica.');
      return pedirDescricao(chatId, s);
    }
    if (t === 'd') {
      await enviar(chatId, 'Confere se o aparelho está bem encaixado na tomada (ou testa outra tomada) e se o botão de ligar está apertado.');
    }
    s.etapa = 'suporte_reiniciou';
    return perguntar(chatId, 'Você já tirou o aparelho da internet da tomada, esperou *30 segundos* e ligou de novo?', OP.reiniciou);
  }

  async function etapaSuporteReiniciou(chatId, s, t) {
    if (t === 's') {
      s.ocorrencia.reiniciou = 'Sim';
      return pedirDescricao(chatId, s);
    }
    if (t === 'n') {
      s.ocorrencia.reiniciou = 'Pedido ao cliente pelo bot';
      s.etapa = 'suporte_resolveu';
      await enviar(chatId, 'Faz assim: tira o aparelho da internet da tomada (e o roteador também, se tiver dois), espera *30 segundos* e liga de novo. Depois espera uns *3 minutos* para a internet voltar. ⏳');
      return perguntar(chatId, 'E aí, a internet voltou?', OP.resolveu);
    }
    return perguntar(chatId, 'Toque em uma das opções 👇', OP.reiniciou);
  }

  async function etapaSuporteResolveu(chatId, s, t) {
    if (t === 's') {
      log(`[suporte] ${chatId}: resolvido reiniciando o roteador`);
      sessoes.delete(chatId);
      return enviar(chatId, 'Que ótimo! 🎉 Se precisar de algo mais, é só mandar mensagem.');
    }
    if (t === 'n') {
      // Continua com problema: pega a descrição e passa para a equipe técnica (encaminhamento manual)
      if (s.ocorrencia.reiniciou) s.ocorrencia.reiniciou = 'Sim, não resolveu';
      else if (s.ocorrencia.orientacao) s.ocorrencia.orientacao += ' (não resolveu)';
      return pedirDescricao(chatId, s);
    }
    return perguntar(chatId, 'Toque em uma das opções 👇', OP.resolveu);
  }

  function pedirDescricao(chatId, s) {
    s.etapa = 'suporte_desc';
    return enviar(
      chatId,
      'Me conta rapidinho o que está acontecendo, pra eu passar para o técnico: desde quando e se é em todos os aparelhos. ' +
        'Pode mandar *texto, áudio ou foto*. 📝'
    );
  }

  async function finalizarSuporte(chatId, s, descricao) {
    const o = s.ocorrencia || {};
    o.descricao = String(descricao || '').trim().slice(0, 1000) || '-';
    const c = s.contrato;
    const linhas = [
      `Problema: ${o.problema || '-'}`,
      o.conexao ? `Conexão: ${o.conexao}` : null,
      o.luz ? `Luz vermelha (LOS): ${o.luz}` : null,
      o.reiniciou ? `Reiniciou o roteador: ${o.reiniciou}` : null,
      o.orientacao ? `Orientação: ${o.orientacao}` : null,
      `Descrição: ${o.descricao}`,
    ].filter(Boolean);

    await enviar(
      chatId,
      `Prontinho! ✅ Registrei seu chamado:\n\n${linhas.filter((l) => !/^(Conexão|Orientação):/.test(l)).map((l) => l.replace('Luz vermelha (LOS):', 'Luz vermelha:').replace('Reiniciou o roteador:', 'Reiniciou o aparelho:')).join('\n')}\n\n` +
        (u.dentroDoHorario()
          ? 'Nossa equipe técnica vai dar continuidade por aqui em instantes. 😊'
          : `Estamos fora do horário (${cfg.horario.texto}), mas sua solicitação já está registrada e a equipe vai te responder assim que possível. 🙏`)
    );

    const resumo = [
      '🛠️ *Nova ocorrência (bot)*',
      `Cliente: ${c.nome || '-'}`,
      `CPF/CNPJ: ${s.doc}`,
      `WhatsApp do titular: ${s.verificado ? 'sim (telefone do cadastro)' : '⚠️ não (número fora do cadastro)'}`,
      `Contrato: ${c.id}${c.status ? ` (${c.status})` : ''}`,
      c.endereco ? `Endereço: ${c.endereco}` : null,
      c.referencia ? `Referência: ${c.referencia}` : null,
      s.osOutroProblema && (s.osAbertas || []).length ? `⚠️ Já tem chamado aberto: ${s.osAbertas.map((x) => `nº ${x.numero}${x.tipo ? ` (${x.tipo})` : ''}`).join(', ')} - o cliente disse que é outro problema` : null,
      ...linhas,
    ].filter(Boolean).join('\n');
    log(`[ocorrência] ${chatId}\n${resumo}`);
    await aoOcorrencia(chatId, resumo).catch((e) => log(`[erro ao avisar equipe] ${e.message}`));
    return transferir(chatId, false, { motivo: 'ocorrência de suporte', categoria: 'suporte' });
  }

  function perguntarContrato(chatId, s, pergunta) {
    const opcoes = s.contratos.slice(0, MAX_LISTA).map((c, i) => ({
      valor: String(i + 1),
      // Parte do endereço (sem número) para o cliente reconhecer qual é o contrato dele
      texto: [
        `Contrato ${c.id}`,
        c.endereco ? enderecoLGPD(c.endereco) : null,
        c.status && !/^ativo$/i.test(String(c.status).trim()) ? String(c.status) : null,
      ].filter(Boolean).join(' · ').slice(0, 100),
    }));
    opcoes.push({ valor: 'v', texto: '⬅️ Trocar o CPF' });
    const total = (s.contratosTodos || s.contratos).length;
    if (total > opcoes.length - 1) {
      pergunta += `\n\n_Mostrando ${opcoes.length - 1} de ${total}. Não achou o seu? Digite o *número do contrato* ou o *nome da rua*._`;
    }
    return perguntar(chatId, pergunta, opcoes);
  }

  async function etapaFinanceiro(chatId, s, t, texto = '') {
    if (t === '1' || t.includes('boleto') || t.includes('via')) return segundaVia(chatId, s);
    if (t === '2' || t.includes('promessa') || t.includes('desbloq') || t.includes('libera') || t.includes('confianca')) return promessa(chatId, s);
    // A IA tenta entender antes ("me manda o código pra pagar", "desbloqueia que pago sexta")
    if (!/\?/.test(String(texto))) {
      const v = await entenderComIA(chatId, t, [
        { valor: '1', texto: 'quer o boleto, PIX, código de barras ou segunda via para pagar' },
        { valor: '2', texto: 'quer liberar/desbloquear a internet agora e pagar depois (liberação de confiança)' },
      ]);
      if (v === '1') return segundaVia(chatId, s);
      if (v === '2') return promessa(chatId, s);
    }
    // Pergunta que o menu não cobre ("são quantas?", "já tá paga?") ou segunda resposta sem sentido: uma pessoa responde
    s.naoEntendeuFin = (s.naoEntendeuFin || 0) + 1;
    if (/\?/.test(String(texto)) || s.naoEntendeuFin >= 2) {
      await enviar(chatId, 'Vou passar sua mensagem para uma pessoa da equipe responder certinho. 🙂');
      return transferir(chatId, false, { motivo: 'dúvida no financeiro que o bot não responde', categoria: 'financeiro' });
    }
    return menuFin(chatId, 'Não entendi 😅 Responda com o *número* de uma das opções 👇');
  }

  async function segundaVia(chatId, s) {
    const titulos = await sgp.titulosAbertos(s.doc, s.contrato.id);
    if (!titulos.length) {
      await enviar(chatId, MSG.semBoleto(s.contrato));
      return menuFin(chatId, 'Precisa de mais alguma coisa? 👇');
    }

    // Com fatura vencida: manda as vencidas (até 3). Em dia: manda só a próxima a vencer.
    const vencidas = titulos.filter((t) => (u.diasDeAtraso(t.vencimento) ?? 0) > 0);
    const emDia = !vencidas.length;
    const lista = emDia ? titulos.slice(0, 1) : vencidas.slice(0, cfg.maxBoletos);
    if (emDia) await enviar(chatId, 'Você está em dia! 🎉 Segue o seu próximo boleto:');
    for (const b of lista) {
      let txt = `📄 *Boleto com vencimento em ${u.dataBR(b.vencimento)}*\nValor: *${u.moeda(b.valor)}*`;
      if (b.link) txt += `\n\nBoleto em PDF: ${b.link}`;
      await enviar(chatId, txt);
      // Linha digitável e PIX vão sozinhos para o cliente copiar fácil
      if (b.pix) {
        await enviar(chatId, '💠 *PIX copia e cola* (toque e segure a próxima mensagem para copiar):');
        await enviar(chatId, String(b.pix));
      }
      if (b.linha) {
        await enviar(chatId, '🔢 *Código de barras* (para pagar no app do banco ou na lotérica):');
        await enviar(chatId, String(b.linha));
      }
    }
    if (!emDia && vencidas.length > lista.length) {
      await enviar(chatId, `Você tem mais ${vencidas.length - lista.length} boleto(s) em aberto. Para receber todos, digite *9* e fale com um atendente.`);
    }
    return menuFin(chatId, 'Precisa de mais alguma coisa? 👇');
  }

  async function promessa(chatId, s) {
    const titulos = await sgp.titulosAbertos(s.doc, s.contrato.id);
    if (!titulos.length) {
      await enviar(chatId, 'Você não tem boleto em aberto, então sua internet não precisa de liberação. 🎉');
      return menuFin(chatId, 'Precisa de mais alguma coisa? 👇');
    }

    // Regra: só libera a partir do dia do bloqueio (X dias de atraso)
    const atraso = u.diasDeAtraso(titulos[0].vencimento);
    // Débito muito antigo: liberação não resolve, oferece acordo
    if (atraso !== null && atraso >= cfg.acordoMinDias) {
      if (s.acordoVisto) {
        // Já viu a oferta antes: explica direto por que a liberação não está disponível
        s.etapa = 'acordo';
        return perguntar(
          chatId,
          'Como o boleto está em aberto há mais de 2 meses e meio, a liberação não está disponível. Mas dá para fazer um *acordo*, com condições especiais. 👇',
          OP.acordo
        );
      }
      return oferecerAcordo(chatId, s, titulos);
    }
    if (atraso !== null && atraso < cfg.promessaMinDias) {
      const falta = cfg.promessaMinDias - atraso;
      await enviar(
        chatId,
        `Seu boleto venceu em *${u.dataBR(titulos[0].vencimento)}* e sua internet ainda não foi bloqueada, então a liberação ainda não é necessária. ` +
          `Ela fica disponível a partir de ${cfg.promessaMinDias} dias depois do vencimento${falta > 0 ? ` (daqui a ${falta} ${falta > 1 ? 'dias' : 'dia'})` : ''}.\n\n` +
          'Se quiser pagar agora, digite *1* para receber o boleto.'
      );
      return menuFin(chatId, 'Precisa de mais alguma coisa? 👇');
    }

    const r = await sgp.liberarPromessa(s.contrato.id);
    if (r.ok) {
      let txt = `✅ *Pronto, sua internet foi liberada* por ${cfg.promessaDias} ${cfg.promessaDias > 1 ? 'dias' : 'dia'}`;
      txt += r.ate ? ` (até ${u.dataBR(r.ate)}).` : '.';
      if (r.protocolo) txt += `\nProtocolo: *${r.protocolo}*`;
      txt += '\n\nSe a internet não voltar em alguns minutos, tira o aparelho da tomada por 30 segundos e liga de novo. ' +
        'Lembra de pagar até lá para não bloquear de novo. 😉';
      await enviar(chatId, txt);
      return menuFin(chatId, 'Precisa de mais alguma coisa? 👇');
    }

    // SGP recusou (ex.: promessa já usada no mês)
    await enviar(
      chatId,
      `Não consegui liberar sua internet por aqui${r.mensagem ? ` (_${r.mensagem}_)` : ''}. Vou te passar para um atendente. 🙏`
    );
    return transferir(chatId, false, { motivo: 'liberação de confiança negada', categoria: 'financeiro' });
  }

  // Depois de reiniciar, volta a agendar os lembretes das conversas que estavam no meio
  for (const id of sessoes.keys()) agendarLembrete(id);

  // O outro escritório conversa com a gente pelo mesmo chat: o bot só entra quando é um pedido da equipe
  // (ex.: "fecha o caixa") ou quando já está no meio de um menu da equipe com ele
  function querEquipe(chatId, texto) {
    const s = sessoes.get(chatId);
    if (s && s.etapa && s.etapa.startsWith('equipe') && Date.now() - (s.visto || 0) < 10 * 60000) return true;
    // Só caixa e cadastro: "falar", "ajuda" etc. aparecem demais na conversa normal entre os escritórios
    return /\b(caixa|fechamento|pre ?-?cadastro|cadastr\w*)\b/.test(u.normalizar(texto));
  }

  return { receber, pausar, retomar, estaPausado, pesquisar, marcarChegada, querEquipe, iniciarPosVisita };
}

// Ao carregar do arquivo, devolve as palavras-chave (regex não vai para o JSON) às opções
const TODAS_OPCOES = new Map(Object.values(OP).flat().map((o) => [o.texto, o]));
function restaurarSessao(ss) {
  if (ss && Array.isArray(ss.opcoes)) ss.opcoes = ss.opcoes.map((o) => TODAS_OPCOES.get(o.texto) || o);
  return ss;
}

// Mostra só parte do documento: ***.456.789-**
function mascarar(d) {
  d = String(d || '');
  if (d.length === 11) return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
  if (d.length === 14) return `**.${d.slice(2, 5)}.${d.slice(5, 8)}/****-**`;
  return '***';
}

const PALAVRAS_VAZIAS = new Set(['rua', 'avenida', 'travessa', 'sitio', 'das', 'dos', 'contrato', 'casa', 'meu', 'minha', 'que', 'fica', 'perto', 'numero']);

// Quantos contratos cabem na lista (o resto o cliente acha digitando o número ou a rua)
const MAX_LISTA = 10;

// Ativos primeiro, depois suspensos/bloqueados, por último cancelados.
// Cancelados só saem da lista quando não cabe tudo (continuam valendo pelo número do contrato).
function ordenarContratos(lista) {
  const peso = (c) => (/cancel|inativ|encerr|desativ|rescind/i.test(String(c.status)) ? 2 : /suspen|bloq|reduz/i.test(String(c.status)) ? 1 : 0);
  const ordenados = [...lista].sort((a, b) => peso(a) - peso(b));
  if (ordenados.length <= MAX_LISTA) return ordenados;
  const semCancelados = ordenados.filter((c) => peso(c) < 2);
  return semCancelados.length ? semCancelados : ordenados;
}

// LGPD: "MARIA DA SILVA SOUZA" -> "Maria S. S."
function nomeLGPD(n) {
  const partes = nomeBonito(n).split(' ').filter((p) => p && !['da', 'de', 'do', 'das', 'dos', 'e'].includes(p));
  if (!partes.length) return '';
  return [partes[0], ...partes.slice(1).map((p) => `${p.charAt(0)}.`)].join(' ');
}

// Nome lido na imagem x nome do SGP: pelo menos 2 palavras iguais (ou todas, se tiver menos)
function nomesParecidos(a, b) {
  const palavras = (n) => u.normalizar(n).replace(/[^a-z ]/g, ' ').split(/\s+/).filter((p) => p.length >= 3 && !['das', 'dos'].includes(p));
  const pa = palavras(a);
  const pb = new Set(palavras(b));
  return pa.filter((p) => pb.has(p)).length >= Math.min(2, pa.length, pb.size);
}

// "Neto, abre essa OS aí" não descreve o problema
function soPedidoDeAbrir(texto) {
  const resto = u.normalizar(texto).replace(/[^a-z ]/g, ' ').split(/\s+/)
    .filter((p) => p && !/^(abr\w*|cri\w*|essa|esta|essas|uma|um|os|o\.?s|ordem|servico|ocorrencia|chamado|ai|aqui|ae|por|favor|pfv|pf|ok|ta|neto|pra|para|mim|me|faz|fazer|da|de|do|cliente|dessa|desse|ela|ele|la|ja|e|a|o|s|so|só)$/.test(p));
  return resto.length < 2;
}

// Rua (ou sítio) de cada contrato: a parte do endereço antes do bairro, sem o número.
// "Rua José Pereira, 120 - Centro - Ingá/PB" -> palavras ["jose", "pereira"]
const PALAVRAS_RUA_IGNORAR = new Set(['rua', 'r', 'avenida', 'av', 'travessa', 'tv', 'trav', 'rodovia', 'rod', 'sitio', 'fazenda', 'faz', 'estrada', 'est', 'povoado', 'distrito', 'conjunto', 'loteamento', 'vila', 'beco', 'alameda', 'praca', 'zona', 'rural', 'de', 'da', 'do', 'das', 'dos', 'e', 'sn', 's', 'n', 'numero', 'km']);
function palavrasRua(texto) {
  return u.normalizar(texto).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
    .filter((p) => p.length >= 3 && !/^\d+$/.test(p) && !PALAVRAS_RUA_IGNORAR.has(p));
}
function ruasDe(contratos) {
  return (contratos || [])
    .map((c) => palavrasRua(String(c.endereco || '').split(' - ')[0].split(',')[0]))
    .filter((p) => p.length);
}
// Confere se a resposta bate com a rua de algum contrato (basta 2 palavras, ou a única que a rua tiver)
function ruaConfere(resposta, contratos) {
  const disse = new Set(palavrasRua(resposta));
  if (!disse.size) return false;
  return ruasDe(contratos).some((rua) => rua.filter((p) => disse.has(p)).length >= Math.min(2, rua.length));
}

// Telefones de todos os contratos do CPF (só dígitos)
function telefonesDe(contratos) {
  return [...new Set((contratos || []).flatMap((c) => c.telefones || []))];
}

// Sem identidade confirmada: só bairro e cidade ("Rua A, 10 - Centro - Ingá/PB" -> "Centro - Ingá/PB")
function regiaoLGPD(e) {
  if (!e) return '';
  const partes = enderecoLGPD(e).split(' - ');
  return partes.length > 1 ? partes.slice(1).join(' - ') : '';
}

// LGPD: mostra rua, bairro e cidade, sem número da casa, complemento nem CEP
// "Rua A, 10 (casa 2) - Centro - Cidade Exemplo/UF" -> "Rua A - Centro - Cidade Exemplo/UF"
function enderecoLGPD(e) {
  const partes = String(e).replace(/\([^)]*\)/g, '').split(/\s+-\s+/).map((p) => p.trim()).filter(Boolean);
  if (!partes.length) return '';
  let rua = partes[0].split(',')[0];
  rua = rua.replace(/\s+(n[º°o]?\.?\s*)?\d+[a-z]?(\s+(apto?\.?|apartamento|casa|bloco|fundos|lote|lt\.?|quadra|qd\.?|km)\b.*)?$/i, '');
  rua = rua.replace(/\s+(km|casa|apto?\.?|lote|quadra|qd\.?)\s*[\w-]*$/i, '').trim();
  const resto = partes.slice(1).filter((p) => !/\bcep\b|^\d{5}-?\d{3}$/i.test(p) && !/^\d+[a-z]?$/i.test(p));
  return [rua, ...resto].filter(Boolean).join(' - ');
}

// "MARIA DA SILVA" -> "Maria da Silva"
function nomeBonito(n) {
  return String(n)
    .toLowerCase()
    .split(/\s+/)
    .map((p) => (['da', 'de', 'do', 'das', 'dos', 'e'].includes(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(' ');
}

function capitalizar(p) {
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}

module.exports = { criarFluxo, OP, listarTextos, salvarTextos, nomeBonito };
