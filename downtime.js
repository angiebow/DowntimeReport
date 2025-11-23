const fs = require('fs');
const path = require('path');

const STATUS_FILE = 'status.json';
const MANUAL_FILE = 'manual_status.json';

function loadJsonFile(filename){
  try {
    const full = path.join(__dirname, filename);
    const raw = fs.readFileSync(full, 'utf8');
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch(err) {
    console.error(`Error loading ${filename}: ${err.message}`);
    return [];
  }
}

function parseDateString(dtStr){
  if (!dtStr) return null;
  let s = String(dtStr).trim();
  s = s.replace(/\//g, '-');
  s = s.replace(' ', 'T');

  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:T(.*))?$/);
  if (m) {
    const Y = m[1];
    const MM = String(m[2]).padStart(2, '0');
    const DD = String(m[3]).padStart(2, '0');
    const rest = m[4] || '00:00:00';
    const iso = `${Y}-${MM}-${DD}T${rest}`;
    const d = new Date(iso);
    if (!isNaN(d.getTime())) return d;
  }

  const d2 = new Date(s);
  if (!isNaN(d2.getTime())) return d2;
  const parsed = Date.parse(s);
  if (isNaN(parsed)) return null;
  return new Date(parsed);
}

function cloneDate(d){ return new Date(d.getTime()); }

function startOfDay(d){
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0,0,0,0);
  return r;
}
function startOfNextDay(d){
  const r = startOfDay(d);
  r.setDate(r.getDate() + 1);
  return r;
}

function splitAcrossMidnight(record){
  const { start_time, end_time, equipment_id, status, reason, source } = record;

  const s = parseDateString(start_time);
  const e = parseDateString(end_time);
  if (!s || !e || e.getTime() <= s.getTime()) return [];

  const out = [];
  let curStart = new Date(s);

  while (curStart < e){
    const midnight = startOfNextDay(curStart);
    const curEnd = e < midnight ? new Date(e) : new Date(midnight);

    out.push({
      equipment_id,
      status,
      reason: reason || null,
      source,            
      start: new Date(curStart),
      end: new Date(curEnd)
    });

    curStart = curEnd;
  }

  return out;
}

function buildMergedTimeline(autoIntervals, manualIntervals){
  const byEquipDate = new Map();

  function keyEquipDate(equipment, dateStr){
    return `${equipment}||${dateStr}`;
  }

  function dateStrOf(d){
    const y = d.getFullYear();
    const m = String(d.getMonth()+1).padStart(2,'0');
    const day = String(d.getDate()).padStart(2,'0');
    return `${y}-${m}-${day}`;
  }

  for (const r of [...autoIntervals, ...manualIntervals]){
    const equip = r.equipment_id;
    const date = dateStrOf(r.start); 
    const k = keyEquipDate(equip, date);
    if (!byEquipDate.has(k)) byEquipDate.set(k, { auto: [], manual: []});
    const bucket = byEquipDate.get(k);
    if ((r.source || '').toUpperCase() === 'MANUAL') {
      bucket.manual.push(r);
    } else {
      bucket.auto.push(r);
    }
  }

  const merged = [];

  for (const [k, buckets] of byEquipDate.entries()){
    const [equip, dateStr] = k.split('||');

    const dayStart = new Date(`${dateStr}T00:00:00`);
    const dayEnd = new Date(dayStart.getTime());
    dayEnd.setDate(dayEnd.getDate() + 1);

    const timePoints = new Set([dayStart.getTime(), dayEnd.getTime()]);
    for (const r of buckets.auto) {
      timePoints.add(r.start.getTime());
      timePoints.add(r.end.getTime());
    }
    for (const r of buckets.manual) {
      timePoints.add(r.start.getTime());
      timePoints.add(r.end.getTime());
    }

    const sortedPoints = Array.from(timePoints).sort((a,b)=>a-b).map(t=>new Date(t));

    for (let i=0; i<sortedPoints.length-1; i++){
      const segStart = sortedPoints[i];
      const segEnd = sortedPoints[i+1];
      if (segEnd.getTime() <= segStart.getTime()) continue;

      // Prefer manual intervals only when they fully cover this slice (manual must cover the slice)
      const coveringManual = buckets.manual.filter(r => r.start.getTime() <= segStart.getTime() && r.end.getTime() >= segEnd.getTime());
      let chosen = null;
      if (coveringManual.length > 0){
        chosen = coveringManual.reduce((acc, cur) => {
          if (!acc) return cur;
          return cur.start.getTime() > acc.start.getTime() ? cur : acc;
        }, null);
        merged.push({
          equipment_id: equip,
          source: 'MANUAL',
          status: chosen.status,
          reason: chosen.reason || null,
          start: new Date(segStart),
          end: new Date(segEnd)
        });
        continue;
      }

      // Otherwise, use any auto interval that fully covers this slice
      const coveringAuto = buckets.auto.filter(r => r.start.getTime() <= segStart.getTime() && r.end.getTime() >= segEnd.getTime());
      if (coveringAuto.length > 0){
        chosen = coveringAuto.reduce((acc, cur) => {
          if (!acc) return cur;
          return cur.start.getTime() > acc.start.getTime() ? cur : acc;
        }, null);
        merged.push({
          equipment_id: equip,
          source: 'AUTO',
          status: chosen.status,
          reason: null,
          start: new Date(segStart),
          end: new Date(segEnd)
        });
      }
    }
  }

  return merged;
}

