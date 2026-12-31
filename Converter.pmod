export const meta = {
  name: "Converter (本地转换器)",
  desc: "http://converter.hub/ 网页操作界面, /file/ 链接实时拉上游源文件在手机上互转 (Surge/Loon/QX/Shadowrocket/Pipe 模块互转, 规则集互转)。浏览器打开 http://converter.hub/ 使用。",
  author: "Muse",
  permissions: ["mitm", "network", "routing", "system"],
  mitm: ["converter.hub", "*.converter.hub", "converter.local", "*.converter.local"],
  connects: ["raw.githubusercontent.com", "github.com", "gist.githubusercontent.com", "*.githubusercontent.com", "gitlab.com"],
  settings: [
    { key: "notify", type: "switch", title: "失败通知", desc: "转换失败才弹通知, 成功不弹", default: true },
  ],
};

export const layer = {
  rules: [
    "DOMAIN-SUFFIX,converter.hub,DIRECT",
    "DOMAIN-SUFFIX,converter.local,DIRECT",
  ],
  dns: {
    hosts: [
      { name: "converter.hub", values: ["127.0.0.1"] },
      { name: "*.converter.hub", values: ["127.0.0.1"] },
      { name: "converter.local", values: ["127.0.0.1"] },
      { name: "*.converter.local", values: ["127.0.0.1"] },
    ],
  },
  http: {
    force_hosts: ["converter.hub", "*.converter.hub", "converter.local", "*.converter.local"],
  },
  decrypt: ["converter.hub", "*.converter.hub", "converter.local", "*.converter.local"],
};

const HTML_HEADERS = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" };
const TEXT_HEADERS = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" };

