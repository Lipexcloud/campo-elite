import * as SeasonEngine from './season-engine.js';
import { rosterData } from './data/real-leagues-2026.js';
import { CBF_BASIC_CALENDARS_2026 } from './data/cbf-basic-calendars-2026.js';
import { mountLiveMatchRadar } from './components/live-match-radar/live-match-radar.js';

const STORAGE_KEY = 'campoEliteRealSeasons:v1';
const VALID_LEAGUES = new Set(['bra.1', 'bra.2']);
const SEASON_YEAR = Number(rosterData?.season) || 2026;
const CALENDAR_VERSION = 'cbf-basic-2026-v1';
const hasPlayoffEngine = typeof SeasonEngine.createPromotionPlayoffs === 'function' &&
  typeof SeasonEngine.finishPlayoffFixture === 'function' &&
  typeof SeasonEngine.promotionAndRelegation === 'function';

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function hash32(value) {
  let hash = 2166136261;
  for (const char of String(value)) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function clubMetadata(club) {
  return {
    id: String(club.id),
    name: String(club.name),
    shortName: String(club.shortName || club.name),
    abbreviation: String(club.abbreviation || club.shortName || club.name).slice(0, 3).toUpperCase(),
    crestUrl: typeof club.crestUrl === 'string' ? club.crestUrl : null,
  };
}

const allClubs = Array.isArray(rosterData?.teams) ? rosterData.teams : [];
function clubsFor(leagueId) {
  return allClubs.filter((club) => club.league === leagueId).map(clubMetadata);
}

function emptyStore() {
  return { version: 1, campaigns: {} };
}

function loadStore() {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return emptyStore();
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== 1 || !parsed.campaigns || typeof parsed.campaigns !== 'object') return emptyStore();
    return parsed;
  } catch (_) {
    return emptyStore();
  }
}

function saveStore(store) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch (_) {
    return false;
  }
}

function campaignKey(leagueId, teamId, seasonId) {
  return `${leagueId}|${teamId}|${seasonId}`;
}

function archiveInvalidCampaign(store, key) {
  const saved = store.campaigns[key];
  if (!saved) return false;
  let archiveKey = `${key}|preservada`;
  let suffix = 1;
  while (Object.prototype.hasOwnProperty.call(store.campaigns, archiveKey)) archiveKey = `${key}|preservada-${suffix++}`;
  store.campaigns[archiveKey] = saved;
  return true;
}

function validateSavedCampaign(saved, { seasonId, leagueId, teamId, teams, officialCalendar }) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new TypeError('Campanha salva inválida.');
  if (saved.leagueId !== leagueId || String(saved.teamId) !== String(teamId) || saved.seasonId !== seasonId) {
    throw new Error('A campanha salva pertence a outro clube ou temporada.');
  }
  for (const field of ['playerAvailability', 'playerDiscipline']) {
    const value = saved[field];
    if (value !== undefined && (!value || typeof value !== 'object' || Array.isArray(value))) throw new Error(`O registro salvo de ${field} é inválido.`);
  }
  if (saved.settledStatusFixtures !== undefined && !Array.isArray(saved.settledStatusFixtures)) throw new Error('O histórico de disponibilidade salvo é inválido.');
  if (saved.pendingPenalty !== undefined && saved.pendingPenalty !== null && (typeof saved.pendingPenalty !== 'object' || Array.isArray(saved.pendingPenalty))) {
    throw new Error('A decisão de pênaltis salva é inválida.');
  }
  const canonical = SeasonEngine.createSeason({ seasonId, leagueId, teams, officialCalendar });
  const expectedFixtures = new Set(canonical.fixtures.map((fixture) => fixture.matchId));
  const season = SeasonEngine.ensureSeason(saved.season, { seasonId, leagueId, teams, officialCalendar });
  const teamIds = new Set(season.teams.map((team) => team.id));
  let liveFixtureCount = 0;
  const roundParticipants = new Map();
  const seenFixtureIds = new Set();
  for (const fixture of season.fixtures) {
    if (!fixture || typeof fixture !== 'object' || !Number.isInteger(fixture.round) || fixture.round < 1 || fixture.round > 38 ||
        !teamIds.has(fixture.homeTeamId) || !teamIds.has(fixture.awayTeamId) || fixture.homeTeamId === fixture.awayTeamId ||
        fixture.matchId !== `${seasonId}:${fixture.round}:${fixture.homeTeamId}:${fixture.awayTeamId}` || !expectedFixtures.has(fixture.matchId) ||
        !['scheduled', 'live', 'finished'].includes(fixture.status) || seenFixtureIds.has(fixture.matchId)) {
      throw new Error('A temporada salva contém uma partida inválida.');
    }
    seenFixtureIds.add(fixture.matchId);
    const participants = roundParticipants.get(fixture.round) || new Set();
    if (participants.has(fixture.homeTeamId) || participants.has(fixture.awayTeamId)) throw new Error('Um clube aparece mais de uma vez na mesma rodada salva.');
    participants.add(fixture.homeTeamId);
    participants.add(fixture.awayTeamId);
    roundParticipants.set(fixture.round, participants);
    if (fixture.status === 'live') liveFixtureCount += 1;
    if (fixture.status === 'finished' && (!fixture.result || !Number.isInteger(fixture.result.homeGoals) || fixture.result.homeGoals < 0 ||
        !Number.isInteger(fixture.result.awayGoals) || fixture.result.awayGoals < 0)) {
      throw new Error('A temporada salva contém um resultado inválido.');
    }
  }
  if (roundParticipants.size !== 38 || [...roundParticipants.values()].some((participants) => participants.size !== 20)) {
    throw new Error('O calendário salvo está incompleto.');
  }
  if (liveFixtureCount > 1) throw new Error('A temporada salva contém mais de uma partida ao vivo.');
  if (saved.activeMatch) {
    const active = saved.activeMatch;
    const activeFixture = season.fixtures.find((fixture) => fixture.matchId === active.matchId);
    const hasLegacyIds = [...(active.lineups?.home || []), ...(active.lineups?.away || []), ...(active.benches?.home || []), ...(active.benches?.away || [])].some((id) => String(id).startsWith('sim-'));
    const validPhase = ['first-half', 'halftime', 'second-half', 'full-time'].includes(active.phase);
    if (!active || typeof active !== 'object' || !activeFixture ||
        !validPhase ||
        (activeFixture.status === 'live' && (!active.score || !Number.isFinite(active.score.home) || active.score.home < 0 || !Number.isFinite(active.score.away) || active.score.away < 0 || !Array.isArray(active.events))) ||
        activeFixture.status === 'scheduled' ||
        (activeFixture.status === 'finished' && active.phase !== 'full-time')) {
      throw new Error('A partida salva não corresponde ao calendário.');
    }
  } else if (liveFixtureCount > 0) {
    throw new Error('A partida ao vivo salva não tem estado correspondente.');
  }
  const selectedTeam = teams.find((team) => String(team.id) === String(teamId));
  if (!selectedTeam) throw new Error('O clube selecionado não existe nesta divisão.');
  const savedTeam = saved.team && typeof saved.team === 'object' && saved.team.id === teamId && saved.team.name ? saved.team : clubMetadata(selectedTeam);
  return { ...saved, version: 2, team: savedTeam, season };
}

const GOAL_FACTORS = Object.freeze({ balanced: 0.64, aggressive: 0.495, control: 0.755 });
const PITCH_X = { home: [8, 24, 24, 24, 24, 42, 48, 55, 70, 80, 70], away: [92, 76, 76, 76, 76, 58, 52, 45, 30, 20, 30] };
const PITCH_Y = [50, 20, 40, 60, 80, 50, 30, 70, 20, 50, 80];

function fixtureResultFor(matchId) {
  const seed = hash32(matchId);
  return { homeGoals: seed % 4, awayGoals: hash32(`${matchId}:away`) % 4 };
}

function deterministicAddedTime(matchId, half) {
  return 1 + (hash32(`${matchId}:added:${half}`) % (half === 1 ? 4 : 5));
}

function goalThreshold(tactic, side, userSide) {
  const posture = ['aggressive', 'balanced', 'control'].includes(tactic) ? tactic : 'balanced';
  const tacticBoost = posture === 'aggressive' ? 2 : posture === 'control' ? -1 : 0;
  const basePercent = side === userSide ? 2 + tacticBoost : 2;
  return Math.round(basePercent * GOAL_FACTORS[posture] * 100);
}

function goalAtMinute(matchId, tactic, side, userSide, clockMinute) {
  return (hash32(`${matchId}:goal:${side}:${clockMinute}`) % 10000) < goalThreshold(tactic, side, userSide);
}

export function simulateMatchGoals(matchId, tactic = 'balanced', userSide = 'home') {
  const score = { home: 0, away: 0 };
  const firstAdded = deterministicAddedTime(matchId, 1);
  const secondAdded = deterministicAddedTime(matchId, 2);
  const clockMinutes = [
    ...Array.from({ length: 45 + firstAdded }, (_, index) => index + 1),
    ...Array.from({ length: 45 + secondAdded }, (_, index) => index + 46),
  ];
  for (const minute of clockMinutes) {
    for (const side of ['home', 'away']) if (goalAtMinute(matchId, tactic, side, userSide, minute)) score[side] += 1;
  }
  return score;
}

function sourceTeamFor(campaign, teamId) {
  return allClubs.find((club) => club.league === campaign.leagueId && String(club.id) === String(teamId)) || null;
}

function nextTeamFixture(campaign, teamId, afterRound) {
  return campaign.season.fixtures
    .filter((fixture) => fixture.round > afterRound && (fixture.homeTeamId === teamId || fixture.awayTeamId === teamId))
    .sort((a, b) => a.round - b.round)[0] || null;
}

function fixtureLabel(campaign, fixture, teamId) {
  if (!fixture) return 'próxima partida';
  const opponentId = fixture.homeTeamId === teamId ? fixture.awayTeamId : fixture.homeTeamId;
  const opponent = campaign.season.teams.find((team) => team.id === opponentId);
  return `rodada ${fixture.round} · ${opponent?.shortName || opponent?.name || opponentId}`;
}

export function playerAvailability(campaign, playerId, fixture) {
  const saved = campaign.playerAvailability?.[playerId];
  if (saved?.type === 'injured' && Number(saved.matchesRemaining) > 0) {
    return { type: 'injured', matchesRemaining: Number(saved.matchesRemaining) };
  }
  if (saved?.type === 'suspended' && (!saved.suspensionMatchId || saved.suspensionMatchId === fixture.matchId)) {
    return { type: 'suspended', nextMatch: saved.nextMatch || fixtureLabel(campaign, fixture, fixture.homeTeamId) };
  }
  const discipline = campaign.playerDiscipline?.[playerId];
  if (discipline?.suspensionMatchId === fixture.matchId) {
    return { type: 'suspended', nextMatch: fixtureLabel(campaign, fixture, discipline.teamId || fixture.homeTeamId) };
  }
  return { type: 'available' };
}

