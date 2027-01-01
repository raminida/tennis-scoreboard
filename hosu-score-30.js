// 2026/27 winter. Use the same round settlement for rankings, profiles and charts.
(() => {
  'use strict';
  const version = 'hosu-elo-30-v1';
  const clean = s => String(s ?? '').replace(/\*/g,'').trim();
  const time = t => t?.toMillis?.() ?? (Date.parse(t) || 0);
  const day = ms => Math.floor((ms + 32400000) / 86400000);
  function status(p, now = Date.now()) {
    const games = (p.wins || 0) + (p.losses || 0);
    if (!games) return '미출전';
    const last = time(p.lastPlayed || p.lastGameTimestamp);
    if (last && day(now) - day(last) >= 56) return '휴면';
    return games < 6 ? '배치' : '정식';
  }
  const eligible = p => status(p) === '정식';
  const order = (a,b) => b.mmr - a.mmr || a.name.localeCompare(b.name,'ko');
  function valid(m) {
    const names = Array.isArray(m?.players) ? m.players.map(clean) : [];
    if (names.length !== 4 || names.includes('') || new Set(names).size !== 4 ||
        !/^\d+\s*-\s*\d+$/.test(m.score || '')) return false;
    const [a,b] = m.score.split('-').map(Number);
    return a !== b;
  }
  const savedStarts = roster => new Map(roster.map(p=>[p.name,p.startMmr ?? 1500]));
  function play(matches, starts = new Map()) {
    const people = new Map(), groups = new Map(), history = [], accepted = [];
    for (const m of matches) {
      if (!valid(m)) continue;
      const key = String(m.round);
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(m);
      accepted.push({...m, players:m.players.map(clean)});
    }
    for (const games of [...groups.values()].sort((a,b)=> time(a[0].timestamp)-time(b[0].timestamp))) {
      const changes = new Map(), records = [], round = games[0].round;
      let stamp = 0;
      for (const game of games) {
        const names = game.players.map(clean), [a,b] = game.score.split('-').map(Number);
        const played = time(game.playedAt && game.playedAt+'T00:00:00+09:00') || time(game.timestamp);
        stamp = Math.max(stamp,played);
        const team = names.map((name,i)=>{
          if (!people.has(name)) {
            const startMmr = starts.get(name) ?? 1500;
            people.set(name,{name,mmr:startMmr,startMmr,wins:0,losses:0,gameDiff:0,
              lastPlayed:null,lastGameTimestamp:null,streakCount:0,streakIsWin:false,
              currentPartner:null,partnerWinStreak:0,placementMmr:null,placementGames:null,
              placementRound:null,peakMmr:null,peakRound:null,records:[],rounds:[],isFemale:false});
          }
          const p = people.get(name);
          if (game.players[i].includes('*')) p.isFemale = true;
          return p;
        });
        const left = (team[0].mmr + team[1].mmr)/2, right = (team[2].mmr + team[3].mmr)/2;
        const probability = 1/(1+10**((right-left)/400));
        const gain = 32*(game.isFourPoint ? 0.6 : 1)*(0.8+Math.abs(a-b)*0.7/6)*(Number(a>b)-probability);
        team.forEach((p,i)=>{
          const first = i < 2, isWinner = first === (a>b), partnerName = names[i^1];
          const mmrChange = first ? gain : -gain;
          changes.set(p,(changes.get(p)||0)+mmrChange);
          p[isWinner?'wins':'losses']++;
          p.gameDiff += first ? a-b : b-a;
          p.streakCount = p.streakIsWin === isWinner ? p.streakCount+1 : 1;
          p.streakIsWin = isWinner;
          p.partnerWinStreak = isWinner ? (p.currentPartner===partnerName ? p.partnerWinStreak+1 : 1) : 0;
          p.currentPartner = partnerName;
          if (played >= time(p.lastPlayed)) {
            p.lastPlayed = played ? new Date(played).toISOString() : null;
            p.lastGameTimestamp = time(game.timestamp) ? new Date(time(game.timestamp)).toISOString() : p.lastPlayed;
          }
          const record = {isWinner,partnerName,opponentNames:first?names.slice(2):names.slice(0,2),
            myTeamAvgMMR:Math.round(first?left:right),opponentTeamAvgMMR:Math.round(first?right:left),
            score:first?a+'-'+b:b+'-'+a,mmrChange,round,timestamp:game.timestamp,
            expected:first?probability:1-probability,margin:(first?a-b:b-a)*(game.isFourPoint?1.5:1)};
          p.records.push(record);
          records.push([p,record]);
        });
      }
      const snapshot = {createdAt:new Date(stamp)};
      for (const [p,change] of changes) {
        p.mmr += change;
        const count = p.wins+p.losses;
        if (count>=6 && p.placementMmr===null) {
          p.placementMmr=p.mmr;
          p.placementRound=round;
          p.placementGames=count;
        }
        if (p.peakMmr===null || p.mmr>p.peakMmr) {
          p.peakMmr=p.mmr;
          p.peakRound=round;
        }
        p.rounds.push({round,mmr:p.mmr,count,change});
        snapshot[p.name.replace(/\./g,'_')] = Math.round(p.mmr);
      }
      for (const [p,record] of records) record.newMMR = p.mmr;
      history.push(snapshot);
    }
    return {people,history,accepted};
  }
  function nextStarts(people) {
    return new Map([...people].map(([name,p])=>[name,1500+(p.mmr-1500)*0.30]));
  }
  function carry(seasons) {
    let starts = new Map();
    for (const matches of seasons) {
      if (!Array.isArray(matches)) throw Error('이전 시즌 경기표를 불러오지 못했습니다.');
      const {people} = play(matches,starts);
      starts = nextStarts(people);
    }
    return starts;
  }
  function roster(matches, initial, gender, starts) {
    const {people,accepted} = play(matches,starts);
    const names = new Set([...Object.keys(initial),...people.keys()]);
    const players = [...names].map(name=>{
      const {records=[],rounds,...stats} = people.get(name)||{};
      const startMmr = starts.get(name) ?? 1500;
      return {name,mmr:startMmr,startMmr,wins:0,losses:0,gameDiff:0,streakCount:0,streakIsWin:false,
        currentPartner:null,partnerWinStreak:0,lastGameTimestamp:null,lastPlayed:null,
        ...stats,totalSets:records.length,isFemale:!!(stats.isFemale||gender[name]||initial[name]?.isFemale),
        matchHistory:records.map(g=>g.isWinner?'W':'L')};
    });
    return {players,accepted};
  }
  // Replay each season before joining totals. Only the immediately preceding
  // season supplies starts. An absent player keeps their last played score.
  function career(seasons, roster = []) {
    let starts = new Map();
    const people = new Map(), accepted = [], history = [];
    const women = new Set(roster.filter(p=>p.isFemale).map(p=>p.name));
    for (const [i,matches] of seasons.entries()) {
      if (!Array.isArray(matches)) throw Error('통산 계산에 필요한 경기표가 없습니다.');
      const result = play(matches,starts);
      starts = nextStarts(result.people);
      const key = n => 'v'+(i+1)+'/'+n;
      for (const m of result.accepted) accepted.push({...m,round:key(m.round)});
      history.push(...result.history);
      for (const [name,season] of result.people) {
        const p = people.get(name) || {name,wins:0,losses:0,gameDiff:0,records:[],peakMmr:-Infinity,
          streakCount:0,streakIsWin:false,isFemale:women.has(name)};
        p.mmr=season.mmr;
        p.isFemale ||= season.isFemale;
        p.lastPlayed=season.lastPlayed;
        p.lastGameTimestamp=season.lastGameTimestamp;
        p.peakMmr=Math.max(p.peakMmr,season.peakMmr);
        p.wins+=season.wins;
        p.losses+=season.losses;
        p.gameDiff+=season.gameDiff;
        for (const r of season.records) {
          p.streakCount=p.streakIsWin===r.isWinner?p.streakCount+1:1;
          p.streakIsWin=r.isWinner;
          p.records.push({...r,round:key(r.round)});
        }
        people.set(name,p);
      }
    }
    const players=[...people.values()].map(p=>({...p,totalSets:p.records.length,
      winRate:Math.round(p.wins*100/p.records.length),matchHistory:p.records.map(m=>m.isWinner?'W':'L')}));
    return {players,accepted,history};
  }
  globalThis.HosuScore = Object.freeze({version,play,carry,career,roster,status,eligible,order,savedStarts});
})();

