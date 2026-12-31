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
// 回归: 输出文件名是 .sgmodule 时不能把 Loon 源误认成 Surge (2026-12-29 240 警告)
let rOut = c.convert(LOON, { type: 'module', target: 'surge', src: 'https://example.com/blockAds.plugin', filename: 'blockAds.sgmodule' });
ok(rOut.sourceFormat === 'loon', 'src .plugin wins over output .sgmodule filename');
ok(!rOut.text.includes('Script 类型未支持'), 'no bogus script warnings from misdetect');
// 回归: 源链接带查询串时扩展名仍可识别
let rQ = c.convert(LOON, { type: 'module', target: 'surge', src: 'https://example.com/blockAds.plugin?v=2', filename: 'blockAds.sgmodule' });
ok(rQ.sourceFormat === 'loon', 'src .plugin with query string still loon');
// 版本号显示在页面页脚, 用来判断手机上脚本是否已刷新
has(c.INDEX_HTML, 'Converter 版本 ' + c.VERSION, 'index shows converter version');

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
has(r.text, 'json-helper.js#', 'loon->qx json ops via helper');
has(r.text, 'script-response-body', 'loon->qx json script action');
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

// QX 脚本: rewrite/mitm 写在文件头 /* */ 注释里, 后面是 JS 本体, 段外不警告
const QX_SCRIPT = `/*
脚本功能：示例
*******************************
[rewrite_local]
^https://api\\.example\\.com/x url script-response-body https://example.com/x.js
^https://ad\\.example\\.com/ url reject
[mitm]
hostname = api.example.com, *.example.com
*
*/
const $ = new Env('示例');
^https://fake\\.example\\.com/ url reject
hostname = fake.example.com
console.log('body');
`;
for (const t of ['surge', 'loon']) {
  r = c.convert(QX_SCRIPT, { type: 'module', target: t, src: 'https://example.com/x.js' });
  ok(r.warnings.length === 0, 'qx script header -> ' + t + ' zero warnings');
  has(r.text, 'https://example.com/x.js', 'qx script header -> ' + t + ' script kept');
  has(r.text, '*.example.com', 'qx script header -> ' + t + ' mitm kept');
  ok(!r.text.includes('fake.example.com'), 'qx script header -> ' + t + ' JS body ignored');
}
// 无段标记纯 rewrite 仍逐行解析, 未识别行照常警告; 段内未识别行也警告
r = c.convert('^https://ad\\.example\\.com/ url reject\ngarbage line here\n', { type: 'module', target: 'surge', source: 'qx' });
ok(r.warnings.length === 1, 'qx pure rewrite garbage still warns');
r = c.convert('[rewrite_local]\ngarbage line here\n', { type: 'module', target: 'surge', source: 'qx' });
ok(r.warnings.length === 1, 'qx in-section garbage still warns');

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


// ---- 遗漏转换补齐审计样本 ----
// QX: URL-REGEX/AND 复合 REJECT -> rewrite; DEST-PORT 真不支持
const LOON_RULES = `#!name=规则样本
[Rule]
URL-REGEX,"^https:\\/\\/a\\.example\\.com\\/ads$",REJECT-DROP
AND,((DOMAIN-KEYWORD,-ad-),(DOMAIN-SUFFIX,example.com)),REJECT
AND,((DOMAIN,api.example.com),(DOMAIN-KEYWORD,api)),REJECT
OR,((DOMAIN-SUFFIX,ads1.com),(DOMAIN-KEYWORD,tracker)),REJECT
DEST-PORT,4480,REJECT-NO-DROP
IP-ASN,13335,PROXY
DOMAIN-WILDCARD,ad*.example.com,REJECT
[Mitm]
hostname = *.example.com
`;
r = c.convert(LOON_RULES, { target: 'qx' });
has(r.text, '^https://a\\.example\\.com/ads$ url reject', 'qx url-regex rule -> rewrite');
has(r.text, '(?=[^/]*-ad-)[^/]*\\.example\\.com', 'qx AND keyword+suffix -> rewrite');
has(r.text, 'api\\.example\\.com(?::\\d+)?\\/ url reject', 'qx AND domain -> rewrite');
has(r.text, 'ads1\\.com', 'qx OR branch 1');
has(r.text, 'ip-asn, 13335, proxy', 'qx ip-asn filter');
has(r.text, 'host-wildcard, ad*.example.com, reject', 'qx host-wildcard filter');
ok(r.warnings.length === 1 && r.warnings[0].includes('DEST-PORT'), 'qx only dest-port warning: ' + r.warnings.join(';'));
// 复合规则往返不损坏 (Loon 策略归一)
r = c.convert(LOON_RULES, { target: 'loon' });
has(r.text, 'AND,((DOMAIN-KEYWORD,-ad-),(DOMAIN-SUFFIX,example.com)),REJECT', 'loon AND roundtrip intact');
has(r.text, 'DEST-PORT,4480,REJECT', 'loon REJECT-NO-DROP -> REJECT');
ok(r.warnings.length === 0, 'loon rules zero warnings');
r = c.convert(LOON_RULES, { target: 'surge' });
has(r.text, 'URL-REGEX,"^https:\\/\\/a\\.example\\.com\\/ads$",REJECT-DROP', 'surge url-regex raw kept');

