// Turma (teste): a comunidade das alunas, numa página separada do app do aluno.
// Conversa com o servidor próprio do teste (app/turma-teste/Turma.gs). Tudo sobre o teste: app/turma-teste/README.md.
// Esta página fica no mesmo site do app (…/treino/): por isso a memória do celular usa só chaves que começam com
// "turmaTeste:" e o banco "turma-teste", e nunca mexe no que é do app.
"use strict";
const API = window.__API_URL || "https://script.google.com/macros/s/AKfycbzzt9oajboq9axZBoxLHU8jQ7TAcj37dgbndk1bxeda9P7nda2T4Bs5TsLeCybJSa-1/exec";
const K = "turmaTeste:";
const FUSO = "America/Sao_Paulo";

function ler(k){ try { const v = localStorage.getItem(K + k); return v == null ? null : JSON.parse(v); } catch(e){ return null; } }
function guardar(k, v){ try { localStorage.setItem(K + k, JSON.stringify(v)); } catch(e){} }
const CODIGO = (() => {
  const q = (new URLSearchParams(location.search).get("t") || "").replace(/[^A-Za-z0-9]/g, "");
  if (q) { guardar("codigo", q); return q; }
  return ler("codigo") || "";
})();
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));

let E = CODIGO ? ler("estado:" + CODIGO) : null;   // o último estado que veio do servidor (abre na hora, mesmo sem sinal)
let ABA = ler("aba") || "mural";
let FILA = [];                     // posts esperando internet (guardados no banco do celular)
let erroFila = "";
let semRede = false, carregou = false, erroGeral = "", sair = false;
let painel = null;                 // "novidades" | "postar"
let rascunhoPost = null;           // {foto (base64), url}
const abertos = new Set();         // posts com os comentários abertos
const rascunhos = {};              // comentário que a pessoa está escrevendo, por post
const enviandoCom = new Set();
let renderPendente = false, ultimaAtualizacao = 0;
const novoNaTela = {atleta: false, turma: false};

// ---------- banco do celular (fotos e fila) ----------
const BD = (() => { let p = null; return () => p || (p = new Promise((ok, falha) => {
  const r = indexedDB.open("turma-teste", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("fila", {keyPath: "idLocal"}); r.result.createObjectStore("fotos"); };
  r.onsuccess = () => ok(r.result); r.onerror = () => falha(r.error);
})); })();
async function bd(loja, modo, fn){
  const db = await BD();
  return new Promise((ok, falha) => {
    const tx = db.transaction(loja, modo), req = fn(tx.objectStore(loja));
    tx.oncomplete = () => ok(req ? req.result : undefined); tx.onerror = () => falha(tx.error); tx.onabort = () => falha(tx.error);
  });
}
const filaTodos = () => bd("fila", "readonly", s => s.getAll()).catch(() => []);
const filaPor = item => bd("fila", "readwrite", s => s.put(item));
const filaTirar = id => bd("fila", "readwrite", s => s.delete(id)).catch(() => {});
const fotoLer = id => bd("fotos", "readonly", s => s.get(id)).catch(() => null);
const fotoPor = (id, b64) => bd("fotos", "readwrite", s => s.put(b64, id)).catch(() => {});

// ---------- servidor ----------
async function chamar(corpo, ms){
  if (!window.__API_MOCK && !/^https:\/\/script\.google\.com\//.test(API)) { const e = new Error("A turma ainda está sendo preparada. Tente de novo mais tarde."); e.servidor = true; throw e; }
  const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), ms || 30000);
  try {
    const pedido = Object.assign({}, corpo, {codigo: CODIGO});
    const j = window.__API_MOCK ? await window.__API_MOCK(pedido)
      : await (await fetch(API, {method: "POST", body: JSON.stringify(pedido), signal: ctrl.signal, redirect: "follow"})).json();
    if (!j || !j.ok) { const e = new Error((j && j.erro) || "Não deu certo agora. Tente de novo."); e.servidor = true; e.sair = !!(j && j.sair); throw e; }
    semRede = false;
    return j;
  } catch(e){
    if (!e.servidor) semRede = true;
    throw e;
  } finally { clearTimeout(t); }
}
function novoEstado(j){
  if (!j || !j.eu) return;
  E = j; guardar("estado:" + CODIGO, j); carregou = true; erroGeral = "";
}
async function atualizar(){
  if (!CODIGO) return render();
  ultimaAtualizacao = Date.now();
  try { novoEstado(await chamar({acao: "tudo"})); }
  catch(e){
    if (e.sair) { sair = true; erroGeral = e.message; E = null; guardar("estado:" + CODIGO, null); }
    else if (e.servidor) erroGeral = e.message;
  }
  render();
}

