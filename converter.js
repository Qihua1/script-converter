// Converter - 本地脚本版模块/规则集转换器 (Surge)
// 拦截 http://converter.hub/file/_start_/ (converter.local 为兼容别名) <源URL>/_end_/<文件名>?type=...&target=...
// 拉取源文件, 转换后直接返回, 转换全程在手机上完成。
// type: surge-module (Loon plugin / QX rewrite 自动识别) | rule-set
// target: surge (默认) | loon | qx | clash (rule-set 时有效)
(function () {
  'use strict';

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

  // 解析 converter.local 链接 -> {src, filename, params} 或 null
  function parseConverterUrl(url) {
    var m = String(url || '').match(/^https?:\/\/converter\.(?:hub|local)\/file\/_start_\/(.+?)\/_end_\/([^?#]+)(?:\?([^#]*))?/);
    if (!m) return null;
    var src = m[1];
    try { src = decodeURIComponent(src); } catch (e) {}
    // 源 URL 里可能带自己的 query, 已被 _end_ 界定, 无需处理
    return { src: src, filename: m[2], params: parseQuery(m[3] || '') };
  }

  function splitSections(text) {
    var meta = {}, sections = {}, order = [], cur = null;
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
      if (cur) sections[cur].push(raw);
    });
    return { meta: meta, sections: sections, order: order };
  }

  function isCommentOrEmpty(line) {
    var t = line.trim();
    return !t || t[0] === '#' || t[0] === ';' || t.indexOf('//') === 0;
  }

  // ${name} -> {{{name}}} (Surge 参数注入)
  function subArgs(s) {
    return String(s).replace(/\$\{(\w+)\}/g, '{{{$1}}}');
  }

  // ---------- Loon plugin -> Surge module ----------
  function convertLoonPlugin(text, opts) {
    opts = opts || {};
    var parsed = splitSections(text);
    var meta = parsed.meta, sec = parsed.sections;
    var warnings = [];
    var out = [];
    out.push('#!name=' + (meta.name || 'Converted Module') + ' (Surge转译)');
    if (meta.author) out.push('#!author=' + meta.author);
    if (meta.icon) out.push('#!icon=' + meta.icon);
    out.push('#!desc=由 Converter 本地转译自 Loon 插件' + (meta.desc ? ' | ' + meta.desc : ''));

    // Argument -> #!arguments
    var argDefaults = [];
    (sec['Argument'] || []).forEach(function (raw) {
      if (isCommentOrEmpty(raw)) return;
      var m = raw.trim().match(/^([\w]+)\s*=\s*(switch|select|input)\s*,\s*(.*)$/);
      if (!m) { warnings.push('Argument 未识别: ' + raw.trim()); return; }
      var rest = m[3].replace(/,?\s*(tag|desc|type)\s*=.*$/, '');
      var first = rest.split(',')[0].trim().replace(/^"|"$/g, '');
      argDefaults.push(m[1] + ':' + first);
    });
    // PROXY 占位策略参数
    var hasProxy = (sec['Rule'] || []).some(function (l) { return /,\s*PROXY\s*$/.test(l.trim()); });
    if (hasProxy) argDefaults.unshift('proxy_policy:REJECT');
    if (argDefaults.length) out.push('#!arguments=' + argDefaults.join(','));
    out.push('');

    // Rule
    var rules = [];
    (sec['Rule'] || []).forEach(function (raw) {
      if (isCommentOrEmpty(raw)) { if (raw.trim()) rules.push(raw.trim()); return; }
      var line = raw.trim().replace(/\s*,\s*/g, ',');
      line = line.replace(/,PROXY$/, ',{{{proxy_policy}}}');
      rules.push(subArgs(line));
    });
    if (rules.length) { out.push('[Rule]'); out.push.apply(out, rules); out.push(''); }

    // Rewrite: 旧式 + Loon v2
    var urlRewrite = [], bodyRewrite = [], scripts = [], scriptIdx = 0;
    var jsonHelper = opts.jsonHelperUrl || 'https://raw.githubusercontent.com/Qihua1/reka-rules/main/modules/blockAds-json.js';
    (sec['Rewrite'] || []).forEach(function (raw) {
      var line = raw.trim();
      if (isCommentOrEmpty(line)) return;
      // Loon v2: response|request if <cond> then <action>
      var v2 = line.match(/^(response|request)\s+if\s+(.+?)\s+then\s+(.+)$/);
      if (v2) {
        var kind = v2[1], cond = v2[2], action = v2[3].trim();
        var um = cond.match(/\$\{url\}\s*~=\s*\/((?:\\.|[^\/])+)\/[a-z]*/);
        var ue = cond.match(/\$\{url\}\s*==\s*"([^"]+)"/);
        var pattern = um ? um[1] : (ue ? '^' + ue[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$' : null);
        var enableM = cond.match(/\$\{(\w+)\}\s*==\s*true/);
        if (!pattern) { warnings.push('v2 条件无法转换: ' + line); return; }
        // reject 系列
        var rj = action.match(/^reject(-200|-img|-dict|-array|-drop)?$/i);
        if (rj) { urlRewrite.push(pattern + ' - reject' + (rj[1] || '')); return; }
        var rd = action.match(/^redirect\s+(\S+)$/i);
        if (rd) { urlRewrite.push(pattern + ' ' + subArgs(rd[1]) + ' 302'); return; }
        // json.replace("path", value) -> Body Rewrite jq (无开关时) / 脚本兜底 (带开关)
        var jr = action.match(/^response\.json\.replace\(\s*"([^"]+)"\s*,\s*(.+)\)$/);
        var jd = action.match(/^response\.json\.delete\(\s*"([^"]+)"\s*\)$/);
        var jq = action.match(/^response\.json\.jq\(\s*(.+)\)$/);
        var jqExpr = null;
        if (jr) jqExpr = '.' + jr[1] + ' = ' + subArgs(jr[2].trim());
        else if (jd) jqExpr = 'del(.' + jd[1] + ')';
        else if (jq) jqExpr = subArgs(jq[1].trim().replace(/^"|"$/g, '').replace(/^`|`$/g, ''));
        if (jqExpr && !enableM) {
          bodyRewrite.push('http-response-jq ' + pattern + ' ' + jqExpr);
          return;
        }
        if (jqExpr && enableM) {
          scriptIdx++;
          scripts.push('conv' + scriptIdx + ' = type=http-' + kind + ', pattern=' + pattern +
            ', requires-body=true, timeout=60, script-path=' + jsonHelper +
            ', argument=' + JSON.stringify({ op: 'jq', expr: '(`' + jqExpr + '`)', enable: '{{{' + enableM[1] + '}}}' }));
          return;
        }
        warnings.push('v2 动作未支持: ' + action);
        return;
      }
      // 旧式: <regex> <替换> <302|307|reject...>
      var old = line.match(/^(\S+)\s+(\S+)\s+(302|307|reject(?:-\w+)?)$/i);
      if (old) {
        urlRewrite.push(old[1] + ' ' + (old[2] === '-' ? '-' : subArgs(old[2])) + ' ' + old[3]);
        return;
      }
      warnings.push('Rewrite 未识别: ' + line);
    });
    if (urlRewrite.length) { out.push('[URL Rewrite]'); out.push.apply(out, urlRewrite); out.push(''); }
    if (bodyRewrite.length) { out.push('[Body Rewrite]'); out.push.apply(out, bodyRewrite); out.push(''); }

    // Script: v2 与旧式
    (sec['Script'] || []).forEach(function (raw) {
      var line = raw.trim();
      if (isCommentOrEmpty(line)) return;
      var v2 = line.match(/^(request|response)\s+if\s+(.+?)\s+then\s+script\(([^)]*)\)\s*(?:with\s+(.+))?$/);
      if (v2) {
        var cond = v2[2];
        var um = cond.match(/\$\{url\}\s*~=\s*\/((?:\\.|[^\/])+)\/[a-z]*/);
        if (!um) { warnings.push('Script v2 条件无法转换: ' + line); return; }
        var argsPart = v2[3].split(',');
        var path = argsPart[0].trim().replace(/^"|"$/g, '');
        var withPart = v2[4] || '';
        var rb = /requires_body\s*=\s*true/.test(withPart);
        var tagM = withPart.match(/tag\s*=\s*"?([\w-]+)"?/);
        scriptIdx++;
        var name = tagM ? tagM[1] : 'conv' + scriptIdx;
        var enableM = cond.match(/\$\{(\w+)\}\s*==\s*true/);
        var argStr = argsPart.slice(1).join(',').trim();
        var argument = enableM ? 'enable={{ {' + enableM[1] + '} }}'.replace(/ /g, '') : '';
        if (argStr) argument = (argument ? argument + '&' : '') + subArgs(argStr.replace(/^\{|\}$/g, ''));
        scripts.push(name + ' = type=http-' + v2[1] + ', pattern=' + um[1] +
          (rb ? ', requires-body=true' : '') + ', timeout=60, script-path=' + path +
          (argument ? ', argument=' + argument : ''));
        return;
      }
      var cron = line.match(/^cron\s+"([^"]+)"\s+then\s+script\(([^)]*)\)/);
      if (cron) {
        scriptIdx++;
        scripts.push('conv' + scriptIdx + ' = type=cron, cronexp="' + cron[1] + '", timeout=60, script-path=' +
          cron[2].split(',')[0].trim().replace(/^"|"$/g, ''));
        return;
      }
      // 旧式: http-request <regex> script-path=..., requires-body=true, tag=
      var oldS = line.match(/^http-(request|response)\s+(\S+)\s+(.+)$/);
      if (oldS) {
        var kv = {};
        oldS[3].split(',').forEach(function (p) {
          var i = p.indexOf('='); if (i > 0) kv[p.slice(0, i).trim()] = p.slice(i + 1).trim();
        });
        scriptIdx++;
        scripts.push((kv.tag || 'conv' + scriptIdx) + ' = type=http-' + oldS[1] + ', pattern=' + oldS[2] +
          (kv['requires-body'] === 'true' ? ', requires-body=true' : '') +
          ', timeout=60, script-path=' + (kv['script-path'] || '') +
          (kv.argument ? ', argument=' + subArgs(kv.argument) : ''));
        return;
      }
      warnings.push('Script 未识别: ' + line);
    });
    if (scripts.length) { out.push('[Script]'); out.push.apply(out, scripts); out.push(''); }

    // Host
    var hosts = (sec['Host'] || []).filter(function (l) { return !isCommentOrEmpty(l); });
    if (hosts.length) { out.push('[Host]'); out.push.apply(out, hosts.map(function (l) { return l.trim(); })); out.push(''); }

    // Mitm -> MITM
    var mitmHosts = [];
    ['Mitm', 'MITM'].forEach(function (k) {
      (sec[k] || []).forEach(function (raw) {
        var m = raw.trim().match(/^hostname\s*=\s*(.+)$/i);
        if (m) mitmHosts.push.apply(mitmHosts, m[1].split(',').map(function (s) { return s.trim(); }).filter(Boolean));
      });
    });
    if (mitmHosts.length) {
      out.push('[MITM]');
      out.push('hostname = %APPEND% ' + mitmHosts.join(', '));
      out.push('');
    }

    if (warnings.length) {
      out.push('# --- Converter 警告 (' + warnings.length + ' 条未转换) ---');
      warnings.forEach(function (w) { out.push('# ' + w); });
    }
    return { text: out.join('\n'), warnings: warnings };
  }

  // ---------- QX rewrite -> Surge module ----------
  function convertQxRewrite(text, opts) {
    var warnings = [], urlRewrite = [], bodyRewrite = [], headerRewrite = [], scripts = [], hosts = [];
    var idx = 0;
    String(text).split(/\r?\n/).forEach(function (raw) {
      var line = raw.trim();
      if (isCommentOrEmpty(line)) return;
      var hm = line.match(/^hostname\s*=\s*(.+)$/i);
      if (hm) { hosts.push.apply(hosts, hm[1].split(',').map(function (s) { return s.trim(); }).filter(Boolean)); return; }
      var m = line.match(/^(\S+)\s+url\s+(.+)$/);
      if (!m) { warnings.push('QX 行未识别: ' + line); return; }
      var pattern = m[1], rest = m[2].trim();
      var rj = rest.match(/^reject(-200|-img|-dict|-array)?$/);
      if (rj) { urlRewrite.push(pattern + ' - reject' + (rj[1] || '')); return; }
      var rd = rest.match(/^(302|307)\s+(\S+)$/);
      if (rd) { urlRewrite.push(pattern + ' ' + rd[2] + ' ' + rd[1]); return; }
      var hb = rest.match(/^(request|response)-body\s+(\S+)\s+(?:request|response)-body\s+(.+)$/);
      if (hb) { bodyRewrite.push('http-' + hb[1] + ' ' + pattern + ' ' + hb[2] + ' ' + hb[3]); return; }
      var hh = rest.match(/^request-header\s+(\S+)\s+request-header\s+(.+)$/);
      if (hh) { headerRewrite.push('http-request ' + pattern + ' header-replace ' + hh[1] + ' ' + hh[2]); return; }
      var sc = rest.match(/^script-(request-header|request-body|response-header|response-body|echo-response)\s+(\S+)$/);
      if (sc) {
        idx++;
        var kind = sc[1].indexOf('response') === 0 ? 'response' : 'request';
        var rb = /body/.test(sc[1]);
        scripts.push('qx' + idx + ' = type=http-' + kind + ', pattern=' + pattern +
          (rb ? ', requires-body=true' : '') + ', timeout=60, script-path=' + sc[2]);
        return;
      }
      warnings.push('QX 动作未支持: ' + rest);
    });
    var out = ['#!name=QX Rewrite (Surge转译)', '#!desc=由 Converter 本地转译自 Quantumult X 重写', ''];
    if (urlRewrite.length) { out.push('[URL Rewrite]'); out.push.apply(out, urlRewrite); out.push(''); }
    if (headerRewrite.length) { out.push('[Header Rewrite]'); out.push.apply(out, headerRewrite); out.push(''); }
    if (bodyRewrite.length) { out.push('[Body Rewrite]'); out.push.apply(out, bodyRewrite); out.push(''); }
    if (scripts.length) { out.push('[Script]'); out.push.apply(out, scripts); out.push(''); }
    if (hosts.length) { out.push('[MITM]'); out.push('hostname = %APPEND% ' + hosts.join(', ')); out.push(''); }
    if (warnings.length) {
      out.push('# --- Converter 警告 (' + warnings.length + ' 条未转换) ---');
      warnings.forEach(function (w) { out.push('# ' + w); });
    }
    return { text: out.join('\n'), warnings: warnings };
  }

  // ---------- 规则集互转 ----------
  // 中间模型: {type: DOMAIN|DOMAIN-SUFFIX|DOMAIN-KEYWORD|IP-CIDR|IP-CIDR6|GEOIP|USER-AGENT|FINAL, value, extra}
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
        // Surge/Loon 集内无策略; QX/Clash 可能带策略, 丢弃策略保留 no-resolve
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
        var cm = { 'FINAL': 'MATCH' };
        lines.push('  - ' + (cm[r.type] || r.type) + (r.value ? ',' + r.value : '') + ',' + policy +
          (r.extra.length ? ',' + r.extra.join(',') : ''));
      } else { // surge / loon 集内格式相同, 不带策略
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

  // ---------- 入口: 按 type/target 分发 ----------
  function convert(text, params) {
    params = params || {};
    var type = (params.type || 'surge-module').toLowerCase();
    var target = (params.target || 'surge').toLowerCase();
    if (type === 'rule-set' || type === 'ruleset') {
      return convertRuleSet(text, target, params.policy);
    }
    // surge-module: 自动识别源格式
    if (/^#!name=/m.test(text) || /^\[Argument\]/m.test(text) || /^\[Mitm\]/m.test(text)) {
      return convertLoonPlugin(text, params);
    }
    if (/\surl\s+(reject|302|307|script-|request-|response-)/.test(text)) {
      return convertQxRewrite(text, params);
    }
    // 兜底: 当 Loon 插件处理
    return convertLoonPlugin(text, params);
  }


  // ---------- 网页操作界面 (http://converter.hub/) ----------
  var INDEX_HTML = [
'<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">',
'<meta name="viewport" content="width=device-width,initial-scale=1">',
'<title>Converter 本地转换器</title>',
'<style>body{font-family:-apple-system,sans-serif;margin:0;padding:20px;background:#f5f5f7;color:#1d1d1f}',
'.card{max-width:640px;margin:0 auto;background:#fff;border-radius:16px;padding:24px;box-shadow:0 2px 12px rgba(0,0,0,.08)}',
'h1{font-size:22px;margin:0 0 4px}.sub{color:#86868b;font-size:13px;margin-bottom:20px}',
'label{display:block;font-size:13px;font-weight:600;margin:16px 0 6px}',
'input,select,textarea{width:100%;box-sizing:border-box;padding:10px;border:1px solid #d2d2d7;border-radius:10px;font-size:15px}',
'textarea{height:90px;word-break:break-all;font-size:13px}',
'.row{display:flex;gap:12px}.row>div{flex:1}',
'button{flex:1;padding:12px;border:0;border-radius:10px;font-size:15px;font-weight:600;cursor:pointer}',
'#copy{background:#0071e3;color:#fff}#import{background:#34c759;color:#fff}',
'.btns{display:flex;gap:12px;margin-top:16px}.tip{color:#86868b;font-size:12px;margin-top:14px;line-height:1.6}</style></head>',
'<body><div class="card"><h1>Converter 本地转换器</h1>',
'<div class="sub">转换在手机本地完成，链接每次拉取时实时拉上游源文件转换，随上游更新。</div>',
'<label>源链接（Loon 插件 / QX 重写 / 规则集 URL）</label>',
'<input id="src" placeholder="https://raw.githubusercontent.com/.../blockAds.plugin">',
'<div class="row"><div><label>类型</label><select id="type">',
'<option value="surge-module">模块</option><option value="rule-set">规则集</option></select></div>',
'<div><label>目标平台</label><select id="target">',
'<option value="surge">Surge</option><option value="loon">Loon</option>',
'<option value="qx">Quantumult X</option><option value="clash">Clash</option></select></div></div>',
'<label>策略（规则集转 QX/Clash 时写入，可选）</label>',
'<input id="policy" placeholder="PROXY">',
'<label>生成链接</label><textarea id="out" readonly></textarea>',
'<div class="btns"><button id="copy">一键复制</button><button id="import">一键导入 Surge</button></div>',
'<div class="tip">模块链接在 Surge 模块页安装；规则集链接在配置里以 RULE-SET 引用。',
'目标平台仅规则集时有效，模块固定转 Surge。</div>',
'</div><script>',
'function gen(){var src=document.getElementById("src").value.trim();',
'var type=document.getElementById("type").value,target=document.getElementById("target").value;',
'var policy=document.getElementById("policy").value.trim();',
'var name=(src.split("/").pop()||"converted").split("?")[0];',
'if(type==="surge-module")name=name.replace(/\\.(plugin|conf|txt)$/i,"")+".sgmodule";',
'else if(target==="clash")name=name.replace(/\\.[^.]+$/,"")+".yaml";',
'else if(!/\\.list$/i.test(name))name=name.replace(/\\.[^.]+$/,"")+".list";',
'var q="?type="+type+"&target="+target+(policy?"&policy="+encodeURIComponent(policy):"");',
'var link=src?("http://converter.hub/file/_start_/"+src+"/_end_/"+name+q):"";',
'document.getElementById("out").value=link;return link;}',
'["src","type","target","policy"].forEach(function(id){',
'document.getElementById(id).addEventListener("input",gen);',
'document.getElementById(id).addEventListener("change",gen);});',
'document.getElementById("copy").onclick=function(){var l=gen();if(!l)return;',
'var t=document.getElementById("out");t.select();',
'if(navigator.clipboard)navigator.clipboard.writeText(l);else document.execCommand("copy");',
'this.textContent="已复制";var b=this;setTimeout(function(){b.textContent="一键复制";},1500);};',
'document.getElementById("import").onclick=function(){var l=gen();if(!l)return;',
'location.href="surge:///install-module?url="+encodeURIComponent(l);};',
'gen();</script></body></html>'
  ].join('\n');

  function isIndexUrl(url) {
    return /^https?:\/\/converter\.(hub|local)\/(edit\/)?(\?[^#]*)?(#.*)?$/.test(String(url || '')) || /^https?:\/\/converter\.(hub|local)(\?[^#]*)?$/.test(String(url || ''));
  }

  // ---------- Surge 运行环境 ----------
  var HTML_HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST,GET,OPTIONS,PUT,DELETE',
    'Access-Control-Allow-Headers': 'Origin, X-Requested-With, Content-Type, Accept' };
  var TEXT_HEADERS = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*' };

  function isReloadUrl(url) {
    return /^https?:\/\/converter\.(hub|local)\/reload/.test(String(url || ''));
  }

  function main() {
    var url = (typeof $request !== 'undefined' && $request.url) || '';
    if (isReloadUrl(url)) {
      $done({ response: { status: 200, headers: HTML_HEADERS,
        body: '<meta charset="UTF-8"><h1>Converter 已就绪</h1><p>更新模块后若页面没变化, 请杀掉 Surge 后台重新打开, 再访问 <a href="http://converter.hub/">converter.hub</a>。</p><a href="surge://">点此打开 Surge</a>' } });
      return;
    }
    if (isIndexUrl(url)) {
      $done({ response: { status: 200, headers: HTML_HEADERS, body: INDEX_HTML } });
      return;
    }
    var parsed = parseConverterUrl(url);
    if (!parsed) {
      // 不能 $done({}) 放行: 假域名不存在, 放行只会一直转圈/无反应
      $done({ response: { status: 404, headers: HTML_HEADERS,
        body: '<meta charset="UTF-8"><h1>Converter: 路径不对</h1><p>操作界面在 <a href="http://converter.hub/">http://converter.hub/</a></p>' } });
      return;
    }
    $httpClient.get({ url: parsed.src, timeout: 60, headers: { 'User-Agent': 'converter/1.0.0' } }, function (error, response, data) {
      if (error || !data) {
        $done({ response: { status: 502, headers: TEXT_HEADERS,
          body: '# Converter 拉取源文件失败: ' + (error || 'empty') + '\n# ' + parsed.src } });
        return;
      }
      try {
        var result = convert(data, parsed.params);
        $done({ response: { status: 200, headers: TEXT_HEADERS, body: result.text } });
      } catch (e) {
        $done({ response: { status: 500, headers: TEXT_HEADERS,
          body: '# Converter 转换异常: ' + e.message } });
      }
    });
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { parseConverterUrl: parseConverterUrl, isIndexUrl: isIndexUrl, isReloadUrl: isReloadUrl, INDEX_HTML: INDEX_HTML, convert: convert,
      convertLoonPlugin: convertLoonPlugin, convertQxRewrite: convertQxRewrite, convertRuleSet: convertRuleSet };
  } else {
    main();
  }
})();
