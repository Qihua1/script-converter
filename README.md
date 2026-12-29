# Converter — 本地脚本版模块/规则集互转器

类似 Script Hub 的本地版：转换跑在手机上的 Surge 脚本里，不需要服务器。支持 Surge / Loon / Quantumult X / Shadowrocket 模块互转，规则集互转 Clash，输出按各软件自己的写法生成。

## 安装

1. 把 `converter.js` 放到一个 Surge 能拉到的地址（自己的 GitHub 仓库 raw 链接即可）。
2. 在 Surge 里安装 `Converter.sgmodule`，参数 `script_url` 改成上一步的链接（默认指向示例仓库）。
3. 开启模块。模块带 `[General] force-http-engine-hosts = %APPEND% converter.hub, *.converter.hub` 把假域名强制送进 Surge 的 HTTP 引擎（这是 Script Hub 拦截 script.hub 的关键机制），并把域名加入 MITM hostname 以兼容 https 写法。不要给 converter.hub 加 `[Host]` 指向 127.0.0.1 或 DIRECT 规则，那样请求会去连本机不存在的服务、页面无反应。
4. 更新模块后若页面没变化，杀掉 Surge 后台重新打开再试（模块脚本有缓存）。

## 网页操作界面

模块开启后，在浏览器打开 **http://converter.hub/**（不存在的域名，由模块脚本拦截返回页面）：填源链接、选类型（模块/规则集）、源格式（默认自动识别）、目标格式、策略，页面自动生成转换链接，可一键复制，或一键导入目标软件（Surge `surge:///install-module?url=`、Loon `loon://import?plugin=`、Quantumult X `quantumult-x:///add-resource`、Shadowrocket `shadowrocket://install?module=`）。界面深色/浅色自适应。

转换链接被拉取时，脚本实时拉取上游源文件并转换，上游更新后下次拉取自动是新版，无需重新生成链接。

## 链接格式

```
http://converter.hub/file/_start_/<源文件URL>/_end_/<文件名>?type=<类型>&target=<目标>&source=<源格式>&policy=<策略>
```

- `<源文件URL>`：原始插件/重写/规则集的完整 URL，原样拼进去即可（`_start_/_end_` 界定，源 URL 带自己的参数也不怕）。
- `<文件名>`：任意，靠扩展名识别资源类型：`.sgmodule`（Surge）、`.plugin`（Loon）、`.conf`（QX）、`.module`（Shadowrocket）、`.list`（规则集）、`.yaml`（Clash）。
- `type`：`module`（默认，模块/重写互转）/ `rule-set`（规则集互转）；也兼容 Script Hub 式 `surge-module` / `loon-plugin` / `qx-rewrite` / `shadowrocket-module`（自动推断 target）。
- `target`：`surge`（默认）/ `loon` / `qx` / `shadowrocket` / `clash`（仅规则集）。
- `source`：`auto`（默认自动识别）/ `surge` / `loon` / `qx` / `shadowrocket`。Surge 与 Shadowrocket 模块写法相近，自动识别默认按 Surge 解析（两者解析兼容），需要区分时手动指定。
- `policy`：规则集转 QX/Clash 时集内写入的策略名，默认 `PROXY`。

## 示例

Loon 插件转 Surge 模块：

```
http://converter.hub/file/_start_/https://raw.githubusercontent.com/fmz200/wool_scripts/main/Loon/plugin/blockAds.plugin/_end_/blockAds.sgmodule?type=module&target=surge
```

Surge 模块转 Loon 插件：

```
http://converter.hub/file/_start_/https://example.com/x.sgmodule/_end_/x.plugin?type=module&target=loon
```

QX 重写转 Shadowrocket 模块：

```
http://converter.hub/file/_start_/https://example.com/rewrite.conf/_end_/rewrite.module?type=module&target=shadowrocket
```

规则集转 Clash：

```
http://converter.hub/file/_start_/https://example.com/rules.list/_end_/rules.yaml?type=rule-set&target=clash&policy=PROXY
```

## 各格式写法对照

