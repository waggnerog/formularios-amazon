"use strict";

const $ = (selector) => document.querySelector(selector);
const view = $("#view");
const drawer = $("#drawer");
const modeAdmin = new URLSearchParams(location.search).get("modo") === "coordenacao";
const endpoint = "https://mcditxbuemxlaewyuwlw.supabase.co/rest/v1/rpc/harald_route_suggestions";
const publicKey = "sb_publishable_6JplhqTzxWN9hTcIhQkcQw_glWN8TyJ";
const fieldSession = "harald.routes.session";
const consoleSession = "harald.auth.session.v1";
const days = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];
const routeDays = days.slice(0, 5);
const friday = routeDays.length;
const routeException = "Se alguma loja precisar de atendimento no fim de semana, fale com o Luis para combinar.";
const visitLimit = (store) => {
  const limit = store.visits;
  return Number.isInteger(limit) && limit >= 0 && limit <= routeDays.length ? limit : null;
};
const validSelection = (store, chosen) => Array.isArray(chosen) && visitLimit(store) !== null && chosen.length === visitLimit(store) && new Set(chosen).size === chosen.length && chosen.every(day => Number.isInteger(day) && day >= 1 && day <= 5);
const storeComplete = (store) => validSelection(store, state.draft[store.id]);
const selectionError = (store, chosen) => {
 const expected=visitLimit(store), count=Array.isArray(chosen)?chosen.length:0;
 return store.name+' · '+store.sector+': '+(count<expected?'falta(m) '+(expected-count):'há '+(count-expected)+' a mais')+'. Selecione exatamente '+expected+' visita(s).';
};
const visitCount = (count) => count === 1 ? "1 visita" : count + " visitas";
const dateFormat = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const own = (record, key) => Object.hasOwn(record, key);
const labels = (numbers) => numbers.length ? numbers.map((n) => days[n - 1]).join(", ") : "0 visitas previstas na base";
const date = (value) => dateFormat.format(new Date(value));

function planningNotes(selectedDays) {
  const selected = new Set(selectedDays);
  const notes = [];
  if (selected.has(friday)) {
    notes.push("Se puder, troque a sexta por um dia de segunda a quinta e deixe a sexta como margem para imprevistos. Se a loja precisar, pode manter.");
  }
  if (selectedDays.some((day) => selected.has(day + 1))) {
    notes.push("Você escolheu dias seguidos para esta loja. Se puder, deixe pelo menos um dia de intervalo para distribuir melhor as visitas.");
  }
  return notes;
}

let state;
let submissions = [];
let history = [];
let roster = [];
let pendingPeriod = "all";
let pendingReport = null;
const pendingPeriods = [
  ["all", "Desde o início"], ["today", "Hoje"], ["yesterday", "Ontem"],
  ["week", "Esta semana"], ["month", "Este mês"],
];
let adminTab = "submissions";
let filter = "";
let adminRevision = 0;
let adminLoading = false;
let adminLoadError = "";
const adminCollator = new Intl.Collator("pt-BR",{sensitivity:"base",numeric:true});
const adminNormalize = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("pt-BR").replace(/[^a-z0-9]+/g," ").trim();
function adminMatches(values, query) {
  const tokens=adminNormalize(query).split(" ").filter(Boolean);
  const fields=values.map(adminNormalize);
  const words=new Set(fields.join(" ").split(" "));
  return tokens.every(token => token.length<=2 ? words.has(token) : fields.some(field=>field.includes(token)) || (/\d/.test(token)&&fields.some(field=>field.replace(/ /g,"").includes(token))));
}
function adminSorted(items, query, isSubmission) {
  return items.filter(item=>adminMatches(isSubmission?[item.promoter,...(item.stores||[]).flatMap(s=>[s.sector,s.uf,s.city,s.name,s.involves_name,s.code])]:[item.name,Array.isArray(item.sectors)?item.sectors.join(" "):item.sectors],query))
    .sort((a,b)=>adminCollator.compare(isSubmission?a.promoter||"":a.name||"",isSubmission?b.promoter||"":b.name||"") || (isSubmission? (Date.parse(b.submitted_at)||0)-(Date.parse(a.submitted_at)||0) || String(a.id).localeCompare(String(b.id)):adminCollator.compare(String(a.sectors??""),String(b.sectors??""))));
}
async function collectAdminPages(fetchPage, isCurrent=()=>true) {
  const all=[],ids=new Set();let before;
  while(isCurrent()){
    const page=await fetchPage(before);
    if(!isCurrent())return null;
    if(!Array.isArray(page))throw Error("Resposta inválida ao carregar sugestões.");
    for(const item of page){if(item.id===null||item.id===undefined)throw Error("Sugestão sem identificação.");const key=String(item.id);if(!ids.has(key)){ids.add(key);all.push(item);}}
    if(page.length<50)return all;
    const next=page.at(-1)?.id;
    if(next===undefined||next===null||String(next)===String(before))throw Error("Não foi possível concluir a leitura de todas as sugestões.");
    before=next;
  }
  return null;
}
const isTestSuggestion = (item) => item.stores.some((store) => store.sector === "TESTE");
const hasSuggestedDays = (item) => item.stores.some((store) => store.days.length);
const canExportLatest = (item) => item.current_access === true && !isTestSuggestion(item);
async function latestSuggestions() {
  const items = await collectAdminPages(async before =>
    (await request("admin_latest", before ? {before} : {})).submissions);
  if (!Array.isArray(items)) throw Error("Não foi possível carregar as últimas sugestões.");
  return items;
}

function notice(message = "", error = false) {
  const element = $("#notice");
  element.textContent = message;
  element.hidden = !message;
  element.toggleAttribute("data-error", error);
}

