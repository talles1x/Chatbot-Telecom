// Copyright (c) 2026 Talles Oliveira (github.com/talles1x)
// Licença MIT: pode usar e modificar, mantendo este aviso de autoria. Veja o arquivo LICENSE.
// Leitura de texto em imagens (OCR) no próprio computador, com tesseract.js e o modelo em português.
// Usado para o técnico mandar o print da ficha do cliente e o bot achar o contrato no SGP.
const path = require('path');
const fs = require('fs');

let worker = null;
let carregando = null;

async function iniciar() {
  const { createWorker } = require('tesseract.js');
  const pasta = path.dirname(require.resolve('@tesseract.js-data/por/package.json'));
  const langPath = path.join(pasta, '4.0.0_best_int');
  const cachePath = path.join(__dirname, '..', 'modelos', 'ocr');
  fs.mkdirSync(cachePath, { recursive: true });
  return createWorker('por', 1, { langPath, cachePath, gzip: true });
}

// Foto pequena (print reenviado, foto comprimida pelo WhatsApp) é ampliada e passada para tons de cinza:
// com letras miúdas a leitura falha, ampliada 2-3x ela sai certa
async function ampliar(buffer, log) {
  try {
    let Jimp;
    try { Jimp = require('jimp'); } catch { Jimp = require(path.join(__dirname, '..', 'vendor', 'node_modules', 'jimp')); }
    const img = await Jimp.read(buffer);
    const largura = img.bitmap.width;
    if (largura < 1400) img.scale(Math.min(3, 2400 / largura), Jimp.RESIZE_BICUBIC);
    img.greyscale();
    return await img.getBufferAsync(Jimp.MIME_PNG);
  } catch (e) {
    if (!/Cannot find module/.test(e.message)) log(`[imagem] não consegui ampliar a imagem (${e.message}), lendo do jeito que veio`);
    return buffer;
  }
}

// Texto da imagem (Buffer) ou null se o OCR não estiver instalado / falhar
async function lerTexto(buffer, log = console.log) {
  try {
    if (!worker) {
      carregando = carregando || iniciar();
      worker = await carregando;
    }
    const r = await worker.recognize(await ampliar(buffer, log));
    return (r && r.data && r.data.text) || '';
  } catch (e) {
    carregando = null;
    worker = null;
    log(`[imagem] não consegui ler a imagem (${e.message}) - rode o instalar.bat`);
    return null;
  }
}

