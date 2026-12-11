// Guarda a tela da turma (teste) no celular para abrir sem internet. Só cuida desta pasta (turma-teste/).
// Os caches daqui começam com "turma-teste-": nunca apaga os do app do aluno ("treino-…", "cfg-avisos").
// O app/publicar-site.sh troca a VERSAO a cada publicação, para os celulares pegarem a tela nova.
const VERSAO = "turma-teste-202612110201";
const ARQUIVOS = ["./", "index.html", "turma.js", "atleta.js", "manifest.webmanifest",
  "../fonts/archivo.woff2", "../fonts/inter.woff2", "../fonts/jetbrainsmono.woff2",
  "../icons/icon-192.png", "../icons/favicon-32.png", "../icons/apple-touch-icon.png"];
const PRIMEIRO_REDE = /\/turma-teste\/(index\.html|turma\.js|atleta\.js|manifest\.webmanifest)?$/;

self.addEventListener("install", e => { e.waitUntil(caches.open(VERSAO).then(c => c.addAll(ARQUIVOS.map(u => new Request(u, {cache: "reload"})))).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("turma-teste-") && k !== VERSAO).map(k => caches.delete(k)))).then(() => self.clients.claim())); });

function daRede(req, ms){
  return new Promise((ok, falha) => {
    const t = setTimeout(() => falha(new Error("lento")), ms);
    fetch(req, {cache: "no-cache"}).then(r => { clearTimeout(t); ok(r); }, e => { clearTimeout(t); falha(e); });
  });
}
self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;   // o servidor do Google passa direto
  const navegando = req.mode === "navigate";
  if (navegando || PRIMEIRO_REDE.test(url.pathname)) {
    // tela: tenta a rede (versão nova) por 3 segundos; sem sinal, usa a guardada
    const chave = navegando ? new URL("index.html", self.registration.scope).href : req;
    e.respondWith(daRede(req, 3000).then(r => {
      if (r.ok) { const copia = r.clone(); caches.open(VERSAO).then(c => c.put(chave, copia)); }
      return r;
    }).catch(() => caches.open(VERSAO).then(c => c.match(chave, {ignoreSearch: true})).then(r => r || caches.open(VERSAO).then(c => c.match("./")))));
    return;
  }
  e.respondWith(caches.open(VERSAO).then(c => c.match(req, {ignoreSearch: true})).then(r => r || fetch(req).then(resp => {
    if (resp.ok && url.pathname.includes("/turma-teste/")) { const copia = resp.clone(); caches.open(VERSAO).then(c => c.put(req, copia)); }
    return resp;
  })));
});