async function request(action, data = {}, rpc = "harald_route_suggestions") {
  const body = modeAdmin ? data : { ...data, token: sessionStorage.getItem(fieldSession) };
  let headers = { apikey: publicKey, "Content-Type": "application/json" };
  if (modeAdmin) {
    let session;
    try { session = JSON.parse(sessionStorage.getItem(consoleSession)); } catch { session = null; }
    if (!session?.access_token) throw Error("Entre no Console Harald para abrir esta área.");
    if (Date.now() > session.expires_at) {
      const res = await fetch(endpoint.split("/rest/")[0] + "/auth/v1/token?grant_type=refresh_token", {
        method: "POST", headers, body: JSON.stringify({ refresh_token: session.refresh_token }),
      });
      if (!res.ok) throw Error("Sua sessão expirou. Entre no Console novamente.");
      const renewed = await res.json();
      session = { ...renewed, expires_at: Date.now() + (Number(renewed.expires_in || 3600) - 30) * 1000 };
      sessionStorage.setItem(consoleSession, JSON.stringify(session));
    }
    headers.Authorization = "Bearer " + session.access_token;
  } else if (publicKey.startsWith("eyJ")) {
    headers.Authorization = "Bearer " + publicKey;
  }
  let res;
  try {
    res = await fetch(endpoint.replace(/[^/]+$/, rpc), { method: "POST", headers, body: JSON.stringify(rpc === "harald_dashboard" ? { action, payload: body } : { action, data: body }) });
  } catch {
    throw Error("Falha de conexão. Tente novamente.");
  }
  if (!res.ok) throw Error(res.status === 429 ? "Muitas tentativas. Aguarde e tente novamente." : "Não foi possível concluir. Tente novamente.");
  const result = await res.json();
  if (result.expired && !modeAdmin) {
    sessionStorage.removeItem(fieldSession);
    if (drawer.open) drawer.close();
    renderLogin();
  }
  if (result.error) throw Error(result.error);
  return result;
}

async function run(button, operation, errorTarget) {
  button.disabled = true;
  notice();
  if (errorTarget) errorTarget.textContent = "";
  try { await operation(); } catch (error) {
    if (errorTarget && drawer.open) errorTarget.textContent = error.message;
    else notice(error.message, true);
  } finally { button.disabled = false; }
}

function renderLogin() {
  $("#header-action").innerHTML = "";
  view.innerHTML = `<section class="panel narrow flow">
    <div class="promoter-area-label">ÁREA DO PROMOTOR</div>
    <div class="heading"><h1>Disponibilidade de visitas</h1>
    <p class="muted">Este acesso é somente para promotores vinculados. Entre com CPF e senha para ver suas lojas.</p></div>
    <form class="flow" id="login">
      <label class="field">CPF <small class="muted">Digite os 11 números, sem pontos e traço.</small><input name="cpf" inputmode="numeric" pattern="[0-9]{11}" maxlength="14" autocomplete="username" required></label>
      <label class="field">Senha<input name="password" type="password" inputmode="numeric" autocomplete="current-password" required></label>
      <button type="submit" class="primary">Entrar como promotor</button>
    </form>
    <div class="coord-entry"><div><b>Você é da coordenação?</b><small>Não use CPF nesta tela. O Console administrativo usa e-mail e senha.</small></div><a class="button" href="../">Abrir Console HARALD</a></div>
  </section>`;
  $("#login [name=cpf]").oninput = (event) => {
    event.target.value = event.target.value.replace(/[^0-9]/g, "").slice(0, 11);
  };
  $("#login").onsubmit = (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target));
    run(event.submitter, async () => {
      const result = await request("login", data);
      sessionStorage.setItem(fieldSession, result.token);
      await refreshField();
      $("#field-title")?.focus();
    });
  };
}

async function refreshField() {
  state = await request("state");
  renderField();
}

function renderField() {
  $("#header-action").innerHTML = '<button type="button" id="logout" class="quiet">Sair</button>';
  $("#logout").onclick = (event) => run(event.currentTarget, async () => {
    await request("logout");
    sessionStorage.removeItem(fieldSession);
    state = null;
    renderLogin();
  });

  if (state.submitted) {
    view.innerHTML = `<section class="panel narrow flow"><span class="tag good">Enviado</span>
      <h1 id="field-title" tabindex="-1">Sugestão enviada</h1><p>A coordenação recebeu seus dias disponíveis em ${date(state.submitted.at)}.</p>
      <p class="muted">Se sua disponibilidade mudar, você pode enviar outra sugestão.</p>
      <button id="revise" type="button">Enviar uma nova sugestão</button></section>`;
    $("#revise").onclick = (event) => run(event.currentTarget, async () => {
      state = await request("revise", { submission: state.submitted.id });
      renderField();
    });
    return;
  }

  const done = state.stores.filter(storeComplete).length;
  const firstName = state.name?.trim().split(/\s+/)[0];
  const complete = done === state.stores.length;
  view.innerHTML = `<section class="flow">
    <div class="heading"><h1 id="field-title" tabindex="-1">Minhas lojas</h1>
      <p>${firstName ? "Olá, " + esc(firstName) + "! " : ""}Escolha <strong>exatamente a quantidade indicada em cada loja</strong>, de segunda a sexta. Sempre que possível, concentre o atendimento de segunda a quinta e deixe a sexta como margem para imprevistos.</p>
      <p class="muted">${routeException}</p></div>
    <div class="panel flow"><div class="row"><strong>${done} de ${state.stores.length} lojas respondidas</strong>
      <button type="button" id="reload-stores" class="quiet">Atualizar lojas</button></div>
      <progress class="progress" aria-label="Lojas respondidas" value="${done}" max="${state.stores.length}"></progress></div>
    <div class="stores">${state.stores.map((store, index) => `<article class="store">
      <div><h2>${esc(store.name)}</h2><p class="muted">${esc(store.city)}/${esc(store.uf)} · ${esc(store.sector)}${" · " + esc(store.visits) + " visita(s) por semana"}</p>
      ${storeComplete(store) ? `<span class="tag ${state.draft[store.id].length < visitLimit(store) ? "pending" : "good"}">${esc(labels(state.draft[store.id]))}</span>` : '<span class="tag pending">Falta responder</span>'}</div>
      <button type="button" data-store="${index}" aria-label="${own(state.draft, store.id) ? "Editar dias de" : "Escolher dias de"} ${esc(store.name)}">${own(state.draft, store.id) ? "Editar dias" : "Escolher dias"}</button></article>`).join("")}</div>
    <div class="row"><p class="muted">${complete ? "Tudo preenchido. Confira os dias antes de enviar." : "Escolha a quantidade exata em cada loja. Depois, revise e envie."}</p><button type="button" class="primary" id="review" ${complete ? "" : "disabled"}>Revisar e enviar</button></div>
  </section>`;
  view.querySelectorAll("[data-store]").forEach((button) => { button.onclick = () => openStore(Number(button.dataset.store)); });
  $("#reload-stores").onclick = (event) => run(event.currentTarget, refreshField);
  $("#review").onclick = openReview;
}

