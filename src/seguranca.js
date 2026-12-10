// Copyright (c) 2026 Talles Oliveira (github.com/talles1x)
// Licença MIT: pode usar e modificar, mantendo este aviso de autoria. Veja o arquivo LICENSE.
// Segurança do painel quando ele é aberto para a rede interna (outros computadores do escritório):
// certificado HTTPS próprio, lista de IPs permitidos, limite de pedidos por IP (contra excesso de
// acessos / DDoS na rede), bloqueio temporário de quem abusa e cabeçalhos de proteção do navegador.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const PASTA = path.join(__dirname, '..', 'dados');

// ---------- IPs ----------
const limparIp = (ip) => String(ip || '').replace(/^::ffff:/, '').replace(/%.*$/, '');
const ehLocal = (ip) => ['127.0.0.1', '::1'].includes(limparIp(ip));

function ipParaNumero(ip) {
  const p = limparIp(ip).split('.').map(Number);
  if (p.length !== 4 || p.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) return null;
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}
// "192.168.0.0/16", "10.0.0.5" ou "192.168.1.10-192.168.1.50"
function casaFaixa(ip, faixa) {
  const n = ipParaNumero(ip);
  if (n === null) return limparIp(ip) === faixa.trim();
  const f = faixa.trim();
  if (f.includes('-')) {
    const [a, b] = f.split('-').map(ipParaNumero);
    return a !== null && b !== null && n >= a && n <= b;
  }
  const [base, bits = '32'] = f.split('/');
  const b = ipParaNumero(base);
  const m = Number(bits);
  if (b === null || !(m >= 0 && m <= 32)) return false;
  const mascara = m === 0 ? 0 : (0xffffffff << (32 - m)) >>> 0;
  return ((n & mascara) >>> 0) === ((b & mascara) >>> 0);
}
// Só redes privadas (nunca internet): 10.x, 172.16-31.x, 192.168.x e o próprio computador
const REDES_PRIVADAS = ['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'];
// Faixa compartilhada de provedor (CGNAT, 100.64.0.0/10): não existe na internet, mas também não é
// "rede de escritório". Só entra quando o IP/faixa for liberado um a um em PAINEL_IPS_EXTRAS.
const REDE_PROVEDOR = '100.64.0.0/10';
function ipPermitido(ip, lista, extras = [], liberados = []) {
  if (ehLocal(ip)) return true;
  // Liberados à mão no painel (Configurações › Acesso remoto): só o IP exato, um a um
  if (liberados.length && liberados.includes(limparIp(ip))) return true;
  // Liberados um a um (rede interna do provedor): nunca IP público
  if (extras.length && extras.some((f) => casaFaixa(ip, f)) && [...REDES_PRIVADAS, REDE_PROVEDOR].some((r) => casaFaixa(ip, r))) return true;
  const faixas = lista && lista.length ? lista : REDES_PRIVADAS;
  // Mesmo configurando faixas, IP público nunca entra
  return REDES_PRIVADAS.some((r) => casaFaixa(ip, r)) && faixas.some((f) => casaFaixa(ip, f));
}

