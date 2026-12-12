const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const clamp = (value, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min));
const idOf = value => String(value ?? "");
const safeImageUrl = value => {
  const url = String(value ?? "").trim();
  return /^(https:\/\/|\/|\.\/)/i.test(url) && !/[\s"'<>]/.test(url) ? url : "";
};
const availabilityTypes = new Set(["available", "injured", "suspended", "unknown"]);

function normalizeAvailability(value) {
  const input = value && typeof value === "object" ? value : { type: "unknown" };
  const type = availabilityTypes.has(input.type) ? input.type : "unknown";
  const remaining = input.matchesRemaining;
  return {
    type,
    matchesRemaining: remaining !== undefined && remaining !== null && Number.isInteger(Number(remaining)) && Number(remaining) >= 0 ? Number(remaining) : null,
    nextMatch: String(input.nextMatch || "")
  };
}

const isGoalkeeper = player => [player?.position, player?.role].some(value => ["G", "GK", "GOL", "GOLEIRO", "GOALKEEPER"].includes(String(value || "").trim().toUpperCase()));

function normalizePlayer(player, team, index) {
  const rawPosition = player.position;
  const coords = player.coordinates && typeof player.coordinates === "object" ? player.coordinates : rawPosition && typeof rawPosition === "object" ? rawPosition : {};
  const onField = player.onField ?? player.isOnField ?? player.starter ?? false;
  const onBench = player.onBench ?? player.isBench ?? (player.matchdayRole === "bench");
  const sourceDiscipline = player.discipline && typeof player.discipline === "object" ? player.discipline : {};
  return {
    ...player,
    id: idOf(player.id || `player-${team}-${index + 1}`), team, teamId: idOf(player.teamId || ""),
    name: String(player.name || "Jogador"), number: String(player.number ?? player.shirtNumber ?? index + 1),
    role: String(player.role || player.positionName || (typeof rawPosition === "string" ? rawPosition : "Atleta")),
    x: clamp(player.x ?? coords.x ?? (team === "home" ? 24 : 76), 4, 96),
    y: clamp(player.y ?? coords.y ?? (12 + (index % 11) * 7.6), 6, 94),
    onField: Boolean(onField), onBench: Boolean(onBench), availability: normalizeAvailability(player.availability),
    discipline: {
      ...sourceDiscipline,
      yellowCardsThisMatch: clamp(player.yellowCardsThisMatch ?? sourceDiscipline.yellowCardsThisMatch ?? 0, 0, 2),
      sentOff: Boolean(player.redCard ?? sourceDiscipline.sentOff)
    }
  };
}

function normalizeState(input = {}) {
  const teams = input.teams && typeof input.teams === "object" ? input.teams : {};
  const isContractState = Boolean(teams.home || teams.away || input.score);
  const source = isContractState ? {
    phase: input.phase, minute: input.minute, addedMinutes: input.stoppageMinute,
    homeScore: input.score?.home, awayScore: input.score?.away,
    homeName: teams.home?.name, awayName: teams.away?.name,
    homeShort: teams.home?.short || teams.home?.abbreviation,
    awayShort: teams.away?.short || teams.away?.abbreviation,
    homeCrestUrl: teams.home?.crestUrl || teams.home?.logoUrl || input.homeCrestUrl,
    awayCrestUrl: teams.away?.crestUrl || teams.away?.logoUrl || input.awayCrestUrl,
    round: input.round, status: input.phase, paused: input.isPaused,
    finished: input.phase === "full-time", speed: input.speed,
    nextMatch: input.nextMatch, maxSubstitutions: input.maxSubstitutions, substitutionsUsed: input.substitutionsUsed,
    formation: input.formation, style: input.style,
    homeTeamId: teams.home?.id, awayTeamId: teams.away?.id,
    pauseReason: input.pauseReason, venue: input.match?.venue ?? input.venue
  } : (input.match && typeof input.match === "object" ? input.match : {});
  const match = {
    ...source,
    minute: clamp(source.minute ?? 0, 0, 120),
    addedMinutes: clamp(source.addedMinutes ?? source.stoppageMinute ?? 0, 0, 30),
    minuteLabel: String(source.minuteLabel || ""),
    homeScore: clamp(source.homeScore ?? source.home ?? 0, 0, 99),
    awayScore: clamp(source.awayScore ?? source.away ?? 0, 0, 99),
    homeName: String(source.homeName || "Atlético Aurora"), awayName: String(source.awayName || source.opponent || "Adversário"),
    homeShort: String(source.homeShort || "AUR"), awayShort: String(source.awayShort || "ADV"),
    homeCrestUrl: safeImageUrl(source.homeCrestUrl || source.homeLogoUrl || ""),
    awayCrestUrl: safeImageUrl(source.awayCrestUrl || source.awayLogoUrl || ""),
    homeTeamId: idOf(source.homeTeamId || teams.home?.id || "home"),
    awayTeamId: idOf(source.awayTeamId || teams.away?.id || "away"),
    round: source.round ?? "09", phase: String(source.phase || source.status || "first-half"),
    status: String(source.status || source.phase || "live"),
    paused: Boolean(source.paused || source.isPaused || source.halftimePending || source.phase === "halftime" || source.phase === "full-time"),
    finished: Boolean(source.finished || source.phase === "full-time" || source.status === "finished"),
    speed: Number(source.speed) === 2 ? 2 : 1,
    nextMatch: String(source.nextMatch || "próxima rodada"),
    maxSubstitutions: clamp(source.maxSubstitutions ?? 5, 0, 15),
    substitutionsUsed: source.substitutionsUsed === undefined || source.substitutionsUsed === null ? null : clamp(source.substitutionsUsed, 0, 15),
    formation: String(source.formation || "4-3-3"), style: String(source.style || "POSSE DE BOLA"),
    pauseReason: String(source.pauseReason || ""),
    venue: String(typeof source.venue === "object" ? source.venue?.name || source.venue?.title || "" : source.venue || "").trim()
  };
  const rawPlayers = isContractState
    ? [...(Array.isArray(teams.home?.players) ? teams.home.players.map(player => ({ ...player, team: player.team || "home", teamId: player.teamId || teams.home.id })) : []),
       ...(Array.isArray(teams.away?.players) ? teams.away.players.map(player => ({ ...player, team: player.team || "away", teamId: player.teamId || teams.away.id })) : [])]
    : Array.isArray(input.players) ? input.players : [];
  let homeIndex = 0, awayIndex = 0;
  const players = rawPlayers.map(player => {
    const team = player.team === "away" || (!player.team && player.teamId && idOf(player.teamId) === match.awayTeamId) ? "away" : "home";
    const index = team === "home" ? homeIndex++ : awayIndex++;
    return normalizePlayer(player, team, index);
  });
  const teamNames = new Map([[match.homeTeamId, match.homeName], [match.awayTeamId, match.awayName]]);
  const events = (Array.isArray(input.events) ? input.events : []).map((event, index) => {
    const author = players.find(player => player.id === idOf(event.playerId));
    const assist = players.find(player => player.id === idOf(event.assistPlayerId));
    return {
      ...event,
      id: idOf(event.id || `event-${index + 1}`), minute: clamp(event.minute ?? 0, 0, 120),
      addedMinutes: clamp(event.stoppageMinute ?? event.addedMinutes ?? 0, 0, 30),
      type: String(event.type || "commentary"), playerId: idOf(event.playerId || ""),
      author: event.author || author?.name || "", assistName: event.assist || event.assistName || assist?.name || "",
      team: event.team || (idOf(event.teamId) === match.awayTeamId ? "away" : "home"),
      teamName: teamNames.get(idOf(event.teamId)) || "", text: String(event.description || event.text || "Evento da partida")
    };
  });
  return { ...input, match, players, events, ball: { x: clamp(input.ball?.x ?? 50, 4, 96), y: clamp(input.ball?.y ?? 50, 6, 94), ownerId: idOf(input.ball?.ownerId || "") } };
}

function minuteLabel(match, minute = match.minute, addedMinutes = match.addedMinutes) {
  if (match.minuteLabel) return match.minuteLabel;
  return addedMinutes > 0 ? `${minute}+${addedMinutes}′` : `${minute}′`;
}

function matchProgress(match) {
  return Math.round(clamp((Number(match.minute) + Number(match.addedMinutes || 0)) / 90, 0, 1) * 1000) / 10;
}

function eventPresentation(event, player) {
  const type = String(event.type || "").toLowerCase();
  if (["second-yellow-red", "second_yellow_red", "red-card-second-yellow", "red_card_second_yellow", "second-yellow"].includes(type) || (["red-card", "red_card", "red"].includes(type) && Number(player?.discipline.yellowCardsThisMatch) >= 2)) return { label: "EXPULSO · 2º AMARELO NESTA PARTIDA", icon: "2A", tone: "red", detail: "Vermelho agora · expulso desta partida" };
  if (["suspension-next-match", "suspension_next_match", "accumulated-suspension", "suspension"].includes(type)) return { label: "SUSPENSO · PRÓXIMO JOGO", icon: "S", tone: "suspension", detail: "Acúmulo em partidas diferentes · cumpre na próxima" };
  if (["yellow-card", "yellow_card", "yellow", "booking"].includes(type)) return { label: "CARTÃO AMARELO · NESTA PARTIDA", icon: "A", tone: "yellow", detail: "Advertência nesta partida" };
  if (["red-card", "red_card", "red"].includes(type)) return { label: "CARTÃO VERMELHO · NESTA PARTIDA", icon: "V", tone: "red", detail: "Expulso nesta partida" };
  if (["goal", "own-goal"].includes(type)) return { label: type === "own-goal" ? "GOL CONTRA" : "GOL", icon: "GOL", tone: "goal", detail: "A rede balançou" };
  if (["kickoff", "kick-off"].includes(type)) return { label: "APITO INICIAL", icon: "I", tone: "whistle", detail: "A partida começou" };
  if (["halftime", "half-time", "half_time"].includes(type)) return { label: "APITO DO INTERVALO", icon: "HT", tone: "whistle", detail: "Intervalo da partida" };
  if (["full-time", "full_time", "final-whistle", "final_whistle", "match-end", "match_end", "whistle", "apito"].includes(type)) return { label: "APITO FINAL", icon: "FIM", tone: "whistle", detail: "Fim de jogo" };
  if (["corner", "corner-kick", "corner_kick", "escanteio"].includes(type)) return { label: "ESCANTEIO", icon: "↗", tone: "corner", detail: "Bola parada" };
  if (type === "substitution") return { label: "SUBSTITUIÇÃO", icon: "↔", tone: "sub", detail: "Troca confirmada" };
  if (["injury", "injured"].includes(type)) return { label: "ATENDIMENTO MÉDICO", icon: "+", tone: "injury", detail: "Situação clínica" };
  return { label: "LANCE", icon: "•", tone: "neutral", detail: "" };
}

function eventPulseTone(event) {
  const type = String(event?.type || "").toLowerCase().replace(/_/g, "-");
  if (["goal", "own-goal"].includes(type)) return "goal";
  if (["yellow-card", "yellow", "booking"].includes(type)) return "yellow";
  if (["red-card", "red", "second-yellow-red", "red-card-second-yellow", "second-yellow"].includes(type)) return "red";
  if (["kickoff", "kick-off", "halftime", "half-time", "full-time", "final-whistle", "match-end", "whistle", "apito"].includes(type)) return "whistle";
  return "";
}

function renderPitch(state, positions, focusId) {
  const pitchId = `lmr-grass-${Math.random().toString(36).slice(2, 8)}`;
  const glowId = `${pitchId}-glow`;
  const tokens = state.players.filter(player => player.onField && !player.discipline.sentOff).map(player => {
    const point = positions.get(player.id) || { x: player.x * 10, y: player.y * 5.6 };
    const home = player.team === "home", selected = player.id === focusId || player.id === state.ball.ownerId;
    const yellow = Number(player.discipline.yellowCardsThisMatch || 0) > 0;
    const sideLabel = home ? state.match.homeName : state.match.awayName;
    return `<g class="lmr-token ${home ? "is-home" : "is-away"} ${selected ? "is-selected" : ""}" data-player-token="${escapeHTML(player.id)}" transform="translate(${point.x} ${point.y})" role="button" tabindex="0" aria-label="${escapeHTML(player.name)}, camisa ${escapeHTML(player.number)}, ${escapeHTML(sideLabel)}${yellow ? ", cartão amarelo" : ""}"><title>${escapeHTML(player.name)} · ${escapeHTML(player.role)} · camisa ${escapeHTML(player.number)}</title><circle class="lmr-token__halo" r="20"></circle><circle class="lmr-token__body" r="14"></circle><text class="lmr-token__number" text-anchor="middle" y="4">${escapeHTML(player.number)}</text>${yellow ? `<rect class="lmr-token__card lmr-token__card--yellow" x="10" y="-19" width="8" height="12" rx="1.5"></rect>` : ""}</g>`;
  }).join("");
  const ball = positions.get("__ball") || { x: state.ball.x * 10, y: state.ball.y * 5.6 };
  return `<svg class="lmr-pitch" viewBox="0 0 1000 560" preserveAspectRatio="none" role="img" aria-label="Radar tático da partida; toque em um número para ver o atleta"><defs><linearGradient id="${pitchId}" x1="0" x2="1"><stop offset="0" stop-color="#0b5239"/><stop offset=".52" stop-color="#0c6542"/><stop offset="1" stop-color="#0a5039"/></linearGradient><radialGradient id="${glowId}" cx="50%" cy="50%" r="60%"><stop offset="0" stop-color="#b6f875" stop-opacity=".12"/><stop offset="1" stop-color="#b6f875" stop-opacity="0"/></radialGradient></defs><rect x="0" y="0" width="1000" height="560" rx="16" fill="url(#${pitchId})"/><g class="lmr-grass-stripes">${[0,1,2,3,4,5,6,7,8,9].map(i => `<rect x="${i * 100}" y="0" width="50" height="560" fill="${i % 2 ? "#fff" : "#000"}" opacity="${i % 2 ? ".035" : ".05"}"/>`).join("")}</g><rect x="0" y="0" width="1000" height="560" rx="16" fill="url(#${glowId})"/><g class="lmr-field-lines"><rect x="22" y="22" width="956" height="516" rx="3"/><line x1="500" y1="22" x2="500" y2="538"/><circle cx="500" cy="280" r="82"/><circle class="lmr-center-dot" cx="500" cy="280" r="3"/><rect x="22" y="164" width="133" height="232"/><rect x="22" y="213" width="55" height="134"/><path d="M155 225 A55 55 0 0 1 155 335"/><rect x="845" y="164" width="133" height="232"/><rect x="923" y="213" width="55" height="134"/><path d="M845 225 A55 55 0 0 0 845 335"/><circle cx="106" cy="280" r="3"/><circle cx="894" cy="280" r="3"/><path d="M22 228h-13v104h13M978 228h13v104h-13"/></g><g class="lmr-player-layer">${tokens}</g><g class="lmr-ball" data-ball transform="translate(${ball.x} ${ball.y})"><circle class="lmr-ball__glow" r="13"/><circle class="lmr-ball__body" r="6"/><path d="m-2 -2 4 0 2 3-2 3h-4l-2-3z"/></g></svg>`;
}

function playerAvailabilityLabel(player, nextMatch) {
  const availability = player.availability;
  if (availability.type === "injured") return availability.matchesRemaining === null ? "Lesionado" : `Lesionado · volta em ${availability.matchesRemaining} ${availability.matchesRemaining === 1 ? "jogo" : "jogos"}`;
  if (availability.type === "suspended") return `Suspenso · perde ${availability.nextMatch || nextMatch}`;
  if (availability.type === "unknown") return "Situação não informada";
  return "Disponível";
}

function collectDiscipline(state) {
  const entries = [];
  state.events.forEach(event => {
    const player = state.players.find(item => item.id === idOf(event.playerId));
    const presentation = eventPresentation(event, player);
    if (["yellow", "red", "suspension"].includes(presentation.tone)) entries.push({ ...event, presentation, playerName: event.author || player?.name || "Jogador", team: event.team || player?.team || "home" });
  });
  state.players.filter(player => player.onField || player.onBench).forEach(player => {
    const yellow = Number(player.discipline.yellowCardsThisMatch || 0) > 0;
    const redEvent = entries.some(item => item.playerId === player.id && item.presentation.tone === "red");
    if (yellow && !entries.some(item => item.playerId === player.id && item.presentation.tone === "yellow") && !redEvent) entries.push({ id: `yellow-${player.id}`, type: "yellow-card", minute: state.match.minute, playerId: player.id, playerName: player.name, team: player.team, presentation: eventPresentation({ type: "yellow-card" }) });
    const suspension = entries.some(item => item.playerId === player.id && item.presentation.tone === "suspension");
    if ((player.availability.type === "suspended" || player.discipline.suspendedNextMatch) && !suspension) entries.push({ id: `suspension-${player.id}`, type: "suspension-next-match", minute: state.match.minute, playerId: player.id, playerName: player.name, team: player.team, text: `${player.name} cumpre suspensão em ${player.availability.nextMatch || state.match.nextMatch}.`, presentation: eventPresentation({ type: "suspension-next-match" }) });
  });
  return entries.slice(-6).reverse();
}

function eventMarkup(event, state, pulse = null) {
  const player = state.players.find(item => item.id === idOf(event.playerId));
  const presentation = eventPresentation(event, player);
  const name = event.author || player?.name || event.teamName || (event.team === "away" ? state.match.awayName : state.match.homeName);
  const clock = minuteLabel(state.match, event.minute, event.addedMinutes);
  const assist = event.assistName || "";
  let note = event.text || presentation.detail;
  if (presentation.tone === "red" && presentation.label.includes("2º AMARELO")) note = event.text || "Expulsão nesta partida após o segundo amarelo.";
  if (presentation.tone === "suspension") note = event.text || `Acúmulo em partidas distintas; perde ${player?.availability.nextMatch || state.match.nextMatch}.`;
  if (presentation.tone === "goal" && assist) note = `${note} · Assistência: ${assist}`;
  const pulsing = pulse?.id === event.id ? "is-pulsing" : "";
  return `<article class="lmr-event-card lmr-event-card--${presentation.tone} ${pulsing}"><div class="lmr-event-card__icon">${escapeHTML(presentation.icon)}</div><div class="lmr-event-card__copy"><div class="lmr-event-card__top"><b>${escapeHTML(presentation.label)}</b><time>${escapeHTML(clock)}</time></div><strong>${escapeHTML(name)}</strong><span>${escapeHTML(note)}</span>${assist && presentation.tone === "goal" ? `<small>ASSISTÊNCIA · ${escapeHTML(assist)}</small>` : ""}</div></article>`;
}

function getSubstitutionStatus(state, hasCallback, userTeamSide) {
  const userTeamId = userTeamSide === "away" ? state.match.awayTeamId : state.match.homeTeamId;
  const eventCount = state.events.filter(event => event.type === "substitution" && (event.team === userTeamSide || idOf(event.teamId) === userTeamId)).length;
  const used = state.match.substitutionsUsed ?? eventCount;
  const max = state.match.maxSubstitutions;
  const hasOutgoing = state.players.some(player => player.team === userTeamSide && player.onField && !player.discipline.sentOff);
  const hasBench = state.players.some(player => player.team === userTeamSide && player.onBench && !player.discipline.sentOff && player.availability.type === "available");
  let notice = "";
  if (!state.match.finished && max <= 0) notice = "Trocas reais indisponíveis: o jogo ainda não enviou limite e banco desta partida.";
  else if (!state.match.finished && used >= max) notice = "Limite de substituições desta partida atingido.";
  else if (!state.match.finished && !hasCallback) notice = "Trocas reais aguardam o callback do jogo.";
  else if (!state.match.finished && (!hasOutgoing || !hasBench)) notice = "Sem banco elegível desta partida; o elenco anual não conta como banco.";
  else if (!state.match.finished && state.match.phase === "halftime") notice = "Intervalo: as trocas aguardam o fluxo do jogo.";
  return { used, max, notice, canSubstitute: !state.match.finished && state.match.phase !== "halftime" && used < max && hasCallback && hasOutgoing && hasBench };
}

function renderTeamMark(crestUrl, short, side, name) {
  const src = safeImageUrl(crestUrl);
  return `<span class="lmr-crest lmr-crest--${side}" aria-label="Escudo de ${escapeHTML(name)}">${src ? `<img src="${escapeHTML(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : escapeHTML(String(short || "—").slice(0, 3).toUpperCase())}</span>`;
}

function rosterStatus(player) {
  if (player.discipline.sentOff) return "EXPULSO";
  if (player.onField) return "EM CAMPO";
  if (player.availability.type === "injured") return "LESIONADO";
  if (player.availability.type === "suspended") return "SUSPENSO";
  if (player.onBench) return "BANCO";
  return "FORA";
}

function rosterRow(player, focusId) {
  const status = rosterStatus(player);
  const style = player.onField ? "is-field" : player.onBench && status === "BANCO" ? "is-bench" : "is-out";
  const side = player.team === "away" ? "is-away" : "";
  const selected = player.id === focusId ? "is-focused" : "";
  return `<button type="button" class="lmr-roster-player ${style} ${side} ${selected}" data-focus-player="${escapeHTML(player.id)}" title="${escapeHTML(player.name)} · ${escapeHTML(player.role)} · ${status}" aria-label="${escapeHTML(player.name)}, camisa ${escapeHTML(player.number)}, ${escapeHTML(player.role)}, ${status}"><span class="lmr-roster-player__number">${escapeHTML(player.number)}</span><span><b>${escapeHTML(player.name)}</b><small>${escapeHTML(player.role)} · ${status}</small></span><span class="lmr-roster-player__status">${player.discipline.yellowCardsThisMatch ? "●" : ""}</span></button>`;
}

function renderRosterTeam(state, side, focusId) {
  const away = side === "away";
  const teamName = away ? state.match.awayName : state.match.homeName;
  const short = away ? state.match.awayShort : state.match.homeShort;
  const crest = away ? state.match.awayCrestUrl : state.match.homeCrestUrl;
  const players = state.players.filter(player => player.team === side);
  const active = players.filter(player => player.onField && !player.discipline.sentOff);
  const bench = players.filter(player => player.onBench && !player.onField && !player.discipline.sentOff && player.availability.type === "available");
  const unavailable = players.filter(player => !active.includes(player) && !bench.includes(player));
  const groupMarkup = (label, list) => list.length ? `<section class="lmr-roster-group"><div class="lmr-roster-group__title"><span>${label}</span><small>${list.length}</small></div>${list.map(player => rosterRow(player, focusId)).join("")}</section>` : "";
  return `<article class="lmr-roster-team"><header class="lmr-roster-team-head">${renderTeamMark(crest, short, away ? "away" : "home", teamName)}<div><small>${away ? "VISITANTE" : "MANDANTE"} · ${escapeHTML(short)}</small><strong>${escapeHTML(teamName)}</strong></div><span>${players.length}</span></header><div class="lmr-roster-list" data-roster-side="${side}" aria-label="Escalação de ${escapeHTML(teamName)}">${players.length ? `${groupMarkup("TITULARES · EM CAMPO", active)}${groupMarkup("RESERVAS · BANCO", bench)}${groupMarkup("INDISPONÍVEIS / FORA", unavailable)}` : `<div class="lmr-roster-empty">—</div>`}</div></article>`;
}

function renderRosterPanel(state, focusId) {
  return `<div class="lmr-roster-teams">${renderRosterTeam(state, "home", focusId)}${renderRosterTeam(state, "away", focusId)}</div>`;
}

function renderShell(state, positions, focusId, paused, userTeamSide = "home", subStatus = { used: 0, max: 0, notice: "", canSubstitute: false }, rosterOpen = false, pulse = null) {
  const focus = state.players.find(player => player.id === focusId) || state.players.find(player => player.id === state.ball.ownerId && player.onField && !player.discipline.sentOff) || state.players.find(player => player.onField && !player.discipline.sentOff);
  const events = [...state.events].sort((a, b) => b.minute - a.minute || b.addedMinutes - a.addedMinutes).slice(0, 4);
  const discipline = collectDiscipline(state);
  const label = state.match.finished ? "FIM DE JOGO" : state.match.phase === "halftime" ? "INTERVALO" : paused ? "PAUSADO" : "AO VIVO";
  const period = state.match.phase === "second-half" ? "2º TEMPO" : state.match.phase === "first-half" ? "1º TEMPO" : label;
  const clock = minuteLabel(state.match);
  const clockProgress = matchProgress(state.match);
  const homeAttacksRight = userTeamSide !== "away";
  const eventView = `<div class="lmr-events-view" role="tabpanel" aria-label="Lances recentes"><div class="lmr-event-feed" aria-live="polite">${events.length ? events.map(event => eventMarkup(event, state, pulse)).join("") : `<div class="lmr-empty-events"><span>◉</span><b>O jogo começou</b><small>Os principais lances aparecem aqui.</small></div>`}</div><section class="lmr-discipline-block"><div class="lmr-discipline-heading"><span>DISCIPLINA</span><small>${discipline.length} registro${discipline.length === 1 ? "" : "s"}</small></div><div class="lmr-discipline-list">${discipline.length ? discipline.slice(0, 1).map(entry => `<button type="button" class="lmr-discipline-card lmr-discipline-card--${entry.presentation.tone}" data-focus-player="${escapeHTML(entry.playerId || "")}" aria-label="${escapeHTML(entry.presentation.label)}: ${escapeHTML(entry.playerName)}"><span class="lmr-discipline-mark">${escapeHTML(entry.presentation.icon)}</span><span><b>${escapeHTML(entry.presentation.label)}</b><small>${escapeHTML(entry.playerName)} · ${entry.presentation.tone === "suspension" ? "PRÓXIMA PARTIDA" : escapeHTML(minuteLabel(state.match, entry.minute, entry.addedMinutes))}</small></span><i>›</i></button>`).join("") : `<div class="lmr-discipline-empty">Sem cartões registrados</div>`}</div></section></div>`;
  const squadCount = state.players.length;
  return `<section class="lmr-shell" aria-label="Partida ao vivo"><header class="lmr-scorebar ${pulse ? "is-pulsing" : ""}"><div class="lmr-match-meta"><span class="lmr-live-pill ${state.match.finished ? "is-finished" : paused ? "is-paused" : ""}"><i></i>${label}</span><span class="lmr-competition">BRASILEIRÃO <i>·</i> RODADA ${escapeHTML(state.match.round)}</span></div><div class="lmr-scoreline"><div class="lmr-team lmr-team--home">${renderTeamMark(state.match.homeCrestUrl, state.match.homeShort, "home", state.match.homeName)}<b>${escapeHTML(state.match.homeName)}</b></div><div class="lmr-score"><strong data-score-home>${escapeHTML(state.match.homeScore)}</strong><span>:</span><strong data-score-away>${escapeHTML(state.match.awayScore)}</strong><small data-minute-label>${escapeHTML(clock)}</small></div><div class="lmr-team lmr-team--away"><b>${escapeHTML(state.match.awayName)}</b>${renderTeamMark(state.match.awayCrestUrl, state.match.awayShort, "away", state.match.awayName)}</div></div><div class="lmr-scorebar__right">${state.match.venue ? `<span class="lmr-stadium">⌖ ${escapeHTML(state.match.venue)}</span>` : ""}<span class="lmr-formation">${escapeHTML(state.match.formation)} <i>·</i> ${escapeHTML(state.match.style)}</span></div><span class="lmr-scorebar__timeline" aria-hidden="true"><i style="--lmr-clock-progress:${clockProgress}%"></i></span></header>
    <div class="lmr-match-layout"><div class="lmr-pitch-card"><div class="lmr-pitch-top"><span><i></i> RADAR TÁTICO</span></div><div class="lmr-pitch-wrap">${renderPitch(state, positions, focusId)}<span class="lmr-pitch-direction lmr-pitch-direction--home">ATAQUE <b>${homeAttacksRight ? "→" : "←"}</b></span><span class="lmr-pitch-direction lmr-pitch-direction--away"><b>${homeAttacksRight ? "←" : "→"}</b> ATAQUE</span></div><div class="lmr-pitch-legend"><span><i class="is-home"></i>${escapeHTML(state.match.homeShort)}</span><span><i class="is-away"></i>${escapeHTML(state.match.awayShort)}</span><span><i class="is-ball"></i>BOLA</span><span class="lmr-legend-live ${state.match.finished ? "is-finished" : paused ? "is-paused" : ""}"><i></i>${label} · <time data-minute-label>${escapeHTML(clock)}</time></span></div></div>
      <aside class="lmr-sidebar" aria-label="Painel de partida"><article class="lmr-player-card"><div class="lmr-player-card__aura"></div><div class="lmr-player-card__identity"><div class="lmr-player-card__number">${escapeHTML(focus?.number || "—")}</div><div><span>JOGADOR EM FOCO</span><strong>${escapeHTML(focus?.name || "—")}</strong>${focus?.role ? `<small>${escapeHTML(focus.role)}</small>` : ""}</div></div><div class="lmr-player-card__footer"><span>${escapeHTML(focus ? playerAvailabilityLabel(focus, state.match.nextMatch) : "—")}</span><div class="lmr-energy"><i style="--energy:${clamp(focus?.fitness ?? 82, 0, 100)}%"></i></div></div><span class="lmr-card-shine"></span></article>
        <div class="lmr-sidebar-switch" aria-label="Acesso rápido"><button type="button" data-sidebar-view="events" aria-pressed="true">Lances <em>${String(state.events.length).padStart(2, "0")}</em></button><button type="button" data-sidebar-view="squad" aria-haspopup="dialog" aria-expanded="${rosterOpen}">Escalação <em>${squadCount}</em></button></div><div class="lmr-sidebar-panel">${eventView}</div></aside></div>
    <footer class="lmr-transport"><div class="lmr-transport-status"><span class="lmr-status-dot ${paused && !state.match.finished ? "is-paused" : ""}"></span><span>${state.match.finished ? "APITO FINAL" : state.match.phase === "halftime" ? "INTERVALO" : paused ? "JOGO PAUSADO" : period} · ${escapeHTML(clock)}</span></div>${subStatus.notice ? `<span class="lmr-substitution-note" role="status" title="${escapeHTML(subStatus.notice)}">${escapeHTML(subStatus.notice)}</span>` : ""}<div class="lmr-transport-actions"><button type="button" class="lmr-button lmr-button--quiet" data-action="toggle-pause" ${state.match.finished ? "disabled" : ""}><span>${paused ? "▶" : "Ⅱ"}</span>${paused ? "Retomar" : "Pausar"}</button><button type="button" class="lmr-button lmr-button--quiet" data-action="toggle-speed" ${state.match.finished || paused ? "disabled" : ""}><span>◴</span> Velocidade <b>${state.match.speed}×</b></button><button type="button" class="lmr-button lmr-button--primary" data-action="substitute" aria-label="${subStatus.canSubstitute ? "Abrir substituições" : "Substituições indisponíveis"}" title="${escapeHTML(subStatus.notice || (subStatus.canSubstitute ? "Abrir substituições" : "Substituições indisponíveis"))}" ${subStatus.canSubstitute ? "" : "disabled"}><span>↔</span> Substituir <small>${subStatus.used}/${subStatus.max}</small></button></div></footer>
    <div class="lmr-modal-wrap" data-modal-wrap hidden><section class="lmr-sub-modal" role="dialog" aria-modal="true" aria-labelledby="lmr-sub-title"><header><div><span class="lmr-sidebar-kicker">GESTÃO DE JOGO · <span data-minute-label>${escapeHTML(clock)}</span></span><h2 id="lmr-sub-title">Preparar substituição</h2><p>A partida fica pausada enquanto você escolhe a troca.</p></div><button type="button" class="lmr-modal-close" data-action="close-sub" aria-label="Fechar">×</button></header><div class="lmr-sub-columns"><div><span class="lmr-sub-label">SAI DE CAMPO</span><div class="lmr-sub-options" data-sub-out></div></div><div class="lmr-sub-arrow">→</div><div><span class="lmr-sub-label">ENTRA EM CAMPO</span><div class="lmr-sub-options" data-sub-in></div></div></div><div class="lmr-sub-feedback" data-sub-feedback aria-live="polite">Escolha quem sai para ver opções compatíveis.</div><footer><button type="button" class="lmr-button lmr-button--quiet" data-action="close-sub">Cancelar</button><button type="button" class="lmr-button lmr-button--primary" data-action="confirm-sub" disabled>Confirmar troca <span>↗</span></button></footer></section></div><div class="lmr-roster-wrap" data-roster-wrap ${rosterOpen ? "" : "hidden"}><section class="lmr-roster-modal" role="dialog" aria-modal="true" aria-labelledby="lmr-roster-title"><header><div><span class="lmr-sidebar-kicker">ELENCOS DA PARTIDA</span><h2 id="lmr-roster-title">Titulares e reservas</h2><p>Toque em um atleta para ver seus detalhes; os titulares aparecem no campo.</p></div><button type="button" class="lmr-modal-close" data-action="close-roster" aria-label="Fechar escalação">×</button></header>${renderRosterPanel(state, focusId)}</section></div><div class="lmr-live-toast" data-toast role="status" aria-live="polite"></div></section>`;
}

export function mountLiveMatchRadar(target, options = {}) {
  const root = typeof target === "string" ? document.querySelector(target) : target;
  if (!root) throw new Error(`Container do radar não encontrado: ${String(target)}`);
  let state = normalizeState(options.matchState || options.state || {});
  const userTeamSide = options.userTeamSide === "away" ? "away" : "home";
  let localPaused = state.match.paused, modalOpen = false, selectedOutId = "", selectedInId = "", focusId = state.ball.ownerId;
  let rosterOpen = false, rosterScroll = { home: 0, away: 0 };
  let toastTimer = 0, animationTimer = 0, pulseTimer = 0, eventPulse = null;
  const positions = new Map();
  function resetPositions() {
    positions.clear();
    state.players.forEach(player => positions.set(player.id, { x: player.x * 10, y: player.y * 5.6 }));
    positions.set("__ball", { x: state.ball.x * 10, y: state.ball.y * 5.6 });
  }
  resetPositions();
  function getState() { return { ...state, match: { ...state.match }, players: state.players.map(player => ({ ...player, availability: { ...player.availability }, discipline: { ...player.discipline } })), events: state.events.map(event => ({ ...event })), ball: { ...state.ball } }; }
  function emit(name, detail = {}) {
    const payload = { ...detail, state: getState() };
    root.dispatchEvent(new CustomEvent(`lmr:${name}`, { bubbles: true, detail: payload }));
    const callback = options[`on${name[0].toUpperCase()}${name.slice(1)}`];
    if (typeof callback !== "function") return undefined;
    if (name === "pause") return callback(detail.reason || "manual");
    if (name === "resume") return callback();
    if (name === "speedChange") return callback(detail.speed);
    if (name === "substitution") return callback({ teamId: detail.teamId, playerOutId: detail.playerOutId, playerInId: detail.playerInId });
    return callback(payload);
  }
  function showToast(text) {
    const toast = root.querySelector("[data-toast]");
    if (!toast) return;
    toast.textContent = text; toast.classList.add("is-visible");
    window.clearTimeout(toastTimer); toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), 2400);
  }
  function scheduleAnimation() {
    window.clearInterval(animationTimer);
    animationTimer = window.setInterval(animateStep, state.match.speed === 2 ? 560 : 1050);
  }
  function playerOption(player, type, disabled = false) {
    const initials = player.name.split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
    const selected = type === "out" ? selectedOutId === player.id : selectedInId === player.id;
    return `<button type="button" class="lmr-sub-option ${selected ? "is-selected" : ""}" data-sub-${type}="${escapeHTML(player.id)}" ${disabled ? "disabled" : ""}><span class="lmr-sub-option__avatar">${escapeHTML(initials)}</span><span><b>${escapeHTML(player.name)}</b><small>${escapeHTML(player.role)} · ${escapeHTML(player.number)}</small></span><span class="lmr-sub-option__availability">${escapeHTML(playerAvailabilityLabel(player, state.match.nextMatch))}</span></button>`;
  }
  function paintSubstitutionOptions() {
    if (!modalOpen) return;
    const onField = state.players.filter(player => player.team === userTeamSide && player.onField && !player.discipline.sentOff);
    const onBench = state.players.filter(player => player.team === userTeamSide && player.onBench && !player.onField && !player.discipline.sentOff);
    const incoming = state.players.find(player => player.id === selectedInId && player.team === userTeamSide);
    const outgoing = state.players.find(player => player.id === selectedOutId && player.team === userTeamSide && player.onField && !player.discipline.sentOff);
    const goalkeeperMismatch = Boolean(outgoing && incoming && isGoalkeeper(outgoing) !== isGoalkeeper(incoming));
    const outBox = root.querySelector("[data-sub-out]"), inBox = root.querySelector("[data-sub-in]");
    if (outBox) outBox.innerHTML = onField.map(player => playerOption(player, "out")).join("") || `<span class="lmr-no-options">Nenhum atleta em campo.</span>`;
    if (inBox) inBox.innerHTML = onBench.map(player => playerOption(player, "in", player.availability.type !== "available" || !selectedOutId || Boolean(outgoing && isGoalkeeper(outgoing) !== isGoalkeeper(player)))).join("") || `<span class="lmr-no-options">Sem opções no banco.</span>`;
    const feedback = root.querySelector("[data-sub-feedback]");
    if (feedback) feedback.textContent = goalkeeperMismatch ? "Goleiros só podem ser substituídos por goleiros, para manter alguém no gol." : incoming && incoming.availability.type !== "available" ? playerAvailabilityLabel(incoming, state.match.nextMatch) : selectedOutId && selectedInId ? "Troca pronta para confirmar. Ao confirmar, a partida retoma." : outgoing && isGoalkeeper(outgoing) ? "Escolha outro goleiro para manter alguém no gol." : outgoing ? "Escolha um atleta de linha no banco." : "Escolha quem sai para ver opções compatíveis.";
    const confirm = root.querySelector('[data-action="confirm-sub"]');
    if (confirm) confirm.disabled = !(outgoing && incoming && !goalkeeperMismatch && incoming.team === userTeamSide && incoming.onBench && !incoming.onField && incoming.availability.type === "available" && getSubstitutionStatus(state, typeof options.onSubstitution === "function", userTeamSide).canSubstitute);
  }
  function paint() {
    const liveFeed = root.querySelector(".lmr-event-feed");
    const liveFeedScroll = liveFeed?.scrollTop || 0;
    const liveToast = root.querySelector("[data-toast]");
    root.querySelectorAll(".lmr-roster-list[data-roster-side]").forEach(list => { rosterScroll[list.dataset.rosterSide] = list.scrollTop; });
    root.innerHTML = renderShell(state, positions, focusId, localPaused, userTeamSide, getSubstitutionStatus(state, typeof options.onSubstitution === "function", userTeamSide), rosterOpen, eventPulse);
    const nextFeed = root.querySelector(".lmr-event-feed");
    if (liveFeed && nextFeed) {
      const feedMarkup = nextFeed.innerHTML;
      nextFeed.replaceWith(liveFeed);
      liveFeed.innerHTML = feedMarkup;
      liveFeed.scrollTop = liveFeedScroll;
    }
    const nextToast = root.querySelector("[data-toast]");
    if (liveToast && nextToast) nextToast.replaceWith(liveToast);
    const modal = root.querySelector("[data-modal-wrap]");
    if (modal && modalOpen) modal.hidden = false;
    root.querySelectorAll(".lmr-roster-list[data-roster-side]").forEach(list => { list.scrollTop = rosterScroll[list.dataset.rosterSide] || 0; });
    paintSubstitutionOptions();
  }
  function animateStep() {
    if (localPaused || state.match.finished || document.hidden) return;
    state.players.filter(player => player.onField && !player.discipline.sentOff).forEach(player => {
      const current = positions.get(player.id) || { x: player.x * 10, y: player.y * 5.6 };
      const jitter = player.id === state.ball.ownerId ? 17 : 7;
      const nextX = clamp(current.x + (Math.random() - .5) * jitter, player.team === "home" ? 60 : 515, player.team === "home" ? 485 : 940);
      const nextY = clamp(current.y + (Math.random() - .5) * 15, 50, 510);
      positions.set(player.id, { x: nextX, y: nextY });
      const token = root.querySelector(`[data-player-token="${CSS.escape(player.id)}"]`);
      if (token) token.setAttribute("transform", `translate(${nextX} ${nextY})`);
    });
    const ball = positions.get("__ball") || { x: state.ball.x * 10, y: state.ball.y * 5.6 };
    const owner = state.players.find(player => player.id === state.ball.ownerId && player.onField);
    const from = owner ? positions.get(owner.id) || ball : { x: clamp(ball.x + (Math.random() - .5) * 80, 60, 940), y: clamp(ball.y + (Math.random() - .5) * 54, 50, 510) };
    const target = { x: clamp(from.x + (Math.random() - .5) * 21, 40, 960), y: clamp(from.y + (Math.random() - .5) * 16, 36, 524) };
    positions.set("__ball", target);
    root.querySelector("[data-ball]")?.setAttribute("transform", `translate(${target.x} ${target.y})`);
  }
  function openSubstitution() {
    const status = getSubstitutionStatus(state, typeof options.onSubstitution === "function", userTeamSide);
    if (!status.canSubstitute) { if (status.notice) showToast(status.notice); return; }
    localPaused = true; modalOpen = true; selectedOutId = ""; selectedInId = "";
    paint(); emit("pause", { reason: "substitution" });
    root.querySelector('[data-sub-out] button')?.focus();
  }
  function closeSubstitution() {
    if (!modalOpen) return;
    modalOpen = false; selectedOutId = ""; selectedInId = ""; localPaused = true; paint();
  }
  function confirmSubstitution() {
    const outgoing = state.players.find(player => player.id === selectedOutId && player.team === userTeamSide && player.onField && !player.discipline.sentOff);
    const incoming = state.players.find(player => player.id === selectedInId && player.team === userTeamSide && player.onBench && !player.onField && player.availability.type === "available");
    if (!outgoing || !incoming) return showToast("Confira a disponibilidade dos atletas escolhidos.");
    const result = emit("substitution", { teamId: outgoing.teamId || (userTeamSide === "away" ? state.match.awayTeamId : state.match.homeTeamId), playerOutId: outgoing.id, playerInId: incoming.id });
    if (result === false) return showToast("A substituição não foi aceita pelo jogo.");
    const alreadyApplied = state.players.find(player => player.id === outgoing.id)?.onField === false && state.players.find(player => player.id === incoming.id)?.onField === true;
    if (!alreadyApplied) {
      const nextPlayers = state.players.map(player => player.id === outgoing.id ? { ...player, onField: false, onBench: false, starter: false } : player.id === incoming.id ? { ...player, onField: true, onBench: false, starter: true, x: outgoing.x, y: outgoing.y } : player);
      const hasEvent = state.events.some(event => event.type === "substitution" && (event.playerId === incoming.id || event.description?.includes(incoming.name)));
      const nextEvent = { id: `sub-${Date.now()}`, minute: state.match.minute, addedMinutes: state.match.addedMinutes, type: "substitution", playerId: incoming.id, team: outgoing.team, teamId: outgoing.teamId, text: `${incoming.name} entra no lugar de ${outgoing.name}.` };
      state = normalizeState({ ...state, players: nextPlayers, events: hasEvent ? state.events : [...state.events, nextEvent] });
    } else {
      const nextPlayers = state.players.map(player => player.id === outgoing.id ? { ...player, onField: false, onBench: false, starter: false } : player.id === incoming.id ? { ...player, onField: true, onBench: false, starter: true } : player);
      state = normalizeState({ ...state, players: nextPlayers });
    }
    modalOpen = false; selectedOutId = ""; selectedInId = ""; localPaused = false;
    resetPositions(); focusId = incoming.id; lastStructuralSnapshot = structuralSnapshot(state); paint(); scheduleAnimation();
    showToast(`${incoming.name} entrou no jogo · partida retomada.`);
  }
  function onClick(event) {
    const sidebarView = event.target.closest("[data-sidebar-view]");
    if (sidebarView && root.contains(sidebarView)) {
      if (sidebarView.dataset.sidebarView === "squad") { rosterOpen = true; paint(); root.querySelector('[data-action="close-roster"]')?.focus(); }
      else if (rosterOpen) { rosterOpen = false; paint(); }
      return;
    }
    const action = event.target.closest("[data-action]");
    if (action && root.contains(action)) {
      if (action.dataset.action === "toggle-pause") {
        if (state.match.finished) return;
        if (state.match.phase === "halftime") { showToast("Escolha o plano para o segundo tempo."); return; }
        localPaused = !localPaused; emit(localPaused ? "pause" : "resume", { reason: "manual" }); paint(); return;
      }
      if (action.dataset.action === "toggle-speed") {
        if (state.match.finished || localPaused) return;
        state.match.speed = state.match.speed === 1 ? 2 : 1; emit("speedChange", { speed: state.match.speed }); paint(); scheduleAnimation(); return;
      }
      if (action.dataset.action === "substitute") { openSubstitution(); return; }
      if (action.dataset.action === "close-sub") { closeSubstitution(); return; }
      if (action.dataset.action === "close-roster") { rosterOpen = false; paint(); root.querySelector('[data-sidebar-view="squad"]')?.focus(); return; }
      if (action.dataset.action === "confirm-sub") { confirmSubstitution(); return; }
    }
    const out = event.target.closest("[data-sub-out]");
    if (out && root.contains(out)) { selectedOutId = out.dataset.subOut; selectedInId = ""; paintSubstitutionOptions(); root.querySelector(`[data-sub-out="${CSS.escape(selectedOutId)}"]`)?.focus(); return; }
    const incoming = event.target.closest("[data-sub-in]");
    if (incoming && root.contains(incoming)) { selectedInId = incoming.dataset.subIn; paintSubstitutionOptions(); root.querySelector(`[data-sub-in="${CSS.escape(selectedInId)}"]`)?.focus(); return; }
    const focus = event.target.closest("[data-focus-player]");
    if (focus && root.contains(focus)) { const player = state.players.find(item => item.id === focus.dataset.focusPlayer); if (player) { focusId = player.id; emit("playerSelect", { playerId: player.id, player }); paint(); } return; }
    const token = event.target.closest("[data-player-token]");
    if (token && root.contains(token)) { const player = state.players.find(item => item.id === token.dataset.playerToken); if (player) { focusId = player.id; emit("playerSelect", { playerId: player.id, player }); paint(); } return; }
    if (event.target.matches?.("[data-modal-wrap]")) closeSubstitution();
  }
  function onKeydown(event) {
    if ((event.key === "Enter" || event.key === " ") && event.target.matches?.("[data-player-token]")) { event.preventDefault(); const player = state.players.find(item => item.id === event.target.dataset.playerToken); if (player) { focusId = player.id; emit("playerSelect", { playerId: player.id, player }); paint(); } }
    if (event.key === "Escape" && rosterOpen) { rosterOpen = false; paint(); root.querySelector('[data-sidebar-view="squad"]')?.focus(); return; }
    if (event.key === "Escape") closeSubstitution();
  }
  function structuralSnapshot(value) {
    const { minute, addedMinutes, minuteLabel: _clockLabel, ...nonClockMatch } = value.match;
    return JSON.stringify({ match: nonClockMatch, players: value.players, events: value.events, ballOwner: value.ball.ownerId });
  }
  function patchClock() {
    const clock = minuteLabel(state.match);
    root.querySelectorAll("[data-minute-label]").forEach(node => { node.textContent = clock; });
    const progressFill = root.querySelector(".lmr-scorebar__timeline > i");
    if (progressFill) progressFill.style.setProperty("--lmr-clock-progress", `${matchProgress(state.match)}%`);
  }
  function pulseForEvent(event) {
    const tone = eventPulseTone(event);
    if (!tone) return;
    eventPulse = { id: event.id, tone };
    window.clearTimeout(pulseTimer);
    pulseTimer = window.setTimeout(() => {
      eventPulse = null;
      pulseTimer = 0;
      root.querySelector(".lmr-scorebar")?.classList.remove("is-pulsing");
      root.querySelector(".lmr-scorebar__timeline")?.classList.remove("is-pulsing");
      root.querySelector(".lmr-event-card.is-pulsing")?.classList.remove("is-pulsing");
    }, 1100);
  }
  function patchSubstitutionStatus() {
    const status = getSubstitutionStatus(state, typeof options.onSubstitution === "function", userTeamSide);
    const button = root.querySelector('[data-action="substitute"]');
    if (!button) return;
    button.disabled = !status.canSubstitute;
    button.setAttribute("aria-label", status.canSubstitute ? "Abrir substituições" : "Substituições indisponíveis");
    button.title = status.notice || (status.canSubstitute ? "Abrir substituições" : "Substituições indisponíveis");
    const counter = button.querySelector("small");
    if (counter) counter.textContent = `${status.used}/${status.max}`;
    const actions = root.querySelector(".lmr-transport-actions");
    let note = root.querySelector(".lmr-substitution-note");
    if (status.notice) {
      if (!note && actions?.parentElement) {
        note = document.createElement("span");
        note.className = "lmr-substitution-note";
        note.setAttribute("role", "status");
        actions.parentElement.insertBefore(note, actions);
      }
      if (note) { note.textContent = status.notice; note.title = status.notice; }
    } else note?.remove();
  }
  function patchScore() {
    const home = root.querySelector("[data-score-home]"), away = root.querySelector("[data-score-away]");
    if (home) home.textContent = String(state.match.homeScore);
    if (away) away.textContent = String(state.match.awayScore);
  }
  function update(matchState) {
    if (!matchState || typeof matchState !== "object") throw new TypeError("update espera um matchState completo.");
    const nextState = normalizeState(matchState);
    const knownEventIds = new Set(state.events.map(event => event.id));
    const freshPulseEvent = [...nextState.events].reverse().find(event => !knownEventIds.has(event.id) && eventPulseTone(event));
    const nextSnapshot = structuralSnapshot(nextState);
    const structuralChange = nextSnapshot !== lastStructuralSnapshot;
    const nextClock = minuteLabel(nextState.match);
    const previousClock = minuteLabel(state.match);
    if (!structuralChange && nextClock === previousClock) { state = nextState; return false; }
    state = nextState;
    if (!modalOpen) localPaused = state.match.paused;
    if (freshPulseEvent) pulseForEvent(freshPulseEvent);
    patchScore();
    if (!structuralChange) {
      patchClock();
      patchSubstitutionStatus();
      return true;
    }
    lastStructuralSnapshot = nextSnapshot;
    resetPositions(); paint(); scheduleAnimation();
    return true;
  }
  let lastStructuralSnapshot = structuralSnapshot(state);
  root.addEventListener("click", onClick); root.addEventListener("keydown", onKeydown); paint(); scheduleAnimation();
  return {
    update,
    tick(matchState) { return update(matchState); },
    getState,
    destroy() { window.clearInterval(animationTimer); window.clearTimeout(toastTimer); window.clearTimeout(pulseTimer); root.removeEventListener("click", onClick); root.removeEventListener("keydown", onKeydown); root.innerHTML = ""; }
  };
}

export { eventPresentation, minuteLabel, normalizeAvailability, normalizeState };
