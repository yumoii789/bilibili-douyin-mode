// ============ 桌面版样式（独立开关 desktopSkin）============
// 只负责给 <html> 加/去一个 bdm-skin 类，全部视觉规则由 desktop-skin.css 承担。
// 不修改 B站 任何 DOM 结构，关闭即刻完全还原 —— 这是它与「刷B站沉浸模式」能分开使用的前提。
// v0.1.22 兼容「映间 MARGIN」扩展（html.margin-root 同样重设计首页）：检测到 MARGIN
// 在场时自动让位，避免两套首页改造互相挤压；MARGIN 摘除后自动恢复。
// v0.1.21 曾用 MutationObserver 监听根 class 即时让位，在 MARGIN + 原站三方频繁写
// html class 的环境下疑似导致标签页崩溃，故撤除：改为设置事件 + 两次低频兜底复检
// （MARGIN 在 document_start 挂类，本脚本 document_idle 执行时已能直接检出；
//   MARGIN 开关切换自身即 location.reload()，无需我方实时跟踪）。
window.__BDM__ = window.__BDM__ || {};
(function () {
  var CLS = "bdm-skin";
  var desired = false;

  // MARGIN 的 DOM 指纹：根元素上的 margin- 前缀类（margin-root / margin-search / margin-ads-hide …）
  function marginOn() {
    var el = document.documentElement;
    if (!el) return false;
    var cls = el.classList;
    for (var i = 0; i < cls.length; i++) {
      if (cls[i].indexOf("margin-") === 0) return true;
    }
    return false;
  }

  // 频道条是 fixed 的（原本用 sticky，滚动实测**吸不住**：sticky 的粘性范围被大约 350px 高的
  // 父容器 .bili-header 限制，视口 628 → 一滚过父容器底部就被顶走，实测 top = -34）。
  // 它的高度随宽度变化（频道胶囊会换行），所以量出来写进 --bdm-channel-h，body 用它让位。
  function syncChannelH() {
    var el = document.documentElement;
    if (!el) return 0;
    var st = el.style;
    if (!st || !st.setProperty) return 0;                      // 残缺 DOM 不打断整个脚本
    if (!el.classList.contains(CLS)) { st.removeProperty("--bdm-channel-h"); return 0; }
    var ch = document.querySelector(".bili-header__channel");
    var h = ch ? Math.round(ch.getBoundingClientRect().height) : 0;
    if (h > 0) st.setProperty("--bdm-channel-h", h + "px");
    else st.removeProperty("--bdm-channel-h");
    return h;
  }

  var rzTimer = 0;
  function onResize() {
    if (rzTimer) clearTimeout(rzTimer);
    rzTimer = setTimeout(syncChannelH, 180);   // 宽度换了 → 胶囊换行数变了 → 高度要重量
  }

  function apply() {
    var el = document.documentElement;
    if (!el) return;
    if (desired && !marginOn()) el.classList.add(CLS);
    else el.classList.remove(CLS);
    syncChannelH();
    syncComments();
  }

  function sync() {
    var s = window.__BDM__.settings;
    desired = !!(s && s.get && s.get().desktopSkin);
    apply();
  }

  sync();                                                    // 立即按默认值应用
  document.addEventListener("bdm:settings-changed", sync);   // 设置变更即时生效
  setTimeout(apply, 2000);                                   // 兜底复检：MARGIN 晚挂类场景
  setTimeout(apply, 6000);                                   // 兜底复检：软导航后 class 再变场景
  window.addEventListener("resize", onResize);            // 宽度变化 → 重量频道条高度（胶囊换行数会变）


  // ============ §11 评论区 shadow 注入器(v0.1.66)============
  // 评论区是 Lit 组件,内部布局样式藏在 open shadowRoot 里,外部 CSS 够不着;
  // 这里把一份「客户端观感」样式注入每个组件的 shadow root,与 §11 CSS 的
  // 变量钉值配合(CSS 自定义属性继承穿透 shadow 边界,--bdm-* 在内部可见)。
  // 选择器与 id 全部取自一手资料,零类名:
  //   逆向资料/BewlyCat-inject-index.ts / 逆向资料/THREAD_TREE_BILIBILI_REF.md
  // 崩溃防线(v0.1.21 教训):observer 只挂 childList+subtree、回调 120ms 防抖、
  // 注入幂等(存在 style[id] 即跳过)、无 attributes 监听、递归深度封顶 6。
  // shadow 树内的 appendChild 不会触发 document 级 observer,无自触发循环。
  var C_HOSTS = [
    "bili-comments", "bili-comments-header-renderer", "bili-comment-thread-renderer",
    "bili-comment-replies-renderer", "bili-comment-renderer", "bili-comment-reply-renderer",
    "bili-comment-action-buttons-renderer", "bili-comment-menu", "bili-comment-box",
    "bili-checkbox", "bili-comments-vote-card"
  ];
  var C_STYLE_ID = "bdm-comment-skin";
  var C_CSS = [
    "/* B站桌面版皮肤·评论区(v0.1.66):desktop-skin.js 注入;全部 id/标签选择器 */",
    "bili-comment-renderer { border-radius: 8px; transition: background-color .15s ease; }",
    "bili-comment-renderer:hover { background: var(--Ga1, #F1F2F3); }",
    "#expander-contents { color: var(--Ga5, #9499A0); font-size: 13px; }",
    "#editor, #input { border-radius: 8px; border: 1px solid var(--Ga2, #E3E5E7); }",
    "bili-comment-menu { border-radius: 10px; box-shadow: 0 4px 16px rgba(0,0,0,.1); background: var(--bg1, #FFF); }",
    "#pagination { color: var(--Ga5, #9499A0); }",
    "#like:hover, #dislike:hover { color: var(--bdm-blue, #00AEEC); }"
  ].join("\n");

  var cTimer = 0;
  var cObserver = null;
  var injectedHosts = new Set();

  function injectInto(host) {
    var root = host.shadowRoot;
    if (!root || root.getElementById(C_STYLE_ID)) return;
    var st = document.createElement("style");
    st.id = C_STYLE_ID;
    st.textContent = C_CSS;
    root.appendChild(st);
    injectedHosts.add(host);
  }

  function walkHosts(scope, depth) {
    if (depth > 6) return;
    var list;
    try { list = scope.querySelectorAll(C_HOSTS.join(",")); } catch (e) { return; }
    for (var i = 0; i < list.length; i++) {
      injectInto(list[i]);
      if (list[i].shadowRoot) walkHosts(list[i].shadowRoot, depth + 1);
    }
  }

  function injectComments() {
    if (!document.documentElement.classList.contains(CLS)) return injectedHosts.size;
    walkHosts(document, 0);
    return injectedHosts.size;
  }

  function clearComments() {
    injectedHosts.forEach(function (host) {
      if (host.shadowRoot) {
        var st = host.shadowRoot.getElementById(C_STYLE_ID);
        if (st) st.remove();
      }
    });
    injectedHosts.clear();
  }

  function scheduleInject() {
    if (cTimer) return;
    cTimer = setTimeout(function () { cTimer = 0; injectComments(); }, 120);
  }

  function syncComments() {
    var on = document.documentElement.classList.contains(CLS);
    if (on && !cObserver) {
      cObserver = new MutationObserver(scheduleInject);
      cObserver.observe(document.documentElement, { childList: true, subtree: true });
    } else if (!on && cObserver) {
      cObserver.disconnect();
      cObserver = null;
      clearComments();
    }
    if (on) injectComments();
  }

  window.__BDM__.skin = {
    apply: sync,
    sync: sync,
    isOn: function () { return document.documentElement.classList.contains(CLS); },
    marginDetected: marginOn,
    syncChannelH: syncChannelH,
    injectComments: injectComments
  };
})();
