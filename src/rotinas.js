// Rotinas automáticas do painel:
//  1) Lembrete de vencimento: avisa o cliente alguns dias antes da fatura vencer, já com PIX e código de barras.
//     Desligado por padrão. Só manda para clientes que já conversaram com o bot (CPF e contrato conhecidos),
//     uma vez por fatura, dentro do horário de atendimento, com intervalo entre envios e limite por dia.
//  2) Pós-visita técnica: acompanha as ocorrências abertas dos clientes que falaram com o bot/painel. Quando
//     uma é fechada no SGP, a pesquisa NÃO sai sozinha: fica amarela no painel esperando um atendente confirmar.
// Tudo fica em dados/rotinas.json (só no computador do bot).
const fs = require('fs');
const path = require('path');
const u = require('./util');

const ARQ = path.join(__dirname, '..', 'dados', 'rotinas.json');
const MSG_LEMBRETE = 'Olá{nome}! 😊 Passando para lembrar que sua fatura da {empresa} vence em *{vencimento}*, no valor de *{valor}*.\n\nPara facilitar, mando abaixo o PIX copia e cola e o código de barras. Se já pagou, pode desconsiderar esta mensagem. 💙';
const MSG_POSVISITA = 'Olá{nome}! 😊 Aqui é da {empresa}. Vimos que a visita do nosso técnico foi concluída{protocolo}.\n\n*O seu problema foi resolvido?*';

let atual = null;

