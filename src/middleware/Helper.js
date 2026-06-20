function formatDateTime(date = new Date(), timeZone = 'UTC') {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false
  })
  .formatToParts(date)
  .reduce((acc, p) => {
    if (p.type !== 'literal') acc[p.type] = p.value; // skip separators
    return acc;
  }, {});

  return `${parts.year}_${parts.month}_${parts.day}_${parts.hour}_${parts.minute}_${parts.second}`;
}

module.exports = { formatDateTime };