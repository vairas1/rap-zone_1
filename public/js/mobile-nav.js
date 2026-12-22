/* قائمة الموبايل: تضيف زر القائمة (Hamburger) وقائمة منزلقة تلقائيًا لأي صفحة فيها .main-nav */
(function () {
  function init() {
    var nav = document.querySelector('.main-nav');
    var header = document.querySelector('.app-header');
    if (!nav || !header) return;

    // زر القائمة
    var btn = document.createElement('button');
    btn.className = 'mobile-menu-btn';
    btn.setAttribute('aria-label', 'فتح القائمة');
    btn.innerHTML = '<i class="fas fa-bars"></i>';
    header.insertBefore(btn, header.firstChild);

    // القائمة المنزلقة
    var drawer = document.createElement('div');
    drawer.className = 'mobile-drawer';
    var linksHtml = Array.prototype.map.call(nav.querySelectorAll('a'), function (a) {
      return a.outerHTML;
    }).join('');
    drawer.innerHTML =
      '<div class="mobile-drawer-inner">' +
        '<div class="mobile-drawer-links">' + linksHtml + '</div>' +
        '<div class="mobile-drawer-search search-box">' +
          '<i class="fas fa-search"></i>' +
          '<input type="search" placeholder="ابحث عن عضو أو فنان أو أغنية...">' +
        '</div>' +
      '</div>';
    header.appendChild(drawer);

    var overlay = document.createElement('div');
    overlay.className = 'mobile-drawer-overlay';
    header.appendChild(overlay);

    function close() {
      drawer.classList.remove('open');
      overlay.classList.remove('open');
      document.body.style.overflow = '';
    }

    btn.addEventListener('click', function () {
      var open = drawer.classList.toggle('open');
      overlay.classList.toggle('open', open);
      document.body.style.overflow = open ? 'hidden' : '';
      btn.innerHTML = open ? '<i class="fas fa-times"></i>' : '<i class="fas fa-bars"></i>';
    });

    overlay.addEventListener('click', close);

    // إغلاق القائمة عند الضغط على أي رابط
    drawer.querySelectorAll('a').forEach(function (a) {
      a.addEventListener('click', close);
    });

    // البحث داخل القائمة (نفس سلوك البحث في الرئيسية)
    var input = drawer.querySelector('input');
    if (input) {
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && input.value.trim()) {
          location.href = '/search.html?q=' + encodeURIComponent(input.value.trim());
        }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
