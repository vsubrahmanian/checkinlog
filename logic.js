/* CheckInLog: calendar and compliance rules. Shared by the page and the tests. */
(function (root) {
  const YEAR = 2027;
  const pad = n => String(n).padStart(2, '0');
  const D = (y, m, d) => new Date(y, m, d);
  const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDays = (d, n) => D(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const fromKey = k => { const [y, m, d] = k.split('-').map(Number); return D(y, m - 1, d); };
  // getDay(): 0 = Sunday, 1 = Monday
  const firstMonday = (y, m) => { const d = D(y, m, 1); return addDays(d, (1 - d.getDay() + 7) % 7); };
  const isWeekday = d => d.getDay() >= 1 && d.getDay() <= 5;

  // A quarter starts on the first Monday of its first month and ends the day before
  // the next quarter starts. Q4 runs to the day before next year's Q1, so its last week
  // is a full Monday-Sunday week and takes in Jan 1-3 of the next year where needed.
  function quarters(year = YEAR) {
    const starts = [0, 3, 6, 9].map(m => firstMonday(year, m));
    return starts.map((s, i) => {
      const end = addDays(i < 3 ? starts[i + 1] : firstMonday(year + 1, 0), -1);
      const weeks = [];
      for (let ws = s; ws <= end; ws = addDays(ws, 7)) {
        const days = [];
        for (let j = 0; j < 7; j++) { const d = addDays(ws, j); if (d <= end) days.push(d); }
        weeks.push({ start: ws, end: days[days.length - 1], days });
      }
      return { id: i + 1, name: 'Q' + (i + 1), start: s, end, weeks };
    });
  }

  // Office days needed for a week. Each weekday marked as a holiday (or as leave) takes
  // one day off the target, but only when the matching setting is on.
  function weekTarget(week, data) {
    const st = data.settings, off = [];
    if (st.holidayReduces) off.push('h');
    if (st.leaveReduces) off.push('l');
    const n = week.days.filter(d => isWeekday(d) && off.includes(data.days[key(d)])).length;
    return Math.max(0, st.req - n);
  }

  // A week marked "not applicable" (parental, medical leave...) is left out of its quarter.
  const isNA = (week, data) => !!(data.na && data.na[key(week.start)]);

  // Office days up to today are done; office days after today are a plan.
  function evalWeek(week, data, today) {
    const isO = d => data.days[key(d)] === 'o';
    const office = week.days.filter(d => isO(d) && d <= today).length;
    const plan = week.days.filter(d => isO(d) && d > today).length;
    const target = weekTarget(week, data);
    let state;
    if (isNA(week, data)) state = 'na';
    else if (office >= target) state = 'met';
    else if (week.end < today) state = 'missed';
    else if (office + plan >= target) state = 'planned';
    else if (week.start > today) state = 'upcoming';
    else state = 'current';
    return { office, plan, target, state, short: Math.max(0, target - office - plan) };
  }

  // Bring stored data (any version) into the current shape.
  function normalize(o) {
    const s = (o && o.settings) || {};
    const days = {}, na = {};
    for (const [k, v] of Object.entries((o && o.days) || {})) if (/^\d{4}-\d\d-\d\d$/.test(k) && ['o', 'w', 'l', 'h'].includes(v)) days[k] = v;
    for (const [k, v] of Object.entries((o && o.na) || {})) if (/^\d{4}-\d\d-\d\d$/.test(k) && v) na[k] = true;
    const old = !!s.leaveReduces; // version 1 had one switch covering both
    return {
      settings: {
        req: [1, 2, 3, 4, 5].includes(+s.req) ? +s.req : 3,
        // On by default. Settings saved before this default (sv < 2) are switched on once.
        holidayReduces: (+s.sv || 0) >= 2 ? !!s.holidayReduces : true,
        leaveReduces: old,
        wfhDefault: s.wfhDefault === undefined ? true : !!s.wfhDefault, // unmarked weekdays show as WFH; on by default
        year: Number.isInteger(+s.year) && +s.year >= 2020 && +s.year <= 2040 ? +s.year : YEAR,
        sv: 2,
      },
      days, na,
    };
  }

  // Smallest number of met weeks whose share is strictly above the threshold.
  const needAbove = (n, pct) => Math.floor((pct * n) / 100) + 1;

  function evalQuarter(q, data, today) {
    const weeks = q.weeks.map(w => ({ ...w, ...evalWeek(w, data, today) }));
    const na = weeks.filter(w => w.state === 'na').length;
    const n = weeks.length - na;               // weeks that count
    const met = weeks.filter(w => w.state === 'met').length;
    const missed = weeks.filter(w => w.state === 'missed').length;
    const planned = weeks.filter(w => w.state === 'planned').length;
    const open = n - met - missed;
    const decided = met + missed;             // weeks already settled, to date
    const toDate = decided ? met / decided : null;
    const needG = needAbove(n, 70), needY = needAbove(n, 50);
    const best = n ? (n - missed) / n : 1;    // the (n - x) / n score, if every open week is met
    const sofar = n ? met / n : 1;            // score if no further week were met
    const withPlan = n ? (met + planned) / n : 1; // score if every planned week happens
    const status = p => (p * 100 > 70 ? 'green' : p * 100 > 50 ? 'yellow' : 'red');
    return {
      weeks, n, na, met, missed, planned, open, decided, toDate, withPlan, needG, needY, best, sofar,
      status: status(best),                   // best status still reachable
      locked: status(sofar),                  // status already secured
      planStatus: status(withPlan),
      missesLeftG: n - needG - missed,         // more misses allowed while staying green
      missesLeftY: n - needY - missed,
      moreForG: Math.max(0, needG - met),      // more met weeks needed for green
      moreForY: Math.max(0, needY - met),
    };
  }

  const api = { YEAR, key, fromKey, addDays, firstMonday, isWeekday, quarters, weekTarget, evalWeek, evalQuarter, normalize, isNA, needAbove };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CIL = api;
})(this);
