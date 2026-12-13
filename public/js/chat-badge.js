(async function () {
  'use strict';
  const style = document.createElement('style');
  style.textContent = `
    .rz-chat-link { position: relative !important; }
    .rz-chat-badge { position:absolute; top:-8px; right:-8px; min-width:20px; height:20px; padding:0 5px; display:inline-flex; align-items:center; justify-content:center; border-radius:999px; background:#ef4444; color:#fff; border:2px solid #151124; font:700 11px/1 Arial,sans-serif; z-index:5; }
    .rz-chat-floating { position:fixed; top:18px; right:22px; z-index:1000; border:0; border-radius:999px; background:#ef4444; color:#fff; padding:7px 11px; font:700 12px Arial,sans-serif; cursor:pointer; box-shadow:0 4px 16px #0008; }
  `;
  document.head.appendChild(style);
  let previousCount = null;
  let audioContext = null;

  function unlockAudio() {
    try {
      audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
      if (audioContext.state === 'suspended') audioContext.resume();
    } catch {}
  }

  function playMessageSound() {
    try {
      unlockAudio();
      if (!audioContext) return;
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(760, audioContext.currentTime);
      oscillator.frequency.exponentialRampToValueAtTime(1080, audioContext.currentTime + 0.12);
      gain.gain.setValueAtTime(0.0001, audioContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.2, audioContext.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + 0.4);
      oscillator.connect(gain).connect(audioContext.destination);
      oscillator.start();
      oscillator.stop(audioContext.currentTime + 0.4);
    } catch {}
  }
  document.addEventListener('click', unlockAudio, { once:true });
  document.addEventListener('keydown', unlockAudio, { once:true });

  async function unreadCount() {
    const response = await fetch('/api/chat/conversations', { credentials:'include', cache:'no-store' });
    if (!response.ok) return 0;
    const result = await response.json();
    return (result.data?.items || []).reduce((sum, item) => sum + Number(item.unreadCount || 0), 0);
  }

  function render(count) {
    if (previousCount !== null && count > previousCount) playMessageSound();
    previousCount = count;
    const links = [...document.querySelectorAll('a[href="/messages.html"],a[href^="/messages.html?"]')];
    links.forEach((link) => {
      link.classList.add('rz-chat-link');
      let badge = link.querySelector('.rz-chat-badge');
      if (!badge) { badge = document.createElement('b'); badge.className = 'rz-chat-badge'; link.appendChild(badge); }
      badge.textContent = count > 99 ? '99+' : String(count);
      badge.hidden = count < 1;
      link.setAttribute('aria-label', count ? `الشات، ${count} رسائل غير مقروءة` : 'الشات');
    });
    if (count > 0) {
      let floating = document.querySelector('.rz-chat-floating');
      if (!floating) { floating = document.createElement('button'); floating.className = 'rz-chat-floating'; floating.onclick = () => { location.href='/messages.html'; }; document.body.appendChild(floating); }
      floating.textContent = `💬 لديك ${count > 99 ? '99+' : count} رسالة`;
    } else document.querySelector('.rz-chat-floating')?.remove();
  }

  try {
    const auth = await fetch('/api/auth/me', { credentials:'include', cache:'no-store' });
    const authData = await auth.json();
    if (!auth.ok || !authData.data?.user) return;
    const refresh = () => unreadCount().then(render).catch(() => {});
    refresh();
    setInterval(refresh, 4000);
  } catch {}
})();