function aggregateDowntime(mergedTimeline){
  const downtimeSegments = mergedTimeline.filter(s => String(s.status).toLowerCase() === 'down');
  const map = new Map();
  for (const seg of downtimeSegments){
    const date = seg.start.toISOString().split('T')[0];
    const equip = seg.equipment_id;
    const reason = seg.source === 'MANUAL' && seg.reason ? seg.reason : 'Status Down';
    const key = `${equip}|${date}|${reason}`;

    const durMs = seg.end.getTime() - seg.start.getTime();
    if (durMs <= 0) continue;

    const existing = map.get(key) || { totalMs: 0, minStart: seg.start, maxEnd: seg.end };
    existing.totalMs += durMs;
    if (seg.start.getTime() < existing.minStart.getTime()) existing.minStart = seg.start;
    if (seg.end.getTime() > existing.maxEnd.getTime()) existing.maxEnd = seg.end;
    map.set(key, existing);
  }
  return map;
}

function formatAndPrint(aggregatedMap){
  const rows = [];
  const MS_TO_HOURS = 1000 * 60 * 60;
  for (const [key, data] of aggregatedMap.entries()){
    const [equip, date, reason] = key.split('|');
    rows.push({
      Equipment: equip,
      Date: date,
      Reason: reason,
      Start: data.minStart.toISOString(),
      End: data.maxEnd.toISOString(),
      'Total Occurrence (Hours)': (data.totalMs / MS_TO_HOURS).toFixed(2)
    });
  }
  // Ensure deterministic chronological ordering: Equipment -> Date -> Start
  rows.sort((a, b) => {
    const an = Number(a.Equipment);
    const bn = Number(b.Equipment);
    if (!isNaN(an) && !isNaN(bn) && an !== bn) return an - bn;
    if (a.Equipment < b.Equipment) return -1;
    if (a.Equipment > b.Equipment) return 1;
    if (a.Date < b.Date) return -1;
    if (a.Date > b.Date) return 1;
    if (a.Start < b.Start) return -1;
    if (a.Start > b.Start) return 1;
    return 0;
  });
  console.log('--- Downtime Aggregation Report ---');
  console.table(rows);
}

function main(){
  const autoRaw = loadJsonFile(STATUS_FILE);
  const manualRaw = loadJsonFile(MANUAL_FILE);

  if (!autoRaw.length && !manualRaw.length){
    console.error("Both input files empty or missing. Nothing to do.");
    return;
  }

  const processedAuto = autoRaw.flatMap(r => 
    splitAcrossMidnight({
      start_time: r.start_time,
      end_time: r.end_time,
      equipment_id: r.equipment_id,
      status: r.status,
      reason: r.reason || null,
      source: 'AUTO'
    })
  );

  const processedManual = manualRaw.flatMap(r => 
    splitAcrossMidnight({
      start_time: r.start_time,
      end_time: r.end_time,
      equipment_id: r.equipment_id,
      status: r.status,
      reason: r.reason || null,
      source: 'MANUAL'
    })
  );

  function minIso(arr){
    if (!arr || !arr.length) return null;
    return new Date(Math.min(...arr.map(x=>x.start.getTime()))).toISOString();
  }
  console.error('DEBUG: processedAuto count=', processedAuto.length, 'earliest=', minIso(processedAuto));
  console.error('DEBUG: processedManual count=', processedManual.length, 'earliest=', minIso(processedManual));

  const merged = buildMergedTimeline(processedAuto, processedManual);
  const aggregated = aggregateDowntime(merged);
  formatAndPrint(aggregated);
}

main();

function run() {
  const autoRaw = loadJsonFile(STATUS_FILE);
  const manualRaw = loadJsonFile(MANUAL_FILE);

  if (!autoRaw.length && !manualRaw.length){
    throw new Error("Both input files empty or missing.");
  }

  const processedAuto = autoRaw.flatMap(r => 
    splitAcrossMidnight({
      start_time: r.start_time,
      end_time: r.end_time,
      equipment_id: r.equipment_id,
      status: r.status,
      reason: r.reason || null,
      source: 'AUTO'
    })
  );

  const processedManual = manualRaw.flatMap(r => 
    splitAcrossMidnight({
      start_time: r.start_time,
      end_time: r.end_time,
      equipment_id: r.equipment_id,
      status: r.status,
      reason: r.reason || null,
      source: 'MANUAL'
    })
  );

  const merged = buildMergedTimeline(processedAuto, processedManual);
  const aggregated = aggregateDowntime(merged);

  const result = [];
  const MS_TO_HOURS = 1000 * 60 * 60;

  for (const [key, totalMs] of aggregated.entries()){
    const [equip, date, reason] = key.split('|');
    result.push({
      Equipment: equip,
      Date: date,
      Reason: reason,
      TotalHours: (totalMs / MS_TO_HOURS).toFixed(2)
    });
  }

  return result;
}

module.exports = { run };