// Node 测试: node test.js
'use strict';
const assert = require('assert');
const c = require('./converter.js');
let n = 0;
function ok(cond, msg) { assert(cond, msg); n++; console.log('ok -', msg); }
function has(text, sub, msg) { ok(text.includes(sub), msg + ' [missing: ' + sub + ']'); }

const LOON = `#!name=测试插件
#!desc=desc
#!author=me
[Argument]
hide_vip = switch,true,tag=隐藏VIP
mode = select,fast,slow,tag=模式
[Rule]
DOMAIN,bsbsb.top,PROXY
DOMAIN-SUFFIX,example.com,DIRECT
[Rewrite]
^https://ad\\.example\\.com/ - reject
response if \${url} ~= /^https:\\/\\/api\\.example\\.com\\/open/ then response.json.replace("data", {})
response if \${hide_vip} == true && \${url} ~= /^https:\\/\\/api\\.example\\.com\\/vip/ then response.json.delete("vip")
[Script]
response if \${url} ~= /^https:\\/\\/api\\.example\\.com\\/x/ then script("https://example.com/x.js") with requires_body=true, tag=xscript
cron "0 8 * * *" then script("https://example.com/cron.js") with tag=daily
[Mitm]
hostname = api.example.com, *.example.com
`;

const SURGE = `#!name=Surge模块
#!desc=d
#!arguments=hide_vip:true,mode:fast
[Rule]
DOMAIN-SUFFIX,example.com,DIRECT
DOMAIN,proxy.example.com,{{{mode}}}
[URL Rewrite]
^https://ad\\.example\\.com/ - reject
^https://old\\.example\\.com/(.*) https://new.example.com/$1 302
[Body Rewrite]
http-response-jq ^https://api\\.example\\.com/open .data = {}
[Script]
xscript = type=http-response, pattern=^https://api\\.example\\.com/x, requires-body=true, timeout=60, script-path=https://example.com/x.js, argument=enable={{{hide_vip}}}
daily = type=cron, cronexp="0 8 * * *", timeout=60, script-path=https://example.com/cron.js
[MITM]
hostname = %APPEND% api.example.com
`;

const QX = `# QX重写
hostname = api.example.com
^https://ad\\.example\\.com/ url reject
^https://old\\.example\\.com/(.*) url 302 https://new.example.com/$1
^https://api\\.example\\.com/x url script-response-body https://example.com/x.js
^https://api\\.example\\.com/body url response-body ad response-body ""
`;

const SR = `#!name=SR模块
#!desc=d
[Rule]
DOMAIN-SUFFIX,example.com,DIRECT
[URL Rewrite]
^https://ad\\.example\\.com/ - reject
[Script]
xscript = type=http-response, pattern=^https://api\\.example\\.com/x, requires-body=true, script-path=https://example.com/x.js
[MITM]
hostname = %APPEND% api.example.com
`;

// 识别
ok(c.detectFormat(LOON) === 'loon', 'detect loon');
ok(c.detectFormat(QX) === 'qx', 'detect qx');
ok(c.detectFormat(SURGE) === 'surge', 'detect surge');
ok(c.detectFormat(SR, 'x.module') === 'shadowrocket', 'detect shadowrocket by ext');

// Loon -> Surge
let r = c.convert(LOON, { type: 'module', target: 'surge' });
has(r.text, '#!arguments=proxy_policy:REJECT,hide_vip:true,mode:fast', 'loon->surge arguments');
has(r.text, 'DOMAIN,bsbsb.top,{{{proxy_policy}}}', 'loon->surge PROXY placeholder');
has(r.text, 'http-response-jq', 'loon->surge json.replace to jq');
has(r.text, '"enable":"{{{hide_vip}}}"', 'loon->surge gated json to script');
has(r.text, 'type=cron, cronexp="0 8 * * *"', 'loon->surge cron');
has(r.text, '[MITM]\nhostname = %APPEND% api.example.com', 'loon->surge mitm');

// Loon -> QX / Shadowrocket
r = c.convert(LOON, { type: 'module', target: 'qx' });
has(r.text, 'hostname = api.example.com', 'loon->qx hostname');
has(r.text, 'url reject', 'loon->qx reject');
has(r.text, '[filter_local]', 'loon->qx filter');
has(r.text, 'host, bsbsb.top, proxy', 'loon->qx rule');
ok(r.warnings.some(w => w.includes('QX 无对应写法')), 'loon->qx json warning');
r = c.convert(LOON, { type: 'module', target: 'shadowrocket' });
has(r.text, '[URL Rewrite]', 'loon->sr url rewrite');
has(r.text, '{{{proxy_policy}}}', 'loon->sr placeholder');

