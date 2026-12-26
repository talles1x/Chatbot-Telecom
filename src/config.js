// Copyright (c) 2026 Talles Oliveira (github.com/talles1x)
// Licença MIT: pode usar e modificar, mantendo este aviso de autoria. Veja o arquivo LICENSE.
require('dotenv').config();

const num = (v, padrao) => (v === undefined || v === '' ? padrao : Number(v));
// Lista de IPs/faixas (192.168.0.0/24, 10.0.0.5, 192.168.1.10-192.168.1.50): mantém pontos, barra e hífen
const listaIps = (v) => String(v || '').split(/[,;\s]+/).map((x) => x.trim()).filter((x) => /^[\d.\/-]+$/.test(x));
const lista = (v) =>
  (v || '')
    .split(',')
    .map((s) => s.replace(/\D/g, ''))
    .filter(Boolean);

// "a=1,b=2" -> [['a','1'],['b','2']]
function pares(t) {
  return String(t || '').split(',').map((p) => p.split('=').map((x) => x.trim())).filter(([a, b]) => a && b);
}

function lerCaixas() {
  const separar = (t) => String(t || '').split(',').map((x) => x.trim()).filter(Boolean);
  if ((process.env.CAIXAS || '').trim()) {
    return process.env.CAIXAS.split(';').map((c) => {
      const [nome, usuarios, numeros] = c.split('|');
      return {
        nome: String(nome || '').trim(),
        usuarios: separar(usuarios).map((x) => x.toLowerCase()),
        numeros: separar(numeros).map((x) => x.replace(/\D/g, '')),
      };
    }).filter((c) => c.nome || c.usuarios.length);
  }
  const usuarios = separar(process.env.CAIXA_USUARIOS_SGP).map((x) => x.toLowerCase());
  return usuarios.length || process.env.CAIXA_NOME
    ? [{ nome: (process.env.CAIXA_NOME || '').trim(), usuarios, numeros: [] }] // numeros vazio = todos da equipe
    : [];
}

function lerTurnos(txt) {
  return txt.split(',').map((t) => {
    const [ini, fim] = t.trim().split('-');
    const min = (h) => {
      const [hh, mm] = h.split(':').map(Number);
      return hh * 60 + (mm || 0);
    };
    return { ini: min(ini), fim: min(fim) };
  });
}