function showDrawer(title, content, weekly = false) {
  drawer.classList.toggle("weekly-drawer", weekly);
  drawer.innerHTML = `<div class="flow"><div class="row drawer-heading"><div>${weekly ? '<p class="schedule-eyebrow">SUGESTÃO DE ROTEIRO</p>' : ''}<h2 id="drawer-title" tabindex="-1">${esc(title)}</h2></div><button type="button" id="close-drawer" class="quiet" aria-label="Fechar painel">Fechar</button></div>
    ${content}<p class="drawer-error" id="drawer-error" role="alert"></p></div>`;
  $("#close-drawer").onclick = () => drawer.close();
  if (!drawer.open) drawer.showModal();
  $("#drawer-title").focus();
}

function openStore(index) {
  const store = state.stores[index];
  const saved = state.draft[store.id];
  const limit = visitLimit(store);
  if (limit === null) {
    showDrawer(store.name, '<p>A frequência semanal desta loja precisa ser conferida. Fale com o Luis para ajustar seu roteiro.</p>');
    return;
  }
  showDrawer(store.name, `
    <p class="muted">${esc(store.address || (store.city + "/" + store.uf))} · ${esc(store.sector)}</p>
    ${store.week1 || store.week2 ? `<details><summary>Ver roteiro atual</summary><p class="muted">Dias na base · ${esc(store.week1 || "0 visitas previstas")}</p></details>` : ""}
    <form id="store-form" class="flow"><fieldset><legend>Em quais dias você pode atender esta loja?</legend>
      <p class="muted day-hint">Esta loja tem <strong>${visitCount(limit)} por semana</strong>. ${limit===0?"A base não prevê atendimento. Confirme para continuar sem criar visitas.":""} Escolha exatamente ${limit} ${limit === 1 ? "dia" : "dias"} de segunda a sexta. Para trocar um dia, desmarque a escolha anterior.</p><div class="choices">
      ${routeDays.map((day, i) => `<label class="choice"><input type="checkbox" name="day" value="${i + 1}" ${saved?.includes(i + 1) ? "checked" : ""}> ${day}</label>`).join("")}

    </div><p id="visit-count" class="visit-count" role="status"></p>
      <div id="planning-notes" class="planning-notes" aria-live="polite" aria-atomic="true"></div>
      <p id="availability-note" class="muted">Se sua disponibilidade for menor que a frequência da loja, fale com o Luis para combinar o atendimento.</p>
    </fieldset><div class="actions"><button type="submit" class="primary" value="next">Salvar e avançar</button><button type="submit" value="close">Salvar e fechar</button></div></form>`);
  const form = $("#store-form");
  const dayInputs = [...form.querySelectorAll('[name="day"]')];
  const updateChoices = () => {
    const selectedDays = dayInputs.filter((input) => input.checked).map((input) => Number(input.value));
    const selected = selectedDays.length;
    dayInputs.forEach((input) => { input.disabled = selected >= limit && !input.checked; });
    $("#visit-count").textContent = selected + " de " + limit + (limit === 1 ? " dia selecionado." : " dias selecionados.") +
      (selected === limit ? " ✓ Quantidade correta. Pode salvar." : " Falta(m) "+(limit-selected)+". Complete antes de salvar.");
    $("#availability-note").hidden = selected === limit;
    $("#visit-count").classList.toggle("is-complete",selected===limit);
    form.querySelectorAll("button[type=submit]").forEach(button=>{button.setAttribute("aria-disabled",String(selected!==limit));});
    $("#planning-notes").innerHTML = planningNotes(selectedDays).map((note) => `<p>${esc(note)}</p>`).join("");
  };
  form.onchange = (event) => {
    if (event.target.checked) {
      if(dayInputs.filter(input=>input.checked).length>limit){event.target.checked=false;$("#drawer-error").textContent="Esta loja permite exatamente "+limit+" visita(s). Desmarque outro dia para trocar.";}
    }
    updateChoices();
  };
  updateChoices();
  form.onsubmit = (event) => {
    event.preventDefault();
    run(event.submitter, async () => {
      const formData = new FormData(form);
      const chosen = formData.getAll("day").map(Number);
      if (!validSelection(store,chosen)) throw Error(selectionError(store,chosen));
      state = await request("save", { store: store.id, days: chosen, signature: state.signature });
      renderField();
      const next = state.stores.findIndex((item) => !storeComplete(item));
      if (event.submitter.value === "next" && next >= 0) openStore(next);
      else if (event.submitter.value === "next") openReview();
      else {
        drawer.close();
        view.querySelector(`[data-store="${index}"]`)?.focus();
        notice("Dias salvos com a quantidade correta.");
      }
    }, $("#drawer-error"));
  };
}

