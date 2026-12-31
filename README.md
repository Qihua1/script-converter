# Converter（本地转换器）

本地脚本版重写与规则集转换器，转换在手机上完成，不经过服务器，随上游实时更新。

## 安装

| 软件 | 模块链接 |
|---|---|
| Surge | https://raw.githubusercontent.com/Qihua1/script-converter/main/Converter.sgmodule |
| Loon | https://raw.githubusercontent.com/Qihua1/script-converter/main/Converter.plugin |
| Quantumult X | https://raw.githubusercontent.com/Qihua1/script-converter/main/Converter.conf |
| Shadowrocket | https://raw.githubusercontent.com/Qihua1/script-converter/main/Converter.module |
| Pipe | https://raw.githubusercontent.com/Qihua1/script-converter/main/Converter.pmod |

## 使用

装好模块后浏览器打开 http://converter.hub/ ，填源链接、选目标格式，生成转换链接后一键导入或复制订阅。

支持 Surge / Loon / Quantumult X / Shadowrocket / Pipe 模块互转（Pipe 为 .pmod 原生模块），规则集 Surge / Loon / QX / Shadowrocket / Pipe / Clash 互转。

转换失败会弹系统通知（成功不弹），可在模块参数里关（notify，默认开）；QX 无模块参数，在前端关失败通知开关即可（链接带 `notify=0`）。