// Surge -> Loon
r = c.convert(SURGE, { type: 'module', target: 'loon' });
has(r.text, 'hide_vip = switch,true,tag=hide_vip', 'surge->loon argument switch');
has(r.text, 'DOMAIN,proxy.example.com,PROXY', 'surge->loon non-builtin policy coerced');
has(r.text, 'response if ${url} ~= /', 'surge->loon script v2');
has(r.text, '${hide_vip} == true &&', 'surge->loon enable condition');
has(r.text, 'response.json.jq(`.data = {}`)', 'surge->loon jq');
has(r.text, 'cron "0 8 * * *" then script(', 'surge->loon cron');
has(r.text, '[Mitm]\nhostname = api.example.com', 'surge->loon mitm');

// Surge -> QX / Shadowrocket
r = c.convert(SURGE, { type: 'module', target: 'qx' });
has(r.text, 'url 302 https://new.example.com/$1', 'surge->qx redirect');
has(r.text, 'url script-response-body https://example.com/x.js', 'surge->qx script');
r = c.convert(SURGE, { type: 'module', target: 'shadowrocket' });
has(r.text, '#!arguments=hide_vip:true,mode:fast', 'surge->sr arguments');
has(r.text, 'argument=enable={{{hide_vip}}}', 'surge->sr enable arg');

// QX -> Surge / Loon / Shadowrocket
r = c.convert(QX, { type: 'module', target: 'surge' });
has(r.text, '[URL Rewrite]', 'qx->surge url rewrite');
has(r.text, 'type=http-response', 'qx->surge script');
has(r.text, 'http-response ^https://api\\.example\\.com/body ad ', 'qx->surge body rewrite');
r = c.convert(QX, { type: 'module', target: 'loon' });
has(r.text, '[Rewrite]', 'qx->loon rewrite');
has(r.text, 'response if ${url} ~= /', 'qx->loon script v2');
has(r.text, '[Mitm]', 'qx->loon mitm');
r = c.convert(QX, { type: 'module', target: 'shadowrocket' });
has(r.text, '[Script]', 'qx->sr script');

// Shadowrocket -> Surge / Loon / QX
r = c.convert(SR, { type: 'module', target: 'surge', source: 'shadowrocket' });
has(r.text, 'DOMAIN-SUFFIX,example.com,DIRECT', 'sr->surge rule');
r = c.convert(SR, { type: 'module', target: 'loon', source: 'shadowrocket' });
has(r.text, 'response if ${url} ~= /', 'sr->loon script v2');
r = c.convert(SR, { type: 'module', target: 'qx', source: 'shadowrocket' });
has(r.text, 'url script-response-body', 'sr->qx script');

// 往返: Loon -> Surge -> Loon 保留开关与 json 操作语义(脚本兜底)
const rt = c.convert(c.convert(LOON, { target: 'surge' }).text, { target: 'loon' });
has(rt.text, 'hide_vip = switch,true', 'roundtrip argument');
has(rt.text, 'bsbsb.top,PROXY', 'roundtrip PROXY rule');

// 旧链接兼容
r = c.convert(LOON, { type: 'surge-module', target: 'surge' });
has(r.text, '#!name=测试插件', 'legacy type=surge-module');
r = c.convert(SURGE, { type: 'loon-plugin' });
has(r.text, '[Argument]', 'type=loon-plugin infers target');

// 规则集互转
const RULES = 'DOMAIN-SUFFIX,bigo.tv\nDOMAIN-KEYWORD,bigo\nIP-CIDR,1.2.3.0/24,no-resolve\n';
r = c.convert(RULES, { type: 'rule-set', target: 'clash', policy: 'PROXY' });
has(r.text, 'payload:', 'rules->clash payload');
has(r.text, '- DOMAIN-SUFFIX,bigo.tv,PROXY', 'rules->clash line');
r = c.convert(r.text, { type: 'rule-set', target: 'qx', policy: 'proxy' });
has(r.text, 'host-suffix, bigo.tv, proxy', 'clash->qx');
r = c.convert(r.text, { type: 'rule-set', target: 'loon' });
has(r.text, 'DOMAIN-SUFFIX,bigo.tv', 'qx->loon rules');
r = c.convert(RULES, { type: 'rule-set', target: 'shadowrocket' });
has(r.text, 'DOMAIN-KEYWORD,bigo', 'rules->shadowrocket');

