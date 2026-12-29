// Converter JSON 操作配套脚本 (Quantumult X / Surge / Loon 通用)
// QX: 参数在脚本 URL 的 #hash 里 (encodeURIComponent(JSON))
// Surge/Loon: 参数在 $argument (JSON 字符串)
// cfg: {op, expr, pattern?, enable?}; expr 形如 ("data", {}) / (`jq表达式`)
(function () {
  'use strict';
  var cfg = {};
  try {
    if (typeof $argument !== 'undefined' && $argument) cfg = JSON.parse($argument);
  } catch (e) {}
  if (!cfg.op && typeof $environment !== 'undefined' && $environment && $environment.sourcePath) {
    try {
      var hash = String($environment.sourcePath).split('#').slice(1).join('#');
      if (hash) cfg = JSON.parse(decodeURIComponent(hash));
    } catch (e) {}
  }
  var isQx = typeof $task !== 'undefined' && $task && typeof $task.fetch === 'function';
  function done(arg) { $done(arg); }
  if (cfg.enable === 'false' || cfg.enable === false) { done({}); return; }
  var body = (typeof $response !== 'undefined' && $response && $response.body) || '';
  var reqUrl = (typeof $request !== 'undefined' && $request && $request.url) || '';

  function parseArgs(s) {
    return Function('"use strict";return [' + String(s).slice(1, -1) + '];')();
  }
  function fetchText(url, cb) {
    if (isQx) {
      $task.fetch({ url: url, method: 'GET' }).then(function (r) { cb(null, r && r.body); },
        function (reason) { cb((reason && (reason.error || reason.message)) || 'fetch failed', null); });
    } else if (typeof $httpClient !== 'undefined') {
      $httpClient.get({ url: url, timeout: 30 }, function (err, resp, data) { cb(err || null, data); });
    } else cb('no http client', null);
  }
  function setPath(obj, path, val) {
    var parts = String(path).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
    var cur = obj;
    for (var i = 0; i < parts.length - 1; i++) {
      if (cur[parts[i]] == null) cur[parts[i]] = /^\d+$/.test(parts[i + 1]) ? [] : {};
      cur = cur[parts[i]];
    }
    if (parts.length) cur[parts[parts.length - 1]] = val;
  }
  function delPath(obj, path) {
    var parts = String(path).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
    var cur = obj;
    for (var i = 0; i < parts.length - 1; i++) { if (cur == null) return; cur = cur[parts[i]]; }
    if (cur && parts.length) delete cur[parts[parts.length - 1]];
  }
  // jq 子集: del(.a,.b) / .a = v / .a |= map(select(.f|test("re";"i")|not)) / .a |= map(select(.f=="v"))
  // 多段以 | 连接时逐段尝试; 不支持的段原样放行不报错
  function applyJq(obj, expr) {
    String(expr).split('|').forEach(function (seg) {
      seg = seg.trim();
      var m;
      if ((m = seg.match(/^del\((.+)\)$/))) {
        m[1].split(',').forEach(function (p) {
          p = p.trim().replace(/^\./, '').replace(/\."([^"]+)"/g, '.$1');
          if (p) delPath(obj, p);
        });
        return;
      }
      if ((m = seg.match(/^(\.[\w.]+)\s*\|=\s*map\(select\((\.[\w.]+)\s*\|\s*test\("([^"]+)"(?:;\s*"i")?\)\s*\|\s*not\)\)$/))) {
        filterList(obj, m[1], m[2], function (v) {
          return !(typeof v === 'string' && new RegExp(m[3], 'i').test(v));
        });
        return;
      }
      if ((m = seg.match(/^(\.[\w.]+)\s*\|=\s*map\(select\((\.[\w.]+)\s*==\s*"([^"]+)"\)\)$/))) {
        filterList(obj, m[1], m[2], function (v) { return v === m[3]; });
        return;
      }
      if ((m = seg.match(/^(\.[\w.\[\]]+)\s*=\s*(.+)$/))) {
        try { setPath(obj, m[1].slice(1), Function('return ' + m[2])()); } catch (e) {}
      }
    });
    return obj;
  }
  function filterList(obj, path, field, keep) {
    var parts = path.slice(1).split('.'), cur = obj;
    for (var i = 0; i < parts.length - 1; i++) cur = cur && cur[parts[i]];
    var key = parts[parts.length - 1], f = field.slice(1).split('.');
    if (cur && Array.isArray(cur[key])) {
      cur[key] = cur[key].filter(function (item) {
        var v = item; f.forEach(function (k) { v = v && v[k]; });
        return keep(v);
      });
    }
  }
  function respondMock(type, content, status, base64, headers) {
    var text = typeof content === 'string' ? content : JSON.stringify(content);
    if (base64 && typeof atob === 'function') { try { text = atob(text); } catch (e) {} }
    var hdrs = { 'Content-Type': type === 'json' ? 'application/json' : 'text/plain' };
    (headers || []).forEach(function (h) { hdrs[h.name] = h.value; });
    status = status || 200;
    if (isQx) done({ status: 'HTTP/1.1 ' + status + ' OK', headers: hdrs, body: text });
    else done({ response: { status: status, headers: hdrs, body: text } });
  }

  try {
    var a = cfg.expr ? parseArgs(cfg.expr) : [];
    if (cfg.op === 'url_replace') {
      var m = cfg.pattern ? reqUrl.match(new RegExp(cfg.pattern)) : null;
      var out = String(a[0]).replace(/\$\{urlMatch\.(\d+)\}/g, function (_, n) {
        return m && m[+n] != null ? m[+n] : '';
      }).replace(/\$\{url\}/g, reqUrl);
      done({ url: out }); return;
    }
    if (cfg.op === 'header_set' || cfg.op === 'header_add' || cfg.op === 'header_del') {
      var src = cfg.kind === 'request'
        ? ((typeof $request !== 'undefined' && $request && $request.headers) || {})
        : ((typeof $response !== 'undefined' && $response && $response.headers) || {});
      var hdrs = {};
      Object.keys(src).forEach(function (k) { hdrs[k] = src[k]; });
      if (cfg.op === 'header_del') {
        Object.keys(hdrs).forEach(function (k) {
          if (k.toLowerCase() === String(cfg.header).toLowerCase()) delete hdrs[k];
        });
      } else hdrs[cfg.header] = cfg.value;
      done({ headers: hdrs }); return;
    }
    if (cfg.op === 'mock') { respondMock(a[0], a[1], a[2], a[3], cfg.headers); return; }
    if (cfg.op === 'mock_file') {
      fetchText(a[1], function (err, data) {
        if (err || data == null) { done({}); return; }
        respondMock(a[0], data, a[2], false, cfg.headers);
      });
      return;
    }
    if (cfg.op === 'jq_file') {
      fetchText(a[0], function (err, data) {
        try {
          if (err || !data) { done({}); return; }
          var prog = String(data).replace(/^\s*#.*$/gm, '').trim();
          done({ body: JSON.stringify(applyJq(JSON.parse(body), prog)) });
        } catch (e) { done({}); }
      });
      return;
    }
    if (cfg.op === 'body_replace') { done({ body: body.replace(a[0], a[1]) }); return; }
    var obj = JSON.parse(body);
    if (cfg.op === 'json_replace') {
      if (Array.isArray(a[0])) a[0].forEach(function (p, i) { setPath(obj, p, (a[1] || [])[i]); });
      else setPath(obj, a[0], a[1]);
    } else if (cfg.op === 'json_delete') {
      (Array.isArray(a[0]) ? a[0] : a).forEach(function (p) { delPath(obj, p); });
    } else if (cfg.op === 'jq') {
      obj = applyJq(obj, a[0]);
    } else { done({}); return; }
    done({ body: JSON.stringify(obj) });
  } catch (err) {
    done({});
  }
})();
