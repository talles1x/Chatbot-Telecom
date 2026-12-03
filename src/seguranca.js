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
function ipPermitido(ip, lista) {
  if (ehLocal(ip)) return true;
  const faixas = lista && lista.length ? lista : REDES_PRIVADAS;
  // Mesmo configurando faixas, IP público nunca entra
  return REDES_PRIVADAS.some((r) => casaFaixa(ip, r)) && faixas.some((f) => casaFaixa(ip, f));
}

// IPs e nome deste computador na rede (vão no certificado e na lista de endereços aceitos)
function enderecosDaMaquina() {
  const ips = [];
  for (const lista of Object.values(os.networkInterfaces())) {
    for (const i of lista || []) if (i.family === 'IPv4' && !i.internal && ipPermitido(i.address)) ips.push(i.address);
  }
  return { ips: [...new Set(ips)], nome: os.hostname().toLowerCase() };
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
function gerarCertificado(nomes, ips) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const algoritmo = der.seq(der.oid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00])); // sha256WithRSA
  const nome = der.seq(der.set(der.seq(der.oid('2.5.4.3'), der.utf8('Painel do bot'))));
  const agora = new Date(Date.now() - 86400000);
  const fim = new Date(Date.now() + 825 * 86400000);
  const san = Buffer.concat([
    ...nomes.map((n) => der.tlv(0x82, Buffer.from(n))),
    ...ips.map((ip) => der.tlv(0x87, Buffer.from(ip.split('.').map(Number)))),
  ]);
  const extensoes = der.explicito(3, der.seq(
    der.seq(der.oid('2.5.29.17'), der.octeto(der.seq(san))), // nomes e IPs aceitos
    der.seq(der.oid('2.5.29.19'), der.octeto(der.seq())), // não é autoridade certificadora
    der.seq(der.oid('2.5.29.37'), der.octeto(der.seq(der.oid('1.3.6.1.5.5.7.3.1')))), // servidor web
  ));
  const tbs = der.seq(
    der.explicito(0, der.int(Buffer.from([2]))),
    der.int(crypto.randomBytes(16)),
    algoritmo, nome, der.seq(der.tempo(agora), der.tempo(fim)), nome,
    publicKey.export({ type: 'spki', format: 'der' }),
    extensoes,
  );
  const assinatura = crypto.sign('sha256', tbs, privateKey);
  const cert = der.seq(tbs, algoritmo, der.bits(assinatura));
  const pem = `-----BEGIN CERTIFICATE-----\n${cert.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  return { cert: pem, key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}
// Usa o certificado salvo; gera outro se não existir, se venceu ou se o IP do computador mudou
function certificado(log = console.log) {
  const arqCert = path.join(PASTA, 'painel-cert.pem');
  const arqChave = path.join(PASTA, 'painel-chave.pem');
  const { ips, nome } = enderecosDaMaquina();
  const nomes = [...new Set(['localhost', nome])];
  const todosIps = ['127.0.0.1', ...ips];
  try {
    if (fs.existsSync(arqCert) && fs.existsSync(arqChave)) {
      const cert = fs.readFileSync(arqCert, 'utf8');
      const x = new crypto.X509Certificate(cert);
      const cobre = todosIps.every((ip) => (x.subjectAltName || '').includes(`IP Address:${ip}`));
      if (cobre && new Date(x.validTo).getTime() > Date.now() + 7 * 86400000) return { cert, key: fs.readFileSync(arqChave, 'utf8'), ips, nome };
    }
  } catch {}
  const novo = gerarCertificado(nomes, todosIps);
  fs.mkdirSync(PASTA, { recursive: true });
  fs.writeFileSync(arqChave, novo.key, { mode: 0o600 });
  fs.writeFileSync(arqCert, novo.cert);
  log(`[segurança] certificado HTTPS do painel gerado para ${[...nomes, ...todosIps].join(', ')}`);
  return { ...novo, ips, nome };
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

// ---------- Cabeçalhos de proteção do navegador ----------
function cabecalhos(res, https) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:", "img-src 'self' data: blob: https:", "media-src 'self' blob: data:",
    "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "object-src 'none'",
  ].join('; '));
  if (https) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

module.exports = { limparIp, ehLocal, ipPermitido, casaFaixa, enderecosDaMaquina, certificado, criarLimitador, cabecalhos, REDES_PRIVADAS };