export const handlers = {
  converter: {
    type: "request",
    url: "^https?://converter\\.(hub|local)(/.*)?$",
    body: "none",
    timeoutMs: 120000,
    async handle(request, pipe) {
      const url = request.url;
      if (C.isReloadUrl(url)) {
        return new Response('<meta charset="UTF-8"><h1>Converter 已就绪</h1><p>访问 <a href="http://converter.hub/">converter.hub</a>。</p>', { status: 200, headers: HTML_HEADERS });
      }
      if (C.isFaviconUrl(url)) {
        return new Response(C.FAVICON_SVG, { status: 200, headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" } });
      }
      if (C.isIndexUrl(url)) {
        return new Response(C.INDEX_HTML, { status: 200, headers: HTML_HEADERS });
      }
      const parsed = C.parseConverterUrl(url);
      if (!parsed) {
        return new Response('<meta charset="UTF-8"><h1>Converter: 路径不对</h1><p>操作界面在 <a href="http://converter.hub/">http://converter.hub/</a></p>', { status: 404, headers: HTML_HEADERS });
      }
      const fail = (status, msg) => {
        if (pipe.settings.notify && !C.isPreviewRequest(parsed.params) && C.isNotifyEnabled(parsed.params)) {
          try { pipe.notify({ title: "Converter", subtitle: "转换失败", body: msg }); } catch (e) {}
        }
        return new Response("# Converter " + msg + "\n# " + parsed.src, { status, headers: TEXT_HEADERS });
      };
      let data;
      try {
        const resp = await fetch(parsed.src, { timeout: 60000, headers: { "User-Agent": "converter/2.0.0" } });
        data = await resp.text();
        if (!data) return fail(502, "拉取源文件失败: empty");
      } catch (e) {
        return fail(502, "拉取源文件失败: " + (e && e.message || e));
      }
      try {
        const params = parsed.params;
        params.filename = parsed.filename;
        params.src = parsed.src;
        const result = C.convert(data, params);
        return new Response(result.text, { status: 200, headers: TEXT_HEADERS });
      } catch (e) {
        return fail(500, "转换异常: " + (e && e.message || e));
      }
    },
  },
};

// Converter (本地转换器) - Pipe 原生模块
// 浏览器打开 http://converter.hub/ 使用; /file/_start_/<源URL>/_end_/<文件名>?type=&target= 实时转换。
// 内嵌 converter.js 转换逻辑 (自包含, 随模块更新); 源文件经 fetch 拉取。
const __converterModule = { exports: {} };
(function (module, exports) {
// Converter - 本地脚本版模块/规则集互转器 (Surge 内运行)
// 拦截 http://converter.hub/ 网页界面; /file/_start_/<源URL>/_end_/<文件名>?type=&target=&source=&policy=
// 拉取源文件实时转换后返回, 全程在手机上完成, 随上游更新。
// 模块互转: Surge(.sgmodule) / Loon(.plugin) / Quantumult X(rewrite) / Shadowrocket(.module) / Pipe(.pmod)
// 规则集互转: Surge / Loon / QX / Clash
// type: module(默认) | surge-module | loon-plugin | qx-rewrite | shadowrocket-module | pipe-module | rule-set
// target: surge(默认) | loon | qx | shadowrocket | pipe | clash(仅规则集)
// source: auto(默认自动识别) | surge | loon | qx | shadowrocket | pipe
// 只借鉴 Script Hub 的拦截/链接机制, 转换逻辑为独立实现。
(function () {
  'use strict';

  var VERSION = '2027-01-01.1';
  var JSON_HELPER = 'https://raw.githubusercontent.com/Qihua1/reka-rules/main/modules/blockAds-json.js';
  var QX_HELPER = 'https://raw.githubusercontent.com/Qihua1/script-converter/main/json-helper.js';

  // ---------- 工具 ----------
  function parseQuery(qs) {
    var out = {};
    (qs || '').split('&').forEach(function (kv) {
      if (!kv) return;
      var i = kv.indexOf('=');
      var k = i < 0 ? kv : kv.slice(0, i);
      var v = i < 0 ? '' : kv.slice(i + 1);
      try { out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' ')); }
      catch (e) { out[k] = v; }
    });
    return out;
  }

  function parseConverterUrl(url) {
    var m = String(url || '').match(/^https?:\/\/converter\.(?:hub|local)\/file\/_start_\/(.+?)\/_end_\/([^?#]+)(?:\?([^#]*))?/);
    if (!m) return null;
    var src = m[1];
    try { src = decodeURIComponent(src); } catch (e) {}
    return { src: src, filename: m[2], params: parseQuery(m[3] || '') };
  }

  function isCommentOrEmpty(line) {
    var t = String(line).trim();
    return !t || t[0] === '#' || t[0] === ';' || t.indexOf('//') === 0;
  }

  // 注释保留: 源文件注释行 (分类/说明/注释掉的规则) 挂到下一个条目的 comment 字段,
  // emit 时在条目前输出; #! 元信息与纯装饰行 (#### / # -) 不保留; ; 与 // 注释统一成 #
  function commentText(raw) {
    var t = String(raw).trim();
    if (!t || t.indexOf('#!') === 0) return null;
    if (t[0] === '#') return /^[#\s\-=*_~.]+$/.test(t) ? null : t;
    if (t[0] === ';') { var a = t.replace(/^;+\s?/, ''); return a ? '# ' + a : null; }
    if (t.indexOf('//') === 0) { var b = t.replace(/^\/\/\s?/, ''); return b ? '# ' + b : null; }
    return null;
  }
  function commentTracker(model) {
    var pending = [];
    return {
      feed: function (raw) {
        if (!isCommentOrEmpty(raw)) return false;
        var c = commentText(raw);
        if (c) pending.push(c);
        return true;
      },
      take: function () { var r = pending; pending = []; return r; },
      attach: function (item) {
        if (pending.length && item) item.comment = (item.comment || []).concat(pending);
        pending = [];
      },
      flush: function () {
        if (pending.length) model.orphanComments.push.apply(model.orphanComments, pending);
        pending = [];
      }
    };
  }
  function pushCommented(arr, item, line) {
    if (item && item.comment) arr.push.apply(arr, item.comment);
    arr.push(line);
  }
  // 字符串数组 (general/hosts/panel/mapLocal) 把注释作为独立行存入
  function pushTracked(arr, tr, text) {
    var h = {}; tr.attach(h); pushCommented(arr, h, text);
  }
  // 目标格式丢弃条目时, 其注释转入 orphanComments 在产物末尾输出, 不静默丢失
  function dropComments(items, model) {
    (items || []).forEach(function (it) {
      if (it && it.comment) model.orphanComments.push.apply(model.orphanComments, it.comment);
    });
  }
  function preambleComments(parsed, model) {
    parsed.preamble.forEach(function (raw) {
      var c = commentText(raw);
      if (c) model.headerComments.push(c);
    });
  }

  // 内部参数占位统一为 ${name}; 各目标生成时再换写法
  function toInternal(s) { // {{{name}}} / {{name}} -> ${name}
    return String(s).replace(/\{\{\{(\w+)\}\}\}/g, '${$1}').replace(/\{\{(\w+)\}\}/g, '${$1}');
  }
  function fromInternal(s, target, argDefaults, warnings) {
    s = String(s);
    if (target === 'surge' || target === 'shadowrocket') {
      return s.replace(/\$\{(\w+)\}/g, '{{{$1}}}');
    }
    if (target === 'qx') { // QX 无参数机制, 用默认值代入
      return s.replace(/\$\{(\w+)\}/g, function (m, name) {
        if (argDefaults && argDefaults[name] !== undefined) return argDefaults[name];
        if (warnings) warnings.push('QX 无参数机制, ${' + name + '} 无默认值已置空');
        return '';
      });
    }
    if (target === 'pipe') return s.replace(/\$\{(\w+)\}/g, '{{$1}}');
    return s; // loon 原生 ${name}
  }

  function splitSections(text) {
    var meta = {}, sections = {}, order = [], cur = null, preamble = [];
    String(text).split(/\r?\n/).forEach(function (raw) {
      var line = raw.trim();
      var mm = line.match(/^#!(\w[\w-]*)\s*=\s*(.*)$/);
      if (mm && !cur) { meta[mm[1]] = mm[2]; return; }
      var sm = line.match(/^\[([^\]]+)\]\s*$/);
      if (sm) {
        cur = sm[1].trim();
        if (!sections[cur]) { sections[cur] = []; order.push(cur); }
        return;
      }
      if (cur) sections[cur].push(raw); else preamble.push(raw);
    });
    return { meta: meta, sections: sections, order: order, preamble: preamble };
  }

  function emptyModel() {
    return {
      meta: {}, args: [], rules: [], urlRewrite: [], bodyRewrite: [],
      headerRewrite: [], jsonOps: [], scripts: [], hosts: [], mitm: [],
      general: [], mapLocal: [], panel: [], warnings: [],
      headerComments: [], orphanComments: [], mitmComments: []
    };
  }
  function argDefaultsMap(model) {
    var m = {};
    model.args.forEach(function (a) { m[a.name] = a.default; });
    return m;
  }

  // 按顶层逗号切分函数参数, 尊重引号/反引号/嵌套括号
  function splitArgs(s) {
    var out = [], cur = '', depth = 0, quote = null;
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (quote) {
        cur += ch;
        if (ch === '\\') { if (i + 1 < s.length) cur += s[++i]; }
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') { quote = ch; cur += ch; continue; }
      if (ch === '(' || ch === '[' || ch === '{') depth++;
      if (ch === ')' || ch === ']' || ch === '}') depth--;
      if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  // 去掉字符串字面量引号并反转义 (不 eval)
  function unquote(s) {
    s = String(s).trim();
    if (s.length >= 2 && (s[0] === '"' || s[0] === "'" || s[0] === '`') && s[s.length - 1] === s[0]) {
      var inner = s.slice(1, -1);
      if (s[0] === '`') return inner.replace(/\\`/g, '`').replace(/\\\\/g, '\\');
      return inner.replace(/\\(.)/g, function (m, c) {
        return c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c;
      });
    }
    return s;
  }
  // json 路径 -> jq 路径: a.b[0].c -> .a.b[0].c; 特殊键 -> ."key"
  function pathToJq(path) {
    return String(path).split('.').map(function (seg) {
      var m = seg.match(/^([^\[]*)((?:\[\d+\])*)$/);
      var key = m ? m[1] : seg, idx = m ? m[2] : '';
      if (!key) return idx;
      return (/^[A-Za-z_][\w]*$/.test(key) ? '.' + key : '."' + key.replace(/"/g, '\\"') + '"') + idx;
    }).join('');
  }
  // 提取 prefix(...) 的参数串与剩余部分 (括号配平, 尊重引号)
  function extractCall(action, prefix) {
    if (action.indexOf(prefix + '(') !== 0) return null;
    var start = prefix.length, depth = 0, quote = null;
    for (var i = start; i < action.length; i++) {
      var ch = action[i];
      if (quote) {
        if (ch === '\\') i++;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
      if (ch === '(') depth++;
      if (ch === ')') { depth--; if (depth === 0) return { args: action.slice(start + 1, i), rest: action.slice(i + 1).trim() }; }
    }
    return null;
  }
  // ${urlMatch.N} <-> $N
  function urlMatchToDollar(s) { return String(s).replace(/\$\{urlMatch\.(\d+)\}/g, '$$$1'); }
  function dollarToUrlMatch(s) { return String(s).replace(/\$(\d+)/g, '${urlMatch.$1}'); }

  // ---------- 源格式识别 ----------
  function detectFormat(text, filename) {
    var fn = String(filename || '').toLowerCase();
    if (/\.plugin$/.test(fn)) return 'loon';
    if (/\.sgmodule$/.test(fn)) return 'surge';
    if (/\.module$/.test(fn)) return 'shadowrocket';
    if (/\.pmod$/.test(fn)) return 'pipe';
    if (/export\s+const\s+(meta|layer|handlers)\b/.test(text)) return 'pipe';
    if (/^\[Argument\]/m.test(text) || /^\[Mitm\]/m.test(text) ||
        /^(request|response)\s+if\s+/m.test(text) || /^cron\s+"/m.test(text)) return 'loon';
    if (/^\S+\s+url\s+(reject|302|307|script-|request-|response-)/m.test(text) ||
        /^\[rewrite_(local|remote)\]/m.test(text)) return 'qx';
    if (/^\[Panel\]/m.test(text) || /force-http-engine-hosts/.test(text)) return 'surge';
    if (/^#!name=/m.test(text) || /^\[(Rule|Script|URL Rewrite|MITM)\]/m.test(text)) return 'surge';
    return 'loon';
  }

  // ---------- 通用片段解析 ----------
  function parseRuleLine(line) {
    line = String(line).trim();
    var type = (line.split(',')[0] || '').trim().toUpperCase();
    // 复合规则 AND/OR/NOT,((...),(...)),POLICY: 策略在最后一个逗号后, 原文保留
    if (type === 'AND' || type === 'OR' || type === 'NOT') {
      var clean = line.replace(/\s+\/\/[^/]*$/, '');
      var li = clean.lastIndexOf(',');
      return { type: type, value: clean.slice(type.length + 1, li), policy: clean.slice(li + 1).trim(),
        extra: [], raw: clean };
    }
    // URL-REGEX,"<正则含逗号>",POLICY
    var qm = line.match(/^(URL-REGEX|DOMAIN-REGEX)\s*,\s*"((?:\\.|[^"])*)"\s*,\s*(.+)$/i);
    if (qm) {
      var rest = qm[3].split(',').map(function (x) { return x.trim(); });
      return { type: type, value: qm[2], policy: rest[0] || '', extra: rest.slice(1), raw: line };
    }
    var parts = line.split(',').map(function (x) { return x.trim(); });
    if (parts.length < 2) return null;
    if (type === 'FINAL' || type === 'MATCH') {
      return { type: 'FINAL', value: '', policy: parts[1] || '', extra: parts.slice(2) };
    }
    return { type: type, value: parts[1], policy: parts[2] || '', extra: parts.slice(3) };
  }
  // 策略归一: REJECT-DROP/REJECT-NO-DROP 等在 Loon/QX 无对应, 降为 REJECT/reject
  function loonPolicy(policy) {
    if (/^REJECT/i.test(policy)) return 'REJECT';
    if (policy === 'DIRECT' || policy === 'PROXY') return policy;
    return null;
  }
  function ruleLineWithPolicy(r, policy) {
    if (r.raw) return r.raw.slice(0, r.raw.lastIndexOf(',') + 1) + policy;
    return r.type === 'FINAL' ? 'FINAL,' + policy + (r.extra.length ? ',' + r.extra.join(',') : '')
      : r.type + ',' + r.value + ',' + policy + (r.extra.length ? ',' + r.extra.join(',') : '');
  }

  function parseMitmLines(lines, model) {
    var tr = commentTracker(model);
    (lines || []).forEach(function (raw) {
      if (tr.feed(raw)) return;
      var m = raw.trim().match(/^hostname\s*=\s*(.+)$/i);
      if (m) {
        model.mitmComments.push.apply(model.mitmComments, tr.take());
        m[1].replace(/%(APPEND|INSERT)%/gi, '').split(',').forEach(function (h) {
          h = h.trim(); if (h && model.mitm.indexOf(h) < 0) model.mitm.push(h);
        });
      }
    });
    tr.flush();
  }

  // Surge/Shadowrocket [Script] 行: name = type=..., pattern=..., script-path=...
  function parseKvScript(line, model, comment) {
    var m = line.match(/^([^=]+?)\s*=\s*(.+)$/);
    if (!m) {
      if (comment) model.orphanComments.push.apply(model.orphanComments, comment);
      model.warnings.push('Script 未识别: ' + line); return;
    }
    var kv = {};
    // 按 ", key=" 切分, 避免 pattern/argument 内的逗号误切
    m[2].split(/,\s*(?=[\w-]+\s*=)/).forEach(function (p) {
      var i = p.indexOf('=');
      if (i > 0) kv[p.slice(0, i).trim()] = p.slice(i + 1).trim();
    });
    var type = (kv.type || '').toLowerCase();
    var s = {
      name: m[1].trim(), kind: type, pattern: kv.pattern || '',
      scriptPath: kv['script-path'] || '', requiresBody: kv['requires-body'] === 'true',
      argument: kv.argument ? toInternal(kv.argument) : '',
      cronexp: (kv.cronexp || '').replace(/^"|"$/g, ''),
      timeout: kv.timeout || '60', enableArg: '', comment: comment || []
    };
    var em = s.argument.match(/^enable=\$\{(\w+)\}(?:&(.*))?$/);
    if (em) { s.enableArg = em[1]; s.argument = em[2] || ''; }
    if (type === 'event') {
      if ((kv['event-name'] || '') === 'network-changed') { s.kind = 'network-changed'; model.scripts.push(s); }
      else { dropComments([s], model); model.warnings.push('Script event-name 未支持(' + (kv['event-name'] || '') + '): ' + line); }
    } else if (type === 'http-request' || type === 'http-response' || type === 'cron' ||
        type === 'network-changed' || type === 'generic') model.scripts.push(s);
    else { dropComments([s], model); model.warnings.push('Script 类型未支持(' + type + '): ' + line); }
  }

  // ---------- Surge / Shadowrocket 模块解析 ----------
  function parseSurgeLike(text, format) {
    var model = emptyModel();
    var parsed = splitSections(text);
    model.meta = parsed.meta;
    preambleComments(parsed, model);
    var sec = parsed.sections;
    // #!arguments=name:default,name2:default2
    if (parsed.meta.arguments) {
      parsed.meta.arguments.split(',').forEach(function (pair) {
        var i = pair.indexOf(':');
        if (i > 0) {
          var name = pair.slice(0, i).trim(), def = pair.slice(i + 1).trim();
          model.args.push({ name: name, kind: /^(true|false)$/i.test(def) ? 'switch' : 'input', default: def, options: [] });
        }
      });
    }
    // #!arguments-desc=name:\n可选 a, b  -> select 选项
    if (parsed.meta['arguments-desc']) {
      var descRe = /(\w+)\s*[:：]\s*\\n[^\n]*?可选\s*[:：]?\s*([^\\]+)/g, dm;
      while ((dm = descRe.exec(parsed.meta['arguments-desc']))) {
        var arg = model.args.filter(function (a) { return a.name === dm[1]; })[0];
        if (arg) {
          arg.options = dm[2].split(/[,，]/).map(function (x) { return x.trim(); }).filter(Boolean);
          if (arg.options.length > 1) arg.kind = 'select';
        }
      }
    }
    var trG = commentTracker(model);
    (sec['General'] || []).forEach(function (l) {
      if (trG.feed(l) || !l.trim()) return;
      pushTracked(model.general, trG, toInternal(l.trim()));
    });
    trG.flush();
    var trR = commentTracker(model);
    (sec['Rule'] || []).forEach(function (raw) {
      if (trR.feed(raw) || !raw.trim()) return;
      var r = parseRuleLine(toInternal(raw.trim()));
      if (r) { trR.attach(r); model.rules.push(r); }
      else { trR.flush(); model.warnings.push('Rule 未识别: ' + raw.trim()); }
    });
    trR.flush();
    var trU = commentTracker(model);
    (sec['URL Rewrite'] || []).forEach(function (raw) {
      if (trU.feed(raw) || !raw.trim()) return;
      var m = raw.trim().match(/^(\S+)\s+(\S+)\s+(302|307|reject(?:-\w+)?)$/i);
      if (m) { var u = { pattern: m[1], replacement: toInternal(m[2]), code: m[3].toLowerCase() }; trU.attach(u); model.urlRewrite.push(u); }
      else { trU.flush(); model.warnings.push('URL Rewrite 未识别: ' + raw.trim()); }
    });
    trU.flush();
    var trH = commentTracker(model);
    (sec['Header Rewrite'] || []).forEach(function (raw) {
      if (trH.feed(raw) || !raw.trim()) return;
      var m = raw.trim().match(/^http-(request|response)\s+(\S+)\s+(header-(?:replace|add|del))\s+(\S+)(?:\s+(.+))?$/);
      if (m) { var h = { kind: m[1], pattern: m[2], action: m[3], header: m[4], value: toInternal(m[5] || '') }; trH.attach(h); model.headerRewrite.push(h); }
      else { trH.flush(); model.warnings.push('Header Rewrite 未识别: ' + raw.trim()); }
    });
    trH.flush();
    var trB = commentTracker(model);
    (sec['Body Rewrite'] || []).forEach(function (raw) {
      if (trB.feed(raw) || !raw.trim()) return;
      var line = raw.trim();
      var jq = line.match(/^http-(request|response)-jq\s+(\S+)\s+(.+)$/);
      if (jq) { var b1 = { kind: jq[1], pattern: jq[2], jq: toInternal(jq[3]), find: '', replace: '' }; trB.attach(b1); model.bodyRewrite.push(b1); return; }
      var m = line.match(/^http-(request|response)\s+(\S+)\s+(\S+)\s+(.+)$/);
      if (m) { var b2 = { kind: m[1], pattern: m[2], jq: '', find: m[3], replace: toInternal(m[4]) }; trB.attach(b2); model.bodyRewrite.push(b2); }
      else { trB.flush(); model.warnings.push('Body Rewrite 未识别: ' + line); }
    });
    trB.flush();
    var trS = commentTracker(model);
    (sec['Script'] || []).forEach(function (raw) {
      if (trS.feed(raw) || !raw.trim()) return;
      parseKvScript(raw.trim(), model, trS.take());
    });
    trS.flush();
    var trHost = commentTracker(model);
    (sec['Host'] || []).forEach(function (l) {
      if (trHost.feed(l) || !l.trim()) return;
      pushTracked(model.hosts, trHost, l.trim());
    });
    trHost.flush();
    var trM = commentTracker(model);
    (sec['Map Local'] || []).forEach(function (raw) {
      if (trM.feed(raw) || !raw.trim()) return;
      var line = raw.trim();
      var mm = line.match(/^(\S+)\s+(.+)$/);
      var kv = {};
      if (mm) {
        var kre = /([\w-]+)=("(?:\\.|[^"])*"|\S+)/g, km;
        while ((km = kre.exec(mm[2]))) kv[km[1]] = unquote(km[2]);
      }
      var dtype = (kv['data-type'] || 'file').toLowerCase();
      if (mm && (dtype === 'text' || dtype === 'base64' || dtype === 'file' || dtype === 'tiny-gif')) {
        if (dtype === 'tiny-gif') {
          var tg = { pattern: mm[1], replacement: '-', code: 'reject-img' };
          trM.attach(tg); model.urlRewrite.push(tg);
          return;
        }
        var headers = [], isJson = false;
        (kv.header || '').split('|').forEach(function (h) {
          var i = h.indexOf(':');
          if (i < 0) return;
          var name = h.slice(0, i).trim(), value = h.slice(i + 1).trim();
          if (/^content-type$/i.test(name) && /json/i.test(value)) isJson = true;
          else headers.push({ name: name, value: value });
        });
        var body = toInternal(kv.data || '');
        var status = parseInt(kv['status-code'], 10) || 200;
        var mlo = { kind: 'response', pattern: mm[1],
          op: dtype === 'file' ? 'mock_file' : 'mock',
          mockType: isJson ? 'json' : 'text', body: body, status: status,
          base64: dtype === 'base64', headers: headers, path: '', value: '', expr: '',
          rawArgs: '"' + (isJson ? 'json' : 'text') + '", ' +
            (dtype === 'base64' || dtype === 'file' ? '"' + body + '"' : '`' + body + '`') +
            ', ' + status + (dtype === 'base64' ? ', true' : ''),
          enableArg: '' };
        trM.attach(mlo); model.jsonOps.push(mlo);
      } else {
        pushTracked(model.mapLocal, trM, line);
      }
    });
    trM.flush();
    var trP = commentTracker(model);
    (sec['Panel'] || []).forEach(function (l) {
      if (trP.feed(l) || !l.trim()) return;
      pushTracked(model.panel, trP, l.trim());
    });
    trP.flush();
    parseMitmLines(sec['MITM'], model);
    model.sourceFormat = format;
    return model;
  }

  // ---------- Loon 插件解析 ----------
  function parseLoon(text) {
    var model = emptyModel();
    var parsed = splitSections(text);
    model.meta = parsed.meta;
    preambleComments(parsed, model);
    var sec = parsed.sections;
    var trA = commentTracker(model);
    (sec['Argument'] || []).forEach(function (raw) {
      if (trA.feed(raw) || !raw.trim()) return;
      var m = raw.trim().match(/^([\w]+)\s*=\s*(switch|select|input)\s*,\s*(.*)$/);
      if (!m) { trA.flush(); model.warnings.push('Argument 未识别: ' + raw.trim()); return; }
      var rest = m[3].replace(/,?\s*(tag|desc|type)\s*=.*$/, '');
      var opts = rest.split(',').map(function (s) { return s.trim().replace(/^"|"$/g, ''); }).filter(Boolean);
      var arg = { name: m[1], kind: m[2], default: opts[0] || '', options: m[2] === 'select' ? opts : [] };
      trA.attach(arg); model.args.push(arg);
    });
    trA.flush();
    var trG = commentTracker(model);
    (sec['General'] || []).forEach(function (l) {
      if (trG.feed(l) || !l.trim()) return;
      pushTracked(model.general, trG, l.trim());
    });
    trG.flush();
    var trR = commentTracker(model);
    (sec['Rule'] || []).forEach(function (raw) {
      if (trR.feed(raw) || !raw.trim()) return;
      var r = parseRuleLine(raw.trim().replace(/\s*,\s*/g, ','));
      if (r) { trR.attach(r); model.rules.push(r); }
      else { trR.flush(); model.warnings.push('Rule 未识别: ' + raw.trim()); }
    });
    trR.flush();
    var trW = commentTracker(model);
    (sec['Rewrite'] || []).forEach(function (raw) {
      if (trW.feed(raw) || !raw.trim()) return;
      var line = raw.trim();
      var cm = trW.take();
      function push(arr, item) { item.comment = cm; arr.push(item); }
      function warn(msg) {
        if (cm.length) model.orphanComments.push.apply(model.orphanComments, cm);
        model.warnings.push(msg);
      }
      var v2 = line.match(/^(response|request)\s+if\s+(.+?)\s+then\s+(.+)$/);
      if (v2) {
        var kind = v2[1], cond = v2[2], action = v2[3].trim();
        var um = cond.match(/\$\{url\}\s*~=\s*\/((?:\\.|[^\/])+)\/[a-z]*/);
        var ue = cond.match(/\$\{url\}\s*==\s*"([^"]+)"/);
        var pattern = um ? um[1] : (ue ? '^' + ue[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$' : null);
        var enableM = cond.match(/\$\{(\w+)\}\s*==\s*true/);
        if (!pattern) { warn('v2 条件无法转换: ' + line); return; }
        var enableArg = enableM ? enableM[1] : '';
        // reject 系列: reject / reject(404) / reject(200) / reject_dict(200) / reject_img(200) / reject_array(200)
        var rj = action.match(/^reject(?:_(dict|img|array|drop))?(?:\((\d+)\))?$/i);
        if (rj) {
          var code = rj[1] ? 'reject-' + rj[1].toLowerCase()
            : (rj[2] === '200' ? 'reject-200' : 'reject');
          push(model.urlRewrite,{ pattern: pattern, replacement: '-', code: code });
          return;
        }
        // redirect: 旧式 redirect <url> 与 v2 redirect(302, "<url ${urlMatch.N}>")
        var rd = action.match(/^redirect\s+(\S+)$/i);
        if (rd) { push(model.urlRewrite,{ pattern: pattern, replacement: rd[1], code: '302' }); return; }
        var rd2 = action.match(/^redirect\(\s*(302|307)\s*,\s*(.+)\)$/i);
        if (rd2) {
          push(model.urlRewrite,{ pattern: pattern, replacement: urlMatchToDollar(unquote(rd2[2])), code: rd2[1] });
          return;
        }
        // url.replace("<模板 ${urlMatch.N}>"): 透明改 URL (非重定向)
        var ur = action.match(/^url\.replace\(\s*(.+)\)$/);
        if (ur) {
          push(model.jsonOps,{ kind: 'request', pattern: pattern, op: 'url_replace', path: '', value: '',
            expr: '', template: unquote(ur[1]), rawArgs: ur[1].trim(), enableArg: enableArg });
          return;
        }
        // response.body.mock(type, body, status?, base64?) [| response.header.set("k","v")]...
        // response.body.mock_file(type, url, status?)
        var mockCall = extractCall(action, 'response.body.mock_file') || extractCall(action, 'response.body.mock');
        if (mockCall && (!mockCall.rest || /^\|/.test(mockCall.rest))) {
          var margs = splitArgs(mockCall.args);
          var headers = [];
          var hre = /response\.header\.(?:set|add)\("([^"]*)"\s*,\s*"([^"]*)"\)/g, hm2;
          while ((hm2 = hre.exec(mockCall.rest || ''))) headers.push({ name: hm2[1], value: hm2[2] });
          push(model.jsonOps,{ kind: 'response', pattern: pattern,
            op: action.indexOf('response.body.mock_file(') === 0 ? 'mock_file' : 'mock',
            mockType: unquote(margs[0] || 'text'), body: unquote(margs[1] || ''),
            status: parseInt(margs[2], 10) || 200, base64: /^true$/i.test(margs[3] || ''),
            headers: headers, path: '', value: '', expr: '', rawArgs: mockCall.args.trim(), enableArg: enableArg });
          return;
        }
        // response.json.jq_file("<url>")
        var jqf = action.match(/^response\.json\.jq_file\(\s*(.+)\)$/);
        if (jqf) {
          push(model.jsonOps,{ kind: kind, pattern: pattern, op: 'jq_file', url: unquote(jqf[1]),
            path: '', value: '', expr: '', rawArgs: jqf[1].trim(), enableArg: enableArg });
          return;
        }
        // response.json.replace("path", v) / replace([paths], [values])
        var jr = action.match(/^response\.json\.replace\(\s*(.+)\)$/);
        if (jr) {
          var jargs = splitArgs(jr[1]);
          if (/^\[/.test(jargs[0] || '')) {
            push(model.jsonOps,{ kind: kind, pattern: pattern, op: 'replace', arrayForm: true,
              paths: splitArgs(jargs[0].slice(1, -1)).map(unquote),
              values: splitArgs((jargs[1] || '[]').replace(/^\[|\]$/g, '')),
              path: '', value: '', expr: '', rawArgs: jr[1].trim(), enableArg: enableArg });
          } else {
            push(model.jsonOps,{ kind: kind, pattern: pattern, op: 'replace', arrayForm: false,
              paths: [unquote(jargs[0] || '')], values: [jargs.slice(1).join(', ')],
              path: unquote(jargs[0] || ''), value: jargs.slice(1).join(', '), expr: '',
              rawArgs: jr[1].trim(), enableArg: enableArg });
          }
          return;
        }
        // response.json.delete("path") / delete([paths])
        var jd = action.match(/^response\.json\.delete\(\s*(.+)\)$/);
        if (jd) {
          var darg = jd[1].trim();
          var paths = /^\[/.test(darg) ? splitArgs(darg.slice(1, -1)).map(unquote) : [unquote(darg)];
          push(model.jsonOps,{ kind: kind, pattern: pattern, op: 'delete', arrayForm: /^\[/.test(darg),
            paths: paths, path: paths[0] || '', value: '', expr: '', rawArgs: darg, enableArg: enableArg });
          return;
        }
        var jq = action.match(/^response\.json\.jq\(\s*(.+)\)$/);
        if (jq) {
          push(model.jsonOps,{ kind: kind, pattern: pattern, op: 'jq', path: '', value: '',
            expr: unquote(jq[1].trim()), rawArgs: jq[1].trim(), enableArg: enableArg });
          return;
        }
        var br = action.match(/^(?:response|request)\.body\.replace\(\s*\/(.+)\/[a-z]*\s*,\s*"((?:\\.|[^"])*)"\s*\)$/);
        if (br) { push(model.bodyRewrite,{ kind: kind, pattern: pattern, jq: '', find: br[1], replace: br[2] }); return; }
        // response.header.set/add/delete("k","v")
        var hs = action.match(/^(response|request)\.header\.(set|add|delete|replace)\(\s*"([^"]*)"(?:\s*,\s*"((?:\\.|[^"])*)")?\s*\)$/);
        if (hs) {
          push(model.headerRewrite,{ kind: hs[1], pattern: pattern,
            action: hs[2] === 'delete' ? 'header-del' : hs[2] === 'add' ? 'header-add' : 'header-replace',
            header: hs[3], value: hs[4] || '' });
          return;
        }
        warn('v2 动作未支持: ' + action);
        return;
      }
      var old = line.match(/^(\S+)\s+(\S+)\s+(302|307|reject(?:-\w+)?)$/i);
      if (old) { push(model.urlRewrite,{ pattern: old[1], replacement: old[2], code: old[3].toLowerCase() }); return; }
      // 旧式两段: <pattern> reject-dict / reject / REJECT
      var old2 = line.match(/^(\S+)\s+(reject(?:-\w+)?)$/i);
      if (old2) { push(model.urlRewrite,{ pattern: old2[1], replacement: '-', code: old2[2].toLowerCase() }); return; }
      // 旧式 jq: <pattern> response-body-json-jq '<jq>'
      var oldJq = line.match(/^(\S+)\s+(response|request)-body-json-jq\s+'(.+)'$/);
      if (oldJq) {
        push(model.jsonOps,{ kind: oldJq[2], pattern: oldJq[1], op: 'jq', path: '', value: '',
          expr: oldJq[3], rawArgs: '`' + oldJq[3] + '`', enableArg: '' });
        return;
      }
      warn('Rewrite 未识别: ' + line);
    });
    trW.flush();
    var idx = 0;
    var trS = commentTracker(model);
    (sec['Script'] || []).forEach(function (raw) {
      if (trS.feed(raw) || !raw.trim()) return;
      var line = raw.trim();
      var cm = trS.take();
      function push(arr, item) { item.comment = cm; arr.push(item); }
      function warn(msg) {
        if (cm.length) model.orphanComments.push.apply(model.orphanComments, cm);
        model.warnings.push(msg);
      }
      var v2 = line.match(/^(request|response)\s+if\s+(.+?)\s+then\s+script\(([^)]*)\)\s*(?:with\s+(.+))?$/);
      if (v2) {
        var um = v2[2].match(/\$\{url\}\s*~=\s*\/((?:\\.|[^\/])+)\/[a-z]*/);
        if (!um) { warn('Script v2 条件无法转换: ' + line); return; }
        var argsPart = v2[3].split(',');
        var withPart = v2[4] || '';
        var tagM = withPart.match(/tag\s*=\s*"?([^",]+)"?/);
        var toM = withPart.match(/timeout\s*=\s*(\d+)/);
        var enableM = v2[2].match(/\$\{(\w+)\}\s*==\s*true/);
        idx++;
        push(model.scripts,{
          name: tagM ? tagM[1].trim() : 'conv' + idx, kind: 'http-' + v2[1], pattern: um[1],
          scriptPath: argsPart[0].trim().replace(/^"|"$/g, ''),
          requiresBody: /requires_body\s*=\s*true/.test(withPart),
          argument: argsPart.slice(1).join(',').trim().replace(/^\{|\}$/g, ''),
          cronexp: '', timeout: toM ? toM[1] : '60', enableArg: enableM ? enableM[1] : ''
        });
        return;
      }
      var cron = line.match(/^cron\s+"([^"]+)"\s+then\s+script\(([^)]*)\)(?:\s+with\s+(.+))?$/);
      if (cron) {
        idx++;
        var ctag = (cron[3] || '').match(/tag\s*=\s*"?([^",]+)"?/);
        push(model.scripts,{
          name: ctag ? ctag[1].trim() : 'conv' + idx, kind: 'cron', pattern: '',
          scriptPath: cron[2].split(',')[0].trim().replace(/^"|"$/g, ''),
          requiresBody: false, argument: cron[2].split(',').slice(1).join(',').trim().replace(/^\{|\}$/g, ''),
          cronexp: cron[1], timeout: '60', enableArg: ''
        });
        return;
      }
      var evt = line.match(/^(network-changed|generic)\s+then\s+script\(([^)]*)\)(?:\s+with\s+(.+))?$/);
      if (evt) {
        idx++;
        var etag = (evt[3] || '').match(/tag\s*=\s*"?([^",]+)"?/);
        push(model.scripts,{
          name: etag ? etag[1].trim() : 'conv' + idx, kind: evt[1], pattern: '',
          scriptPath: evt[2].split(',')[0].trim().replace(/^"|"$/g, ''),
          requiresBody: false, argument: evt[2].split(',').slice(1).join(',').trim().replace(/^\{|\}$/g, ''),
          cronexp: '', timeout: '60', enableArg: ''
        });
        return;
      }
      var oldCron = line.match(/^cron\s+"([^"]+)"\s+(.+)$/);
      if (oldCron && /script-path=/.test(oldCron[2])) {
        var ckv = {};
        oldCron[2].split(/,\s*(?=[\w-]+\s*=)/).forEach(function (pp) {
          var ii = pp.indexOf('='); if (ii > 0) ckv[pp.slice(0, ii).trim()] = pp.slice(ii + 1).trim();
        });
        idx++;
        push(model.scripts,{
          name: ckv.tag || 'conv' + idx, kind: 'cron', pattern: '',
          scriptPath: ckv['script-path'] || '', requiresBody: false,
          argument: ckv.argument || '', cronexp: oldCron[1], timeout: '60', enableArg: ''
        });
        return;
      }
      var oldS = line.match(/^http-(request|response)\s+(\S+)\s+(.+)$/);
      if (oldS) {
        var kv = {};
        oldS[3].split(/,\s*(?=[\w-]+\s*=)/).forEach(function (p) {
          var i = p.indexOf('='); if (i > 0) kv[p.slice(0, i).trim()] = p.slice(i + 1).trim();
        });
        idx++;
        push(model.scripts,{
          name: kv.tag || 'conv' + idx, kind: 'http-' + oldS[1], pattern: oldS[2],
          scriptPath: kv['script-path'] || '', requiresBody: kv['requires-body'] === 'true',
          argument: kv.argument || '', cronexp: '', timeout: '60', enableArg: ''
        });
        return;
      }
      warn('Script 未识别: ' + line);
    });
    trS.flush();
    var trHost = commentTracker(model);
    (sec['Host'] || []).forEach(function (l) {
      if (trHost.feed(l) || !l.trim()) return;
      pushTracked(model.hosts, trHost, l.trim());
    });
    trHost.flush();
    parseMitmLines(sec['Mitm'] || sec['MITM'], model);
    model.sourceFormat = 'loon';
    return model;
  }

  // ---------- QX rewrite 解析 ----------
  function parseQx(text) {
    var model = emptyModel();
    var idx = 0;
    var lines = String(text).split(/\r?\n/);
    // QX 脚本常把 [rewrite_local]/[mitm] 写在文件头 /* */ 注释里, 后面跟 JS 本体:
    // 有段标记时只处理段内行, 段外 (注释说明/JS 代码) 直接忽略不警告;
    // 无段标记的纯 rewrite 文件仍逐行解析 (含 hostname 行与未识别警告)。
    var sectionRe = /^(?:\/\/\s*)?\[(rewrite_local|rewrite_remote|mitm|filter_local|filter_remote|task_local)\]\s*(?:\/\/.*)?$/i;
    var hasSections = lines.some(function (l) { return sectionRe.test(l.trim()); });
    var section = hasSections ? null : 'rewrite_local';
    var pending = [], seenItem = false;
    lines.forEach(function (raw) {
      var line = raw.trim();
      if (!line) return;
      var sm = line.match(sectionRe);
      if (sm) { section = sm[1].toLowerCase(); return; }
      if (/^\[[^\]]+\]\s*(?:\/\/.*)?$/.test(line)) { // 未知段: 段内内容不归我们管
        if (hasSections) section = null;
        return;
      }
      if (/^\/\*+$/.test(line) || /^\*+$/.test(line)) return; // 注释块装饰行
      if (line === '*/') { // 文件头注释结束, 之后是 JS 本体, 直到再出现已知段标记
        if (hasSections) section = null;
        return;
      }
      if (hasSections && !section) return;
      if (isCommentOrEmpty(line)) {
        var nm = line.match(/^#\s*(?:name|名称)\s*[:：]\s*(.+)$/i);
        if (nm && !model.meta.name) { model.meta.name = nm[1].trim(); return; }
        var ct = commentText(line);
        if (ct) {
          // 首个条目前的注释 (文件头说明) 进 headerComments, 之后挂到下一个条目
          if (!seenItem) model.headerComments.push(ct); else pending.push(ct);
        }
        return;
      }
      seenItem = true;
      var cm = pending; pending = [];
      function push(arr, item) { item.comment = cm; arr.push(item); }
      function warn(msg) {
        if (cm.length) model.orphanComments.push.apply(model.orphanComments, cm);
        model.warnings.push(msg);
      }
      var hm = line.match(/^hostname\s*=\s*(.+)$/i);
      if (hm) {
        model.mitmComments.push.apply(model.mitmComments, cm);
        hm[1].split(',').forEach(function (h) {
          h = h.trim().replace(/\*\/$/, '').trim();
          if (h && model.mitm.indexOf(h) < 0) model.mitm.push(h);
        });
        return;
      }
      // filter 行: host-suffix, example.com, proxy
      var fm = line.match(/^(host|host-suffix|host-keyword|host-wildcard|ip-cidr|ip6-cidr|geoip|ip-asn|user-agent|final)\s*,\s*(.*)$/i);
      if (fm && !/\surl\s/.test(line)) {
        var parts = fm[2].split(',').map(function (s) { return s.trim(); });
        var tmap = { 'host': 'DOMAIN', 'host-suffix': 'DOMAIN-SUFFIX', 'host-keyword': 'DOMAIN-KEYWORD',
          'host-wildcard': 'DOMAIN-WILDCARD', 'ip-cidr': 'IP-CIDR', 'ip6-cidr': 'IP-CIDR6',
          'geoip': 'GEOIP', 'ip-asn': 'IP-ASN', 'user-agent': 'USER-AGENT', 'final': 'FINAL' };
        var t = tmap[fm[1].toLowerCase()];
        push(model.rules,{ type: t, value: t === 'FINAL' ? '' : (parts[0] || ''),
          policy: (t === 'FINAL' ? parts[0] : parts[1]) || '', extra: [] });
        return;
      }
      // task_local: cron "<expr>" <url>, tag=x / event-network <url>, tag=x / event-interaction <url>, tag=x
      var tk = line.match(/^(event-network|event-interaction)\s+(\S+?)(?:\s*,\s*(.*))?$/) ||
        line.match(/^((?:[\d*/,-]+\s+){4}[\d*/,-]+)\s+(\S+?)(?:\s*,\s*(.*))?$/);
      if (tk && !/\surl\s/.test(line)) {
        idx++;
        var ttag = (tk[3] || '').match(/tag\s*=\s*([^,]+)/);
        var tpath = tk[2].split('#');
        push(model.scripts,{
          name: ttag ? ttag[1].trim() : 'qx' + idx,
          kind: tk[1] === 'event-network' ? 'network-changed'
            : tk[1] === 'event-interaction' ? 'generic' : 'cron',
          pattern: '', scriptPath: tpath[0], requiresBody: false,
          argument: tpath.slice(1).join('#'),
          cronexp: /event/.test(tk[1]) ? '' : tk[1], timeout: '60', enableArg: ''
        });
        return;
      }
      var m = line.match(/^(\S+)\s+url\s+(.+)$/);
      if (!m) { warn('QX 行未识别: ' + line); return; }
      var pattern = m[1], rest = m[2].trim();
      var rj = rest.match(/^reject(-200|-img|-dict|-array)?$/);
      if (rj) { push(model.urlRewrite,{ pattern: pattern, replacement: '-', code: 'reject' + (rj[1] || '') }); return; }
      var rd = rest.match(/^(302|307)\s+(\S+)$/);
      if (rd) { push(model.urlRewrite,{ pattern: pattern, replacement: rd[2], code: rd[1] }); return; }
      var hb = rest.match(/^(request|response)-body\s+(\S+)\s+(?:request|response)-body\s+(.+)$/);
      if (hb) { push(model.bodyRewrite,{ kind: hb[1], pattern: pattern, jq: '', find: hb[2], replace: hb[3] }); return; }
      var hh = rest.match(/^(request|response)-header\s+(\S+)\s+(?:request|response)-header\s+(.+)$/);
      if (hh) {
        var hp = hh[2].split(':');
        push(model.headerRewrite,{ kind: hh[1], pattern: pattern, action: 'header-replace',
          header: hp[0], value: hh[3] });
        return;
      }
      var sc = rest.match(/^script-(request-header|request-body|response-header|response-body|echo-response)\s+(\S+)$/);
      if (sc) {
        idx++;
        var sp = sc[2].split('#');
        push(model.scripts,{
          name: 'qx' + idx,
          kind: sc[1].indexOf('response') === 0 ? 'http-response' : 'http-request',
          pattern: pattern, scriptPath: sp[0], requiresBody: /body/.test(sc[1]),
          argument: sp.slice(1).join('#'), cronexp: '', timeout: '60', enableArg: '',
          echo: sc[1] === 'echo-response'
        });
        return;
      }
      warn('QX 动作未支持: ' + rest);
    });
    if (pending.length) model.orphanComments.push.apply(model.orphanComments, pending);
    model.sourceFormat = 'qx';
    return model;
  }


  // ---------- Pipe (.pmod) 解析 ----------
  // meta/layer 为声明式对象, 用括号配平提取后宽松 JSON 解析 (不 eval);
  // handlers 为代码, 无法转译, 以警告列出
  function extractExportObject(text, name) {
    var re = new RegExp('export\\s+const\\s+' + name + '\\s*=\\s*\\{');
    var m = re.exec(text);
    if (!m) return null;
    var start = m.index + m[0].length - 1, depth = 0, quote = null;
    for (var i = start; i < text.length; i++) {
      var ch = text[i];
      if (quote) {
        if (ch === '\\') i++;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
      if (ch === '{') depth++;
      if (ch === '}') { depth--; if (depth === 0) return text.slice(start, i + 1); }
    }
    return null;
  }
  function parseJsObject(src) {
    if (!src) return null;
    try { return JSON.parse(src); } catch (e) {}
    var s = src
      .replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')
      .replace(/,\s*([}\]])/g, '$1');
    try { return JSON.parse(s); } catch (e) { return null; }
  }
  function parsePipe(text) {
    var model = emptyModel();
    var meta = parseJsObject(extractExportObject(text, 'meta')) || {};
    var layer = parseJsObject(extractExportObject(text, 'layer')) || {};
    model.meta.name = meta.name || '';
    model.meta.desc = meta.desc || '';
    (meta.settings || []).forEach(function (s) {
      if (!s || !s.key) return;
      var kind = s.type === 'switch' ? 'switch' : s.type === 'select' ? 'select' : 'input';
      model.args.push({ name: s.key, kind: kind,
        default: s.default === undefined ? '' : String(s.default),
        options: s.options || [] });
    });
    function cm(obj) { return obj && obj.note ? ['# ' + obj.note] : []; }
    (layer.rules || []).forEach(function (entry) {
      var line = typeof entry === 'string' ? entry : entry.rule;
      if (!line) return;
      if (/^#/.test(line.trim())) { model.orphanComments.push(line.trim()); return; }
      var r = parseRuleLine(toInternal(line.trim()));
      if (r) {
        r.comment = cm(entry);
        if (entry.when) r.enableArg = entry.when;
        model.rules.push(r);
      } else model.warnings.push('Pipe Rule 未识别: ' + line);
    });
    var http = layer.http || {};
    (http.url_rewrite || []).forEach(function (u) {
      if (u.type === 'reject') {
        model.urlRewrite.push({ pattern: u.pattern, replacement: '-', code: 'reject',
          enableArg: u.when || '', comment: cm(u) });
      } else {
        model.urlRewrite.push({ pattern: u.pattern, replacement: toInternal(u.replacement || ''),
          code: u.type || '302', enableArg: u.when || '', comment: cm(u) });
      }
    });
    (http.header_rewrite || []).forEach(function (h) {
      var action = h.action === 'del' ? 'header-del' : h.action === 'add' ? 'header-add' : 'header-replace';
      model.headerRewrite.push({ kind: h.phase || 'request', pattern: h.pattern, action: action,
        header: h.name, value: toInternal(h.value || ''), enableArg: h.when || '', comment: cm(h) });
    });
    (http.body_rewrite || []).forEach(function (b) {
      if (b.jq) {
        model.bodyRewrite.push({ kind: b.phase || 'response', pattern: b.pattern,
          jq: toInternal(b.jq), find: '', replace: '', enableArg: b.when || '', comment: cm(b) });
      } else if (b.replace && b.replace.length) {
        b.replace.forEach(function (pair) {
          model.bodyRewrite.push({ kind: b.phase || 'response', pattern: b.pattern, jq: '',
            find: pair[0], replace: toInternal(pair[1] || ''), enableArg: b.when || '', comment: cm(b) });
        });
      } else model.warnings.push('Pipe body_rewrite 未支持: ' + b.pattern);
    });
    (http.map_local || []).forEach(function (ml) {
      model.jsonOps.push({ kind: 'response', pattern: ml.pattern, op: 'mock',
        mockType: 'text', body: ml.body_base64 || ml.body || '', status: ml.status || 200,
        base64: !!ml.body_base64,
        headers: (ml.headers || []).map(function (p) { return { name: p[0], value: p[1] }; }),
        path: '', value: '', expr: '',
        rawArgs: '"text", `' + (ml.body || '') + '`, ' + (ml.status || 200),
        enableArg: ml.when || '', comment: cm(ml) });
    });
    (layer.decrypt || meta.mitm || []).forEach(function (h) {
      if (typeof h === 'string' && model.mitm.indexOf(h) < 0) model.mitm.push(h);
    });
    if (layer.dns && layer.dns.hosts) {
      layer.dns.hosts.forEach(function (h) {
        if (h && h.name && h.address) model.hosts.push(h.name + ' = ' + h.address);
      });
    }
    if (/export\s+const\s+handlers/.test(text) || /export\s+function\s+configure/.test(text)) {
      model.warnings.push('Pipe handlers/configure 为代码, 无法转译, 已省略');
    }
    model.sourceFormat = 'pipe';
    return model;
  }

  function parseModule(text, source, filename) {
    var fmt = source && source !== 'auto' ? source : detectFormat(text, filename);
    if (fmt === 'loon') return parseLoon(text);
    if (fmt === 'qx') return parseQx(text);
    if (fmt === 'pipe') return parsePipe(text);
    return parseSurgeLike(text, fmt); // surge / shadowrocket
  }

  // ---------- 生成: Surge / Shadowrocket ----------
  function emitSurgeLike(model, target) {
    var warnings = model.warnings.slice();
    var defaults = argDefaultsMap(model);
    var out = [];
    var label = target === 'surge' ? 'Surge' : 'Shadowrocket';
    out.push('#!name=' + (model.meta.name || 'Converted Module'));
    if (model.meta.desc) out.push('#!desc=' + model.meta.desc);
    else out.push('#!desc=由 Converter 本地转译');
    if (model.meta.author) out.push('#!author=' + model.meta.author);
    if (model.meta.icon) out.push('#!icon=' + model.meta.icon);
    if (model.meta.category) out.push('#!category=' + model.meta.category);
    // Loon 的 PROXY 占位 -> proxy_policy 参数
    var args = model.args.slice();
    var hasProxy = model.rules.some(function (r) { return r.policy === 'PROXY'; });
    if (hasProxy && !defaults.proxy_policy) args.unshift({ name: 'proxy_policy', kind: 'input', default: 'REJECT', options: [] });
    if (args.length) {
      out.push('#!arguments=' + args.map(function (a) {
        if (String(a.default).indexOf(',') >= 0) warnings.push('参数 ' + a.name + ' 默认值含逗号, Surge #!arguments 无法表达');
        return a.name + ':' + a.default;
      }).join(','));
      var descLines = args.filter(function (a) { return a.kind === 'select' && a.options.length > 1; })
        .map(function (a) { return a.name + ':\\n可选 ' + a.options.join(', '); });
      if (descLines.length) out.push('#!arguments-desc=' + descLines.join('\\n'));
    }
    out.push.apply(out, model.headerComments);
    out.push('');
    function sub(s) { return fromInternal(s, target, defaults, warnings); }
    if (model.general.length) {
      out.push('[General]');
      model.general.forEach(function (l) { out.push(commentText(l) ? l : sub(l)); });
      out.push('');
    }
    if (model.rules.length) {
      out.push('[Rule]');
      model.rules.forEach(function (r) {
        var policy = r.policy === 'PROXY' ? '{{{proxy_policy}}}' : sub(r.policy);
        pushCommented(out, r, ruleLineWithPolicy(r, policy));
      });
      out.push('');
    }
    if (model.urlRewrite.length) {
      out.push('[URL Rewrite]');
      model.urlRewrite.forEach(function (u) {
        pushCommented(out, u, u.pattern + ' ' + sub(u.replacement) + ' ' + u.code);
      });
      out.push('');
    }
    if (model.headerRewrite.length) {
      out.push('[Header Rewrite]');
      model.headerRewrite.forEach(function (h) {
        pushCommented(out, h, 'http-' + h.kind + ' ' + h.pattern + ' ' + h.action + ' ' + h.header +
          (h.value ? ' ' + sub(h.value) : ''));
      });
      out.push('');
    }
    // jsonOps / bodyRewrite
    var bodyLines = [], scripts = model.scripts.slice(), sIdx = 0;
    model.bodyRewrite.forEach(function (b) {
      if (b.jq) pushCommented(bodyLines, b, 'http-' + b.kind + '-jq ' + b.pattern + ' ' + sub(b.jq));
      else pushCommented(bodyLines, b, 'http-' + b.kind + ' ' + b.pattern + ' ' + b.find + ' ' + sub(b.replace));
    });
    var mapLocalLines = [];
    function helperScript(op, helperOp, expr, requiresBody) {
      sIdx++;
      scripts.push({ name: 'conv-json' + sIdx, kind: 'http-' + op.kind, pattern: op.pattern,
        scriptPath: JSON_HELPER, requiresBody: requiresBody !== false, timeout: '60',
        enableArg: op.enableArg || '', comment: op.comment || [],
        argument: JSON.stringify(helperOp === 'url_replace' ? { op: helperOp, expr: expr, pattern: op.pattern } : { op: helperOp, expr: expr }), cronexp: '' });
    }
    model.jsonOps.forEach(function (op) {
      if (op.op === 'mock' || op.op === 'mock_file') {
        if (!op.enableArg && (target === 'surge' || target === 'shadowrocket')) {
          // Map Local 原生表达: text/base64/file(URL) + status-code + header
          var hdrs = [];
          if (op.mockType === 'json') hdrs.push('Content-Type:application/json');
          (op.headers || []).forEach(function (h) { hdrs.push(h.name + ':' + h.value); });
          var esc = function (s) { return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"'); };
          pushCommented(mapLocalLines, op, op.pattern +
            ' data-type=' + (op.op === 'mock_file' ? 'file' : op.base64 ? 'base64' : 'text') +
            ' data="' + esc(op.body) + '" status-code=' + (op.status || 200) +
            (hdrs.length ? ' header="' + esc(hdrs.join('|')) + '"' : ''));
        } else {
          helperScript(op, op.op, '(' + (op.rawArgs || '') + ')');
        }
        return;
      }
      if (op.op === 'jq_file' || op.op === 'url_replace') {
        helperScript(op, op.op, '(' + (op.rawArgs || '') + ')', op.op === 'jq_file');
        return;
      }
      var paths = op.paths && op.paths.length ? op.paths : [op.path];
      var expr = op.op === 'replace'
        ? paths.map(function (p, i) { return pathToJq(p) + ' = ' + ((op.values || [])[i] !== undefined ? op.values[i] : op.value); }).join(' | ')
        : op.op === 'delete' ? 'del(' + paths.map(pathToJq).join(', ') + ')'
        : op.expr;
      if (!op.enableArg) {
        pushCommented(bodyLines, op, 'http-' + op.kind + '-jq ' + op.pattern + ' ' + sub(expr));
      } else if (op.op === 'replace' || op.op === 'delete') {
        helperScript(op, 'json_' + op.op, '(' + (op.rawArgs || '') + ')');
      } else {
        helperScript(op, 'jq', '(`' + expr + '`)');
      }
    });
    if (bodyLines.length) { out.push('[Body Rewrite]'); out.push.apply(out, bodyLines); out.push(''); }
    if (model.mapLocal.length || mapLocalLines.length) {
      if (target === 'surge' || target === 'shadowrocket') {
        out.push('[Map Local]');
        out.push.apply(out, model.mapLocal);
        out.push.apply(out, mapLocalLines);
        out.push('');
      } else if (model.mapLocal.length) {
        model.mapLocal.forEach(function (l) { if (commentText(l)) model.orphanComments.push(l); });
        mapLocalLines.forEach(function (l) { if (commentText(l)) model.orphanComments.push(l); });
        warnings.push('Map Local 在 ' + label + ' 无对应写法, 已省略 ' + model.mapLocal.length + ' 条');
      }
    }
    if (scripts.length) {
      out.push('[Script]');
      scripts.forEach(function (s) {
        if (s.comment) out.push.apply(out, s.comment);
        var argument = s.argument || '';
        if (s.enableArg && argument[0] === '{') {
          // 配套脚本读 JSON argument: 开关以字符串注入, 模板替换后为 "true"/"false"
          argument = argument.replace(/^\{/, '{"enable":"${' + s.enableArg + '}",');
        } else if (s.enableArg) {
          argument = 'enable=${' + s.enableArg + '}' + (argument ? '&' + argument : '');
        }
        if (s.kind === 'cron') {
          out.push(s.name + ' = type=cron, cronexp="' + s.cronexp + '", timeout=' + (s.timeout || 60) +
            ', script-path=' + s.scriptPath + (argument ? ', argument=' + sub(argument) : ''));
        } else if (s.kind === 'network-changed' || s.kind === 'generic') {
          out.push(s.name + ' = type=' + (s.kind === 'generic' ? 'generic' : 'event, event-name=network-changed') +
            ', timeout=' + (s.timeout || 60) +
            ', script-path=' + s.scriptPath + (argument ? ', argument=' + sub(argument) : ''));
        } else {
          out.push(s.name + ' = type=' + s.kind + ', pattern=' + s.pattern +
            (s.requiresBody ? ', requires-body=true' : '') + ', timeout=' + (s.timeout || 60) +
            ', script-path=' + s.scriptPath + (argument ? ', argument=' + sub(argument) : ''));
        }
      });
      out.push('');
    }
    if (model.panel.length) {
      if (target === 'surge') { out.push('[Panel]'); out.push.apply(out, model.panel); out.push(''); }
      else {
        model.panel.forEach(function (l) { if (commentText(l)) model.orphanComments.push(l); });
        warnings.push('Panel 仅 Surge 支持, 已省略');
      }
    }
    if (model.hosts.length) { out.push('[Host]'); out.push.apply(out, model.hosts); out.push(''); }
    if (model.mitm.length) {
      out.push('[MITM]');
      out.push.apply(out, model.mitmComments);
      out.push('hostname = %APPEND% ' + model.mitm.join(', '));
      out.push('');
    } else if (model.mitmComments.length) {
      model.orphanComments.push.apply(model.orphanComments, model.mitmComments);
    }
    out.push.apply(out, model.orphanComments);
    return finish(out, warnings);
  }

  // ---------- 生成: Loon ----------
  function emitLoon(model) {
    var warnings = model.warnings.slice();
    var out = [];
    out.push('#!name=' + (model.meta.name || 'Converted Module'));
    out.push('#!desc=' + (model.meta.desc || '由 Converter 本地转译'));
    if (model.meta.author) out.push('#!author=' + model.meta.author);
    if (model.meta.icon) out.push('#!icon=' + model.meta.icon);
    if (model.meta.category) out.push('#!category=' + model.meta.category);
    out.push.apply(out, model.headerComments);
    out.push('');
    if (model.args.length) {
      out.push('[Argument]');
      model.args.forEach(function (a) {
        if (a.comment) out.push.apply(out, a.comment);
        if (a.kind === 'switch') out.push(a.name + ' = switch,' + (a.default || 'true') + ',tag=' + a.name);
        else if (a.kind === 'select' && a.options.length) out.push(a.name + ' = select,' + a.options.join(',') + ',tag=' + a.name);
        else out.push(a.name + ' = input,"' + (a.default || '') + '",tag=' + a.name);
      });
      out.push('');
    }
    if (model.general.length) {
      var genLines = model.general.filter(function (l) { return !/^force-http-engine-hosts/.test(l); });
      if (genLines.length !== model.general.length) {
        // 被省略行前的注释转 orphan, 不跟着丢
        model.general.forEach(function (l, i) {
          if (/^force-http-engine-hosts/.test(l) && i > 0 && commentText(model.general[i - 1])) {
            model.orphanComments.push(model.general[i - 1]);
            genLines = genLines.filter(function (x) { return x !== model.general[i - 1]; });
          }
        });
        warnings.push('force-http-engine-hosts 为 Surge/SR 专用, Loon 已省略');
      }
      if (genLines.length) { out.push('[General]'); out.push.apply(out, genLines); out.push(''); }
    }
    if (model.rules.length) {
      out.push('[Rule]');
      var coerced = 0;
      model.rules.forEach(function (r) {
        var policy = r.policy;
        if (policy === '${proxy_policy}') policy = 'PROXY';
        var lp = loonPolicy(policy);
        if (!lp) { lp = 'PROXY'; coerced++; }
        pushCommented(out, r, ruleLineWithPolicy(r, lp));
      });
      if (coerced) warnings.push('Loon 插件规则策略只能 DIRECT/REJECT/PROXY, ' + coerced + ' 条已改为 PROXY');
      out.push('');
    }
    var rewrite = [];
    model.urlRewrite.forEach(function (u) {
      if ((u.code === '302' || u.code === '307') && /\$\d/.test(u.replacement)) {
        pushCommented(rewrite, u, 'request if ${url} ~= /' + u.pattern + '/ then redirect(' + u.code +
          ', "' + dollarToUrlMatch(u.replacement) + '")');
      } else {
        pushCommented(rewrite, u, u.pattern + ' ' + u.replacement + ' ' + u.code);
      }
    });
    model.jsonOps.forEach(function (op) {
      var cond = (op.enableArg ? '${' + op.enableArg + '} == true && ' : '') +
        '${url} ~= /' + op.pattern + '/';
      var action;
      if (op.op === 'mock' || op.op === 'mock_file' || op.op === 'jq_file' || op.op === 'url_replace') {
        var fn = { mock: 'response.body.mock', mock_file: 'response.body.mock_file',
          jq_file: 'response.json.jq_file', url_replace: 'url.replace' }[op.op];
        action = fn + '(' + (op.rawArgs || '') + ')';
        (op.headers || []).forEach(function (h) {
          action += ' | response.header.set("' + h.name + '", "' + h.value + '")';
        });
      } else if (op.op === 'replace' || op.op === 'delete') {
        action = op.kind + '.json.' + op.op + '(' + (op.rawArgs ||
          ('"' + op.path + '"' + (op.op === 'replace' ? ', ' + op.value : ''))) + ')';
      } else {
        action = op.kind + '.json.jq(`' + op.expr + '`)';
      }
      pushCommented(rewrite, op, op.kind + ' if ' + cond + ' then ' + action);
    });
    model.bodyRewrite.forEach(function (b) {
      if (b.jq) {
        pushCommented(rewrite, b, b.kind + ' if ${url} ~= /' + b.pattern + '/ then ' + b.kind + '.json.jq(`' + b.jq + '`)');
      } else {
        pushCommented(rewrite, b, b.kind + ' if ${url} ~= /' + b.pattern + '/ then ' + b.kind + '.body.replace(/' +
          b.find + '/, "' + String(b.replace).replace(/"/g, '\\"') + '")');
      }
    });
    model.headerRewrite.forEach(function (h) {
      var fn = h.action === 'header-del' ? 'delete' : h.action === 'header-add' ? 'add' : 'set';
      pushCommented(rewrite, h, h.kind + ' if ${url} ~= /' + h.pattern + '/ then ' + h.kind +
        '.header.' + fn + '("' + h.header + '"' +
        (fn === 'delete' ? '' : ', "' + String(h.value).replace(/"/g, '\\"') + '"') + ')');
    });
    if (rewrite.length) { out.push('[Rewrite]'); out.push.apply(out, rewrite); out.push(''); }
    if (model.scripts.length) {
      out.push('[Script]');
      model.scripts.forEach(function (s) {
        if (s.comment) out.push.apply(out, s.comment);
        if (s.kind === 'cron') {
          out.push('cron "' + s.cronexp + '" then script("' + s.scriptPath + '"' +
            (s.argument ? ',{' + s.argument + '}' : '') + ') with tag=' + s.name);
          return;
        }
        if (s.kind === 'network-changed' || s.kind === 'generic') {
          out.push(s.kind + ' then script("' + s.scriptPath + '"' +
            (s.argument ? ',{' + s.argument + '}' : '') + ') with tag=' + s.name);
          return;
        }
        var kind = s.kind === 'http-response' ? 'response' : 'request';
        var cond = (s.enableArg ? '${' + s.enableArg + '} == true && ' : '') +
          '${url} ~= /' + s.pattern + '/';
        out.push(kind + ' if ' + cond + ' then script("' + s.scriptPath + '"' +
          (s.argument ? ',{' + s.argument + '}' : '') + ') with ' +
          (s.requiresBody ? 'requires_body=true, ' : '') + 'tag=' + s.name);
      });
      out.push('');
    }
    if (model.hosts.length) { out.push('[Host]'); out.push.apply(out, model.hosts); out.push(''); }
    if (model.mapLocal.length) {
      model.mapLocal.forEach(function (l) { if (commentText(l)) model.orphanComments.push(l); });
      warnings.push('Map Local 在 Loon 无对应写法, 已省略 ' + model.mapLocal.length + ' 条');
    }
    if (model.panel.length) {
      model.panel.forEach(function (l) { if (commentText(l)) model.orphanComments.push(l); });
      warnings.push('Panel 仅 Surge 支持, 已省略');
    }
    if (model.mitm.length) {
      out.push('[Mitm]');
      out.push.apply(out, model.mitmComments);
      out.push('hostname = ' + model.mitm.join(', '));
      out.push('');
    } else if (model.mitmComments.length) {
      model.orphanComments.push.apply(model.orphanComments, model.mitmComments);
    }
    out.push.apply(out, model.orphanComments);
    return finish(out, warnings);
  }

  // ---------- 生成: Quantumult X ----------
  function escRe(str) { return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  // 复合 AND(纯域名条件) + REJECT -> QX rewrite 正则; 不满足返回 null
  function andToQxRewrite(r) {
    if (!/^REJECT/i.test(r.policy) || /\bOR\b|\bNOT\b/.test(r.value)) return null;
    var conds = [], m, re = /\((DOMAIN|DOMAIN-SUFFIX|DOMAIN-KEYWORD),([^)]+)\)/g;
    while ((m = re.exec(r.value))) conds.push({ type: m[1], value: m[2].trim() });
    if (!conds.length) return null;
    var rest = r.value.replace(re, '').replace(/[(),\s]/g, '');
    if (rest) return null;
    var domain = conds.filter(function (c) { return c.type === 'DOMAIN'; })[0];
    var suffix = conds.filter(function (c) { return c.type === 'DOMAIN-SUFFIX'; })[0];
    var keywords = conds.filter(function (c) { return c.type === 'DOMAIN-KEYWORD'; });
    var host;
    if (domain) {
      host = escRe(domain.value);
      // 其余条件须被该域名静态满足, 否则放弃
      var okAll = conds.every(function (c) {
        return c.type === 'DOMAIN' ? c.value === domain.value
          : c.type === 'DOMAIN-SUFFIX' ? (domain.value === c.value || domain.value.slice(-c.value.length - 1) === '.' + c.value)
          : domain.value.indexOf(c.value) >= 0;
      });
      if (!okAll) return null;
    } else {
      host = '[^/]*' + (suffix ? '\\.' + escRe(suffix.value) : '');
    }
    var look = keywords.map(function (c) { return '(?=[^/]*' + escRe(c.value) + ')'; }).join('');
    return '^https?:\\/\\/' + look + host + '(?::\\d+)?\\/';
  }
  function emitQx(model) {
    var warnings = model.warnings.slice();
    var defaults = argDefaultsMap(model);
    function sub(str) { return fromInternal(str, 'qx', defaults, warnings); }
    var out = [], extraRewrite = [], taskLines = [];
    out.push('# ' + (model.meta.name || 'Converted Rewrite'));
    if (model.meta.category) out.push('# 分类: ' + model.meta.category);
    if (model.meta.desc) out.push('# ' + model.meta.desc);
    out.push('# 由 Converter 本地转译');
    out.push.apply(out, model.headerComments);
    if (model.mitm.length) {
      out.push.apply(out, model.mitmComments);
      out.push('hostname = ' + model.mitm.join(', '));
    } else if (model.mitmComments.length) {
      model.orphanComments.push.apply(model.orphanComments, model.mitmComments);
    }
    out.push('');
    dropComments(model.args, model);
    model.general.forEach(function (l) {
      if (/^force-http-engine-hosts/.test(l)) warnings.push('force-http-engine-hosts 为 Surge/SR 专用, QX 已省略');
      else if (commentText(l)) model.orphanComments.push(l);
    });
    if (model.rules.length) {
      out.push('[filter_local]');
      var qm = { 'DOMAIN': 'host', 'DOMAIN-SUFFIX': 'host-suffix', 'DOMAIN-KEYWORD': 'host-keyword',
        'DOMAIN-WILDCARD': 'host-wildcard', 'IP-CIDR': 'ip-cidr', 'IP-CIDR6': 'ip6-cidr',
        'GEOIP': 'geoip', 'IP-ASN': 'ip-asn', 'USER-AGENT': 'user-agent', 'FINAL': 'final' };
      model.rules.forEach(function (r) {
        var policy = r.policy === 'PROXY' || r.policy === '${proxy_policy}' ? 'proxy'
          : /^REJECT/i.test(r.policy) ? 'reject' : sub(r.policy).toLowerCase();
        if (qm[r.type]) {
          pushCommented(out, r, qm[r.type] + (r.value ? ', ' + r.value : '') + ', ' + policy +
            (r.extra.indexOf('no-resolve') >= 0 ? ', no-resolve' : ''));
        } else if ((r.type === 'URL-REGEX' || r.type === 'DOMAIN-REGEX') && policy === 'reject') {
          // QX 无 URL-REGEX filter, REJECT 类转 rewrite reject (需 MITM 命中该域名)
          pushCommented(extraRewrite, r, r.value.replace(/\\\//g, '/') + ' url reject');
        } else if (r.type === 'AND') {
          var pat = andToQxRewrite(r);
          if (pat) pushCommented(extraRewrite, r, pat + ' url reject');
          else { dropComments([r], model); warnings.push('QX filter 不支持复合规则 AND: ' + r.raw); }
        } else if (r.type === 'OR') {
          // OR 各分支为单域名条件且 REJECT 时拆成多条 rewrite
          var branches = [], bm, bre = /\((DOMAIN|DOMAIN-SUFFIX|DOMAIN-KEYWORD),([^)]+)\)/g;
          while ((bm = bre.exec(r.value))) branches.push({ type: bm[1], value: bm[2].trim() });
          var brest = r.value.replace(bre, '').replace(/[(),\s]/g, '');
          if (policy === 'reject' && branches.length && !brest) {
            if (r.comment) extraRewrite.push.apply(extraRewrite, r.comment);
            branches.forEach(function (b) {
              var host = b.type === 'DOMAIN' ? escRe(b.value)
                : b.type === 'DOMAIN-SUFFIX' ? '[^/]*\\.' + escRe(b.value)
                : '[^/]*' + escRe(b.value) + '[^/]*';
              extraRewrite.push('^https?:\\/\\/' + host + '(?::\\d+)?\\/ url reject');
            });
          } else { dropComments([r], model); warnings.push('QX filter 不支持复合规则 OR: ' + r.raw); }
        } else {
          dropComments([r], model);
          warnings.push('QX filter 不支持规则类型 ' + r.type + ': ' + (r.raw || r.value));
        }
      });
      out.push('');
    }
    var rewriteLines = extraRewrite.slice();
    model.urlRewrite.forEach(function (u) {
      if (/^reject/.test(u.code)) pushCommented(rewriteLines, u, u.pattern + ' url ' + u.code);
      else pushCommented(rewriteLines, u, u.pattern + ' url ' + u.code + ' ' + sub(u.replacement));
    });
    // JSON 操作 / jq / mock / url_replace -> 配套脚本 (参数走 URL #hash)
    var gatedWarned = false;
    function helperLine(pattern, action, cfg, enableArg, item) {
      if (enableArg && !gatedWarned) {
        gatedWarned = true;
        warnings.push('QX 无开关参数, 带开关的操作/脚本将常开');
      }
      pushCommented(rewriteLines, item, pattern + ' url ' + action + ' ' + QX_HELPER +
        '#' + encodeURIComponent(JSON.stringify(cfg)));
    }
    model.bodyRewrite.forEach(function (b) {
      if (b.jq) {
        helperLine(b.pattern, 'script-' + b.kind + '-body', { op: 'jq', expr: '(`' + b.jq + '`)' }, '', b);
        return;
      }
      pushCommented(rewriteLines, b, b.pattern + ' url ' + b.kind + '-body ' + b.find + ' ' + b.kind + '-body ' + sub(b.replace));
    });
    model.headerRewrite.forEach(function (h) {
      if (h.action === 'header-replace') {
        pushCommented(rewriteLines, h, h.pattern + ' url ' + h.kind + '-header ' + h.header + ' ' + h.kind + '-header ' + sub(h.value));
      } else {
        helperLine(h.pattern, 'script-' + h.kind + '-header',
          { op: h.action === 'header-del' ? 'header_del' : 'header_add', kind: h.kind, header: h.header, value: sub(h.value) }, '', h);
      }
    });
    model.jsonOps.forEach(function (op) {
      var cfg, action;
      if (op.op === 'mock' || op.op === 'mock_file') {
        action = 'script-echo-response';
        cfg = { op: op.op, expr: '(' + (op.rawArgs || '') + ')', headers: op.headers || [] };
      } else if (op.op === 'url_replace') {
        action = 'script-request-header';
        cfg = { op: 'url_replace', expr: '(' + (op.rawArgs || '') + ')', pattern: op.pattern };
      } else if (op.op === 'jq_file') {
        action = 'script-' + op.kind + '-body';
        cfg = { op: 'jq_file', expr: '(' + (op.rawArgs || '') + ')' };
      } else if (op.op === 'replace' || op.op === 'delete') {
        action = 'script-' + op.kind + '-body';
        cfg = { op: 'json_' + op.op, expr: '(' + (op.rawArgs || '') + ')' };
      } else { // jq
        action = 'script-' + op.kind + '-body';
        cfg = { op: 'jq', expr: '(`' + op.expr + '`)' };
      }
      helperLine(op.pattern, action, cfg, op.enableArg, op);
    });
    model.scripts.forEach(function (sc) {
      if (sc.kind === 'cron' || sc.kind === 'network-changed' || sc.kind === 'generic') {
        var head = sc.kind === 'cron' ? sc.cronexp
          : sc.kind === 'network-changed' ? 'event-network' : 'event-interaction';
        pushCommented(taskLines, sc, head + ' ' + sc.scriptPath + (sc.argument ? '#' + sub(sc.argument) : '') +
          ', tag=' + sc.name);
        return;
      }
      var action = sc.echo ? 'script-echo-response'
        : 'script-' + (sc.kind === 'http-response' ? 'response' : 'request') + '-' + (sc.requiresBody ? 'body' : 'header');
      var arg = sc.argument ? '#' + sub(sc.argument) : '';
      if (sc.enableArg && !gatedWarned) {
        gatedWarned = true;
        warnings.push('QX 无开关参数, 带开关的操作/脚本将常开');
      }
      pushCommented(rewriteLines, sc, sc.pattern + ' url ' + action + ' ' + sc.scriptPath + arg);
    });
    if (rewriteLines.length) {
      out.push('[rewrite_local]');
      out.push.apply(out, rewriteLines);
      out.push('');
    }
    if (taskLines.length) {
      out.push('[task_local]');
      out.push.apply(out, taskLines);
      out.push('');
    }
    if (model.hosts.length) {
      model.hosts.forEach(function (l) { if (commentText(l)) model.orphanComments.push(l); });
      warnings.push('Host 映射在 QX 重写文件无对应写法, 已省略 ' + model.hosts.length + ' 条');
    }
    if (model.mapLocal.length) {
      model.mapLocal.forEach(function (l) { if (commentText(l)) model.orphanComments.push(l); });
      warnings.push('Map Local 在 QX 无对应写法, 已省略 ' + model.mapLocal.length + ' 条');
    }
    if (model.panel.length) {
      model.panel.forEach(function (l) { if (commentText(l)) model.orphanComments.push(l); });
      warnings.push('Panel 仅 Surge 支持, 已省略');
    }
    out.push.apply(out, model.orphanComments);
    return finish(out, warnings);
  }

  function finish(out, warnings) {
    // 去重警告
    var seen = {}, uniq = [];
    warnings.forEach(function (w) { if (!seen[w]) { seen[w] = 1; uniq.push(w); } });
    if (uniq.length) {
      out.push('# --- Converter 警告 (' + uniq.length + ' 条) ---');
      uniq.forEach(function (w) { out.push('# ' + w); });
    }
    return { text: out.join('\n'), warnings: uniq };
  }


  // ---------- 生成: Pipe (.pmod 原生模块) ----------
  // meta/layer 声明式; 参数 -> meta.settings, 占位 {{name}}; 开关 -> when;
  // 远程脚本无法在原生模块内运行, 以警告列出 (Pipe 可直接导入 Surge 模块跑脚本)
  function pipeSub(s) { return String(s).replace(/\$\{(\w+)\}/g, '{{$1}}'); }
  function emitPipe(model) {
    var warnings = model.warnings.slice();
    var args = model.args.slice();
    var hasProxy = model.rules.some(function (r) { return r.policy === 'PROXY'; });
    if (hasProxy && !args.some(function (a) { return a.name === 'proxy_policy'; })) {
      args.unshift({ name: 'proxy_policy', kind: 'policy', default: 'REJECT', options: [] });
    }
    var settings = args.map(function (a) {
      var s = { key: a.name, title: a.name };
      if (a.kind === 'switch') { s.type = 'switch'; s.default = /^true$/i.test(a.default); }
      else if (a.kind === 'select' && a.options && a.options.length) {
        s.type = 'select'; s.options = a.options; s.default = a.default;
      } else if (a.kind === 'policy') { s.type = 'policy'; s.default = a.default || 'REJECT'; }
      else { s.type = 'text'; s.default = a.default || ''; }
      return s;
    });
    function note(item, obj) {
      if (item && item.comment && item.comment.length) {
        obj.note = item.comment.map(function (c) { return c.replace(/^#\s?/, ''); }).join(' ');
      }
      if (item && item.enableArg) obj.when = item.enableArg;
      return obj;
    }
    var layer = {}, http = {}, urlRewrite = [], headerRewrite = [], bodyRewrite = [], mapLocal = [];
    if (model.rules.length) {
      layer.rules = model.rules.map(function (r) {
        var policy = r.policy === 'PROXY' ? '{{proxy_policy}}' : pipeSub(r.policy);
        var line = ruleLineWithPolicy(r, policy);
        if (r.enableArg || (r.comment && r.comment.length)) return note(r, { rule: line });
        return line;
      });
    }
    model.urlRewrite.forEach(function (u) {
      var code = String(u.code || '').toLowerCase();
      if (code === '302' || code === '307' || code === 'header') {
        urlRewrite.push(note(u, { pattern: u.pattern, replacement: pipeSub(u.replacement), type: code }));
      } else if (code === 'reject-dict' || code === 'reject-array' || code === 'reject-200' || code === 'reject-img') {
        var body = code === 'reject-dict' ? '{}' : code === 'reject-array' ? '[]' : '';
        var ml = { pattern: u.pattern, status: 200, headers: [['Content-Type', 'application/json']], body: body };
        if (code === 'reject-img') {
          ml.headers = [['Content-Type', 'image/gif']];
          ml.body = ''; ml.body_base64 = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
        }
        mapLocal.push(note(u, ml));
      } else { // reject 及其他
        urlRewrite.push(note(u, { pattern: u.pattern, type: 'reject' }));
      }
    });
    model.headerRewrite.forEach(function (h) {
      var action = h.action === 'header-del' ? 'del' : h.action === 'header-add' ? 'add' : 'replace';
      var o = { phase: h.kind, pattern: h.pattern, action: action, name: h.header };
      if (action !== 'del') o.value = pipeSub(h.value || '');
      headerRewrite.push(note(h, o));
    });
    model.bodyRewrite.forEach(function (b) {
      if (b.jq) bodyRewrite.push(note(b, { phase: b.kind, pattern: b.pattern, jq: pipeSub(b.jq) }));
      else bodyRewrite.push(note(b, { phase: b.kind, pattern: b.pattern, replace: [[b.find, pipeSub(b.replace)]] }));
    });
    model.jsonOps.forEach(function (op) {
      if (op.op === 'mock') {
        var ml = { pattern: op.pattern, status: op.status || 200,
          headers: (op.headers || []).map(function (h) { return [h.name, h.value]; }) };
        if (op.base64) ml.body_base64 = op.body || ''; else ml.body = pipeSub(op.body || '');
        mapLocal.push(note(op, ml));
      } else if (op.op === 'jq') {
        bodyRewrite.push(note(op, { phase: op.kind, pattern: op.pattern, jq: pipeSub(op.expr || '') }));
      } else if (op.op === 'delete' && op.paths && op.paths.length) {
        bodyRewrite.push(note(op, { phase: op.kind, pattern: op.pattern,
          jq: 'del(' + op.paths.map(pathToJq).join(', ') + ')' }));
      } else if (op.op === 'replace' && op.paths && op.paths.length) {
        var expr = op.paths.map(function (p, i) {
          var v = (op.values || [])[i] !== undefined ? op.values[i] : op.value;
          return pathToJq(p) + ' = ' + v;
        }).join(' | ');
        bodyRewrite.push(note(op, { phase: op.kind, pattern: op.pattern, jq: pipeSub(expr) }));
      } else {
        dropComments([op], model);
        warnings.push('Pipe 原生模块不支持 ' + op.op + ' 操作, 已省略: ' + op.pattern);
      }
    });
    if (urlRewrite.length) http.url_rewrite = urlRewrite;
    if (headerRewrite.length) http.header_rewrite = headerRewrite;
    if (bodyRewrite.length) http.body_rewrite = bodyRewrite;
    if (mapLocal.length) http.map_local = mapLocal;
    if (Object.keys(http).length) layer.http = http;
    if (model.mitm.length) layer.decrypt = model.mitm.slice();
    if (model.hosts.length) {
      var hosts = [];
      model.hosts.forEach(function (l) {
        if (commentText(l)) { model.orphanComments.push(l); return; }
        var m = l.match(/^(\S+)\s*=\s*(.+)$/);
        if (m) hosts.push({ name: m[1], address: m[2].trim() });
        else warnings.push('Pipe Host 映射未识别, 已省略: ' + l);
      });
      if (hosts.length) layer.dns = { hosts: hosts };
    }
    model.general.forEach(function (l) {
      if (commentText(l)) model.orphanComments.push(l);
      else warnings.push('Pipe 无对应 General 设置, 已省略: ' + l);
    });
    if (model.mapLocal.length) {
      model.mapLocal.forEach(function (l) { if (commentText(l)) model.orphanComments.push(l); });
      warnings.push('Map Local 未识别行在 Pipe 已省略 ' + model.mapLocal.length + ' 条');
    }
    if (model.panel.length) {
      model.panel.forEach(function (l) { if (commentText(l)) model.orphanComments.push(l); });
      warnings.push('Panel 在 Pipe 需原生 handler, 已省略');
    }
    model.scripts.forEach(function (s) {
      dropComments([s], model);
      warnings.push('Pipe 原生模块不能运行远程脚本, 已省略脚本 ' + s.name +
        (s.scriptPath ? ' (' + s.scriptPath + ')' : '') + '; 需要脚本请直接把原模块导入 Pipe');
    });
    var permissions = [];
    if (layer.rules || layer.dns) permissions.push('routing');
    if (layer.http || layer.decrypt) permissions.push('mitm');
    var meta = { name: model.meta.name || 'Converted Module',
      desc: model.meta.desc || '由 Converter 本地转译', permissions: permissions };
    if (model.mitm.length) meta.mitm = model.mitm.slice();
    if (settings.length) meta.settings = settings;
    var out = ['// 由 Converter 本地转译为 Pipe 原生模块'];
    model.headerComments.forEach(function (c) { out.push('// ' + c.replace(/^#\s?/, '')); });
    if (model.meta.category) out.push('// 分类: ' + model.meta.category);
    out.push('export const meta = ' + JSON.stringify(meta, null, 2) + ';');
    out.push('');
    out.push('export const layer = ' + JSON.stringify(layer, null, 2) + ';');
    model.orphanComments.forEach(function (c) { out.push('// ' + c.replace(/^#\s?/, '')); });
    var seen = {}, uniq = [];
    warnings.forEach(function (w) { if (!seen[w]) { seen[w] = 1; uniq.push(w); } });
    if (uniq.length) {
      out.push('// --- Converter 警告 (' + uniq.length + ' 条) ---');
      uniq.forEach(function (w) { out.push('// ' + w); });
    }
    return { text: out.join('\n') + '\n', warnings: uniq };
  }

  function emitModule(model, target) {
    if (target === 'loon') return emitLoon(model);
    if (target === 'qx') return emitQx(model);
    if (target === 'pipe') return emitPipe(model);
    return emitSurgeLike(model, target === 'shadowrocket' ? 'shadowrocket' : 'surge');
  }

  function convertModule(text, source, target, filename, overrides) {
    var model = parseModule(text, source, filename);
    // 自定义命名/分类: 链接 name=/category= 参数覆盖产物 meta
    if (overrides) {
      var cleanMeta = function (v) { return String(v || '').replace(/[\r\n]+/g, ' ').trim(); };
      if (cleanMeta(overrides.name)) model.meta.name = cleanMeta(overrides.name);
      if (cleanMeta(overrides.category)) model.meta.category = cleanMeta(overrides.category);
    }
    var result = emitModule(model, target || 'surge');
    result.sourceFormat = model.sourceFormat;
    result.target = target || 'surge';
    return result;
  }

  // ---------- 规则集互转 ----------
  function parseRuleSet(text) {
    var rules = [], warnings = [], orphanComments = [], pending = [];
    String(text).split(/\r?\n/).forEach(function (raw) {
      var line = raw.trim();
      if (isCommentOrEmpty(line)) {
        var ct = commentText(line);
        if (ct) pending.push(ct);
        return;
      }
      if (line === 'payload:') return;
      var cm = pending; pending = [];
      function push(item) { item.comment = cm; rules.push(item); }
      line = line.replace(/^-\s*/, '').replace(/^["']|["']$/g, '');
      var parts = line.split(',').map(function (s) { return s.trim(); });
      var t = (parts[0] || '').toUpperCase();
      var map = {
        'DOMAIN': 'DOMAIN', 'HOST': 'DOMAIN',
        'DOMAIN-SUFFIX': 'DOMAIN-SUFFIX', 'HOST-SUFFIX': 'DOMAIN-SUFFIX',
        'DOMAIN-KEYWORD': 'DOMAIN-KEYWORD', 'HOST-KEYWORD': 'DOMAIN-KEYWORD',
        'DOMAIN-WILDCARD': 'DOMAIN-WILDCARD', 'HOST-WILDCARD': 'DOMAIN-WILDCARD',
        'IP-CIDR': 'IP-CIDR', 'IP6-CIDR': 'IP-CIDR6', 'IP-CIDR6': 'IP-CIDR6',
        'GEOIP': 'GEOIP', 'IP-ASN': 'IP-ASN', 'USER-AGENT': 'USER-AGENT',
        'SRC-IP': 'SRC-IP', 'SRC-IP-CIDR': 'SRC-IP-CIDR',
        'DEST-PORT': 'DEST-PORT', 'DST-PORT': 'DEST-PORT',
        'PROCESS-NAME': 'PROCESS-NAME', 'RULE-SET': 'RULE-SET',
        'FINAL': 'FINAL', 'MATCH': 'FINAL'
      };
      if (t === 'AND' || t === 'OR' || t === 'NOT' || t === 'URL-REGEX' || t === 'DOMAIN-REGEX') {
        var rr = parseRuleLine(line);
        push({ type: t, value: rr.value, extra: rr.extra, raw: rr.raw, policy: rr.policy });
      } else if (map[t]) {
        var extra = parts.slice(2).filter(function (x) { return x === 'no-resolve'; });
        push({ type: map[t], value: map[t] === 'FINAL' ? '' : (parts[1] || ''), extra: extra });
      } else if (/^\+\.[a-z0-9.-]+\.[a-z]{2,}$/i.test(line)) { // Clash +.example.com
        push({ type: 'DOMAIN-SUFFIX', value: line.slice(2), extra: [] });
      } else if (/^[a-z0-9.*-]+\.[a-z]{2,}$/i.test(line) && line.indexOf('*') >= 0) {
        push({ type: 'DOMAIN-WILDCARD', value: line, extra: [] });
      } else if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(line)) {
        push({ type: 'DOMAIN-SUFFIX', value: line.replace(/^\./, ''), extra: [] });
      } else {
        if (cm.length) orphanComments.push.apply(orphanComments, cm);
        warnings.push('规则未识别: ' + line);
      }
    });
    if (pending.length) orphanComments.push.apply(orphanComments, pending);
    return { rules: rules, warnings: warnings, orphanComments: orphanComments };
  }

  function emitRuleSet(rules, target, policy, warnings, orphanComments) {
    policy = policy || 'PROXY';
    var lines = [], orphans = (orphanComments || []).slice();
    rules.forEach(function (r) {
      if (target === 'qx') {
        var qm = { 'DOMAIN': 'host', 'DOMAIN-SUFFIX': 'host-suffix', 'DOMAIN-KEYWORD': 'host-keyword',
          'DOMAIN-WILDCARD': 'host-wildcard', 'IP-CIDR': 'ip-cidr', 'IP-CIDR6': 'ip6-cidr',
          'GEOIP': 'geoip', 'IP-ASN': 'ip-asn', 'USER-AGENT': 'user-agent', 'FINAL': 'final' };
        if (qm[r.type]) {
          pushCommented(lines, r, qm[r.type] + (r.value ? ', ' + r.value : '') + ', ' + policy.toLowerCase() +
            (r.extra.indexOf('no-resolve') >= 0 ? ', no-resolve' : ''));
        } else {
          if (r.comment) orphans.push.apply(orphans, r.comment);
          if (warnings) warnings.push('QX filter 不支持规则类型 ' + r.type + ': ' + (r.raw || r.value));
        }
      } else if (target === 'pipe') {
        if (r.comment) r.comment.forEach(function (c) { lines.push(JSON.stringify(c)); });
        if (r.raw) { lines.push(JSON.stringify(r.raw)); return; }
        lines.push(JSON.stringify(r.type + (r.value ? ',' + r.value : '') + ',' + policy +
          (r.extra.length ? ',' + r.extra.join(',') : '')));
      } else if (target === 'clash') {
        if (r.raw) { pushCommented(lines, r, '  - ' + r.raw); return; }
        pushCommented(lines, r, '  - ' + (r.type === 'FINAL' ? 'MATCH' : r.type) + (r.value ? ',' + r.value : '') + ',' + policy +
          (r.extra.length ? ',' + r.extra.join(',') : ''));
      } else { // surge / loon / shadowrocket 集内格式相同, 不带策略
        if (r.type === 'FINAL') {
          if (r.comment) orphans.push.apply(orphans, r.comment);
          return;
        }
        if (r.raw) { pushCommented(lines, r, r.raw.slice(0, r.raw.lastIndexOf(','))); return; }
        pushCommented(lines, r, r.type + ',' + r.value + (r.extra.length ? ',' + r.extra.join(',') : ''));
      }
    });
    if (target === 'clash') lines.unshift('payload:');
    if (target === 'pipe') return '[\n' + lines.map(function (l) { return '  ' + l; }).join(',\n') + '\n]\n';
    if (orphans.length) lines.push.apply(lines, orphans);
    return lines.join('\n') + '\n';
  }

  function convertRuleSet(text, target, policy) {
    var p = parseRuleSet(text);
    var warnings = p.warnings.slice();
    return { text: emitRuleSet(p.rules, target || 'surge', policy, warnings, p.orphanComments), warnings: warnings, count: p.rules.length };
  }

  // ---------- 入口分发 ----------
  function convert(text, params) {
    params = params || {};
    var type = (params.type || 'module').toLowerCase();
    var target = (params.target || '').toLowerCase();
    var source = (params.source || 'auto').toLowerCase();
    if (type === 'rule-set' || type === 'ruleset') {
      return convertRuleSet(text, target || 'surge', params.policy);
    }
    // type 直接命名目标格式时推断 target (兼容 Script Hub 式 type)
    var typeTarget = { 'surge-module': 'surge', 'loon-plugin': 'loon',
      'qx-rewrite': 'qx', 'shadowrocket-module': 'shadowrocket', 'pipe-module': 'pipe' };
    if (!target && typeTarget[type]) target = typeTarget[type];
    if (!target) target = 'surge';
    var srcName = params.src ? String(params.src).split(/[?#]/)[0].split('/').pop() : '';
    return convertModule(text, source, target, srcName, { name: params.name, category: params.category });
  }


  // ---------- 图标: 莫比乌斯环 (渐变环带 + 中心扭转段, 深底适配深浅色收藏栏) ----------
  // 环带走青->蓝->紫->粉渐变; 中心扭转段渐变反向 (粉->紫->青) 表示环面翻转,
  // 用 mask 按环带形状裁剪, 扭转段边缘与环带齐平。favicon 用 SVG (任意尺寸清晰),
  // apple-touch-icon 用 180x180 PNG (iOS 不认 SVG 主屏幕图标), 均内嵌 data URI,
  // 假域名无真实服务器也能显示; /favicon.ico 等路径由脚本直接返回 SVG 兜底。
  var MOBIUS_PATH = 'M32 32C40 13 53 13 53 32C53 51 40 51 32 32C24 13 11 13 11 32C11 51 24 51 32 32Z';
  var FAVICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
    '<defs>' +
    '<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#0f142e"/><stop offset="1" stop-color="#2a1a50"/></linearGradient>' +
    '<linearGradient id="rb" x1="6" y1="32" x2="58" y2="32" gradientUnits="userSpaceOnUse">' +
    '<stop offset="0" stop-color="#22d3ee"/><stop offset=".38" stop-color="#608cf8"/>' +
    '<stop offset=".68" stop-color="#a76efa"/><stop offset="1" stop-color="#f472b6"/></linearGradient>' +
    '<linearGradient id="tw" x1="27.2" y1="36.8" x2="36.8" y2="27.2" gradientUnits="userSpaceOnUse">' +
    '<stop offset="0" stop-color="#f472b6"/><stop offset=".5" stop-color="#a76efa"/>' +
    '<stop offset="1" stop-color="#22d3ee"/></linearGradient>' +
    '<filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.2"/></filter>' +
    '<mask id="mk" maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">' +
    '<path d="' + MOBIUS_PATH + '" fill="none" stroke="#fff" stroke-width="8"/></mask>' +
    '</defs>' +
    '<rect width="64" height="64" rx="14" fill="url(#bg)"/>' +
    '<rect x=".5" y=".5" width="63" height="63" rx="13.5" fill="none" stroke="#fff" stroke-opacity=".14"/>' +
    '<path d="' + MOBIUS_PATH + '" transform="translate(0 1.6)" fill="none" stroke="#000" stroke-opacity=".45" stroke-width="8" filter="url(#sh)"/>' +
    '<path d="' + MOBIUS_PATH + '" fill="none" stroke="url(#rb)" stroke-width="8"/>' +
    '<g mask="url(#mk)">' +
    '<path d="M27.2 36.8L36.8 27.2" stroke="url(#tw)" stroke-width="8"/>' +
    '<path d="M24.9 39.1L34.5 29.5M29.5 34.5L39.1 24.9" stroke="#180c40" stroke-opacity=".35" stroke-width=".9"/>' +
    '<path d="M26.4 36L36 26.4" stroke="#fff" stroke-opacity=".5" stroke-width=".7"/>' +
    '</g></svg>';
  var FAVICON_DATA_URI = 'data:image/svg+xml,' + encodeURIComponent(FAVICON_SVG);
  var APPLE_TOUCH_ICON = 'data:image/png;base64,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';
  function isFaviconUrl(url) {
    return /^https?:\/\/converter\.(hub|local)\/(favicon\.(ico|svg)|apple-touch-icon(-precomposed)?\.png)(\?[^#]*)?$/.test(String(url || ''));
  }

  // ---------- 网页操作界面 ----------
  var INDEX_HTML = [
'<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">',
'<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">',
'<meta name="color-scheme" content="light dark">',
'<link rel="icon" type="image/svg+xml" href="' + FAVICON_DATA_URI + '">',
'<link rel="apple-touch-icon" sizes="180x180" href="' + APPLE_TOUCH_ICON + '">',
'<meta name="apple-mobile-web-app-title" content="Converter">',
'<meta name="theme-color" content="#0f142e">',
'<title>Converter 本地互转器</title><style>',
':root{--bg:#f5f5f7;--card:#fff;--text:#1d1d1f;--muted:#6e6e73;--faint:#aeaeb2;--line:rgba(0,0,0,.08);--fill:rgba(120,120,128,.09);--accent:#0071e3;--accent-dim:rgba(0,113,227,.1);--shadow:0 1px 2px rgba(0,0,0,.04),0 8px 24px rgba(0,0,0,.05);--toast-bg:#1d1d1f;--toast-text:#f5f5f7}',
'@media(prefers-color-scheme:dark){:root{--bg:#000;--card:#1c1c1e;--text:#f5f5f7;--muted:#98989f;--faint:#636366;--line:rgba(255,255,255,.09);--fill:rgba(120,120,128,.18);--accent:#2997ff;--accent-dim:rgba(41,151,255,.16);--shadow:none;--toast-bg:#f5f5f7;--toast-text:#1d1d1f}}',
'*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}',
'body{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",sans-serif;margin:0;background:var(--bg);color:var(--text);-webkit-font-smoothing:antialiased}',
'.wrap{max-width:560px;margin:0 auto;padding:40px 20px calc(40px + env(safe-area-inset-bottom))}',
'.eyebrow{font-size:12px;font-weight:700;letter-spacing:.14em;color:var(--accent);margin:0 0 8px}',
'h1{font-size:30px;line-height:1.15;font-weight:700;letter-spacing:-.022em;margin:0 0 8px}',
'.sub{font-size:14px;line-height:1.65;color:var(--muted);margin:0 0 28px}',
'.card{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:20px;box-shadow:var(--shadow)}',
'label{display:block;font-size:11px;font-weight:600;letter-spacing:.09em;text-transform:uppercase;color:var(--muted);margin:20px 0 8px}',
'label:first-child{margin-top:0}',
'.field{position:relative}',
'input{width:100%;padding:13px 40px 13px 14px;border:1px solid transparent;border-radius:12px;font-size:15px;background:var(--fill);color:var(--text);outline:none;transition:border-color .18s,box-shadow .18s,background .18s}',
'input::placeholder{color:var(--faint)}',
'input:focus{border-color:var(--accent);box-shadow:0 0 0 4px var(--accent-dim);background:var(--card)}',
'.clear{position:absolute;right:6px;top:50%;transform:translateY(-50%);width:28px;height:28px;border:0;border-radius:50%;background:transparent;color:var(--faint);font-size:16px;line-height:1;cursor:pointer;display:none;padding:0}',
'.clear.show{display:block}',
'.hint{font-size:12px;color:var(--muted);margin-top:8px;min-height:16px;transition:opacity .18s}',
'.seg{display:flex;background:var(--fill);border-radius:11px;padding:2px;gap:2px}',
'.seg button{flex:1;border:0;background:transparent;color:var(--muted);font-size:14px;font-weight:500;padding:9px 4px;border-radius:9px;cursor:pointer;transition:background .18s,color .18s,box-shadow .18s;font-family:inherit}',
'.seg button.on{background:var(--card);color:var(--text);font-weight:600;box-shadow:0 1px 4px rgba(0,0,0,.12)}',
'.pills{display:flex;flex-wrap:wrap;gap:8px}',
'.pills button{border:1px solid var(--line);background:transparent;color:var(--muted);font-size:13px;font-weight:500;padding:8px 14px;border-radius:999px;cursor:pointer;transition:all .18s;font-family:inherit}',
'.pills button.on{background:var(--text);border-color:var(--text);color:var(--bg);font-weight:600}',
'.arrow{display:flex;align-items:center;gap:12px;margin:16px 8px}',
'.arrow:before,.arrow:after{content:"";flex:1;height:1px;background:var(--line)}',
'.arrow span{width:28px;height:28px;border:1px solid var(--line);border-radius:50%;background:var(--card);color:var(--muted);display:flex;align-items:center;justify-content:center;font-size:13px}',
'.targets{display:grid;grid-template-columns:1fr 1fr;gap:10px}',
'.targets button{text-align:left;border:1px solid var(--line);background:transparent;border-radius:14px;padding:13px 14px;cursor:pointer;transition:all .18s;font-family:inherit;color:var(--text)}',
'.targets button b{display:block;font-size:15px;font-weight:600;letter-spacing:-.01em}',
'.targets button i{display:block;font-style:normal;font-size:12px;color:var(--muted);margin-top:2px;font-family:ui-monospace,"SF Mono",Menlo,monospace}',
'.targets button.on{border-color:var(--accent);background:var(--accent-dim);box-shadow:inset 0 0 0 1px var(--accent)}',
'.targets button:disabled{opacity:.35;cursor:default}',
'.out{font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:12.5px;line-height:1.65;word-break:break-all;background:var(--fill);border-radius:12px;padding:14px;min-height:64px;color:var(--faint);transition:color .18s}',
'.out.ready{color:var(--text)}',
'.btns{display:flex;gap:10px;margin-top:16px}',
'.btns button{padding:15px 12px;border:0;border-radius:14px;font-size:16px;font-weight:600;cursor:pointer;font-family:inherit;transition:opacity .18s,transform .12s}',
'.btns button:active{transform:scale(.98)}',
'.btns button:disabled{opacity:.35;cursor:default;transform:none}',
'#copy{flex:1;background:var(--fill);color:var(--accent)}',
'#import{flex:1.5;background:var(--accent);color:#fff}',
'.tip{font-size:12.5px;line-height:1.6;color:var(--muted);margin-top:12px;min-height:18px}',
'.foot{font-size:12px;line-height:1.7;color:var(--faint);margin:24px 4px 0;text-align:center}',
'#toast{position:fixed;left:50%;bottom:calc(28px + env(safe-area-inset-bottom));transform:translate(-50%,16px);background:var(--toast-bg);color:var(--toast-text);font-size:14px;font-weight:500;padding:11px 20px;border-radius:999px;opacity:0;pointer-events:none;transition:opacity .25s,transform .25s;box-shadow:0 8px 28px rgba(0,0,0,.22);z-index:9}',
'#toast.show{opacity:1;transform:translate(-50%,0)}',
'.hidden{display:none}',
'.duo{display:grid;grid-template-columns:1fr 1fr;gap:10px}',
'#previewBtn{flex:1;background:var(--fill);color:var(--accent)}',
'.preview{margin-top:16px;border:1px solid var(--line);border-radius:14px;overflow:hidden}',
'.preview-head{display:flex;align-items:center;gap:8px;padding:11px 14px;background:var(--fill);font-size:12.5px;color:var(--muted)}',
'.preview-head b{color:var(--text);font-weight:600}',
'.preview-head .sp{flex:1}',
'.preview-head button{border:0;background:transparent;color:var(--accent);font-size:12.5px;font-weight:600;cursor:pointer;font-family:inherit;padding:2px 0}',
'.preview pre{margin:0;padding:14px;max-height:420px;overflow:auto;font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:11.5px;line-height:1.6;white-space:pre-wrap;word-break:break-all;color:var(--text);-webkit-overflow-scrolling:touch}',
'.preview .warn{color:#d70015;background:rgba(215,0,21,.08);border-radius:4px}',
'@media(prefers-color-scheme:dark){.preview .warn{color:#ff6961;background:rgba(255,105,97,.12)}}',
'.preview .err{color:#d70015}',
'</style></head><body><div class="wrap">',
'<p class="eyebrow">CONVERTER</p>',
'<h1>本地互转器</h1>',
'<p class="sub">Surge、Loon、Quantumult X、Shadowrocket、Pipe 模块互转，规则集互转 Clash。转换在手机本地完成，链接每次拉取时实时跟随上游更新。</p>',
'<div class="card">',
'<label for="src">源链接</label>',
'<div class="field"><input id="src" type="url" placeholder="粘贴模块或规则集链接" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="clear" id="clear" aria-label="清除">×</button></div>',
'<div class="hint" id="hint"></div>',
'<label>类型</label>',
'<div class="seg" id="typeSeg"><button data-v="module" class="on">模块 / 重写</button><button data-v="rule-set">规则集</button></div>',
'<label>源格式</label>',
'<div class="pills" id="sourcePills"><button data-v="auto" class="on">自动识别</button><button data-v="surge">Surge</button><button data-v="loon">Loon</button><button data-v="qx">Quantumult X</button><button data-v="shadowrocket">Shadowrocket</button><button data-v="pipe">Pipe</button></div>',
'</div>',
'<div class="arrow"><span>↓</span></div>',
'<div class="card">',
'<label>目标格式</label>',
'<div class="targets" id="targetGrid">',
'<button data-v="surge" class="on"><b>Surge</b><i>.sgmodule</i></button>',
'<button data-v="loon"><b>Loon</b><i>.plugin</i></button>',
'<button data-v="qx"><b>Quantumult X</b><i>.conf</i></button>',
'<button data-v="shadowrocket"><b>Shadowrocket</b><i>.module</i></button>',
'<button data-v="pipe"><b>Pipe</b><i>.pmod</i></button>',
'<button data-v="clash" id="clashBtn" disabled><b>Clash</b><i>.yaml · 仅规则集</i></button>',
'</div>',
'<div id="policyRow" class="hidden"><label for="policy">策略</label>',
'<div class="field"><input id="policy" placeholder="PROXY" autocomplete="off" autocapitalize="off" spellcheck="false"></div></div>',
'<div id="metaRow"><div class="duo"><div><label for="modName">模块名称（可选）</label>',
'<div class="field"><input id="modName" placeholder="留空用原名" autocomplete="off" spellcheck="false"></div></div>',
'<div><label for="modCategory">分类（可选）</label>',
'<div class="field"><input id="modCategory" placeholder="如: 去广告" autocomplete="off" spellcheck="false"></div></div></div></div>',
'<label>失败通知</label>',
'<div class="seg" id="notifySeg"><button data-v="1" class="on">开</button><button data-v="0">关</button></div>',
'<label>生成链接</label>',
'<div class="out" id="out">填入源链接后自动生成</div>',
'<div class="btns"><button id="previewBtn" disabled>预览</button><button id="copy" disabled>复制链接</button><button id="import" disabled>导入 Surge</button></div>',
'<div class="preview hidden" id="preview"><div class="preview-head"><b>转换预览</b><span id="previewStats"></span><span class="sp"></span><button id="previewToggle">折叠</button></div><pre id="previewBody"></pre></div>',
'<div class="tip" id="tip"></div>',
'</div>',
'<p class="foot">转换不了的行会以「Converter 警告」注释附在产物末尾，不会静默丢失。<br>Converter 版本 ' + VERSION + '（页面没更新到这个版本就是脚本还没刷新）</p>',
'</div><div id="toast">已复制</div><script>',
'var $=function(id){return document.getElementById(id);};',
'var state={type:"module",source:"auto",target:"surge",notify:"1"};',
'var EXT={surge:".sgmodule",loon:".plugin",qx:".conf",shadowrocket:".module",pipe:".pmod",clash:".yaml"};',
'var NAMES={surge:"Surge",loon:"Loon",qx:"Quantumult X",shadowrocket:"Shadowrocket",pipe:"Pipe",clash:"Clash"};',
'var TIPS={surge:"在 Surge 模块页订阅此链接，或直接导入。",loon:"在 Loon 插件页订阅此链接，或直接导入。",qx:"在 Quantumult X 以重写 / 分流资源订阅此链接，或直接导入。",shadowrocket:"在 Shadowrocket 模块页订阅此链接，或直接导入。",pipe:"在 Pipe 模块页以链接添加此地址，或复制链接导入。",clash:"Clash 无一键导入，复制链接到配置的 rule-providers 引用。"};',
'function detect(src){var s=src.split("?")[0].toLowerCase();',
'if(/\.plugin$/.test(s))return"Loon 插件";if(/\.sgmodule$/.test(s))return"Surge 模块";',
'if(/\.module$/.test(s))return"Shadowrocket 模块";if(/\.pmod$/.test(s))return"Pipe 模块";if(/\.(list|yaml|yml)$/.test(s))return"规则集";',
'if(/\.conf$/.test(s))return"Quantumult X 重写";return"";}',
'function gen(){var src=$("src").value.trim(),type=state.type,target=state.target,source=state.source,policy=$("policy").value.trim(),modName=$("modName").value.trim(),modCategory=$("modCategory").value.trim();',
'if(type==="module"&&target==="clash")target="surge";',
'var name=(src.split("/").pop()||"converted").split("?")[0].replace(/\.[^.]+$/,"")||"converted";',
'name+=type==="rule-set"?(target==="clash"?".yaml":target==="pipe"?".json":".list"):EXT[target];',
'var q="?type="+type+"&target="+target+(source!=="auto"?"&source="+source:"")+(type==="rule-set"&&policy?"&policy="+encodeURIComponent(policy):"")+(type==="module"&&modName?"&name="+encodeURIComponent(modName):"")+(type==="module"&&modCategory?"&category="+encodeURIComponent(modCategory):"")+"&notify="+state.notify;',
'var link=src?("http://converter.hub/file/_start_/"+src+"/_end_/"+name+q):"";',
'var out=$("out");out.textContent=link||"填入源链接后自动生成";out.className="out"+(link?" ready":"");',
'$("tip").textContent=link?TIPS[target]:"";',
'$("copy").disabled=!link;$("import").disabled=!link;$("previewBtn").disabled=!link;',
'if(link!==window.__lastLink){window.__lastLink=link;var pv=$("preview");pv.className="preview hidden";$("previewBody").innerHTML="";$("previewStats").textContent="";$("previewToggle").textContent="折叠";}',
'$("import").textContent="导入 "+NAMES[target];',
'$("import").style.display=(target==="clash"||target==="pipe")?"none":"";',
'$("clear").className="clear"+(src?" show":"");',
'var d=src&&source==="auto"?detect(src):"";',
'$("hint").textContent=d?("已识别为 "+d):"";',
'return link;}',
'function pick(container,key,after){var box=$(container);',
'box.addEventListener("click",function(e){var b=e.target.closest("button");if(!b||b.disabled)return;',
'state[key]=b.getAttribute("data-v");',
'Array.prototype.forEach.call(box.children,function(c){c.className=c===b?"on":"";});',
'if(after)after();gen();});}',
'pick("typeSeg","type",function(){',
'$("clashBtn").disabled=state.type!=="rule-set";',
'$("policyRow").className=state.type==="rule-set"?"":"hidden";$("metaRow").className=state.type==="module"?"":"hidden";',
'if(state.type==="module"&&state.target==="clash"){state.target="surge";',
'Array.prototype.forEach.call($("targetGrid").children,function(c){c.className=c.getAttribute("data-v")==="surge"?"on":"";});}});',
'pick("sourcePills","source");pick("targetGrid","target");pick("notifySeg","notify");',
'$("src").addEventListener("input",gen);$("policy").addEventListener("input",gen);$("modName").addEventListener("input",gen);$("modCategory").addEventListener("input",gen);',
'$("clear").onclick=function(){$("src").value="";gen();$("src").focus();};',
'var toastTimer=null;',
'function toast(msg){var t=$("toast");t.textContent=msg;t.className="show";',
'clearTimeout(toastTimer);toastTimer=setTimeout(function(){t.className="";},1800);}',
'$("copy").onclick=function(){var l=gen();if(!l)return;',
'function done(){toast("已复制到剪贴板");}',
'if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(l).then(done,function(){fallback();});}',
'else fallback();',
'function fallback(){var ta=document.createElement("textarea");ta.value=l;ta.style.position="fixed";ta.style.opacity="0";',
'document.body.appendChild(ta);ta.select();try{document.execCommand("copy");done();}catch(e){toast("复制失败，请长按链接复制");}',
'document.body.removeChild(ta);}};',
'$("import").onclick=function(){var l=gen();if(!l)return;var target=state.target,type=state.type;',
'var enc=encodeURIComponent(l);',
'if(target==="surge")location.href="surge:///install-module?url="+enc;',
'else if(target==="loon")location.href="loon://import?plugin="+enc;',
'else if(target==="shadowrocket")location.href="shadowrocket://install?module="+enc;',
'else if(target==="qx"){var key=type==="rule-set"?"filter_remote":"rewrite_remote";',
'var res={};res[key]=[l+", tag=Converter"];',
'location.href="quantumult-x:///add-resource?remote-resource="+encodeURIComponent(JSON.stringify(res));}};',
'function escHtml(s){return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}',
'var previewOpen=false;',
'$("previewToggle").onclick=function(){previewOpen=!previewOpen;',
'$("previewBody").style.display=previewOpen?"":"none";',
'$("previewToggle").textContent=previewOpen?"折叠":"展开";};',
'$("previewBtn").onclick=function(){var l=gen();if(!l)return;',
'var pv=$("preview"),body=$("previewBody"),stats=$("previewStats");',
'pv.className="preview";previewOpen=true;body.style.display="";$("previewToggle").textContent="折叠";',
'body.innerHTML="";stats.textContent="加载中…";$("previewBtn").disabled=true;',
'fetch(l+(l.indexOf("?")>=0?"&":"?")+"preview=1").then(function(r){return r.text().then(function(t){return{status:r.status,text:t};});})',
'.then(function(res){$("previewBtn").disabled=false;',
'var lines=res.text.replace(/\\n$/,"").split("\\n");',
'var wm=res.text.match(/Converter 警告 \\((\\d+) 条\\)/);',
'var warnCount=wm?parseInt(wm[1],10):0;',
'stats.textContent="HTTP "+res.status+" · "+lines.length+" 行"+(warnCount?" · "+warnCount+" 条警告":" · 无警告");',
'var cap=5000,shown=lines.slice(0,cap),inWarn=false;',
'body.innerHTML=shown.map(function(line){',
'if(line.indexOf("Converter 警告")>=0)inWarn=true;',
'var cls=inWarn?"warn":"";',
'return cls?"<span class=\\"warn\\">"+escHtml(line)+"</span>":escHtml(line);}).join("\\n")',
'+(lines.length>cap?"\\n… 已截断，仅显示前 "+cap+" 行":"");})',
'.catch(function(e){$("previewBtn").disabled=false;stats.textContent="";',
'body.innerHTML="<span class=\\"err\\">预览加载失败："+escHtml(String(e&&e.message||e))+"</span>";});};',
'gen();</script></body></html>'
  ].join('\n');

  function isIndexUrl(url) {
    return /^https?:\/\/converter\.(hub|local)\/(edit\/)?(\?[^#]*)?(#.*)?$/.test(String(url || '')) ||
      /^https?:\/\/converter\.(hub|local)(\?[^#]*)?$/.test(String(url || ''));
  }
  function isReloadUrl(url) {
    return /^https?:\/\/converter\.(hub|local)\/reload/.test(String(url || ''));
  }

  // ---------- 运行环境 (Surge/SR/Loon/QX) ----------
  var HTML_HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST,GET,OPTIONS,PUT,DELETE',
    'Access-Control-Allow-Headers': 'Origin, X-Requested-With, Content-Type, Accept' };
  var TEXT_HEADERS = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*' };
  var ICON_HEADERS = { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400',
    'Access-Control-Allow-Origin': '*' };

  // ---------- 平台兼容层 (Surge / Shadowrocket / Loon / Quantumult X) ----------
  // QX: $task.fetch + script-echo-response 的 $done({status:'HTTP/1.1 200 OK',headers,body})
  // Surge/SR/Loon: $httpClient.get(opts, cb(error,response,data)) + $done({response:{status,headers,body}})
  function detectPlatform() {
    if (typeof $task !== 'undefined' && $task && typeof $task.fetch === 'function') return 'qx';
    if (typeof $loon !== 'undefined') return 'loon';
    if (typeof $environment !== 'undefined' && $environment &&
        /shadowrocket/i.test(String($environment['script-name'] || '') + String($environment.system || ''))) return 'shadowrocket';
    return 'surge';
  }
  var STATUS_TEXT = { 200: 'OK', 404: 'Not Found', 500: 'Internal Server Error', 502: 'Bad Gateway' };
  var doneCalled = false;
  function respond(status, headers, body) {
    if (doneCalled) return;
    doneCalled = true;
    if (detectPlatform() === 'qx') {
      $done({ status: 'HTTP/1.1 ' + status + ' ' + (STATUS_TEXT[status] || ''), headers: headers, body: body });
    } else {
      $done({ response: { status: status, headers: headers, body: body } });
    }
  }
  function fetchText(url, cb) {
    var headers = { 'User-Agent': 'converter/2.0.0' };
    if (detectPlatform() === 'qx') {
      $task.fetch({ url: url, method: 'GET', headers: headers }).then(function (resp) {
        cb(null, resp && resp.body);
      }, function (reason) {
        cb((reason && (reason.error || reason.message)) || 'fetch failed', null);
      });
    } else {
      $httpClient.get({ url: url, timeout: 60, headers: headers }, function (error, response, data) {
        cb(error || null, data);
      });
    }
  }

  // 系统通知 (借鉴 Script Hub Env 的通知分发机制, 独立实现):
  // Surge/Loon/Shadowrocket 用 $notification.post, QX 用 $notify, Node/无通知环境静默跳过
  function notify(title, subtitle, body) {
    try {
      if (detectPlatform() === 'qx' && typeof $notify === 'function') {
        $notify(title, subtitle, body);
      } else if (typeof $notification !== 'undefined' && $notification &&
                 typeof $notification.post === 'function') {
        $notification.post(title, subtitle, body);
      } else if (typeof $notify === 'function') {
        $notify(title, subtitle, body);
      }
    } catch (e) { /* 通知失败不影响转换结果 */ }
  }
  function isPreviewRequest(params) {
    return !!(params && (params.preview === '1' || params.preview === 'true'));
  }
  // 失败通知开关: 默认开, 只在转换失败时弹, 成功不弹。模块参数 notify
  // (Surge/SR #!arguments, Loon [Argument] switch, 经脚本 argument 传入
  // $argument.notify) 是总开关, 关了失败也不弹;
  // 转换链接 notify=0 也关 (QX 无模块参数, 靠这个; 前端开关生成链接时带上)。
  function notifyValueOff(v) {
    return v === false || /^(0|false|off|no)$/i.test(String(v).trim());
  }
  function moduleNotifyOff() {
    try {
      if (typeof $argument === 'undefined' || $argument == null) return false;
      var a = $argument;
      if (typeof a === 'string') {
        var t = a.trim();
        if (t[0] === '{') { try { a = JSON.parse(t); } catch (e) { return false; } }
        else {
          var m = t.match(/(?:^|[&,;])\s*notify\s*=\s*([^&,;]+)/i);
          if (m) return notifyValueOff(m[1]);
          return notifyValueOff(t); // 裸字符串 argument 如 "false" 
        }
      }
      if (a && typeof a === 'object' && 'notify' in a) return notifyValueOff(a.notify);
    } catch (e) {}
    return false;
  }
  function isNotifyEnabled(params) {
    if (params && 'notify' in params && notifyValueOff(params.notify)) return false;
    return !moduleNotifyOff();
  }
  function targetLabel(params) {
    params = params || {};
    var target = String(params.target || '').toLowerCase();
    if (!target) {
      var typeTarget = { 'surge-module': 'surge', 'loon-plugin': 'loon',
        'qx-rewrite': 'qx', 'shadowrocket-module': 'shadowrocket', 'pipe-module': 'pipe' };
      target = typeTarget[String(params.type || '').toLowerCase()] || 'surge';
    }
    var labels = { surge: 'Surge', loon: 'Loon', qx: 'Quantumult X',
      shadowrocket: 'Shadowrocket', pipe: 'Pipe', clash: 'Clash' };
    return labels[target] || target;
  }
  function sourceFileName(src) {
    var name = String(src || '').split(/[?#]/)[0].split('/').pop() || '';
    try { name = decodeURIComponent(name); } catch (e) {}
    return name || '源文件';
  }
  function notifyConversion(parsed, ok, detail) {
    if (ok) return; // 转换成功不弹通知, 只有失败才弹
    if (!parsed || isPreviewRequest(parsed.params)) return; // 前端预览不弹, 避免刷屏
    if (!isNotifyEnabled(parsed.params)) return; // 失败通知开关关了不弹
    var body = sourceFileName(parsed.src) + ' → ' + targetLabel(parsed.params) +
      (detail ? '，' + detail : '');
    notify('Converter', '转换失败', body);
  }

  function main() {
    var url = (typeof $request !== 'undefined' && $request.url) || '';
    if (isReloadUrl(url)) {
      respond(200, HTML_HEADERS,
        '<meta charset="UTF-8"><h1>Converter 已就绪</h1><p>更新模块后若页面没变化, 请杀掉代理软件后台重新打开, 再访问 <a href="http://converter.hub/">converter.hub</a>。</p>');
      return;
    }
    if (isFaviconUrl(url)) {
      respond(200, ICON_HEADERS, FAVICON_SVG);
      return;
    }
    if (isIndexUrl(url)) {
      respond(200, HTML_HEADERS, INDEX_HTML);
      return;
    }
    var parsed = parseConverterUrl(url);
    if (!parsed) {
      respond(404, HTML_HEADERS,
        '<meta charset="UTF-8"><h1>Converter: 路径不对</h1><p>操作界面在 <a href="http://converter.hub/">http://converter.hub/</a></p>');
      return;
    }
    fetchText(parsed.src, function (error, data) {
      if (error || !data) {
        notifyConversion(parsed, false, '拉取源文件失败: ' + (error || 'empty'));
        respond(502, TEXT_HEADERS,
          '# Converter 拉取源文件失败: ' + (error || 'empty') + '\n# ' + parsed.src);
        return;
      }
      try {
        var params = parsed.params;
        params.filename = parsed.filename;
        params.src = parsed.src;
        var result = convert(data, params);
        respond(200, TEXT_HEADERS, result.text); // 成功不弹通知
      } catch (e) {
        notifyConversion(parsed, false, e.message);
        respond(500, TEXT_HEADERS, '# Converter 转换异常: ' + e.message);
      }
    });
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      VERSION: VERSION, parseConverterUrl: parseConverterUrl, isIndexUrl: isIndexUrl, isReloadUrl: isReloadUrl,
      FAVICON_SVG: FAVICON_SVG, isFaviconUrl: isFaviconUrl,
      INDEX_HTML: INDEX_HTML, convert: convert, convertModule: convertModule,
      convertRuleSet: convertRuleSet, detectFormat: detectFormat,
      parseModule: parseModule, emitModule: emitModule, detectPlatform: detectPlatform,
      notify: notify, notifyConversion: notifyConversion, isPreviewRequest: isPreviewRequest,
      isNotifyEnabled: isNotifyEnabled,
      // 兼容旧导出
      convertLoonPlugin: function (text) { return convertModule(text, 'loon', 'surge'); },
      convertQxRewrite: function (text) { return convertModule(text, 'qx', 'surge'); }
    };
  } else {
    main();
  }
})();

})(__converterModule, __converterModule.exports);
const C = __converterModule.exports;

