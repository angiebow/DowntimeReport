const fs = require('fs');
const path = require('path');

const STATUS_FILE = 'status.json';
const MANUAL_FILE = 'manual_status.json';

function loadJsonFile(filename){
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, filename),'utf8')); }
  catch(e){ console.error('load error', e.message); return []; }
}

function parseDateString(dtStr){
  if (!dtStr) return null;
  let s = String(dtStr).trim();
  s = s.replace(/\//g, '-');
  s = s.replace(' ', 'T');
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:T(.*))?$/);
  if (m) {
    const Y = m[1]; const MM = String(m[2]).padStart(2,'0'); const DD = String(m[3]).padStart(2,'0');
    const rest = m[4] || '00:00:00'; const iso = `${Y}-${MM}-${DD}T${rest}`;
    const d = new Date(iso); if (!isNaN(d.getTime())) return d;
  }
  const d2 = new Date(s); if (!isNaN(d2.getTime())) return d2; const p = Date.parse(s); if (isNaN(p)) return null; return new Date(p);
}
function startOfNextDay(d){ const r = new Date(d.getFullYear(), d.getMonth(), d.getDate(),0,0,0,0); r.setDate(r.getDate()+1); return r; }
function splitAcrossMidnight(record){
  const s = parseDateString(record.start_time); const e = parseDateString(record.end_time);
  if (!s || !e || e.getTime() <= s.getTime()) return [];
  const out = []; let cur = new Date(s);
  while (cur < e){ const mid = startOfNextDay(cur); const curEnd = e < mid ? new Date(e) : new Date(mid); out.push({...record, start: new Date(cur), end: new Date(curEnd)}); cur = curEnd; }
  return out;
}

function buildMergedTimeline(autoIntervals, manualIntervals){
  const by = new Map();
  const key = (equip,d)=>`${equip}||${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const add = r=>{ const k = key(r.equipment_id, r.start); if(!by.has(k)) by.set(k,{auto:[],manual:[]}); const b=by.get(k); ((r.source||'').toUpperCase()==='MANUAL'?b.manual:b.auto).push(r); };
  [...autoIntervals,...manualIntervals].forEach(add);
  const merged=[];
  for(const [k,buckets] of by.entries()){
    const pts = new Set(); buckets.auto.concat(buckets.manual).forEach(r=>{pts.add(r.start.getTime()); pts.add(r.end.getTime());});
    const sorted = Array.from(pts).sort((a,b)=>a-b).map(t=>new Date(t));
    for(let i=0;i<sorted.length-1;i++){ const s=sorted[i], e=sorted[i+1]; const cms = buckets.manual.filter(r=>r.start.getTime()<=s.getTime() && r.end.getTime()>=e.getTime()); if(cms.length){ const chosen = cms.reduce((a,c)=>!a||c.start>a.start?c:a,null); merged.push({equipment_id:k.split('||')[0],source:'MANUAL',status:chosen.status,reason:chosen.reason||null,start:s,end:e}); continue; } const cas = buckets.auto.filter(r=>r.start.getTime()<=s.getTime() && r.end.getTime()>=e.getTime()); if(cas.length){ const chosen = cas.reduce((a,c)=>!a||c.start>a.start?c:a,null); merged.push({equipment_id:k.split('||')[0],source:'AUTO',status:chosen.status,reason:null,start:s,end:e}); }
    }
  }
  return merged;
}

(function(){
  const autoRaw = loadJsonFile(STATUS_FILE);
  const manualRaw = loadJsonFile(MANUAL_FILE);
  const processedAuto = autoRaw.flatMap(r=> splitAcrossMidnight({...r, source:'AUTO'}));
  const processedManual = manualRaw.flatMap(r=> splitAcrossMidnight({...r, source:'MANUAL'}));
  const merged = buildMergedTimeline(processedAuto, processedManual);

  const autoInterval = {start: parseDateString('2024/12/1 10:37:36'), end: parseDateString('2024/12/1 13:02:14')};
  const manualInterval = {start: parseDateString('2024/12/1 17:09:30'), end: parseDateString('2024/12/1 17:49:16')};

  const overlaps = seg => !(seg.end.getTime() <= autoInterval.start.getTime() || seg.start.getTime() >= autoInterval.end.getTime());
  const overlapsManual = seg => !(seg.end.getTime() <= manualInterval.start.getTime() || seg.start.getTime() >= manualInterval.end.getTime());

  console.log('Segments overlapping AUTO DOWN 10:37-13:02:');
  merged.filter(m=>String(m.equipment_id)==='1' && overlaps(m)).forEach(s=> console.log(`${s.source} ${s.status} ${s.reason||'n/a'} ${s.start.toISOString()} -> ${s.end.toISOString()} (${((s.end-s.start)/3600000).toFixed(4)}h)`));

  console.log('\nSegments overlapping MANUAL RUNNING 17:09-17:49:');
  merged.filter(m=>String(m.equipment_id)==='1' && overlapsManual(m)).forEach(s=> console.log(`${s.source} ${s.status} ${s.reason||'n/a'} ${s.start.toISOString()} -> ${s.end.toISOString()} (${((s.end-s.start)/3600000).toFixed(4)}h)`));

  const totalAutoDay = merged.filter(m=>String(m.equipment_id)==='1' && m.start.toISOString().startsWith('2024-12-01') && String(m.status).toLowerCase()==='down')
    .reduce((acc,s)=>acc + (s.end.getTime()-s.start.getTime()),0)/3600000;
  console.log(`\nTotal DOWN hours for equipment 1 on 2024-12-01: ${totalAutoDay.toFixed(4)}h`);
})();