// Loon v2 动作补齐 (blockAds 回归样本)
const LOON_V2 = `#!name=v2样本
[Rewrite]
request if \${url} ~= /^https:\\/\\/a\\.example\\.com\\/ad/ then reject(404)
request if \${url} ~= /^https:\\/\\/b\\.example\\.com\\/ad/ then reject(200)
request if \${url} ~= /^https:\\/\\/c\\.example\\.com\\/ad/ then reject_dict(200)
request if \${url} ~= /^https:\\/\\/d\\.example\\.com\\/ad/ then reject_img(200)
response if \${url} ~= /^https:\\/\\/e\\.example\\.com\\/splash/ then response.body.mock("json", \`{"code":0,"data":{}}\`, 200)
response if \${url} ~= /^https:\\/\\/f\\.example\\.com\\/grpc/ then response.body.mock("text", "AAAAAAA=", 200, true) | response.header.set("grpc-status", "0")
response if \${url} ~= /^https:\\/\\/g\\.example\\.com\\/tab/ then response.json.jq_file("https://example.com/tab.jq")
request if \${url} ~= /^https:\\/\\/h\\.example\\.com\\/(.*)/ then redirect(302, "https://example.com/\${urlMatch.1}true")
response if \${url} ~= /^https:\\/\\/i\\.example\\.com\\/cfg/ then response.body.mock_file("json", "https://example.com/cfg.json", 200)
response if \${url} ~= /^https:\\/\\/j\\.example\\.com\\/feed/ then response.json.delete(["ads", "data.banner", "items[0].ad"])
response if \${url} ~= /^https:\\/\\/k\\.example\\.com\\/feed/ then response.json.replace(["a.show", "b[0].is_show"], [false, null])
request if \${url} ~= /^https:\\/\\/l\\.example\\.com\\/artist\\/(.*)&platform=iphone/ then url.replace("https://l.example.com/artist/\${urlMatch.1}&platform=ipad")
^https?:\\/\\/m\\.example\\.com\\/ad reject-dict
^https?:\\/\\/n\\.example\\.com\\/card response-body-json-jq 'del(.data.banner)'
[Mitm]
hostname = *.example.com
`;
r = c.convert(LOON_V2, { type: 'module', target: 'surge' });
ok(r.warnings.length === 0, 'loon v2 -> surge zero warnings: ' + r.warnings.join(';'));
has(r.text, 'a\\.example\\.com\\/ad - reject\n', 'reject(404) -> reject');
has(r.text, 'b\\.example\\.com\\/ad - reject-200', 'reject(200) -> reject-200');
has(r.text, 'c\\.example\\.com\\/ad - reject-dict', 'reject_dict(200) -> reject-dict');
has(r.text, 'd\\.example\\.com\\/ad - reject-img', 'reject_img(200) -> reject-img');
has(r.text, 'm\\.example\\.com\\/ad - reject-dict', 'old style reject-dict');
has(r.text, '[Map Local]', 'mock -> map local section');
has(r.text, 'data-type=text data="{\\"code\\":0,\\"data\\":{}}" status-code=200 header="Content-Type:application/json"', 'mock json -> map local text');
has(r.text, 'data-type=base64 data="AAAAAAA=" status-code=200 header="grpc-status:0"', 'mock base64+header -> map local');
has(r.text, 'data-type=file data="https://example.com/cfg.json"', 'mock_file -> map local file');
has(r.text, '"op":"jq_file"', 'jq_file -> helper script');
has(r.text, 'h\\.example\\.com\\/(.*) https://example.com/$1true 302', 'redirect(302,urlMatch) -> url rewrite');
has(r.text, 'del(.ads, .data.banner, .items[0].ad)', 'delete([paths]) -> jq del');
has(r.text, '.a.show = false | .b[0].is_show = null', 'replace([paths],[values]) -> jq');
has(r.text, '"op":"url_replace"', 'url.replace -> helper script');
has(r.text, 'del(.data.banner)', 'old style response-body-json-jq');
// v2 往返 Loon: 动作还原
r = c.convert(LOON_V2, { type: 'module', target: 'loon' });
ok(r.warnings.length === 0, 'loon v2 -> loon zero warnings');
has(r.text, 'response.body.mock("json", `{"code":0,"data":{}}`, 200)', 'mock roundtrip loon');
has(r.text, '| response.header.set("grpc-status", "0")', 'mock header pipe roundtrip');
has(r.text, 'response.json.jq_file("https://example.com/tab.jq")', 'jq_file roundtrip loon');
has(r.text, 'redirect(302, "https://example.com/${urlMatch.1}true")', 'redirect roundtrip loon');
has(r.text, 'response.json.delete(["ads", "data.banner", "items[0].ad"])', 'delete array roundtrip loon');
has(r.text, 'url.replace("https://l.example.com/artist/${urlMatch.1}&platform=ipad")', 'url.replace roundtrip loon');
// Surge Map Local -> Loon mock
r = c.convert(c.convert(LOON_V2, { target: 'surge' }).text, { type: 'module', target: 'loon' });
has(r.text, 'response.body.mock("json", `{"code":0,"data":{}}`, 200)', 'surge map local -> loon mock');
has(r.text, 'response.body.mock_file("json", "https://example.com/cfg.json", 200)', 'surge map local file -> loon mock_file');