function storeSummary(stores, showPlanningNotes = false) {
  return `<ul class="listing">${stores.map((store) => {
    const notes = showPlanningNotes ? planningNotes(store.days) : [];
    return `<li><strong>${esc(store.name)}</strong> · ${esc(store.sector)}
      <br><span class="muted">${esc(store.city)}/${esc(store.uf)} · ${esc(labels(store.days))}</span>
      ${notes.length ? `<div class="planning-notes">${notes.map((note) => `<p>${esc(note)}</p>`).join("")}</div>` : ""}</li>`;
  }).join("")}</ul>`;
}

function openReview() {
  const invalid=state.stores.filter(store=>!storeComplete(store));
  if(invalid.length){showDrawer("Falta ajustar as visitas",'<p>Nenhuma sugestão foi enviada. Corrija as lojas abaixo:</p><ul>'+invalid.map(store=>'<li>'+esc(selectionError(store,state.draft[store.id]))+'</li>').join('')+'</ul><button type="button" id="fix-first">Corrigir primeira loja</button>');$("#fix-first").onclick=()=>openStore(state.stores.indexOf(invalid[0]));return;}
  showDrawer("Revise seus dias", `<p>Confira os dias escolhidos para cada loja. Ao confirmar, sua sugestão será enviada à coordenação.</p>
    <p class="tag good">Todas as lojas estão com a frequência exata.</p>
    ${storeSummary(state.stores.map((store) => ({ ...store, days: state.draft[store.id] })), true)}
    <div class="actions"><button class="primary" type="button" id="confirm">Confirmar e enviar</button>
    <button type="button" id="back-to-stores">Voltar às lojas</button></div>`);
  $("#back-to-stores").onclick = () => {
    drawer.close();
    $("#review").focus();
  };
  $("#confirm").onclick = (event) => run(event.currentTarget, async () => {
    state = await request("submit", { signature: state.signature });
    drawer.close();
    renderField();
    $("#field-title")?.focus();
  }, $("#drawer-error"));
}

