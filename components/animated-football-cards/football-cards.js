// Sem elenco de exemplo: o componente só exibe os dados recebidos pelo chamador.
const DEFAULT_CARDS = [];

const FILTERS = [
  ["all", "Todos"], ["player", "Elenco"], ["staff", "Comissão"], ["match", "Partidas"], ["transfer", "Mercado"]
];
const KIND_LABELS = { player: "Jogador", staff: "Comissão técnica", match: "Partida", transfer: "Mercado" };
const ACTION_LABELS = { player: "Abrir ficha", staff: "Ver perfil", match: "Preparar partida", transfer: "Analisar proposta" };
const ACTION_NAMES = { player: "open-profile", staff: "open-staff", match: "prepare-match", transfer: "review-transfer" };
const TONES = new Set(["mint", "blue", "gold", "violet", "coral"]);

const escapeHTML = (value = "") => String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const safeHttpsUrl = value => typeof value === "string" && /^https:\/\//i.test(value) ? value : "";

function teamRosterToCards(team) {
  if (!team || !Array.isArray(team.roster)) return [];
  const club = team.shortName || team.name || "";
  const crestUrl = safeHttpsUrl(team.crestUrl || team.crest?.url);
  const positionTone = { G: "blue", D: "mint", M: "violet", A: "gold" };
  return team.roster.filter(player => typeof player?.name === "string" && player.name.trim()).map((player, index) => {
    const hasLicense = Boolean(player.photoLicense && player.photoCredit && safeHttpsUrl(player.photoSource));
    const rightsNote = `${player.photoLicense || ""} ${player.photoCredit || ""}`.toLowerCase();
    const photoAllowed = hasLicense && !rightsNote.includes("direitos de personalidade") && !rightsNote.includes("rights of personality");
    const facts = [player.position, player.age ? `${player.age} anos` : "", player.shirtNumber ? `camisa ${player.shirtNumber}` : "", player.nationality ? `nacionalidade ${player.nationality}` : ""].filter(Boolean).join(" · ");
    return {
      id: player.id || `${team.id || "team"}-participant-${index}`,
      kind: "player",
      readOnly: true,
      tone: positionTone[player.positionAbbr] || "mint",
      name: player.name.trim(),
      role: player.position || "",
      number: player.shirtNumber ?? player.number ?? "",
      rating: null,
      age: player.age ?? null,
      nationality: player.nationality || "",
      club,
      crestUrl,
      clubAbbr: team.abbreviation || "",
      status: "Participante da temporada",
      traits: [],
      stats: [],
      photoUrl: photoAllowed ? player.photoUrl : null,
      photoCredit: photoAllowed ? player.photoCredit : null,
      photoSource: photoAllowed ? player.photoSource : null,
      photoLicense: photoAllowed ? player.photoLicense : null,
      detail: facts || "Registro de participante da temporada; sem escalação de rodada confirmada.",
      availability: { type: "unknown" },
    };
  });
}

const FAVORITES_STORAGE_KEY = "campoElitePlayerCardFavorites:v1";
function loadSavedFavorites() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(FAVORITES_STORAGE_KEY) || "[]");
    return Array.isArray(saved) ? saved.map(String) : [];
  } catch {
    return [];
  }
}
function persistFavorites(favorites) {
  try { window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify([...favorites])); } catch {}
}
const heart = filled => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 4.8a5.4 5.4 0 0 0-7.6 0L12 6l-1.2-1.2a5.4 5.4 0 0 0-7.6 7.6l1.2 1.2L12 21l7.6-7.4 1.2-1.2a5.4 5.4 0 0 0 0-7.6Z" ${filled ? 'fill="currentColor"' : 'fill="none"'} stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`;

function hasReusablePortrait(card) {
  if (!safeHttpsUrl(card.photoUrl) || !safeHttpsUrl(card.photoSource) || !card.photoLicense || !card.photoCredit) return false;
  const rightsNote = `${card.photoLicense} ${card.photoCredit}`.toLowerCase();
  return !rightsNote.includes("direitos de personalidade") && !rightsNote.includes("rights of personality");
}