// ---------- datas ----------
const fmtHora = new Intl.DateTimeFormat("pt-BR", {timeZone: FUSO, hour: "numeric", minute: "2-digit"});
const fmtDia = new Intl.DateTimeFormat("pt-BR", {timeZone: FUSO, day: "numeric", month: "short"});
const diaSP = ms => new Date(ms - 3 * 3600e3).toISOString().slice(0, 10);   // Brasil sem horário de verão desde 2019
function quandoTxt(ms){
  const agora = Date.now(), dif = agora - ms;
  if (dif < 60e3) return "agora";
  if (dif < 3600e3) return "há " + Math.floor(dif / 60e3) + " min";
  const h = fmtHora.format(ms).replace(/^0(\d)/, "$1").replace(":", "h").replace(/h00$/, "h");
  if (diaSP(ms) === diaSP(agora)) return "hoje às " + h;
  if (diaSP(ms) === diaSP(agora - 864e5)) return "ontem às " + h;
  return fmtDia.format(ms).replace(".", "") + " às " + h;
}
const inicial = nome => esc((nome || "?").trim().charAt(0).toUpperCase());
const plural = (n, um, varios) => n + " " + (n === 1 ? um : varios);
const faltam = (n, um, varios) => (n === 1 ? "Falta " : "Faltam ") + plural(n, um, varios);

// ---------- ícones (traço fino, como no app) ----------
const ic = {
  sino: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fafafa" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></svg>',
  atualizar: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fafafa" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg>',
  camera: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4Z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  coracao: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fafafa" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20Z"/></svg>',
  balao: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fafafa" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4Z"/></svg>',
  logo: '<svg width="20" height="20" viewBox="24 24 72 72" aria-hidden="true"><path fill="#fafafa" d="M24 24H30V90H96V96H24Z"/><path fill="#fafafa" d="M35 24H96V30H35Z M64 56H96V85H90V62H64Z"/></svg>'
};