function adminListData() {
  const isSubmission=adminTab==="submissions"||adminTab==="history";
  const source=isSubmission?(adminTab==="history"?history:submissions):(adminTab==="pending"?pendingReport?.people??[]:roster);
  return {isSubmission,total:source.length,items:adminSorted(source,filter,isSubmission)};
}
function adminStatus(item) {
  if(adminTab==="history")return item.deleted_at?'<span class="tag deleted">Excluída</span>':item.archived_at?'<span class="tag archived">Arquivada</span>':'<span class="tag good">Ativa</span>';
  if (!item.current_access && !isTestSuggestion(item)) return '<span class="tag archived">Sem vínculo atual</span>';
  if (item.archived_at) return '<span class="tag archived">Última sugestão arquivada</span>';
  return item.read_at?'<span class="tag good">Recebida</span>':'<span class="tag pending">Nova sugestão</span>';
}
function adminRow(item,isSubmission) {
  if(isSubmission){
    const stores=item.stores||[],sectors=[...new Set(stores.map(s=>s.sector).filter(Boolean))],ufs=[...new Set(stores.map(s=>s.uf).filter(Boolean))].sort();
    return `<article class="admin-row"><div class="admin-identity"><h2>${esc(item.promoter)}</h2><p>${esc(sectors.join(" · ")||"Posição não informada")}${ufs.length?" · "+esc(ufs.join(", ")):""}</p></div>
    <div class="admin-meta"><b>${stores.length} loja(s)</b><span>${esc(date(item.submitted_at))}</span></div><div class="admin-status">${adminStatus(item)}</div>
    <div class="admin-row-actions"><button type="button" class="view-route" data-detail="${esc(item.id)}">Ver sugestão <span aria-hidden="true">›</span></button>
    ${adminTab==="submissions"&&!item.archived_at?`<button type="button" class="danger-action" data-delete="${esc(item.id)}" aria-label="Excluir sugestão de ${esc(item.promoter)}">Excluir sugestão</button>`:""}
    ${adminTab==="submissions"&&hasSuggestedDays(item)&&canExportLatest(item)?`<button type="button" class="view-route" data-involves-one="${esc(item.id)}" aria-label="Baixar template Involves de ${esc(item.promoter)}">Baixar última (XLSX)</button>`:""}
    ${hasSuggestedDays(item)&&isTestSuggestion(item)?`<button type="button" data-involves-test="${esc(item.id)}">Testar exportação XLSX</button>`:""}</div></article>`;
  }
  return `<article class="admin-row admin-person"><div class="admin-identity"><h2>${esc(item.name)}</h2><p>${esc(item.sectors)}</p></div><div class="admin-meta"><b>${esc(item.stores)} loja(s)</b></div><div class="admin-status">${adminTab==="pending"?'<span class="tag pending">Aguardando envio</span>':`<span class="tag">${esc(item.access)}</span>`}</div></article>`;
}
function updateAdminList() {
  const list=$("#admin-list"),count=$("#admin-result-count");if(!list||!count)return;
  if(adminLoading){count.textContent="Carregando registros…";list.innerHTML='<p class="admin-empty muted" role="status">Carregando a lista completa…</p>';return;}
  if(adminLoadError){count.textContent="Consulta não concluída";list.innerHTML='<p class="admin-empty muted">Não foi possível carregar a lista completa. Use Atualizar para tentar novamente.</p>';return;}
  const {isSubmission,total,items}=adminListData();
  const unit=isSubmission?"sugestões":"promotores";
  count.textContent=filter.trim()?items.length+" de "+total+" "+unit:total+" "+unit;
  const empty=filter.trim()?"Nenhum resultado para essa busca.":adminTab==="pending"?(pendingReport?.total?"Todos os promotores com acesso responderam nesse período.":"Nenhum promotor com acesso ao formulário."):adminTab==="submissions"?"Nenhuma sugestão recebida.":adminTab==="history"?"Nenhuma sugestão no histórico.":"Nenhum cadastro vinculado.";
  list.innerHTML=items.map(item=>adminRow(item,isSubmission)).join("")||`<p class="admin-empty muted">${empty}</p>`;
  list.querySelectorAll("[data-detail]").forEach(button=>{button.onclick=()=>openDetail(button.dataset.detail,button);});
  list.querySelectorAll("[data-delete]").forEach(button=>{button.onclick=()=>deleteSuggestion(button.dataset.delete,button);});
  list.querySelectorAll("[data-involves-one]").forEach(button=>{button.onclick=()=>run(button,()=>exportIndividualInvolves(button.dataset.involvesOne));});
  list.querySelectorAll("[data-involves-test]").forEach(button=>{button.onclick=()=>showInvolvesExport(true);});
}
function renderAdmin() {
  const pending=adminTab==="pending",isSubmission=adminTab==="submissions"||adminTab==="history";
  $("#header-action").innerHTML='<a class="button quiet" href="../">Voltar ao Console</a>';
  view.innerHTML=`<section class="admin-page flow">
    <div class="admin-heading"><div><p class="admin-kicker">COORDENAÇÃO · HARALD</p><h1>Sugestões de roteiro</h1><p class="muted">Uma última sugestão por promotor. Versões anteriores permanecem no Histórico.</p></div><button type="button" id="reload-admin" class="admin-reload"><span aria-hidden="true">↻</span> Atualizar</button></div>
    <div class="admin-toolbar"><div class="admin-tabs" aria-label="Exibições">
    <button type="button" id="submissions" aria-pressed="${adminTab==="submissions"}">Últimas sugestões</button>
    <button type="button" id="pending" aria-pressed="${pending}">Quem ainda não respondeu</button>
    <button type="button" id="people" aria-pressed="${adminTab==="people"}">Acesso dos promotores</button>
    <button type="button" id="history" aria-pressed="${adminTab==="history"}">Histórico</button></div>
    <div class="admin-tools">
    ${adminTab==="people"?'<button type="button" id="manage-access" class="primary">Corrigir ou desbloquear acesso</button>':""}
    ${adminTab==="submissions"?'<button type="button" id="export-involves" class="primary">Exportar Involves (XLSX)</button><button type="button" id="export" class="quiet">Relatório (CSV)</button>':""}</div></div>
    ${pending?`<div class="panel admin-period"><label class="field">Data do envio (horário de Brasília)<select id="pending-period">${pendingPeriods.map(([key,label])=>`<option value="${key}" ${pendingPeriod===key?"selected":""}>${label}</option>`).join("")}</select></label>
    ${pendingReport?`<div class="actions" role="status"><span class="tag pending">Pendentes: ${pendingReport.people.length}</span><span class="tag good">Responderam: ${pendingReport.responded}</span><span class="tag">Total com acesso: ${pendingReport.total}</span></div>`:""}
    <p class="muted">A lista mostra os promotores com lojas vinculadas e acesso ao formulário. A resposta conta após a confirmação do envio.</p></div>`:""}
    <div class="admin-searchbar"><div class="admin-search"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg><input id="filter" type="search" aria-label="Buscar na lista de sugestões" autocomplete="off" value="${esc(filter)}" placeholder="${isSubmission?"Buscar promotor, posição, cidade, UF ou loja…":"Buscar promotor ou posição…"}"><button type="button" id="clear-filter" ${filter?"":"hidden"} aria-label="Limpar busca">×</button></div><div class="admin-list-info"><span id="admin-result-count" role="status" aria-live="polite"></span><span class="admin-sort">A–Z · Promotor</span></div></div>
    <div class="admin-table"><div class="admin-columns ${isSubmission?"":"admin-person"}" aria-hidden="true"><span>Promotor / posição</span><span>${isSubmission?"Lojas / envio":"Lojas"}</span><span>Situação</span>${isSubmission?"<span>Ações</span>":""}</div><div id="admin-list" class="admin-list"></div></div>
  </section>`;
  for(const tab of ["submissions","pending","people","history"]){$("#"+tab).onclick=event=>run(event.currentTarget,async()=>{adminTab=tab;filter="";await refreshAdmin();});}
  $("#reload-admin").onclick=event=>run(event.currentTarget,refreshAdmin);
  if($("#manage-access"))$("#manage-access").onclick=openAccessManager;
  const period=$("#pending-period");
  if(period)period.onchange=()=>run(period,async()=>{pendingPeriod=period.value;pendingReport=null;await refreshAdmin();});
  const input=$("#filter"),clear=$("#clear-filter");
  const apply=()=>{filter=input.value;clear.hidden=!filter;updateAdminList();};
  input.addEventListener("input",event=>{if(!event.isComposing)apply();});
  input.addEventListener("compositionend",apply);
  input.addEventListener("search",apply);
  clear.onclick=()=>{input.value="";apply();input.focus();};
  if($("#export"))$("#export").onclick=event=>run(event.currentTarget,exportCsv);
  if($("#export-involves"))$("#export-involves").onclick=()=>showInvolvesExport();
  updateAdminList();
}
async function loadSubmissions(){await refreshAdmin();}
async function loadHistory(){await refreshAdmin();}

async function deleteSuggestion(id, button) {
  const item = submissions.find((entry) => String(entry.id) === id);
  if (!item) return;
  if (!window.confirm(`Excluir a sugestão de ${item.promoter}, enviada em ${date(item.submitted_at)}?\n\nEla deixará a lista de respostas ativas, mas ficará preservada no Histórico. O roteiro já enviado ao Involves não será alterado.`)) return;
  await run(button, async () => {
    await request("admin_delete", { id });
    await loadSubmissions();
    notice(`Sugestão de ${item.promoter} excluída da lista ativa e preservada no Histórico.`);
  });
}

