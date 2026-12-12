/**
 * Motor de temporadas de pontos corridos (20 clubes, Série A/B, 38 rodadas).
 *
 * Os times são snapshots: preservamos todas as propriedades recebidas (incluindo
 * rival, elenco, escudo e campos futuros) e apenas exigimos id e name. Cada
 * função que altera a temporada retorna uma cópia; nenhuma muta o argumento.
 *
 * Contrato das partidas:
 *   { matchId, round, homeTeamId, awayTeamId, status, liveMatchId, result }
 * matchId é exatamente "seasonId:round:homeTeamId:awayTeamId".
 * Resultados aceitam {homeGoals, awayGoals, homeRedCards?, homeYellowCards?,
 * awayRedCards?, awayYellowCards?}, ou os gols/cartões equivalentes dentro de
 * home/away: {home:{goals,redCards,yellowCards}, away:{...}}. Campos adicionais
 * do resultado são preservados. A tabela conta cartões apenas de jogos finished.
 *
 * Tie-break final usa hash determinístico de seed + id (seed da temporada,
 * gerada a partir do seasonId se não informada) e, por fim, id lexical; não há
 * Math.random no agendamento nem no cálculo da classificação.
 */

const TEAM_COUNT = 20;
const FIRST_LEG_ROUNDS = TEAM_COUNT - 1;
const ROUNDS_PER_SEASON = FIRST_LEG_ROUNDS * 2;
const FIXTURES_PER_ROUND = TEAM_COUNT / 2;
const FIXTURE_STATUSES = new Set(['scheduled', 'live', 'finished']);

function assertObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} deve ser um objeto.`);
  }
}

function requiredText(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${label} deve ser um texto não vazio.`);
  }
  return value.trim();
}

// Clona dados serializáveis de times/resultados sem perder campos desconhecidos.
function cloneData(value, path = 'value', ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`${path} contém número inválido.`);
    return value;
  }
  if (typeof value !== 'object') {
    throw new TypeError(`${path} contém dado não serializável.`);
  }
  if (ancestors.has(value)) throw new TypeError(`${path} contém referência circular.`);
  ancestors.add(value);
  let result;
  if (Array.isArray(value)) {
    result = value.map((entry, index) => cloneData(entry, `${path}[${index}]`, ancestors));
  } else {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError(`${path} deve conter apenas objetos simples e arrays.`);
    }
    result = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) continue;
      result[key] = cloneData(entry, `${path}.${key}`, ancestors);
    }
  }
  ancestors.delete(value);
  return result;
}

function normalizeTeams(teams) {
  if (!Array.isArray(teams) || teams.length !== TEAM_COUNT) {
    throw new RangeError(`A temporada exige exatamente ${TEAM_COUNT} clubes.`);
  }
  const seen = new Set();
  return teams.map((input, index) => {
    assertObject(input, `teams[${index}]`);
    const team = cloneData(input, `teams[${index}]`);
    team.id = requiredText(team.id, `teams[${index}].id`);
    team.name = requiredText(team.name, `teams[${index}].name`);
    if (team.id.includes(':')) {
      throw new TypeError(`O id do clube "${team.id}" não pode conter ":".`);
    }
    if (seen.has(team.id)) throw new TypeError(`Id de clube duplicado: ${team.id}.`);
    seen.add(team.id);
    return team;
  });
}

