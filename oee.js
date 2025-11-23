// oee.js (FIXED)

const fs = require('fs');
const path = require('path');

const STATUS_FILE = 'status.json';
const PRODUCTION_FILE = 'production.json';

function loadJson(name){
  const p = path.join(__dirname, name);
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

// -------- FIXED DATE PARSING ------------
function parseDateString(dt){
  if (!dt) return null;
  let s = dt.replace(/\//g, '-').replace(' ', 'T');
  let d = new Date(s);
  return isNaN(d) ? null : d;
}

function startOfDay(d){ return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function startOfNextDay(d){ let x = startOfDay(d); x.setDate(x.getDate()+1); return x; }

// Split on midnight
function splitAcrossMidnight(record, startField, endField){
  const s = parseDateString(record[startField]);
  const e = parseDateString(record[endField]);
  if (!s || !e || e <= s) return [];

  const out = [];
  let cur = new Date(s);
  while (cur < e){
    const midnight = startOfNextDay(cur);
    const endSeg = e < midnight ? new Date(e) : new Date(midnight);
    let copy = { ...record };
    copy.start = new Date(cur);
    copy.end = new Date(endSeg);
    out.push(copy);
    cur = endSeg;
  }
  return out;
}

// Intersection ms
function intersectionMs(aS,aE,bS,bE){
  const s = Math.max(aS.getTime(), bS.getTime());
  const e = Math.min(aE.getTime(), bE.getTime());
  return Math.max(0, e-s);
}

// -------------- FIX: Support alternate production field names -------------
function normalizeProductionFields(p){
  return {
    equipment_id: p.equipment_id,
    start_time: p.start_time ?? p.start_production,
    end_time: p.end_time ?? p.finish_production,

    planned_qty: p.planned_quantity ?? p.planned_qty ?? 0,
    planned_duration_sec: p.planned_duration_in_second ?? 0,

    actual_qty: p.actual_quantity ?? p.actual_qty ?? 0,
    defect_qty: p.defect_quantity ?? p.defect_qty ?? 0,
  };
}

function prepareSegments(statusRaw, prodRaw){
  const groups = {};

  // STATUS
  for (let s of statusRaw){
    s.status = String(s.status).toUpperCase();
    const split = splitAcrossMidnight(s, "start_time", "end_time");
    split.forEach(seg=>{
      const equip = seg.equipment_id;
      const date = seg.start.toISOString().slice(0,10);
      groups[equip] ??= {};
      groups[equip][date] ??= { status: [], prod: [] };
      groups[equip][date].status.push(seg);
    });
  }

  // PRODUCTION
  for (let p of prodRaw){
    const np = normalizeProductionFields(p);        // FIXED
    const split = splitAcrossMidnight(np, "start_time", "end_time");
    split.forEach(seg=>{
      const equip = seg.equipment_id;
      const date = seg.start.toISOString().slice(0,10);
      groups[equip] ??= {};
      groups[equip][date] ??= { status: [], prod: [] };
      groups[equip][date].prod.push(seg);
    });
  }

  return groups;
}

// Compute OEE
function computeOEE(groups){
  const rows = [];

  for (let equip of Object.keys(groups)){
    for (let date of Object.keys(groups[equip])){
      const g = groups[equip][date];
      if (g.prod.length === 0) continue;

      let runMS=0, idleMS=0, downMS=0;

      for (let p of g.prod){
        for (let s of g.status){
          const ms = intersectionMs(p.start, p.end, s.start, s.end);
          if (ms <= 0) continue;

          switch(s.status){
            case 'RUNNING': runMS += ms; break;
            case 'IDLE': idleMS += ms; break;
            case 'DOWN': downMS += ms; break;
            // OFFLINE ignored
          }
        }
      }

      const denom = runMS + idleMS + downMS;
      const A = denom > 0 ? (runMS + idleMS) / denom : null;

      // PERFORMANCE & QUALITY
      let planQty=0, actualQty=0, defects=0, planDur=0, actDur=0;
      for (let p of g.prod){
        planQty += p.planned_qty;
        actualQty += p.actual_qty;
        defects += p.defect_qty;

        planDur += p.planned_duration_sec;
        actDur += (p.end - p.start)/1000;
      }

      const idealCycle = planQty > 0 ? planDur / planQty : null;
      const actCycle = actualQty > 0 ? actDur / actualQty : null;

      let P = null;
      if (idealCycle && actCycle) P = Math.min(1, idealCycle / actCycle);

      const Q = actualQty > 0 ? (actualQty - defects)/actualQty : null;

      const OEE = (A && P && Q) ? A * P * Q : null;

      rows.push({
        equipment: equip,
        date,
        A, P, Q,
        OEE
      });
    }
  }
  return rows;
}

function main(){
  const status = loadJson(STATUS_FILE);
  const prod = loadJson(PRODUCTION_FILE);

  const groups = prepareSegments(status, prod);
  const rows = computeOEE(groups);

  if (rows.length === 0){
    console.log("❌ No OEE rows generated.");
  } else {
    console.log(rows);
  }
}

main();
