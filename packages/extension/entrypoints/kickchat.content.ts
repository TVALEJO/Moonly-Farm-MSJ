// @ts-nocheck
// Moonly Stream · Chat IA: envía mensajes al chat de Kick con la sesión del usuario.
export default defineContentScript({
  matches: ["https://kick.com/*"],
  main() {
    if (!window.__kickAiChat) {
    window.__kickAiChat = true;
    // Corre dentro de kick.com: envía mensajes con tu sesión y hace fetch si Cloudflare bloquea al background.
    const cookie = (name) => {
      const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
      return m ? decodeURIComponent(m[1]) : null;
    };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    async function sendViaApi(text, chatroomId) {
      const token = cookie('session_token');
      if (!token || !chatroomId) return false;
      const headers = { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${token}` };
      const xsrf = cookie('XSRF-TOKEN');
      if (xsrf) headers['X-XSRF-TOKEN'] = xsrf;
      const r = await fetch(`https://kick.com/api/v2/messages/send/${chatroomId}`, {
        method: 'POST', credentials: 'include', headers, body: JSON.stringify({ content: text, type: 'message' })
      });
      return r.ok;
    }

    function findInput() {
      const sels = [
        '[data-testid="chat-input"]',
        '#message-input',
        '[data-lexical-editor="true"]',
        '[contenteditable="true"][role="textbox"]',
        '#chatroom-footer [contenteditable="true"]',
        '[contenteditable="true"]'
      ];
      for (const s of sels) {
        const el = [...document.querySelectorAll(s)].find((e) => e.offsetParent !== null);
        if (el) return el;
      }
      return null;
    }

    function findSendButton() {
      const sels = ['#send-message-button', '[data-testid="send-message-button"]', 'button[aria-label*="Send" i]', 'button[aria-label*="Enviar" i]'];
      for (const s of sels) { const b = document.querySelector(s); if (b && !b.disabled) return b; }
      return null;
    }

    async function sendViaDom(text) {
      const input = findInput();
      if (!input) throw new Error('No encontré la caja del chat (¿sesión iniciada?)');
      input.focus();
      if (input.isContentEditable) {
        document.execCommand('selectAll', false, null);
        document.execCommand('insertText', false, text);
      } else {
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set;
        setter.call(input, text);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await sleep(80);
      const btn = findSendButton();
      if (btn) btn.click();
      else {
        const opts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
        input.dispatchEvent(new KeyboardEvent('keydown', opts));
        input.dispatchEvent(new KeyboardEvent('keyup', opts));
      }
      return true;
    }

    chrome.runtime.onMessage.addListener((msg, _s, reply) => {
      (async () => {
        if (msg.type === 'send') {
          try {
            if (await sendViaApi(msg.text, msg.chatroomId).catch(() => false)) return reply({ ok: true, via: 'api' });
            await sendViaDom(msg.text);
            reply({ ok: true, via: 'dom' });
          } catch (e) { reply({ ok: false, error: e.message }); }
        } else if (msg.type === 'fetchJson') {
          try {
            const r = await fetch(msg.url, { headers: { Accept: 'application/json' }, credentials: 'include' });
            reply({ data: await r.json() });
          } catch (e) { reply({ error: e.message }); }
        }
      })();
      return true;
    });

    }

  },
});