module.exports = {
  sgp: {
    url: (process.env.SGP_URL || '').replace(/\/+$/, ''),
    token: process.env.SGP_TOKEN || '',
    app: process.env.SGP_APP || '',
    formato: (process.env.SGP_FORMATO || 'json').toLowerCase(),
    mock: process.env.SGP_MOCK === 'true' || process.argv.includes('--mock'),
  },
  debug: process.env.DEBUG === 'true',
  empresa: process.env.EMPRESA_NOME || 'Minha Telecom',
  // Identidade visual do painel: cor principal, cor escura da marca e logo (arquivo na pasta do bot, ex.: midia/logo.png)
  marca: {
    cor: /^#[0-9a-f]{6}$/i.test(process.env.PAINEL_COR || '') ? process.env.PAINEL_COR : '',
    corEscura: /^#[0-9a-f]{6}$/i.test(process.env.PAINEL_COR_ESCURA || '') ? process.env.PAINEL_COR_ESCURA : '',
    logo: process.env.PAINEL_LOGO || '',
  },
  testeNumeros: lista(process.env.TESTE_NUMEROS),
  // Disparos em massa (cobrança, aviso) enviados pelo número da empresa: trechos separados por "|".
  // O bot não trata como atendente assumindo a conversa. Mensagens com caracteres invisíveis
  // (que as ferramentas de disparo colocam) já são reconhecidas sem configurar nada.
  disparoTrechos: (process.env.DISPARO_TRECHOS || '').split('|').map((s) => s.trim()).filter(Boolean),
  ignorarNumeros: lista(process.env.IGNORAR_NUMEROS),
  numeroEquipe: lista(process.env.NUMERO_EQUIPE)[0] || '',
  numeroComercial: lista(process.env.NUMERO_COMERCIAL)[0] || '',
  // Números da equipe (ex.: atendente de um ponto de recebimento): recebem o menu da equipe
  // (fechar o caixa, avisar pré-cadastro, falar com atendente) em vez do menu de cliente
  atendentesNumeros: lista(process.env.ATENDENTE_NUMEROS),
  // Números dos técnicos: menu próprio (consultar cliente, ver se está online, criar ocorrência, atendente)
  // Aceita "558399999999" ou "558399999999=Fulano" (com o nome, o bot cumprimenta e assina as ocorrências)
  // TECNICO_NUMEROS=5583999999999=Fulano,5583888888888=Beltrano@usuario.sgp
  // (@usuario = usuário do técnico no SGP; sem ele, o bot procura pelo nome na lista de técnicos do SGP)
  tecnicos: (process.env.TECNICO_NUMEROS || '').split(',').map((t) => {
    const [numero, ...resto] = t.split('=');
    const [nome, usuario] = resto.join('=').split('@');
    return { numero: numero.replace(/\D/g, ''), nome: String(nome || '').trim(), usuario: String(usuario || '').trim() };
  }).filter((t) => t.numero),
  // Técnicos administradores: ao abrir ocorrência, escolhem para qual técnico vai a O.S.
  tecnicoAdmins: lista(process.env.TECNICO_ADMINS),
  // Caixas para o fechamento: CAIXAS=Nome|usuarios do SGP|números que podem fechar ; Outro caixa|...
  // Ex.: CAIXAS=Centro|joao|5583999999999;Loja 2|maria,ana|5583999999999,5583888888888
  // Sem CAIXAS, vale o formato antigo: um caixa (CAIXA_NOME + CAIXA_USUARIOS_SGP) para os ATENDENTE_NUMEROS.
  caixas: lerCaixas(),
  // Cadastro de cliente pelo menu da equipe: com PRECADASTRO_SGP=true o bot cria o pré-cadastro no SGP
  // (rota /api/precadastro/F ou J). Os ids vêm do SGP (rode diagnostico-precadastro.bat para ver).
  precadastro: {
    ativo: /^(1|true|sim)$/i.test(process.env.PRECADASTRO_SGP || ''),
    planoId: (process.env.PRECADASTRO_PLANO_ID || '').trim(),
    // Plano pelo que foi escrito na ficha: PRECADASTRO_PLANOS=300=12,500=13 (texto contém "300" -> id 12)
    planos: pares(process.env.PRECADASTRO_PLANOS),
    // Dia de vencimento -> id do vencimento no SGP: PRECADASTRO_VENCIMENTOS=5=1,10=2,15=3
    vencimentos: pares(process.env.PRECADASTRO_VENCIMENTOS),
    popId: (process.env.PRECADASTRO_POP_ID || '').trim(),
    portadorId: (process.env.PRECADASTRO_PORTADOR_ID || '').trim(),
    cidade: (process.env.PRECADASTRO_CIDADE || '').trim(),
    uf: (process.env.PRECADASTRO_UF || '').trim(),
  },
  horario: {
    dias: (process.env.HORARIO_DIAS || '1,2,3,4,5,6').split(',').map(Number),
    turnos: lerTurnos(process.env.HORARIO_TURNOS || '08:00-12:00,13:00-17:00'),
    // Horário diferente num dia da semana: HORARIO_TURNOS_SABADO=08:00-17:24 (vale também _DOMINGO, _SEGUNDA...)
    turnosDia: Object.fromEntries(['DOMINGO', 'SEGUNDA', 'TERCA', 'QUARTA', 'QUINTA', 'SEXTA', 'SABADO']
      .map((n, i) => [i, process.env[`HORARIO_TURNOS_${n}`]]).filter(([, v]) => v).map(([i, v]) => [i, lerTurnos(v)])),
    texto: process.env.HORARIO_TEXTO || 'segunda a sábado, das 8h às 12h e das 13h às 17h',
  },
  fuso: process.env.FUSO || 'America/Fortaleza',
  promessaMinDias: num(process.env.PROMESSA_MIN_DIAS, 11),
  // Quantos dias a liberação de confiança dura (o mesmo configurado no SGP)
  promessaDias: num(process.env.PROMESSA_DIAS, 2),
  acordoMinDias: num(process.env.ACORDO_MIN_DIAS, 75),
  pausaHumanoHoras: num(process.env.PAUSA_HUMANO_HORAS, 3),
  // Cliente que volta a escrever logo depois de falar com um atendente continua com o atendente (o bot não manda o menu)
  voltaAtendenteHoras: num(process.env.VOLTA_ATENDENTE_HORAS, 2),
  // Se a pausa venceu sem ninguém encerrar a conversa, o atendimento ainda está em aberto por este tempo
  voltaAtendenteAbertoHoras: num(process.env.VOLTA_ATENDENTE_ABERTO_HORAS, 12),
  sessaoMin: num(process.env.SESSAO_MIN, 30),
  // Pesquisa de satisfação (nota de 1 a 5) depois que um atendente encerra a conversa
  pesquisa: !/^(0|false|nao|não)$/i.test(process.env.PESQUISA_SATISFACAO || ''),
  // Painel na rede interna (outros computadores do escritório): HTTPS, só IPs privados, login obrigatório
  painelRede: {
    ativo: /^(1|true|sim)$/i.test(process.env.PAINEL_REDE || ''),
    porta: num(process.env.PAINEL_REDE_PORTA, 3443),
    // Faixas de IP que podem abrir o painel (vazio = qualquer IP de rede privada). Ex.: 192.168.0.0/24,192.168.0.50
    ips: listaIps(process.env.PAINEL_IPS),
    // IPs/faixas a mais, liberados um a um (ex.: computador na rede interna do provedor, 100.64.x a 100.127.x)
    ipsExtras: listaIps(process.env.PAINEL_IPS_EXTRAS),
    // Endereços que abrem o painel e não são deste computador (ex.: IP do roteador que redireciona a porta)
    enderecos: listaIps(process.env.PAINEL_ENDERECOS),
    // Pedidos por minuto por computador antes de segurar (contra excesso de acessos / ataque)
    limite: num(process.env.PAINEL_LIMITE, 600),
  },
  // Quantos dias de cópia da pasta dados guardar em backups/
  backupDias: num(process.env.BACKUP_DIAS, 14),
  lembreteMin: num(process.env.LEMBRETE_MIN, 10),
  agruparMs: num(process.env.AGRUPAR_MS, 2500),
  delay: { min: num(process.env.DELAY_MIN_MS, 800), max: num(process.env.DELAY_MAX_MS, 2500) },
  maxBoletos: 3,
  // Deixa as conversas atendidas pelo bot como NÃO LIDAS no celular (padrão: sim)
  manterNaoLida: process.env.MANTER_NAO_LIDA !== 'false',
  // LGPD: quantos CPFs/CNPJs diferentes um mesmo WhatsApp pode consultar por dia
  limiteDocsDia: num(process.env.LIMITE_CPFS_DIA, 3),
  audio: {
    ativo: process.env.TRANSCREVER_AUDIO !== 'false',
    modelo: process.env.WHISPER_MODELO || 'Xenova/whisper-small', // "small" erra bem menos em português que o "base" (baixa ~250 MB na 1ª vez)
    maxSegundos: num(process.env.AUDIO_MAX_SEGUNDOS, 90),
  },
};