function renderPortrait(card) {
  const photoUrl = hasReusablePortrait(card) ? card.photoUrl : "";
  return `<div class="afc-portrait" aria-hidden="true">
    <span class="afc-portrait__halo"></span><span class="afc-figure__head"></span><span class="afc-figure__body"></span>
    ${photoUrl ? `<img class="afc-portrait__photo" src="${escapeHTML(photoUrl)}" alt="" loading="lazy" decoding="async">` : ""}
    <span class="afc-portrait__number">${escapeHTML(card.number || "")}</span>
    <span class="afc-portrait__initials">${escapeHTML(card.nationality || "")}</span>
  </div>`;
}

function renderClubBadge(card) {
  const crestUrl = safeHttpsUrl(card.crestUrl);
  const abbreviation = card.clubAbbr || card.abbreviation || "";
  if (!crestUrl && !abbreviation) return "";
  return `<span class="afc-person-art__crest" aria-label="Escudo de ${escapeHTML(card.club || "clube")}">${crestUrl ? `<img class="afc-crest-image" src="${escapeHTML(crestUrl)}" alt="Escudo de ${escapeHTML(card.club || "clube")}" loading="lazy" decoding="async">` : ""}<b data-crest-fallback ${crestUrl ? "hidden" : ""}>${escapeHTML(abbreviation)}</b></span>`;
}

function renderAvailability(card) {
  if (card.kind !== "player") return "";
  const availability = card.availability && typeof card.availability === "object" ? card.availability : {};
  const type = availability.type || (card.readOnly ? "unknown" : "available");
  let label = "";
  const details = [];
  if (type === "available") label = "Disponível para jogar";
  else if (type === "injured") {
    label = "Lesionado";
    const remaining = Number(availability.matchesRemaining);
    const hasRemaining = availability.matchesRemaining !== undefined && availability.matchesRemaining !== null && Number.isInteger(remaining) && remaining >= 0;
    details.push(hasRemaining ? `Retorno em ${remaining} ${remaining === 1 ? "jogo" : "jogos"}` : "Jogos restantes não informados");
  } else if (type === "suspended") {
    label = "Suspenso por acúmulo de amarelos em partidas distintas";
    details.push(availability.nextMatch ? `Próximo jogo perdido: ${availability.nextMatch}` : "Próximo jogo perdido não informado");
  } else if (type === "unknown") label = "Situação não informada";
  else return "";
  const accessibleLabel = [label, ...details].filter(Boolean).join(". ");
  const visibleLabel = type === "suspended" ? "Suspenso" : label;
  return `<div class="afc-availability afc-availability--${type}" role="group" aria-label="Disponibilidade: ${escapeHTML(accessibleLabel)}" title="${escapeHTML(accessibleLabel)}"><strong>${escapeHTML(visibleLabel)}</strong>${details.map(detail => `<small>${escapeHTML(detail)}</small>`).join("")}</div>`;
}

function renderBars(stats = []) {
  return `<div class="afc-bars">${stats.slice(0, 3).map(stat => {
    const numeric = Number(stat.value);
    const width = Number.isFinite(numeric) ? Math.max(0, Math.min(100, numeric)) : 0;
    return `<div class="afc-bar"><div class="afc-bar__line"><span>${escapeHTML(stat.label)}</span><b>${escapeHTML(stat.value)}</b></div><span class="afc-bar__track"><i style="--bar-value:${width}%"></i></span></div>`;
  }).join("")}</div>`;
}

