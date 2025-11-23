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

function startOfNextDay(d){
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0,0,0,0);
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

function msToHours(ms){ return ms/1000/60/60; }

(function run(){
  const autoRaw = loadJsonFile(STATUS_FILE);
  const manualRaw = loadJsonFile(MANUAL_FILE);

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

  const targetEquip = '1';
  const targetDate = '2024-12-01';

  console.log(`Processed auto intervals: ${processedAuto.length}, manual: ${processedManual.length}`);

  const relevant = merged.filter(s => String(s.equipment_id) === String(targetEquip) && s.start.toISOString().startsWith(targetDate));
  console.log(`Merged segments for equipment ${targetEquip} on ${targetDate}: count=${relevant.length}`);
  for (const seg of relevant){
    const dur = msToHours(seg.end.getTime() - seg.start.getTime());
    console.log(`- ${seg.source} ${seg.status} ${seg.reason||'n/a'} ${seg.start.toISOString()} -> ${seg.end.toISOString()} = ${dur.toFixed(4)} h`);
  }

  const total = relevant.reduce((acc, s)=> acc + (s.end.getTime()-s.start.getTime()), 0);
  console.log(`Total hours aggregated for ${targetEquip} ${targetDate}: ${msToHours(total).toFixed(4)} h`);
})();
