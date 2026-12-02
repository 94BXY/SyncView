import { ipcRenderer } from 'electron';

const hookCode = `
(() => {
  const matchUrl = (u) => typeof u === 'string' && /(webcast\\/feed\\/follow_top|aweme\\/v1\\/web\\/follow\\/feed|webcast\\/web\\/feed\\/follow)/i.test(u);
  const send = (url, text) => {
    try {
      if (matchUrl(url) && text && text.length > 40) {
        window.postMessage({ __sv_dy_hook: true, url, text }, '*');
      }
    } catch {}
  };
  const origFetch = window.fetch;
  window.fetch = async function(...args) {
    const res = await origFetch.apply(this, args);
    try {
      const url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
      if (matchUrl(url)) {
        res.clone().text().then(t => send(url, t)).catch(() => {});
      }
    } catch {}
    return res;
  };
  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url) {
    this.__sv_url = typeof url === 'string' ? url : String(url || '');
    return origOpen.apply(this, arguments);
  };
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function() {
    this.addEventListener('load', function() {
      try {
        if (matchUrl(this.__sv_url || '')) {
          send(this.__sv_url, this.responseText || '');
        }
      } catch {}
    });
    return origSend.apply(this, arguments);
  };
})();
`;

window.addEventListener('message', (e) => {
  if (e.data && e.data.__sv_dy_hook) {
    ipcRenderer.send('sv:douyin-follow-hook', {
      url: String(e.data.url || ''),
      text: String(e.data.text || ''),
    });
  }
});

const inject = () => {
  const s = document.createElement('script');
  s.textContent = hookCode;
  (document.head || document.documentElement).prepend(s);
  s.remove();
};

if (document.documentElement) inject();
else window.addEventListener('DOMContentLoaded', inject, { once: true });
