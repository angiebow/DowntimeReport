const fs = require('fs');
const path = require('path');

const MONTHS = 12;
const MAX_TRIES = 200000;

function printTable(rows) {
    const colWidths = rows[0].map((_, colIndex) =>
        Math.max(...rows.map(row => String(row[colIndex]).length))
    );

    for (const row of rows) {
        const line = row.map((cell, i) =>
            String(cell).padEnd(colWidths[i])
        ).join(" │ ");
        console.log(line);
    }
}

function loadJson(name){
  try {
    const p = path.join(__dirname, name);
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    console.error(`Error loading ${name}: ${e.message}`);
    process.exit(1);
  }
}

const teamsRaw = loadJson('teams.json');
const regionsRaw = loadJson('regions.json');
let rules = loadJson('rules_region_and_team.json');

if (Array.isArray(rules)) {
    rules = {
        fixed_assignments: [],
        must_together: [],
        must_separate: []
    };
}
const teamsById = new Map(teamsRaw.map(t => [
    String(t.name),
    { team_id: String(t.name), member_count: Number(t.total_member) }
]));
const regions = regionsRaw.map(r => ({
    region_id: String(r.name),
    quota: Number(r.quota)
}));

class UnionFind {
  constructor(keys){
    this.parent = new Map();
    keys.forEach(k => this.parent.set(k,k));
  }
  find(x){
    if (!this.parent.has(x)) {
      this.parent.set(x,x);
      return x;
    }
    let p = this.parent.get(x);
    if (p === x) return x;
    p = this.find(p);
    this.parent.set(x,p);
    return p;
  }
  union(a,b){
    const pa = this.find(a), pb = this.find(b);
    if (pa !== pb) this.parent.set(pa, pb);
  }
}

const allTeamIds = Array.from(teamsById.keys());
const uf = new UnionFind(allTeamIds);

const parsedMustTogether = [];
if (Array.isArray(rules.must_together)) {
  for (const group of rules.must_together) {
    if (Array.isArray(group)) parsedMustTogether.push(group.map(String));
    else if (group && Array.isArray(group.teams)) parsedMustTogether.push(group.teams.map(String));
  }
}

if (Array.isArray(rules.team_need_work_together)) {
  for (const item of rules.team_need_work_together) {
    if (!item) continue;
    if (Array.isArray(item)) parsedMustTogether.push(item.map(String));
    else if (Array.isArray(item.teams)) parsedMustTogether.push(item.teams.map(String));
  }
}

for (const group of parsedMustTogether) {
  if (!Array.isArray(group) || group.length === 0) continue;
  const validMembers = [];
  for (const t of group) {
    const name = String(t);
    if (!teamsById.has(name)) {
      console.error(`Warning: must-together group references unknown team '${name}'. Ignoring that member.`);
    } else {
      validMembers.push(name);
    }
  }
  for (let i = 1; i < validMembers.length; i++){
    uf.union(String(validMembers[0]), String(validMembers[i]));
  }
}

const groupsMap = new Map();
for (const tid of allTeamIds){
  const root = uf.find(tid);
  if (!groupsMap.has(root)) groupsMap.set(root, { id: root, members: [], size: 0 });
  const info = teamsById.get(tid);
  groupsMap.get(root).members.push(tid);
  groupsMap.get(root).size += info.member_count;
}
const groups = Array.from(groupsMap.values());

const fixedAssign = new Map(); 
if (Array.isArray(rules.fixed_assignments)) {
  for (const f of rules.fixed_assignments){
    fixedAssign.set(String(f.team_id), String(f.region_id));
  }
}
const groupFixedRegion = new Map();
for (const g of groups){
  const forced = new Set();
  for (const member of g.members){
    if (fixedAssign.has(member)) forced.add(fixedAssign.get(member));
  }
  if (forced.size > 1) {
    console.error(`Conflict: group ${g.id} has multiple different forced regions:`, Array.from(forced));
    process.exit(1);
  }
  groupFixedRegion.set(g.id, forced.size === 1 ? Array.from(forced)[0] : null);
}

function feasibleRegionsForGroup(group){
  const fixed = groupFixedRegion.get(group.id);
  if (fixed) {
    const r = regions.find(rr => rr.region_id === fixed);
    if (!r) return [];
    return [r.region_id];
  }
  return regions.filter(r => r.quota >= group.size).map(r => r.region_id);
}

const groupOptions = new Map();
for (const g of groups) {
  groupOptions.set(g.id, feasibleRegionsForGroup(g));
  if (groupOptions.get(g.id).length === 0){
    console.error(`Group ${g.id} (members: ${g.members.join(',')}, size:${g.size}) has no feasible region by capacity/fixed-rules -> impossible.`);
    process.exit(1);
  }
}