// ---------- telas ----------
function digitando(){ const a = document.activeElement; return a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA") && a.type !== "checkbox"; }

function render(forcar){
  if (!forcar && digitando()) { renderPendente = true; return; }
  renderPendente = false;
  const app = $("app");
  if (!CODIGO) { app.innerHTML = telaAviso("Este link não está completo. Peça o seu link ao Lucas."); return; }
  if (sair) { app.innerHTML = telaAviso(erroGeral || "Este link não está ativo. Peça o seu link ao Lucas."); return; }
  if (!E) { app.innerHTML = erroGeral ? telaAviso(erroGeral) : semRede ? telaAviso("Sem internet agora. Assim que o sinal voltar, a turma abre.") : '<p class="carregando">Abrindo a turma…</p>'; return; }
  if (!E.eu.aceitou) { app.innerHTML = telaCombinados(); return; }
  const corpo = ABA === "ranking" ? telaRanking() : ABA === "turma" ? telaTurma() : ABA === "voce" ? telaVoce() : telaMural();
  app.innerHTML = topo() + corpo + (painel === "novidades" ? telaNovidades() : "") + (painel === "postar" ? telaPostar() : "");
  if (ABA === "voce" && E.atleta.fase > (ler("faseVista") || 1)) { novoNaTela.atleta = true; guardar("faseVista", E.atleta.fase); }
  const chaveTurma = "faseTurmaVista:" + E.mes;
  if (ABA === "turma" && E.turma.fase > (ler(chaveTurma) || 1)) { novoNaTela.turma = true; guardar(chaveTurma, E.turma.fase); }
  mostrarFotos();
}

function telaAviso(txt){
  return `<div class="topo"><div class="marca">${ic.logo}<span>TURMA</span><span class="chip">TESTE</span></div></div>
    <div class="cartao"><p>${esc(txt)}</p></div>`;
}

function telaCombinados(){
  return `<div class="topo"><div class="marca">${ic.logo}<span>TURMA</span><span class="chip">TESTE</span></div></div>
  <h1>Boas-vindas à turma</h1>
  <p class="sub">Olá, ${esc(E.eu.nome)}. Esta é a versão de teste: só quem recebeu o link do Lucas entra aqui.</p>
  <div class="cartao">
    <h2>Os combinados</h2>
    <ul class="combinados">
      <li>Aqui a gente se apoia, se respeita e se incentiva.</li>
      <li>O treino conta com uma foto tirada na hora, no dia do treino.</li>
      <li>O que você posta (a foto e a frase) aparece para as colegas da turma.</li>
      <li>Você apaga os seus posts quando quiser. O Lucas pode apagar qualquer post ou comentário que passar do limite.</li>
    </ul>
    <label class="aceite"><input type="checkbox" id="aceito"> <span>Entendi os combinados e aceito que as minhas fotos apareçam para a turma.</span></label>
    <div class="linha-btns"><button class="btn cheio largo" type="button" data-acao="aceitar" id="entrar" disabled>Entrar na turma</button></div>
  </div>`;
}

function topo(){
  const visto = ler("visto") || 0, temNovo = (E.novidades || []).some(n => n.quando > visto);
  const titulos = {mural: ["Mural", "Os treinos da turma"], ranking: ["Ranking do mês", E.mes + ". Zera todo dia 1º."],
    turma: ["Atleta da turma", "Ela só fica completa se todas treinarem"], voce: ["Sua atleta", "Ela muda a cada fase que você conquista"]};
  const [t, s] = titulos[ABA] || titulos.mural;
  const aba = (id, nome) => `<button type="button" data-aba="${id}"${ABA === id ? ' aria-current="page"' : ""}>${nome}</button>`;
  return `<div class="topo"><div class="marca">${ic.logo}<span>TURMA</span><span class="chip">TESTE</span></div>
    <div class="icones"><button class="ibtn" type="button" data-acao="atualizar" aria-label="Atualizar">${ic.atualizar}</button>
    <button class="ibtn" type="button" data-acao="novidades" aria-label="Novidades${temNovo ? " (tem novidade)" : ""}">${ic.sino}${temNovo ? '<span class="ponto"></span>' : ""}</button></div></div>
  <h1>${t}</h1><p class="sub">${esc(s)}</p>
  ${semRede ? '<p class="status">Sem internet: mostrando o que estava guardado no celular.</p>' : ""}
  ${erroGeral ? `<p class="status">${esc(erroGeral)}</p>` : ""}
  <nav class="abas" aria-label="Partes da turma">${aba("mural", "Mural")}${aba("ranking", "Ranking")}${aba("turma", "Turma")}${aba("voce", "Você")}</nav>`;
}

// ----- mural -----
function telaMural(){
  let h = avisos();
  const jaContou = E.eu.treinouHoje || FILA.some(f => diaSP(f.quando) === diaSP(Date.now()));
  h += `<div class="cartao postar"><div class="txt"><h2>${jaContou ? "Treino de hoje postado" : "Postar o treino de hoje"}</h2>
    <p class="leve">${jaContou ? "Pode postar outra foto. Ela aparece no mural, mas não soma pontos." : `Uma foto tirada agora vale ${E.regras.pontosTreino} pontos.`}</p></div>
    <button class="btn cheio" type="button" data-acao="foto">${ic.camera}Tirar a foto</button></div>`;
  FILA.slice().sort((a, b) => b.quando - a.quando).forEach(f => { h += postPendente(f); });
  if (!E.mural.length && !FILA.length) h += '<p class="vazio">Ninguém postou ainda. Poste o primeiro treino da turma.</p>';
  E.mural.forEach(p => { h += postHTML(p); });
  return h;
}

function avisos(){
  let h = "";
  const fechado = ler("incentivoFechado") || 0;
  const inc = (E.novidades || []).find(n => n.tipo === "incentivo" && diaSP(n.quando) === E.hoje && n.quando > fechado);
  if (inc && !E.eu.treinouHoje) h += `<div class="aviso"><span>${esc(inc.quem)} mandou um incentivo para você treinar hoje.</span>
    <button class="x" type="button" data-acao="fechar-incentivo" aria-label="Fechar">✕</button></div>`;
  if (E.atleta.fase > (ler("faseVista") || 1)) h += `<div class="aviso"><span>Sua atleta ganhou uma fase nova. <button type="button" class="ir" data-aba="voce">Ver a sua atleta</button></span></div>`;
  if (!instalado() && !ler("instalarFechado")) {
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    h += `<div class="aviso"><span>${promptInstalar ? 'Coloque a turma na tela do celular para abrir mais rápido. <button type="button" class="ir" data-acao="instalar">Instalar</button>'
      : ios ? "Para abrir a turma direto da tela do celular: no Safari, toque em Compartilhar e em Adicionar à Tela de Início." : "Para abrir a turma direto da tela do celular: no menu do navegador, toque em Adicionar à tela inicial."}</span>
      <button class="x" type="button" data-acao="fechar-instalar" aria-label="Fechar">✕</button></div>`;
  }
  if (erroFila) h += `<div class="aviso"><span>${esc(erroFila)}</span></div>`;
  return h;
}

function postPendente(f){
  return `<article class="post pendente"><div class="post-cab"><div class="ini">${inicial(E.eu.nome)}</div><div class="quem"><b>${esc(E.eu.nome)}</b><small>${quandoTxt(f.quando)}</small></div></div>
    <div class="foto"><img alt="Sua foto do treino" src="data:image/jpeg;base64,${f.foto}"></div>
    ${f.frase ? `<p class="frase">${esc(f.frase)}</p>` : ""}
    <p class="estado">${semRede ? "Sem internet: o post fica guardado e sobe sozinho quando o sinal voltar." : "Enviando…"}</p>
    <div class="linha-btns" style="padding:0 14px 14px;margin:0"><button class="btn peq" type="button" data-acao="descartar" data-id="${esc(f.idLocal)}">Descartar</button></div></article>`;
}

function postHTML(p){
  const aberto = abertos.has(p.id), coms = p.comentarios || [];
  const mostrar = aberto ? coms : coms.slice(-2);
  let curtiram = "";
  if (p.curtiram && p.curtiram.length) {
    const nomes = p.curtiram.map(n => p.euCurti && n === E.eu.nome ? "você" : n);
    curtiram = nomes.length <= 3 ? nomes.join(", ").replace(/, ([^,]*)$/, " e $1") : nomes.slice(0, 2).join(", ") + " e mais " + (nomes.length - 2);
    curtiram = `<p class="curtiram">Curtido por ${esc(curtiram)}</p>`;
  }
  return `<article class="post" id="post-${esc(p.id)}">
    <div class="post-cab"><div class="ini">${inicial(p.nome)}</div><div class="quem"><b>${esc(p.nome)}</b><small>${quandoTxt(p.quando)}</small></div>
      ${p.conta ? '<span class="tag">TREINO DO DIA</span>' : ""}
      ${p.podeApagar ? `<button class="apagar" type="button" data-acao="apagar-post" data-id="${esc(p.id)}">Apagar</button>` : ""}</div>
    <div class="foto" data-foto="${esc(p.foto)}" data-local="${esc(p.idLocal || "")}"><span class="esp">Carregando a foto…</span></div>
    ${p.frase ? `<p class="frase">${esc(p.frase)}</p>` : ""}
    <div class="acoes">
      <button class="acao${p.euCurti ? " ativo" : ""}" type="button" data-acao="curtir" data-id="${esc(p.id)}" aria-pressed="${p.euCurti}" aria-label="${p.euCurti ? "Tirar a curtida" : "Curtir"}">${ic.coracao}${p.curtidas || ""}</button>
      <button class="acao" type="button" data-acao="comentarios" data-id="${esc(p.id)}" aria-label="Comentários">${ic.balao}${coms.length || ""}</button>
    </div>
    ${curtiram}
    <div class="coms">
      ${coms.length > 2 ? `<button class="ver" type="button" data-acao="comentarios" data-id="${esc(p.id)}">${aberto ? "Esconder os comentários" : "Ver os " + coms.length + " comentários"}</button>` : ""}
      ${mostrar.map(c => `<div class="com"><b>${esc(c.nome)}</b>${esc(c.texto)}<small>${quandoTxt(c.quando)}</small>
        ${c.podeApagar ? `<button class="apagar" type="button" data-acao="apagar-com" data-id="${esc(c.id)}">Apagar</button>` : ""}</div>`).join("")}
      <div class="escrever">
        <p class="regra">A turma é lugar de apoio e respeito.</p>
        <form data-post="${esc(p.id)}"><label class="sr" for="com-${esc(p.id)}">Escreva um comentário</label>
          <input type="text" id="com-${esc(p.id)}" maxlength="300" placeholder="Escreva um incentivo" value="${esc(rascunhos[p.id] || "")}" autocomplete="off" enterkeyhint="send">
          <button class="btn peq" type="submit"${enviandoCom.has(p.id) ? " disabled" : ""}>${enviandoCom.has(p.id) ? "Enviando" : "Enviar"}</button></form>
      </div>
    </div></article>`;
}

// ----- ranking -----
function telaRanking(){
  const eu = E.ranking.find(r => r.id === E.eu.id);
  let h = `<div class="cartao"><h2>${eu && eu.pontos ? `Você está em ${eu.posicao}º lugar, com ${plural(eu.pontos, "ponto", "pontos")}.` : "Você ainda não pontuou este mês."}</h2>
    <p class="leve">Hoje: ${E.eu.treinouHoje ? "treino postado" : "treino ainda não postado"}. Apoio: ${E.eu.apoioHoje} de ${E.regras.apoioMaxDia} pontos.</p></div><div class="rank">`;
  E.ranking.forEach(r => {
    h += `<div class="rank-l${r.id === E.eu.id ? " eu" : ""}"><span class="pos${r.posicao === 1 && r.pontos ? " primeiro" : ""}">${r.posicao}º</span><div class="ini">${inicial(r.nome)}</div>
      <div class="nome"><b>${esc(r.nome)}${r.id === E.eu.id ? " (você)" : ""}</b><small>${plural(r.treinos, "treino", "treinos")} · ${r.apoio} de apoio</small></div>
      <span class="pts">${r.pontos}<small>pts</small></span></div>`;
  });
  h += `</div><div class="cartao"><h2>Como ganha ponto</h2><ul class="regras">
    <li><span>Treino com foto (um por dia)</span><span>${E.regras.pontosTreino}</span></li>
    <li><span>Curtir o treino de uma colega</span><span>${E.regras.pontosApoio}</span></li>
    <li><span>Comentar o treino de uma colega</span><span>${E.regras.pontosApoio}</span></li>
    <li><span>Apoio por dia, no máximo</span><span>${E.regras.apoioMaxDia}</span></li></ul>
    <p class="leve" style="margin-top:8px">Cada post vale um ponto de curtida e um de comentário. O ranking zera todo dia 1º.</p></div>`;
  return h;
}

// ----- atleta da turma -----
function telaTurma(){
  const t = E.turma, pct = Math.min(100, Math.round(t.feitos / t.meta * 100));
  let h = `<div class="cartao atleta">${atletaSVG(t.fase, true, 150, "Atleta da turma na fase " + t.fase + " de 6")}
    ${novoNaTela.turma ? '<span class="novo">NOVO</span>' : ""}
    <p class="fase">Fase ${t.fase} de 6 · ${esc(t.nomeFase)}<small>${plural(t.feitos, "treino", "treinos")} de ${t.meta} da meta do mês</small></p>
    <div class="barra" role="progressbar" aria-valuemin="0" aria-valuemax="${t.meta}" aria-valuenow="${t.feitos}" aria-label="Treinos da turma no mês"><i style="width:${pct}%"></i></div>
    <p class="leve" style="margin-top:10px">${t.fase < 6 ? `${faltam(t.proxima, "treino", "treinos")} da turma para a próxima fase.` : "A turma completou a atleta deste mês."}
    A meta é ${Math.round(E.regras.metaTurma * 100)}% dos treinos de todas no mês, e recomeça todo dia 1º.</p></div>`;
  h += `<div class="cartao"><h2>Esta semana</h2><p class="leve">${t.treinaramSemana} de ${t.total} já ${t.treinaramSemana === 1 ? "treinou" : "treinaram"} desde segunda.</p><div style="margin-top:8px">`;
  t.semana.slice().sort((a, b) => (a.treinou - b.treinou) || a.nome.localeCompare(b.nome, "pt")).forEach(s => {
    let lado;
    if (s.treinou) lado = '<span class="ok">Treinou</span>';
    else if (s.souEu) lado = '<span class="ok">Falta você</span>';
    else if (s.incentivadaHoje) lado = '<span class="ok">Incentivo enviado</span>';
    else lado = `<button class="btn peq" type="button" data-acao="incentivar" data-id="${esc(s.id)}">Mandar um incentivo</button>`;
    h += `<div class="semana-l"><div class="ini">${inicial(s.nome)}</div><span class="nome">${esc(s.nome)}${s.souEu ? " (você)" : ""}</span>${lado}</div>`;
  });
  return h + "</div></div>";
}

// ----- sua atleta -----
function telaVoce(){
  const a = E.atleta, eu = E.ranking.find(r => r.id === E.eu.id) || {pontos: 0, posicao: "-", treinos: 0};
  let h = `<div class="cartao atleta">${atletaSVG(a.fase, false, 170, "Sua atleta na fase " + a.fase + " de 6")}
    ${novoNaTela.atleta ? '<span class="novo">NOVO</span>' : ""}
    <p class="fase">Fase ${a.fase} de 6 · ${esc(a.nomeFase)}<small>${a.fase < 6 ? `${faltam(a.proxima, "treino", "treinos")} com foto para a próxima fase.` : "Você chegou à última fase. Continue postando os treinos."}</small></p>
    <div class="fases">`;
  for (let f = 1; f <= 6; f++) h += `<div class="${f > a.fase ? "bloq" : ""}${f === a.fase ? " atual" : ""}">${atletaSVG(f, false, 40, "")}${f}</div>`;
  h += `</div></div><div class="numeros">
    <div><b>${a.treinos}</b><small>${a.treinos === 1 ? "treino" : "treinos"} com foto desde o começo</small></div>
    <div><b>${eu.pontos}</b><small>${eu.pontos === 1 ? "ponto" : "pontos"} em ${esc(E.mes.split(" ")[0])}${eu.pontos ? ` (${eu.posicao}º lugar)` : ""}</small></div></div>`;
  return h;
}

// ----- novidades -----
function telaNovidades(){
  const visto = ler("vistoAnterior") || 0, lista = E.novidades || [];
  const frase = n => n.tipo === "curtida" ? `<b>${esc(n.quem)}</b> curtiu o seu treino`
    : n.tipo === "comentario" ? `<b>${esc(n.quem)}</b> comentou no seu treino: “${esc(n.texto)}”` : `<b>${esc(n.quem)}</b> mandou um incentivo para você`;
  return `<div class="fundo" data-acao="fechar-painel"><div class="janela" role="dialog" aria-modal="true" aria-label="Novidades">
    <h2>Novidades</h2>
    ${lista.length ? lista.map(n => `<div class="nov${n.quando > visto ? " nova" : ""}">${frase(n)}<small>${quandoTxt(n.quando)}</small></div>`).join("") : '<p class="leve">Nada novo nos últimos 7 dias.</p>'}
    <div class="linha-btns"><button class="btn largo" type="button" data-acao="fechar-painel">Fechar</button></div></div></div>`;
}

// ----- postar -----
function telaPostar(){
  const jaContou = E.eu.treinouHoje || FILA.some(f => diaSP(f.quando) === diaSP(Date.now()));
  return `<div class="fundo"><div class="janela" role="dialog" aria-modal="true" aria-label="Postar o treino">
    <h2>Seu treino de hoje</h2>
    <img class="previa" alt="A foto que você tirou" src="${rascunhoPost.url}">
    <label for="frase">Uma frase sobre o treino (se quiser)</label>
    <textarea id="frase" maxlength="200" placeholder="Ex.: Treino de pernas feito, com carga nova no agachamento."></textarea>
    <p class="leve" style="margin-top:8px">${jaContou ? "O seu treino de hoje já contou. Esta foto aparece no mural, mas não soma pontos." : `Vale ${E.regras.pontosTreino} pontos.`} A foto aparece para a turma.</p>
    <div class="linha-btns"><button class="btn cheio largo" type="button" data-acao="publicar">Postar</button>
    <button class="btn" type="button" data-acao="foto">Tirar outra foto</button><button class="btn" type="button" data-acao="cancelar-post">Cancelar</button></div></div></div>`;
}

// ---------- fotos do mural ----------
const URLS = new Map();   // id da foto → endereço local (blob) já pronto
function b64ParaUrl(b64){
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], {type: "image/jpeg"}));
}
function porFoto(caixa, url, nome){
  caixa.innerHTML = ""; const img = new Image(); img.alt = "Foto do treino de " + nome; img.src = url; caixa.appendChild(img);
}
let buscandoFotos = false;
async function mostrarFotos(){
  const faltam = [];
  for (const caixa of document.querySelectorAll(".foto[data-foto]")) {
    const id = caixa.dataset.foto, nome = (caixa.closest(".post").querySelector(".quem b") || {}).textContent || "";
    if (!id) { caixa.innerHTML = '<span class="esp">Sem foto</span>'; continue; }
    if (URLS.has(id)) { porFoto(caixa, URLS.get(id), nome); continue; }
    const b64 = await fotoLer(id);
    if (b64) { URLS.set(id, b64ParaUrl(b64)); porFoto(caixa, URLS.get(id), nome); }
    else faltam.push(id);
  }
  if (!faltam.length || buscandoFotos) return;
  buscandoFotos = true;
  try {
    for (let i = 0; i < faltam.length; i += 3) {
      const j = await chamar({acao: "fotos", ids: faltam.slice(i, i + 3)}, 45000);
      for (const [id, b64] of Object.entries(j.fotos || {})) {
        await fotoPor(id, b64); URLS.set(id, b64ParaUrl(b64));
        document.querySelectorAll(`.foto[data-foto="${CSS.escape(id)}"]`).forEach(c => porFoto(c, URLS.get(id), (c.closest(".post").querySelector(".quem b") || {}).textContent || ""));
      }
    }
  } catch(e){ /* sem sinal: tenta de novo na próxima atualização */ }
  finally { buscandoFotos = false; }
}

