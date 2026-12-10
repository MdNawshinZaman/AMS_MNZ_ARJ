// Polls the summary every 10 s. Pops up an alert with a beep when a new
// applicant is reported, keeps the unread count in the tab title, and
// refreshes the session table on the list page.
(function () {
  var script = document.currentScript;
  var summaryUrl = script.getAttribute('data-summary-url');
  var detailBase = script.getAttribute('data-detail-base');
  var SEEN_KEY = 'amsProctorSeenReports';
  var baseTitle = document.title;

  function loadSeen() {
    try { return JSON.parse(localStorage.getItem(SEEN_KEY) || 'null'); } catch (e) { return null; }
  }
  function saveSeen(ids) {
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(ids)); } catch (e) { /* ignore */ }
  }

  function beep() {
    try {
      var ctx = new (window.AudioContext || window.webkitAudioContext)();
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.value = 0.15;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.4);
    } catch (e) { /* audio blocked until the user interacts; the pop-up still shows */ }
  }

  function showAlert(row) {
    var box = document.getElementById('alert');
    box.textContent = '';
    var text = document.createElement('div');
    text.textContent = 'New report: ' + (row.full_name || row.username) + ' (exam ' + row.exam_id + ')';
    var link = document.createElement('a');
    link.href = detailBase + row.id + '/';
    link.textContent = 'Open report';
    box.appendChild(text);
    box.appendChild(link);
    box.style.display = 'block';
    setTimeout(function () { box.style.display = 'none'; }, 15000);
  }

  function refreshRows() {
    var tbody = document.getElementById('session-rows');
    if (!tbody) return;
    fetch(location.pathname + '?rows=1', { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.text() : null; })
      .then(function (html) { if (html !== null) tbody.innerHTML = html; })
      .catch(function () {});
  }

  function poll() {
    fetch(summaryUrl, { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data) return;
        var seen = loadSeen();
        if (seen === null) { seen = data.reported_ids; saveSeen(seen); }
        var fresh = data.reported.filter(function (row) { return seen.indexOf(row.id) === -1; });
        if (fresh.length) {
          fresh.forEach(showAlert);
          beep();
          saveSeen(seen.concat(fresh.map(function (row) { return row.id; })));
          window.__amsUnread = (window.__amsUnread || 0) + fresh.length;
        }
        document.title = window.__amsUnread ? '(' + window.__amsUnread + ') ' + baseTitle : baseTitle;
        refreshRows();
      })
      .catch(function () {});
  }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) { window.__amsUnread = 0; document.title = baseTitle; }
  });
  poll();
  setInterval(poll, 10000);
})();
