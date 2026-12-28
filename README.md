# Converter — 本地脚本版模块/规则集转换器

类似 Script Hub 的本地版：转换跑在手机上的 Surge 脚本里，不需要服务器。

## 安装

1. 把 `converter.js` 放到一个 Surge 能拉到的地址（自己的 GitHub 仓库 raw 链接即可）。
2. 在 Surge 里安装 `Converter.sgmodule`，参数 `script_url` 改成上一步的链接（默认指向示例仓库）。
3. 开启模块。模块带 `[General] force-http-engine-hosts = %APPEND% converter.hub, *.converter.hub` 把假域名强制送进 Surge 的 HTTP 引擎（这是 Script Hub 拦截 script.hub 的关键机制），并把域名加入 MITM hostname 以兼容 https 写法。不要给 converter.hub 加 `[Host]` 指向 127.0.0.1 或 DIRECT 规则，那样请求会去连本机不存在的服务、页面无反应。
4. 更新模块后若页面没变化，杀掉 Surge 后台重新打开再试（模块脚本有缓存）。

## 网页操作界面

模块开启后，在浏览器打开 **http://converter.hub/**（不存在的域名，由模块脚本拦截返回页面，仿 Script Hub）：填源链接、选类型（模块/规则集）、目标平台、策略，页面自动生成转换链接，可一键复制或一键导入 Surge（`surge:///install-module?url=`）。

转换链接被 Surge 拉取时，脚本实时拉取上游源文件并转换，上游更新后下次拉取自动是新版，无需重新生成链接。

## 链接格式

```
http://converter.hub/file/_start_/<源文件URL>/_end_/<文件名>?type=<类型>&target=<目标>
```

- `<源文件URL>`：原始插件/重写/规则集的完整 URL，原样拼进去即可（仿 Script Hub 的 `_start_/_end_` 界定方式，源 URL 带自己的参数也不怕）。
- `<文件名>`：任意，Surge 靠它识别资源类型，模块用 `.sgmodule`，规则集用 `.list`。
- `type`：
  - `surge-module`（默认）：Loon plugin / QX rewrite 自动识别，转成 Surge 模块。
  - `rule-set`：规则集互转。
- `target`（仅 `rule-set`）：`surge`（默认）/ `loon` / `qx` / `clash`。
- `policy`（仅 `rule-set` 转 qx/clash）：集内写入的策略名，默认 `PROXY`。

## 示例

Loon 插件转 Surge 模块（在 Surge 模块页用这个链接安装）：

```
http://converter.hub/file/_start_/https://raw.githubusercontent.com/fmz200/wool_scripts/main/Loon/plugin/blockAds.plugin/_end_/blockAds.sgmodule?type=surge-module&target=surge
```

QX 重写转 Surge 模块：

```
http://converter.hub/file/_start_/https://example.com/rewrite.conf/_end_/rewrite.sgmodule?type=surge-module
```

Clash 规则集转 Surge 规则集（在配置里 `RULE-SET,<链接>,策略` 引用）：

```
http://converter.hub/file/_start_/https://example.com/rules.yaml/_end_/rules.list?type=rule-set&target=surge
```

Surge 规则集转 QX：

```
http://converter.hub/file/_start_/https://example.com/rules.list/_end_/rules.list?type=rule-set&target=qx&policy=proxy
```

## 支持范围

- **Loon plugin → Surge module**：`[Argument]`（switch/select/input → `#!arguments`，`${name}` → `{{{name}}}`）、`[Rule]`（`PROXY` 占位改成模块参数 `proxy_policy`，默认 REJECT）、`[Rewrite]` 旧式 reject/redirect、Loon v2 `response.json.replace/delete/jq`（无开关转 Body Rewrite jq，带开关转脚本兜底）、`[Script]` v2 与旧式、cron、`[Host]`、`[Mitm]`。
- **QX rewrite → Surge module**：reject 系列、302/307、request/response-body 正则、request-header、script-* 五类、hostname 声明。
- **规则集互转**：Surge / Loon / QX / Clash 基础类型（DOMAIN、DOMAIN-SUFFIX、DOMAIN-KEYWORD、IP-CIDR、IP-CIDR6、GEOIP、USER-AGENT、FINAL/MATCH）。

转换不了的行不会静默丢失：会以注释形式附在产物末尾「Converter 警告」里。

## 打不开排查

- 浏览器打开的是 **http://converter.hub/**（带 http://，不要用 https 搜索框搜词）。旧域名 converter.local 仍兼容，但 `.local` 是 mDNS 后缀，iOS 可能绕过代理走局域网解析，所以主域名改用 converter.hub。
- 确认 Surge 是当前 VPN、模块已启用且是最新版（模块页更新后杀后台重开）。
- https 打开需 MITM 开启且 CA 已信任；http 打开不需要解密。
- 页面能开但转换链接失败：看返回的注释行（拉取失败/转换异常），多为源站当前网络拉不到。

## 注意

- 脚本在 Surge JS 环境运行（`$request`/`$httpClient`/`$done`），拉源文件走手机当前网络，源站需要能直连或已分流。
- 大插件（如 blockAds 1.6 万行）转换在手机上可能要几秒，模块脚本超时已设 60 秒。
- 原脚本的 enable 开关只是以 argument 传入，原脚本不读参数的话开关不真正控制启停（Surge 模块无条件启用机制）。
- reject-dict/array/img 在 Surge URL Rewrite 里原样保留动作名，个别版本不支持时看警告注释改 Map Local。
