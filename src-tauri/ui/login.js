// 设置窗口（还原原版 login.aardio 交互）：
// 选索引 → 预填该槽位配置 → 进入 = 保存 + 启动窗口
(function () {
  "use strict";

  var invoke;
  try {
    invoke = window.__TAURI__.core.invoke;
  } catch (e) {
    invoke = function () { return Promise.reject("TAURI API 不可用"); };
  }

  // 前端调试日志：把关键交互与调用结果回传 Rust 落盘（logs/cpk-*.log 的 [debug] 行）。
  // 有了它，「点了没反应 / 卡在哪一步」在日志里一眼可见
  function dlog(msg) {
    try { invoke("debug_log", { msg: "[login] " + msg }).catch(function () {}); } catch (e) {}
  }
  dlog("login.js 已加载");
  window.addEventListener("error", function (e) {
    dlog("JS错误：" + (e.message || String(e.error)) + " @" + (e.filename || "") + ":" + (e.lineno || 0));
  });
  window.addEventListener("unhandledrejection", function (e) {
    dlog("未处理的 Promise 拒绝：" + String(e.reason));
  });

  var el = function (id) { return document.getElementById(id); };
  var PRESETS = {
    mobile: { width: 414, height: 896, url: "https://cloudphoneh5.buy.139.com" },
    unicom: { width: 405, height: 720, url: "https://uphone.wo-adv.cn/cloudphone/#/home" },
    // 挂机节点（云游戏网页版，通用保活）：预设 URL/视口，与 custom 同走
    // 通用规则（心跳 + 空闲鼠标模拟 + 路由留痕，不识别不点击站点弹窗）
    tianyi: { width: 414, height: 896, url: "https://h5.play.cn/" },
    migu: { width: 414, height: 896, url: "https://www.migufun.com/" },
    starrail: { width: 1280, height: 720, url: "https://sr.mihoyo.com/cloud/" },
    // 自定义 URL（通用保活）：地址必填（界面校验），保活走通用规则
    // （心跳 + 空闲鼠标模拟 + 路由留痕，不识别不点击站点弹窗）
    custom: { width: 414, height: 896, url: "" }
  };

  // 醒目横幅：错误(红) / 警告(黄)。此前错误只显示在底部小灰字里，用户根本看不见
  function showBanner(id, msg) {
    var b = el(id);
    b.textContent = msg;
    b.hidden = false;
  }
  function hideBanners() {
    el("err").hidden = true;
    el("warn").hidden = true;
  }

  function refreshHint() {
    invoke("get_running")
      .then(function (slots) {
        if (slots && slots.length) {
          var names = slots.map(function (n) { return "帐号" + n + "(Ctrl+" + n + ")"; }).join("、");
          el("running-hint").textContent = "运行中：" + names;
        } else {
          el("running-hint").innerHTML = "&nbsp;";
        }
      })
      .catch(function () {});
  }

  function loadSlot(n) {
    invoke("get_slot", { slot: n })
      .then(function (cfg) {
        el("platform").value = PRESETS[cfg.platform] ? cfg.platform : "mobile";
        syncUrlVisibility();
        el("name").value = cfg.name || "";
        // 自定义平台回填已保存的地址；其他平台地址是预设值不展示（避免误导改动）
        if (cfg.platform === "custom" && cfg.webUri) el("url").value = cfg.webUri;
        el("width").value = cfg.width;
        el("height").value = cfg.height;
      })
      .catch(function () {});
  }

  // 自定义平台：显示 URL 输入框；预设平台：隐藏（地址由平台决定）
  function syncUrlVisibility() {
    var isCustom = el("platform").value === "custom";
    el("url").hidden = !isCustom;
    el("url-lbl").hidden = !isCustom;
  }

  // 平台切换 → 联动默认分辨率（原版两个 exe 各自的默认值）
  el("platform").addEventListener("change", function () {
    syncUrlVisibility();
    var p = PRESETS[this.value];
    if (!p) return;
    el("width").value = p.width;
    el("height").value = p.height;
  });

  el("idx").addEventListener("change", function () {
    var n = parseInt(this.value, 10);
    if (n >= 1 && n <= 9) loadSlot(n);
  });

  el("btn-go").addEventListener("click", launch);
  document.addEventListener("keydown", function (e) {
    // 输入法组词中的回车是确认候选词，不是提交表单（中文输入法高频误触发）
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") launch();
  });

  // 目录名禁止中文等非英文字符（非 ASCII 会被后端统一替换成 _，「张三」「李四」
  // 碰撞成同一目录互相污染登录态）：输入时即过滤，输入法确认后自动清除，
  // 提交时再做一次校验兜底（与 Rust 侧 validate_dir_name 一致）
  var RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  function filterNonAscii(input, notify) {
    var v = input.value;
    var clean = v.replace(/[^\x20-\x7E]/g, "");
    if (clean !== v) {
      input.value = clean;
      if (notify) showBanner("warn", "目录名不支持中文等非英文字符，已自动过滤");
    }
  }
  el("name").addEventListener("input", function (e) {
    if (e.isComposing) return;
    filterNonAscii(this, true);
  });
  el("name").addEventListener("compositionend", function () {
    filterNonAscii(this, true);
  });

  // 设置窗口自身显隐（还原原版 loginForm.show(false)/show(true)）。
  // 用窗口 API 直接隐藏自己，不再依赖后端回调成功——「点击进入设置窗口不消失」
  // 的根因是此前要等 WebView2 窗口创建成功后由后端隐藏，链路长且慢（数秒），
  // 任何一环失败就永远不消失。现在点击即隐（原版行为），失败再把窗口叫回来。
  var thisWin = null;
  try {
    thisWin = window.__TAURI__.window.getCurrentWebviewWindow();
  } catch (e) {}
  function hideSelf() {
    try { if (thisWin) thisWin.hide().catch(function () {}); } catch (e) {}
  }
  function showSelf() {
    try { if (thisWin) thisWin.show().catch(function () {}); } catch (e) {}
  }

  function launch() {
    hideBanners();
    // 还原原版校验：username 为空 → 「缓存数据目录名不能为空」并阻止启动
    var nameVal = el("name").value.trim();
    if (!nameVal) {
      showBanner("err", "缓存数据目录名不能为空");
      el("name").focus();
      return;
    }
    if (/[^\x20-\x7E]/.test(nameVal)) {
      showBanner("err", "缓存数据目录名不支持中文等非英文字符，请使用英文字母、数字、- 或 _");
      el("name").focus();
      return;
    }
    if (RESERVED.test(nameVal)) {
      showBanner("err", "「" + nameVal + "」是 Windows 保留名称，不能用作目录名，请换一个");
      el("name").focus();
      return;
    }
    var n = parseInt(el("idx").value, 10);
    if (!(n >= 1 && n <= 9)) {
      showBanner("err", "老板键索引必须是 1~9 的数字");
      el("idx").focus();
      return;
    }
    var platform = el("platform").value;
    var p = PRESETS[platform] || PRESETS.mobile;
    // 自定义平台：地址必填且须 http(s):// 开头（拼错协议的地址 WebView2 无法打开）
    var urlVal = "";
    if (platform === "custom") {
      urlVal = el("url").value.trim();
      if (!urlVal) {
        showBanner("err", "自定义平台必须填写页面地址（http:// 或 https:// 开头）");
        el("url").focus();
        return;
      }
      if (!/^https?:\/\//i.test(urlVal)) {
        showBanner("err", "页面地址必须以 http:// 或 https:// 开头（当前值：" + urlVal.slice(0, 60) + "）");
        el("url").focus();
        return;
      }
    }
    var cfg = {
      slot: n,
      name: nameVal,
      platform: platform,
      webUri: platform === "custom" ? urlVal : p.url,
      width: parseFloat(el("width").value) || p.width,
      height: parseFloat(el("height").value) || p.height,
      keepAlive: true,
      intervalMs: 5000,
      simulateActivity: true,
      // 触点光标默认关闭（使用系统默认鼠标指针；Rust 侧归一化同样会清理为 false）
      customCursor: false,
      blockContextMenu: true
    };
    el("btn-go").disabled = true;
    dlog("点击「进入」：slot=" + cfg.slot + " 目录名=" + cfg.name + " 平台=" + platform +
      " " + cfg.width + "x" + cfg.height);

    // 还原原版 showWebForm：先立即隐藏设置窗口（loginForm.show(false)），再开云手机窗口
    hideSelf();

    // 看门狗：云手机窗口创建偶发耗时较长（WebView2 初始化），30 秒仍无结果时
    // 把设置窗口唤回来提示，避免「窗口藏了、云机没开、也没报错」的黑洞
    var settled = false;
    var watchdog = setTimeout(function () {
      if (settled) return;
      showSelf();
      showBanner("warn", "启动仍在进行中（已等 30 秒）。可稍候重试；若持续失败请查看 logs/ 日志。");
      el("btn-go").disabled = false;
    }, 30000);

    invoke("launch_slot", { cfg: cfg })
      .then(function (warnings) {
        settled = true;
        clearTimeout(watchdog);
        dlog("launch_slot 成功返回" + (warnings && warnings.length ? "（警告：" + warnings.join("；") + "）" : "（无警告）"));
        // 启动成功：设置窗口保持隐藏；如有非致命警告（老板键被占用）下次打开设置时可见
      })
      .catch(function (err) {
        settled = true;
        clearTimeout(watchdog);
        dlog("launch_slot 失败：" + String(err));
        // 失败：设置窗口必须回来（还原原版 msgbox 弹错误后窗口仍可见）
        showSelf();
        showBanner("err", "启动失败：" + String(err));
      })
      .finally(function () {
        el("btn-go").disabled = false;
        refreshHint();
      });
  }

  loadSlot(1);
  refreshHint();
  setInterval(refreshHint, 4000);
})();
