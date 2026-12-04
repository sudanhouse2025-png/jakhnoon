(function () {
  const slot = document.getElementById('video-slot');
  const vslot = document.getElementById('vslot');
  fetch('/api/public/info').then((r) => r.json()).then((info) => {
    const url = (info && info.explainerVideo) || '';
    // the page ships with our own video; only swap it out if the admin set something else
    if (url && url !== '/download/jakhnoon-explainer.mp4') {
      let el;
      const yt = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([\w-]{6,})/);
      if (yt) {
        el = document.createElement('iframe');
        el.src = 'https://www.youtube-nocookie.com/embed/' + yt[1] + '?rel=0';
        el.allow = 'accelerometer; clipboard-write; encrypted-media; picture-in-picture; fullscreen';
        el.allowFullscreen = true;
        el.title = 'فيديو جخنون';
      } else if (/\.(mp4|webm|m4v)(\?|$)/i.test(url)) {
        el = document.createElement('video');
        el.src = url; el.controls = true; el.playsInline = true; el.preload = 'metadata';
      } else {
        el = document.createElement('iframe');
        el.src = url; el.allowFullscreen = true;
      }
      vslot.remove();
      slot.querySelectorAll('video,iframe').forEach((n) => n.remove());
      slot.appendChild(el);
    }
    if (info && info.apkVersion) {
      const ver = document.getElementById('ver');
      if (ver) ver.textContent = 'الإصدار ' + info.apkVersion;
    }
    if (info && info.supportPhone) {
      const foot = document.getElementById('foot');
      const a = document.createElement('a');
      a.href = 'https://wa.me/' + String(info.supportPhone).replace(/\D/g, '');
      a.target = '_blank'; a.rel = 'noopener';
      a.textContent = 'كلم الإدارة على واتساب';
      foot.innerHTML = '';
      foot.appendChild(a);
    }
  }).catch(() => {});

  // show the real file size so the button is not a mystery
  fetch('/download/jakhnoon.apk', { method: 'HEAD' }).then((r) => {
    const n = Number(r.headers.get('content-length') || 0);
    if (n > 0) document.getElementById('size').textContent = Math.round(n / 1024) + ' كيلوبايت';
  }).catch(() => {});
})();
