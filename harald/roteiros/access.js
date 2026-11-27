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