// ---------- IPs remotos liberados à mão (Configurações › Acesso remoto) ----------
// Ficam só em dados/ips-liberados.json (nunca no GitHub). Vale na hora, sem reiniciar.
const ipValido = (ip) => /^\d{1,3}(\.\d{1,3}){3}$/.test(String(ip || '')) && ipParaNumero(ip) !== null;
function tipoIp(ip) {
  if (REDES_PRIVADAS.some((r) => casaFaixa(ip, r))) return 'interna';
  if (casaFaixa(ip, REDE_PROVEDOR)) return 'provedor';
  return 'internet';
}
// Faixas que não são de ninguém (nem endereço de aparelho): não faz sentido liberar
const IPS_INVALIDOS = ['0.0.0.0/8', '127.0.0.0/8', '169.254.0.0/16', '224.0.0.0/3', '255.255.255.255/32'];
function criarIpsLiberados(log = () => {}) {
  const ARQ = path.join(PASTA, 'ips-liberados.json');
  const ARQ_FIREWALL = path.join(PASTA, 'ips-liberados.txt'); // lido pelo liberar-painel-na-rede.bat
  let itens = [];
  try { if (fs.existsSync(ARQ)) itens = JSON.parse(fs.readFileSync(ARQ, 'utf-8')).filter((i) => ipValido(i.ip)); } catch {}
  let ips = itens.map((i) => i.ip);
  const salvar = () => {
    ips = itens.map((i) => i.ip);
    try {
      fs.mkdirSync(PASTA, { recursive: true });
      fs.writeFileSync(`${ARQ}.tmp`, JSON.stringify(itens, null, 2));
      fs.renameSync(`${ARQ}.tmp`, ARQ);
      fs.writeFileSync(ARQ_FIREWALL, ips.join(','));
    } catch (e) { log(`[segurança] erro ao salvar os IPs liberados: ${e.message}`); }
  };
  function adicionar(ip, nome, por) {
    ip = limparIp(String(ip || '').trim());
    if (!ipValido(ip)) throw new Error('IP inválido. Use o formato 203.0.113.20');
    if (IPS_INVALIDOS.some((f) => casaFaixa(ip, f))) throw new Error('esse endereço não é de um aparelho');
    if (ips.includes(ip)) throw new Error('esse IP já está liberado');
    if (itens.length >= 50) throw new Error('limite de 50 IPs liberados');
    itens.push({ ip, nome: String(nome || '').replace(/[<>]/g, '').trim().slice(0, 40), por: String(por || '').slice(0, 40), em: Date.now() });
    salvar();
    log(`[segurança] IP ${ip} liberado no painel${por ? ` por ${por}` : ''}`);
  }
  function remover(ip) {
    const antes = itens.length;
    itens = itens.filter((i) => i.ip !== ip);
    if (itens.length === antes) throw new Error('esse IP não está na lista');
    salvar();
    log(`[segurança] IP ${ip} removido do acesso remoto`);
  }
  return { lista: () => ips, itens: () => itens.map((i) => ({ ...i, tipo: tipoIp(i.ip) })), adicionar, remover };
}

// IPs e nome deste computador na rede (vão no certificado e na lista de endereços aceitos)
function enderecosDaMaquina() {
  const ips = [];
  const virtuais = [];
  for (const [placa, lista] of Object.entries(os.networkInterfaces())) {
    // Placas virtuais (WSL, Hyper-V, VirtualBox, VMware, Docker) não são a rede do escritório: ficam por último
    const virtual = /vethernet|wsl|hyper-v|virtualbox|vmware|docker|vbox|loopback/i.test(placa);
    // Também os IPs do próprio computador na rede interna do provedor (100.64.x a 100.127.x)
    for (const i of lista || []) if (i.family === 'IPv4' && !i.internal && (ipPermitido(i.address) || casaFaixa(i.address, '100.64.0.0/10'))) (virtual ? virtuais : ips).push(i.address);
  }
  return { ips: [...new Set([...ips, ...virtuais])], principais: [...new Set(ips)], nome: os.hostname().toLowerCase() };
}