function renderCard(card, favorites) {
  const kind = KIND_LABELS[card.kind] ? card.kind : "player";
  const tone = TONES.has(card.tone) ? card.tone : "mint";
  const favorite = favorites.has(String(card.id));
  const label = escapeHTML(card.name);
  const statusLabel = String(card.status || "");
  const visibleStatusLabel = statusLabel === "Participante da temporada" ? "Participante" : statusLabel;
  const traits = (card.traits || []).slice(0, 2).map(item => `<span class="afc-trait">${escapeHTML(item)}</span>`).join("");
  const commonTop = `<div class="afc-card__topline"><span class="afc-chip"><i></i>${escapeHTML(KIND_LABELS[kind])}</span><button class="afc-favorite ${favorite ? "is-active" : ""}" type="button" data-action="favorite" data-id="${escapeHTML(card.id)}" aria-label="${favorite ? "Remover dos" : "Adicionar aos"} favoritos: ${label}" aria-pressed="${favorite}">${heart(favorite)}</button></div>`;
  let body = "";

  if (kind === "match") {
    body = `<div class="afc-match-art"><div class="afc-match-orb afc-match-orb--one">${escapeHTML(card.homeBadge || "A")}</div><span class="afc-match-vs">VS</span><div class="afc-match-orb afc-match-orb--two">${escapeHTML(card.awayBadge || "B")}</div><span class="afc-match-glow"></span></div>
      <div class="afc-match-info"><span class="afc-eyebrow">${escapeHTML(card.nationality || "PRÓXIMO JOGO")}</span><h3>${label}</h3><p>${escapeHTML(card.role || "")}</p>
      <div class="afc-match-meta"><span>${escapeHTML(card.club || "")}</span><b>${escapeHTML(card.status || "")}</b></div>
      <div class="afc-mini-stats">${(card.stats || []).slice(0, 3).map(item => `<span><b>${escapeHTML(item.value)}</b><small>${escapeHTML(item.label)}</small></span>`).join("")}</div></div>`;
  } else if (kind === "transfer") {
    body = `<div class="afc-transfer-art"><span class="afc-transfer-arrow">↗</span><span class="afc-transfer-spark afc-transfer-spark--a"></span><span class="afc-transfer-spark afc-transfer-spark--b"></span><div class="afc-transfer-monogram">${escapeHTML((card.name || "LF").split(" ").slice(0, 2).map(word => word[0]).join(""))}</div><span class="afc-transfer-plus">+</span></div>
      <div class="afc-player-copy afc-transfer-copy"><div class="afc-player-head"><div><span class="afc-eyebrow">${escapeHTML(card.nationality || "PROPOSTA RECEBIDA")}</span><h3>${label}</h3><p>${escapeHTML(card.role || "")}</p></div><div class="afc-rating afc-rating--small"><b>${escapeHTML(card.rating ?? "—")}</b><small>GER</small></div></div>
      <div class="afc-transfer-details"><span><small>VALOR</small><b>${escapeHTML(card.value || "A negociar")}</b></span><span><small>STATUS</small><b class="afc-status-text">${escapeHTML(card.status || "Em análise")}</b></span></div>
      ${renderBars(card.stats)}</div>`;
  } else {
    const isStaff = kind === "staff";
    const rating = card.rating !== null && card.rating !== undefined ? `<div class="afc-rating"><b>${escapeHTML(card.rating)}</b><small>${isStaff ? "TÁT" : "GER"}</small></div>` : "";
    body = `<div class="afc-person-art">${renderPortrait(card)}${renderClubBadge(card)}${rating}<span class="afc-person-art__tag" aria-label="${escapeHTML(statusLabel)}" title="${escapeHTML(statusLabel)}">${escapeHTML(visibleStatusLabel)}</span></div>
      <div class="afc-player-copy"><div class="afc-person-title"><div><span class="afc-eyebrow">${escapeHTML(card.club || "ELENCO")}${card.age ? ` · ${escapeHTML(card.age)} ANOS` : ""}</span><h3>${label}</h3><p>${escapeHTML(card.role || "")}</p></div></div>
      ${renderAvailability(card)}${renderBars(card.stats)}<div class="afc-traits">${traits}</div></div>`;
  }

  const action = ACTION_NAMES[kind];
  const actionButton = card.readOnly ? "" : `<button type="button" data-action="${action}" data-id="${escapeHTML(card.id)}">${escapeHTML(ACTION_LABELS[kind])}<span aria-hidden="true">↗</span></button>`;
  return `<article class="afc-card afc-card--${kind} afc-card--${tone}" data-card-id="${escapeHTML(card.id)}" data-kind="${kind}" tabindex="0" role="group" aria-label="Card ${escapeHTML(KIND_LABELS[kind])}: ${label}. Pressione Enter para ver detalhes.">
    ${commonTop}${body}<div class="afc-card__footer"><span>${escapeHTML(card.value || card.club || "Ver detalhes")}</span>${actionButton}</div>
  </article>`;
}