function orderedRoster(campaign, fixture, teamId, includeUnavailable = false) {
  const source = sourceTeamFor(campaign, teamId);
  const roster = Array.isArray(source?.roster) ? source.roster : [];
  return roster.filter((player) => player?.id && player?.name)
    .map((player) => ({ ...player, id: String(player.id), name: String(player.name), positionAbbr: String(player.positionAbbr || '').toUpperCase() }))
    .filter((player) => includeUnavailable || playerAvailability(campaign, player.id, fixture).type === 'available')
    .sort((a, b) => hash32(`${fixture.matchId}:${teamId}:${a.id}`) - hash32(`${fixture.matchId}:${teamId}:${b.id}`));
}

function isGoalkeeper(player) {
  return [player?.positionAbbr, player?.position, player?.role].some((value) => ['G', 'GK', 'GOL', 'GOLEIRO', 'GOALKEEPER'].includes(String(value || '').trim().toUpperCase()));
}

function matchdayPosition(player) {
  const abbreviation = String(player?.positionAbbr || '').trim().toUpperCase();
  if (['G', 'GK', 'GOL'].includes(abbreviation)) return 'G';
  if (['D', 'DEF', 'ZAG', 'LD', 'LE', 'CB', 'RB', 'LB'].includes(abbreviation)) return 'D';
  if (['M', 'MID', 'MC', 'VOL', 'MEI'].includes(abbreviation)) return 'M';
  if (['F', 'FOR', 'ATA', 'PE', 'PD', 'ST', 'FW'].includes(abbreviation)) return 'F';
  const label = String(player?.position || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  if (/^(goleiro|goalkeeper|goalie|keeper|gk)$/.test(label)) return 'G';
  if (/^(zagueiro|defensor|defender|lateral|full.?back|center.?back|right.?back|left.?back)/.test(label)) return 'D';
  if (/^(meia|volante|meio.?campista|midfielder|midfield)/.test(label)) return 'M';
  if (/^(atacante|centroavante|ponta|extremo|forward|striker|winger)/.test(label)) return 'F';
  return '';
}

function hasValidMatchdaySquads(campaign, match, fixture) {
  return [['home', fixture.homeTeamId], ['away', fixture.awayTeamId]].every(([side, teamId]) => {
    const roster = sourceTeamFor(campaign, teamId)?.roster || [];
    const rosterIds = new Set(roster.map((player) => String(player.id)));
    const lineups = match.lineups?.[side]?.map(String);
    const benches = match.benches?.[side]?.map(String);
    const substitutedOut = new Set((match.substitutedOutIds || []).map(String));
    const eligibleKeepers = roster.filter((player) => {
      const id = String(player.id);
      return matchdayPosition(player) === 'G' && !lineups.includes(id) && !substitutedOut.has(id) &&
        !match.injuredPlayerIds?.includes(id) && !match.sentOffPlayerIds?.includes(id) &&
        (match.availabilityAtKickoff?.[id]?.type || playerAvailability(campaign, id, fixture).type) === 'available';
    });
    return Array.isArray(lineups) && lineups.length === 11 && new Set(lineups).size === 11 &&
      lineups.every((id) => rosterIds.has(id) && !substitutedOut.has(id)) && Array.isArray(benches) && benches.length <= 7 &&
      new Set(benches).size === benches.length && benches.every((id) => rosterIds.has(id) && !lineups.includes(id) && !substitutedOut.has(id)) &&
      isGoalkeeper(roster.find((player) => String(player.id) === String(lineups[0]))) &&
      (!eligibleKeepers.length || hasGoalkeeperOnBench(campaign, match, fixture, side, teamId));
  });
}

function hasGoalkeeperOnBench(campaign, match, fixture, side, teamId) {
  const roster = sourceTeamFor(campaign, teamId)?.roster || [];
  const lineups = match.lineups?.[side] || [];
  const benches = new Set((match.benches?.[side] || []).map(String));
  const substitutedOut = new Set((match.substitutedOutIds || []).map(String));
  const candidate = roster.find((player) => {
    const id = String(player.id);
    const kickoffStatus = match.availabilityAtKickoff?.[id]?.type;
    return matchdayPosition(player) === 'G' && !lineups.includes(id) && !substitutedOut.has(id) &&
      benches.has(id) && (kickoffStatus ? kickoffStatus === 'available' : playerAvailability(campaign, id, fixture).type === 'available');
  });
  return Boolean(candidate);
}

export function buildMatchdaySquad(campaign, fixture, teamId, includeUnavailable = false) {
  const roster = orderedRoster(campaign, fixture, teamId, includeUnavailable);
  const starters = [];
  const chosen = new Set();
  const goalkeeper = roster.find((player) => matchdayPosition(player) === 'G');
  if (!goalkeeper) return { squadIds: [], lineups: [], benches: [], missingGoalkeeper: true };
  starters.push(goalkeeper);
  chosen.add(goalkeeper.id);
  const pick = (position, count) => {
    for (const player of roster.filter((entry) => matchdayPosition(entry) === position)) {
      if (starters.length >= 11 || count <= 0) break;
      if (!chosen.has(player.id)) { starters.push(player); chosen.add(player.id); count -= 1; }
    }
  };
  pick('D', 4); pick('M', 3); pick('F', 3);
  for (const player of roster) {
    if (starters.length >= 11) break;
    if (!chosen.has(player.id)) { starters.push(player); chosen.add(player.id); }
  }
  const reservePool = roster.filter((player) => !chosen.has(player.id));
  const reserves = reservePool.slice(0, 7);
  const reserveGoalkeeper = reservePool.find((player) => matchdayPosition(player) === 'G' && playerAvailability(campaign, player.id, fixture).type === 'available');
  if (reserveGoalkeeper && !reserves.some((player) => matchdayPosition(player) === 'G')) {
    if (reserves.length < 7) reserves.push(reserveGoalkeeper);
    else reserves[reserves.length - 1] = reserveGoalkeeper;
  }
  return {
    squadIds: [...starters, ...reserves].map((player) => player.id),
    lineups: starters.map((player) => player.id),
    benches: reserves.map((player) => player.id),
    missingGoalkeeper: false,
  };
}

function hasVerifiedPortrait(player) {
  return typeof player.photoUrl === 'string' && /^https:\/\//i.test(player.photoUrl) &&
    typeof player.photoLicense === 'string' && player.photoLicense.trim() !== '' &&
    typeof player.photoCredit === 'string' && player.photoCredit.trim() !== '' &&
    typeof player.photoSource === 'string' && /^https:\/\//i.test(player.photoSource);
}

function genericMatchTeams(campaign, fixture) {
  const match = campaign.activeMatch?.matchId === fixture.matchId ? campaign.activeMatch : null;
  const makeTeam = (side, teamId) => {
    const seasonTeam = campaign.season.teams.find((team) => team.id === teamId);
    const sourceTeam = sourceTeamFor(campaign, teamId);
    const selection = buildMatchdaySquad(campaign, fixture, teamId);
    const squadIds = match?.squadIds?.[side] || selection.squadIds;
    const fieldIds = match?.lineups?.[side] || selection.lineups;
    const benchIds = match?.benches?.[side] || selection.benches;
    const field = new Set(fieldIds);
    const bench = new Set(benchIds);
    const substitutedOut = new Set((match?.substitutedOutIds || []).map(String));
    const players = squadIds.map((id, index) => {
      const player = sourceTeam?.roster?.find((entry) => String(entry.id) === String(id));
      if (!player) return null;
      const availability = playerAvailability(campaign, String(id), fixture);
      const matchDiscipline = match?.playerDiscipline?.[id] || {};
      const sentOff = Boolean(matchDiscipline.sentOff || match?.sentOffPlayerIds?.includes(id));
      const isInjuredNow = Boolean(match?.injuredPlayerIds?.includes(id));
      const lineupIndex = fieldIds.indexOf(id);
      const positionIndex = Math.max(0, lineupIndex);
      const fallbackX = side === 'home' ? 22 + (index % 4) * 5 : 78 - (index % 4) * 5;
      const fallbackY = 14 + (index % 7) * 12;
      const verifiedPortrait = hasVerifiedPortrait(player);
      return {
        id: String(player.id), name: String(player.name),
        number: String(player.shirtNumber || '—'),
        position: String(player.positionAbbr || player.position || 'Posição não detalhada'),
        role: String(player.position || 'Posição não detalhada'),
        ...(verifiedPortrait ? { photoUrl: player.photoUrl, photoLicense: player.photoLicense, photoCredit: player.photoCredit, photoSource: player.photoSource } : {}),
        x: lineupIndex >= 0 ? PITCH_X[side][positionIndex] : fallbackX,
        y: lineupIndex >= 0 ? PITCH_Y[positionIndex] : fallbackY,
        onField: field.has(id) && !substitutedOut.has(String(id)) && availability.type === 'available' && !sentOff && !isInjuredNow,
        onBench: bench.has(id) && !substitutedOut.has(String(id)) && availability.type === 'available' && !sentOff,
        team: side, teamId, availability,
        yellowCardsThisMatch: Number(matchDiscipline.yellowCardsThisMatch || 0),
        redCard: sentOff,
        discipline: { yellowCardsThisMatch: Number(matchDiscipline.yellowCardsThisMatch || 0), sentOff, suspendedNextMatch: matchDiscipline.suspendedNextMatch || '' },
        fitness: 82,
      };
    }).filter(Boolean);
    return {
      id: teamId, name: seasonTeam?.name || sourceTeam?.name || teamId,
      short: seasonTeam?.abbreviation || sourceTeam?.abbreviation || seasonTeam?.shortName || '—',
      crestUrl: sourceTeam?.crestUrl || seasonTeam?.crestUrl || '',
      players,
    };
  };
  return {
    home: makeTeam('home', fixture.homeTeamId),
    away: makeTeam('away', fixture.awayTeamId),
  };
}
function fixtureForActiveMatch(campaign) {
  if (!campaign?.activeMatch) return null;
  const matchId = campaign.activeMatch.matchId;
  return matchId ? campaign.season.fixtures.find((fixture) => fixture.matchId === matchId) || null : null;
}

function currentRound(campaign) {
  const live = fixtureForActiveMatch(campaign);
  if (live && live.status !== 'finished') return live.round;
  for (let round = 1; round <= 38; round += 1) {
    if (campaign.season.fixtures.some((fixture) => fixture.round === round && fixture.status !== 'finished')) return round;
  }
  return 38;
}

function nextFixtureDisciplineLabel(campaign, fixture, teamId) {
  const next = nextTeamFixture(campaign, teamId, fixture.round);
  return fixtureLabel(campaign, next, teamId);
}

function decrementInjury(campaign, playerId) {
  const saved = campaign.playerAvailability?.[playerId];
  if (saved?.type !== 'injured') return;
  const remaining = Math.max(0, Number(saved.matchesRemaining) - 1);
  if (remaining === 0) delete campaign.playerAvailability[playerId];
  else campaign.playerAvailability[playerId] = { type: 'injured', matchesRemaining: remaining };
}

export function applyMatchDiscipline(campaign, fixture, match) {
  if (match.disciplineCommitted) return false;
  campaign.playerAvailability ||= {};
  campaign.playerDiscipline ||= {};
  campaign.settledStatusFixtures ||= [];
  const cards = new Map();
  for (const event of match.events || []) {
    const type = String(event.type || '').toLowerCase();
    if (!event.playerId) continue;
    if (!cards.has(event.playerId)) cards.set(event.playerId, { yellows: 0, red: false });
    const record = cards.get(event.playerId);
    if (['yellow-card', 'yellow_card', 'yellow', 'second-yellow-red', 'second_yellow_red'].includes(type)) record.yellows += 1;
    if (['red-card', 'red_card', 'red', 'second-yellow-red', 'second_yellow_red'].includes(type)) record.red = true;
  }
  for (const teamId of [fixture.homeTeamId, fixture.awayTeamId]) {
    const source = sourceTeamFor(campaign, teamId);
    for (const player of source?.roster || []) {
      const playerId = String(player.id);
      if (match.availabilityAtKickoff?.[playerId]?.type === 'injured') decrementInjury(campaign, playerId);
      const savedAvailability = campaign.playerAvailability[playerId];
      if (savedAvailability?.type === 'suspended' && (!savedAvailability.suspensionMatchId || savedAvailability.suspensionMatchId === fixture.matchId)) {
        delete campaign.playerAvailability[playerId];
      }
      const discipline = campaign.playerDiscipline[playerId] || { teamId, yellowCardsAccumulated: 0, suspensionMatchId: null, suspendedNextMatch: '' };
      if (discipline.suspensionMatchId === fixture.matchId) {
        discipline.suspensionMatchId = null;
        discipline.suspendedNextMatch = '';
        discipline.yellowCardsAccumulated = 0;
      }
      const card = cards.get(playerId);
      if (!card || (!card.yellows && !card.red)) {
        campaign.playerDiscipline[playerId] = discipline;
        continue;
      }
      discipline.teamId = teamId;
      discipline.yellowCardsAccumulated = Number(discipline.yellowCardsAccumulated || 0) + card.yellows;
      if (card.red || discipline.yellowCardsAccumulated >= 2) {
        const nextFixture = nextTeamFixture(campaign, teamId, fixture.round);
        const nextMatch = fixtureLabel(campaign, nextFixture, teamId);
        discipline.suspensionMatchId = nextFixture?.matchId || null;
        discipline.suspendedNextMatch = nextFixture ? nextMatch : '';
        discipline.yellowCardsAccumulated = 0;
        const liveDiscipline = match.playerDiscipline?.[playerId] || {};
        match.playerDiscipline ||= {};
        match.playerDiscipline[playerId] = { ...liveDiscipline, suspendedNextMatch: discipline.suspendedNextMatch };
        if (nextFixture) {
          appendUniqueEvent(match, {
            id: `suspension:${fixture.matchId}:${playerId}`, minute: match.minute, stoppageMinute: match.stoppageMinute || 0,
            type: 'suspension-next-match', team: teamId === fixture.homeTeamId ? 'home' : 'away', teamId,
            playerId, description: `${player.name} fica suspenso para ${nextMatch}.`,
          });
        }
      }
      campaign.playerDiscipline[playerId] = discipline;
    }
  }
  match.disciplineCommitted = true;
  if (!campaign.settledStatusFixtures.includes(fixture.matchId)) campaign.settledStatusFixtures.push(fixture.matchId);
  return true;
}

function settleSilentFixtureAvailability(campaign, fixture) {
  campaign.playerAvailability ||= {};
  campaign.playerDiscipline ||= {};
  campaign.settledStatusFixtures ||= [];
  if (campaign.settledStatusFixtures.includes(fixture.matchId)) return;
  for (const teamId of [fixture.homeTeamId, fixture.awayTeamId]) {
    for (const player of sourceTeamFor(campaign, teamId)?.roster || []) {
      const playerId = String(player.id);
      decrementInjury(campaign, playerId);
      const discipline = campaign.playerDiscipline[playerId];
      if (discipline?.suspensionMatchId === fixture.matchId) {
        discipline.suspensionMatchId = null;
        discipline.suspendedNextMatch = '';
        discipline.yellowCardsAccumulated = 0;
      }
      const savedAvailability = campaign.playerAvailability[playerId];
      if (savedAvailability?.type === 'suspended' && (!savedAvailability.suspensionMatchId || savedAvailability.suspensionMatchId === fixture.matchId)) delete campaign.playerAvailability[playerId];
    }
  }
  campaign.settledStatusFixtures.push(fixture.matchId);
}

function appendUniqueEvent(match, event) {
  if (match.events.some((entry) => entry.id === event.id)) return false;
  match.events.push(event);
  return true;
}

export function appendMinuteEvents(campaign) {
  const match = campaign.activeMatch;
  const fixture = fixtureForActiveMatch(campaign);
  if (!match || !fixture || match.phase === 'halftime' || match.phase === 'full-time') return;
  const clockMinute = match.minute + (match.stoppageMinute || 0);
  if (clockMinute < 1) return;
  const half = match.phase === 'second-half' ? '2' : '1';
  const idBase = `${fixture.matchId}:${half}:${clockMinute}`;
  const tactic = match.tactic || 'balanced';
  const userSide = fixture.homeTeamId === campaign.teamId ? 'home' : 'away';
  const teams = genericMatchTeams(campaign, fixture);
  match.playerDiscipline ||= {};
  match.sentOffPlayerIds ||= [];
  match.injuredPlayerIds ||= [];
  campaign.playerAvailability ||= {};

  for (const side of ['home', 'away']) {
    const teamId = side === 'home' ? fixture.homeTeamId : fixture.awayTeamId;
    const club = campaign.season.teams.find((team) => team.id === teamId);
    const onField = teams[side].players.filter((player) => player.onField && player.availability.type === 'available');
    const sameMinuteGoal = match.events.some((event) => event.type === 'goal' && (event.team === side || event.teamId === teamId) && Number(event.minute) === Number(match.minute) && Number(event.stoppageMinute || 0) === Number(match.stoppageMinute || 0));
    if (goalAtMinute(fixture.matchId, tactic, side, userSide, clockMinute) && onField.length && !sameMinuteGoal) {
      const scorer = onField[hash32(`${idBase}:scorer:${side}`) % onField.length];
      const assistOptions = onField.filter((player) => player.id !== scorer.id);
      const assist = assistOptions.length ? assistOptions[hash32(`${idBase}:assist:${side}`) % assistOptions.length] : null;
      const inserted = appendUniqueEvent(match, {
        id: `goal:${idBase}:${side}`, minute: match.minute, stoppageMinute: match.stoppageMinute || 0,
        type: 'goal', team: side, teamId, playerId: scorer.id, ...(assist ? { assistPlayerId: assist.id } : {}),
        description: `${scorer.name} marca${assist ? ` após assistência de ${assist.name}` : ''} para ${club?.name || 'sua equipe'}.`,
      });
      if (inserted) match.score[side] += 1;
    }

    const guaranteedCardMinute = 10 + (hash32(`${fixture.matchId}:guaranteed-card-minute`) % 81);
    const guaranteedCardSide = hash32(`${fixture.matchId}:guaranteed-card-side`) % 2 ? 'home' : 'away';
    const guaranteedDirectRed = hash32(`${fixture.matchId}:guaranteed-straight-red`) % 50 === 0;
    const guaranteedDirectRedMinute = 10 + (hash32(`${fixture.matchId}:guaranteed-straight-red-minute`) % 81);
    const guaranteedDirectRedSide = hash32(`${fixture.matchId}:guaranteed-straight-red-side`) % 2 ? 'home' : 'away';
    const forceDirectRedNow = guaranteedDirectRed && clockMinute === guaranteedDirectRedMinute && side === guaranteedDirectRedSide;
    const cardRoll = hash32(`${fixture.matchId}:card:${side}:${clockMinute}`) % 1000;
    if (onField.length && (cardRoll < 23 || (clockMinute === guaranteedCardMinute && side === guaranteedCardSide) || forceDirectRedNow)) {
      const cautioned = onField.filter((player) => Number(match.playerDiscipline[player.id]?.yellowCardsThisMatch || 0) === 1);
      const secondYellow = !forceDirectRedNow && cautioned.length > 0 && hash32(`${idBase}:second-yellow:${side}`) % 100 < 24;
      const availableForFirst = onField.filter((player) => Number(match.playerDiscipline[player.id]?.yellowCardsThisMatch || 0) === 0);
      const cardPool = secondYellow ? cautioned : availableForFirst.length ? availableForFirst : cautioned;
      const recipient = cardPool[hash32(`${idBase}:card-player:${side}`) % cardPool.length];
      if (recipient) {
        const prior = match.playerDiscipline[recipient.id] || { yellowCardsThisMatch: 0, sentOff: false };
        const straightRed = forceDirectRedNow || (!secondYellow && hash32(`${idBase}:straight-red:${side}`) % 1000 < 8);
        const type = secondYellow ? 'second-yellow-red' : straightRed ? 'red-card' : 'yellow-card';
        const yellowCardsThisMatch = prior.yellowCardsThisMatch + (type === 'yellow-card' || type === 'second-yellow-red' ? 1 : 0);
        const sentOff = type === 'red-card' || type === 'second-yellow-red';
        match.playerDiscipline[recipient.id] = { ...prior, yellowCardsThisMatch, sentOff };
        if (sentOff && !match.sentOffPlayerIds.includes(recipient.id)) match.sentOffPlayerIds.push(recipient.id);
        const detail = type === 'second-yellow-red'
          ? `${recipient.name} recebe o segundo amarelo e é expulso.`
          : type === 'red-card' ? `${recipient.name} recebe cartão vermelho e deixa a partida.`
            : `${recipient.name} recebe cartão amarelo.`;
        appendUniqueEvent(match, {
          id: `card:${idBase}:${side}`, minute: match.minute, stoppageMinute: match.stoppageMinute || 0,
          type, team: side, teamId, playerId: recipient.id, description: detail,
        });
      }
    }

    const guaranteedCornerMinute = 1 + (hash32(`${fixture.matchId}:guaranteed-corner-minute`) % 90);
    const guaranteedCornerSide = hash32(`${fixture.matchId}:guaranteed-corner-side`) % 2 ? 'home' : 'away';
    const cornerRoll = hash32(`${fixture.matchId}:corner:${side}:${clockMinute}`) % 1000;
    if (onField.length && (cornerRoll < 54 || (clockMinute === guaranteedCornerMinute && side === guaranteedCornerSide))) {
      const taker = onField[hash32(`${idBase}:corner-player:${side}`) % onField.length];
      appendUniqueEvent(match, {
        id: `corner:${idBase}:${side}`, minute: match.minute, stoppageMinute: match.stoppageMinute || 0,
        type: 'corner', team: side, teamId, playerId: taker.id,
        description: `${taker.name} ganha escanteio para ${club?.name || 'sua equipe'}.`,
      });
    }

    const injuryRoll = hash32(`${fixture.matchId}:injury:${side}:${clockMinute}`) % 10000;
    if (onField.length && injuryRoll < 8) {
      const candidate = onField[hash32(`${idBase}:injury-player:${side}`) % onField.length];
      if (!match.injuredPlayerIds.includes(candidate.id)) {
        match.injuredPlayerIds.push(candidate.id);
        campaign.playerAvailability[candidate.id] = { type: 'injured', matchesRemaining: 1 };
        appendUniqueEvent(match, {
          id: `injury:${idBase}:${side}`, minute: match.minute, stoppageMinute: match.stoppageMinute || 0,
          type: 'injury', team: side, teamId, playerId: candidate.id,
          description: `${candidate.name} sofre lesão e deixa o campo; retorno previsto após um jogo.`,
        });
      }
    }
  }

  const commentaryRoll = hash32(`${idBase}:commentary`) % 5;
  const notes = ['A equipe recompõe as linhas e disputa a segunda bola.', 'O jogo ganha intensidade na faixa central.', 'Boa circulação de bola, sem espaço para finalizar.', 'A defesa afasta o cruzamento e sai jogando.', 'O árbitro acompanha de perto a disputa.'];
  appendUniqueEvent(match, { id: `commentary:${idBase}`, minute: match.minute, stoppageMinute: match.stoppageMinute || 0, type: 'commentary', team: 'home', teamId: fixture.homeTeamId, description: notes[commentaryRoll] });
}

function matchStateForRadar(campaign) {
  const match = campaign.activeMatch;
  const fixture = fixtureForActiveMatch(campaign);
  if (!match || !fixture) return null;
  const nextFixture = nextTeamFixture(campaign, campaign.teamId, fixture.round);
  return {
    phase: match.phase === 'full-time' ? 'full-time' : match.phase,
    minute: match.minute,
    stoppageMinute: match.stoppageMinute || 0,
    score: { home: match.score.home, away: match.score.away },
    speed: match.speed === 2 ? 2 : 1,
    isPaused: Boolean(match.isPaused || match.phase === 'halftime' || match.phase === 'full-time'),
    pauseReason: match.pauseReason || '',
    round: fixture.round,
    teams: genericMatchTeams(campaign, fixture),
    nextMatch: fixtureLabel(campaign, nextFixture, campaign.teamId),
    events: match.events,
    maxSubstitutions: 5,
    substitutionsUsed: Number.isInteger(match.substitutionsUsed) ? match.substitutionsUsed : match.events.filter((event) => event.type === 'substitution').length,
    formation: '4-3-3',
    style: match.tactic === 'aggressive' ? 'PRESSÃO' : match.tactic === 'control' ? 'CONTROLE' : 'EQUILÍBRIO',
    venue: '',
    match: { venue: '' },
  };
}

const LEGACY_PLAYER_LABELS = ['Guardião', 'Lateral', 'Zagueiro', 'Defensor', 'Canhoto', 'Volante', 'Armador', 'Meia', 'Extremo', 'Atacante', 'Ponta', 'Reserva', 'Ala', 'Defensor', 'Lateral', 'Volante', 'Meia', 'Atacante'];

function legacyRosterId(id, teamId, pool) {
  const value = String(id || '');
  const prefix = `sim-${teamId}-`;
  if (!value.startsWith(prefix)) return pool.includes(value) ? value : null;
  const index = Number(value.slice(prefix.length)) - 1;
  return Number.isInteger(index) && index >= 0 && index < pool.length ? pool[index] : null;
}

export function migrateActiveMatch(campaign) {
  const match = campaign?.activeMatch;
  const fixture = fixtureForActiveMatch(campaign);
  if (!match || !fixture || fixture.status !== 'live') return false;
  const hasLegacyIds = [...(match.lineups?.home || []), ...(match.lineups?.away || []), ...(match.benches?.home || []), ...(match.benches?.away || [])].some((id) => String(id).startsWith('sim-'));
  if (match.rosterVersion === 1 && !hasLegacyIds && hasValidMatchdaySquads(campaign, match, fixture)) return false;

  match.lineups ||= {};
  match.benches ||= {};
  match.squadIds ||= {};
  const oldNames = new Map();
  const legacyIds = new Map();
  const migratedSubstitutedOutIds = new Set();
  const sides = [['home', fixture.homeTeamId], ['away', fixture.awayTeamId]];
  for (const [side, teamId] of sides) {
    const selection = buildMatchdaySquad(campaign, fixture, teamId, true);
    if (selection.squadIds.length < 18) continue;
    const pool = selection.squadIds;
    for (let index = 0; index < pool.length; index += 1) {
      const oldId = `sim-${teamId}-${index + 1}`;
      const oldName = `${LEGACY_PLAYER_LABELS[index]} ${index + 1} · ${side === 'home' ? 'Casa' : 'Visitante'}`;
      const source = sourceTeamFor(campaign, teamId)?.roster?.find((player) => String(player.id) === pool[index]);
      if (source) oldNames.set(oldName, String(source.name));
      oldNames.set(oldId, pool[index]);
      legacyIds.set(oldId, pool[index]);
    }
    const substitutedOut = new Set((match.substitutedOutIds || [])
      .map((id) => legacyRosterId(id, teamId, pool))
      .filter(Boolean));
    for (const event of Array.isArray(match.events) ? match.events : []) {
      const eventSide = event.team === 'away' || event.teamId === fixture.awayTeamId ? 'away' : 'home';
      if (event.type !== 'substitution' || eventSide !== side) continue;
      const explicitOutId = event.playerOutId ? legacyRosterId(event.playerOutId, teamId, pool) : null;
      if (explicitOutId) substitutedOut.add(explicitOutId);
      let description = String(event.description || '');
      for (const [legacyName, realName] of oldNames) description = description.split(legacyName).join(realName);
      const outgoingName = description.match(/\bno lugar de\s+(.+?)(?:[.!]|$)/i)?.[1]?.trim();
      const outgoing = sourceTeamFor(campaign, teamId)?.roster?.find((player) => String(player.name).trim() === outgoingName);
      if (outgoing && pool.includes(String(outgoing.id))) substitutedOut.add(String(outgoing.id));
    }
    substitutedOut.forEach((id) => migratedSubstitutedOutIds.add(String(id)));
    const mapIds = (ids, fallback) => {
      const mapped = (Array.isArray(ids) ? ids : fallback).map((id) => legacyRosterId(id, teamId, pool)).filter(Boolean);
      return mapped.length ? [...new Set(mapped)] : [...fallback];
    };
    let lineups = mapIds(match.lineups[side], selection.lineups).filter((id) => !substitutedOut.has(String(id)));
    if (lineups.length !== 11) {
      lineups = [...new Set([...lineups, ...selection.lineups, ...selection.squadIds]
        .filter((id) => !substitutedOut.has(String(id))))].slice(0, 11);
    }
    let benches = mapIds(match.benches[side], selection.benches)
      .filter((id) => !lineups.includes(id) && !substitutedOut.has(String(id)));
    if (benches.length < 7) {
      benches = [...benches, ...pool.filter((id) => !lineups.includes(id) && !benches.includes(id) && !substitutedOut.has(String(id)))
        .slice(0, 7 - benches.length)];
    }
    const rosterPlayer = (id) => sourceTeamFor(campaign, teamId)?.roster?.find((player) => String(player.id) === String(id));
    let goalkeeperIndex = lineups.findIndex((id) => isGoalkeeper(rosterPlayer(id)));
    if (goalkeeperIndex < 0) {
      goalkeeperIndex = benches.findIndex((id) => isGoalkeeper(rosterPlayer(id)));
      if (goalkeeperIndex >= 0) {
        const [goalkeeperId] = benches.splice(goalkeeperIndex, 1);
        benches.push(lineups[0]);
        lineups[0] = goalkeeperId;
      } else {
        lineups = [...selection.lineups];
      }
    } else if (goalkeeperIndex > 0) {
      [lineups[0], lineups[goalkeeperIndex]] = [lineups[goalkeeperIndex], lineups[0]];
    }
    const eligibleReserveGoalkeeper = selection.squadIds.find((id) => {
      const idText = String(id);
      const kickoffStatus = match.availabilityAtKickoff?.[idText]?.type;
      return isGoalkeeper(rosterPlayer(id)) && !lineups.includes(idText) && !substitutedOut.has(idText) &&
        (kickoffStatus ? kickoffStatus === 'available' : playerAvailability(campaign, idText, fixture).type === 'available');
    });
    if (eligibleReserveGoalkeeper && !benches.some((id) => String(id) === String(eligibleReserveGoalkeeper))) {
      if (benches.length < 7) benches.push(eligibleReserveGoalkeeper);
      else benches[benches.length - 1] = eligibleReserveGoalkeeper;
    }
    match.lineups[side] = lineups.slice(0, 11);
    match.benches[side] = benches.slice(0, 7);
    match.squadIds[side] = pool;
  }
  match.substitutedOutIds = [...migratedSubstitutedOutIds];
  match.playerDiscipline ||= {};
  match.sentOffPlayerIds ||= [];
  match.injuredPlayerIds ||= [];
  match.availabilityAtKickoff ||= {};
  match.events = (Array.isArray(match.events) ? match.events : []).map((event) => {
    const side = event.team === 'away' || event.teamId === fixture.awayTeamId ? 'away' : 'home';
    const teamId = side === 'home' ? fixture.homeTeamId : fixture.awayTeamId;
    const pool = match.squadIds[side] || [];
    const next = { ...event };
    if (next.playerId) next.playerId = legacyRosterId(next.playerId, teamId, pool) || next.playerId;
    if (next.assistPlayerId) next.assistPlayerId = legacyRosterId(next.assistPlayerId, teamId, pool) || next.assistPlayerId;
    if (typeof next.description === 'string') {
      for (const [legacyName, realName] of oldNames) next.description = next.description.split(legacyName).join(realName);
    }
    if (next.type === 'goal' && next.playerId) {
      const scorer = sourceTeamFor(campaign, teamId)?.roster?.find((player) => String(player.id) === String(next.playerId));
      const assist = sourceTeamFor(campaign, teamId)?.roster?.find((player) => String(player.id) === String(next.assistPlayerId));
      if (scorer) next.description = `${scorer.name} marca${assist ? ` após assistência de ${assist.name}` : ''} para ${campaign.season.teams.find((team) => team.id === teamId)?.name || teamId}.`;
    }
    return next;
  });
  const remapId = (id) => legacyIds.get(String(id)) || String(id);
  match.sentOffPlayerIds = [...new Set(match.sentOffPlayerIds.map(remapId))];
  match.injuredPlayerIds = [...new Set(match.injuredPlayerIds.map(remapId))];
  match.substitutedOutIds = [...new Set(match.substitutedOutIds.map(remapId))];
  match.playerDiscipline = Object.fromEntries(Object.entries(match.playerDiscipline).map(([id, value]) => [remapId(id), value]));
  match.availabilityAtKickoff = Object.fromEntries(Object.entries(match.availabilityAtKickoff).map(([id, value]) => [remapId(id), value]));
  for (const recordName of ['playerAvailability', 'playerDiscipline']) {
    campaign[recordName] ||= {};
    for (const [oldId, newId] of legacyIds) {
      if (!Object.prototype.hasOwnProperty.call(campaign[recordName], oldId)) continue;
      if (!Object.prototype.hasOwnProperty.call(campaign[recordName], newId)) campaign[recordName][newId] = campaign[recordName][oldId];
      delete campaign[recordName][oldId];
    }
  }
  const injuredThisMatch = new Set([...match.injuredPlayerIds, ...match.events.filter((event) => event.type === 'injury' && event.playerId).map((event) => String(event.playerId))]);
  for (const [, teamId] of sides) {
    for (const player of sourceTeamFor(campaign, teamId)?.roster || []) {
      const playerId = String(player.id);
      if (!Object.prototype.hasOwnProperty.call(match.availabilityAtKickoff, playerId)) {
        match.availabilityAtKickoff[playerId] = injuredThisMatch.has(playerId) ? { type: 'available' } : playerAvailability(campaign, playerId, fixture);
      }
      if (!match.playerDiscipline[playerId]) {
        const prior = campaign.playerDiscipline[playerId] || {};
        match.playerDiscipline[playerId] = { yellowCardsThisMatch: 0, yellowCardsAccumulated: Number(prior.yellowCardsAccumulated) || 0, sentOff: match.sentOffPlayerIds.includes(playerId), suspendedNextMatch: prior.suspendedNextMatch || '' };
      }
    }
  }
  match.rosterVersion = 1;
  return true;
}

export function mountRealSeasonPage(target, options = {}) {
  const root = typeof target === 'string' ? document.querySelector(target) : target;
  if (!root) throw new Error(`Container da temporada não encontrado: ${String(target)}`);
  if (!root.ownerDocument) throw new TypeError('O destino precisa ser um elemento DOM.');

  let store = loadStore();
  let leagueId = VALID_LEAGUES.has(options.leagueId) ? options.leagueId : 'bra.1';
  let selectedTeamId = options.selectedTeamId ? String(options.selectedTeamId) : '';
  let campaign = null;
  let activeCampaignKey = '';
  let invalidSavedCampaignKey = '';
  let invalidSavedCampaignMessage = '';
  let radar = null;
  let timer = null;
  let showLiveMatch = true;
  let destroyed = false;
  let pendingPenalty = null;
  let notice = '';
  let finishRenderTimer = null;
  let stylesLink = null;

  const documentRef = root.ownerDocument;
  const style = documentRef.createElement('style');
  style.dataset.realSeasonStyles = 'true';
  style.textContent = `
    .rsm-page{--rsm-ink:#eaf1ff;--rsm-muted:#9ba9c1;--rsm-panel:#111a2b;--rsm-line:#29354a;--rsm-accent:#b8f06b;box-sizing:border-box;color:var(--rsm-ink);font:14px/1.45 Inter,system-ui,-apple-system,Segoe UI,sans-serif;background:radial-gradient(ellipse at top right,#193247 0,transparent 48%),#0a101b;min-height:100%;padding:clamp(16px,3vw,32px);border-radius:18px}.rsm-page *{box-sizing:border-box}.rsm-page button,.rsm-page select{font:inherit}.rsm-header{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;margin:0 auto 22px;max-width:1440px}.rsm-kicker{font-size:11px;letter-spacing:.16em;color:var(--rsm-accent);font-weight:800}.rsm-title{font-size:clamp(25px,4vw,38px);line-height:1.1;margin:5px 0}.rsm-subtitle{color:var(--rsm-muted);margin:0}.rsm-actions{display:flex;gap:9px;flex-wrap:wrap;justify-content:flex-end}.rsm-button{border:1px solid var(--rsm-line);color:var(--rsm-ink);background:#18243a;border-radius:10px;padding:10px 14px;cursor:pointer;font-weight:700}.rsm-button:hover{border-color:var(--rsm-accent)}.rsm-button--primary{background:var(--rsm-accent);border-color:var(--rsm-accent);color:#101728}.rsm-button:disabled{opacity:.45;cursor:not-allowed}.rsm-grid{max-width:1440px;margin:auto;display:grid;grid-template-columns:minmax(250px,330px) minmax(0,1fr);gap:18px}.rsm-card{background:linear-gradient(145deg,#141f33,#101827);border:1px solid var(--rsm-line);border-radius:15px;padding:18px;box-shadow:0 14px 36px #0002}.rsm-card h2,.rsm-card h3{margin:0 0 13px}.rsm-label{display:block;color:var(--rsm-muted);font-weight:750;font-size:11px;letter-spacing:.1em;margin:14px 0 6px}.rsm-select{width:100%;background:#0c1422;color:var(--rsm-ink);border:1px solid #35435b;border-radius:9px;padding:12px}.rsm-create{width:100%;margin-top:15px}.rsm-warning{margin-top:14px;border:1px solid #776334;background:#3a301a;color:#f4dda0;border-radius:10px;padding:12px;font-size:12px}.rsm-main{min-width:0}.rsm-roundbar{display:flex;justify-content:space-between;gap:12px;align-items:center;margin-bottom:14px}.rsm-roundbar strong{font-size:18px}.rsm-roundbar span,.rsm-muted{color:var(--rsm-muted)}.rsm-fixture-list{display:grid;gap:8px}.rsm-fixture{display:grid;grid-template-columns:50px minmax(0,1fr) auto;gap:10px;align-items:center;padding:10px 12px;background:#0c1422;border:1px solid #202c40;border-radius:10px}.rsm-fixture.is-user{border-color:#8ab64c;background:#18251e}.rsm-fixture.is-live{border-color:#c74f59}.rsm-fixture__round{font-size:10px;letter-spacing:.08em;color:var(--rsm-muted)}.rsm-fixture__teams{font-weight:700}.rsm-fixture__score{font-variant-numeric:tabular-nums;font-weight:850;white-space:nowrap}.rsm-status{font-size:10px;color:var(--rsm-muted);text-transform:uppercase;letter-spacing:.08em}.rsm-standings{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}.rsm-standings th,.rsm-standings td{padding:8px 7px;border-bottom:1px solid #263249;text-align:right}.rsm-standings th{font-size:10px;color:var(--rsm-muted);letter-spacing:.07em}.rsm-standings th:nth-child(2),.rsm-standings td:nth-child(2){text-align:left}.rsm-standings tr.is-user{color:var(--rsm-accent);font-weight:800}.rsm-table-wrap{overflow:auto}.rsm-columns{display:grid;grid-template-columns:minmax(260px,1fr) minmax(340px,1.3fr);gap:16px}.rsm-alert{padding:12px;border-radius:10px;margin:0 0 14px;background:#18273a;border:1px solid #334761}.rsm-alert--success{background:#182d20;border-color:#4f8052;color:#c7f5bd}.rsm-tactics{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.rsm-tactics .rsm-button{flex:1}.rsm-playoff-tie{padding:12px;border:1px solid var(--rsm-line);border-radius:10px;margin:10px 0;background:#0c1422}.rsm-playoff-leg{display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px solid #273249}.rsm-playoff-leg:last-child{border-bottom:0}.rsm-danger{color:#ffb3b3}.rsm-generic-note{background:#3a301a;border-color:#776334;color:#f4dda0}.rsm-radar-host{min-width:0}.rsm-radar-host .lmr-shell{font-family:inherit}.rsm-live-exit{margin:0 auto 14px;max-width:1440px}.rsm-live-return{margin:0 0 14px}.rsm-empty{color:var(--rsm-muted);text-align:center;padding:22px}.rsm-toast{color:#f3d78a;margin:8px 0}.rsm-footnote{font-size:11px;color:var(--rsm-muted);margin:10px 0 0}
    @media(max-width:900px){.rsm-grid,.rsm-columns{grid-template-columns:1fr}.rsm-header{display:block}.rsm-actions{justify-content:flex-start;margin-top:14px}.rsm-fixture{grid-template-columns:42px minmax(0,1fr) auto}}
  `;
  root.appendChild(style);
  stylesLink = documentRef.createElement('link');
  stylesLink.rel = 'stylesheet';
  stylesLink.href = new URL('./components/live-match-radar/live-match-radar.css', import.meta.url).href;
  stylesLink.dataset.realSeasonRadarStyles = 'true';
  root.appendChild(stylesLink);

  function persist() {
    if (campaign && activeCampaignKey) store.campaigns[activeCampaignKey] = campaign;
    saveStore(store);
  }

  function destroyRadar() {
    if (radar) {
      radar.destroy();
      radar = null;
    }
  }

  function stopTimer() {
    if (timer !== null) globalThis.clearInterval(timer);
    timer = null;
  }

  function selectedClub() {
    return clubsFor(leagueId).find((club) => club.id === selectedTeamId) || clubsFor(leagueId)[0] || null;
  }

  function useCampaignForSelection() {
    stopTimer();
    showLiveMatch = true;
    destroyRadar();
    campaign = null;
  activeCampaignKey = '';
  pendingPenalty = null;
  const club = selectedClub();
  if (!club) return;
  selectedTeamId = club.id;
  const seasonId = `${SEASON_YEAR}-${leagueId}-${selectedTeamId}-${CALENDAR_VERSION}`;
    const key = campaignKey(leagueId, selectedTeamId, seasonId);
    activeCampaignKey = key;
    invalidSavedCampaignKey = '';
    invalidSavedCampaignMessage = '';
    const saved = store.campaigns[key] || null;
    if (saved) {
      try {
        const clubs = clubsFor(leagueId);
        const teams = clubs.map(({ id, name, shortName, abbreviation, crestUrl }) => ({ id, name, shortName, abbreviation, crestUrl }));
        campaign = validateSavedCampaign(saved, { seasonId, leagueId, teamId: selectedTeamId, teams, officialCalendar: CBF_BASIC_CALENDARS_2026[leagueId] });
        campaign.playerAvailability ||= {};
        campaign.playerDiscipline ||= {};
        campaign.settledStatusFixtures ||= [];
        const migratedActiveMatch = migrateActiveMatch(campaign);
        const activeFixture = fixtureForActiveMatch(campaign);
        if (activeFixture?.status === 'live' && !hasValidMatchdaySquads(campaign, campaign.activeMatch, activeFixture)) {
          throw new Error('A escalação salva continua inválida mesmo após a recuperação.');
        }
        if (migratedActiveMatch) persist();
        if (activeFixture?.status === 'live' && campaign.activeMatch?.phase === 'full-time') finishUserMatch();
      } catch (error) {
        campaign = null;
        invalidSavedCampaignKey = key;
        invalidSavedCampaignMessage = String(error?.message || 'A campanha salva não passou pela validação.');
        notice = `A campanha salva não abriu (${invalidSavedCampaignMessage}). Ela será preservada se você criar uma nova.`;
      }
    }
    if (campaign?.pendingPenalty) pendingPenalty = campaign.pendingPenalty;
  }

  function createOrResumeCampaign() {
    if (campaign) {
      notice = 'Temporada retomada. O calendário e os resultados anteriores foram preservados.';
      showLiveMatch = Boolean(fixtureForActiveMatch(campaign)?.status === 'live');
      resumeLiveMatch();
      render();
      return;
    }
    const clubs = clubsFor(leagueId);
    const club = clubs.find((entry) => entry.id === selectedTeamId) || clubs[0];
    if (!club || clubs.length !== 20) {
      notice = 'O bundle não contém exatamente 20 clubes para esta divisão.';
      render();
      return;
    }
    selectedTeamId = club.id;
    const seasonId = `${SEASON_YEAR}-${leagueId}-${selectedTeamId}-${CALENDAR_VERSION}`;
    activeCampaignKey = campaignKey(leagueId, selectedTeamId, seasonId);
    const preserveInvalidSave = invalidSavedCampaignKey === activeCampaignKey && Boolean(store.campaigns[activeCampaignKey]);
    const existing = preserveInvalidSave ? null : store.campaigns[activeCampaignKey] || null;
    const teams = clubs.map(({ id, name, shortName, abbreviation, crestUrl }) => ({ id, name, shortName, abbreviation, crestUrl }));
    const season = SeasonEngine.ensureSeason(existing?.season || null, { seasonId, leagueId, teams, officialCalendar: CBF_BASIC_CALENDARS_2026[leagueId] });
    if (preserveInvalidSave) archiveInvalidCampaign(store, activeCampaignKey);
    campaign = {
      version: 2,
      leagueId,
      seasonId,
      calendarVersion: CALENDAR_VERSION,
      teamId: selectedTeamId,
      team: clubMetadata(club),
      season,
      activeMatch: existing?.activeMatch || null,
      pendingPenalty: existing?.pendingPenalty || null,
    };
    if (campaign.activeMatch && fixtureForActiveMatch(campaign)?.status === 'live') campaign.activeMatch = { ...campaign.activeMatch };
    pendingPenalty = campaign.pendingPenalty;
    notice = preserveInvalidSave
      ? 'A campanha salva inválida foi preservada em arquivo; uma nova temporada foi criada com calendário completo.'
      : 'Temporada criada. O calendário tem 38 rodadas e 380 partidas.';
    invalidSavedCampaignKey = '';
    invalidSavedCampaignMessage = '';
    persist();
    resumeLiveMatch();
    render();
  }

  function settleRoundIfReady(round) {
    const fixture = fixtureForActiveMatch(campaign);
    if (fixture?.status === 'live' || campaign.activeMatch?.phase !== 'full-time') return false;
    const userFixture = campaign.season.fixtures.find((entry) => entry.round === round && (entry.homeTeamId === campaign.teamId || entry.awayTeamId === campaign.teamId));
    if (userFixture && userFixture.status === 'scheduled') {
      const userResult = userFixture.homeTeamId === campaign.teamId
        ? { homeGoals: campaign.activeMatch.score.home, awayGoals: campaign.activeMatch.score.away }
        : { homeGoals: campaign.activeMatch.score.home, awayGoals: campaign.activeMatch.score.away };
      campaign.season = SeasonEngine.finishFixture(campaign.season, userFixture.matchId, userResult);
    }
    if (userFixture?.status !== 'finished' && campaign.season.fixtures.find((entry) => entry.matchId === userFixture?.matchId)?.status !== 'finished') return false;
    for (const fixture of campaign.season.fixtures.filter((entry) => entry.round === round && entry.status === 'scheduled')) {
      campaign.season = SeasonEngine.finishFixture(campaign.season, fixture.matchId, fixtureResultFor(fixture.matchId));
      settleSilentFixtureAvailability(campaign, fixture);
    }
    if (campaign.leagueId === 'bra.2' && hasPlayoffEngine && campaign.season.fixtures.every((entry) => entry.status === 'finished')) {
      campaign.season = SeasonEngine.createPromotionPlayoffs(campaign.season);
    }
    persist();
    return true;
  }

  function startUserMatch() {
    if (!campaign) return;
    const activeFixture = fixtureForActiveMatch(campaign);
    if (activeFixture?.status === 'live') {
      notice = 'A partida está ao vivo. Termine ou pause este jogo antes de avançar a temporada.';
      resumeLiveMatch();
      render();
      return;
    }
    const round = currentRound(campaign);
    const fixture = SeasonEngine.findUserFixture(campaign.season, round, campaign.teamId);
    if (!fixture) {
      notice = 'Não foi possível localizar uma partida pendente do clube nesta rodada.';
      render();
      return;
    }
    if (fixture.status === 'finished') {
      settleRoundIfReady(round);
      notice = 'A partida já foi concluída; os outros jogos da rodada também foram atualizados.';
      render();
      return;
    }
    const squads = {
      home: buildMatchdaySquad(campaign, fixture, fixture.homeTeamId),
      away: buildMatchdaySquad(campaign, fixture, fixture.awayTeamId),
    };
    const invalidSide = ['home', 'away'].find((side) => squads[side].missingGoalkeeper || squads[side].lineups.length !== 11);
    if (invalidSide) {
      const teamId = invalidSide === 'home' ? fixture.homeTeamId : fixture.awayTeamId;
      const teamName = campaign.season.teams.find((team) => team.id === teamId)?.name || teamId;
      notice = `${teamName} precisa de goleiro e 11 atletas disponíveis para iniciar. A partida ficou agendada.`;
      render();
      return;
    }
    const availabilityAtKickoff = Object.fromEntries([fixture.homeTeamId, fixture.awayTeamId].flatMap((teamId) =>
      (sourceTeamFor(campaign, teamId)?.roster || []).map((player) => [String(player.id), playerAvailability(campaign, String(player.id), fixture)])));
    const playerDiscipline = Object.fromEntries(Object.values(squads).flatMap((squad) => squad.squadIds.map((id) => {
      const prior = campaign.playerDiscipline?.[id] || {};
      return [id, { yellowCardsThisMatch: 0, yellowCardsAccumulated: Number(prior.yellowCardsAccumulated) || 0, sentOff: false, suspendedNextMatch: '' }];
    })));
    const liveMatchId = `${fixture.matchId}:real-season-live`;
    campaign.season = SeasonEngine.markFixtureLive(campaign.season, fixture.matchId, liveMatchId);
    campaign.activeMatch = {
      matchId: fixture.matchId,
      liveMatchId,
      elapsed: 0,
      minute: 0,
      stoppageMinute: 0,
      firstHalfAdded: deterministicAddedTime(fixture.matchId, 1),
      secondHalfAdded: deterministicAddedTime(fixture.matchId, 2),
      phase: 'first-half',
      speed: 1,
      isPaused: false,
      pauseReason: '',
      tactic: 'balanced',
      rosterVersion: 1,
      squadIds: { home: squads.home.squadIds, away: squads.away.squadIds },
      lineups: { home: squads.home.lineups, away: squads.away.lineups },
      benches: { home: squads.home.benches, away: squads.away.benches },
      availabilityAtKickoff,
      playerDiscipline,
      sentOffPlayerIds: [],
      injuredPlayerIds: [],
      substitutedOutIds: [],
      substitutionsUsed: 0,
      score: { home: 0, away: 0 },
      events: [{ id: `kickoff:${fixture.matchId}`, minute: 0, stoppageMinute: 0, type: 'commentary', team: 'home', teamId: fixture.homeTeamId, description: 'Apita o árbitro. Bola rolando!' }],
    };
    notice = '';
    showLiveMatch = true;
    persist();
    mountRadar();
    render();
    startTimer();
  }

  function finishUserMatch() {
    const fixture = fixtureForActiveMatch(campaign);
    const match = campaign.activeMatch;
    if (!fixture || fixture.status === 'finished') return;
    const result = { homeGoals: match.score.home, awayGoals: match.score.away };
    match.phase = 'full-time';
    match.isPaused = true;
    match.pauseReason = 'Apito final';
    applyMatchDiscipline(campaign, fixture, match);
    campaign.season = SeasonEngine.finishFixture(campaign.season, fixture.matchId, result);
    stopTimer();
    if (radar) radar.update(matchStateForRadar(campaign));
    settleRoundIfReady(fixture.round);
    notice = 'Fim de jogo. O placar foi registrado; os nove confrontos restantes da rodada foram concluídos uma única vez.';
    persist();
    if (radar && showLiveMatch) {
      finishRenderTimer = globalThis.setTimeout(() => {
        finishRenderTimer = null;
        render();
      }, 1250);
    } else render();
  }

  function tick() {
    const match = campaign?.activeMatch;
    const fixture = fixtureForActiveMatch(campaign);
    if (!match || !fixture || fixture.status !== 'live' || match.isPaused || match.phase === 'halftime' || match.phase === 'full-time') return;
    if (match.phase === 'first-half') {
      if (match.elapsed < 45) {
        match.elapsed += 1;
        match.minute = match.elapsed;
        match.stoppageMinute = 0;
      } else {
        match.stoppageMinute += 1;
      }
      appendMinuteEvents(campaign);
      if (match.elapsed >= 45 && match.stoppageMinute >= match.firstHalfAdded) {
        match.minute = 45;
        match.stoppageMinute = match.firstHalfAdded;
        match.phase = 'halftime';
        match.isPaused = true;
        match.pauseReason = 'Intervalo · escolha tática';
        appendUniqueEvent(match, {
          id: `whistle:${fixture.matchId}:halftime`, minute: match.minute, stoppageMinute: match.stoppageMinute || 0,
          type: 'halftime', teamId: campaign.teamId, author: 'Árbitro', description: 'Apita o árbitro para o intervalo.',
        });
        stopTimer();
      }
    } else {
      if (match.elapsed < 90) {
        match.elapsed += 1;
        match.minute = match.elapsed;
        match.stoppageMinute = 0;
      } else {
        match.stoppageMinute += 1;
      }
      appendMinuteEvents(campaign);
      if (match.elapsed >= 90 && match.stoppageMinute >= match.secondHalfAdded) {
        match.minute = 90;
        match.stoppageMinute = match.secondHalfAdded;
        match.phase = 'full-time';
        match.isPaused = true;
        match.pauseReason = 'Apito final';
        appendUniqueEvent(match, {
          id: `whistle:${fixture.matchId}:full-time`, minute: match.minute, stoppageMinute: match.stoppageMinute || 0,
          type: 'full-time', teamId: campaign.teamId, author: 'Árbitro', description: 'Apita o árbitro. Fim de jogo.',
        });
        finishUserMatch();
        return;
      }
    }
    persist();
    if (radar) radar.update(matchStateForRadar(campaign));
    if (match.phase === 'halftime') {
      const main = root.querySelector('.rsm-main');
      if (main && !main.querySelector('[data-halftime-choice]')) {
        main.insertAdjacentHTML('beforeend', `<section class="rsm-card" data-halftime-choice><h3>Intervalo · decisão tática</h3><p class="rsm-muted">Escolha a abordagem para o segundo tempo. O relógio permanece pausado até a decisão.</p><div class="rsm-tactics"><button class="rsm-button" data-action="tactic" data-tactic="aggressive">Agressiva</button><button class="rsm-button" data-action="tactic" data-tactic="balanced">Equilibrada</button><button class="rsm-button" data-action="tactic" data-tactic="control">Controle</button></div></section>`);
      }
    }
  }

  function startTimer() {
    stopTimer();
    const match = campaign?.activeMatch;
    const fixture = fixtureForActiveMatch(campaign);
    if (!match || !fixture || fixture.status !== 'live' || match.isPaused || match.phase === 'halftime' || match.phase === 'full-time') return;
    timer = globalThis.setInterval(tick, match.speed === 2 ? 500 : 1000);
  }

  function resumeLiveMatch() {
    const fixture = fixtureForActiveMatch(campaign);
    if (fixture?.status !== 'live' || !campaign.activeMatch || campaign.activeMatch.phase === 'full-time' || campaign.activeMatch.phase === 'halftime') return;
    campaign.activeMatch.isPaused = false;
    campaign.activeMatch.pauseReason = '';
    persist();
    mountRadar();
    startTimer();
  }

  function setPaused(paused, reason = 'Pausa manual') {
    if (!campaign?.activeMatch || campaign.activeMatch.phase === 'full-time' || campaign.activeMatch.phase === 'halftime') return;
    campaign.activeMatch.isPaused = Boolean(paused);
    campaign.activeMatch.pauseReason = paused ? reason : '';
    if (paused) stopTimer(); else startTimer();
    persist();
    if (radar) radar.update(matchStateForRadar(campaign));
  }

  function chooseTactic(tactic) {
    if (!['aggressive', 'balanced', 'control'].includes(tactic) || campaign?.activeMatch?.phase !== 'halftime') return;
    campaign.activeMatch.tactic = tactic;
    campaign.activeMatch.phase = 'second-half';
    campaign.activeMatch.minute = 45;
    campaign.activeMatch.stoppageMinute = 0;
    campaign.activeMatch.isPaused = false;
    campaign.activeMatch.pauseReason = '';
    notice = `Segundo tempo iniciado · ${tactic === 'aggressive' ? 'postura agressiva' : tactic === 'control' ? 'controle da posse' : 'equilíbrio'}.`;
    persist();
    mountRadar();
    render();
    startTimer();
  }

  function mountRadar() {
    if (!campaign?.activeMatch) return;
    const host = root.querySelector('[data-rsm-radar]');
    if (!host) return;
    destroyRadar();
    const userFixture = fixtureForActiveMatch(campaign);
    const userTeamSide = userFixture?.homeTeamId === campaign.teamId ? 'home' : 'away';
    radar = mountLiveMatchRadar(host, {
      matchState: matchStateForRadar(campaign),
      userTeamSide,
      onPause(reason) { setPaused(true, reason === 'substitution' ? 'Substituição' : 'Pausa manual'); },
      onResume() { setPaused(false); },
      onSpeedChange(speed) {
        if (!campaign?.activeMatch) return;
        campaign.activeMatch.speed = speed === 2 ? 2 : 1;
        persist();
        startTimer();
      },
      onSubstitution({ teamId, playerOutId, playerInId }) {
        const match = campaign?.activeMatch;
        const fixture = fixtureForActiveMatch(campaign);
        if (!match || !fixture || match.phase === 'full-time' || teamId !== campaign.teamId) return false;
        const used = Number.isInteger(match.substitutionsUsed) ? match.substitutionsUsed : match.events.filter((event) => event.type === 'substitution').length;
        if (used >= 5) return false;
        const userSide = fixture.homeTeamId === campaign.teamId ? 'home' : 'away';
        const userPlayers = genericMatchTeams(campaign, fixture)[userSide].players;
        const outgoing = userPlayers.find((player) => player.id === playerOutId && player.onField && player.availability.type === 'available');
        const incoming = userPlayers.find((player) => player.id === playerInId && player.onBench && !player.onField && player.availability.type === 'available');
        if (!outgoing || !incoming) return false;
        if (isGoalkeeper(outgoing) !== isGoalkeeper(incoming)) return false;
        match.lineups = match.lineups || {
          home: Array.from({ length: 11 }, (_, i) => `sim-${fixture.homeTeamId}-${i + 1}`),
          away: Array.from({ length: 11 }, (_, i) => `sim-${fixture.awayTeamId}-${i + 1}`),
        };
        match.benches = match.benches || { home: Array.from({ length: 7 }, (_, i) => `sim-${fixture.homeTeamId}-${i + 12}`), away: Array.from({ length: 7 }, (_, i) => `sim-${fixture.awayTeamId}-${i + 12}`) };
        const outgoingIndex = match.lineups[userSide].indexOf(outgoing.id);
        if (outgoingIndex < 0) return false;
        match.lineups[userSide] = [...match.lineups[userSide]];
        match.lineups[userSide][outgoingIndex] = incoming.id;
        match.benches[userSide] = (match.benches[userSide] || []).filter((id) => id !== incoming.id);
        match.substitutedOutIds = [...new Set([...(match.substitutedOutIds || []), outgoing.id])];
        match.substitutionsUsed = used + 1;
        match.events.push({ id: `sub:${fixture.matchId}:${match.substitutionsUsed}`, minute: match.minute, stoppageMinute: match.stoppageMinute || 0, type: 'substitution', team: userSide, teamId: campaign.teamId, playerId: incoming.id, description: `${incoming.name} entra no lugar de ${outgoing.name}.` });
        match.isPaused = false;
        match.pauseReason = '';
        persist();
        startTimer();
        globalThis.setTimeout(() => { if (radar && campaign?.activeMatch?.matchId === fixture.matchId) radar.update(matchStateForRadar(campaign)); }, 0);
        return true;
      },
    });
  }

  function standingsMarkup() {
    if (!campaign) return '<div class="rsm-empty">Crie ou retome uma temporada para ver a classificação.</div>';
    const rows = SeasonEngine.standingsForSeason(campaign.season);
    return `<div class="rsm-table-wrap"><table class="rsm-standings"><thead><tr><th>#</th><th>CLUBE</th><th>J</th><th>V</th><th>E</th><th>D</th><th>SG</th><th>PTS</th></tr></thead><tbody>${rows.map((row) => `<tr class="${row.teamId === campaign.teamId ? 'is-user' : ''}"><td>${row.position}</td><td>${escapeHTML(row.team.name)}</td><td>${row.played}</td><td>${row.wins}</td><td>${row.draws}</td><td>${row.losses}</td><td>${row.goalDifference > 0 ? '+' : ''}${row.goalDifference}</td><td><b>${row.points}</b></td></tr>`).join('')}</tbody></table></div>`;
  }

  function roundMarkup() {
    if (!campaign) return '';
    const round = currentRound(campaign);
    const fixtures = SeasonEngine.getRoundFixtures(campaign.season, round);
    return `<section class="rsm-card"><div class="rsm-roundbar"><strong>Rodada ${round} / 38</strong><span>Faixa prevista CBF: ${escapeHTML(fixtures[0]?.dateLabel || '—')} · ${fixtures.filter((fixture) => fixture.status === 'finished').length} de 10 concluídos</span></div><div class="rsm-fixture-list">${fixtures.map((fixture) => {
      const home = campaign.season.teams.find((team) => team.id === fixture.homeTeamId);
      const away = campaign.season.teams.find((team) => team.id === fixture.awayTeamId);
      const user = fixture.homeTeamId === campaign.teamId || fixture.awayTeamId === campaign.teamId;
      const status = fixture.status === 'finished' ? 'Encerrado' : fixture.status === 'live' ? 'Ao vivo' : 'Agendado';
      const score = fixture.result ? `${fixture.result.homeGoals} – ${fixture.result.awayGoals}` : fixture.status === 'live' && campaign.activeMatch ? `${campaign.activeMatch.score.home} – ${campaign.activeMatch.score.away}` : '—';
      return `<div class="rsm-fixture ${user ? 'is-user' : ''} ${fixture.status === 'live' ? 'is-live' : ''}"><span class="rsm-fixture__round">${user ? 'SEU JOGO' : `J${round}`}</span><span class="rsm-fixture__teams">${escapeHTML(home?.name || fixture.homeTeamId)} <span class="rsm-muted">×</span> ${escapeHTML(away?.name || fixture.awayTeamId)}</span><span class="rsm-fixture__score">${escapeHTML(score)} <small class="rsm-status">${status}</small></span></div>`;
    }).join('')}</div></section>`;
  }

  function outcomeMarkup() {
    if (!campaign || !campaign.season.fixtures.every((fixture) => fixture.status === 'finished')) return '';
    const rows = SeasonEngine.standingsForSeason(campaign.season);
    const relegated = rows.slice(-4).map((row) => row.team.name);
    if (campaign.leagueId === 'bra.1') return `<section class="rsm-alert rsm-alert--success"><b>Temporada concluída · rebaixados:</b> ${relegated.map(escapeHTML).join(', ')}.</section>`;
    const promotedDirect = rows.slice(0, 2).map((row) => row.team.name);
    if (!hasPlayoffEngine) return `<section class="rsm-alert rsm-alert--success"><b>Série B concluída.</b> Acesso direto: ${promotedDirect.map(escapeHTML).join(', ')}. Rebaixados: ${relegated.map(escapeHTML).join(', ')}. A API de playoffs do motor ainda não está disponível.</section>`;
    const outcome = SeasonEngine.promotionAndRelegation(campaign.season);
    const ties = campaign.season.playoffs?.ties || [];
    return `<section class="rsm-alert rsm-alert--success"><b>Série B concluída.</b> Acesso direto: ${promotedDirect.map(escapeHTML).join(', ')}. Rebaixados: ${relegated.map(escapeHTML).join(', ')}.<br><span class="rsm-muted">Playoffs por acesso: 3º × 6º e 4º × 5º, em ida e volta. Situação: ${escapeHTML(outcome.status)}.</span></section><section class="rsm-card"><h3>Playoffs de acesso</h3>${ties.map((tie) => `<div class="rsm-playoff-tie"><b>${escapeHTML(tie.tieId === '3v6' ? '3º × 6º' : '4º × 5º')}</b>${tie.fixtures.map((fixture) => {
      const home = campaign.season.teams.find((team) => team.id === fixture.homeTeamId);
      const away = campaign.season.teams.find((team) => team.id === fixture.awayTeamId);
      const score = fixture.result ? `${fixture.result.homeGoals}–${fixture.result.awayGoals}` : '—';
      return `<div class="rsm-playoff-leg"><span>${fixture.leg === 1 ? 'Ida' : 'Volta'} · ${escapeHTML(home?.name || fixture.homeTeamId)} × ${escapeHTML(away?.name || fixture.awayTeamId)}</span><span>${score} ${fixture.status === 'scheduled' ? `<button class="rsm-button" data-action="playoff" data-match-id="${escapeHTML(fixture.matchId)}">Simular resultado</button>` : `· ${fixture.status === 'finished' ? 'fim' : 'agendado'}`}</span></div>`;
    }).join('')}</div>`).join('')}${pendingPenalty ? `<div class="rsm-alert rsm-danger"><b>Empate no agregado.</b> Registre explicitamente o vencedor da decisão por pênaltis: ${[pendingPenalty.homeTeamId, pendingPenalty.awayTeamId].map((teamId) => { const team = campaign.season.teams.find((entry) => entry.id === teamId); return `<button class="rsm-button" data-action="penalty-winner" data-team-id="${escapeHTML(teamId)}">${escapeHTML(team?.name || teamId)}</button>`; }).join(' ')}</div>` : ''}<p class="rsm-footnote">A simulação de resultados não inventa pênaltis. Se o agregado empatar, escolha o vencedor e a decisão fica registrada como winnerTeamId.</p></section>`;
  }

  function mainMarkup() {
    const clubs = clubsFor(leagueId);
    const club = selectedClub();
    const active = fixtureForActiveMatch(campaign);
    const live = active?.status === 'live' && showLiveMatch;
    const liveInBackground = active?.status === 'live' && !showLiveMatch;
    const complete = campaign?.season.fixtures.every((fixture) => fixture.status === 'finished');
    const round = campaign ? currentRound(campaign) : 1;
    const userFixture = campaign ? SeasonEngine.findUserFixture(campaign.season, round, campaign.teamId) : null;
    const canStart = campaign && !complete && active?.status !== 'live' && userFixture?.status !== 'finished';
    return `<div class="rsm-page"><header class="rsm-header"><div><span class="rsm-kicker">CAMPO ELITE · DEMONSTRAÇÃO DE TEMPORADA 2026</span><h1 class="rsm-title">Brasileirão ${escapeHTML(SEASON_YEAR)}</h1><p class="rsm-subtitle">Campanhas isoladas do save Aurora · clubes reais, confrontos e faixas da tabela básica CBF 2026; partidas com escalações reconstruídas/simuladas a partir de participantes registrados em 2026; não são escalações oficiais de rodada.</p></div><div class="rsm-actions"><button class="rsm-button" data-action="navigate">Voltar</button></div></header>
      <div class="rsm-grid"><aside class="rsm-card"><h2>Escolha seu clube</h2><label class="rsm-label" for="rsm-league">DIVISÃO</label><select id="rsm-league" class="rsm-select" data-change="league"><option value="bra.1" ${leagueId === 'bra.1' ? 'selected' : ''}>Série A</option><option value="bra.2" ${leagueId === 'bra.2' ? 'selected' : ''}>Série B</option></select><label class="rsm-label" for="rsm-club">CLUBE</label><select id="rsm-club" class="rsm-select" data-change="team">${clubs.map((entry) => `<option value="${escapeHTML(entry.id)}" ${entry.id === club?.id ? 'selected' : ''}>${escapeHTML(entry.name)}</option>`).join('')}</select><button class="rsm-button rsm-button--primary rsm-create" data-action="create">${campaign ? 'Retomar temporada' : 'Criar temporada'}</button><div class="rsm-warning"><b>Demonstração de temporada.</b> Clubes, confrontos, mandos e faixas de datas vêm das tabelas básicas CBF de 2026; dias finais, horários e estádios dependem da tabela detalhada. Escalações simuladas usam até 18 atletas por lado (11 titulares e 7 reservas quando disponíveis), reconstruídos a partir dos registros de participantes de 2026; não são oficiais de rodada. A Série B tem playoffs de acesso simulados em ida e volta. Os 674 registros na Série A e 1.054 na Série B são recortes variáveis de participação, não plantéis completos ou simultâneos.</div>${notice ? `<div class="rsm-toast" role="status">${escapeHTML(notice)}</div>` : ''}</aside>
      <main class="rsm-main">${liveInBackground ? `<button class="rsm-button rsm-live-return" data-action="return-live">↗ Retomar partida ao vivo</button>` : ''}${live ? `<button class="rsm-button rsm-live-exit" data-action="back-calendar">← Calendário</button><div class="rsm-radar-host" data-rsm-radar></div>${campaign.activeMatch.phase === 'halftime' ? `<section class="rsm-card"><h3>Intervalo · decisão tática</h3><p class="rsm-muted">Escolha a abordagem para o segundo tempo. O relógio permanece pausado até a decisão.</p><div class="rsm-tactics"><button class="rsm-button" data-action="tactic" data-tactic="aggressive">Agressiva</button><button class="rsm-button" data-action="tactic" data-tactic="balanced">Equilibrada</button><button class="rsm-button" data-action="tactic" data-tactic="control">Controle</button></div></section>` : ''}</main>` : `<main class="rsm-main">${campaign ? `${complete ? '' : `<section class="rsm-card"><div class="rsm-roundbar"><strong>${escapeHTML(campaign.team.name)} · temporada ${SEASON_YEAR}</strong><span>${campaign.season.fixtures.filter((fixture) => fixture.status === 'finished').length}/380 partidas</span></div>${userFixture?.status === 'finished' && !complete ? `<div class="rsm-alert">Partida do clube concluída. Os jogos restantes da rodada já serão resolvidos antes do próximo avanço.</div>` : ''}<button class="rsm-button rsm-button--primary" data-action="start" ${canStart ? '' : 'disabled'}>${userFixture?.status === 'finished' ? 'Rodada concluída' : 'Iniciar jogo do clube'}</button><p class="rsm-footnote">Uma partida do clube precisa terminar antes de avançar. Só então os outros nove jogos da rodada recebem resultados determinísticos.</p></section>`}${outcomeMarkup()}${roundMarkup()}<div class="rsm-columns" style="margin-top:16px"><section class="rsm-card"><h2>Classificação</h2>${standingsMarkup()}</section><section class="rsm-card"><h2>Campanha</h2><p class="rsm-muted">${escapeHTML(campaign.team.name)} · ${escapeHTML(campaign.leagueId === 'bra.1' ? 'Série A' : 'Série B')} · ${SEASON_YEAR}</p><p>${campaign.season.fixtures.filter((fixture) => fixture.status === 'finished').length} partidas concluídas de 380.</p></section></div>` : `<section class="rsm-card"><div class="rsm-empty">Selecione uma divisão e um clube, depois crie ou retome sua campanha.</div></section>`}</main>`}</div></div>`;
  }

  function render() {
    if (destroyed) return;
    if (finishRenderTimer !== null) {
      globalThis.clearTimeout(finishRenderTimer);
      finishRenderTimer = null;
    }
    const hadLive = Boolean(fixtureForActiveMatch(campaign)?.status === 'live');
    destroyRadar();
    root.querySelectorAll('.rsm-page').forEach((node) => node.remove());
    root.insertAdjacentHTML('beforeend', mainMarkup());
    if (hadLive && showLiveMatch) {
      root.querySelector('.rsm-page')?.classList.add('is-live');
      mountRadar();
    }
  }

  function playOffFixture(matchId) {
    if (!hasPlayoffEngine || !campaign) return;
    const found = campaign.season.playoffs?.ties?.flatMap((tie) => tie.fixtures).find((fixture) => fixture.matchId === matchId);
    if (!found || found.status !== 'scheduled') return;
    const tie = campaign.season.playoffs.ties.find((entry) => entry.fixtures.some((fixture) => fixture.matchId === matchId));
    if (found.leg === 2 && tie.fixtures[0].status !== 'finished') {
      notice = 'A partida de volta só pode ser registrada depois da ida.';
      render();
      return;
    }
    const result = fixtureResultFor(matchId);
    if (found.leg === 2) {
      const first = tie.fixtures[0];
      const totals = new Map([[tie.higherSeed.teamId, 0], [tie.lowerSeed.teamId, 0]]);
      for (const leg of [first, { ...found, result }]) {
        totals.set(leg.homeTeamId, totals.get(leg.homeTeamId) + (leg.result?.homeGoals ?? result.homeGoals));
        totals.set(leg.awayTeamId, totals.get(leg.awayTeamId) + (leg.result?.awayGoals ?? result.awayGoals));
      }
      if (totals.get(tie.higherSeed.teamId) === totals.get(tie.lowerSeed.teamId)) {
        pendingPenalty = { matchId, result, homeTeamId: tie.higherSeed.teamId, awayTeamId: tie.lowerSeed.teamId };
        campaign.pendingPenalty = pendingPenalty;
        notice = 'Empate agregado: selecione explicitamente o vencedor nos pênaltis.';
        persist();
        render();
        return;
      }
    }
    campaign.season = SeasonEngine.finishPlayoffFixture(campaign.season, matchId, result);
    notice = 'Resultado da partida de playoff registrado pelo motor.';
    persist();
    render();
  }

  function recordPenaltyWinner(teamId) {
    if (!pendingPenalty || !hasPlayoffEngine) return;
    const result = { ...pendingPenalty.result, winnerTeamId: String(teamId) };
    campaign.season = SeasonEngine.finishPlayoffFixture(campaign.season, pendingPenalty.matchId, result);
    pendingPenalty = null;
    campaign.pendingPenalty = null;
    notice = 'Vencedor da decisão por pênaltis registrado explicitamente.';
    persist();
    render();
  }

  function onChange(event) {
    const control = event.target.closest('[data-change]');
    if (!control || !root.contains(control)) return;
    if (control.dataset.change === 'league') {
      const next = VALID_LEAGUES.has(control.value) ? control.value : 'bra.1';
      if (next === leagueId) return;
      leagueId = next;
      selectedTeamId = '';
      useCampaignForSelection();
      if (typeof options.onSelectionChange === 'function') options.onSelectionChange({ leagueId, teamId: selectedTeamId });
      notice = '';
      render();
    } else if (control.dataset.change === 'team') {
      if (control.value === selectedTeamId) return;
      selectedTeamId = control.value;
      useCampaignForSelection();
      if (typeof options.onSelectionChange === 'function') options.onSelectionChange({ leagueId, teamId: selectedTeamId });
      notice = '';
      render();
    }
  }

  function onClick(event) {
    const button = event.target.closest('[data-action]');
    if (!button || !root.contains(button)) return;
    switch (button.dataset.action) {
      case 'create': createOrResumeCampaign(); break;
      case 'start': startUserMatch(); break;
      case 'navigate': if (typeof options.onNavigate === 'function') options.onNavigate('home'); break;
      case 'back-calendar':
        if (campaign?.activeMatch?.phase !== 'full-time' && campaign?.activeMatch?.phase !== 'halftime') setPaused(true, 'Calendário');
        showLiveMatch = false;
        render();
        break;
      case 'return-live':
        showLiveMatch = true;
        resumeLiveMatch();
        render();
        break;
      case 'tactic': chooseTactic(button.dataset.tactic); break;
      case 'playoff': playOffFixture(button.dataset.matchId); break;
      case 'penalty-winner': recordPenaltyWinner(button.dataset.teamId); break;
    }
  }

  root.addEventListener('change', onChange);
  root.addEventListener('click', onClick);
  useCampaignForSelection();
  if (typeof options.onSelectionChange === 'function' && selectedTeamId) options.onSelectionChange({ leagueId, teamId: selectedTeamId });
  if (fixtureForActiveMatch(campaign)?.status === 'live' && campaign.activeMatch?.phase !== 'halftime') {
    campaign.activeMatch.isPaused = false;
    campaign.activeMatch.pauseReason = '';
    persist();
  }
  render();
  if (fixtureForActiveMatch(campaign)?.status === 'live' && campaign.activeMatch?.phase !== 'halftime') {
    startTimer();
  }

  return {
    updateOptions(nextOptions = {}) {
      if (nextOptions.leagueId && VALID_LEAGUES.has(nextOptions.leagueId)) leagueId = nextOptions.leagueId;
      if (nextOptions.selectedTeamId !== undefined) selectedTeamId = String(nextOptions.selectedTeamId);
      if (typeof nextOptions.onSelectionChange === 'function') options.onSelectionChange = nextOptions.onSelectionChange;
      if (typeof nextOptions.onNavigate === 'function') options.onNavigate = nextOptions.onNavigate;
      useCampaignForSelection();
      render();
      if (fixtureForActiveMatch(campaign)?.status === 'live' && campaign.activeMatch?.phase !== 'halftime') {
        campaign.activeMatch.isPaused = false;
        startTimer();
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopTimer();
      if (finishRenderTimer !== null) globalThis.clearTimeout(finishRenderTimer);
      persist();
      destroyRadar();
      root.removeEventListener('change', onChange);
      root.removeEventListener('click', onClick);
      style.remove();
      stylesLink?.remove();
      root.querySelectorAll('.rsm-page').forEach((node) => node.remove());
    },
    getState() {
      return campaign ? JSON.parse(JSON.stringify(campaign)) : null;
    },
  };
}