// Diminui a foto no celular antes de subir: até 1080 px no lado maior, JPEG.
async function reduzir(arquivo){
  const url = URL.createObjectURL(arquivo);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const max = 1080, fator = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * fator); c.height = Math.round(img.naturalHeight * fator);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.8).split(",")[1];
  } finally { URL.revokeObjectURL(url); }
}

// ---------- fila de posts (funciona sem internet) ----------
let enviandoFila = false;
async function enviarFila(){
  if (enviandoFila) return;
  enviandoFila = true;
  try {
    FILA = (await filaTodos()).sort((a, b) => a.quando - b.quando);
    for (const item of FILA.slice()) {
      try {
        const j = await chamar({acao: "postar", idLocal: item.idLocal, quando: item.quando, frase: item.frase, foto: item.foto}, 90000);
        const meu = (j.mural || []).find(p => p.idLocal === item.idLocal);
        if (meu && meu.foto) await fotoPor(meu.foto, item.foto);   // a foto já está no celular: não precisa baixar de novo
        await filaTirar(item.idLocal);
        FILA = FILA.filter(f => f.idLocal !== item.idLocal);
        erroFila = "";
        novoEstado(j);
        aviso(FILA.length ? "Post enviado." : "Post enviado para a turma.");
      } catch(e){
        if (e.servidor) erroFila = "Um post não subiu: " + e.message + " Você pode tentar de novo ou descartar.";
        break;
      }
    }
  } finally { enviandoFila = false; render(); }
}

