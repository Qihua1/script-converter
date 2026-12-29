// Converter - 本地脚本版模块/规则集互转器 (Surge 内运行)
// 拦截 http://converter.hub/ 网页界面; /file/_start_/<源URL>/_end_/<文件名>?type=&target=&source=&policy=
// 拉取源文件实时转换后返回, 全程在手机上完成, 随上游更新。
// 模块互转: Surge(.sgmodule) / Loon(.plugin) / Quantumult X(rewrite) / Shadowrocket(.module)
// 规则集互转: Surge / Loon / QX / Clash
// type: module(默认) | surge-module | loon-plugin | qx-rewrite | shadowrocket-module | rule-set
// target: surge(默认) | loon | qx | shadowrocket | clash(仅规则集)
// source: auto(默认自动识别) | surge | loon | qx | shadowrocket
// 只借鉴 Script Hub 的拦截/链接机制, 转换逻辑为独立实现。
(function () {
  'use strict';

  var JSON_HELPER = 'https://raw.githubusercontent.com/Qihua1/reka-rules/main/modules/blockAds-json.js';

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
      general: [], mapLocal: [], panel: [], warnings: []
    };
  }
  function argDefaultsMap(model) {
    var m = {};
    model.args.forEach(function (a) { m[a.name] = a.default; });
    return m;
  }

  // ---------- 源格式识别 ----------
  function detectFormat(text, filename) {
    var fn = String(filename || '').toLowerCase();
    if (/\.plugin$/.test(fn)) return 'loon';
    if (/\.sgmodule$/.test(fn)) return 'surge';
    if (/\.module$/.test(fn)) return 'shadowrocket';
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
    var parts = line.split(',').map(function (s) { return s.trim(); });
    if (parts.length < 2) return null;
    var type = parts[0].toUpperCase();
    if (type === 'FINAL' || type === 'MATCH') {
      return { type: 'FINAL', value: '', policy: parts[1] || '', extra: parts.slice(2) };
    }
    return { type: type, value: parts[1], policy: parts[2] || '', extra: parts.slice(3) };
  }

  function parseMitmLines(lines, model) {
    (lines || []).forEach(function (raw) {
      var m = raw.trim().match(/^hostname\s*=\s*(.+)$/i);
      if (m) {
        m[1].replace(/%(APPEND|INSERT)%/gi, '').split(',').forEach(function (h) {
          h = h.trim(); if (h && model.mitm.indexOf(h) < 0) model.mitm.push(h);
        });
      }
    });
  }

  // Surge/Shadowrocket [Script] 行: name = type=..., pattern=..., script-path=...
  function parseKvScript(line, model) {
    var m = line.match(/^([^=]+?)\s*=\s*(.+)$/);
    if (!m) { model.warnings.push('Script 未识别: ' + line); return; }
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
      timeout: kv.timeout || '60', enableArg: ''
    };
    var em = s.argument.match(/^enable=\$\{(\w+)\}(?:&(.*))?$/);
    if (em) { s.enableArg = em[1]; s.argument = em[2] || ''; }
    if (type === 'http-request' || type === 'http-response' || type === 'cron' ||
        type === 'network-changed' || type === 'generic') model.scripts.push(s);
    else model.warnings.push('Script 类型未支持(' + type + '): ' + line);
  }

  // ---------- Surge / Shadowrocket 模块解析 ----------
  function parseSurgeLike(text, format) {
    var model = emptyModel();
    var parsed = splitSections(text);
    model.meta = parsed.meta;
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
    (sec['General'] || []).forEach(function (l) { if (!isCommentOrEmpty(l)) model.general.push(toInternal(l.trim())); });
    (sec['Rule'] || []).forEach(function (raw) {
      if (isCommentOrEmpty(raw)) return;
      var r = parseRuleLine(toInternal(raw.trim()));
      if (r) model.rules.push(r); else model.warnings.push('Rule 未识别: ' + raw.trim());
    });
    (sec['URL Rewrite'] || []).forEach(function (raw) {
      if (isCommentOrEmpty(raw)) return;
      var m = raw.trim().match(/^(\S+)\s+(\S+)\s+(302|307|reject(?:-\w+)?)$/i);
      if (m) model.urlRewrite.push({ pattern: m[1], replacement: toInternal(m[2]), code: m[3].toLowerCase() });
      else model.warnings.push('URL Rewrite 未识别: ' + raw.trim());
    });
    (sec['Header Rewrite'] || []).forEach(function (raw) {
      if (isCommentOrEmpty(raw)) return;
      var m = raw.trim().match(/^http-(request|response)\s+(\S+)\s+(header-(?:replace|add|del))\s+(\S+)(?:\s+(.+))?$/);
      if (m) model.headerRewrite.push({ kind: m[1], pattern: m[2], action: m[3], header: m[4], value: toInternal(m[5] || '') });
      else model.warnings.push('Header Rewrite 未识别: ' + raw.trim());
    });
    (sec['Body Rewrite'] || []).forEach(function (raw) {
      if (isCommentOrEmpty(raw)) return;
      var line = raw.trim();
      var jq = line.match(/^http-(request|response)-jq\s+(\S+)\s+(.+)$/);
      if (jq) { model.bodyRewrite.push({ kind: jq[1], pattern: jq[2], jq: toInternal(jq[3]), find: '', replace: '' }); return; }
      var m = line.match(/^http-(request|response)\s+(\S+)\s+(\S+)\s+(.+)$/);
      if (m) model.bodyRewrite.push({ kind: m[1], pattern: m[2], jq: '', find: m[3], replace: toInternal(m[4]) });
      else model.warnings.push('Body Rewrite 未识别: ' + line);
    });
    (sec['Script'] || []).forEach(function (raw) {
      if (!isCommentOrEmpty(raw)) parseKvScript(raw.trim(), model);
    });
    (sec['Host'] || []).forEach(function (l) { if (!isCommentOrEmpty(l)) model.hosts.push(l.trim()); });
    (sec['Map Local'] || []).forEach(function (l) { if (!isCommentOrEmpty(l)) model.mapLocal.push(l.trim()); });
    (sec['Panel'] || []).forEach(function (l) { if (!isCommentOrEmpty(l)) model.panel.push(l.trim()); });
    parseMitmLines(sec['MITM'], model);
    model.sourceFormat = format;
    return model;
  }

  // ---------- Loon 插件解析 ----------
  function parseLoon(text) {
    var model = emptyModel();
    var parsed = splitSections(text);
    model.meta = parsed.meta;
    var sec = parsed.sections;
    (sec['Argument'] || []).forEach(function (raw) {
      if (isCommentOrEmpty(raw)) return;
      var m = raw.trim().match(/^([\w]+)\s*=\s*(switch|select|input)\s*,\s*(.*)$/);
      if (!m) { model.warnings.push('Argument 未识别: ' + raw.trim()); return; }
      var rest = m[3].replace(/,?\s*(tag|desc|type)\s*=.*$/, '');
      var opts = rest.split(',').map(function (s) { return s.trim().replace(/^"|"$/g, ''); }).filter(Boolean);
      model.args.push({ name: m[1], kind: m[2], default: opts[0] || '', options: m[2] === 'select' ? opts : [] });
    });
    (sec['General'] || []).forEach(function (l) { if (!isCommentOrEmpty(l)) model.general.push(l.trim()); });
    (sec['Rule'] || []).forEach(function (raw) {
      if (isCommentOrEmpty(raw)) return;
      var r = parseRuleLine(raw.trim().replace(/\s*,\s*/g, ','));
      if (r) model.rules.push(r); else model.warnings.push('Rule 未识别: ' + raw.trim());
    });
    (sec['Rewrite'] || []).forEach(function (raw) {
      var line = raw.trim();
      if (isCommentOrEmpty(line)) return;
      var v2 = line.match(/^(response|request)\s+if\s+(.+?)\s+then\s+(.+)$/);
      if (v2) {
        var kind = v2[1], cond = v2[2], action = v2[3].trim();
        var um = cond.match(/\$\{url\}\s*~=\s*\/((?:\\.|[^\/])+)\/[a-z]*/);
        var ue = cond.match(/\$\{url\}\s*==\s*"([^"]+)"/);
        var pattern = um ? um[1] : (ue ? '^' + ue[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$' : null);
        var enableM = cond.match(/\$\{(\w+)\}\s*==\s*true/);
        if (!pattern) { model.warnings.push('v2 条件无法转换: ' + line); return; }
        var rj = action.match(/^reject(-200|-img|-dict|-array|-drop)?$/i);
        if (rj) { model.urlRewrite.push({ pattern: pattern, replacement: '-', code: 'reject' + (rj[1] || '') }); return; }
        var rd = action.match(/^redirect\s+(\S+)$/i);
        if (rd) { model.urlRewrite.push({ pattern: pattern, replacement: rd[1], code: '302' }); return; }
        var jr = action.match(/^response\.json\.replace\(\s*"([^"]+)"\s*,\s*(.+)\)$/);
        var jd = action.match(/^response\.json\.delete\(\s*"([^"]+)"\s*\)$/);
        var jq = action.match(/^response\.json\.jq\(\s*(.+)\)$/);
        var br = action.match(/^response\.body\.replace\(\s*\/(.+)\/[a-z]*\s*,\s*"((?:\\.|[^"])*)"\s*\)$/);
        if (jr) model.jsonOps.push({ kind: kind, pattern: pattern, op: 'replace', path: jr[1], value: jr[2].trim(), expr: '', enableArg: enableM ? enableM[1] : '' });
        else if (jd) model.jsonOps.push({ kind: kind, pattern: pattern, op: 'delete', path: jd[1], value: '', expr: '', enableArg: enableM ? enableM[1] : '' });
        else if (jq) model.jsonOps.push({ kind: kind, pattern: pattern, op: 'jq', path: '', value: '', expr: jq[1].trim().replace(/^"|"$/g, '').replace(/^`|`$/g, ''), enableArg: enableM ? enableM[1] : '' });
        else if (br) model.bodyRewrite.push({ kind: kind, pattern: pattern, jq: '', find: br[1], replace: br[2] });
        else model.warnings.push('v2 动作未支持: ' + action);
        return;
      }
      var old = line.match(/^(\S+)\s+(\S+)\s+(302|307|reject(?:-\w+)?)$/i);
      if (old) { model.urlRewrite.push({ pattern: old[1], replacement: old[2], code: old[3].toLowerCase() }); return; }
      model.warnings.push('Rewrite 未识别: ' + line);
    });
    var idx = 0;
    (sec['Script'] || []).forEach(function (raw) {
      var line = raw.trim();
      if (isCommentOrEmpty(line)) return;
      var v2 = line.match(/^(request|response)\s+if\s+(.+?)\s+then\s+script\(([^)]*)\)\s*(?:with\s+(.+))?$/);
      if (v2) {
        var um = v2[2].match(/\$\{url\}\s*~=\s*\/((?:\\.|[^\/])+)\/[a-z]*/);
        if (!um) { model.warnings.push('Script v2 条件无法转换: ' + line); return; }
        var argsPart = v2[3].split(',');
        var withPart = v2[4] || '';
        var tagM = withPart.match(/tag\s*=\s*"?([\w-]+)"?/);
        var enableM = v2[2].match(/\$\{(\w+)\}\s*==\s*true/);
        idx++;
        model.scripts.push({
          name: tagM ? tagM[1] : 'conv' + idx, kind: 'http-' + v2[1], pattern: um[1],
          scriptPath: argsPart[0].trim().replace(/^"|"$/g, ''),
          requiresBody: /requires_body\s*=\s*true/.test(withPart),
          argument: argsPart.slice(1).join(',').trim().replace(/^\{|\}$/g, ''),
          cronexp: '', timeout: '60', enableArg: enableM ? enableM[1] : ''
        });
        return;
      }
      var cron = line.match(/^cron\s+"([^"]+)"\s+then\s+script\(([^)]*)\)(?:\s+with\s+(.+))?$/);
      if (cron) {
        idx++;
        var ctag = (cron[3] || '').match(/tag\s*=\s*"?([\w-]+)"?/);
        model.scripts.push({
          name: ctag ? ctag[1] : 'conv' + idx, kind: 'cron', pattern: '',
          scriptPath: cron[2].split(',')[0].trim().replace(/^"|"$/g, ''),
          requiresBody: false, argument: cron[2].split(',').slice(1).join(',').trim().replace(/^\{|\}$/g, ''),
          cronexp: cron[1], timeout: '60', enableArg: ''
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
        model.scripts.push({
          name: kv.tag || 'conv' + idx, kind: 'http-' + oldS[1], pattern: oldS[2],
          scriptPath: kv['script-path'] || '', requiresBody: kv['requires-body'] === 'true',
          argument: kv.argument || '', cronexp: '', timeout: '60', enableArg: ''
        });
        return;
      }
      model.warnings.push('Script 未识别: ' + line);
    });
    (sec['Host'] || []).forEach(function (l) { if (!isCommentOrEmpty(l)) model.hosts.push(l.trim()); });
    parseMitmLines(sec['Mitm'] || sec['MITM'], model);
    model.sourceFormat = 'loon';
    return model;
  }

  // ---------- QX rewrite 解析 ----------
  function parseQx(text) {
    var model = emptyModel();
    var idx = 0;
    String(text).split(/\r?\n/).forEach(function (raw) {
      var line = raw.trim();
      if (!line) return;
      if (isCommentOrEmpty(line)) {
        var nm = line.match(/^#\s*(?:name|名称)\s*[:：]\s*(.+)$/i);
        if (nm && !model.meta.name) model.meta.name = nm[1].trim();
        return;
      }
      if (/^\[(rewrite_local|rewrite_remote|mitm|filter_local|filter_remote|task_local)\]$/i.test(line)) return;
      var hm = line.match(/^hostname\s*=\s*(.+)$/i);
      if (hm) {
        hm[1].split(',').forEach(function (h) {
          h = h.trim(); if (h && model.mitm.indexOf(h) < 0) model.mitm.push(h);
        });
        return;
      }
      // filter 行: host-suffix, example.com, proxy
      var fm = line.match(/^(host|host-suffix|host-keyword|ip-cidr|ip6-cidr|geoip|user-agent|final)\s*,\s*(.*)$/i);
      if (fm && !/\surl\s/.test(line)) {
        var parts = fm[2].split(',').map(function (s) { return s.trim(); });
        var tmap = { 'host': 'DOMAIN', 'host-suffix': 'DOMAIN-SUFFIX', 'host-keyword': 'DOMAIN-KEYWORD',
          'ip-cidr': 'IP-CIDR', 'ip6-cidr': 'IP-CIDR6', 'geoip': 'GEOIP', 'user-agent': 'USER-AGENT', 'final': 'FINAL' };
        var t = tmap[fm[1].toLowerCase()];
        model.rules.push({ type: t, value: t === 'FINAL' ? '' : (parts[0] || ''),
          policy: (t === 'FINAL' ? parts[0] : parts[1]) || '', extra: [] });
        return;
      }
      var m = line.match(/^(\S+)\s+url\s+(.+)$/);
      if (!m) { model.warnings.push('QX 行未识别: ' + line); return; }
      var pattern = m[1], rest = m[2].trim();
      var rj = rest.match(/^reject(-200|-img|-dict|-array)?$/);
      if (rj) { model.urlRewrite.push({ pattern: pattern, replacement: '-', code: 'reject' + (rj[1] || '') }); return; }
      var rd = rest.match(/^(302|307)\s+(\S+)$/);
      if (rd) { model.urlRewrite.push({ pattern: pattern, replacement: rd[2], code: rd[1] }); return; }
      var hb = rest.match(/^(request|response)-body\s+(\S+)\s+(?:request|response)-body\s+(.+)$/);
      if (hb) { model.bodyRewrite.push({ kind: hb[1], pattern: pattern, jq: '', find: hb[2], replace: hb[3] }); return; }
      var hh = rest.match(/^(request|response)-header\s+(\S+)\s+(?:request|response)-header\s+(.+)$/);
      if (hh) {
        var hp = hh[2].split(':');
        model.headerRewrite.push({ kind: hh[1], pattern: pattern, action: 'header-replace',
          header: hp[0], value: hh[3] });
        return;
      }
      var sc = rest.match(/^script-(request-header|request-body|response-header|response-body|echo-response)\s+(\S+)$/);
      if (sc) {
        idx++;
        var sp = sc[2].split('#');
        model.scripts.push({
          name: 'qx' + idx,
          kind: sc[1].indexOf('response') === 0 ? 'http-response' : 'http-request',
          pattern: pattern, scriptPath: sp[0], requiresBody: /body/.test(sc[1]),
          argument: sp.slice(1).join('#'), cronexp: '', timeout: '60', enableArg: '',
          echo: sc[1] === 'echo-response'
        });
        return;
      }
      model.warnings.push('QX 动作未支持: ' + rest);
    });
    model.sourceFormat = 'qx';
    return model;
  }

  function parseModule(text, source, filename) {
    var fmt = source && source !== 'auto' ? source : detectFormat(text, filename);
    if (fmt === 'loon') return parseLoon(text);
    if (fmt === 'qx') return parseQx(text);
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
      out.push('#!arguments=' + args.map(function (a) { return a.name + ':' + a.default; }).join(','));
    }
    out.push('');
    function sub(s) { return fromInternal(s, target, defaults, warnings); }
    if (model.general.length) {
      out.push('[General]');
      model.general.forEach(function (l) { out.push(sub(l)); });
      out.push('');
    }
    if (model.rules.length) {
      out.push('[Rule]');
      model.rules.forEach(function (r) {
        var policy = r.policy === 'PROXY' ? '{{{proxy_policy}}}' : sub(r.policy);
        out.push(r.type === 'FINAL'
          ? 'FINAL,' + policy + (r.extra.length ? ',' + r.extra.join(',') : '')
          : r.type + ',' + r.value + ',' + policy + (r.extra.length ? ',' + r.extra.join(',') : ''));
      });
      out.push('');
    }
    if (model.urlRewrite.length) {
      out.push('[URL Rewrite]');
      model.urlRewrite.forEach(function (u) {
        out.push(u.pattern + ' ' + sub(u.replacement) + ' ' + u.code);
      });
      out.push('');
    }
    if (model.headerRewrite.length) {
      out.push('[Header Rewrite]');
      model.headerRewrite.forEach(function (h) {
        out.push('http-' + h.kind + ' ' + h.pattern + ' ' + h.action + ' ' + h.header +
          (h.value ? ' ' + sub(h.value) : ''));
      });
      out.push('');
    }
    // jsonOps / bodyRewrite
    var bodyLines = [], scripts = model.scripts.slice(), sIdx = 0;
    model.bodyRewrite.forEach(function (b) {
      if (b.jq) bodyLines.push('http-' + b.kind + '-jq ' + b.pattern + ' ' + sub(b.jq));
      else bodyLines.push('http-' + b.kind + ' ' + b.pattern + ' ' + b.find + ' ' + sub(b.replace));
    });
    model.jsonOps.forEach(function (op) {
      var expr = op.op === 'replace' ? '.' + op.path + ' = ' + op.value
        : op.op === 'delete' ? 'del(.' + op.path + ')' : op.expr;
      if (!op.enableArg) {
        bodyLines.push('http-' + op.kind + '-jq ' + op.pattern + ' ' + sub(expr));
      } else {
        sIdx++;
        scripts.push({ name: 'conv-json' + sIdx, kind: 'http-' + op.kind, pattern: op.pattern,
          scriptPath: JSON_HELPER, requiresBody: true, timeout: '60', enableArg: op.enableArg,
          argument: JSON.stringify({ op: 'jq', expr: '(`' + expr + '`)' }), cronexp: '' });
      }
    });
    if (bodyLines.length) { out.push('[Body Rewrite]'); out.push.apply(out, bodyLines); out.push(''); }
    if (model.mapLocal.length) {
      if (target === 'surge') { out.push('[Map Local]'); out.push.apply(out, model.mapLocal); out.push(''); }
      else warnings.push('Map Local 在 ' + label + ' 无对应写法, 已省略 ' + model.mapLocal.length + ' 条');
    }
    if (scripts.length) {
      out.push('[Script]');
      scripts.forEach(function (s) {
        var argument = s.argument || '';
        if (s.enableArg) argument = 'enable=${' + s.enableArg + '}' + (argument ? '&' + argument : '');
        if (s.kind === 'cron') {
          out.push(s.name + ' = type=cron, cronexp="' + s.cronexp + '", timeout=' + (s.timeout || 60) +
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
      else warnings.push('Panel 仅 Surge 支持, 已省略');
    }
    if (model.hosts.length) { out.push('[Host]'); out.push.apply(out, model.hosts); out.push(''); }
    if (model.mitm.length) {
      out.push('[MITM]');
      out.push('hostname = %APPEND% ' + model.mitm.join(', '));
      out.push('');
    }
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
    out.push('');
    if (model.args.length) {
      out.push('[Argument]');
      model.args.forEach(function (a) {
        if (a.kind === 'switch') out.push(a.name + ' = switch,' + (a.default || 'true') + ',tag=' + a.name);
        else if (a.kind === 'select' && a.options.length) out.push(a.name + ' = select,' + a.options.join(',') + ',tag=' + a.name);
        else out.push(a.name + ' = input,"' + (a.default || '') + '",tag=' + a.name);
      });
      out.push('');
    }
    if (model.general.length) { out.push('[General]'); out.push.apply(out, model.general); out.push(''); }
    if (model.rules.length) {
      out.push('[Rule]');
      var coerced = 0;
      model.rules.forEach(function (r) {
        var policy = r.policy;
        if (policy === '${proxy_policy}') policy = 'PROXY';
        if (['DIRECT', 'REJECT', 'PROXY'].indexOf(policy) < 0) { policy = 'PROXY'; coerced++; }
        out.push(r.type === 'FINAL' ? 'FINAL,' + policy
          : r.type + ',' + r.value + ',' + policy + (r.extra.length ? ',' + r.extra.join(',') : ''));
      });
      if (coerced) warnings.push('Loon 插件规则策略只能 DIRECT/REJECT/PROXY, ' + coerced + ' 条已改为 PROXY');
      out.push('');
    }
    var rewrite = [];
    model.urlRewrite.forEach(function (u) {
      rewrite.push(u.pattern + ' ' + u.replacement + ' ' + u.code);
    });
    model.jsonOps.forEach(function (op) {
      var cond = (op.enableArg ? '${' + op.enableArg + '} == true && ' : '') +
        '${url} ~= /' + op.pattern + '/';
      var action = op.op === 'replace' ? 'response.json.replace("' + op.path + '", ' + op.value + ')'
        : op.op === 'delete' ? 'response.json.delete("' + op.path + '")'
        : 'response.json.jq(`' + op.expr + '`)';
      rewrite.push(op.kind + ' if ' + cond + ' then ' + action);
    });
    model.bodyRewrite.forEach(function (b) {
      if (b.jq) {
        rewrite.push(b.kind + ' if ${url} ~= /' + b.pattern + '/ then response.json.jq(`' + b.jq + '`)');
      } else {
        rewrite.push(b.kind + ' if ${url} ~= /' + b.pattern + '/ then response.body.replace(/' +
          b.find + '/, "' + String(b.replace).replace(/"/g, '\\"') + '")');
      }
    });
    model.headerRewrite.forEach(function (h) {
      rewrite.push(h.kind + ' if ${url} ~= /' + h.pattern + '/ then ' + h.kind +
        '.header.replace("' + h.header + '", "' + String(h.value).replace(/"/g, '\\"') + '")');
    });
    if (rewrite.length) { out.push('[Rewrite]'); out.push.apply(out, rewrite); out.push(''); }
    if (model.scripts.length) {
      out.push('[Script]');
      model.scripts.forEach(function (s) {
        if (s.kind === 'cron') {
          out.push('cron "' + s.cronexp + '" then script("' + s.scriptPath + '"' +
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
    if (model.mapLocal.length) warnings.push('Map Local 在 Loon 无对应写法, 已省略 ' + model.mapLocal.length + ' 条');
    if (model.panel.length) warnings.push('Panel 仅 Surge 支持, 已省略');
    if (model.mitm.length) {
      out.push('[Mitm]');
      out.push('hostname = ' + model.mitm.join(', '));
      out.push('');
    }
    return finish(out, warnings);
  }

  // ---------- 生成: Quantumult X ----------
  function emitQx(model) {
    var warnings = model.warnings.slice();
    var defaults = argDefaultsMap(model);
    function sub(s) { return fromInternal(s, 'qx', defaults, warnings); }
    var out = [];
    out.push('# ' + (model.meta.name || 'Converted Rewrite'));
    if (model.meta.desc) out.push('# ' + model.meta.desc);
    out.push('# 由 Converter 本地转译');
    if (model.mitm.length) out.push('hostname = ' + model.mitm.join(', '));
    out.push('');
    if (model.rules.length) {
      out.push('[filter_local]');
      var qm = { 'DOMAIN': 'host', 'DOMAIN-SUFFIX': 'host-suffix', 'DOMAIN-KEYWORD': 'host-keyword',
        'IP-CIDR': 'ip-cidr', 'IP-CIDR6': 'ip6-cidr', 'GEOIP': 'geoip', 'USER-AGENT': 'user-agent', 'FINAL': 'final' };
      model.rules.forEach(function (r) {
        var policy = r.policy === 'PROXY' || r.policy === '${proxy_policy}' ? 'proxy' : sub(r.policy).toLowerCase();
        if (qm[r.type]) out.push(qm[r.type] + (r.value ? ', ' + r.value : '') + ', ' + policy);
        else warnings.push('QX filter 不支持规则类型 ' + r.type + ': ' + r.value);
      });
      out.push('');
      out.push('[rewrite_local]');
    }
    model.urlRewrite.forEach(function (u) {
      if (/^reject/.test(u.code)) out.push(u.pattern + ' url ' + u.code);
      else out.push(u.pattern + ' url ' + u.code + ' ' + sub(u.replacement));
    });
    model.bodyRewrite.forEach(function (b) {
      if (b.jq) { warnings.push('QX 无 jq body rewrite, 已省略: ' + b.pattern); return; }
      out.push(b.pattern + ' url ' + b.kind + '-body ' + b.find + ' ' + b.kind + '-body ' + sub(b.replace));
    });
    model.headerRewrite.forEach(function (h) {
      out.push(h.pattern + ' url ' + h.kind + '-header ' + h.header + ' ' + h.kind + '-header ' + sub(h.value));
    });
    model.jsonOps.forEach(function (op) {
      warnings.push('QX 无 JSON 字段操作写法, 已省略: ' + op.pattern + ' (' + op.op + ' ' + (op.path || op.expr) + ')');
    });
    model.scripts.forEach(function (s) {
      if (s.kind === 'cron') {
        out.push('# cron 脚本需在 QX [task_local] 添加: ' + s.cronexp + ' ' + s.scriptPath + ', tag=' + s.name);
        warnings.push('cron 脚本已转为注释, 需手动加到 [task_local]: ' + s.name);
        return;
      }
      var action = s.echo ? 'script-echo-response'
        : 'script-' + (s.kind === 'http-response' ? 'response' : 'request') + '-' + (s.requiresBody ? 'body' : 'header');
      var arg = s.argument ? '#' + sub(s.argument) : '';
      if (s.enableArg) warnings.push('QX 无开关参数, 脚本 ' + s.name + ' 将常开');
      out.push(s.pattern + ' url ' + action + ' ' + s.scriptPath + arg);
    });
    if (model.hosts.length) warnings.push('Host 映射在 QX 重写文件无对应写法, 已省略 ' + model.hosts.length + ' 条');
    if (model.mapLocal.length) warnings.push('Map Local 在 QX 无对应写法, 已省略 ' + model.mapLocal.length + ' 条');
    if (model.panel.length) warnings.push('Panel 仅 Surge 支持, 已省略');
    out.push('');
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

  function emitModule(model, target) {
    if (target === 'loon') return emitLoon(model);
    if (target === 'qx') return emitQx(model);
    return emitSurgeLike(model, target === 'shadowrocket' ? 'shadowrocket' : 'surge');
  }

  function convertModule(text, source, target, filename) {
    var model = parseModule(text, source, filename);
    var result = emitModule(model, target || 'surge');
    result.sourceFormat = model.sourceFormat;
    result.target = target || 'surge';
    return result;
  }

  // ---------- 规则集互转 ----------
  function parseRuleSet(text) {
    var rules = [], warnings = [];
    String(text).split(/\r?\n/).forEach(function (raw) {
      var line = raw.trim();
      if (isCommentOrEmpty(line) || line === 'payload:') return;
      line = line.replace(/^-\s*/, '').replace(/^["']|["']$/g, '');
      var parts = line.split(',').map(function (s) { return s.trim(); });
      var t = (parts[0] || '').toUpperCase();
      var map = {
        'DOMAIN': 'DOMAIN', 'HOST': 'DOMAIN',
        'DOMAIN-SUFFIX': 'DOMAIN-SUFFIX', 'HOST-SUFFIX': 'DOMAIN-SUFFIX',
        'DOMAIN-KEYWORD': 'DOMAIN-KEYWORD', 'HOST-KEYWORD': 'DOMAIN-KEYWORD',
        'IP-CIDR': 'IP-CIDR', 'IP6-CIDR': 'IP-CIDR6', 'IP-CIDR6': 'IP-CIDR6',
        'GEOIP': 'GEOIP', 'USER-AGENT': 'USER-AGENT', 'FINAL': 'FINAL', 'MATCH': 'FINAL'
      };
      if (map[t]) {
        var extra = parts.slice(2).filter(function (p) { return p === 'no-resolve'; });
        rules.push({ type: map[t], value: map[t] === 'FINAL' ? '' : (parts[1] || ''), extra: extra });
      } else if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(line)) {
        rules.push({ type: 'DOMAIN-SUFFIX', value: line.replace(/^\./, ''), extra: [] });
      } else {
        warnings.push('规则未识别: ' + line);
      }
    });
    return { rules: rules, warnings: warnings };
  }

  function emitRuleSet(rules, target, policy) {
    policy = policy || 'PROXY';
    var lines = [];
    rules.forEach(function (r) {
      if (target === 'qx') {
        var qm = { 'DOMAIN': 'host', 'DOMAIN-SUFFIX': 'host-suffix', 'DOMAIN-KEYWORD': 'host-keyword',
          'IP-CIDR': 'ip-cidr', 'IP-CIDR6': 'ip6-cidr', 'GEOIP': 'geoip', 'USER-AGENT': 'user-agent', 'FINAL': 'final' };
        lines.push(qm[r.type] + (r.value ? ', ' + r.value : '') + ', ' + policy.toLowerCase());
      } else if (target === 'clash') {
        lines.push('  - ' + (r.type === 'FINAL' ? 'MATCH' : r.type) + (r.value ? ',' + r.value : '') + ',' + policy +
          (r.extra.length ? ',' + r.extra.join(',') : ''));
      } else { // surge / loon / shadowrocket 集内格式相同, 不带策略
        if (r.type === 'FINAL') return;
        lines.push(r.type + ',' + r.value + (r.extra.length ? ',' + r.extra.join(',') : ''));
      }
    });
    if (target === 'clash') lines.unshift('payload:');
    return lines.join('\n') + '\n';
  }

  function convertRuleSet(text, target, policy) {
    var p = parseRuleSet(text);
    return { text: emitRuleSet(p.rules, target || 'surge', policy), warnings: p.warnings, count: p.rules.length };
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
      'qx-rewrite': 'qx', 'shadowrocket-module': 'shadowrocket' };
    if (!target && typeTarget[type]) target = typeTarget[type];
    if (!target) target = 'surge';
    return convertModule(text, source, target, params.filename);
  }

  // ---------- 网页操作界面 ----------
  var INDEX_HTML = [
'<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">',
'<meta name="viewport" content="width=device-width,initial-scale=1">',
'<title>Converter 本地互转器</title><style>',
':root{--bg:#f5f5f7;--card:#fff;--text:#1d1d1f;--muted:#86868b;--border:#d2d2d7;--accent:#0071e3;--green:#34c759;--chip:#eef2f7}',
'@media(prefers-color-scheme:dark){:root{--bg:#000;--card:#1c1c1e;--text:#f5f5f7;--muted:#98989f;--border:#38383a;--chip:#2c2c2e}}',
'*{box-sizing:border-box}body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;margin:0;padding:20px 14px 40px;background:var(--bg);color:var(--text)}',
'.wrap{max-width:680px;margin:0 auto}h1{font-size:26px;margin:8px 0 4px;letter-spacing:-.02em}',
'.sub{color:var(--muted);font-size:13px;line-height:1.6;margin-bottom:18px}',
'.card{background:var(--card);border-radius:18px;padding:20px;box-shadow:0 2px 14px rgba(0,0,0,.07);margin-bottom:14px}',
'.card h2{font-size:13px;margin:0 0 12px;color:var(--muted);font-weight:700;letter-spacing:.06em}',
'label{display:block;font-size:13px;font-weight:600;margin:14px 0 6px}label:first-of-type{margin-top:0}',
'input,select,textarea{width:100%;padding:11px 12px;border:1px solid var(--border);border-radius:11px;font-size:15px;background:var(--card);color:var(--text);-webkit-appearance:none}',
'textarea{height:96px;word-break:break-all;font-size:13px;line-height:1.5;resize:vertical}',
'.row{display:flex;gap:12px}.row>div{flex:1;min-width:0}',
'.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}',
'.chip{border:0;background:var(--chip);color:var(--text);border-radius:999px;padding:7px 13px;font-size:13px;cursor:pointer}',
'.btns{display:flex;gap:12px;margin-top:16px;flex-wrap:wrap}',
'button.main{flex:1;min-width:140px;padding:13px;border:0;border-radius:12px;font-size:15px;font-weight:600;cursor:pointer;color:#fff}',
'#copy{background:var(--accent)}#import{background:var(--green)}',
'.tip{color:var(--muted);font-size:12px;line-height:1.7;margin-top:12px}',
'.arrow{text-align:center;color:var(--muted);font-size:18px;margin:-4px 0 10px}',
'</style></head><body><div class="wrap">',
'<h1>Converter 本地互转器</h1>',
'<div class="sub">Surge / Loon / Quantumult X / Shadowrocket 模块互转，规则集互转 Clash。转换在手机本地完成，链接每次拉取时实时拉上游源文件转换，随上游更新。</div>',
'<div class="card"><h2>源文件</h2>',
'<label>源链接</label><input id="src" placeholder="https://raw.githubusercontent.com/.../blockAds.plugin" autocomplete="off" autocapitalize="off">',
'<div class="chips"><button class="chip" data-ex="https://raw.githubusercontent.com/fmz200/wool_scripts/main/Loon/plugin/blockAds.plugin">示例: 广告拦截合集 (Loon)</button>',
'<button class="chip" data-ex="https://raw.githubusercontent.com/Qihua1/reka-rules/main/rules/Bigo.list">示例: Bigo 规则集</button></div>',
'<div class="row"><div><label>类型</label><select id="type"><option value="module">模块 / 重写</option><option value="rule-set">规则集</option></select></div>',
'<div><label>源格式</label><select id="source"><option value="auto">自动识别</option><option value="surge">Surge</option><option value="loon">Loon</option><option value="qx">Quantumult X</option><option value="shadowrocket">Shadowrocket</option></select></div></div>',
'</div><div class="arrow">↓</div>',
'<div class="card"><h2>目标</h2>',
'<div class="row"><div><label>目标格式</label><select id="target">',
'<option value="surge">Surge (.sgmodule)</option><option value="loon">Loon (.plugin)</option>',
'<option value="qx">Quantumult X</option><option value="shadowrocket">Shadowrocket (.module)</option>',
'<option value="clash">Clash (仅规则集)</option></select></div>',
'<div><label>策略（规则集转 QX/Clash）</label><input id="policy" placeholder="PROXY" autocomplete="off"></div></div>',
'<label>生成链接</label><textarea id="out" readonly placeholder="填入源链接后自动生成"></textarea>',
'<div class="btns"><button class="main" id="copy">一键复制</button><button class="main" id="import">一键导入</button></div>',
'<div class="tip" id="tip"></div></div>',
'<div class="tip">转换不了的行不会静默丢失，会以注释附在产物末尾「Converter 警告」。QX 无参数/开关机制，参数会用默认值代入。</div>',
'</div><script>',
'var $=function(id){return document.getElementById(id);};',
'var EXT={surge:".sgmodule",loon:".plugin",qx:".conf",shadowrocket:".module",clash:".yaml"};',
'var TIPS={surge:"在 Surge 模块页安装此链接，或点一键导入。",loon:"在 Loon 插件页安装此链接，或点一键导入。",',
'qx:"在 Quantumult X 以重写/分流资源订阅此链接，或点一键导入。",shadowrocket:"在 Shadowrocket 模块页安装此链接，或点一键导入。",',
'clash:"Clash 无一键导入，复制链接到配置的 rule-providers 引用。"};',
'function gen(){var src=$("src").value.trim(),type=$("type").value,target=$("target").value,',
'source=$("source").value,policy=$("policy").value.trim();',
'if(type==="module"&&target==="clash")target="surge";',
'var name=(src.split("/").pop()||"converted").split("?")[0].replace(/\\.[^.]+$/,"")||"converted";',
'name+=type==="rule-set"?(target==="clash"?".yaml":".list"):EXT[target];',
'var q="?type="+type+"&target="+target+(source!=="auto"?"&source="+source:"")+(policy?"&policy="+encodeURIComponent(policy):"");',
'var link=src?("http://converter.hub/file/_start_/"+src+"/_end_/"+name+q):"";',
'$("out").value=link;$("tip").textContent=link?TIPS[target]:"";',
'$("import").textContent="一键导入 "+({surge:"Surge",loon:"Loon",qx:"Quantumult X",shadowrocket:"Shadowrocket",clash:""}[target]||"");',
'$("import").style.display=target==="clash"?"none":"";return link;}',
'["src","type","target","source","policy"].forEach(function(id){$(id).addEventListener("input",gen);$(id).addEventListener("change",gen);});',
'document.querySelectorAll(".chip").forEach(function(c){c.onclick=function(){$("src").value=c.getAttribute("data-ex");gen();};});',
'$("copy").onclick=function(){var l=gen();if(!l)return;var t=$("out");t.select();',
'if(navigator.clipboard)navigator.clipboard.writeText(l);else document.execCommand("copy");',
'this.textContent="已复制 ✓";var b=this;setTimeout(function(){b.textContent="一键复制";},1500);};',
'$("import").onclick=function(){var l=gen();if(!l)return;var target=$("target").value,type=$("type").value;',
'var enc=encodeURIComponent(l);',
'if(target==="surge")location.href="surge:///install-module?url="+enc;',
'else if(target==="loon")location.href="loon://import?plugin="+enc;',
'else if(target==="shadowrocket")location.href="shadowrocket://install?module="+enc;',
'else if(target==="qx"){var key=type==="rule-set"?"filter_remote":"rewrite_remote";',
'var res={};res[key]=[l+", tag=Converter"];',
'location.href="quantumult-x:///add-resource?remote-resource="+encodeURIComponent(JSON.stringify(res));}};',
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

  function main() {
    var url = (typeof $request !== 'undefined' && $request.url) || '';
    if (isReloadUrl(url)) {
      respond(200, HTML_HEADERS,
        '<meta charset="UTF-8"><h1>Converter 已就绪</h1><p>更新模块后若页面没变化, 请杀掉代理软件后台重新打开, 再访问 <a href="http://converter.hub/">converter.hub</a>。</p>');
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
        respond(502, TEXT_HEADERS,
          '# Converter 拉取源文件失败: ' + (error || 'empty') + '\n# ' + parsed.src);
        return;
      }
      try {
        var params = parsed.params;
        params.filename = parsed.filename;
        var result = convert(data, params);
        respond(200, TEXT_HEADERS, result.text);
      } catch (e) {
        respond(500, TEXT_HEADERS, '# Converter 转换异常: ' + e.message);
      }
    });
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      parseConverterUrl: parseConverterUrl, isIndexUrl: isIndexUrl, isReloadUrl: isReloadUrl,
      INDEX_HTML: INDEX_HTML, convert: convert, convertModule: convertModule,
      convertRuleSet: convertRuleSet, detectFormat: detectFormat,
      parseModule: parseModule, emitModule: emitModule, detectPlatform: detectPlatform,
      // 兼容旧导出
      convertLoonPlugin: function (text) { return convertModule(text, 'loon', 'surge'); },
      convertQxRewrite: function (text) { return convertModule(text, 'qx', 'surge'); }
    };
  } else {
    main();
  }
})();