async function refreshAdmin() {
  const revision=++adminRevision,tab=adminTab,period=pendingPeriod;
  const current=()=>revision===adminRevision&&tab===adminTab&&(tab!=="pending"||period===pendingPeriod);
  adminLoading=true;adminLoadError="";if(tab==="pending")pendingReport=null;renderAdmin();
  try{
    if(tab==="submissions"||tab==="history"){
      const items=await collectAdminPages(async before=>(await request(tab==="history"?"admin_history":"admin_latest",before?{before}:{})).submissions,current);
      if(!current()||items===null)return;
      if(tab==="history")history=items;else submissions=items;
    }else if(tab==="pending"){
      const report=await request("admin_pending",{period});if(!current())return;pendingReport=report;
    }else{
      const report=await request("admin_people");if(!current())return;roster=report.people;
    }
  }catch(error){if(!current())return;adminLoadError=error.message;throw error;}
  finally{
    if(current()){
      adminLoading=false;
      if(tab==="pending"){const input=$("#filter"),focused=document.activeElement===input,pos=input?.selectionStart;renderAdmin();if(focused){$("#filter").focus({preventScroll:true});try{$("#filter").setSelectionRange(pos,pos);}catch{}}}
      else updateAdminList();
    }
  }
}

function openDetail(id, button) {
  const item = (adminTab === "history" ? history : submissions).find((s) => String(s.id) === id);
  if (!item) return;
  const status = item.deleted_at ? ` · Excluída em <strong>${date(item.deleted_at)}</strong>`
    : item.archived_at ? ` · Arquivada em <strong>${date(item.archived_at)}</strong>` : "";
  showDrawer(item.promoter, `<p class="schedule-context">Enviado em <strong>${date(item.submitted_at)}</strong>${status} · Dias escolhidos pelo promotor.</p>
    ${weeklySummary(item.stores)}`, true);
  if (adminTab === "submissions" && !item.archived_at && !item.read_at) run(button, async () => {
    await request("admin_read", { id });
    item.read_at = new Date().toISOString();
    if(button.isConnected){const tag=button.closest("article")?.querySelector(".tag");if(tag){tag.className="tag good";tag.textContent="Recebida";}}
  }, $("#drawer-error"));
}

function weeklySummary(stores) {
  const entries = stores.map((store) => ({ store, days: [...new Set((store.days || []).filter((day) => Number.isInteger(day) && day >= 1 && day <= 7))] }));
  const chosen = entries.filter((entry) => entry.days.length);
  const visits = entries.reduce((total, entry) => total + entry.days.length, 0);
  const weekdays = days.map((name, index) => ({ number: index + 1, name, entries: entries.filter((entry) => entry.days.includes(index + 1)) }))
    .filter((day) => day.number <= 5 || day.entries.length);
  const card = (entry) => `<li class="schedule-store"><strong>${esc(entry.store.name)}</strong><span>${esc(entry.store.city)} / ${esc(entry.store.uf)}<span class="schedule-sector">${esc(entry.store.sector)}</span></span></li>`;
  const missing = entries.filter((entry) => !entry.days.length);
  return `<div class="schedule-totals" aria-label="Resumo da sugestão">
    <div><b>${chosen.length}</b><span>${chosen.length === 1 ? 'loja com dia definido' : 'lojas com dias definidos'}</span></div>
    <div><b>${visits}</b><span>${visits === 1 ? 'visita sugerida' : 'visitas sugeridas'}</span></div>
    <div><b>${weekdays.filter((day) => day.entries.length).length}</b><span>dias com visitas</span></div>
    </div><div class="schedule-week" aria-label="Lojas por dia da semana">${weekdays.map((day) => `<section class="schedule-day${day.entries.length ? '' : ' is-empty'}" aria-labelledby="schedule-day-${day.number}">
      <header><div><span class="schedule-day-short" aria-hidden="true">${day.name.slice(0, 3).toLocaleUpperCase('pt-BR')}</span><h3 id="schedule-day-${day.number}">${esc(day.name)}${day.number <= 5 ? '-feira' : ''}</h3></div><span class="schedule-count">${day.entries.length} ${day.entries.length === 1 ? 'loja' : 'lojas'}</span></header>
      ${day.entries.length ? `<ul>${day.entries.map(card).join('')}</ul>` : '<p class="schedule-empty">Sem loja sugerida neste dia.</p>'}
    </section>`).join('')}</div>
    ${missing.length ? `<section class="schedule-unassigned"><h3>Sem dia definido · ${missing.length} ${missing.length === 1 ? 'loja' : 'lojas'}</h3><p class="muted">Estas lojas foram enviadas sem dia disponível.</p><ul>${missing.map(card).join('')}</ul></section>` : ''}
    <p class="schedule-footnote">Esta é a sugestão enviada pelo promotor. A programação no Involves deve ser conferida separadamente.</p>`;
}

async function loadInvolves() {
  const files = [
    ["fflate", "vendor/fflate-0.8.2.js"],
    ["haraldInvolvesTemplate", "involves-template.js"],
    ["haraldInvolves", "involves.js?v=7"],
  ];
  await Promise.all(files.filter(([global]) => !window[global]).map(([, src]) => new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      reject(Error("Falha ao carregar a exportação. Tente novamente."));
    };
    document.head.append(script);
  })));
  return window.haraldInvolves;
}