function renderShell(options) {
  return `<section class="afc-board" aria-label="Cards de gestão de futebol">
    <header class="afc-board__header"><div><span class="afc-kicker"><i></i> CENTRO DE GESTÃO</span><h2>${escapeHTML(options.title || "Elenco")}</h2><p>${escapeHTML(options.subtitle || "Dados recebidos do estado do jogo.")}</p>${options.scopeNote ? `<p class="afc-board__scope" role="note">${escapeHTML(options.scopeNote)}</p>` : ""}</div>
      ${options.hideBudget || !options.budget ? "" : `<div class="afc-budget"><span>ORÇAMENTO DISPONÍVEL</span><strong>${escapeHTML(options.budget)}</strong><small><i></i> Janela de transferências aberta</small></div>`}</header>
    <div class="afc-summary" aria-label="Resumo do clube"><div><span class="afc-summary__icon">01</span><span><b class="afc-summary__number" data-summary="squad">—</b><small>JOGADORES</small></span></div><div><span class="afc-summary__icon">02</span><span><b class="afc-summary__number" data-summary="rating">—</b><small>${escapeHTML(options.ratingLabel || "GER MÉDIO")}</small></span></div><div><span class="afc-summary__icon">03</span><span><b class="afc-summary__number" data-summary="favorites">0</b><small>FAVORITOS</small></span></div><div class="afc-season"><span>${escapeHTML(options.seasonLabel || "ÉPOCA 2026 / 27")}</span><b>${escapeHTML(options.summaryText || "LIGA NACIONAL · 3º")}</b></div></div>
    <div class="afc-toolbar"><div class="afc-tabs" role="group" aria-label="Filtrar cards">${FILTERS.map(([value, label], index) => `<button class="afc-tab ${index === 0 ? "is-active" : ""}" type="button" data-filter="${value}" aria-pressed="${index === 0}">${label}<span data-tab-count="${value}"></span></button>`).join("")}</div>
      <label class="afc-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/></svg><input type="search" data-search placeholder="Buscar no elenco..." aria-label="Buscar cards"></label></div>
    <div class="afc-grid-heading"><div><span class="afc-live-dot"></span><span class="afc-count" aria-live="polite">Carregando cards</span></div><span>TOQUE EM UM CARD PARA VER OS DETALHES</span></div>
    <div class="afc-grid" data-grid></div>
    <div class="afc-empty" data-empty hidden><span>⌕</span><b>Nenhum card por aqui</b><small>Tente outro filtro ou termo de busca.</small></div>
    <dialog class="afc-modal" data-modal><form method="dialog"><button class="afc-modal__close" aria-label="Fechar detalhes">×</button></form><div data-modal-content></div></dialog>
    <div class="afc-toast" data-toast role="status" aria-live="polite"></div>
  </section>`;
}

/**
 * Props: `cards` (cards já normalizados do estado) ou `team` (um clube selecionado com
 * `name`, `shortName?`, `abbreviation?`, `crestUrl?`, `leagueLabel?` e `roster[]`).
 * Itens de roster: `id?`, `name`, `position?`, `positionAbbr?`, `shirtNumber?`, `age?`,
 * `nationality?`, e retrato opcional com `photoUrl`, `photoSource`, `photoLicense` e
 * `photoCredit` explícitos. Opções de apresentação: `title`, `subtitle`, `scopeNote`,
 * `budget`, `hideBudget`, `search`, `onAction`, `seasonLabel`, `summaryText`, `ratingLabel`.
 * Nomes ausentes são omitidos; retratos sem fonte, licença e crédito seguros não aparecem.
 */
