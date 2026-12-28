/* Demo scene: PairPrep workspace hub (route /dashboard).
   Fictional demo data. Stage is 1128 x 680 logical px.
   The markup's default state IS the first frame (the hero laptop shows it
   before the timeline runs); the timeline only animates changes. */
(function () {
  'use strict';
  if (!window.PP || !PP.demos) return;

  var C_RING = 2 * Math.PI * 46;   // challenge ring circumference
  var C_DONUT = 2 * Math.PI * 38;  // coding-progress donut circumference

  // Position of an element inside the stage (ignores transforms).
  function pt(el, root, fx, fy) {
    var x = 0, y = 0, n = el;
    while (n && n !== root) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
    return { x: x + el.offsetWidth * (fx == null ? 0.5 : fx), y: y + el.offsetHeight * (fy == null ? 0.5 : fy) };
  }

  var ICON = {
    code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    clip: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
    mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 10v1a7 7 0 0 1-14 0v-1"/><path d="M12 18v4"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7"/><path d="M18.5 14.5A6.5 6.5 0 0 1 21.5 20"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  };
  function ic(name, cls) {
    return '<svg class="' + (cls || '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[name] + '</svg>';
  }
  var CURSOR = '<div class="dm-cursor"><span class="dm-cursor__ring"></span><svg class="dm-cursor__ptr" viewBox="0 0 24 24"><path d="M5 2.8v15.6l4.3-4.1 2.9 6.6 2.6-1.1-2.9-6.5h6z"/></svg></div>';

  // Donut segments (21 / 43 / 9 of 73 solved out of 150) with 2px gaps.
  function donutSegs(B) {
    var parts = [['e', 21], ['m', 43], ['h', 9]], total = 73, off = 0, out = '';
    parts.forEach(function (p) {
      var len = C_DONUT * p[1] / total;
      out += '<circle class="' + B + 'seg ' + B + 'seg--' + p[0] + '" cx="50" cy="50" r="38" stroke-dasharray="' + Math.max(0, len - 2).toFixed(2) + ' ' + C_DONUT.toFixed(2) + '" stroke-dashoffset="' + (-off).toFixed(2) + '"/>';
      off += len;
    });
    return out;
  }

  function html() {
    var B = 'dm-dashboard__';
    return '' +
    '<div class="' + B + 'wrap">' +
      '<header class="' + B + 'hero">' +
        '<div class="' + B + 'hello-wrap">' +
          '<p class="' + B + 'kicker">Rooms, problems and streak</p>' +
          '<div class="dm-h3 ' + B + 'hello">Good evening, Aarav</div>' +
          '<p class="' + B + 'sub">Jump back into a room or solve your next PairPrep 150 problem.</p>' +
        '</div>' +
        '<div class="' + B + 'stats">' +
          '<div class="' + B + 'stat ' + B + 'stat--lvl">' +
            '<div class="' + B + 'stat-top"><span>PairPrep 150</span><span><b class="' + B + 'xp">73</b> / 150 solved</span></div>' +
            '<div class="' + B + 'lvl-track"><i class="' + B + 'lvl-fill"></i></div>' +
          '</div>' +
          '<div class="' + B + 'stat ' + B + 'stat--streak">' +
            '<span>Streak</span><b><span class="' + B + 'hn">12</span> days</b>' +
          '</div>' +
        '</div>' +
      '</header>' +

      '<div class="' + B + 'grid">' +
        /* ---- column A ---- */
        '<div class="' + B + 'col">' +
          '<section class="' + B + 'card ' + B + 'continue">' +
            '<div class="' + B + 'head"><div class="dm-h4">Resume last room</div><span class="' + B + 'tag">Practice</span></div>' +
            '<div class="' + B + 'prob">' +
              '<span class="' + B + 'prob-ic">' + ic('code') + '</span>' +
              '<div class="' + B + 'prob-txt">' +
                '<span class="' + B + 'mono">Last run &middot; Python 3 / C++20</span>' +
                '<b>Two Sum</b>' +
                '<span class="' + B + 'tags"><span class="' + B + 'diff ' + B + 'diff--e">Easy</span><span class="' + B + 'tag">Arrays</span><span class="' + B + 'tag">Hash Map</span></span>' +
              '</div>' +
            '</div>' +
            '<pre class="' + B + 'code"><span><i class="k">def</i> <i class="f">twoSum</i>(self, nums, target):</span>' +
              '<span>    seen = {}</span>' +
              '<span>    <i class="k">for</i> i, x <i class="k">in</i> enumerate(nums):</span>' +
              '<span>        <i class="k">if</i> target - x <i class="k">in</i> seen: <i class="k">return</i> [seen[target-x], i]</span></pre>' +
            '<div class="' + B + 'cfoot">' +
              '<span class="' + B + 'status"><i></i>2 peers synced &middot; 55 tests</span>' +
              '<span class="' + B + 'btn">Open room' + ic('arrow') + '</span>' +
            '</div>' +
          '</section>' +

          '<section class="' + B + 'card ' + B + 'progress">' +
            '<div class="' + B + 'head"><div class="dm-h4">PairPrep 150</div><span class="' + B + 'meta"><b>73</b> solved</span></div>' +
            '<div class="' + B + 'prow">' +
              '<div class="' + B + 'donut">' +
                '<svg viewBox="0 0 100 100" aria-hidden="true">' +
                  '<circle class="' + B + 'donut-track" cx="50" cy="50" r="38"/>' + donutSegs(B) +
                '</svg>' +
                '<span class="' + B + 'donut-c"><b>73</b><small>/ 150</small></span>' +
              '</div>' +
              '<div class="' + B + 'bars">' +
                '<div class="' + B + 'bar ' + B + 'bar--e"><span>Easy</span><b>21</b><div class="' + B + 'track"><i style="width:75%"></i></div></div>' +
                '<div class="' + B + 'bar ' + B + 'bar--m"><span>Medium</span><b>43</b><div class="' + B + 'track"><i style="width:43%"></i></div></div>' +
                '<div class="' + B + 'bar ' + B + 'bar--h"><span>Hard</span><b>9</b><div class="' + B + 'track"><i style="width:42%"></i></div></div>' +
              '</div>' +
            '</div>' +
            '<div class="' + B + 'next">' +
              '<div class="' + B + 'next-h"><b>Next in Blind 75</b><span>Unsolved, easiest first</span></div>' +
              '<div class="' + B + 'nrow"><span class="' + B + 'diff ' + B + 'diff--e">Easy</span><span class="' + B + 'nrow-t">Valid Parentheses</span><span class="' + B + 'solve">Solve</span></div>' +
              '<div class="' + B + 'nrow"><span class="' + B + 'diff ' + B + 'diff--m">Medium</span><span class="' + B + 'nrow-t">Group Anagrams</span><span class="' + B + 'solve">Solve</span></div>' +
            '</div>' +
          '</section>' +
        '</div>' +

        /* ---- column B ---- */
        '<div class="' + B + 'col">' +
          '<section class="' + B + 'card ' + B + 'challenge">' +
            '<div class="' + B + 'head"><div class="dm-h4">Blind 75 checklist</div><span class="' + B + 'meta ' + B + 'mono">2 tracks synced</span></div>' +
            '<div class="' + B + 'ringrow">' +
              '<div class="' + B + 'ring">' +
                '<svg viewBox="0 0 110 110" aria-hidden="true">' +
                  '<circle class="' + B + 'ring-track" cx="55" cy="55" r="46"/>' +
                  '<circle class="' + B + 'ring-fill" cx="55" cy="55" r="46" stroke-dasharray="' + C_RING.toFixed(2) + '" stroke-dashoffset="' + (C_RING / 3).toFixed(2) + '"/>' +
                '</svg>' +
                '<span class="' + B + 'ring-c"><span class="' + B + 'rc ' + B + 'rc--a"><b>2/3</b><small>today</small></span><span class="' + B + 'rc ' + B + 'rc--b"><b>3/3</b><small>all done</small></span></span>' +
              '</div>' +
              '<div class="' + B + 'ringtxt">' +
                '<b>Today&rsquo;s practice</b>' +
                '<span>Pass all hidden tests in Python, C++20 or JS to log your streak.</span>' +
                '<span class="' + B + 'xpnote"><span><span class="' + B + 'xpn">58</span></span> tests passed</span>' +
              '</div>' +
            '</div>' +
            '<ul class="' + B + 'missions">' +
              '<li class="is-done"><span class="' + B + 'mcheck">' + ic('check') + '</span><span class="' + B + 'mt">Valid Parentheses &middot; Stack</span><span class="' + B + 'mxp">58/58</span></li>' +
              '<li class="is-done"><span class="' + B + 'mcheck">' + ic('check') + '</span><span class="' + B + 'mt">Invert Binary Tree &middot; Trees</span><span class="' + B + 'mxp">60/60</span></li>' +
              '<li class="' + B + 'm3"><span class="' + B + 'mbg"></span><span class="' + B + 'mcheck"><span class="' + B + 'mcheck-on">' + ic('check') + '</span></span><span class="' + B + 'mt">Merge Intervals<small>Blind 75 &middot; Medium</small></span><span class="' + B + 'mxp">59/59</span></li>' +
            '</ul>' +
            '<div class="' + B + 'cta-wrap">' +
              '<span class="' + B + 'cta"><span class="' + B + 'cta-a">Submit solution' + ic('arrow') + '</span><span class="' + B + 'cta-b">' + ic('check') + 'Accepted &middot; 59/59</span></span>' +
            '</div>' +
          '</section>' +

          '<section class="' + B + 'card ' + B + 'streak">' +
            '<div class="' + B + 'streak-top">' +
              '<div class="' + B + 'streak-n"><b class="' + B + 'sn">12</b><span>day streak</span></div>' +
              '<div class="' + B + 'best"><small>Best</small><b>21 days</b></div>' +
            '</div>' +
            '<div class="' + B + 'week">' +
              ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(function (d, i) {
                var cls = i < 5 ? ' is-on' : (i === 5 ? ' is-today' : '');
                return '<span class="' + B + 'day' + cls + '"><i>' + (i === 5 ? '<em></em>' : '') + '</i><small>' + d + '</small></span>';
              }).join('') +
            '</div>' +
            '<div class="' + B + 'streak-foot">' +
              '<span class="' + B + 'swap"><span class="' + B + 'sw-a">5 days active this week</span><span class="' + B + 'sw-b">6 days active this week</span></span>' +
              '<span class="' + B + 'swap ' + B + 'swap--chip"><span class="' + B + 'sw-a">Keep it alive today</span><span class="' + B + 'sw-b">Streak saved</span></span>' +
            '</div>' +
          '</section>' +
        '</div>' +

        /* ---- column C ---- */
        '<div class="' + B + 'col">' +
          '<section class="' + B + 'card ' + B + 'prep">' +
            '<div class="' + B + 'head"><div class="dm-h4">Batch judge</div><span class="' + B + 'private">' + ic('lock') + 'No network</span></div>' +
            '<div class="' + B + 'prep-row">' +
              '<div><b class="' + B + 'score">158</b><span class="' + B + 'score-l">Bank problems &middot; <em>8,891</em> tests</span></div>' +
              '<svg class="' + B + 'spark" viewBox="0 0 140 48" aria-hidden="true"><path class="' + B + 'spark-area" d="M2 40 L22 36 L40 38 L58 28 L78 30 L96 20 L116 22 L138 10 L138 48 L2 48 Z"/><path class="' + B + 'spark-line" d="M2 40 L22 36 L40 38 L58 28 L78 30 L96 20 L116 22 L138 10"/><circle class="' + B + 'spark-dot" cx="138" cy="10" r="3"/></svg>' +
            '</div>' +
            '<div class="' + B + 'rank"><span>Sandboxed runtimes</span><b>3</b><span class="' + B + 'top">Py &middot; C++20 &middot; JS</span></div>' +
          '</section>' +

          '<section class="' + B + 'card ' + B + 'up">' +
            '<div class="' + B + 'head"><div class="dm-h4">Active rooms</div></div>' +
            '<div class="' + B + 'seg-ctl"><i class="' + B + 'seg-pill"></i><span class="' + B + 'seg-a">Practice <em>3</em></span><span class="' + B + 'seg-b">Interview <em>3</em></span></div>' +
            '<div class="' + B + 'lists">' +
              '<ul class="' + B + 'list ' + B + 'list--a">' +
                '<li><span class="' + B + 'li-ic">' + ic('users') + '</span><span class="' + B + 'li-t"><b>Arrays Pair Session</b><small>Two Sum &middot; Python 3 &middot; 2 online</small></span></li>' +
                '<li><span class="' + B + 'li-ic">' + ic('clip') + '</span><span class="' + B + 'li-t"><b>Graphs Study Room</b><small>Course Schedule &middot; C++20</small></span><span class="' + B + 'now">Synced</span></li>' +
                '<li><span class="' + B + 'li-ic">' + ic('users') + '</span><span class="' + B + 'li-t"><b>DP Review with Kabir</b><small>Coin Change &middot; JavaScript</small></span></li>' +
              '</ul>' +
              '<ul class="' + B + 'list ' + B + 'list--b">' +
                '<li><span class="' + B + 'li-ic">' + ic('users') + '</span><span class="' + B + 'li-t"><b>Mock with Riya M.</b><small>45 min &middot; You interview</small></span></li>' +
                '<li><span class="' + B + 'li-ic">' + ic('clip') + '</span><span class="' + B + 'li-t"><b>Blind 75 Trees Round</b><small>Hidden tests &middot; Server timer</small></span><span class="' + B + 'now">Ready</span></li>' +
                '<li><span class="' + B + 'li-ic">' + ic('users') + '</span><span class="' + B + 'li-t"><b>Mock with Kabir S.</b><small>45 min &middot; You code</small></span></li>' +
              '</ul>' +
            '</div>' +
          '</section>' +

          '<section class="' + B + 'card ' + B + 'news">' +
            '<div class="' + B + 'news-h"><span class="' + B + 'imp">Live</span><span>Follow mode</span><small>Synced</small></div>' +
            '<p>Click a partner&rsquo;s name to follow their cursor and scrolling across the editor.</p>' +
          '</section>' +
        '</div>' +
      '</div>' +
    '</div>' + CURSOR;
  }

  PP.demos.register('dashboard', {
    title: 'Rooms & Problems',
    route: '/dashboard',
    nav: 'dashboard',
    caption: 'Your PairPrep 150 progress, streak calendar and active rooms in one view.',
    description: 'Animated walkthrough of the PairPrep dashboard with demo data: resume Two Sum in a synced practice room, track PairPrep 150 progress split into Easy, Medium and Hard, submit Merge Intervals against hidden tests to save a 13-day streak, and switch between Practice and Interview rooms.',
    duration: 11000,
    create: function (root) {
      root.innerHTML = html();
      var q = function (s) { return root.querySelector('.dm-dashboard__' + s); };
      var qa = function (s) { return root.querySelectorAll('.dm-dashboard__' + s); };
      var cursor = root.querySelector('.dm-cursor');
      var ptr = root.querySelector('.dm-cursor__ptr');
      var ring = root.querySelector('.dm-cursor__ring');

      var ringFill = q('ring-fill');
      var segB = q('seg-b');
      var cta = q('cta');
      var todayDot = root.querySelector('.dm-dashboard__day.is-today em');

      var tl = gsap.timeline({ paused: true, defaults: { ease: 'power3.out' } });

      function moveTo(el, at, dur, fx, fy) {
        tl.to(cursor, {
          x: function () { return pt(el, root, fx, fy).x; },
          y: function () { return pt(el, root, fx, fy).y; },
          duration: dur || 0.9, ease: 'power2.inOut',
        }, at);
      }
      function click(at) {
        tl.to(ptr, { scale: 0.86, duration: 0.1, ease: 'power1.out', transformOrigin: '20% 10%' }, at)
          .to(ptr, { scale: 1, duration: 0.18, ease: 'power2.out' }, at + 0.1)
          .set(ring, { scale: 0.4, opacity: 0.7 }, at)
          .to(ring, { scale: 1.4, opacity: 0, duration: 0.5, ease: 'power2.out' }, at);
      }

      /* ---------- t = 0 restates the markup's default (restart-safe) ---------- */
      tl.set(cursor, { x: 700, y: 404 }, 0)
        .set(ring, { opacity: 0 }, 0)
        .set(ringFill, { attr: { 'stroke-dashoffset': C_RING / 3 } }, 0)
        .set(q('xp'), { innerText: 73 }, 0)
        .set(q('xpn'), { innerText: 58 }, 0)
        .set(q('lvl-fill'), { scaleX: 73 / 150 }, 0)
        .set(q('seg-pill'), { x: 0 }, 0)
        .set(q('list--a'), { autoAlpha: 1, y: 0 }, 0)
        .set(q('list--b'), { autoAlpha: 0, y: 6 }, 0)
        .set(q('rc--a'), { autoAlpha: 1, y: 0 }, 0)
        .set(q('rc--b'), { autoAlpha: 0, y: 6 }, 0)
        .set(q('mcheck-on'), { autoAlpha: 0, scale: 0.6 }, 0)
        .set(q('mbg'), { autoAlpha: 0 }, 0)
        .set(q('cta-a'), { autoAlpha: 1, y: 0 }, 0)
        .set(q('cta-b'), { autoAlpha: 0 }, 0)
        .set(q('hn'), { innerText: 12 }, 0)
        .set(q('sn'), { innerText: 12 }, 0)
        .set(qa('sw-a'), { autoAlpha: 1, y: 0 }, 0)
        .set(qa('sw-b'), { autoAlpha: 0, y: 6 }, 0)
        .set(todayDot, { scale: 0 }, 0)
        .set(q('rank'), { '--hover': 0 }, 0);

      /* ---------- switch Coming up to interviews ---------- */
      moveTo(segB, 0.6, 1.1, 0.5, 0.55);
      click(1.85);
      tl.to(q('seg-pill'), { x: function () { return segB.offsetLeft - 3; }, duration: 0.45, ease: 'power3.inOut' }, 1.9)
        .to(q('list--a'), { autoAlpha: 0, y: -6, duration: 0.22, ease: 'power1.in' }, 1.9)
        .to(q('list--b'), { autoAlpha: 1, y: 0, duration: 0.4 }, 2.1);

      /* ---------- continue the daily challenge ---------- */
      moveTo(cta, 3.0, 1.1, 0.6, 0.55);
      click(4.3);
      tl.to(cta, { scale: 0.985, duration: 0.1, ease: 'power1.out' }, 4.3)
        .to(cta, { scale: 1, duration: 0.3, ease: 'power2.out' }, 4.4)
        .to(q('cta-a'), { autoAlpha: 0, duration: 0.2, ease: 'power1.in' }, 4.45)
        .to(q('cta-b'), { autoAlpha: 1, duration: 0.35 }, 4.55)
        .to(q('mcheck-on'), { autoAlpha: 1, scale: 1, duration: 0.35, ease: 'power2.out' }, 4.6)
        .to(q('mbg'), { autoAlpha: 1, duration: 0.4 }, 4.6)
        .to(ringFill, { attr: { 'stroke-dashoffset': 0 }, duration: 0.9, ease: 'power2.inOut' }, 4.7)
        .to(q('rc--a'), { autoAlpha: 0, y: -6, duration: 0.22, ease: 'power1.in' }, 4.9)
        .to(q('rc--b'), { autoAlpha: 1, y: 0, duration: 0.4 }, 5.1)
        .to(q('xpn'), { innerText: 59, snap: { innerText: 1 }, duration: 0.7, ease: 'power2.out' }, 5.0)
        .to(q('lvl-fill'), { scaleX: 74 / 150, duration: 0.9, ease: 'power2.out' }, 5.3)
        .to(q('xp'), { innerText: 74, snap: { innerText: 1 }, duration: 0.9, ease: 'power2.out' }, 5.3)
        .to(todayDot, { scale: 1, duration: 0.45, ease: 'power3.out' }, 5.5)
        .to(q('sn'), { innerText: 13, snap: { innerText: 1 }, duration: 0.3, ease: 'none' }, 5.6)
        .to(q('hn'), { innerText: 13, snap: { innerText: 1 }, duration: 0.3, ease: 'none' }, 5.6)
        .to(qa('sw-a'), { autoAlpha: 0, y: -6, duration: 0.22, ease: 'power1.in' }, 5.6)
        .to(qa('sw-b'), { autoAlpha: 1, y: 0, duration: 0.4 }, 5.8);

      /* ---------- glance at the sandboxed batch judge ---------- */
      moveTo(q('rank'), 6.6, 1.1, 0.42, 0.55);
      tl.to(q('rank'), { '--hover': 1, duration: 0.3 }, 7.6);
      // drift off to rest; hold the payoff
      moveTo(q('lists'), 8.6, 1.0, 0.62, 0.9);
      tl.to(q('rank'), { '--hover': 0, duration: 0.3 }, 8.7);
      tl.to({}, { duration: 0.01 }, 11.0);
      return tl;
    },
  });
})();
