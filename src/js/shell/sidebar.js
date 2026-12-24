/* ============================================================================
 * Melody Studio Pro — 左侧边栏：素材库（项目素材 / 预览 / 使用计数）+ 标记点列表
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util;
  const S = MS.state;
  const A = MS.audio;

  const SB = {
    els: {},
    previewing: null,
    selectedAssetId: null,
    _inited: false,

    init() {
      if (this._inited) return;
      this._inited = true;
      const $ = U.$;
      this.els = {
        root: $('#sidebar'), tabs: $('#side-tabs'), title: $('#side-title'),
        search: $('#side-search-input'), body: $('#side-body'), count: $('#side-count')
      };
      if (this.els.tabs) {
        this.els.tabs.addEventListener('click', (e) => {
          const b = e.target.closest('button[data-tab]'); if (!b) return;
          S.ui.sidebarTab = b.dataset.tab;
          this.syncTabs();
          this.render();
        });
      }
      if (this.els.search) {
        this.els.search.addEventListener('input', () => { S.ui.librarySearch = this.els.search.value; this.render(); });
      }
      const on = (sel, fn) => { const el = $(sel); if (el) el.addEventListener('click', fn); };
      on('#side-import', () => MS.app && MS.app.importAudioDialog());
      on('#side-import-midi', () => MS.app && MS.app.importMidiDialog());
      on('#side-add-marker', () => MS.app && MS.app.addMarker());
      MS.bus.on('assets:changed', () => { if (S.ui.sidebarTab === 'library') this.render(); });
      MS.bus.on('project:changed', () => { if (S.ui.sidebarTab === 'markers') this.render(); else this.updateUses(); });
      MS.bus.on('preview:end', (id) => { if (this.previewing === id) { this.previewing = null; this.markPlaying(); } });
      MS.bus.on('ui:changed', () => this.syncTabs());
      this.syncTabs();
      this.render();
    },

    syncTabs() {
      const { tabs, title, search, root } = this.els;
      if (tabs) U.$$('button[data-tab]', tabs).forEach((b) => b.classList.toggle('active', b.dataset.tab === S.ui.sidebarTab));
      if (title) title.textContent = S.ui.sidebarTab === 'library' ? '素材库' : '标记点';
      if (search) {
        search.parentElement.style.display = S.ui.sidebarTab === 'library' ? '' : 'none';
        search.placeholder = '搜索素材…';
      }
      if (root) root.classList.toggle('collapsed', !S.ui.sidebarOpen);
    },

    render() {
      const body = this.els.body; if (!body) return;
      if (S.ui.sidebarTab === 'library') this.renderLibrary(body);
      else this.renderMarkers(body);
    },

    renderLibrary(body) {
      const q = (S.ui.librarySearch || '').trim().toLowerCase();
      const list = S.assets.filter((a) => !q || (a.name || '').toLowerCase().includes(q));
      if (this.els.count) this.els.count.textContent = String(S.assets.length);
      if (!list.length) {
        body.innerHTML = `<div class="empty-state"><span class="es-ic">${MS.icon('wave', 26)}</span>
          <b>${S.assets.length ? '没有匹配的素材' : '素材库是空的'}</b>
          <span>${S.assets.length ? '换个关键词试试' : '导入 wav / mp3 / flac / ogg / m4a / aac / opus 音频，或直接把文件拖到时间轴上'}</span>
          <button class="btn btn-sm btn-primary" id="side-empty-import">${MS.icon('plus', 14)} 导入音频</button></div>`;
        const b = body.querySelector('#side-empty-import');
        if (b) b.addEventListener('click', () => MS.app && MS.app.importAudioDialog());
        return;
      }
      body.innerHTML = '';
      for (const a of list) {
        const uses = S.project ? S.project.clips.filter((c) => c.assetId === a.id).length : 0;
        const item = U.el('div', { class: `asset-item${this.selectedAssetId === a.id ? ' selected' : ''}`, dataset: { id: a.id }, tabindex: '0' });
        const thumb = U.el('div', { class: 'asset-thumb' });
        const cv = document.createElement('canvas'); cv.width = 76; cv.height = 60;
        thumb.appendChild(cv);
        item.append(thumb,
          U.el('div', { class: 'asset-meta' }, [
            U.el('div', { class: 'asset-name', text: a.name, title: a.name || a.path || '' }),
            U.el('div', { class: 'asset-sub' }, [U.el('span', { text: U.fmtDur(a.duration || 0) }), U.el('span', { text: (a.ext || '').toUpperCase() || '音频' }), uses ? U.el('span', { text: `· ${uses} 处` }) : null])
          ]),
          U.el('button', { class: 'asset-play', title: '试听 10 秒（双击素材也可试听）', html: MS.icon(this.previewing === a.id ? 'stop' : 'play', 12) })
        );
        if (uses) item.appendChild(U.el('span', { class: 'asset-uses', text: `×${uses}` }));
        this.drawThumb(a, cv);

        let clickTimer = 0;
        item.addEventListener('click', (e) => {
          if (e.target.closest('.asset-play')) { e.stopPropagation(); this.togglePreview(a); return; }
          this.selectedAssetId = a.id;
          body.querySelectorAll('.asset-item.selected').forEach((n) => n.classList.remove('selected'));
          item.classList.add('selected');
        });
        item.addEventListener('dblclick', () => this.togglePreview(a));
        item.addEventListener('contextmenu', (e) => { e.preventDefault(); this.assetMenu(a, e.clientX, e.clientY); });
        item.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.togglePreview(a); });
        void clickTimer;
        body.appendChild(item);
      }
    },

    updateUses() { if (S.ui.sidebarTab === 'library') this.render(); },

    drawThumb(asset, cv) {
      const c2 = cv.getContext('2d');
      const w = cv.width, h = cv.height;
      c2.clearRect(0, 0, w, h);
      const cs = getComputedStyle(document.documentElement);
      const color = cs.getPropertyValue('--accent').trim() || '#0a84ff';
      if (!asset.peaks) {
        c2.strokeStyle = U.rgba(color, 0.5); c2.lineWidth = 2; c2.beginPath(); c2.moveTo(8, h / 2); c2.lineTo(w - 8, h / 2); c2.stroke();
        return;
      }
      const pk = asset.peaks;
      const n = pk.min.length;
      const step = Math.max(1, Math.floor(n / w));
      c2.fillStyle = U.rgba(U.mixHex(color, '#ffffff', 0.25), 0.85);
      for (let x = 0; x < w; x++) {
        const i = Math.floor(x / w * n);
        let lo = 0, hi = 0;
        for (let k = i; k < Math.min(n, i + Math.max(1, Math.floor(n / w))); k += 1) { if (pk.min[k] < lo) lo = pk.min[k]; if (pk.max[k] > hi) hi = pk.max[k]; }
        const y0 = h / 2 - hi * (h / 2 - 4), y1 = h / 2 - lo * (h / 2 - 4);
        c2.fillRect(x, y0, 1, Math.max(1, y1 - y0));
      }
      void step;
    },

    async togglePreview(a) {
      if (this.previewing === a.id) {
        A.stopPreview(); this.previewing = null; this.markPlaying();
        return;
      }
      try {
        await A.resume();
        this.previewing = a.id;
        this.markPlaying();
        await A.preview(a, Math.min(10, a.duration || 10));
      } catch (err) {
        this.previewing = null; this.markPlaying();
        MS.toast('无法试听：' + (err && err.message ? err.message : err), 'error');
      }
    },

    markPlaying() {
      const body = this.els.body; if (!body) return;
      U.$$('.asset-item', body).forEach((item) => {
        const btn = item.querySelector('.asset-play');
        if (btn) btn.innerHTML = MS.icon(this.previewing === item.dataset.id ? 'stop' : 'play', 12);
      });
    },

    assetMenu(a, x, y) {
      const uses = S.project ? S.project.clips.filter((c) => c.assetId === a.id).length : 0;
      MS.contextMenu([
        { label: '试听 / 停止', icon: 'play', action: () => this.togglePreview(a) },
        { label: '添加到当前轨道（播放头处）', icon: 'plus', action: () => MS.ops && MS.ops.addAssetToTrack(a.id, S.selection.trackId, S.view.playhead) },
        { label: '添加到新音轨', icon: 'wave', action: () => { const tr = MS.app && MS.app.addTrack('audio', { silent: true }); if (tr) MS.ops && MS.ops.addAssetToTrack(a.id, tr.id, 0); } },
        '-',
        { label: '重命名…', icon: 'pencil', action: () => MS.ops && MS.ops.renameAsset(a.id) },
        { label: '在文件夹中显示', icon: 'folder', disabled: !a.path, action: () => window.api.showItem(a.path) },
        '-',
        { label: uses ? `删除素材（${uses} 个片段在用）` : '删除素材', icon: 'trash', danger: true, action: () => MS.ops && MS.ops.removeAsset(a.id) }
      ], x, y);
    },

    renderMarkers(body) {
      const p = S.project;
      const list = p ? p.markers.slice().sort((a, b) => a.time - b.time) : [];
      if (this.els.count) this.els.count.textContent = String(list.length);
      if (!list.length) {
        body.innerHTML = `<div class="empty-state"><span class="es-ic">${MS.icon('marker', 26)}</span>
          <b>还没有标记点</b><span>在时间轴标尺或此处添加标记，命名“主歌 / 副歌 / 间奏”，一键跳转或循环</span>
          <button class="btn btn-sm btn-primary" id="side-empty-marker">${MS.icon('plus', 14)} 在播放头添加标记</button></div>`;
        const b = body.querySelector('#side-empty-marker');
        if (b) b.addEventListener('click', () => MS.app && MS.app.addMarker());
        return;
      }
      body.innerHTML = '';
      for (const mk of list) {
        const item = U.el('div', { class: 'marker-item', dataset: { id: mk.id } }, [
          U.el('span', { class: 'marker-flag', style: { background: mk.color || 'var(--orange)' } }),
          U.el('span', { class: 'marker-name', text: mk.name || '标记', title: '单击跳转 · 双击重命名 · 右键更多' }),
          U.el('span', { class: 'marker-time', text: U.fmtTimeCs(mk.time) })
        ]);
        item.addEventListener('click', () => MS.timeline.setPlayhead(mk.time, { reveal: true }));
        item.addEventListener('dblclick', () => MS.app && MS.app.renameMarker(mk.id));
        item.addEventListener('contextmenu', (e) => { e.preventDefault(); MS.app && MS.app.markerContextMenu(mk, e.clientX, e.clientY); });
        body.appendChild(item);
      }
    }
  };

  MS.sidebar = SB;
})();