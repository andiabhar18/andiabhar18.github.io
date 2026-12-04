const witaOffset = 8*3600*1000;
const fmt = new Intl.DateTimeFormat('id-ID',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const monthFmt = new Intl.DateTimeFormat('id-ID',{month:'long',year:'numeric',timeZone:'UTC'});
export function groupRows(rows,unit) {
  const groups = new Map();
  for (const row of rows) {
    const d = new Date(row.time+witaOffset);
    d.setUTCHours(0,0,0,0);
    if (unit === 'month') d.setUTCDate(1);
    if (unit === 'week') d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);
    const key = +d;
    if (!groups.has(key)) {
      let label = fmt.format(d);
      if (unit === 'month') label = monthFmt.format(d);
      if (unit === 'week') label += ' – '+fmt.format(key+6*86400000);
      groups.set(key,{key,label,count:0,total:0,income:0,rows:[]});
    }
    const group = groups.get(key);
    group.count++;
    group.rows.push(row);
    if (row.direction === 'in') group.income += row.amount;
    else group.total += row.amount;
  }
  return [...groups.values()].sort((a,b) => b.key-a.key);
}