// Do texto lido: nome do cliente e números que podem ser o ID/contrato no SGP
function dadosDaFicha(texto) {
  const linhas = String(texto || '').split('\n').map((l) => l.trim()).filter(Boolean);
  // Nome: a linha depois de "Nome", ou a primeira linha só de letras maiúsculas com 2+ palavras
  let nome = '';
  const iNome = linhas.findIndex((l) => /^nome\b/i.test(l));
  if (iNome >= 0) nome = linhas[iNome].replace(/^nome\s*:?\s*/i, '') || linhas[iNome + 1] || '';
  if (!/[a-zà-ú]{2,}\s+[a-zà-ú]{2,}/i.test(nome)) {
    nome = linhas.find((l) => /^[A-ZÀ-Ú][A-ZÀ-Ú .']+$/.test(l) && l.split(/\s+/).length >= 2 && !/\b(ZONA|RURAL|RUA|SITIO|SÍTIO|AVENIDA|ATIVO|SUSPENSO|CANCELADO)\b/.test(l)) || '';
  }
  // CPF/CNPJ, se aparecer na imagem
  const doc = (String(texto || '').match(/\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b|\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/) || [''])[0].replace(/\D/g, '');
  // Números: tira CPF/CNPJ, datas, horas, telefones, coordenadas e CEP; sobram os IDs (1 a 7 dígitos)
  const limpo = String(texto || '')
    .replace(/\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b|\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g, ' ')
    .replace(/\d{1,2}\/\d{1,2}\/\d{2,4}/g, ' ')
    .replace(/\d{1,2}:\d{2}(:\d{2})?/g, ' ')
    .replace(/\(?\d{2}\)?\s*9?\s?\d{4}[-\s]?\d{3,4}/g, ' ')
    .replace(/-?\d+[.,]\s?\d{3,}/g, ' ')
    .replace(/\d{5}-\d{3}/g, ' ');
  const numeros = [...new Set((limpo.match(/\b\d{2,7}\b/g) || []))].slice(0, 6);
  return { nome: nome.trim(), numeros, doc };
}

// O texto parece o print da ficha do cliente no app do SGP? (documento, foto de casa etc. não)
function ehFichaSgp(texto) {
  const t = String(texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const marcas = [/latitude/, /longitude/, /contrato\s*status/, /data do status/, /copiar/, /observac/, /endere/, /contato/];
  return marcas.filter((m) => m.test(t)).length >= 3;
}

// ---------- Comprovante de pagamento (Pix, transferência, boleto pago) ----------
const MESES = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };
const paraNumero = (txt) => Number(String(txt).replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
// Do texto lido: valor pago, data, se parece mesmo um comprovante e o trecho do recebedor
function dadosComprovante(texto) {
  const bruto = String(texto || '');
  const t = bruto.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  // Palavras fortes de comprovante. "pix" ou "destino" sozinhos aparecem em print de boleto, de app e de conversa,
  // então só contam junto com outra palavra de pagamento
  const forte = /comprovante|pagamento (efetuado|realizado|concluido|aprovado)|pago com sucesso|transferencia (realizada|efetuada|enviada|concluida)|pix (enviado|realizado|efetuado|concluido)|id da transacao|autenticacao|codigo de autenticacao/.test(t);
  const fracas = ['pix', 'transferencia', 'recebedor', 'favorecido', 'pagador', 'destino', 'instituicao', 'chave'].filter((w) => t.includes(w)).length;
  const pareceComprovante = forte || fracas >= 2;
  // Valor: de preferência na linha que fala "valor"/"total"; se não, o primeiro "R$"
  const linhas = t.split('\n');
  const RE_VALOR = /r\s?\$\s*(\d{1,3}(?:[.\s]?\d{3})*,\d{2})|(\d{1,3}(?:\.\d{3})*,\d{2})/;
  let valor = null;
  for (let i = 0; i < linhas.length && valor === null; i++) {
    if (/\b(valor|total|pago|quantia)\b/.test(linhas[i]) && !/\b(tarifa|saldo|limite|desconto)\b/.test(linhas[i])) {
      const m = linhas[i].match(RE_VALOR) || (linhas[i + 1] || '').match(RE_VALOR);
      if (m) valor = paraNumero(m[1] || m[2]);
    }
  }
  if (valor === null) { const m = t.match(/r\s?\$\s*(\d{1,3}(?:[.\s]?\d{3})*,\d{2})/); if (m) valor = paraNumero(m[1]); }
  // Data: 03/12/2026, 03-12-2026 ou "03 dez 2026" / "3 de dezembro de 2026"
  let data = '';
  const d1 = t.match(/\b(\d{2})[/.-](\d{2})[/.-](\d{4}|\d{2})\b/);
  if (d1) data = `${d1[3].length === 2 ? `20${d1[3]}` : d1[3]}-${d1[2]}-${d1[1]}`;
  else {
    const d2 = t.match(/\b(\d{1,2})\s*(?:de\s*)?(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*\.?\s*(?:de\s*)?(\d{4})\b/);
    if (d2) data = `${d2[3]}-${String(MESES[d2[2]]).padStart(2, '0')}-${d2[1].padStart(2, '0')}`;
  }
  return { valor: Number.isFinite(valor) && valor > 0 ? valor : null, data, pareceComprovante, texto: t };
}

module.exports = { lerTexto, dadosDaFicha, ehFichaSgp, dadosComprovante };