// ---------- Certificado HTTPS próprio (autoassinado), gerado no próprio computador ----------
// Criptografa tudo que passa pela rede (senhas, conversas, CPF). Feito com o crypto do Node, sem programa extra.
const der = {
  tam(n) {
    if (n < 0x80) return Buffer.from([n]);
    const b = [];
    while (n > 0) { b.unshift(n & 0xff); n >>= 8; }
    return Buffer.from([0x80 | b.length, ...b]);
  },
  tlv(tag, conteudo) { return Buffer.concat([Buffer.from([tag]), der.tam(conteudo.length), conteudo]); },
  seq(...itens) { return der.tlv(0x30, Buffer.concat(itens)); },
  set(...itens) { return der.tlv(0x31, Buffer.concat(itens)); },
  int(buf) { if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0]), buf]); return der.tlv(0x02, buf); },
  oid(texto) {
    const p = texto.split('.').map(Number);
    const bytes = [40 * p[0] + p[1]];
    for (const v of p.slice(2)) {
      const pedaco = [v & 0x7f];
      let x = v >> 7;
      while (x > 0) { pedaco.unshift((x & 0x7f) | 0x80); x >>= 7; }
      bytes.push(...pedaco);
    }
    return der.tlv(0x06, Buffer.from(bytes));
  },
  utf8(t) { return der.tlv(0x0c, Buffer.from(t, 'utf8')); },
  tempo(d) {
    const z = (n) => String(n).padStart(2, '0');
    const t = `${z(d.getUTCFullYear() % 100)}${z(d.getUTCMonth() + 1)}${z(d.getUTCDate())}${z(d.getUTCHours())}${z(d.getUTCMinutes())}${z(d.getUTCSeconds())}Z`;
    return der.tlv(0x17, Buffer.from(t));
  },
  bits(buf) { return der.tlv(0x03, Buffer.concat([Buffer.from([0]), buf])); },
  octeto(buf) { return der.tlv(0x04, buf); },
  explicito(n, buf) { return der.tlv(0xa0 + n, buf); },
};
const pemDe = (derBuf) => `-----BEGIN CERTIFICATE-----\n${derBuf.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
const ALGORITMO = der.seq(der.oid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00])); // sha256WithRSA
const nomeCN = (cn) => der.seq(der.set(der.seq(der.oid('2.5.4.3'), der.utf8(cn))));
const extensao = (oid, valor, critica = false) => der.seq(der.oid(oid), ...(critica ? [Buffer.from([0x01, 0x01, 0xff])] : []), der.octeto(valor));
const bitsUso = (byte, sobra) => der.tlv(0x03, Buffer.from([sobra, byte]));
const idChave = (spki) => crypto.createHash('sha1').update(spki).digest();

function assinar({ assunto, emissor, spki, extensoes, chaveEmissor, dias }) {
  const tbs = der.seq(
    der.explicito(0, der.int(Buffer.from([2]))),
    der.int(crypto.randomBytes(16)),
    ALGORITMO, emissor, der.seq(der.tempo(new Date(Date.now() - 86400000)), der.tempo(new Date(Date.now() + dias * 86400000))), assunto,
    spki, der.explicito(3, der.seq(...extensoes)),
  );
  return der.seq(tbs, ALGORITMO, der.bits(crypto.sign('sha256', tbs, chaveEmissor)));
}

// Autoridade certificadora própria do painel (fica só neste computador). Instalada uma vez em cada PC do
// escritório, faz o navegador confiar no painel (cadeado normal, sem "Não seguro").
// Por segurança ela só vale para IPs de rede privada e "localhost" (restrição de nomes): mesmo que alguém
// copiasse a chave, não serviria para imitar sites da internet.
const VERSAO_CA = '2'; // 2: inclui a faixa 100.64.0.0/10
function gerarCA(nomeMaquina) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const faixa = (ip, mascara) => der.seq(der.tlv(0x87, Buffer.from([...ip, ...mascara])));
  const permitidos = der.tlv(0xa0, Buffer.concat([
    faixa([10, 0, 0, 0], [255, 0, 0, 0]), faixa([172, 16, 0, 0], [255, 240, 0, 0]),
    faixa([192, 168, 0, 0], [255, 255, 0, 0]), faixa([127, 0, 0, 0], [255, 0, 0, 0]),
    faixa([100, 64, 0, 0], [255, 192, 0, 0]), // rede interna de provedor (CGNAT), também não existe na internet
    der.seq(der.tlv(0x82, Buffer.from('localhost'))),
  ]));
  const nome = nomeCN(`Painel do bot - certificado local (${nomeMaquina})`);
  const cert = assinar({
    assunto: nome, emissor: nome, spki, chaveEmissor: privateKey, dias: 3650,
    extensoes: [
      extensao('2.5.29.19', der.seq(Buffer.from([0x01, 0x01, 0xff]), der.int(Buffer.from([0]))), true), // é CA, sem CAs abaixo
      extensao('2.5.29.15', bitsUso(0x06, 1), true), // só assina certificados
      extensao('2.5.29.14', der.octeto(idChave(spki))),
      extensao('2.5.29.30', der.seq(permitidos), true), // só IPs privados e localhost
    ],
  });
  return { cert: pemDe(cert), key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

// Certificado do servidor (dura 397 dias, o máximo que os navegadores aceitam), assinado pela CA
function gerarCertificado(ca, ips) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const caX = new crypto.X509Certificate(ca.cert);
  const caSpki = caX.publicKey.export({ type: 'spki', format: 'der' });
  const san = Buffer.concat([der.tlv(0x82, Buffer.from('localhost')), ...ips.map((ip) => der.tlv(0x87, Buffer.from(ip.split('.').map(Number))))]);
  const cert = assinar({
    assunto: nomeCN('Painel do bot'), emissor: der.seq(der.set(der.seq(der.oid('2.5.4.3'), der.utf8(caX.subject.replace(/^CN=/, ''))))),
    spki, chaveEmissor: crypto.createPrivateKey(ca.key), dias: 397,
    extensoes: [
      extensao('2.5.29.17', der.seq(san)), // nomes e IPs aceitos
      extensao('2.5.29.19', der.seq(), true), // não é autoridade certificadora
      extensao('2.5.29.15', bitsUso(0xa0, 5), true), // assinatura + troca de chave
      extensao('2.5.29.37', der.seq(der.oid('1.3.6.1.5.5.7.3.1'))), // servidor web
      extensao('2.5.29.14', der.octeto(idChave(spki))),
      extensao('2.5.29.35', der.seq(der.tlv(0x80, idChave(caSpki)))), // quem assinou
    ],
  });
  return { cert: pemDe(cert), key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

// CA salva (ou nova); certificado do servidor refeito se não existir, vencer, mudar o IP ou não for da CA
// enderecosExtras: IPs pelos quais o painel é aberto que não são do próprio computador
// (ex.: IP do roteador com a porta redirecionada para este PC)
function certificado(log = console.log, enderecosExtras = []) {
  const arq = (n) => path.join(PASTA, n);
  fs.mkdirSync(PASTA, { recursive: true });
  const { ips, nome } = enderecosDaMaquina();
  let ca = null;
  try {
    const versaoOk = (() => { try { return fs.readFileSync(arq('painel-ca.versao'), 'utf8').trim() === VERSAO_CA; } catch { return false; } })();
    if (versaoOk && fs.existsSync(arq('painel-ca.pem')) && fs.existsSync(arq('painel-ca-chave.pem'))) {
      ca = { cert: fs.readFileSync(arq('painel-ca.pem'), 'utf8'), key: fs.readFileSync(arq('painel-ca-chave.pem'), 'utf8') };
      if (new Date(new crypto.X509Certificate(ca.cert).validTo).getTime() < Date.now() + 30 * 86400000) ca = null;
    }
  } catch { ca = null; }
  if (!ca) {
    ca = gerarCA(nome);
    fs.writeFileSync(arq('painel-ca-chave.pem'), ca.key, { mode: 0o600 });
    fs.writeFileSync(arq('painel-ca.pem'), ca.cert);
    fs.writeFileSync(arq('painel-ca.versao'), VERSAO_CA);
    try { fs.unlinkSync(arq('painel-cert.pem')); } catch {}
    log('[segurança] certificado local do painel (CA) criado: instale em cada computador para o navegador confiar');
  }
  const extras = enderecosExtras.filter((ip) => ipParaNumero(ip) !== null && (ipPermitido(ip) || casaFaixa(ip, '100.64.0.0/10')));
  const todosIps = [...new Set(['127.0.0.1', ...ips, ...extras])];
  const caX = new crypto.X509Certificate(ca.cert);
  try {
    if (fs.existsSync(arq('painel-cert.pem')) && fs.existsSync(arq('painel-chave.pem'))) {
      const cert = fs.readFileSync(arq('painel-cert.pem'), 'utf8');
      const x = new crypto.X509Certificate(cert);
      const cobre = todosIps.every((ip) => (x.subjectAltName || '').includes(`IP Address:${ip}`));
      if (cobre && x.verify(caX.publicKey) && new Date(x.validTo).getTime() > Date.now() + 15 * 86400000) {
        return { cert, key: fs.readFileSync(arq('painel-chave.pem'), 'utf8'), ca: ca.cert, ips, nome };
      }
    }
  } catch {}
  const novo = gerarCertificado(ca, todosIps);
  fs.writeFileSync(arq('painel-chave.pem'), novo.key, { mode: 0o600 });
  fs.writeFileSync(arq('painel-cert.pem'), novo.cert);
  log(`[segurança] certificado HTTPS do painel gerado para ${['localhost', ...todosIps].join(', ')}`);
  return { ...novo, ca: ca.cert, ips, nome };
}

// Instalador para Windows (rodar em cada PC do escritório): coloca a CA do painel nas "Autoridades de
// Certificação Raiz Confiáveis". Depois disso Chrome e Edge mostram o cadeado normal.
function instaladorCA(caPem) {
  const b64 = new crypto.X509Certificate(caPem).raw.toString('base64');
  return [
    '@echo off',
    'rem Instala o certificado do painel do bot neste computador (Chrome e Edge passam a confiar no painel).',
    'rem O certificado so vale para enderecos de rede interna (IPs privados), nunca para sites da internet.',
    'net session >nul 2>&1',
    'if errorlevel 1 (',
    '  echo Pedindo permissao de administrador...',
    `  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"`,
    '  exit /b',
    ')',
    `powershell -NoProfile -Command "[IO.File]::WriteAllBytes($env:TEMP + '\\painel-bot-ca.cer', [Convert]::FromBase64String('${b64}'))"`,
    'certutil -addstore -f Root "%TEMP%\\painel-bot-ca.cer"',
    'if errorlevel 1 (',
    '  echo Nao consegui instalar o certificado.',
    ') else (',
    '  echo.',
    '  echo Pronto! Feche e abra o navegador de novo: o painel vai aparecer com o cadeado de conexao segura.',
    ')',
    'del "%TEMP%\\painel-bot-ca.cer" >nul 2>&1',
    'pause',
  ].join('\r\n') + '\r\n';
}