| 内容 | Surge | Loon | Quantumult X | Shadowrocket |
|---|---|---|---|---|
| 参数 | `#!arguments=name:default` + `{{{name}}}` | `[Argument] name = switch/select/input` + `${name}` | 无（默认值代入） | 同 Surge |
| 规则 | `[Rule] TYPE,value,policy` | `[Rule]`，策略仅 DIRECT/REJECT/PROXY | `[filter_local] host-suffix, value, policy` | 同 Surge |
| URL 重写 | `[URL Rewrite] 正则 替换 302/reject` | `[Rewrite]` 旧式同左 | `正则 url reject` / `正则 url 302 替换` | 同 Surge |
| JSON 操作 | Body Rewrite jq / 配套脚本兜底 | Rewrite v2 `response.json.replace/delete/jq` | 无对应写法（警告省略） | 同 Surge |
| 脚本 | `[Script] name = type=http-response, pattern=..., script-path=...` | Script v2 `response if ${url} ~= /.../ then script("...") with requires_body=true, tag=` | `正则 url script-response-body <脚本>` | 同 Surge |
| MITM | `[MITM] hostname = %APPEND% ...` | `[Mitm] hostname = ...` | `hostname = ...` | 同 Surge |

## 支持范围与限制

- 参数开关：Loon `[Argument]` switch/select/input ↔ Surge/Shadowrocket `#!arguments`；带开关的 JSON 操作转 Surge 时用配套脚本 `blockAds-json.js` 兜底（`enable=` 参数），无开关的转 Body Rewrite jq。QX 无参数/开关机制，参数用默认值代入、开关脚本常开，并给出警告。
- Loon 插件规则策略只能 DIRECT/REJECT/PROXY：转入 Loon 时其它策略改 PROXY 并警告；Loon 的 PROXY 转 Surge/Shadowrocket 时生成 `proxy_policy` 模块参数（默认 REJECT，可改）。
- cron 脚本：Surge/Shadowrocket `type=cron` ↔ Loon `cron "..." then script(...)`；QX 转为注释，需手动加到 `[task_local]`。
- Map Local、Panel 仅 Surge 有对应写法，转其它格式时省略并警告；Host 映射转 QX 时省略并警告。
- 规则集互转：Surge / Loon / Shadowrocket / QX / Clash 基础类型（DOMAIN、DOMAIN-SUFFIX、DOMAIN-KEYWORD、IP-CIDR、IP-CIDR6、GEOIP、USER-AGENT、FINAL/MATCH）。
- 转换不了的行不会静默丢失：以注释形式附在产物末尾「Converter 警告」。

## 回退

升级前版本备份在本地 `~/workspace/converter-backup-20261229/`（converter.js / Converter.sgmodule / README.md）。新版不好用时，把备份的 `converter.js` 重新推送覆盖仓库同名文件（模块拦截机制未变，`Converter.sgmodule` 无需回退），Surge 里刷新模块脚本、杀后台重开即可。

## 打不开排查

- 浏览器打开的是 **http://converter.hub/**（带 http://，不要用 https 搜索框搜词）。旧域名 converter.local 仍兼容，但 `.local` 是 mDNS 后缀，iOS 可能绕过代理走局域网解析，所以主域名用 converter.hub。
- 确认 Surge 是当前 VPN、模块已启用且是最新版（模块页更新后杀后台重开）。
- https 打开需 MITM 开启且 CA 已信任；http 打开不需要解密。
- 页面能开但转换链接失败：看返回的注释行（拉取失败/转换异常），多为源站当前网络拉不到。

## 注意

- 脚本在 Surge JS 环境运行（`$request`/`$httpClient`/`$done`），拉源文件走手机当前网络，源站需要能直连或已分流。
- 大插件（如 blockAds 1.6 万行）转换在手机上可能要几秒，模块脚本超时已设 300 秒。
- 原脚本的 enable 开关只是以 argument 传入，原脚本不读参数的话开关不真正控制启停（Surge 模块无条件启用机制）。
- reject-dict/array/img 在 Surge URL Rewrite 里原样保留动作名，个别版本不支持时看警告注释改 Map Local。
- 本地测试：`node test.js`（覆盖各方向互转样本、规则集、前端与链接解析）。