// Resolve official PDV names using the authenticated, current consolidated attendance source.
function resolveInvolvesItems(items, catalog, environment) {
  const normalized = (v) => String(v ?? "").trim().normalize("NFC").toLocaleUpperCase("pt-BR").replace(/\s+/g," ");
  const index = new Map();
  const key = (sector, name) => normalized(sector)+"|"+normalized(name);
  for (const row of catalog) {
    if (row.model !== "HORISTA") continue;
    const k = key(row.sector,row.store);
    const group = index.get(k) || [];
    group.push(row); index.set(k,group);
  }
  const errors = [], results = [];
  for (const item of items) {
    const stores = [];
    for (const store of item.stores || []) {
      if (!store.days?.length) continue;
      const group = index.get(key(store.sector,store.name)) || [];
      const matches = group.filter(row => normalized(row.promoter) === normalized(item.promoter) && row.status === "ATIVO");
      if (matches.length !== 1) { errors.push(item.promoter+" · "+store.name+" (vínculo ausente ou ambíguo)"); continue; }
      const row = matches[0], visits = Number(row.visits);
      if (!Number.isInteger(visits) || visits < 1) { errors.push(item.promoter+" · "+store.name+" (frequência inválida)"); continue; }
      const env = visits === 1 ? "Sazonal" : "Padrão";
      if (environment && env !== environment) continue;
      const name = String(row.involves_name ?? "").trim();
      if (!name || !String(row.code ?? "").trim() || normalized(name) === normalized("NÃO CADASTRADO") || !name.startsWith(String(row.code).trim()+" - ")) {errors.push(item.promoter+" · "+store.name+" (PDV oficial não identificado)");continue;}
      if (store.days.length !== visits || new Set(store.days).size !== visits || store.days.some(day=>!Number.isInteger(day)||day<1||day>7)) {errors.push(item.promoter+" · "+store.name+" (dias divergentes da frequência atual)");continue;}
      stores.push({...store,name,environment:env});
    }
    if (stores.length) results.push({...item,stores});
  }
  if (errors.length) throw Error("Exportação bloqueada para evitar erros: "+errors.slice(0,8).join("; ")+(errors.length>8?" e mais "+(errors.length-8)+" pendência(s).":""));
  return results;
}
async function currentInvolvesCatalog() {
  const result = await request("data", {}, "harald_dashboard");
  if (!result.admin || !Array.isArray(result.rows)) throw Error("Não foi possível confirmar os PDVs oficiais com a base consolidada.");
  return result.rows;
}

async function exportIndividualInvolves(id) {
  if (adminTab !== "submissions") throw Error("Selecione um promotor na lista de últimas sugestões.");
  // Refresh by the selected submission's internal CPF, including a newer response sent after loading the list.
  const {submissions: latest} = await request("admin_latest", {id:String(id)});
  const item = latest?.[0];
  if (!item || !canExportLatest(item)) throw Error("Este promotor não possui uma sugestão exportável com vínculo atual.");
  const exporter = await loadInvolves();
  const catalog = await currentInvolvesCatalog();
  const resolved = resolveInvolvesItems([item], catalog);
  const environments = [...new Set(resolved.flatMap(x=>x.stores.map(s=>s.environment)))];
  if (!environments.length) throw Error("Esta sugestão não possui dias disponíveis para exportar.");
  const save = (env) => {
    const rows=exporter.buildRows(resolveInvolvesItems([item],catalog,env));
    if (!rows.length) throw Error("Nenhuma loja para este ambiente.");
    exporter.download(rows,false,item.promoter,env);
    notice("Template individual de "+item.promoter+" · "+env+" gerado para o Involves.");
  };
  if (environments.length===1) {save(environments[0]);return;}
  showDrawer("Selecione o ambiente",`<p>${esc(item.promoter)} possui lojas nos dois ambientes. Baixe um arquivo de cada vez.</p><div class="actions">${environments.map(env=>`<button type="button" data-ind-env="${esc(env)}">Baixar ${esc(env)} (XLSX)</button>`).join("")}</div>`);
  drawer.querySelectorAll("[data-ind-env]").forEach(button=>{button.onclick=()=>run(button,async()=>save(button.dataset.indEnv),$("#drawer-error"));});
}

function showInvolvesExport(test = false) {
  showDrawer(test ? "Testar exportação Involves" : "Exportar para o Involves", `
    <form id="involves-form" class="flow">
      ${test ? '<p class="tag pending">Arquivo com sugestões do perfil de teste.</p>' : ""}
      <p class="tag good">Última sugestão de cada promotor · todo o histórico</p>
      ${test ? "" : '<label class="field">Ambiente do Involves<select name="environment" required><option value="">Selecione o ambiente</option><option value="Padrão">Padrão — 2 ou mais visitas por loja</option><option value="Sazonal">Sazonal — 1 visita por loja</option></select></label>'}
      <p class="muted">Sem filtro de data. Uma resposta por promotor, inclusive de semanas anteriores quando for a mais recente. Versões anteriores ficam no Histórico. A exportação operacional inclui apenas promotores com vínculo atual e continua validando os PDVs e a frequência.</p>
      <button class="primary" type="submit">Baixar XLSX do Involves</button>
    </form>`);
  const form = $("#involves-form");
  form.onsubmit = (event) => {
    event.preventDefault();
    run(event.submitter, async () => {
      const exporter = await loadInvolves();
      const latest = await latestSuggestions();
      const items = latest.filter(item => test ? isTestSuggestion(item) : canExportLatest(item));
      const environment = test ? "" : new FormData(form).get("environment");
      if (!test && !environment) throw Error("Selecione o ambiente.");
      // The server already selected the latest submission per CPF, before environment filtering.
      const rows = exporter.buildRows(test ? items : resolveInvolvesItems(items, await currentInvolvesCatalog(), environment));
      if (!rows.length) throw Error("Nenhuma última sugestão com dias disponíveis neste ambiente.");
      exporter.download(rows, test, "", environment);
      if (drawer.contains(form) && drawer.open) drawer.close();
      notice(test ? "Planilha de teste gerada com as colunas do Involves." : "Planilha gerada. No Involves, importe pela opção Relatórios.");
    }, $("#drawer-error"));
  };
}