// ---------- Limite de pedidos por IP (contra excesso de acessos / ataques na rede) ----------
function criarLimitador({ porMinuto = 600, bloqueioMin = 10, log = console.log } = {}) {
  const contas = new Map(); // ip -> { fichas, em, excessos }
  const bloqueados = new Map(); // ip -> até quando
  setInterval(() => {
    const agora = Date.now();
    for (const [ip, ate] of bloqueados) if (ate < agora) bloqueados.delete(ip);
    for (const [ip, c] of contas) if (agora - c.em > 10 * 60000) contas.delete(ip);
  }, 60000).unref();
  return {
    // true = pode seguir; false = passou do limite
    permitir(ip, custo = 1) {
      const agora = Date.now();
      if ((bloqueados.get(ip) || 0) > agora) return false;
      const c = contas.get(ip) || { fichas: porMinuto, em: agora, excessos: 0 };
      c.fichas = Math.min(porMinuto, c.fichas + ((agora - c.em) / 60000) * porMinuto);
      c.em = agora;
      if (c.fichas < custo) {
        c.excessos++;
        contas.set(ip, c);
        if (c.excessos >= 50) {
          bloqueados.set(ip, agora + bloqueioMin * 60000);
          c.excessos = 0;
          log(`[segurança] IP ${ip} bloqueado por ${bloqueioMin} min (pedidos demais ao painel)`);
        }
        return false;
      }
      c.fichas -= custo;
      contas.set(ip, c);
      return true;
    },
    bloquear(ip, minutos, motivo) {
      bloqueados.set(ip, Date.now() + minutos * 60000);
      log(`[segurança] IP ${ip} bloqueado por ${minutos} min (${motivo})`);
    },
    bloqueado: (ip) => (bloqueados.get(ip) || 0) > Date.now(),
  };
}