// QX jsonOps 全走配套脚本
const LOON_JSON = `#!name=json样本
[Rewrite]
response if \${url} ~= /^https:\\/\\/a\\.example\\.com\\/splash/ then response.body.mock("json", \`{"code":0}\`, 200)
response if \${url} ~= /^https:\\/\\/b\\.example\\.com\\/feed/ then response.json.delete(["ads"])
response if \${url} ~= /^https:\\/\\/c\\.example\\.com\\/tab/ then response.json.jq_file("https://example.com/tab.jq")
request if \${url} ~= /^https:\\/\\/d\\.example\\.com\\/(.*)/ then url.replace("https://d.example.com/\${urlMatch.1}x")
response if \${url} ~= /^https:\\/\\/e\\.example\\.com\\/h/ then response.header.delete("X-Ad")
[Mitm]
hostname = *.example.com
`;
r = c.convert(LOON_JSON, { target: 'qx' });
ok(r.warnings.length === 0, 'loon json -> qx zero warnings: ' + r.warnings.join(';'));
has(r.text, 'url script-echo-response https://raw.githubusercontent.com/Qihua1/script-converter/main/json-helper.js#', 'qx mock echo helper');
has(r.text, 'url script-response-body https://raw.githubusercontent.com/Qihua1/script-converter/main/json-helper.js#', 'qx json_delete helper');
has(r.text, 'url script-request-header https://raw.githubusercontent.com/Qihua1/script-converter/main/json-helper.js#', 'qx url_replace helper');
has(r.text, 'url script-response-header https://raw.githubusercontent.com/Qihua1/script-converter/main/json-helper.js#', 'qx header_del helper');
// helper 参数可解码
const hashArg = r.text.split('\n').filter(l => l.includes('script-echo-response'))[0].match(/json-helper\.js#(\S+)/)[1];
ok(JSON.parse(decodeURIComponent(hashArg)).op === 'mock', 'qx helper hash arg decodes');

// cron/network-changed/generic 四向
const LOON_EVT = `#!name=事件样本
[Script]
cron "0 8 * * *" then script("https://example.com/cron.js") with tag=每日签到
network-changed then script("https://example.com/net.js") with tag=net
generic then script("https://example.com/gen.js") with tag=gen
[Mitm]
hostname = example.com
`;
r = c.convert(LOON_EVT, { target: 'surge' });
has(r.text, 'type=cron, cronexp="0 8 * * *"', 'evt loon->surge cron');
has(r.text, 'type=event, event-name=network-changed', 'evt loon->surge network-changed');
has(r.text, 'type=generic', 'evt loon->surge generic');
has(r.text, '每日签到 = type=cron', 'evt chinese tag kept');
r = c.convert(r.text, { target: 'loon' });
has(r.text, 'network-changed then script(', 'evt surge->loon network-changed');
has(r.text, 'generic then script(', 'evt surge->loon generic');
r = c.convert(LOON_EVT, { target: 'qx' });
has(r.text, '[task_local]', 'evt loon->qx task_local');
has(r.text, '0 8 * * * https://example.com/cron.js, tag=每日签到', 'evt loon->qx cron task');
has(r.text, 'event-network https://example.com/net.js, tag=net', 'evt loon->qx event-network');
has(r.text, 'event-interaction https://example.com/gen.js, tag=gen', 'evt loon->qx event-interaction');
ok(r.warnings.length === 0, 'evt loon->qx zero warnings');
r = c.convert(r.text, { target: 'surge', source: 'qx' });
has(r.text, 'type=event, event-name=network-changed', 'evt qx task -> surge event');
has(r.text, 'type=cron, cronexp="0 8 * * *"', 'evt qx task -> surge cron');

// argument select 选项往返 (arguments-desc)
const LOON_SEL = `#!name=选择样本
[Argument]
mode = select,fast,slow,tag=模式
[Rule]
DOMAIN,example.com,DIRECT
`;
r = c.convert(LOON_SEL, { target: 'surge' });
has(r.text, '#!arguments-desc=mode:\\n可选 fast, slow', 'select options -> arguments-desc');
r = c.convert(r.text, { target: 'loon' });
has(r.text, 'mode = select,fast,slow,tag=mode', 'arguments-desc -> select options');

// Header Rewrite del/add 不再降为 replace
const SURGE_HDR = `#!name=头样本
[Header Rewrite]
http-response ^https://a\\.example\\.com/ header-del X-Ad
http-request ^https://b\\.example\\.com/ header-add X-Tag hello
[MITM]
hostname = %APPEND% *.example.com
`;
r = c.convert(SURGE_HDR, { target: 'loon' });
has(r.text, 'response.header.delete("X-Ad")', 'header-del -> loon delete');
has(r.text, 'request.header.add("X-Tag", "hello")', 'header-add -> loon add');
r = c.convert(r.text, { target: 'surge' });
has(r.text, 'header-del X-Ad', 'loon header delete -> surge header-del');

// 规则集新类型
const RULES2 = 'DOMAIN-WILDCARD,ad*.example.com\nIP-ASN,13335\nDEST-PORT,443\n+.suffix.com\n*.wild.com\nAND,((DOMAIN-KEYWORD,ad),(DOMAIN-SUFFIX,example.com)),REJECT\n';
r = c.convert(RULES2, { type: 'rule-set', target: 'qx', policy: 'reject' });
has(r.text, 'host-wildcard, ad*.example.com, reject', 'ruleset qx wildcard');
has(r.text, 'ip-asn, 13335, reject', 'ruleset qx ip-asn');
has(r.text, 'host-suffix, suffix.com, reject', 'ruleset clash +. shorthand');
ok(r.warnings.some(w => w.includes('DEST-PORT')), 'ruleset qx dest-port warning');
r = c.convert(RULES2, { type: 'rule-set', target: 'clash', policy: 'REJECT' });
has(r.text, '- DEST-PORT,443,REJECT', 'ruleset clash dest-port');
has(r.text, '- AND,((DOMAIN-KEYWORD,ad),(DOMAIN-SUFFIX,example.com)),REJECT', 'ruleset clash AND raw');
r = c.convert(RULES2, { type: 'rule-set', target: 'surge' });
has(r.text, 'AND,((DOMAIN-KEYWORD,ad),(DOMAIN-SUFFIX,example.com))', 'ruleset surge AND no policy');

// 前端预览
has(c.INDEX_HTML, 'id="previewBtn"', 'frontend preview button');
has(c.INDEX_HTML, 'id="previewBody"', 'frontend preview body');
has(c.INDEX_HTML, 'preview=1', 'frontend preview fetch carries preview flag');
has(c.INDEX_HTML, 'Converter 警告', 'frontend preview warning count');
has(c.INDEX_HTML, 'previewToggle', 'frontend preview collapse');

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
  // json-helper QX 环境: hash 参数 + echo mock / json_delete / header_del
  const HELPER = fs.readFileSync(__dirname + '/json-helper.js', 'utf8');
  function runHelper(globals) {
    return new Promise(resolve => {
      const sandbox = Object.assign({ console, setTimeout }, globals);
      sandbox.$done = a => resolve(a);
      vm.createContext(sandbox);
      vm.runInContext(HELPER, sandbox);
    });
  }
  const hashCfg = cfg => 'https://x/json-helper.js#' + encodeURIComponent(JSON.stringify(cfg));
  arg = await runHelper({
    $task: { fetch: () => Promise.resolve({ body: '' }) },
    $environment: { sourcePath: hashCfg({ op: 'mock', expr: '("json", `{"code":0}`, 200)' }) },
    $request: { url: 'https://a.example.com/' }
  });
  ok(arg.status === 'HTTP/1.1 200 OK' && arg.body === '{"code":0}', 'helper qx mock echo');
  arg = await runHelper({
    $task: { fetch: () => Promise.resolve({ body: '' }) },
    $environment: { sourcePath: hashCfg({ op: 'json_delete', expr: '(["ads","data.banner"])' }) },
    $response: { body: JSON.stringify({ ads: 1, data: { banner: 2, keep: 3 } }) }
  });
  ok(arg.body === '{"data":{"keep":3}}', 'helper qx json_delete');
  arg = await runHelper({
    $task: { fetch: () => Promise.resolve({ body: '' }) },
    $environment: { sourcePath: hashCfg({ op: 'header_del', kind: 'response', header: 'X-Ad' }) },
    $response: { headers: { 'X-Ad': '1', 'Content-Type': 'application/json' } }
  });
  ok(!('X-Ad' in arg.headers) && arg.headers['Content-Type'], 'helper qx header_del');
  // 系统通知: 只有正式转换失败才弹, 成功不弹; 前端预览 (preview=1) 失败也不弹;
  // Node 无通知 API 不报错
  c.notify('Converter', '转换失败', 'node'); n++; console.log('ok - notify node no throw');
  ok(c.isPreviewRequest({ preview: '1' }) && !c.isPreviewRequest({}), 'isPreviewRequest');
  let notes = [];
  arg = await runPlatform({
    $request: { url: CONV_URL },
    $notification: { post: (t, s, b) => notes.push([t, s, b]) },
    $httpClient: { get: (o, cb) => cb(null, { status: 200 }, 'DOMAIN-SUFFIX,bigo.tv\n') }
  });
  ok(arg.response.status === 200 && notes.length === 0, 'notify surge success silent');
  notes = [];
  arg = await runPlatform({
    $request: { url: CONV_URL + '&preview=1' },
    $notification: { post: (t, s, b) => notes.push([t, s, b]) },
    $httpClient: { get: (o, cb) => cb('boom', null, null) }
  });
  ok(arg.response.status === 502 && notes.length === 0, 'notify preview failure suppressed');
  notes = [];
  arg = await runPlatform({
    $request: { url: CONV_URL },
    $notification: { post: (t, s, b) => notes.push([t, s, b]) },
    $httpClient: { get: (o, cb) => cb('boom', null, null) }
  });
  ok(arg.response.status === 502 && notes.length === 1 && notes[0][1] === '转换失败' &&
     notes[0][2].includes('rules.list'), 'notify surge fetch failure');
  notes = [];
  arg = await runPlatform({
    $task: { fetch: o => Promise.resolve({ statusCode: 200, headers: {}, body: 'DOMAIN-SUFFIX,bigo.tv\n' }) },
    $notify: (t, s, b) => notes.push([t, s, b]),
    $request: { url: CONV_URL }
  });
  ok(arg.status === 'HTTP/1.1 200 OK' && notes.length === 0, 'notify qx success silent');
  notes = [];
  arg = await runPlatform({
    $task: { fetch: o => Promise.reject({ error: 'boom' }) },
    $notify: (t, s, b) => notes.push([t, s, b]),
    $request: { url: CONV_URL }
  });
  ok(notes.length === 1 && notes[0][0] === 'Converter' && notes[0][1] === '转换失败' &&
     notes[0][2].includes('rules.list'), 'notify qx failure via $notify');
  // 失败通知开关: 链接 notify=0 关; 模块参数 $argument.notify 关 (对象/JSON字符串/裸字符串);
  // 模块参数是总开关, 链接 notify=1 也盖不过; 关了失败也不弹;
  // 前端开关文案为「失败通知」且生成链接带 notify=
  ok(c.isNotifyEnabled({}) && c.isNotifyEnabled({ notify: '1' }) &&
     !c.isNotifyEnabled({ notify: '0' }) && !c.isNotifyEnabled({ notify: 'false' }), 'isNotifyEnabled link param');
  has(c.INDEX_HTML, 'id="notifySeg"', 'index notify toggle');
  has(c.INDEX_HTML, '<label>失败通知</label>', 'index notify label is failure-only');
  ok(!c.INDEX_HTML.includes('转换通知'), 'index notify label not generic');
  has(c.INDEX_HTML, '&notify="+state.notify', 'index link carries notify');
  for (const [label, extra, url] of [
    ['link notify=0', {}, CONV_URL + '&notify=0'],
    ['argument object false', { $argument: { notify: false } }, CONV_URL],
    ['argument object string false', { $argument: { notify: 'false' } }, CONV_URL],
    ['argument json string false', { $argument: '{"notify":"false"}' }, CONV_URL],
    ['argument bare false', { $argument: 'false' }, CONV_URL],
    ['argument off beats link notify=1', { $argument: { notify: false } }, CONV_URL + '&notify=1']
  ]) {
    notes = [];
    arg = await runPlatform(Object.assign({
      $request: { url },
      $notification: { post: (t, s2, b) => notes.push([t, s2, b]) },
      $httpClient: { get: (o, cb) => cb('boom', null, null) }
    }, extra));
    ok(arg.response.status === 502 && notes.length === 0, 'notify failure suppressed: ' + label);
  }
  notes = [];
  arg = await runPlatform({
    $request: { url: CONV_URL + '&notify=1' },
    $argument: { notify: true },
    $notification: { post: (t, s2, b) => notes.push([t, s2, b]) },
    $httpClient: { get: (o, cb) => cb('boom', null, null) }
  });
  ok(arg.response.status === 502 && notes.length === 1 && notes[0][1] === '转换失败',
     'notify failure on: argument true + link notify=1');
  // 安装模块带 notify 参数 (QX 无参数靠链接)
  const fs2 = require('fs');
  has(fs2.readFileSync(__dirname + '/Converter.sgmodule', 'utf8'), 'notify:true', 'sgmodule notify argument default on');
  has(fs2.readFileSync(__dirname + '/Converter.sgmodule', 'utf8'), 'argument={"notify":"{{{notify}}}"}', 'sgmodule passes notify to script');
  has(fs2.readFileSync(__dirname + '/Converter.plugin', 'utf8'), 'notify = switch,true', 'plugin notify switch default on');
  has(fs2.readFileSync(__dirname + '/Converter.plugin', 'utf8'), '{${notify}}', 'plugin passes notify to script');
  has(fs2.readFileSync(__dirname + '/Converter.module', 'utf8'), 'notify:true', 'sr module notify argument default on');
  has(fs2.readFileSync(__dirname + '/Converter.conf', 'utf8'), 'notify=0', 'qx conf documents notify=0 fallback');
  has(fs2.readFileSync(__dirname + '/Converter.plugin', 'utf8'), 'tag=失败通知', 'plugin notify label failure-only');
  has(fs2.readFileSync(__dirname + '/README.md', 'utf8'), '转换失败会弹系统通知（成功不弹）', 'readme notify failure-only');
  // 未知路径 404 不放行
  arg = await runPlatform({
    $request: { url: 'http://converter.hub/nope' },
    $httpClient: { get: (o, cb) => cb(null, {}, '') }
  });
  ok(arg.response.status === 404, 'unknown path 404');
  // favicon: 莫比乌斯环 SVG 内嵌 data URI + apple-touch-icon PNG 180 + /favicon.ico 路由
  has(c.INDEX_HTML, '<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,', 'index favicon svg data uri');
  has(c.INDEX_HTML, '<link rel="apple-touch-icon" sizes="180x180" href="data:image/png;base64,', 'index apple-touch-icon png data uri');
  has(c.FAVICON_SVG, 'viewBox="0 0 64 64"', 'favicon svg viewBox');
  has(c.FAVICON_SVG, 'id="tw"', 'favicon mobius twist gradient');
  ok(c.isFaviconUrl('http://converter.hub/favicon.ico') &&
     c.isFaviconUrl('http://converter.local/favicon.svg') &&
     c.isFaviconUrl('http://converter.hub/apple-touch-icon.png') &&
     c.isFaviconUrl('http://converter.hub/apple-touch-icon-precomposed.png?v=1') &&
     !c.isFaviconUrl('http://converter.hub/') &&
     !c.isFaviconUrl('http://converter.hub/file/_start_/x'), 'isFaviconUrl');
  arg = await runPlatform({
    $request: { url: 'http://converter.hub/favicon.ico' },
    $httpClient: { get: (o, cb) => cb(null, {}, '') }
  });
  ok(arg.response.status === 200 && arg.response.headers['Content-Type'] === 'image/svg+xml' &&
     arg.response.body === c.FAVICON_SVG, 'favicon.ico route returns svg');
  // apple-touch-icon PNG 真的是 180x180 PNG (解码 data URI 查 IHDR)
  const pngB64 = c.INDEX_HTML.match(/apple-touch-icon" sizes="180x180" href="data:image\/png;base64,([A-Za-z0-9+/=]+)"/)[1];
  const png = Buffer.from(pngB64, 'base64');
  ok(png.slice(1, 4).toString() === 'PNG' && png.readUInt32BE(16) === 180 && png.readUInt32BE(20) === 180,
     'apple-touch-icon is 180x180 png');
  // 四份安装模块的前端脚本 pattern 都匹配图标路径 (否则请求到不了脚本)
  for (const f of ['Converter.sgmodule', 'Converter.plugin', 'Converter.conf', 'Converter.module']) {
    has(fs2.readFileSync(__dirname + '/' + f, 'utf8'), 'favicon\\.(ico|svg)', f + ' pattern matches favicon');
    has(fs2.readFileSync(__dirname + '/' + f, 'utf8'), '($|\\?|edit\\/', f + ' pattern matches frontend query string');
  }
  ok(/^https?:\/\/converter\.(hub|local)\/($|\?|edit\/|reload|favicon\.(ico|svg)|apple-touch-icon(-precomposed)?\.png)/.test('http://converter.hub/?v=6'),
     'frontend pattern matches cache-busting query');


  // 自定义命名/分类: name=/category= 覆盖产物 meta, 规则集忽略
  const META_SRC = '#!name=原名\n#!category=原分类\n[Rule]\nDOMAIN,a.com,REJECT\n';
  for (const t of ['surge', 'loon', 'shadowrocket']) {
    const mr = c.convert(META_SRC, { type: 'module', target: t, source: 'loon', name: '我的模块', category: '去广告' });
    has(mr.text, '#!name=我的模块', 'custom name -> ' + t);
    has(mr.text, '#!category=去广告', 'custom category -> ' + t);
    ok(!mr.text.includes('原名') && !mr.text.includes('原分类'), 'custom meta replaces original -> ' + t);
  }
  const mq = c.convert(META_SRC, { type: 'module', target: 'qx', source: 'loon', name: '我的模块', category: '去广告' });
  has(mq.text, '# 我的模块', 'custom name -> qx header');
  has(mq.text, '# 分类: 去广告', 'custom category -> qx header');
  const mOnly = c.convert(META_SRC, { type: 'module', target: 'surge', source: 'loon', name: '只改名' });
  has(mOnly.text, '#!name=只改名', 'custom name only');
  has(mOnly.text, '#!category=原分类', 'category kept when not overridden');
  const mRs = c.convert('DOMAIN-SUFFIX,a.com\n', { type: 'rule-set', target: 'surge', name: 'x', category: 'y' });
  ok(mRs.text === 'DOMAIN-SUFFIX,a.com\n', 'rule-set ignores name/category');
  const mUrl = c.parseConverterUrl('http://converter.hub/file/_start_/https://x/a.plugin/_end_/a.sgmodule?type=module&target=surge&name=' +
    encodeURIComponent('我的 模块') + '&category=' + encodeURIComponent('去广告'));
  ok(mUrl.params.name === '我的 模块' && mUrl.params.category === '去广告', 'name/category params parsed');
  has(c.INDEX_HTML, 'id="modName"', 'frontend has module name input');
  has(c.INDEX_HTML, 'id="modCategory"', 'frontend has category input');
  has(c.INDEX_HTML, '&name=', 'frontend link carries name param');
  has(c.INDEX_HTML, '&category=', 'frontend link carries category param');

  // 注释保留: 分类/说明注释挂到下一个条目, 文件头注释放产物头部
  const QSEARCH = [
    '##############################################',
    '# - 墨鱼手记',
    '# - 如需引用请注明出处',
    '##############################################',
    '',
    'hostname = duckduckgo.com',
    '',
    '#>>>>>>>>>>>>>>>>>>>>>>>翻译',
    '# yd  xxx (有道词典)',
    '^https:\\/\\/duckduckgo.com\\/\\?q=yd\\+([^&]+).+ url 302 http://dict.youdao.com/search?q=$1',
    '# trc xxx (Google 译至中)',
    '^https:\\/\\/duckduckgo.com\\/\\?q=trc\\+([^&]+).+ url 302 https://translate.google.com/#text=$1',
    '# 尾部注释无条目'
  ].join('\n');
  for (const t of ['surge', 'loon', 'qx', 'shadowrocket']) {
    const cr = c.convert(QSEARCH, { type: 'module', target: t, src: 'https://x/Q-Search.conf' });
    ok(cr.warnings.length === 0, 'comments qsearch -> ' + t + ' zero warnings');
    has(cr.text, '# - 墨鱼手记', 'comments header kept -> ' + t);
    has(cr.text, '#>>>>>>>>>>>>>>>>>>>>>>>翻译\n# yd  xxx (有道词典)\n', 'comments category+desc before item -> ' + t);
    has(cr.text, '# trc xxx (Google 译至中)', 'comments desc kept -> ' + t);
    has(cr.text, '# 尾部注释无条目', 'comments trailing kept -> ' + t);
    ok(!cr.text.includes('##############################################'), 'comments decorative dropped -> ' + t);
  }
  // Loon/Surge 源注释: 规则/重写/脚本/参数注释 + 注释掉的规则
  const LOON_CMT = '#!name=注释样本\n# 文件头说明\n[Argument]\n# 开关说明\nhide = switch,true,tag=隐藏\n' +
    '[Rule]\n# > 分类一\n# DOMAIN-SUFFIX,off.example.com,REJECT\nDOMAIN-SUFFIX,on.example.com,REJECT\n' +
    '[Rewrite]\n# > 去广告\n^https://ad\\.example\\.com/ - reject\n' +
    '[Script]\n# 脚本说明\nresponse if ${url} ~= /^https:\\/\\/api\\.example\\.com\\/x/ then script("https://example.com/x.js") with tag=x\n' +
    '[Mitm]\n# MITM 说明\nhostname = *.example.com\n';
  for (const t of ['surge', 'loon', 'qx', 'shadowrocket']) {
    const cr = c.convert(LOON_CMT, { type: 'module', target: t, source: 'loon' });
    has(cr.text, '# 文件头说明', 'comments loon header -> ' + t);
    has(cr.text, '# > 分类一\n# DOMAIN-SUFFIX,off.example.com,REJECT', 'comments loon rule+disabled -> ' + t);
    has(cr.text, '# > 去广告', 'comments loon rewrite category -> ' + t);
    has(cr.text, '# 脚本说明', 'comments loon script -> ' + t);
    has(cr.text, '# MITM 说明', 'comments loon mitm -> ' + t);
  }
  const SURGE_CMT = '#!name=S\n[Rule]\n# 规则注释\nDOMAIN,a.com,REJECT\n[URL Rewrite]\n# 重写注释\n^https://ad\\.a\\.com/ - reject\n[MITM]\nhostname = %APPEND% a.com\n';
  r = c.convert(SURGE_CMT, { target: 'loon' });
  has(r.text, '# 规则注释\nDOMAIN,a.com,REJECT', 'comments surge rule -> loon');
  has(r.text, '# 重写注释', 'comments surge rewrite -> loon');
  // 规则集注释
  r = c.convert('# > 流媒体\nDOMAIN-SUFFIX,bigo.tv\n# 关键词兜底\nDOMAIN-KEYWORD,bigo\n', { type: 'rule-set', target: 'clash', policy: 'PROXY' });
  has(r.text, 'payload:\n# > 流媒体\n  - DOMAIN-SUFFIX,bigo.tv,PROXY\n# 关键词兜底', 'comments ruleset -> clash');
  r = c.convert('# > 流媒体\nDOMAIN-SUFFIX,bigo.tv\n', { type: 'rule-set', target: 'surge' });
  has(r.text, '# > 流媒体\nDOMAIN-SUFFIX,bigo.tv', 'comments ruleset -> surge');


  // Pipe 目标: Loon -> .pmod (settings/when/url_rewrite/jsonOps->jq/PROXY->policy)
  const LOON_PIPE = '#!name=Pipe样本\n[Argument]\nhide = switch,true,tag=隐藏\n[Rule]\nDOMAIN-SUFFIX,ad.example.com,REJECT\nDOMAIN,bsbsb.top,PROXY\n[Rewrite]\n^https://duckduckgo\\.com/\\?q=yd\\+([^&]+).+ http://dict.youdao.com/search?q=$1 302\nresponse if ${hide} == true && ${url} ~= /^https:\\/\\/api\\.example\\.com\\/feed/ then response.json.delete(["data.ads"])\n[Mitm]\nhostname = duckduckgo.com, api.example.com\n';
  r = c.convert(LOON_PIPE, { type: 'module', target: 'pipe', source: 'loon' });
  has(r.text, 'export const meta =', 'pipe meta export');
  has(r.text, '"name": "Pipe样本"', 'pipe meta name');
  has(r.text, '"key": "hide"', 'pipe setting switch');
  has(r.text, '"type": "policy"', 'pipe proxy_policy setting');
  has(r.text, 'DOMAIN,bsbsb.top,{{proxy_policy}}', 'pipe PROXY placeholder');
  has(r.text, '"type": "302"', 'pipe url_rewrite 302');
  has(r.text, '"when": "hide"', 'pipe gated when');
  has(r.text, 'del(.data.ads)', 'pipe json delete -> jq');
  has(r.text, '"decrypt": [', 'pipe decrypt');
  has(r.text, '"permissions": [', 'pipe permissions');
  ok(r.warnings.length === 0, 'pipe loon no warnings: ' + r.warnings.join(';'));
  // Pipe 源识别 + 回转 Surge
  ok(c.detectFormat(r.text, 'x.pmod') === 'pipe', 'detect pipe by ext');
  ok(c.detectFormat(r.text, '') === 'pipe', 'detect pipe by content');
  const back = c.convert(r.text, { type: 'module', target: 'surge', source: 'auto', src: 'https://example.com/x.pmod' });
  has(back.text, '#!name=Pipe样本', 'pipe -> surge name');
  has(back.text, 'DOMAIN-SUFFIX,ad.example.com,REJECT', 'pipe -> surge rule');
  has(back.text, 'hostname = %APPEND% duckduckgo.com, api.example.com', 'pipe -> surge mitm');
  // QX Q-Search 式 -> Pipe
  const QX_PIPE = 'hostname = duckduckgo.com\n^https:\\/\\/duckduckgo.com\\/\\?q=gh\\+([^&]+).+ url 302 https://github.com/search?q=$1\n';
  r = c.convert(QX_PIPE, { type: 'module', target: 'pipe', source: 'qx', name: 'Safari超级搜索' });
  has(r.text, '"name": "Safari超级搜索"', 'pipe qx name override');
  has(r.text, 'https://github.com/search?q=$1', 'pipe qx 302 replacement');
  // 远程脚本 -> 警告不静默
  const SURGE_PIPE = '#!name=S\n[Script]\nx = type=http-response, pattern=^https://a\\.com/, script-path=https://example.com/x.js, requires-body=true\n[MITM]\nhostname = %APPEND% a.com\n';
  r = c.convert(SURGE_PIPE, { type: 'module', target: 'pipe' });
  ok(r.warnings.some(w => w.includes('不能运行远程脚本')), 'pipe script warning');
  has(r.text, '// --- Converter 警告', 'pipe warnings as // comments');
  // 规则集 -> Pipe JSON 数组
  r = c.convert('# > 流媒体\nDOMAIN-SUFFIX,bigo.tv\nDOMAIN-KEYWORD,bigo\n', { type: 'rule-set', target: 'pipe', policy: '美国节点' });
  const arr = JSON.parse(r.text);
  ok(arr[0] === '# > 流媒体' && arr[1] === 'DOMAIN-SUFFIX,bigo.tv,美国节点' && arr[2] === 'DOMAIN-KEYWORD,bigo,美国节点', 'ruleset -> pipe json array');
  // 前端 Pipe 卡片
  has(c.INDEX_HTML, 'data-v="pipe"', 'index pipe target card');
  has(c.INDEX_HTML, '.pmod', 'index pipe ext');

  console.log('\n全部 ' + n + ' 项断言通过');
})().catch(e => { console.error(e); process.exit(1); });