// ---------- avisos rápidos ----------
let tAviso = null;
function aviso(txt){ const t = $("toast"); t.textContent = txt; t.hidden = false; clearTimeout(tAviso); tAviso = setTimeout(() => { t.hidden = true; }, 3200); }

// ---------- instalar ----------
let promptInstalar = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); promptInstalar = e; render(); });
function instalado(){ return matchMedia("(display-mode: standalone)").matches || navigator.standalone === true; }

// ---------- toques ----------
document.addEventListener("click", async ev => {
  const alvo = ev.target.closest("[data-aba],[data-acao]");
  if (!alvo) return;
  if (alvo.dataset.aba) { ABA = alvo.dataset.aba; guardar("aba", ABA); novoNaTela.atleta = novoNaTela.turma = false; render(true); scrollTo(0, 0); return; }
  const acao = alvo.dataset.acao, id = alvo.dataset.id;
  if (acao === "fechar-painel") { if (ev.target === alvo || alvo.tagName === "BUTTON") { painel = null; render(true); } return; }
  if (acao === "atualizar") { aviso("Atualizando…"); atualizar(); enviarFila(); return; }
  if (acao === "novidades") { guardar("vistoAnterior", ler("visto") || 0); guardar("visto", Date.now()); painel = "novidades"; render(true); return; }
  if (acao === "foto") { $("camera").value = ""; $("camera").click(); return; }
  if (acao === "cancelar-post") { painel = null; rascunhoPost = null; render(true); return; }
  if (acao === "publicar") return publicar();
  if (acao === "descartar") {
    if (!confirm("Descartar este post? Ele não vai para a turma.")) return;
    await filaTirar(id); FILA = FILA.filter(f => f.idLocal !== id); erroFila = ""; render(true); return;
  }
  if (acao === "fechar-incentivo") { guardar("incentivoFechado", Date.now()); render(true); return; }
  if (acao === "fechar-instalar") { guardar("instalarFechado", Date.now()); render(true); return; }
  if (acao === "instalar") { if (promptInstalar) { promptInstalar.prompt(); try { await promptInstalar.userChoice; } catch(e){} promptInstalar = null; render(true); } return; }
  if (acao === "aceitar") {
    alvo.disabled = true; alvo.textContent = "Entrando…";
    try { novoEstado(await chamar({acao: "aceitar"})); render(true); } catch(e){ aviso(e.servidor ? e.message : "Sem internet. Tente de novo."); render(true); }
    return;
  }
  if (acao === "comentarios") { abertos.has(id) ? abertos.delete(id) : abertos.add(id); render(true); return; }
  if (acao === "curtir") return curtir(id);
  if (acao === "apagar-post") {
    if (!confirm("Apagar este post? Ele sai do mural, e os pontos dele saem do ranking.")) return;
    return mudar({acao: "apagar", tipo: "post", id}, "Post apagado.");
  }
  if (acao === "apagar-com") {
    if (!confirm("Apagar este comentário?")) return;
    return mudar({acao: "apagar", tipo: "comentario", id}, "Comentário apagado.");
  }
  if (acao === "incentivar") {
    alvo.disabled = true;
    const nome = (E.turma.semana.find(s => s.id === id) || {}).nome || "";
    return mudar({acao: "incentivar", para: id}, "Incentivo enviado para " + nome + ".");
  }
});

