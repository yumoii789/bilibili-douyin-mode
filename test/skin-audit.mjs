// 皮肤选择器审计：desktop-skin.css 里引用的每个类名都必须在真实页面快照中出现过。
// 快照不入库（逆向资料/ 被 .gitignore 排除），仓库 / CI 上没有快照 → 前两道防线打印 SKIP 直接通过；
// 它们只在本地有快照的开发机上提供「CSS 类名拼错 / 臆造快照外类名」与「关键区域漏接管」两道防线。
// 第三道防线（.bdm-* 注入来源）不依赖快照，任何机器 / CI 上都会执行。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const css = fs.readFileSync(path.join(root, "src", "content", "desktop-skin.css"), "utf8");
const snaps = ["逆向资料/网页源码/bilibili-home.html", "逆向资料/网页源码/bilibili-video.html", "逆向资料/网页源码/video-live.html", "逆向资料/网页源码/anime-live.html"];
const files = snaps.map(p => path.join(root, p)).filter(p => fs.existsSync(p));
let bad = 0;
// 第三道防线：douyin-mode.css 的 .bdm-* 浮层类名必须能在 JS/HTML 源码里找到注入来源，
// 防「CSS 写了、JS 从不注入」的死规则（曾抓到残留的 .bdm-toast-t，其功能已由 .bdm-toast 自身覆盖）。
const overlayCss = fs.readFileSync(path.join(root, "src", "content", "douyin-mode.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const bdmUsed = new Set();
for (const m of overlayCss.matchAll(/\.((?:bdm)[\w-]*)/g)) bdmUsed.add(m[1]);
let srcAll = "";
for (const d of ["src/content", "src/options", "src/popup"]) {
  const dir = path.join(root, ...d.split("/"));
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir)) if (/\.(js|html)$/.test(f)) srcAll += fs.readFileSync(path.join(dir, f), "utf8");
}
const bdmMissing = [...bdmUsed].filter(c => !srcAll.includes(c)).sort();
if (bdmMissing.length) { bad = 1; console.log("FAIL：以下 .bdm-* 类名在 JS/HTML 源码中从未注入（死规则）：\n  " + bdmMissing.join("\n  ")); }
else console.log("PASS：douyin-mode.css 的 " + bdmUsed.size + " 个 .bdm-* 类名均有 JS/HTML 注入来源");
// 第六道防线（评论区变量暗色翻转完整性，不依赖快照，CI 也能跑）：
// §11 亮色块把 B站 原生变量钉在组件标签上，特异性 (0,1,2) 会压过官方 html.bili_dark 的继承——
// 所以亮色钉住的每一个变量，§11c 暗色块必须逐项翻转（防「亮色新增钉值、暗色忘了翻」）；
// §11c 里 var() 引用的 --Ga* 目标必须落在 §11c 翻转集或官方继承集（未被亮色钉值压住），
// 否则对偶引用链在暗色下拿到的仍是亮色值（v0.1.67 修的就是这类病）。
{
  const nc = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const lightBody = (nc.match(/html\.bdm-skin bili-[\w-]+(?:\s*,\s*html\.bdm-skin bili-[\w-]+)*\s*\{([^}]*)\}/) || [])[1] || "";
  const darkBody = (nc.match(/html\.bdm-skin\.bili_dark bili-[\w-]+(?:\s*,\s*html\.bdm-skin\.bili_dark bili-[\w-]+)*\s*\{([^}]*)\}/) || [])[1] || "";
  const pairs = s => [...s.matchAll(/(--[\w-]+)\s*:\s*([^;]+)\s*;/g)].map(m => [m[1], m[2].trim()]); // 不按行锚定:一行可挤多个声明(§11:477 行正是 4 连写)
  const lightPairs = pairs(lightBody), darkPairs = pairs(darkBody);
  const lightVars = new Set(lightPairs.map(x => x[0])), darkVars = new Set(darkPairs.map(x => x[0]));
  const unflipped = [...lightVars].filter(v => !darkVars.has(v));
  const chainBad = darkPairs
    .filter(([n, v]) => { const r = v.match(/^var\(\s*(--[\w-]+)\s*\)$/); return r && !darkVars.has(r[1]) && lightVars.has(r[1]); })
    .map(([n, v]) => n + " → " + v + "（目标既未被 §11c 翻转、又被亮色钉值压住）");
  if (!lightVars.size || !darkVars.size) {
    bad = 1;
    console.log("FAIL：§11/§11c 变量块解析为空（亮 " + lightVars.size + " / 暗 " + darkVars.size + "），选择器结构变了，守卫已失效，请修正解析");
  } else if (unflipped.length || chainBad.length) {
    bad = 1;
    if (unflipped.length) console.log("FAIL：§11 亮色钉值未在 §11c 暗色翻转（暗色下仍为亮色值）：" + unflipped.join("、"));
    if (chainBad.length) console.log("FAIL：§11c 引用链断裂：\n  " + chainBad.join("\n  "));
  } else {
    console.log("PASS：评论区变量暗色翻转完整（§11 亮色钉值 " + lightVars.size + " 个全部被 §11c 覆盖；§11c " + darkVars.size + " 个声明中 var 引用目标均落在翻转集或官方继承集）");
  }
}
if (!files.length) {
  console.log("SKIP：本地没有页面快照（逆向资料/ 不入库），前两道防线只能在有快照的机器上跑；第三道已在上方执行");
  process.exit(0);
}
const have = new Set();
for (const f of files) {
  const html = fs.readFileSync(f, "utf8");
  for (const m of html.matchAll(/class="([^"]*)"/g)) for (const c of m[1].trim().split(/\s+/)) if (c) have.add(c);
}
const noComment = css.replace(/\/\*[\s\S]*?\*\//g, "");
const used = new Set();
for (const m of noComment.matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)) used.add(m[1]);
// bdm-skin 是我们自己挂到 <html> 上的开关类；bili_dark 是 B站 官方暗色根类（asar 逆向证据），
// 两者都不需要出现在快照里
for (const self of ["bdm-skin", "bili_dark"]) used.delete(self);
const missing = [...used].filter(c => !have.has(c)).sort();
console.log("CSS 引用类名 " + used.size + " 个；快照类名并集 " + have.size + " 个（" + files.length + " 份快照）");
if (missing.length) {
  bad = 1;
  console.log("FAIL：以下类名在任何快照里都没出现过（拼错或臆造）：\n  " + missing.join("\n  "));
} else {
  console.log("PASS：皮肤 CSS 引用的每个类名都能在真实快照里找到");
}
// 反向断言：交付说明 §5 点名的区域必须被 CSS 接管（防「漏覆盖」）
const mustCover = [
  ".bili-video-card__wrap",          // 首页卡片
  ".video-page-card-small",          // 视频页右侧推荐
  ".video-info-title",               // 视频页标题
  ".video-info-detail-list",         // 数据行
  ".video-desc-container",           // 描述
  ".video-tag-container",            // 标签
  ".video-toolbar-left-item",        // 工具栏
  ".up-info-container",              // UP 卡
  ".index-categary-head",            // 番剧页:板块标题(番剧索引等)
  ".module-title-name",              // 番剧页:模块标题(热播榜/新热推荐/猜你喜欢)
  ".title-right",                    // 番剧页:查看全部
  ".season-cover-title",             // 番剧页:轮播卡片标题
  ".home-cell-desc-title",           // 番剧页:热播榜单元标题
  ".channel-item",                   // 番剧页:频道入口
];
const notCovered = mustCover.filter(sel => !noComment.includes(sel));
if (notCovered.length) { bad = 1; console.log("FAIL：关键区域未被皮肤接管：" + notCovered.join("、")); }
else console.log("PASS：关键区域（首页卡片/右侧推荐/视频页信息区/工具栏/UP卡/番剧页板块与榜单）均有对应规则");
// 第四道防线:src/content JS 里 querySelector/closest 引用的 B站 原生类名必须在快照里出现过,
// 防「JS 查询 0 命中」的死链(曾发生过:.login-panel-bili / .bili-mini-base 均为 0 命中后删除)。
// bili-mini / bili-mini-mask 是登录弹窗元素,运行时才动态注入,静态快照抓不到,已人工核对源码存在 → 白名单。
const dynOk = new Set(["bili-mini", "bili-mini-mask"]);
const jsQ = new Map();
let allCode = "";
for (const f of fs.readdirSync(path.join(root, "src", "content")).filter(f => f.endsWith(".js"))) {
  const code = fs.readFileSync(path.join(root, "src", "content", f), "utf8");
  allCode += code + "\n";
  for (const m of code.matchAll(/(?:querySelector(?:All)?|closest)\s*\(\s*[`'"]([^`'"]+)[`'"]/g))
    for (const c of m[1].matchAll(/\.([A-Za-z_][\w-]*)/g)) {
      const name = c[1];
      if (!name.startsWith("bdm-")) { if (!jsQ.has(name)) jsQ.set(name, new Set()); jsQ.get(name).add(f); }
    }
}
const jsMissing = [...jsQ.keys()].filter(c => !have.has(c) && !dynOk.has(c)).sort();
if (jsMissing.length) {
  bad = 1;
  console.log("FAIL:以下 JS 查询引用的原生类名不在任何快照中(JS 查询死链):\n  " + jsMissing.join("\n  "));
} else console.log("PASS:JS 查询引用的 " + jsQ.size + " 个原生类名均在快照或动态注入白名单中");
// 白名单自净:白名单类名必须在 src/content JS 源码中真实出现。若源码里选择器已删而白名单忘清,
// 白名单会静默放行一切——此断言让它当场 FAIL 提示清理。
const stale = [...dynOk].filter(c => !allCode.includes(c));
if (stale.length) {
  bad = 1;
  console.log("FAIL:白名单腐烂——dynOk 中 " + stale.join("、") + " 已不在任何 src/content JS 源码中,请清理白名单");
} else console.log("PASS:动态注入白名单 " + dynOk.size + " 个类名均在 JS 源码中出现");
process.exit(bad);
