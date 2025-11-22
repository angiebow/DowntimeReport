const fs = require('fs');
const data = JSON.parse(fs.readFileSync('status.json','utf8'));
function parseDateString(dtStr){
  if(!dtStr) return null;
  let s = dtStr.trim();
  s = s.replace(/\//g,'-');
  if (s.indexOf('T') === -1 && s.indexOf(' ') !== -1) s = s.replace(' ', 'T');
  const d = new Date(s);
  if (isNaN(d.getTime())){
    const parsed = Date.parse(s);
    if (isNaN(parsed)) return null;
    return new Date(parsed);
  }
  return d;
}

for (let i=0;i<60 && i<data.length;i++){
  const r = data[i];
  const s = parseDateString(r.start_time);
  const e = parseDateString(r.end_time);
  console.log(i, r.equipment_id, r.start_time, '->', r.end_time, 'parsedStart=', s? s.toISOString() : 'NULL', 'parsedEnd=', e? e.toISOString() : 'NULL');
}

console.log('Total records in status.json:', data.length);