document.addEventListener("change", ev => {
  if (ev.target.id === "aceito") { const b = $("entrar"); if (b) b.disabled = !ev.target.checked; }
});
document.addEventListener("input", ev => {
  const f = ev.target.closest("form[data-post]");
  if (f) rascunhos[f.dataset.post] = ev.target.value;
});
document.addEventListener("focusout", () => { setTimeout(() => { if (renderPendente && !digitando()) render(); }, 50); });
document.addEventListener("submit", async ev => {
  const f = ev.target.closest("form[data-post]");
  if (!f) return;
  ev.preventDefault();
  const post = f.dataset.post, texto = (rascunhos[post] || "").trim();
  if (!texto || enviandoCom.has(post)) return;
  enviandoCom.add(post);
  const idLocal = rascunhos["id:" + post] || (rascunhos["id:" + post] = "C" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
  document.activeElement && document.activeElement.blur();
  render(true);
  try {
    novoEstado(await chamar({acao: "comentar", post, texto, idLocal}));
    delete rascunhos[post]; delete rascunhos["id:" + post]; abertos.add(post);
  } catch(e){ aviso(e.servidor ? e.message : "Sem internet. O comentário não foi enviado."); }
  enviandoCom.delete(post);
  render(true);
});

$("camera").addEventListener("change", async ev => {
  const arq = ev.target.files && ev.target.files[0];
  if (!arq) return;
  try {
    const foto = await reduzir(arq);
    rascunhoPost = {foto, url: "data:image/jpeg;base64," + foto};
    painel = "postar"; render(true);
  } catch(e){ aviso("Não consegui abrir essa foto. Tente tirar de novo."); }
});

async function publicar(){
  if (!rascunhoPost) return;
  const frase = (($("frase") || {}).value || "").trim().slice(0, 200);
  const item = {idLocal: "L" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), quando: Date.now(), frase, foto: rascunhoPost.foto};
  try { await filaPor(item); } catch(e){ aviso("Não consegui guardar a foto no celular. Tente de novo."); return; }
  FILA.push(item); painel = null; rascunhoPost = null; ABA = "mural"; guardar("aba", ABA);
  render(true); scrollTo(0, 0);
  enviarFila();
}

