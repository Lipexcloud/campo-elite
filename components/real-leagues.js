import { rosterData } from "../data/real-leagues-2026.js";
import { mountFootballCards } from "./animated-football-cards/football-cards.js";

const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const SERIES_B_REGULATION = "https://stcbfsiteprdimgbrs.blob.core.windows.net/img-site/cdn/REC_Brasileiro_Serie_B_2026_85d55b9f72.pdf";

function crestFor(team) {
  return {
    url: team?.crestUrl || "",
    sourceUrl: team?.crestSourceUrl || "",
    credit: team?.crestCredit || "",
    license: team?.crestLicense || "",
    licenseUrl: team?.crestLicenseUrl || "",
  };
}

function isParticipationList(team) {
  return team?.rosterScope === "season-participation";
}

function hasVerifiedPortrait(player) {
  if (!player?.photoUrl || !player?.photoLicense || !player?.photoCredit) return false;
  const rightsNote = `${player.photoLicense} ${player.photoCredit}`.toLowerCase();
  return !rightsNote.includes("direitos de personalidade") && !rightsNote.includes("rights of personality");
}

function sourceLink(source, index) {
  const url = typeof source === "string" ? source : source?.url;
  if (!url || !/^https:\/\//i.test(url)) return "";
  const publisher = typeof source === "object" ? source.publisher : "";
  const label = publisher || (index === 0 ? "fonte do elenco" : "fonte complementar");
  return `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(label)}</a>`;
}

function sourceNoteFor(team) {
  if (isParticipationList(team)) {
    return "A lista da Série B reúne atletas que atuaram pelo profissional em algum momento de 2026; não representa necessariamente um elenco simultâneo. Retratos sem licença e crédito documentados ficam no fallback ilustrado.";
  }
  return "Os registros da Série A foram consolidados a partir de fontes por clube, com datas e cobertura distintas. Não equivalem a uma lista uniforme de inscritos nem a uma escalação atual da rodada. Consulte as fontes e notas do clube; fotos sem licença e crédito claros usam o fallback ilustrado.";
}

export function realLeaguesPage(state) {
  const league = state.realLeague === "bra.2" ? "bra.2" : "bra.1";
  const teams = rosterData.teams.filter(team => team.league === league);
  const selected = teams.find(team => team.id === String(state.realTeamId)) || null;
  const selectedCrest = crestFor(selected);
  const photoCount = selected?.roster.filter(hasVerifiedPortrait).length || 0;
  const participationList = isParticipationList(selected);
  const sourceLinks = selected?.rosterSources?.map(sourceLink).filter(Boolean).slice(0, 2).join(" · ")
    || `<a href="${SERIES_B_REGULATION}" target="_blank" rel="noopener noreferrer">regulamento e participantes da CBF</a>`;
  const sourceNote = sourceNoteFor(selected);
  const crestCredit = selectedCrest.credit
    ? ` Escudo: <a href="${escapeHTML(selectedCrest.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHTML(selectedCrest.credit)}</a> · <a href="${escapeHTML(selectedCrest.licenseUrl)}" target="_blank" rel="noopener noreferrer">${escapeHTML(selectedCrest.license)}</a>.`
    : "";
  return `<section class="real-leagues-page">
    <div class="page-head"><div><div class="eyebrow">BRASILEIRÃO · TEMPORADA 2026</div><h1>Clubes e elencos reais.</h1><p>Explore as Séries A e B sem alterar a carreira do Atlético Aurora.</p></div></div>
    <div class="real-league-switch" role="group" aria-label="Escolher divisão">
      <button class="real-league-tab ${league === "bra.1" ? "active" : ""}" type="button" data-real-league="bra.1" aria-pressed="${league === "bra.1"}"><strong>Série A</strong><small>20 clubes</small></button>
      <button class="real-league-tab ${league === "bra.2" ? "active" : ""}" type="button" data-real-league="bra.2" aria-pressed="${league === "bra.2"}"><strong>Série B</strong><small>20 clubes</small></button>
    </div>
    <section class="panel real-teams-panel" aria-label="Clubes da ${league === "bra.1" ? "Série A" : "Série B"}">
      <div class="panel-head"><div><div class="panel-title">Escolha um clube</div><div class="panel-sub">${teams.length} clubes · dados da temporada 2026</div></div></div>
      <div class="real-teams-grid">${teams.map(team => `<button class="real-team-card ${selected?.id === team.id ? "active" : ""}" type="button" data-real-team="${escapeHTML(team.id)}" aria-pressed="${selected?.id === team.id}">
        <span class="real-team-card__badge"><span>${escapeHTML(team.abbreviation || "CLB")}</span>${crestFor(team).url ? `<img src="${escapeHTML(crestFor(team).url)}" alt="" loading="lazy" decoding="async">` : ""}</span>
        <span class="real-team-card__copy"><strong>${escapeHTML(team.shortName || team.name)}</strong><small>${team.roster.length} ${participationList || isParticipationList(team) ? "registros na temporada" : "registros na fonte"}</small></span>
      </button>`).join("")}</div>
    </section>
    ${selected ? `<section class="panel real-selected" aria-label="Elenco de ${escapeHTML(selected.name)}">
      <div class="real-selected-head"><span class="real-selected-head__crest">${selectedCrest.url ? `<img src="${escapeHTML(selectedCrest.url)}" alt="" loading="lazy" decoding="async">` : ""}<span>${escapeHTML(selected.abbreviation || "CLB")}</span></span><span><strong>${escapeHTML(selected.name)}</strong><small>${escapeHTML(selected.leagueLabel)} · Brasileirão 2026 · ${selected.roster.length} ${participationList ? "registros de participação" : "registros da fonte"} · ${photoCount} retratos com licença e crédito verificados</small></span></div>
      <p class="real-data-scope">${escapeHTML(sourceNote)}</p>
      <div id="real-team-cards"></div>
      <div class="real-career-cta"><button class="btn btn-primary" type="button" data-action="start-real-season">Começar temporada com ${escapeHTML(selected.shortName || selected.name)} ↗</button></div>
    </section>` : `<div class="panel real-selected real-empty-selection"><strong>Selecione um clube para ver os jogadores.</strong><small>Os nomes e escudos são exibidos conforme as fontes documentadas da temporada.</small></div>`}
    <p class="real-source-note">Fontes: ${sourceLinks}. Nomes, escudos e registros permanecem separados do save do Atlético Aurora. ${selected ? escapeHTML(sourceNote) : "Fotos só são exibidas quando a licença de reutilização e o crédito estão documentados."}${crestCredit}</p>
  </section>`;
}

export function mountRealRoster(target, state) {
  const selected = rosterData.teams.find(team => team.league === state.realLeague && team.id === String(state.realTeamId));
  if (!selected) return null;
  const participationList = isParticipationList(selected);
  const subtitle = participationList
    ? `${selected.leagueLabel} · participação ao longo de 2026; não equivale a um plantel simultâneo.`
    : `${selected.leagueLabel} · registros de fontes por clube, com recorte e cobertura variáveis.`;
  return mountFootballCards(target, {
    team: selected,
    title: `Elenco — ${selected.name}`,
    subtitle,
    scopeNote: sourceNoteFor(selected),
    search: state.realSearch || "",
    hideBudget: true,
    ratingLabel: "AVALIAÇÃO",
    seasonLabel: selected.leagueLabel.toUpperCase(),
    summaryText: "FONTES DOCUMENTADAS",
  });
}

export function bindRealLeagueAssets(root) {
  root.querySelectorAll(".real-team-card__badge img, .real-selected-head__crest img").forEach(image => {
    const removeBrokenImage = () => image.remove();
    image.addEventListener("error", removeBrokenImage, { once: true });
    if (image.complete && image.naturalWidth === 0) removeBrokenImage();
  });
}
