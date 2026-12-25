/* ============================================================================
   Liquid Glass — 行为层（零依赖，vanilla JS）
   ----------------------------------------------------------------------------
   1) [data-lg-tabs]  容器（.lg-tabbar / .lg-segmented）里生成 .lg-lens 选中镜头，
                      跟随点击 / 键盘 / 尺寸变化滑动；带 aria-controls 时顺带切面板。
   2) [data-lg-open="#id"] 打开弹层（.lg-sheet / .lg-dialog / .lg-toast / .lg-menu），
      [data-lg-dismiss] 关闭；点遮罩 .lg-scrim、按 Esc 关闭最上面的那一层。
   3) [data-lg-menu-toggle="#id"] 开关菜单（点外面 / Esc 关闭）。
   4) [data-lg-search] 搜索框的清除按钮显隐与清空。
   5) window.LiquidGlass = { refresh, open, close, closeAll }
   无 JS 时：tab 仍是普通按钮（选中态用 aria-selected 的 CSS 兜底），弹层加 hidden 即可。
   ========================================================================== */

(function () {
  'use strict';

  var doc = document;
  var uid = 0;

  function $$(sel, root) { return Array.prototype.slice.call((root || doc).querySelectorAll(sel)); }
  function $1(sel, root) { return (root || doc).querySelector(sel); }

  /* ---- 1. 选中镜头 -------------------------------------------------------- */

  function itemsOf(container) {
    return Array.prototype.slice.call(container.children).filter(function (el) {
      return !el.classList.contains('lg-lens');
    });
  }

  function activeOf(container) {
    var items = itemsOf(container);
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.getAttribute('aria-selected') === 'true' ||
          it.getAttribute('aria-checked') === 'true' ||
          it.hasAttribute('aria-current')) return it;
    }
    return items[0] || null;
  }

  function placeLens(container, animate) {
    var lens = $1(':scope > .lg-lens', container);
    if (!lens) {
      lens = doc.createElement('span');
      lens.className = 'lg-lens';
      lens.setAttribute('aria-hidden', 'true');
      container.insertBefore(lens, container.firstChild);
    }
    var item = activeOf(container);
    if (!item) return;
    if (!animate) lens.style.transition = 'none';
    lens.style.width = item.offsetWidth + 'px';
    lens.style.transform = 'translateX(' + item.offsetLeft + 'px)';
    if (!animate) {
      /* 强制一次布局，再恢复过渡 */
      void lens.offsetWidth;
      lens.style.transition = '';
    }
    lens.classList.add('is-ready');
  }

  function selectTab(container, item) {
    var items = itemsOf(container);
    var useChecked = items.some(function (it) { return it.hasAttribute('aria-checked'); });
    items.forEach(function (it) {
      var on = it === item;
      if (useChecked) it.setAttribute('aria-checked', on ? 'true' : 'false');
      else it.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) it.removeAttribute('aria-current'); else if (it.hasAttribute('aria-current')) it.setAttribute('aria-current', 'false');
      var ctrl = it.getAttribute('aria-controls');
      if (ctrl) {
        var panel = doc.getElementById(ctrl);
        if (panel) panel.hidden = !on;
      }
    });
    placeLens(container, true);
    container.dispatchEvent(new CustomEvent('lg:change', { bubbles: true, detail: { item: item } }));
  }

  function initTabs(root) {
    $$('[data-lg-tabs]', root).forEach(function (container) {
      if (container.__lgTabs) return;
      container.__lgTabs = true;

      /* 确保有 aria 语义（.lg-tabbar 通常是 tablist / .lg-segmented 是 radiogroup 风格） */
      if (!container.hasAttribute('role')) {
        container.setAttribute('role', container.classList.contains('lg-segmented') ? 'group' : 'tablist');
      }
      placeLens(container, false);

      container.addEventListener('click', function (e) {
        var item = e.target.closest('button, a, [role="tab"], [role="radio"]');
        if (!item || item.parentNode !== container) return;
        if (item.disabled) return;
        selectTab(container, item);
      });

      container.addEventListener('keydown', function (e) {
        var k = e.key;
        if (k !== 'ArrowRight' && k !== 'ArrowLeft' && k !== 'Home' && k !== 'End') return;
        var items = itemsOf(container).filter(function (it) { return !it.disabled; });
        var cur = activeOf(container);
        var idx = items.indexOf(cur);
        if (k === 'Home') idx = 0;
        else if (k === 'End') idx = items.length - 1;
        else if (k === 'ArrowRight') idx = (idx + 1) % items.length;
        else idx = (idx - 1 + items.length) % items.length;
        var next = items[idx];
        if (!next) return;
        e.preventDefault();
        next.focus();
        selectTab(container, next);
      });

      if (typeof ResizeObserver === 'function') {
        var ro = new ResizeObserver(function () { placeLens(container, false); });
        ro.observe(container);
        itemsOf(container).forEach(function (it) { ro.observe(it); });
        container.__lgRO = ro;
      }
    });
  }

  /* ---- 2. 弹层 ------------------------------------------------------------ */

  var openStack = [];

  function resolveTarget(val) {
    if (!val) return null;
    if (val.charAt(0) === '#') return doc.getElementById(val.slice(1));
    return $1(val);
  }

  function open(el) {
    if (!el) return;
    if (el.__lgClosing) { clearTimeout(el.__lgClosing); el.__lgClosing = null; }
    el.hidden = false;
    /* 下一帧再加 is-open，让 transition 有起点 */
    requestAnimationFrame(function () { el.classList.add('is-open'); });
    el.setAttribute('aria-hidden', 'false');
    if (openStack.indexOf(el) === -1) openStack.push(el);
    el.dispatchEvent(new CustomEvent('lg:open', { bubbles: true }));
  }

  function close(el) {
    if (!el) return;
    el.classList.remove('is-open');
    el.setAttribute('aria-hidden', 'true');
    var i = openStack.indexOf(el);
    if (i !== -1) openStack.splice(i, 1);
    el.__lgClosing = setTimeout(function () {
      el.hidden = true;
      el.__lgClosing = null;
    }, 320);
    el.dispatchEvent(new CustomEvent('lg:close', { bubbles: true }));
  }

  function closeAll() { openStack.slice().forEach(close); }

  function initOverlays(root) {
    (root || doc).addEventListener('click', function (e) {
      var opener = e.target.closest('[data-lg-open]');
      if (opener) {
        var t = resolveTarget(opener.getAttribute('data-lg-open'));
        if (t) { e.preventDefault(); open(t); }
        return;
      }
      var closer = e.target.closest('[data-lg-dismiss]');
      if (closer) {
        var v = closer.getAttribute('data-lg-dismiss');
        var target = v ? resolveTarget(v) : closer.closest('.lg-sheet, .lg-dialog, .lg-menu, .lg-toast');
        if (target) { e.preventDefault(); close(target); }
        return;
      }
      /* 点遮罩关闭同层的弹层：遮罩的 data-lg-for 指向目标；没写就关最上层 */
      if (e.target.classList && e.target.classList.contains('lg-scrim')) {
        var forSel = e.target.getAttribute('data-lg-for');
        var scrimTarget = forSel ? resolveTarget(forSel) : openStack[openStack.length - 1];
        if (scrimTarget) close(scrimTarget);
      }
    });

    /* 菜单开关 & 点外面关闭 */
    doc.addEventListener('click', function (e) {
      var tog = e.target.closest('[data-lg-menu-toggle]');
      if (tog) {
        var m = resolveTarget(tog.getAttribute('data-lg-menu-toggle'));
        if (m) {
          e.preventDefault();
          if (m.classList.contains('is-open')) close(m); else open(m);
        }
        return;
      }
      $$('.lg-menu.is-open').forEach(function (m) {
        if (!m.contains(e.target)) close(m);
      });
    });

    doc.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      var openMenus = $$('.lg-menu.is-open');
      if (openMenus.length) { close(openMenus[openMenus.length - 1]); return; }
      if (openStack.length) close(openStack[openStack.length - 1]);
    });
  }

  /* ---- 3. 搜索框清除 ------------------------------------------------------- */

  function initSearch(root) {
    $$('[data-lg-search]', root).forEach(function (box) {
      if (box.__lgSearch) return;
      box.__lgSearch = true;
      var input = $1('input', box);
      var clear = $1('.lg-search-clear', box);
      if (!input || !clear) return;
      function sync() { clear.hidden = input.value.length === 0; }
      input.addEventListener('input', sync);
      clear.addEventListener('click', function () {
        input.value = '';
        sync();
        input.focus();
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      sync();
    });
  }

  /* ---- 4. 首次渲染与全局刷新 ---------------------------------------------- */

  function scan(root) {
    initTabs(root || doc);
    initSearch(root || doc);
  }

  function refresh() { scan(doc); }

  function start() {
    scan(doc);
    initOverlays(doc);
    /* 字体加载完宽度会变，再摆一次镜头 */
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(refresh);
  }

  window.LiquidGlass = {
    refresh: refresh,
    open: open,
    close: close,
    closeAll: closeAll,
    isOpen: function (el) { return !!el && el.classList.contains('is-open'); }
  };

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start);
  else start();
})();