export function mountFootballCards(target, options = {}) {
  const root = typeof target === "string" ? document.querySelector(target) : target;
  if (!root) throw new Error(`Container de cards não encontrado: ${String(target)}`);

  const team = options.team && typeof options.team === "object" ? options.team : null;
  const initialCards = Array.isArray(options.cards) ? options.cards : team ? teamRosterToCards(team) : DEFAULT_CARDS;
  let cards = initialCards.filter(card => card && typeof card.name === "string" && card.name.trim());
  const teamName = team?.shortName || team?.name || "";
  const autoScopeNote = Boolean(team || (cards.length && cards.every(card => card.readOnly)));
  const scopeNote = options.scopeNote || (autoScopeNote
    ? "Dados de participantes da temporada; não representam convocação oficial nem escalação confirmada da rodada."
    : "");
  const shellOptions = {
    ...options,
    title: options.title || (teamName ? `Participantes — ${teamName}` : "Elenco"),
    subtitle: options.subtitle || (team ? [team.leagueLabel, team.season ? `Temporada ${team.season}` : "registros da temporada"].filter(Boolean).join(" · ") : "Dados recebidos do estado do jogo."),
    scopeNote,
    hideBudget: options.hideBudget ?? Boolean(team),
    ratingLabel: options.ratingLabel || (team ? "AVALIAÇÃO" : undefined),
    seasonLabel: options.seasonLabel || (team ? team.leagueLabel || "TEMPORADA" : undefined),
    summaryText: options.summaryText || (team ? `${cards.length} registros` : undefined),
  };
  const favorites = new Set(loadSavedFavorites());
  let activeFilter = "all";
  let searchTerm = String(options.search ?? "");
  let toastTimer;
  root.innerHTML = renderShell(shellOptions);

  const grid = root.querySelector("[data-grid]");
  const search = root.querySelector("[data-search]");
  search.value = searchTerm;
  const empty = root.querySelector("[data-empty]");
  const count = root.querySelector(".afc-count");
  const dialog = root.querySelector("[data-modal]");
  const modalContent = root.querySelector("[data-modal-content]");
  const toast = root.querySelector("[data-toast]");

  function paint() {
    const normalized = searchTerm.trim().toLocaleLowerCase("pt-BR");
    const visible = cards.filter(card => {
      const matchesFilter = activeFilter === "all" || card.kind === activeFilter;
      const availability = card.availability && typeof card.availability === "object" ? card.availability : {};
      const availabilityType = availability.type || (card.readOnly ? "unknown" : card.kind === "player" ? "available" : "");
      const availabilityLabel = { available: "disponível para jogar", injured: "lesionado lesão", suspended: "suspenso por acúmulo de amarelos cartões em partidas distintas suspensão", unknown: "situação não informada" }[availabilityType] || "";
      const haystack = [card.name, card.role, card.club, card.status, availabilityLabel, availabilityType, availability.matchesRemaining, availability.nextMatch, ...(card.traits || [])].join(" ").toLocaleLowerCase("pt-BR");
      return matchesFilter && (!normalized || haystack.includes(normalized));
    });
    grid.innerHTML = visible.map(card => renderCard(card, favorites)).join("");
    root.querySelectorAll(".afc-portrait__photo, .afc-crest-image").forEach(image => {
      const hideIfBroken = () => {
        const fallback = image.parentElement?.querySelector("[data-crest-fallback]");
        image.remove();
        if (fallback) fallback.hidden = false;
      };
      image.addEventListener("error", hideIfBroken, { once: true });
      if (image.complete && image.naturalWidth === 0) hideIfBroken();
    });
    grid.hidden = visible.length === 0;
    empty.hidden = visible.length !== 0;
    count.textContent = `${visible.length} ${visible.length === 1 ? "card exibido" : "cards exibidos"}`;
    root.querySelectorAll("[data-filter]").forEach(button => {
      const filter = button.dataset.filter;
      const total = filter === "all" ? cards.length : cards.filter(card => card.kind === filter).length;
      const bubble = button.querySelector("[data-tab-count]");
      if (bubble) bubble.textContent = total ? ` ${total}` : "";
      button.classList.toggle("is-active", filter === activeFilter);
      button.setAttribute("aria-pressed", String(filter === activeFilter));
    });
    root.querySelector('[data-summary="squad"]').textContent = String(cards.filter(card => card.kind === "player").length).padStart(2, "0");
    const ratings = cards.filter(card => card.kind === "player" && card.rating !== null && card.rating !== undefined && card.rating !== "" && Number.isFinite(Number(card.rating))).map(card => Number(card.rating));
    root.querySelector('[data-summary="rating"]').textContent = ratings.length ? String(Math.round(ratings.reduce((sum, value) => sum + value, 0) / ratings.length)) : "—";
    root.querySelector('[data-summary="favorites"]').textContent = String(favorites.size).padStart(2, "0");
  }

  function notifyAction(action, card) {
    root.dispatchEvent(new CustomEvent("footballcard:action", { bubbles: true, detail: { action, card } }));
    if (typeof options.onAction === "function") options.onAction({ action, card });
    const messages = {
      "open-profile": `Ficha de ${card.name} pronta para conectar ao jogo.`,
      "open-staff": `Perfil de ${card.name} pronto para conectar ao jogo.`,
      "prepare-match": `Preparação de ${card.name} pronta para conectar ao jogo.`,
      "review-transfer": `Proposta de ${card.name} pronta para conectar ao jogo.`
    };
    toast.textContent = messages[action] || `${card.name}: ação selecionada.`;
    toast.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 2600);
  }

  function openDetails(card) {
    const metrics = (card.stats || []).map(stat => `<div class="afc-detail-stat"><b>${escapeHTML(stat.value)}</b><span>${escapeHTML(stat.label)}</span></div>`).join("");
    const photoSource = safeHttpsUrl(card.photoSource);
    const photoCredit = hasReusablePortrait(card) ? `<p class="afc-modal__credit">Foto: ${escapeHTML(card.photoCredit)} · Licença: ${escapeHTML(card.photoLicense)} · <a href="${escapeHTML(photoSource)}" target="_blank" rel="noopener noreferrer">fonte</a></p>` : "";
    const action = card.readOnly ? "" : `<button class="afc-modal__action" type="button" data-action="${ACTION_NAMES[card.kind] || "open-profile"}" data-id="${escapeHTML(card.id)}">${escapeHTML(ACTION_LABELS[card.kind] || "Abrir")} <span>↗</span></button>`;
    const dialogTitleId = `afc-modal-title-${Math.random().toString(36).slice(2, 10)}`;
    modalContent.innerHTML = `<span class="afc-kicker"><i></i> ${escapeHTML(KIND_LABELS[card.kind] || "Card")}</span><h2 id="${dialogTitleId}">${escapeHTML(card.name || "Detalhes")}</h2><p class="afc-modal__role">${escapeHTML(card.role || "")}${card.club ? ` · ${escapeHTML(card.club)}` : ""}</p><p class="afc-modal__description">${escapeHTML(card.detail || "Mais informações deste card serão conectadas ao jogo.")}</p><div class="afc-detail-stats">${metrics}</div>${photoCredit}${action}`;
    dialog.setAttribute("aria-labelledby", dialogTitleId);
    dialog.showModal();
  }

  function onClick(event) {
    const filterButton = event.target.closest("[data-filter]");
    if (filterButton && root.contains(filterButton)) {
      activeFilter = filterButton.dataset.filter;
      paint();
      return;
    }
    const actionButton = event.target.closest("[data-action]");
    if (actionButton && root.contains(actionButton)) {
      const card = cards.find(item => String(item.id) === actionButton.dataset.id);
      if (!card) return;
      if (actionButton.dataset.action === "favorite") {
        const id = String(card.id);
        favorites.has(id) ? favorites.delete(id) : favorites.add(id);
        persistFavorites(favorites);
        paint();
      } else {
        if (dialog.open) dialog.close();
        notifyAction(actionButton.dataset.action, card);
      }
      return;
    }
    const cardElement = event.target.closest("[data-card-id]");
    if (cardElement && root.contains(cardElement)) {
      const card = cards.find(item => String(item.id) === cardElement.dataset.cardId);
      if (card) openDetails(card);
    }
  }

  function onKeydown(event) {
    const card = event.target.closest?.("[data-card-id]");
    if (event.target.closest?.("button, a, input, select, textarea, [contenteditable='true']")) return;
    if (card && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      const item = cards.find(value => String(value.id) === card.dataset.cardId);
      if (item) openDetails(item);
    }
  }

  function onInput() {
    searchTerm = search.value;
    paint();
    root.dispatchEvent(new CustomEvent("footballcard:search", { bubbles: true, detail: { search: searchTerm } }));
  }

  function onPointerMove(event) {
    const card = event.target.closest?.(".afc-card");
    if (!card) return;
    const rect = card.getBoundingClientRect();
    card.style.setProperty("--pointer-x", `${event.clientX - rect.left}px`);
    card.style.setProperty("--pointer-y", `${event.clientY - rect.top}px`);
  }

  root.addEventListener("click", onClick);
  root.addEventListener("keydown", onKeydown);
  root.addEventListener("input", onInput);
  root.addEventListener("pointermove", onPointerMove);
  paint();

  return {
    setCards(nextCards) {
      if (!Array.isArray(nextCards)) throw new TypeError("setCards espera um array de cards.");
      cards = nextCards.filter(card => card && typeof card.name === "string" && card.name.trim());
      paint();
    },
    getCards() { return [...cards]; },
    destroy() {
      clearTimeout(toastTimer);
      root.removeEventListener("click", onClick);
      root.removeEventListener("keydown", onKeydown);
      root.removeEventListener("input", onInput);
      root.removeEventListener("pointermove", onPointerMove);
      if (dialog.open) dialog.close();
      root.innerHTML = "";
    }
  };
}

export { DEFAULT_CARDS };