// 前端与链接解析
ok(c.isIndexUrl('http://converter.hub/'), 'index url');
ok(c.isIndexUrl('http://converter.hub/edit/'), 'edit url');
ok(!c.isIndexUrl('http://converter.hub/file/_start_/x'), 'file url not index');
has(c.INDEX_HTML, 'prefers-color-scheme:dark', 'frontend dark mode');
has(c.INDEX_HTML, 'shadowrocket://install?module=', 'frontend sr import');
has(c.INDEX_HTML, 'loon://import?plugin=', 'frontend loon import');
has(c.INDEX_HTML, 'quantumult-x:///add-resource', 'frontend qx import');
has(c.INDEX_HTML, 'surge:///install-module?url=', 'frontend surge import');
const p = c.parseConverterUrl('http://converter.hub/file/_start_/https://example.com/a.plugin/_end_/a.sgmodule?type=module&target=loon');
ok(p && p.src === 'https://example.com/a.plugin' && p.params.target === 'loon', 'parse converter url');

// 各平台脚本环境模拟 (vm 加载 converter.js, 无 module 时自动跑 main)
const fs = require('fs');
const vm = require('vm');
const SRC = fs.readFileSync(__dirname + '/converter.js', 'utf8');
const CONV_URL = 'http://converter.hub/file/_start_/https://example.com/rules.list/_end_/rules.yaml?type=rule-set&target=clash';
function runPlatform(globals) {
  return new Promise(resolve => {
    const sandbox = Object.assign({ console, setTimeout }, globals);
    sandbox.$done = arg => resolve(arg);
    vm.createContext(sandbox);
    vm.runInContext(SRC, sandbox);
  });
}
(async () => {
  // Surge / Shadowrocket: $httpClient + $done({response})
  let arg = await runPlatform({
    $request: { url: 'http://converter.hub/' },
    $httpClient: { get: (o, cb) => cb(null, { status: 200 }, '') }
  });
  ok(arg.response.status === 200 && arg.response.body.includes('<html'), 'surge env index');
  arg = await runPlatform({
    $request: { url: CONV_URL },
    $httpClient: { get: (o, cb) => cb(null, { status: 200 }, 'DOMAIN-SUFFIX,bigo.tv\n') }
  });
  ok(arg.response.status === 200 && arg.response.body.includes('DOMAIN-SUFFIX,bigo.tv,PROXY'), 'surge env convert');
  // Loon: $loon 标识 + $httpClient 同签名
  arg = await runPlatform({
    $loon: '3.5.5',
    $request: { url: CONV_URL },
    $httpClient: { get: (o, cb) => cb(null, { status: 200 }, 'DOMAIN-SUFFIX,bigo.tv\n') }
  });
  ok(arg.response.status === 200 && arg.response.body.includes('payload:'), 'loon env convert');
  // QX: $task.fetch Promise + $done({status:'HTTP/1.1 ...'})
  arg = await runPlatform({
    $task: { fetch: o => Promise.resolve({ statusCode: 200, headers: {}, body: 'DOMAIN-SUFFIX,bigo.tv\n' }) },
    $request: { url: CONV_URL }
  });
  ok(arg.status === 'HTTP/1.1 200 OK' && arg.body.includes('payload:'), 'qx env convert');
  arg = await runPlatform({
    $task: { fetch: o => Promise.reject({ error: 'boom' }) },
    $request: { url: CONV_URL }
  });
  ok(arg.status.startsWith('HTTP/1.1 502') && arg.body.includes('拉取源文件失败'), 'qx env fetch fail 502');
  arg = await runPlatform({
    $task: { fetch: o => Promise.resolve({ statusCode: 200, body: '' }) },
    $request: { url: 'http://converter.hub/' }
  });
  ok(arg.status === 'HTTP/1.1 200 OK' && arg.headers['Content-Type'].includes('text/html'), 'qx env index');
  // 未知路径 404 不放行
  arg = await runPlatform({
    $request: { url: 'http://converter.hub/nope' },
    $httpClient: { get: (o, cb) => cb(null, {}, '') }
  });
  ok(arg.response.status === 404, 'unknown path 404');

  console.log('\n全部 ' + n + ' 项断言通过');
})().catch(e => { console.error(e); process.exit(1); });
