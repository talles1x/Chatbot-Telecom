// Copyright (c) 2026 Talles Oliveira (github.com/talles1x)
// Licença MIT: pode usar e modificar, mantendo este aviso de autoria. Veja o arquivo LICENSE.
// Cópia diária da pasta "dados" (atendimentos, relatórios, conversas em andamento, senhas do painel)
// para backups/AAAA-MM-DD. Guarda os últimos dias e apaga os mais antigos.
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const DADOS = path.join(RAIZ, 'dados');

function hoje() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' });
}

function fazerBackup({ pasta = path.join(RAIZ, 'backups'), dias = 14, log = console.log } = {}) {
  try {
    if (!fs.existsSync(DADOS)) return false;
    const destino = path.join(pasta, hoje());
    if (fs.existsSync(destino)) return false; // já fez hoje
    fs.mkdirSync(destino, { recursive: true });
    let n = 0;
    for (const arq of fs.readdirSync(DADOS)) {
      const origem = path.join(DADOS, arq);
      if (!fs.statSync(origem).isFile() || /\.(tmp|pid)$/.test(arq)) continue;
      fs.copyFileSync(origem, path.join(destino, arq));
      n++;
    }
    // Apaga cópias mais antigas que o limite
    const nomes = fs.readdirSync(pasta).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    for (const velho of nomes.slice(0, Math.max(0, nomes.length - dias))) fs.rmSync(path.join(pasta, velho), { recursive: true, force: true });
    log(`[backup] cópia de ${n} arquivo(s) da pasta dados salva em backups/${hoje()}`);
    return true;
  } catch (e) {
    log(`[backup] não consegui fazer a cópia: ${e.message}`);
    return false;
  }
}

// Faz uma cópia logo depois de ligar e confere de hora em hora se já tem a do dia
function agendarBackup(opcoes = {}) {
  setTimeout(() => fazerBackup(opcoes), 60000).unref();
  setInterval(() => fazerBackup(opcoes), 3600000).unref();
}

module.exports = { fazerBackup, agendarBackup };