function summarizeArrangement(arrangement){
  const rows = [];
  for (const region of regions){
    const assignedGroups = arrangement.get(region.region_id) || [];
    const assignedTeams = [];
    let usedMembers = 0;
    for (const gid of assignedGroups){
      const g = groupsMap.get(gid) || groupsMap.get(uf.find(gid));
      const root = groupsMap.has(gid) ? gid : uf.find(gid);
      const group = groupsMap.get(root);
      group.members.forEach(t => assignedTeams.push(t));
      usedMembers += group.size;
    }
    rows.push({
      Region: region.region_id,
      Teams: assignedTeams.join(', ') || '(none)',
      RemainingSeats: Math.max(0, region.quota - usedMembers)
    });
  }
  return rows;
}

function assignGroupsToRegionsForMonth(previousArrangement) {

  const remCap = new Map(regions.map(r => [r.region_id, r.quota]));
  const regionAssignedGroups = new Map(regions.map(r => [r.region_id, []]));

  const order = groups.slice().sort((a,b) => {
    const oa = groupOptions.get(a.id).length;
    const ob = groupOptions.get(b.id).length;
    if (oa !== ob) return oa - ob;
    return b.size - a.size;
  });

  let steps = 0;
  function backtrack(i){
    if (++steps > MAX_TRIES) return null;
    if (i >= order.length) {
      if (previousArrangement) {
        for (const region of regions) {
          const assignedGroups = regionAssignedGroups.get(region.region_id);
          const assignedTeams = new Set();
          for (const gid of assignedGroups){
            const root = uf.find(gid);
            const group = groupsMap.get(root);
            for (const t of group.members) assignedTeams.add(t);
          }
          const prevSet = previousArrangement.get(region.region_id) || new Set();
          if (setsEqual(assignedTeams, prevSet)) return null;
        }
      }
      return new Map(regionAssignedGroups);
    }

    const g = order[i];
    const options = shuffleArray(groupOptions.get(g.id)); 

    for (const rid of options){
      if (remCap.get(rid) >= g.size){
        remCap.set(rid, remCap.get(rid) - g.size);
        regionAssignedGroups.get(rid).push(g.id);

        const res = backtrack(i+1);
        if (res) return res;

        regionAssignedGroups.get(rid).pop();
        remCap.set(rid, remCap.get(rid) + g.size);
      }
    }
    return null;
  }

  return backtrack(0);
}

function shuffleArray(arr){
  const a = arr.slice();
  for (let i = a.length-1; i>0; i--){
    const j = Math.floor(Math.random()*(i+1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function setsEqual(a,b){
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

function buildYearlySchedule(){
  const monthsArrangements = [];
  let previousArrangement = null;

  for (let m = 1; m <= MONTHS; m++){
    let found = null;
    let tries = 0;
    const MAX_MONTH_TRIES = 1500;
    while (tries++ < MAX_MONTH_TRIES && !found){
      const res = assignGroupsToRegionsForMonth(previousArrangement);
      if (!res) continue;

      const regionTeamSets = new Map();
      for (const region of regions){
        const arr = res.get(region.region_id) || [];
        const teamSet = new Set();
        for (const gid of arr){
          const root = uf.find(gid);
          const group = groupsMap.get(root);
          for (const t of group.members) teamSet.add(t);
        }
        regionTeamSets.set(region.region_id, teamSet);
      }

      let ok = true;
      if (previousArrangement) {
        for (const region of regions){
          if (setsEqual(previousArrangement.get(region.region_id) || new Set(), regionTeamSets.get(region.region_id) || new Set())){
            ok = false; break;
          }
        }
      }
      if (ok) {
        found = res;
        previousArrangement = regionTeamSets;
        monthsArrangements.push(found);
        break;
      }
    }

    if (!found){
      return null;
    }
  }

  return monthsArrangements;
}

console.log('Teams:', teamsRaw.length, 'groups:', groups.length, 'Regions:', regions.length);
const schedule = buildYearlySchedule();
if (!schedule) {
  console.error('No valid 12-month schedule found within search limits. Try increasing MAX_TRIES or MAX_MONTH_TRIES or inspect rules/data for impossibility.');
  process.exit(1);
}

for (let month = 1; month <= schedule.length; month++) {
    console.log(`\n--- Month ${month} ---`);

    const arrangement = schedule[month - 1];
    const rows = summarizeArrangement(arrangement);

    const table = [
        ["Month", "Region", "Teams", "Remaining Seats"]
    ];

    for (const r of rows) {
        table.push([
            month,
            r.Region,
            r.Teams,
            r.RemainingSeats
        ]);
    }

    printTable(table);
    console.log();
}