function criarRotinas({ client, fluxo, sgp, estado, atendimento, registrar = console.log, enviarComoBot, empresa = '' }) {
  let dados = {};
  try { dados = JSON.parse(fs.readFileSync(ARQ, 'utf-8')); } catch { dados = {}; }
  dados.lembrete = { ativo: false, dias: 2, hora: 9, limite: 50, mensagem: '', ...(dados.lembrete || {}) };
  dados.lembreteEnviados = dados.lembreteEnviados || {}; // "contrato:AAAA-MM-DD" -> quando
  dados.lembreteHistorico = dados.lembreteHistorico || [];
  dados.posvisita = { ativo: true, ...(dados.posvisita || {}) };
  dados.acompanhar = dados.acompanhar || {}; // chatId -> { contrato, desde, abertas: { numero: {tipo, data} } }
  dados.pendentes = dados.pendentes || [];
  dados.respostas = dados.respostas || [];
  const salvar = () => { try { fs.mkdirSync(path.dirname(ARQ), { recursive: true }); fs.writeFileSync(ARQ, JSON.stringify(dados, null, 2)); } catch (e) { registrar(`[rotinas] não salvou: ${e.message}`); } };
  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
  const primeiroNome = (id) => { const n = String(atendimento.nomeSgp(id) || '').trim().split(/\s+/)[0] || ''; return n ? n.toLowerCase().replace(/^./, (x) => x.toUpperCase()) : ''; };
  const moeda = (v) => Number(String(v ?? 0).replace(',', '.')).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const dataBR = (iso) => { const m = String(iso || '').match(/(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || ''); };
  const maisDias = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const ocupado = (id) => (fluxo.estaPausado && fluxo.estaPausado(id)) || Boolean(atendimento.ticket(id));
  const valido = (id) => /@(c\.us|lid)$/.test(String(id));

  // ================= 1) Lembrete de vencimento =================
  let rodando = false;
  // Quem receberia o lembrete hoje (sem enviar nada)
  async function candidatosLembrete() {
    const cfgL = dados.lembrete;
    const alvo = maisDias(u.agoraLocal().hojeISO, Number(cfgL.dias) || 0);
    const vistos = new Set();
    const lista = [];
    for (const [id, c] of Object.entries((estado.todosClientes && estado.todosClientes()) || {})) {
      if (!valido(id) || !c || !c.doc || !c.contrato) continue;
      if (vistos.has(String(c.contrato))) continue;
      vistos.add(String(c.contrato));
      let faturas = [];
      try { faturas = await sgp.titulosAbertos(c.doc, c.contrato); } catch { continue; }
      await esperar(250); // não sobrecarrega o SGP
      for (const f of faturas) {
        if (f.acordo || u.paraISO(f.vencimento) !== alvo) continue;
        const chave = `${c.contrato}:${alvo}`;
        lista.push({ id, contrato: c.contrato, nome: primeiroNome(id), vencimento: alvo, valor: f.valor, fatura: f, jaEnviado: Boolean(dados.lembreteEnviados[chave]), ocupado: ocupado(id), chave });
      }
    }
    return { alvo, lista };
  }
  async function enviarLembrete(item) {
    const f = item.fatura;
    const texto = (dados.lembrete.mensagem || MSG_LEMBRETE)
      .replace(/\{nome\}/g, item.nome ? `, ${item.nome}` : '').replace(/\{empresa\}/g, empresa || 'nossa empresa')
      .replace(/\{vencimento\}/g, dataBR(item.vencimento)).replace(/\{valor\}/g, moeda(f.valor));
    const msgs = [`${texto}${f.link ? `\n\nBoleto em PDF: ${f.link}` : ''}`];
    if (f.pix) msgs.push('💠 *PIX copia e cola* (toque e segure a próxima mensagem para copiar):', String(f.pix));
    if (f.linha) msgs.push('🔢 *Código de barras*:', String(f.linha));
    for (const m of msgs) { await enviarComoBot(item.id, m); await esperar(900); }
  }
  async function rodarLembretes({ manual = false, quem = '' } = {}) {
    if (rodando) return { erro: 'já está enviando' };
    rodando = true;
    let enviados = 0, pulados = 0;
    try {
      const { alvo, lista } = await candidatosLembrete();
      const hoje = u.agoraLocal().hojeISO;
      const jaHoje = dados.lembreteHistorico.filter((h) => h.dia === hoje).length;
      const limite = Math.max(0, (Number(dados.lembrete.limite) || 50) - jaHoje);
      registrar(`[lembrete] ${manual ? `rodado por ${quem}` : 'rotina do dia'}: ${lista.length} fatura(s) vencendo em ${dataBR(alvo)}`);
      for (const item of lista) {
        if (item.jaEnviado || dados.lembreteEnviados[item.chave]) continue;
        if (enviados >= limite) { pulados++; continue; }
        if (ocupado(item.id)) { pulados++; continue; } // está com atendente: não interrompe
        if (!u.dentroDoHorario()) { registrar('[lembrete] parou: saiu do horário de atendimento'); break; }
        try {
          await enviarLembrete(item);
          dados.lembreteEnviados[item.chave] = Date.now();
          dados.lembreteHistorico.push({ dia: hoje, em: Date.now(), id: item.id, contrato: item.contrato, nome: item.nome, vencimento: item.vencimento, valor: item.valor });
          enviados++;
          salvar();
          registrar(`[lembrete] enviado para o contrato ${item.contrato} (venc. ${dataBR(item.vencimento)})`);
        } catch (e) { registrar(`[lembrete] falhou no contrato ${item.contrato}: ${e.message}`); }
        await esperar(30000 + Math.random() * 30000); // espaçado: o WhatsApp bloqueia número que dispara rápido
      }
      // Limpa o controle de faturas antigas (mais de 60 dias)
      const corte = Date.now() - 60 * 86400000;
      for (const [k, t] of Object.entries(dados.lembreteEnviados)) if (t < corte) delete dados.lembreteEnviados[k];
      dados.lembreteHistorico = dados.lembreteHistorico.slice(-500);
      dados.lembreteUltimoDia = hoje;
      salvar();
      return { enviados, pulados, total: lista.length };
    } finally { rodando = false; }
  }

  // ================= 2) Pós-visita técnica =================
  // Começa a acompanhar as ocorrências de um cliente (aberta pelo painel, ou o bot viu chamado aberto)
  function acompanhar(chatId, contrato, abertas = []) {
    if (!valido(chatId) || !contrato) return;
    const a = dados.acompanhar[chatId] || { contrato: String(contrato), desde: Date.now(), abertas: {} };
    a.contrato = String(contrato);
    a.visto = Date.now();
    for (const o of [].concat(abertas)) if (o && o.numero) a.abertas[String(o.numero)] = a.abertas[String(o.numero)] || { tipo: o.tipo || '', data: o.data || '', desde: Date.now() };
    dados.acompanhar[chatId] = a;
    salvar();
  }
  async function conferirVisitas() {
    if (!dados.posvisita.ativo) return;
    const agora = Date.now();
    for (const [chatId, a] of Object.entries(dados.acompanhar)) {
      // Para de acompanhar depois de 30 dias sem nenhuma ocorrência aberta
      if (!Object.keys(a.abertas).length && agora - (a.visto || a.desde) > 30 * 86400000) { delete dados.acompanhar[chatId]; continue; }
      let abertas;
      try { abertas = await sgp.ocorrenciasAbertas(a.contrato); } catch { continue; }
      await esperar(300);
      const agoraAbertas = new Set(abertas.map((o) => String(o.numero)));
      // Ocorrência nova que alguém abriu no SGP: passa a acompanhar também
      for (const o of abertas) if (!a.abertas[String(o.numero)]) a.abertas[String(o.numero)] = { tipo: o.tipo || '', data: o.data || '', desde: agora };
      for (const [numero, info] of Object.entries(a.abertas)) {
        if (agoraAbertas.has(numero)) continue;
        // Fechou no SGP: vira pesquisa pendente (espera confirmação de um atendente)
        delete a.abertas[numero];
        if (dados.pendentes.some((p) => p.protocolo === numero)) continue;
        dados.pendentes.push({ id: `${numero}-${agora}`, chatId, contrato: a.contrato, protocolo: numero, tipo: info.tipo || '', fechadaEm: agora, nome: primeiroNome(chatId), status: 'pendente' });
        registrar(`[pós-visita] ocorrência ${numero} fechada no SGP: pesquisa esperando confirmação no painel`);
      }
      a.visto = agora;
    }
    // Pendentes esquecidas há mais de 5 dias saem da lista
    dados.pendentes = dados.pendentes.filter((p) => p.status === 'pendente' ? agora - p.fechadaEm < 5 * 86400000 : agora - (p.resolvidaEm || p.fechadaEm) < 30 * 86400000);
    salvar();
  }
  async function confirmarPosVisita(id, quem) {
    const p = dados.pendentes.find((x) => x.id === id && x.status === 'pendente');
    if (!p) throw new Error('essa pesquisa já foi enviada ou descartada');
    if (fluxo.estaPausado && fluxo.estaPausado(p.chatId)) throw new Error('o cliente está em atendimento agora: encerre o atendimento antes de enviar a pesquisa');
    const texto = MSG_POSVISITA.replace(/\{nome\}/g, p.nome ? `, ${p.nome}` : '').replace(/\{empresa\}/g, empresa || 'nossa empresa').replace(/\{protocolo\}/g, p.protocolo ? ` (protocolo ${p.protocolo})` : '');
    await fluxo.iniciarPosVisita(p.chatId, { protocolo: p.protocolo, texto });
    p.status = 'enviada'; p.resolvidaEm = Date.now(); p.por = quem || '';
    salvar();
    registrar(`[pós-visita] pesquisa da ocorrência ${p.protocolo} enviada por ${quem || 'painel'}`);
    return p;
  }
  function descartarPosVisita(id, quem) {
    const p = dados.pendentes.find((x) => x.id === id && x.status === 'pendente');
    if (!p) throw new Error('essa pesquisa já foi enviada ou descartada');
    p.status = 'descartada'; p.resolvidaEm = Date.now(); p.por = quem || '';
    salvar();
    return p;
  }
  function registrarResposta(chatId, r) {
    dados.respostas.push({ chatId, em: Date.now(), ...r });
    dados.respostas = dados.respostas.slice(-2000);
    salvar();
  }

  // Relógio: lembrete 1x por dia depois da hora marcada; visitas a cada 20 min
  setInterval(() => {
    const l = dados.lembrete;
    const agora = u.agoraLocal();
    if (l.ativo && !rodando && dados.lembreteUltimoDia !== agora.hojeISO && agora.minutos >= (Number(l.hora) || 9) * 60 && u.dentroDoHorario()) {
      rodarLembretes().catch((e) => registrar(`[lembrete] erro: ${e.message}`));
    }
  }, 5 * 60000);
  setInterval(() => conferirVisitas().catch((e) => registrar(`[pós-visita] erro: ${e.message}`)), 20 * 60000);
  setTimeout(() => conferirVisitas().catch(() => {}), 60000);

  atual = {
    config: () => ({ lembrete: { ...dados.lembrete, padrao: MSG_LEMBRETE, rodando, ultimoDia: dados.lembreteUltimoDia || null }, posvisita: dados.posvisita }),
    definir({ lembrete, posvisita }) {
      if (lembrete) {
        const l = dados.lembrete;
        if ('ativo' in lembrete) l.ativo = Boolean(lembrete.ativo);
        if ('dias' in lembrete) l.dias = Math.min(10, Math.max(0, Number(lembrete.dias) || 0));
        if ('hora' in lembrete) l.hora = Math.min(17, Math.max(8, Number(lembrete.hora) || 9));
        if ('limite' in lembrete) l.limite = Math.min(200, Math.max(1, Number(lembrete.limite) || 50));
        if ('mensagem' in lembrete) l.mensagem = String(lembrete.mensagem || '').slice(0, 1000);
      }
      if (posvisita && 'ativo' in posvisita) dados.posvisita.ativo = Boolean(posvisita.ativo);
      salvar();
      return this.config();
    },
    candidatosLembrete, rodarLembretes,
    historicoLembretes: () => dados.lembreteHistorico.slice(-100).reverse(),
    pendentes: () => dados.pendentes.filter((p) => p.status === 'pendente').sort((a, b) => a.fechadaEm - b.fechadaEm),
    pendenteDe: (chatId) => dados.pendentes.find((p) => p.chatId === chatId && p.status === 'pendente') || null,
    confirmarPosVisita, descartarPosVisita, registrarResposta, acompanhar, conferirVisitas,
    respostas: (dias = 90) => dados.respostas.filter((r) => r.em > Date.now() - dias * 86400000),
  };
  return atual;
}

// Atalhos para o fluxo do bot (que não tem acesso direto ao painel)
const acompanhar = (...a) => atual && atual.acompanhar(...a);
const registrarResposta = (...a) => atual && atual.registrarResposta(...a);

module.exports = { criarRotinas, acompanhar, registrarResposta, MSG_LEMBRETE };
