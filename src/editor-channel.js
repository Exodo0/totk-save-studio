export class EditorChannel {
  constructor(getFrame) {
    this.getFrame = getFrame;
    this.session = null;
    this.token = null;
    this.nextId = 0;
    this.pending = new Map();
  }
  send(type, extra = {}) {
    const target = this.getFrame()?.contentWindow;
    if (!target) throw new Error('The editor is not open.');
    const opaqueWebKit = location.protocol === 'tauri:';
    target.postMessage({ channel: 'totk-host', type, session: this.session, token: this.token, ...extra }, opaqueWebKit || location.origin === 'null' ? '*' : location.origin);
  }
  accept(event) {
    const data = event.data;
    if (data?.channel !== 'totk-editor') return null;
    if (location.origin !== 'null' && event.origin !== location.origin) return null;
    // WebKit's sandboxed custom-scheme frames do not preserve WindowProxy
    // identity in MessageEvent.source. Authenticate that case with the fresh
    // per-frame nonce as well as origin and session; HTTP keeps source checks.
    if (location.protocol === 'tauri:') {
      if (!this.token || data.token !== this.token) return null;
    } else if (event.source !== this.getFrame()?.contentWindow) return null;
    if (this.token && data.token !== this.token) return null;
    if (data.type !== 'ready' && data.session !== this.session) return null;
    if (data.requestId && this.pending.has(data.requestId)) {
      const pending = this.pending.get(data.requestId);
      this.pending.delete(data.requestId); clearTimeout(pending.timeout);
      if (data.type === 'error') pending.reject(new Error(data.message));
      else pending.resolve(data.bytes);
    }
    return data;
  }
  serialize() {
    const requestId = `serialize-${++this.nextId}`;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { this.pending.delete(requestId); reject(new Error('The editor did not respond. Your original file is unchanged.')); }, 30000);
      this.pending.set(requestId, { resolve, reject, timeout });
      try { this.send('serialize', { requestId }); }
      catch (error) { clearTimeout(timeout); this.pending.delete(requestId); reject(error); }
    });
  }
  dispose() {
    for (const request of this.pending.values()) { clearTimeout(request.timeout); request.reject(new Error('The save was closed.')); }
    this.pending.clear(); this.session = null; this.token = null;
  }
}