function seedFromSeasonId(seasonId) {
  let hash = 2166136261;
  for (const char of seasonId) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function fixtureKey(seasonId, round, homeTeamId, awayTeamId) {
  return `${seasonId}:${round}:${homeTeamId}:${awayTeamId}`;
}

// Berger/circle method: one team is fixed while the other 19 rotate.
function makeFirstLeg(teams, seasonId) {
  const rotation = teams.map((team) => team.id);
  const rounds = [];
  for (let round = 1; round <= FIRST_LEG_ROUNDS; round += 1) {
    const fixtures = [];
    for (let slot = 0; slot < FIXTURES_PER_ROUND; slot += 1) {
      let homeTeamId = rotation[slot];
      let awayTeamId = rotation[TEAM_COUNT - 1 - slot];
      // Alternate the fixed club's home/away status, distributing first-leg
      // home advantage rather than making the fixed slot always host.
      if (slot === 0 && round % 2 === 0) [homeTeamId, awayTeamId] = [awayTeamId, homeTeamId];
      // The other pairings alternate orientation by round/slot.
      else if (slot > 0 && (round + slot) % 2 === 0) [homeTeamId, awayTeamId] = [awayTeamId, homeTeamId];
      fixtures.push({
        matchId: fixtureKey(seasonId, round, homeTeamId, awayTeamId),
        round,
        homeTeamId,
        awayTeamId,
        status: 'scheduled',
        liveMatchId: null,
        result: null,
      });
    }
    rounds.push(fixtures);
    const fixed = rotation[0];
    const tail = rotation.slice(1);
    tail.unshift(tail.pop());
    rotation.splice(0, rotation.length, fixed, ...tail);
  }
  return rounds;
}

function makeCalendar(teams, seasonId) {
  const firstLeg = makeFirstLeg(teams, seasonId);
  const fixtures = [];
  for (let round = 1; round <= ROUNDS_PER_SEASON; round += 1) {
    if (round <= FIRST_LEG_ROUNDS) {
      fixtures.push(...firstLeg[round - 1]);
    } else {
      const firstLegRound = round - FIRST_LEG_ROUNDS;
      for (const firstFixture of firstLeg[firstLegRound - 1]) {
        const homeTeamId = firstFixture.awayTeamId;
        const awayTeamId = firstFixture.homeTeamId;
        fixtures.push({
          matchId: fixtureKey(seasonId, round, homeTeamId, awayTeamId),
          round,
          homeTeamId,
          awayTeamId,
          status: 'scheduled',
          liveMatchId: null,
          result: null,
        });
      }
    }
  }
  return fixtures;
}

function makeOfficialCalendar(teams, seasonId, calendar) {
  assertObject(calendar, 'officialCalendar');
  if (!Array.isArray(calendar.rounds) || calendar.rounds.length !== ROUNDS_PER_SEASON) {
    throw new RangeError('O calendário oficial precisa conter 38 rodadas.');
  }
  const teamIds = new Set(teams.map((team) => team.id));
  const homeCounts = new Map([...teamIds].map((id) => [id, 0]));
  const awayCounts = new Map([...teamIds].map((id) => [id, 0]));
  const pairs = new Map();
  const fixtures = [];
  let expectedReference = 1;
  for (let index = 0; index < calendar.rounds.length; index += 1) {
    const roundData = calendar.rounds[index];
    const round = index + 1;
    if (roundData?.round !== round || !Array.isArray(roundData.fixtures) || roundData.fixtures.length !== FIXTURES_PER_ROUND) {
      throw new Error(`Calendário oficial inválido na rodada ${round}.`);
    }
    const seen = new Set();
    for (const source of roundData.fixtures) {
      const homeTeamId = requiredText(source.homeTeamId, `rodada ${round}.homeTeamId`);
      const awayTeamId = requiredText(source.awayTeamId, `rodada ${round}.awayTeamId`);
      if (!teamIds.has(homeTeamId) || !teamIds.has(awayTeamId) || homeTeamId === awayTeamId || seen.has(homeTeamId) || seen.has(awayTeamId)) {
        throw new Error(`Mandos ou clubes inválidos no calendário oficial, rodada ${round}.`);
      }
      if (source.round !== round || source.reference !== expectedReference) {
        throw new Error(`Referência CBF fora de sequência na rodada ${round}.`);
      }
      if (!Array.isArray(roundData.dateOptions) || typeof roundData.dateLabel !== 'string' || !roundData.dateLabel) {
        throw new Error(`Faixa de datas ausente na rodada ${round}.`);
      }
      seen.add(homeTeamId); seen.add(awayTeamId);
      homeCounts.set(homeTeamId, homeCounts.get(homeTeamId) + 1);
      awayCounts.set(awayTeamId, awayCounts.get(awayTeamId) + 1);
      const pair = [homeTeamId, awayTeamId].sort().join('|');
      if (!pairs.has(pair)) pairs.set(pair, []);
      pairs.get(pair).push([homeTeamId, awayTeamId]);
      fixtures.push({
        matchId: fixtureKey(seasonId, round, homeTeamId, awayTeamId), round,
        homeTeamId, awayTeamId, status: 'scheduled', liveMatchId: null, result: null,
        calendarSourceId: String(calendar.sourceId || 'official'),
        reference: source.reference, dateOptions: cloneData(roundData.dateOptions, `round${round}.dateOptions`),
        dateLabel: String(roundData.dateLabel),
      });
      expectedReference += 1;
    }
  }
  if (fixtures.length !== 380 || [...homeCounts.values()].some((count) => count !== 19) ||
      [...awayCounts.values()].some((count) => count !== 19) || pairs.size !== 190 ||
      [...pairs.values()].some((orientations) => orientations.length !== 2 ||
        orientations[0][0] !== orientations[1][1] || orientations[0][1] !== orientations[1][0])) {
    throw new Error('O calendário oficial não fecha 380 jogos, 19 mandos por clube e 190 pares ida/volta.');
  }
  return fixtures;
}

function normalizeSeasonInput({ seasonId, leagueId, teams }) {
  return {
    seasonId: requiredText(seasonId, 'seasonId'),
    leagueId: requiredText(leagueId, 'leagueId'),
    teams: normalizeTeams(teams),
  };
}

/** Cria temporada com calendário oficial validado ou gera uma tabela ida/volta. */
export function createSeason({ seasonId, leagueId, teams, officialCalendar = null }) {
  const input = normalizeSeasonInput({ seasonId, leagueId, teams });
  return {
    version: 1,
    seasonId: input.seasonId,
    leagueId: input.leagueId,
    tieBreakSeed: seedFromSeasonId(input.seasonId),
    teams: input.teams,
    ...(officialCalendar ? { calendar: { sourceId: officialCalendar.sourceId, sourcePdf: officialCalendar.sourcePdf, sourceArticle: officialCalendar.sourceArticle } } : {}),
    fixtures: officialCalendar ? makeOfficialCalendar(input.teams, input.seasonId, officialCalendar) : makeCalendar(input.teams, input.seasonId),
  };
}

/**
 * Retorna a temporada existente sem apagar jogos/resultados se contexto e clubes
 * (ids) coincidirem. Se não houver temporada, cria uma nova; divergência explícita
 * lança erro em vez de descartar progresso silenciosamente.
 */
export function ensureSeason(existing, { seasonId, leagueId, teams, officialCalendar = null }) {
  if (existing == null) return createSeason({ seasonId, leagueId, teams, officialCalendar });
  assertObject(existing, 'existing');
  const input = normalizeSeasonInput({ seasonId, leagueId, teams });
  if (existing.seasonId !== input.seasonId || existing.leagueId !== input.leagueId) {
    throw new Error('A temporada existente pertence a outro campeonato ou temporada.');
  }
  if (!Array.isArray(existing.teams) || existing.teams.length !== TEAM_COUNT ||
      !Array.isArray(existing.fixtures) || existing.fixtures.length !== ROUNDS_PER_SEASON * FIXTURES_PER_ROUND) {
    throw new Error('A temporada existente está incompleta ou inválida.');
  }
  const savedIds = existing.teams.map((team) => team && team.id);
  const requestedIds = input.teams.map((team) => team.id);
  if (new Set(savedIds).size !== TEAM_COUNT ||
      savedIds.slice().sort().some((id, index) => id !== requestedIds.slice().sort()[index])) {
    throw new Error('Os clubes da temporada existente não correspondem aos clubes informados.');
  }
  const copy = cloneData(existing, 'existing');
  if (!copy.tieBreakSeed) copy.tieBreakSeed = seedFromSeasonId(input.seasonId);
  return copy;
}

function validateRound(round) {
  if (!Number.isInteger(round) || round < 1 || round > ROUNDS_PER_SEASON) {
    throw new RangeError(`round deve ser um inteiro entre 1 e ${ROUNDS_PER_SEASON}.`);
  }
}

/** Lista em ordem estável as 10 partidas de uma rodada (sem expor referências internas). */
export function getRoundFixtures(season, round) {
  assertObject(season, 'season');
  validateRound(round);
  if (!Array.isArray(season.fixtures)) throw new TypeError('season.fixtures deve ser uma lista.');
  return season.fixtures
    .filter((fixture) => fixture.round === round)
    .map((fixture) => cloneData(fixture, 'fixture'));
}

/** Encontra a partida do clube na rodada; retorna null se não houver jogo. */
export function findUserFixture(season, round, userTeamId) {
  const teamId = requiredText(userTeamId, 'userTeamId');
  const fixture = getRoundFixtures(season, round).find(
    (match) => match.homeTeamId === teamId || match.awayTeamId === teamId,
  );
  return fixture || null;
}

function copySeasonForUpdate(season, matchId) {
  assertObject(season, 'season');
  const id = requiredText(matchId, 'matchId');
  if (!Array.isArray(season.fixtures)) throw new TypeError('season.fixtures deve ser uma lista.');
  const copy = cloneData(season, 'season');
  const fixture = copy.fixtures.find((entry) => entry.matchId === id);
  if (!fixture) throw new Error(`Partida não encontrada: ${id}.`);
  return { copy, fixture };
}

/** Marca scheduled como live; repetir o mesmo liveMatchId é operação idempotente. */
export function markFixtureLive(season, matchId, liveMatchId) {
  const liveId = requiredText(liveMatchId, 'liveMatchId');
  const playoffMatch = findPlayoffFixture(season, matchId);
  if (playoffMatch) {
    const copy = cloneData(season, 'season');
    const target = findPlayoffFixture(copy, matchId).fixture;
    if (target.status === 'finished') throw new Error('Uma partida finished não pode voltar a live.');
    if (target.status === 'live') {
      if (target.liveMatchId !== liveId) throw new Error('A partida já está live com outro liveMatchId.');
      return copy;
    }
    if (target.status !== 'scheduled') throw new Error(`Status inválido: ${target.status}.`);
    target.status = 'live';
    target.liveMatchId = liveId;
    return copy;
  }
  const { copy, fixture } = copySeasonForUpdate(season, matchId);
  if (fixture.status === 'finished') throw new Error('Uma partida finished não pode voltar a live.');
  if (fixture.status === 'live') {
    if (fixture.liveMatchId !== liveId) throw new Error('A partida já está live com outro liveMatchId.');
    return copy;
  }
  if (fixture.status !== 'scheduled') throw new Error(`Status inválido: ${fixture.status}.`);
  fixture.status = 'live';
  fixture.liveMatchId = liveId;
  return copy;
}

function cardCount(value, label) {
  if (value === undefined) return 0;
  if (!Number.isInteger(value) || value < 0) throw new RangeError(`${label} deve ser inteiro não negativo.`);
  return value;
}

function goals(value, label) {
  if (!Number.isInteger(value) || value < 0) throw new RangeError(`${label} deve ser inteiro não negativo.`);
  return value;
}

function normalizeResult(result) {
  assertObject(result, 'result');
  const cloned = cloneData(result, 'result');
  const homeGoals = goals(cloned.homeGoals ?? cloned.home?.goals, 'homeGoals');
  const awayGoals = goals(cloned.awayGoals ?? cloned.away?.goals, 'awayGoals');
  const normalized = { ...cloned, homeGoals, awayGoals };
  for (const side of ['home', 'away']) {
    const nested = cloned[side] && typeof cloned[side] === 'object' ? cloned[side] : {};
    const prefix = side === 'home' ? 'home' : 'away';
    const redKey = `${prefix}RedCards`;
    const yellowKey = `${prefix}YellowCards`;
    normalized[redKey] = cardCount(cloned[redKey] ?? nested.redCards, redKey);
    normalized[yellowKey] = cardCount(cloned[yellowKey] ?? nested.yellowCards, yellowKey);
  }
  return normalized;
}

/**
 * Conclui uma partida. Repetir exatamente o mesmo resultado é idempotente;
 * tentar substituir um resultado já salvo é erro para evitar perda silenciosa.
 */
export function finishFixture(season, matchId, result) {
  const normalized = normalizeResult(result);
  const { copy, fixture } = copySeasonForUpdate(season, matchId);
  if (fixture.status === 'finished') {
    if (JSON.stringify(fixture.result) === JSON.stringify(normalized)) return copy;
    throw new Error('A partida já foi concluída com outro resultado.');
  }
  if (!FIXTURE_STATUSES.has(fixture.status)) throw new Error(`Status inválido: ${fixture.status}.`);
  fixture.result = normalized;
  fixture.status = 'finished';
  fixture.liveMatchId = fixture.liveMatchId ?? null;
  return copy;
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function stableHash(seed, id) {
  let hash = 2166136261;
  for (const char of `${seed}\u0000${id}`) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function compareByKeys(a, b, keys) {
  for (const [key, direction] of keys) {
    if (a[key] !== b[key]) return direction * (a[key] < b[key] ? -1 : 1);
  }
  return 0;
}

function headToHeadMetrics(teamIds, fixtures) {
  const members = new Set(teamIds);
  const metrics = new Map(teamIds.map((id) => [id, { points: 0, gd: 0, gf: 0, games: 0 }]));
  for (const fixture of fixtures) {
    if (fixture.status !== 'finished' || !members.has(fixture.homeTeamId) || !members.has(fixture.awayTeamId)) continue;
    const result = fixture.result;
    if (!result || !Number.isInteger(result.homeGoals) || !Number.isInteger(result.awayGoals)) continue;
    const home = metrics.get(fixture.homeTeamId);
    const away = metrics.get(fixture.awayTeamId);
    home.games += 1;
    away.games += 1;
    home.gf += result.homeGoals;
    away.gf += result.awayGoals;
    home.gd += result.homeGoals - result.awayGoals;
    away.gd += result.awayGoals - result.homeGoals;
    if (result.homeGoals > result.awayGoals) home.points += 3;
    else if (result.homeGoals < result.awayGoals) away.points += 3;
    else { home.points += 1; away.points += 1; }
  }
  return metrics;
}

/**
 * Calcula classificação exclusivamente a partir dos resultados finished.
 * Desempates: pontos, vitórias, saldo, gols pró; confronto direto (mini-tabela
 * entre empatados, pontos/saldo/gols pró, quando houve jogos); menos vermelhos,
 * menos amarelos; hash controlado por tieBreakSeed e id. Pura: não altera season.
 */
export function standingsForSeason(season) {
  assertObject(season, 'season');
  if (!Array.isArray(season.teams) || !Array.isArray(season.fixtures)) {
    throw new TypeError('season precisa conter teams e fixtures.');
  }
  const rows = new Map();
  for (const team of season.teams) {
    if (!team || typeof team.id !== 'string' || rows.has(team.id)) continue;
    rows.set(team.id, {
      teamId: team.id,
      team: cloneData(team, `team:${team.id}`),
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      goalDifference: 0,
      points: 0,
      redCards: 0,
      yellowCards: 0,
    });
  }
  for (const fixture of season.fixtures) {
    if (!fixture || fixture.status !== 'finished' || !rows.has(fixture.homeTeamId) || !rows.has(fixture.awayTeamId)) continue;
    const result = fixture.result;
    if (!result || !Number.isInteger(result.homeGoals) || result.homeGoals < 0 ||
        !Number.isInteger(result.awayGoals) || result.awayGoals < 0) continue;
    const home = rows.get(fixture.homeTeamId);
    const away = rows.get(fixture.awayTeamId);
    home.played += 1;
    away.played += 1;
    home.goalsFor += result.homeGoals;
    home.goalsAgainst += result.awayGoals;
    away.goalsFor += result.awayGoals;
    away.goalsAgainst += result.homeGoals;
    home.redCards += Number.isInteger(result.homeRedCards) && result.homeRedCards > 0 ? result.homeRedCards : 0;
    home.yellowCards += Number.isInteger(result.homeYellowCards) && result.homeYellowCards > 0 ? result.homeYellowCards : 0;
    away.redCards += Number.isInteger(result.awayRedCards) && result.awayRedCards > 0 ? result.awayRedCards : 0;
    away.yellowCards += Number.isInteger(result.awayYellowCards) && result.awayYellowCards > 0 ? result.awayYellowCards : 0;
    if (result.homeGoals > result.awayGoals) { home.wins += 1; home.points += 3; away.losses += 1; }
    else if (result.homeGoals < result.awayGoals) { away.wins += 1; away.points += 3; home.losses += 1; }
    else { home.draws += 1; away.draws += 1; home.points += 1; away.points += 1; }
  }
  for (const row of rows.values()) row.goalDifference = row.goalsFor - row.goalsAgainst;

  const primaryKeys = [
    ['points', -1], ['wins', -1], ['goalDifference', -1], ['goalsFor', -1],
  ];
  const primarySorted = [...rows.values()].sort((a, b) => compareByKeys(a, b, primaryKeys));
  const grouped = [];
  for (const row of primarySorted) {
    const last = grouped[grouped.length - 1];
    if (!last || compareByKeys(last[0], row, primaryKeys) !== 0) grouped.push([row]);
    else last.push(row);
  }

  const seed = String(season.tieBreakSeed ?? seedFromSeasonId(String(season.seasonId ?? 'season')));
  const ordered = [];
  for (const group of grouped) {
    if (group.length > 1) {
      const h2h = headToHeadMetrics(group.map((row) => row.teamId), season.fixtures);
      group.sort((a, b) => {
        const ah = h2h.get(a.teamId);
        const bh = h2h.get(b.teamId);
        // A mini-table only decides if there is at least one played direct match.
        if (ah.games + bh.games > 0) {
          const direct = compareByKeys(ah, bh, [['points', -1], ['gd', -1], ['gf', -1]]);
          if (direct !== 0) return direct;
        }
        return compareByKeys(a, b, [
          ['redCards', 1], ['yellowCards', 1],
        ]) || compareText(stableHash(seed, a.teamId), stableHash(seed, b.teamId)) || compareText(a.teamId, b.teamId);
      });
    }
    ordered.push(...group);
  }
  return ordered.map((row, index) => ({ position: index + 1, ...row }));
}

const PLAYOFF_PHASE_METADATA = Object.freeze({
  yellowCardsResetBeforePlayoffs: true,
  pendingSuspensionsCarryOver: true,
});

function leagueDivision(season) {
  const leagueId = requiredText(season.leagueId, 'season.leagueId')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[_-]+/g, ' ').trim();
  if (leagueId === 'bra.1') return 'A';
  if (leagueId === 'bra.2') return 'B';
  const tokens = leagueId.split(/\s+/);
  if (tokens.includes('a') && (tokens.includes('serie') || tokens.length === 1)) return 'A';
  if (tokens.includes('b') && (tokens.includes('serie') || tokens.length === 1)) return 'B';
  throw new Error(`Série não reconhecida em leagueId: ${season.leagueId}.`);
}

function regularSeasonIsComplete(season) {
  if (!Array.isArray(season.fixtures) || season.fixtures.length !== ROUNDS_PER_SEASON * FIXTURES_PER_ROUND) return false;
  return season.fixtures.every((fixture) => fixture && fixture.status === 'finished' &&
    fixture.result && Number.isInteger(fixture.result.homeGoals) && fixture.result.homeGoals >= 0 &&
    Number.isInteger(fixture.result.awayGoals) && fixture.result.awayGoals >= 0);
}

function playoffMatchId(seasonId, tieId, leg, homeTeamId, awayTeamId) {
  return `${seasonId}:playoff:${tieId}:leg:${leg}:${homeTeamId}:${awayTeamId}`;
}

function makePlayoffTie(seasonId, tieId, higherSeed, lowerSeed) {
  const firstLeg = {
    matchId: playoffMatchId(seasonId, tieId, 1, lowerSeed.teamId, higherSeed.teamId),
    phase: 'promotion-playoff', tieId, leg: 1,
    homeTeamId: lowerSeed.teamId, awayTeamId: higherSeed.teamId,
    status: 'scheduled', liveMatchId: null, result: null,
  };
  const secondLeg = {
    matchId: playoffMatchId(seasonId, tieId, 2, higherSeed.teamId, lowerSeed.teamId),
    phase: 'promotion-playoff', tieId, leg: 2,
    homeTeamId: higherSeed.teamId, awayTeamId: lowerSeed.teamId,
    status: 'scheduled', liveMatchId: null, result: null,
  };
  return {
    tieId,
    higherSeed: { position: higherSeed.position, teamId: higherSeed.teamId },
    lowerSeed: { position: lowerSeed.position, teamId: lowerSeed.teamId },
    fixtures: [firstLeg, secondLeg],
  };
}

/** Gera e persiste os dois confrontos de acesso (ida e volta) da Série B. */
export function createPromotionPlayoffs(season) {
  assertObject(season, 'season');
  const copy = cloneData(season, 'season');
  if (leagueDivision(season) === 'A') return copy;
  if (!regularSeasonIsComplete(season)) {
    throw new Error('Os playoffs só podem ser gerados após as 380 partidas da temporada regular.');
  }
  if (copy.playoffs !== undefined && copy.playoffs !== null) {
    if (!Array.isArray(copy.playoffs.ties) || copy.playoffs.ties.length !== 2 ||
        copy.playoffs.ties.some((tie) => !Array.isArray(tie.fixtures) || tie.fixtures.length !== 2)) {
      throw new Error('Os playoffs existentes estão inválidos.');
    }
    return copy;
  }
  const table = standingsForSeason(season);
  if (table.length !== TEAM_COUNT) throw new Error('A classificação da temporada está incompleta.');
  const playoff = {
    phase: 'promotion-playoff',
    ...PLAYOFF_PHASE_METADATA,
    ties: [
      makePlayoffTie(season.seasonId, '3v6', table[2], table[5]),
      makePlayoffTie(season.seasonId, '4v5', table[3], table[4]),
    ],
  };
  copy.playoffs = playoff;
  return copy;
}

function findPlayoffFixture(season, matchId) {
  if (!season.playoffs || !Array.isArray(season.playoffs.ties)) return null;
  for (const tie of season.playoffs.ties) {
    if (!Array.isArray(tie.fixtures)) continue;
    const fixture = tie.fixtures.find((entry) => entry.matchId === matchId);
    if (fixture) return { tie, fixture };
  }
  return null;
}

function tieAggregate(tie, replacementFixture, replacementResult) {
  let goals = new Map([[tie.higherSeed.teamId, 0], [tie.lowerSeed.teamId, 0]]);
  const results = [];
  for (const fixture of tie.fixtures) {
    const result = fixture === replacementFixture ? replacementResult : fixture.result;
    const status = fixture === replacementFixture ? 'finished' : fixture.status;
    if (status !== 'finished' || !result) return null;
    goals.set(fixture.homeTeamId, goals.get(fixture.homeTeamId) + result.homeGoals);
    goals.set(fixture.awayTeamId, goals.get(fixture.awayTeamId) + result.awayGoals);
    results.push(result);
  }
  const higher = goals.get(tie.higherSeed.teamId);
  const lower = goals.get(tie.lowerSeed.teamId);
  if (higher !== lower) return { winnerTeamId: higher > lower ? tie.higherSeed.teamId : tie.lowerSeed.teamId };
  const explicitWinners = results.map((result) => result.winnerTeamId).filter((id) => id !== undefined);
  if (explicitWinners.some((id) => id !== tie.higherSeed.teamId && id !== tie.lowerSeed.teamId)) {
    throw new Error(`winnerTeamId deve ser um dos clubes do confronto ${tie.tieId}.`);
  }
  if (new Set(explicitWinners).size > 1) throw new Error(`winnerTeamId conflitante no confronto ${tie.tieId}.`);
  return { winnerTeamId: explicitWinners[0] ?? null };
}

/** Conclui uma perna do playoff; a repetição idêntica é idempotente. */
export function finishPlayoffFixture(season, matchId, result) {
  assertObject(season, 'season');
  const id = requiredText(matchId, 'matchId');
  const normalized = normalizeResult(result);
  const located = findPlayoffFixture(season, id);
  if (!located) throw new Error(`Partida de playoff não encontrada: ${id}.`);
  // Keep the playoff schedule persisted in its separate phase, not in regular fixtures.
  const updated = cloneData(season, 'season');
  const target = findPlayoffFixture(updated, id);
  if (!target) throw new Error(`Partida de playoff não encontrada: ${id}.`);
  const playoffFixture = target.fixture;
  if (playoffFixture.status === 'finished') {
    if (JSON.stringify(playoffFixture.result) === JSON.stringify(normalized)) return updated;
    throw new Error('A perna do playoff já foi concluída com outro resultado.');
  }
  if (!FIXTURE_STATUSES.has(playoffFixture.status)) throw new Error(`Status inválido: ${playoffFixture.status}.`);
  const aggregate = tieAggregate(target.tie, playoffFixture, normalized);
  if (aggregate && aggregate.winnerTeamId === null) {
    throw new Error('Empate agregado: informe winnerTeamId explicitamente (desempate por pênaltis).');
  }
  if (aggregate?.winnerTeamId && normalized.winnerTeamId !== undefined &&
      normalized.winnerTeamId !== aggregate.winnerTeamId) {
    throw new Error('winnerTeamId não corresponde ao vencedor do agregado.');
  }
  playoffFixture.result = normalized;
  playoffFixture.status = 'finished';
  playoffFixture.liveMatchId = playoffFixture.liveMatchId ?? null;
  return updated;
}

/** Apura rebaixamento e acesso somente após a temporada regular; playoff B depende das duas pernas. */
export function promotionAndRelegation(season) {
  assertObject(season, 'season');
  const division = leagueDivision(season);
  const metadata = { ...PLAYOFF_PHASE_METADATA };
  if (!regularSeasonIsComplete(season)) {
    return {
      status: 'regular-season-incomplete', ...metadata,
      completedRegularSeasonFixtures: Array.isArray(season.fixtures)
        ? season.fixtures.filter((fixture) => fixture?.status === 'finished').length : 0,
      requiredRegularSeasonFixtures: ROUNDS_PER_SEASON * FIXTURES_PER_ROUND,
      promotedTeamIds: [], relegatedTeamIds: [],
    };
  }
  const table = standingsForSeason(season);
  const relegatedTeamIds = table.slice(-4).map((row) => row.teamId);
  if (division === 'A') {
    return { status: 'complete', ...metadata, promotedTeamIds: [], relegatedTeamIds };
  }
  const directPromotionTeamIds = table.slice(0, 2).map((row) => row.teamId);
  const tieWinners = {};
  let allPlayoffsFinished = true;
  for (const tieId of ['3v6', '4v5']) {
    const tie = season.playoffs?.ties?.find((entry) => entry.tieId === tieId);
    if (!tie || !Array.isArray(tie.fixtures) || tie.fixtures.length !== 2 ||
        tie.fixtures.some((fixture) => fixture.status !== 'finished' || !fixture.result)) {
      allPlayoffsFinished = false;
      continue;
    }
    const outcome = tieAggregate(tie, null, null);
    if (!outcome || !outcome.winnerTeamId) { allPlayoffsFinished = false; continue; }
    tieWinners[tieId] = outcome.winnerTeamId;
  }
  if (!allPlayoffsFinished) {
    return {
      status: 'playoffs-pending', ...metadata,
      promotedTeamIds: [], directPromotionTeamIds,
      playoffWinners: tieWinners, relegatedTeamIds,
    };
  }
  return {
    status: 'complete', ...metadata,
    promotedTeamIds: [...directPromotionTeamIds, tieWinners['3v6'], tieWinners['4v5']],
    directPromotionTeamIds, playoffWinners: tieWinners, relegatedTeamIds,
  };
}

export { ROUNDS_PER_SEASON, FIXTURES_PER_ROUND };