async function curtir(id){
  const p = E.mural.find(x => x.id === id); if (!p) return;
  const sim = !p.euCurti;
  p.euCurti = sim; p.curtidas += sim ? 1 : -1;
  p.curtiram = sim ? (p.curtiram || []).concat(E.eu.nome) : (p.curtiram || []).filter(n => n !== E.eu.nome);
  render(true);
  try { novoEstado(await chamar({acao: "curtir", post: id, sim})); }
  catch(e){ aviso(e.servidor ? e.message : "Sem internet. A curtida não foi enviada."); p.euCurti = !sim; p.curtidas += sim ? -1 : 1; }
  render(true);
}

async function mudar(corpo, ok){
  try { novoEstado(await chamar(corpo)); aviso(ok); }
  catch(e){ aviso(e.servidor ? e.message : "Sem internet. Tente de novo."); }
  render(true);
}

// ---------- proteção do app do aluno ----------
// Antes da versão do app que ignora esta pasta, o sw.js do app podia guardar esta página no lugar da tela dele.
// Se isso aconteceu neste celular, devolve a tela certa do app e pede para o app se atualizar.
async function protegerApp(){
  try {
    const telaApp = new URL("../index.html", location.href).href;
    for (const nome of (await caches.keys()).filter(k => k.startsWith("treino-"))) {
      const c = await caches.open(nome), r = await c.match(telaApp);
      if (r && (await r.text()).includes('name="turma-teste"')) {
        try { const certo = await fetch(telaApp, {cache: "no-cache"}); if (certo.ok) await c.put(telaApp, certo); else await c.delete(telaApp); }
        catch(e){ await c.delete(telaApp); }
      }
    }
    const reg = await navigator.serviceWorker.getRegistration(new URL("../", location.href).href);
    if (reg && reg.scope === new URL("../", location.href).href) reg.update();
  } catch(e){}
}

// ---------- começo ----------
if ("serviceWorker" in navigator && !window.__API_MOCK) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
  protegerApp();
}
window.addEventListener("online", () => { semRede = false; enviarFila(); atualizar(); });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && Date.now() - ultimaAtualizacao > 20000) { atualizar(); enviarFila(); }
});
(async () => {
  FILA = (await filaTodos()).sort((a, b) => a.quando - b.quando);
  render();
  await atualizar();
  enviarFila();
})();