async function exportCsv() {
  const all = (await latestSuggestions()).filter(canExportLatest);
  if (!all.length) { notice("Ainda não há últimas sugestões com vínculo atual para exportar."); return; }

  const table = [["Envio","Data do envio (Brasília)","Promotor","Nome informado","Posição","Loja","Cidade","UF","Visitas por semana","Roteiro semana 1","Roteiro semana 2","Dias disponíveis"]];
  all.forEach((item) => item.stores.forEach((store) => {
    table.push([item.id,date(item.submitted_at),item.promoter,item.entered_name,store.sector,store.name,store.city,store.uf,store.visits,store.week1,store.week2,labels(store.days)]);
  }));
  const csvCell = (value) => {
    let cell = String(value ?? "");
    if (/^[\s\u200b-\u200f\ufeff]*[=+@-]|^[\t\r\n]/.test(cell)) cell = "'" + cell;
    return '"' + cell.replace(/"/g, '""') + '"';
  };
  const blob = new Blob(["\ufeff",table.map((row) => row.map(csvCell).join(";")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: "Ultimas_Sugestoes_de_Roteiro_Harald.csv" });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

if (modeAdmin) {
  document.body.classList.add("coord-mode");
  refreshAdmin().catch((error) => notice(error.message, true));
} else if (sessionStorage.getItem(fieldSession)) {
  refreshField().catch((error) => { renderLogin(); notice(error.message, true); });
} else {
  renderLogin();
}

"use strict";

function openAccessManager() {
  showDrawer("Conferir acesso do promotor", `
    <form id="access-search" class="flow">
      <label class="field">Setor, nome ou CPF<input name="query" minlength="3" maxlength="120" required placeholder="Ex.: GH2-CE-008" autocomplete="off"></label>
      <button type="submit">Consultar cadastro</button>
    </form><div id="access-results" class="flow"></div>`);
  const form = $("#access-search");
  form.onsubmit = (event) => {
    event.preventDefault();
    run(event.submitter, async () => {
      $("#access-results").replaceChildren();
      const report = await request("lookup", { query: new FormData(form).get("query") }, "harald_manage_route_access");
      renderAccessResults(report);
    }, $("#drawer-error"));
  };
}

function renderAccessResults(report) {
  const rows = report.rows;
  const results = $("#access-results");
  if (!rows.length) {
    results.innerHTML = '<p class="muted">Nenhum cadastro carregado foi encontrado. Confira o setor ou atualize primeiro a planilha oficial e sua publicação no Console.</p>';
    return;
  }
  const names = [...new Set(rows.map((row) => row.name).filter(Boolean))];
  const cpfs = [...new Set(rows.map((row) => row.cpf).filter(Boolean))];
  results.innerHTML = `<p class="muted">Base publicada: ${esc(report.source?.file || "Controle Operacional Horistas.xlsx")}${report.source?.updated_at ? " · " + date(report.source.updated_at) : ""}. Confira a ficha e selecione somente as lojas desta pessoa.</p>
    ${rows.length === 50 ? '<p class="tag pending">Até 50 lojas por consulta. Prefira o setor completo para refinar.</p>' : ""}
    <form id="access-repair" class="flow">
      <fieldset><legend>Lojas vinculadas ao acesso</legend><div class="flow">
      ${rows.map((row, i) => `<label class="choice"><input type="checkbox" name="row" value="${i}"><span><b>${esc(row.store)}</b><br>${esc(row.sector)} · ${esc(row.name || "Sem promotor informado")}<br><small>${row.linked ? "Vínculo de acesso liberado" : "Vínculo de acesso pendente"}</small></span></label>`).join("")}
      </div></fieldset>
      <label class="field">Nome completo da ficha<input name="name" minlength="5" maxlength="150" value="${esc(names.length === 1 ? names[0] : "")}" required autocomplete="off"></label>
      <label class="field">CPF do promotor<input name="cpf" inputmode="numeric" pattern="[0-9]{11}" maxlength="11" type="password" value="${esc(cpfs.length === 1 ? cpfs[0] : "")}" required autocomplete="off"><small>11 números. O CPF fica restrito à administração.</small></label>
      <label class="choice"><input id="access-reveal" type="checkbox"> Mostrar CPF para conferir</label>
      <label class="choice"><input name="confirmed" type="checkbox" required> Conferi a ficha cadastral e os vínculos na planilha oficial.</label>
      <p class="muted">O ajuste vale para o Console e o formulário. Mantenha a mesma informação na planilha oficial para a próxima atualização. Para substituir outro promotor, altere primeiro a planilha.</p>
      <div class="actions"><button type="submit" class="primary">Salvar correção de acesso</button><button type="button" id="access-unlock">Desbloquear tentativas</button></div>
    </form>`;
  const form = $("#access-repair");
  $("#access-reveal").onchange = (event) => { form.elements.cpf.type = event.target.checked ? "text" : "password"; };
  form.elements.cpf.oninput = (event) => { event.target.value = event.target.value.replace(/[^0-9]/g, "").slice(0, 11); };
  form.onsubmit = (event) => {
    event.preventDefault();
    run(event.submitter, async () => {
      const fields = new FormData(form);
      const selected = fields.getAll("row").map((i) => rows[Number(i)]);
      if (!selected.length) throw Error("Selecione as lojas que pertencem a este promotor.");
      const name = String(fields.get("name")).trim();
      if (!window.confirm(`Confirmar acesso de ${name} para estas ${selected.length} loja(s)?\n\n${selected.map((row) => row.store + " · " + row.sector).join("\n")}\n\nO promotor precisará entrar novamente. Confira também a planilha oficial.`)) return;
      const result = await request("repair", {
        name, cpf: fields.get("cpf"),
        rows: selected.map(({ version, ref, revision }) => ({ version, ref, revision })),
      }, "harald_manage_route_access");
      drawer.close();
      await refreshAdmin();
      notice(result.message);
    }, $("#drawer-error"));
  };
  $("#access-unlock").onclick = (event) => run(event.currentTarget, async () => {
    if (!form.reportValidity()) return;
    await request("unlock", { cpf: form.elements.cpf.value }, "harald_manage_route_access");
    $("#drawer-error").textContent = "Tentativas desbloqueadas. O promotor já pode tentar entrar novamente.";
  }, $("#drawer-error"));
}