// ---------- Entrada segura ----------
// JSON sem chaves que alteram objetos internos do JavaScript (__proto__, constructor, prototype)
// e sem aninhamento exagerado.
function jsonSeguro(texto) {
  const obj = JSON.parse(texto, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v));
  const fundo = (o, n) => { if (n > 12) throw new Error('pedido inválido'); if (o && typeof o === 'object') for (const v of Object.values(o)) fundo(v, n + 1); };
  fundo(obj, 0);
  return obj;
}
// Parâmetros do endereço: tamanho máximo, sem caracteres de controle, e formato certo nos conhecidos.
// O painel não usa banco SQL (os dados ficam em arquivos), e o SGP recebe os valores como dados,
// nunca como comando; mesmo assim, recusa o que não tem cara do esperado.
const FORMATOS = {
  id: /^[\w.@:+-]{1,120}$/, // conversa ou mensagem do WhatsApp (5583...@c.us, ...@lid, true_..._ABC)
  doc: /^[\d.\-/ ]{0,20}$/, // CPF/CNPJ
  dias: /^\d{1,3}$/, caixa: /^\d{1,2}$/, data: /^\d{4}-\d{2}-\d{2}$/,
  atendente: /^[\p{L}\p{N} .'-]{0,40}$/u,
  contrato: /^\d{1,12}$/,
};
function parametroInvalido(params) {
  for (const [k, v] of params) {
    if (v.length > 300 || /[\u0000-\u001f\u007f]/.test(v)) return k;
    if (FORMATOS[k] && v !== '' && !FORMATOS[k].test(v)) return k;
  }
  return null;
}

// ---------- Cabeçalhos de proteção do navegador ----------
function cabecalhos(res, https) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(), payment=(), usb=()');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:", "img-src 'self' data: blob: https:", "media-src 'self' blob: data:",
    "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "object-src 'none'",
  ].join('; '));
  if (https) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

module.exports = { criarIpsLiberados, ipValido, tipoIp, jsonSeguro, parametroInvalido, limparIp, ehLocal, ipPermitido, casaFaixa, enderecosDaMaquina, certificado, instaladorCA, criarLimitador, cabecalhos, REDES_PRIVADAS };
