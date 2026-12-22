/* قائمة 3 نقط على التراك: تظهر زر ⋮ فقط لصاحب التراك أو الإدارة وتتيح حذفه */
(function () {
  // حقن CSS مرة واحدة
  if (!document.getElementById('track-more-style')) {
    var style = document.createElement('style');
    style.id = 'track-more-style';
    style.textContent =
      '.track-more-btn{display:none;align-items:center;justify-content:center;width:34px;height:34px;border-radius:50%;background:rgba(10,6,20,.75);border:1px solid rgba(255,255,255,.15);color:#fff;font-size:.75rem;cursor:pointer;flex-shrink:0;transition:.15s}' +
      '.track-more-btn:hover{background:#8B5CF6;border-color:#8B5CF6}' +
      '.track-card .track-more-btn,.tcard .track-more-btn{position:absolute;top:8px;right:8px;z-index:6}' +
      '.top-item .track-more-btn{margin-inline-start:auto;width:30px;height:30px}' +
      '.profile-track .track-more-btn{width:30px;height:30px;margin-inline-start:auto}';
    document.head.appendChild(style);
  }

  function canManage(track, me) {
    if (!track || !me) return false;
    var isOwner = track.artist && track.artist.userId != null && Number(track.artist.userId) === Number(me.id);
    var isStaff = me.roleKey === 'owner' || me.roleKey === 'manager' || Number(me.roleLevel || 0) >= 3;
    return isOwner || isStaff;
  }

  function getMe() {
    return fetch('/api/auth/me', { credentials: 'include' })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        var user = data.success && data.data && data.data.user ? data.data.user : null;
        if (!user) {
          try { user = JSON.parse(localStorage.getItem('rz_user')) || null; } catch (e) { user = null; }
        }
        return user;
      })
      .catch(function () { return null; });
  }

  function doDelete(track, btn) {
    if (!confirm('هل أنت متأكد من حذف التراك "' + (track.title || '') + '"؟ لا يمكن التراجع بعد الحذف.')) return;
    btn.style.pointerEvents = 'none';
    fetch('/api/tracks/' + encodeURIComponent(track.id), { method: 'DELETE', credentials: 'include' })
      .then(function (res) { return res.json().catch(function () { return {}; }).then(function (data) { return { ok: res.ok, data: data }; }); })
      .then(function (result) {
        if (!result.ok || !result.data.success) {
          alert(result.data.error?.message || 'تعذر حذف التراك');
          btn.style.pointerEvents = '';
          return;
        }
        var host = btn.closest('.track-card, .tcard, .top-item, .profile-track');
        if (host) {
          host.remove();
          alert('تم حذف التراك بنجاح 🗑️');
        } else {
          alert('تم حذف التراك بنجاح 🗑️');
          setTimeout(function () { location.replace('/'); }, 600);
        }
      })
      .catch(function () { alert('تعذر حذف التراك، تأكد من اتصالك'); btn.style.pointerEvents = ''; });
  }

  /** يربط أزرار ⋮ داخل root (document افتراضيًا) بالبيانات tracks */
  window.bindTrackMoreButtons = function (root, tracks) {
    var list = (tracks || []).filter(Boolean);
    if (!list.length) return;
    var byId = new Map(list.map(function (t) { return [String(t.id), t]; }));
    getMe().then(function (me) {
      (root || document).querySelectorAll('.track-more-btn').forEach(function (btn) {
        var track = byId.get(btn.dataset.trackId);
        if (!track || !canManage(track, me)) return;
        btn.style.display = 'flex';
        btn.title = 'خيارات التراك';
        btn.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          doDelete(track, btn);
        });
      });
    });
  };
})();
